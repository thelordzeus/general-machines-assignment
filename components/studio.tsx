'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowUp, ArrowUpRight, Box, Check, ChevronDown, ChevronUp, CircleAlert, Clock3, Compass,
  Crosshair, Layers3, Map, MapPin, Minus, PanelRightClose, PanelRightOpen, PencilLine, Plus, RotateCcw,
  SlidersHorizontal, Undo2, X,
} from 'lucide-react';
import { classifyScheme, condoTarget, filedCondoBlocks, openingFacadeSpacing } from '@/lib/condo-rules';
import { ruleOverlay } from '@/lib/envelope-overlay';
import { formatStudyHeight } from '@/lib/envelope-rules';
import { readEvaluationResponse } from '@/lib/evaluation-response';
import type { EvaluationResponse } from '@/lib/evaluation-response';
import { bounds, editorCoordinateScale, isSimpleParcel, maxCoordinate, maxParcelCorners } from '@/lib/geometry';
import { filedSubjectBuildings, withFiledBuildingHeights } from '@/lib/map-display';
import { initialScenario, isFiledParcel, site, sources } from '@/lib/site';
import type { BuildingUse, Check as RuleCheck, Concept, EnvelopeRuleId, Evaluation, MapContext, Point, Ring, RuleBasis, Scenario, SiteContext } from '@/lib/types';
import { EnvelopeRulesPanel, OpenSpaceBreakdown } from './envelope-rules-panel';
import { PlanView } from './plan-view';
import type { CameraArrival, SceneUnavailableReason } from './scene-3d';

const Scene3D = dynamic(() => import('./scene-3d').then((module) => module.Scene3D), {
  ssr: false,
  loading: () => <p className="scene-hint">Loading 3D context…</p>,
});

const format = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const fixed = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const scenarioWidth = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const conceptOptions = [
  { id: 'courtyard', name: 'Courtyard Wing' },
  { id: 'taller-condo', name: 'Taller Condo' },
  { id: 'garden', name: 'Garden Bar' },
] as const;
const filedCondo = classifyScheme(filedCondoBlocks, site.deedArea);
const filedBlockSpacing = openingFacadeSpacing(filedCondoBlocks[0].roofHeight, filedCondoBlocks[1].roofHeight);

type ScenarioResult = { scenario: Scenario } & (
  | { data: EvaluationResponse; error?: never }
  | { data?: never; error: { title: string; message: string } }
);

function NumberField({ id, value, min, max, step, unit, onChange }: {
  id: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const numeric = draft === null || draft === '' ? NaN : Number(draft);
  const valid = Number.isFinite(numeric) && numeric >= min && numeric <= max;
  const invalid = draft !== null && !valid && (attempted || draft !== '');
  const showFeedback = draft !== null && numeric !== value;
  const feedbackId = `${id}-feedback`;

  function apply() {
    if (draft === null) return;
    if (!valid) {
      setAttempted(true);
      return;
    }
    onChange(numeric);
    setDraft(null);
    setAttempted(false);
  }

  return <div>
    <div className="number-field">
      <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={draft ?? value}
        aria-invalid={invalid || undefined} aria-describedby={showFeedback ? feedbackId : undefined}
        onBlur={apply} onChange={(event) => {
          const next = event.currentTarget.value;
          setDraft(next);
          const number = next === '' ? NaN : Number(next);
          if (Number.isFinite(number) && number >= min && number <= max) onChange(number);
        }} onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); apply(); }
          if (event.key === 'Escape') { setDraft(null); setAttempted(false); }
        }} />
      {unit && <span aria-hidden="true">{unit}</span>}
    </div>
    {showFeedback && <p className={invalid ? 'field-error' : 'field-hint'} id={feedbackId} role={invalid ? 'alert' : 'status'}>
      {invalid ? <>Enter {min}–{max} {unit}. Still using {value} {unit}.</>
        : <><strong>Using {value} {unit}.</strong>{valid && ' Press Enter or Tab to apply.'}</>}
    </p>}
  </div>;
}

function CheckItem({ check }: { check: RuleCheck }) {
  return <li className={`check-item ${check.status}`}>
    <span className="check-icon" aria-hidden="true">{check.status === 'pass' ? <Check /> : check.status === 'fail' ? <X /> : <Clock3 />}</span>
    <div className="check-copy">
      <span className="check-title">{check.label}</span>
      <span className="check-requirement">{check.requirement}</span>
      {(check.sources ?? (check.source ? [{ label: `Source for ${check.label}`, href: check.source }] : [])).map((source) =>
        <a className="check-source" key={source.href} href={source.href} target={source.href.startsWith('#') ? undefined : '_blank'} rel="noreferrer">{source.label}<ArrowUpRight /></a>)}
    </div>
    <div className="check-value"><span>{check.value}</span><span className="check-state">{check.status === 'review' ? 'Review' : check.status}</span></div>
  </li>;
}

function hasRoadContinuationReview(concept: Concept | null) {
  return concept?.checks.some(({ id, status }) => id === 'road-continuation' && status === 'review') ?? false;
}

function ConceptPanel({ option, concept, reason, active, selectable, needsSiteReview, onSelect }: {
  option: typeof conceptOptions[number]; concept: Concept | null; reason?: string; active: boolean; selectable: boolean; needsSiteReview: boolean;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const failures = concept?.checks.filter((check) => check.status === 'fail').length ?? 0;
  const passed = concept?.checks.filter((check) => check.status === 'pass').length ?? 0;
  const proposedCondo = concept?.id === 'taller-condo';
  return <article className={`concept-card ${active ? 'current-concept' : ''}`} data-concept={option.id}>
    <header className="concept-head">
      <h3>{option.name}</h3>
      <button type="button" className={`button concept-action ${active ? 'chosen' : ''}`} onClick={onSelect} aria-pressed={active} disabled={!selectable}>
        {active ? <><Check /> In view</> : selectable ? <>{concept ? 'Show in view' : 'View limits'} <ArrowUpRight /></> : 'Unavailable'}
      </button>
    </header>
    {concept ? <div hidden={!active}>
      <p className="concept-description">{concept.description}{proposedCondo && concept.storeys < condoTarget.storeys && ` The eight-storey target did not fit. This layout fits at ${concept.storeys} storeys.`}</p>
      <dl className="concept-metrics">
        <div><dt>Storeys</dt><dd>{concept.storeys}</dd></div>
        <div><dt>Modeled roof deck</dt><dd>{proposedCondo ? formatStudyHeight(concept.height) : <>{format.format(concept.height)} <span>m</span></>}</dd></div>
        <div><dt>Area per floor</dt><dd>{fixed.format(concept.footprintArea)} <span>m²</span></dd></div>
        <div><dt>Gross floor area</dt><dd>{(proposedCondo ? fixed : format).format(concept.floorArea)} <span>m²</span></dd></div>
      </dl>
      <div className="checklist-heading"><h4>Rule checks</h4><span className={`pill ${failures ? 'pill-fail' : needsSiteReview || proposedCondo ? 'pill-review' : 'pill-pass'}`}>
        {failures ? `${failures} failed` : needsSiteReview ? 'Site review' : proposedCondo ? 'Design review' : `${passed} modeled passes`}
      </span></div>
      <ul className="checklist">{concept.checks.map((check) => <CheckItem key={check.id} check={check} />)}</ul>
      <OpenSpaceBreakdown tests={concept.openSpaceTests} />
    </div> : <p className="concept-description">{reason}</p>}
  </article>;
}

const sourceCards = [
  { name: 'District frontage letter', description: '22 October 2018. Confirms the 6.00 m public right-of-way at the filed north frontage of deed 3128.', url: sources.road },
  { name: 'Planning office letter', description: '18 October 2018. Confirms Yo.7-10 and addresses the filed two-block condo.', url: sources.zoning },
  { name: 'Site plan and deed area', description: 'The filed plan for The Excel Ladprao–Sutthisan gives the 83.87 m frontage. The Land Office records 5,364 m².', url: sources.plan, detail: { name: 'Land Office letter', url: sources.area } },
  { name: 'Bangkok map layers', description: 'BMA 2025 footprints, roads, water and recorded building heights. Façade and roof-edge details are stylized. Buildings without recorded heights appear as outlines. Plan and 3D use the same display extract.', url: sources.basemap, detail: { name: 'Yo.7-10 polygon', url: sources.zoneGeometry } },
  { name: 'Filed condo · Buildings A and B', description: `ONEP monitoring report, chapter 1, pp. 5–8. Both blocks have eight storeys and measure 22.95 m to the roof deck. Block A has ${fixed.format(filedCondo.blocks[0].grossArea)} m² and Block B has ${fixed.format(filedCondo.blocks[1].grossArea)} m². Both classify as large. Together they count ${fixed.format(filedCondo.farArea)} m² toward FAR (${fixed.format(filedCondo.far)} : 1). Facing façades with openings would require ${filedBlockSpacing} m between blocks.`, url: sources.condoMonitoring,
    detail: { name: 'Full monitoring report archive', url: sources.fullCondoMonitoring } },
] as const;

const filedCenter: Point = [-3, -30];
const filedFrame: Point = [205, 130];
const handheld = '(max-width: 820px), (max-width: 960px) and (max-height: 540px)';
const panelSections = [['envelope', 'Envelope'], ['design-inputs', 'Inputs'], ['concepts', 'Concepts'], ['sources', 'Sources']] as const;
const bounded = (value: number) => Math.min(maxCoordinate, Math.max(-maxCoordinate, value));
const snapPoint = ([x, y]: Point): Point => [
  Math.round(bounded(x) * editorCoordinateScale) / editorCoordinateScale,
  Math.round(bounded(y) * editorCoordinateScale) / editorCoordinateScale,
];

export function Studio({ context, initialEvaluation }: { context: SiteContext; initialEvaluation: Evaluation }) {
  const viewer = useRef<HTMLElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const mapShell = useRef<HTMLElement>(null);
  const mapTop = useRef<HTMLDivElement>(null);
  const mapBottom = useRef<HTMLDivElement>(null);
  const exploreButton = useRef<HTMLButtonElement>(null);
  const arrival = useRef<CameraArrival>({ pending: true });
  const [scenario, setScenario] = useState<Scenario>(initialScenario);
  const [result, setResult] = useState<ScenarioResult>({ scenario: initialScenario, data: initialEvaluation });
  const [view, setView] = useState<'3d' | 'plan'>('3d');
  const [webglError, setWebglError] = useState<SceneUnavailableReason | null>(null);
  const [neighborhood, setNeighborhood] = useState<MapContext | null>();
  const [exploring, setExploring] = useState(false);
  const [panelHidden, setPanelHidden] = useState(false);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [mapInset, setMapInset] = useState<Point>([0, 0]);
  const [planPadding, setPlanPadding] = useState<Point>([0, 0]);
  const [compactChoice, setCompactChoice] = useState<Exclude<Concept['id'], 'taller-condo'>>('courtyard');
  const [prefersCondo, setPrefersCondo] = useState(false);
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [selectedRule, setSelectedRule] = useState<EnvelopeRuleId | null>(null);
  const [ruleBasis, setRuleBasis] = useState<RuleBasis>('example');
  const [showContext, setShowContext] = useState(true);
  const [vertex, setVertex] = useState(0);
  const [planCenter, setPlanCenter] = useState<Point>(filedCenter);
  const [cameraCenter, setCameraCenter] = useState<Point>(filedCenter);
  const [frame, setFrame] = useState<Point>(filedFrame);
  const [compactPlanFrame, setCompactPlanFrame] = useState<Point>([115, 87]);
  const [planZoom, setPlanZoom] = useState(1);
  const [cameraZoom, setCameraZoom] = useState(1);
  const [cameraReset, setCameraReset] = useState(0);
  const [inputReset, setInputReset] = useState(0);
  const [draft, setDraft] = useState<Ring | null>(null);
  const [draftError, setDraftError] = useState('');

  const unavailable = useCallback((reason: SceneUnavailableReason) => { setView('plan'); setWebglError(reason); setExploring(false); }, []);
  function stopArrival() {
    arrival.current.pending = false;
    arrival.current.finish?.();
  }
  const panelOpen = !panelHidden && !exploring;
  const mapContext = neighborhood ?? context;
  const city = useMemo(() => withFiledBuildingHeights(mapContext), [mapContext]);
  const neighborhoodView = useMemo(() => {
    const { left, right, bottom, top } = bounds(city.coverage);
    return { center: [(left + right) / 2, (bottom + top) / 2] as Point, frame: [(right - left) * .92, (top - bottom) * .86] as Point };
  }, [city]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/maps/soi-62-neighborhood.json', { signal: controller.signal }).then(async (response) => {
      const map: MapContext | null = response.ok ? await response.json() : null;
      if (!controller.signal.aborted) setNeighborhood(map && map.buildings.length > 0 && map.coverage.length >= 4 ? map : null);
    }).catch(() => {
      if (!controller.signal.aborted) setNeighborhood(null);
    });
    return () => controller.abort();
  }, []);

  useLayoutEffect(() => {
    const shell = mapShell.current;
    if (!shell) return;
    const mobile = window.matchMedia(handheld);
    function measure() {
      if (!shell) return;
      const bounds = shell.getBoundingClientRect();
      const details = panel.current?.getBoundingClientRect();
      const dockedRight = !mobile.matches || (details && details.width < bounds.width * .75);
      const right = panelOpen && details && dockedRight ? Math.round(bounds.right - details.left) : 0;
      const bottom = panelOpen && details && !dockedRight ? Math.round(bounds.bottom - details.top) : 0;
      setMapInset((previous) => previous[0] === right && previous[1] === bottom ? previous : [right, bottom]);
      const handheldPlan = view === 'plan' && mobile.matches;
      const topPadding = handheldPlan ? Math.ceil((mapTop.current?.getBoundingClientRect().bottom ?? 0) - bounds.top + 8) : 0;
      const bottomPadding = handheldPlan ? Math.ceil((mapBottom.current?.getBoundingClientRect().height ?? 0) + 20) : 0;
      setPlanPadding((previous) => previous[0] === topPadding && previous[1] === bottomPadding ? previous : [topPadding, bottomPadding]);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(shell);
    if (panel.current) observer.observe(panel.current);
    if (mapTop.current) observer.observe(mapTop.current);
    if (mapBottom.current) observer.observe(mapBottom.current);
    mobile.addEventListener('change', measure);
    return () => { observer.disconnect(); mobile.removeEventListener('change', measure); };
  }, [panelOpen, view, sheetExpanded]);

  useEffect(() => {
    if (scenario === initialScenario) return;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const response = await fetch('/api/evaluate', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(scenario), signal: controller.signal,
        });
        const payload: unknown = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        const data = response.ok ? readEvaluationResponse(payload, scenario.storeys) : null;
        if (data) {
          setResult({ scenario, data });
        } else {
          const invalidOutline = response.status === 422 && !isSimpleParcel(scenario.parcel);
          const message = payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
            ? payload.error : response.ok && payload !== null ? 'The rule server returned an incomplete result.' : 'The scenario could not be evaluated.';
          setResult({ scenario, error: {
            title: invalidOutline ? 'Outline needs attention' : 'Evaluation unavailable',
            message: `${message} ${invalidOutline ? 'Edit the outline to retry.' : 'Change an input to retry.'}`,
          } });
        }
      } catch {
        if (!controller.signal.aborted) setResult({ scenario, error: {
          title: 'Evaluation unavailable', message: 'The rule server could not be reached. Change an input to retry.',
        } });
      }
    }, 110);

    return () => { clearTimeout(timeout); controller.abort(); };
  }, [scenario]);

  const current = scenario === initialScenario ? { scenario, data: initialEvaluation } : result.scenario === scenario ? result : null;
  const assessment = draft ? null : current?.data ?? null;
  const tallerStudy = assessment?.tallerCondo;
  const apartments = scenario.use === 'apartments';
  const condoSelectable = apartments && !!tallerStudy && tallerStudy.status !== 'outside-profile';
  const condoSelected = apartments && prefersCondo && (!assessment || condoSelectable);
  const evaluation = condoSelected ? tallerStudy ?? null : assessment;
  const preferredChoice = condoSelected ? 'taller-condo' : compactChoice;
  const concept = evaluation?.concepts.find(({ id }) => id === preferredChoice) ?? evaluation?.concepts[0] ?? null;
  const selectedChoice = concept?.id ?? (condoSelected ? 'taller-condo' : null);
  const condoConcept = condoSelectable ? tallerStudy?.concepts[0] ?? null : null;
  const condoReason = apartments ? tallerStudy?.message ?? 'This evaluation includes compact studies only.'
    : 'Taller Condo is available for apartment scenarios.';
  const fittingCount = (assessment?.concepts.length ?? 0) + Number(!!condoConcept);
  const choices = assessment ? conceptOptions.flatMap((option) => {
    const isCondo = option.id === 'taller-condo';
    const item = isCondo ? condoConcept : assessment.concepts.find(({ id }) => id === option.id);
    return item || isCondo ? [{ option, concept: item ?? null, selectable: !isCondo || condoSelectable }] : [];
  }) : [];
  const allowance = concept?.allowance;
  const minimumOpen = allowance?.minimumOpenArea ?? evaluation?.explanation?.rules['open-space'].example.limit;
  const basis = concept ? ruleBasis : 'example';
  const overlay = useMemo(() => showEnvelope && selectedRule && evaluation ? ruleOverlay(selectedRule, basis, evaluation, concept) : null,
    [showEnvelope, selectedRule, evaluation, concept, basis]);
  const waterOverlapArea = evaluation?.siteReview.waterOverlapArea ?? 0;
  const waterNearby = evaluation?.siteReview.waterNearby ?? false;
  const mapCoverage = evaluation?.siteReview.mapCoverage;
  const hasMappedSiteWarning = waterOverlapArea > 0 || mapCoverage === 'outside' || mapCoverage === 'partial';
  const showSiteReviewWarning = hasMappedSiteWarning || hasRoadContinuationReview(concept);
  const needsParcelReview = hasMappedSiteWarning || waterNearby;
  const needsSiteReview = showSiteReviewWarning || waterNearby;
  const filedOutline = isFiledParcel(scenario.parcel);
  const filedRoad = !draft && filedOutline && scenario.frontage === 0 && scenario.roadWidth === site.frontageWidth;
  const outsideZone = evaluation?.status === 'outside-zone';
  const zoneApplies = evaluation && !outsideZone;
  const pending = !draft && !current;
  const zoneLabel = draft ? 'Drawing plot' : outsideZone ? `Outside ${site.zone}` : zoneApplies ? site.zone : pending ? 'Checking zone…' : 'Zone unchecked';
  const failure = draft ? undefined : current?.error;
  const failureFeedback = failure && <><strong>{failure.title}.</strong> {failure.message}</>;
  const problem = draftError || failure?.message || evaluation?.message;
  const noFit = evaluation && evaluation.status !== 'ready';
  const condoNoFitReason = condoSelected && evaluation?.status === 'no-fit' ? evaluation.message : undefined;

  function selectConcept(id: Concept['id'], focusViewer: boolean) {
    if (apartments) setPrefersCondo(id === 'taller-condo');
    if (id !== 'taller-condo') setCompactChoice(id);
    if (focusViewer) {
      viewer.current?.focus({ preventScroll: true });
      setSheetExpanded(false);
    }
  }

  function change<K extends keyof Scenario>(key: K, value: Scenario[K]) {
    setScenario((previous) => Object.is(previous[key], value) ? previous : { ...previous, [key]: value });
  }

  function changeUse(use: BuildingUse) {
    setScenario((previous) => ({ ...previous, use, storeys: use === 'house' ? 2 : 3, floorHeight: use === 'house' ? 3.3 : 3.6 }));
  }

  function moveVertex(index: number, point: Point) {
    setScenario((previous) => {
      const parcel = previous.parcel.map((oldPoint, i) => i === index ? snapPoint(point) : oldPoint);
      return { ...previous, parcel };
    });
  }

  function insertVertex() {
    const edge = vertex === scenario.frontage ? (vertex + 1) % scenario.parcel.length : vertex;
    const [ax, ay] = scenario.parcel[edge];
    const [bx, by] = scenario.parcel[(edge + 1) % scenario.parcel.length];
    const parcel: Scenario['parcel'] = [
      ...scenario.parcel.slice(0, edge + 1), [(ax + bx) / 2, (ay + by) / 2], ...scenario.parcel.slice(edge + 1),
    ];
    setScenario({ ...scenario, parcel, frontage: scenario.frontage > edge ? scenario.frontage + 1 : scenario.frontage });
    setVertex(edge + 1);
  }

  function removeVertex() {
    const parcel = scenario.parcel.filter((_, i) => i !== vertex);
    const start = scenario.frontage;
    const frontage = (start - Number(vertex < start)) % parcel.length;
    setScenario({ ...scenario, parcel, frontage });
    setVertex(Math.min(vertex, parcel.length - 1));
  }

  function pan([x, y]: Point) { setPlanCenter([bounded(x), bounded(y)]); }

  function fit(parcel: Ring = scenario.parcel) {
    const { left, right, bottom, top } = bounds(parcel);
    const onFile = parcel === initialScenario.parcel;
    const center: Point = onFile ? filedCenter : [(left + right) / 2, (bottom + top) / 2];
    setPlanCenter(center);
    setCameraCenter(center);
    setFrame(onFile ? filedFrame : [Math.max(150, (right - left) * 1.5), Math.max(116, (top - bottom) * 1.5)]);
    setCompactPlanFrame([Math.max(20, (right - left) * 1.3), Math.max(20, (top - bottom) * 1.3)]);
    setPlanZoom(1);
    setCameraZoom(1);
    setCameraReset((reset) => reset + 1);
  }

  function changeZoom(factor: number) {
    const previous = view === 'plan' ? planZoom : cameraZoom;
    const zoom = Math.min(view === 'plan' ? 2.75 : 4, Math.max(0.5, previous * factor));
    if (view === '3d') { setCameraZoom(zoom); return; }
    if (!draft && zoom > previous) {
      const [x, y] = scenario.parcel[vertex];
      const ratio = previous / zoom;
      setPlanCenter(([cx, cy]) => [x + (cx - x) * ratio, y + (cy - y) * ratio]);
    }
    setPlanZoom(zoom);
  }

  function drawPoint(point: Point) {
    setDraft((previous) => previous && previous.length < maxParcelCorners ? [...previous, snapPoint(point)] : previous);
    setDraftError('');
  }

  function finishDraft() {
    if (!draft || !isSimpleParcel(draft)) {
      setDraftError('Use distinct corners, no crossing edges and at least 25 m².');
      return;
    }
    setScenario((previous) => ({ ...previous, parcel: draft, frontage: 0 }));
    setDraft(null);
    setDraftError('');
    setVertex(0);
    fit(draft);
  }

  function reset() {
    setScenario(initialScenario);
    setDraft(null);
    setDraftError('');
    setVertex(0);
    selectRule(null);
    setRuleBasis('example');
    setInputReset((previous) => previous + 1);
    fit(initialScenario.parcel);
  }

  function selectRule(rule: EnvelopeRuleId | null) {
    setShowEnvelope(true);
    setSelectedRule(rule);
  }

  function editPlot() {
    setView('plan');
    setSheetExpanded(false);
  }

  function holdPlanBounds() {
    const node = scene.current;
    if (!node || planPadding[0] === 0) return;

    // Hold the current edges while the handheld layout continues measuring the controls.
    const { top, right, bottom, left } = getComputedStyle(node);
    const previousInset = node.style.inset;
    node.style.inset = `${top} ${right} ${bottom} ${left}`;
    return () => { node.style.inset = previousInset; };
  }

  function startDraw() {
    editPlot();
    setDraft([]);
    setDraftError('');
  }

  function toggleExplore() {
    if (exploring) {
      setExploring(false);
      fit();
    } else {
      setView('3d');
      setCameraZoom(1);
      setExploring(true);
    }
    requestAnimationFrame(() => exploreButton.current?.focus({ preventScroll: true }));
  }

  function resetView() {
    if (exploring) {
      setCameraZoom(1);
      setCameraReset((count) => count + 1);
    } else fit(draft?.length ? draft : scenario.parcel);
  }

  function revealPanelSection(findSection: () => HTMLElement | null, focus = true) {
    setSheetExpanded(true);
    requestAnimationFrame(() => {
      const section = findSection();
      section?.scrollIntoView({ block: 'start' });
      if (focus) section?.focus({ preventScroll: true });
    });
  }

  function jumpToSection(event: MouseEvent<HTMLAnchorElement>, id: string) {
    event.preventDefault();
    revealPanelSection(() => document.getElementById(id));
  }

  function selectConceptCard(event: MouseEvent<HTMLButtonElement>, id: Concept['id'], fit: Concept | null) {
    const keyboard = event.detail === 0;
    selectConcept(id, fit !== null || !keyboard);
    if (fit) return;
    if (tallerStudy?.status === 'no-fit') setShowEnvelope(true);
    revealPanelSection(() => document.getElementById('setback-height-limits') ?? document.getElementById('envelope'), keyboard);
  }

  const mapLegend = <footer className="viewer-footer map-glass">
          <div className="legend">
            {concept && <span><i className={`key ${needsSiteReview ? 'key-review' : 'key-mass'}`} /> Concept</span>}
            <label><input type="checkbox" checked={showEnvelope} onChange={(event) => {
              setShowEnvelope(event.target.checked);
              if (!event.target.checked) setSelectedRule(null);
            }} /><i className="key key-envelope" /> {allowance ? 'Study volume' : 'Setback and height limits'}</label>
            {allowance && showEnvelope && <span><i className="key key-outline" /> Setback + height outline</span>}
            <label><input type="checkbox" checked={showContext} onChange={(event) => setShowContext(event.target.checked)} /><i className="key key-context" /> Context</label>
            {showContext && <span className="height-legend"><i className="key key-unknown" /> Unknown height: outline</span>}
            {waterOverlapArea > 0 && <span><i className="key key-water" /> Water overlap</span>}
            {overlay && <span className="legend-focus"><i className="key" style={{ backgroundColor: overlay.color }} /> {overlay.label}</span>}
          </div>
          <div className="viewer-provenance"><span>{webglError ? 'Plan view active' : filedOutline && !draft ? 'Plan-derived boundary' : 'Scenario outline'}</span><span>BMA 2025</span></div>
        </footer>;

  const layoutStyle = {
    '--map-right': `${mapInset[0]}px`, '--map-bottom': `${mapInset[1]}px`,
    '--plan-top': `${planPadding[0]}px`, '--plan-bottom': `${planPadding[1]}px`,
  } as CSSProperties;

  return <main className={`map-workspace${planPadding[0] > 0 ? ' handheld-plan' : ''}${planPadding[0] > 0 && sheetExpanded && mapInset[1] > 0 ? ' compact-plan' : ''}`} ref={mapShell} style={layoutStyle}
    onPointerDownCapture={stopArrival} onWheelCapture={stopArrival} onKeyDownCapture={stopArrival}>
    <section className="viewer" aria-label="Site model" tabIndex={-1} ref={viewer}>
      <div className={`scene ${view === 'plan' ? 'plan-scene' : ''}`} ref={scene}>
        {view === '3d' ? <Scene3D context={city} neighborhoodReady={neighborhood !== undefined} arrival={arrival}
          scenario={scenario} evaluation={evaluation} concept={concept} overlay={overlay}
          showEnvelope={showEnvelope} showContext={showContext} exploring={exploring} needsSiteReview={needsSiteReview}
          center={exploring ? neighborhoodView.center : cameraCenter} frame={exploring ? neighborhoodView.frame : frame} inset={mapInset}
          cameraReset={cameraReset} zoom={cameraZoom} onZoom={setCameraZoom} onUnavailable={unavailable} /> :
          <PlanView context={city} zone={context.zone} scenario={scenario} evaluation={evaluation} concept={concept} overlay={overlay} showEnvelope={showEnvelope} showContext={showContext}
            needsSiteReview={needsSiteReview} selectedVertex={vertex} zoom={planZoom} center={planCenter} frame={planPadding[0] > 0 && !draft ? compactPlanFrame : frame} draft={draft} onPan={pan}
            onSelectVertex={setVertex} onMoveVertex={moveVertex} onGestureStart={holdPlanBounds} onDrawPoint={drawPoint} />}
        {view === 'plan' && <div className="north-mark" aria-label="North up"><span>N</span><ArrowUp /></div>}
      </div>

      <div className={draft ? 'map-top is-drawing' : 'map-top'} ref={mapTop}>
        <a className="map-brand map-glass" href="/" aria-label="Bangkok Envelope home"><span className="brand-mark"><Layers3 /></span><span>Bangkok Envelope</span></a>
        <div className="map-toolbar map-glass" role="group" aria-label="Site view">
          {exploring ? <button type="button" className="return-site" ref={exploreButton} onClick={toggleExplore}><Crosshair /> Back to site</button> : <>
            <button type="button" disabled={!!webglError || draft !== null} onClick={() => setView('3d')} aria-pressed={view === '3d'} aria-label="3D view"><Box /> 3D</button>
            <button type="button" onClick={editPlot} aria-pressed={view === 'plan'}><Map /> Edit plot</button>
            <button type="button" ref={exploreButton} onClick={toggleExplore} disabled={!!webglError || draft !== null}><Compass /> Explore</button>
            {!draft && <button type="button" className="draw-plot" onClick={startDraw}><PencilLine /> Draw plot</button>}
          </>}
        </div>

        {exploring ? <div className="explore-caption map-glass" aria-live="polite">
          <strong>Explore Wang Thonglang</strong>
          <span>{format.format(city.buildings.length)} mapped buildings · BMA 2025</span>
          <span>Solids: recorded heights. Outlines: height not recorded.</span>
          <span>Buildings A and B · {filedSubjectBuildings.storeys} storeys · {fixed.format(filedSubjectBuildings.height)} m to the roof deck.{' '}
            <a href={filedSubjectBuildings.source} target="_blank" rel="noreferrer">ONEP filing</a></span>
          {neighborhood === undefined && <span>Loading the wider neighborhood. Showing the smaller site extract.</span>}
          {neighborhood === null && <span>Wider neighborhood unavailable. Showing the smaller site extract and its reduced coverage.</span>}
        </div> : <div className={`viewer-status map-glass ${problem || noFit || showSiteReviewWarning ? 'viewer-warning' : ''}`}>
          <div className="viewer-status-copy" role={failure || draftError ? 'alert' : 'status'}>
            <strong>{draft ? `Drawing · ${draft.length} corners` : pending ? 'Updating the model…' : failure ? failure.title
              : outsideZone ? 'Outside the supported zone' : noFit ? 'No fitting model'
              : showSiteReviewWarning ? 'Site review required' : `${fittingCount} fitting ${fittingCount === 1 ? 'concept' : 'concepts'}`}</strong>
            {problem && <p>{problem}</p>}
            {webglError && <p role="status">{webglError === 'webgl-context-lost' ? 'The browser lost its 3D graphics context.' : '3D graphics are unavailable in this browser.'} Plan editing remains available. 3D and Explore are disabled; reload to retry.</p>}
            {neighborhood === null && <p>Wider neighborhood unavailable. Plan and 3D show the smaller site extract.</p>}
            {waterOverlapArea > 0 && <p><strong>Mapped water overlap.</strong> BMA water covers {format.format(waterOverlapArea)} m² of this plot. Verify the water boundary and legal status.</p>}
            {mapCoverage === 'outside' && <p><strong>Outside loaded BMA map coverage.</strong> This plot is beyond the extract used for site checks. Verify local conditions separately.</p>}
            {mapCoverage === 'partial' && <p><strong>Partial BMA map coverage.</strong> Part of the plot extends beyond the extract used for site checks.</p>}
            {draft && !problem && <p>Tap the map to add corners. The first straight side sets the frontage.</p>}
          </div>
          {draft && <div className="draw-actions">
            <button type="button" className="icon-button" aria-label="Undo last corner" disabled={!draft.length} onClick={() => { setDraft(draft.slice(0, -1)); setDraftError(''); }}><Undo2 /></button>
            <button type="button" className="button finish-draw" disabled={draft.length < 3} onClick={finishDraft}>Finish outline</button>
            <button type="button" className="button cancel-draw" onClick={() => { setDraft(null); setDraftError(''); }}>Cancel</button>
          </div>}
        </div>}
      </div>

      <div className="map-bottom" ref={mapBottom}>
        {!exploring && <div className={`scene-label map-glass ${concept ? (needsSiteReview ? 'review' : 'fitting') : ''}`}><span className="scene-label-dot" />{concept?.name ?? (draft ? 'New outline' : condoSelected ? 'Taller Condo' : 'Plot boundary')}</div>}
        {view === '3d' ? <p className="scene-guide" id="orbit-instructions">{exploring ? 'Drag to pan · Scroll or pinch to zoom' : <>
          <span className="mouse-guide">Drag to orbit · Right-drag to pan · Scroll to zoom</span>
          <span className="touch-guide">Drag to orbit · Pinch to zoom</span>
        </>}</p> :
          <p className="scene-guide" id="plan-instructions">{draft ? 'Drag to pan · Enter adds at crosshair' : 'Drag a corner to edit · Drag the map to pan'}</p>}
        {!exploring && mapLegend}
      </div>

      <div className="view-actions map-glass" role="group" aria-label="Viewer zoom controls">
        <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => changeZoom(1.18)}><Plus /></button>
        <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => changeZoom(1 / 1.18)}><Minus /></button>
        <button type="button" aria-label="Reset view" title="Reset view" onClick={resetView}><Crosshair /></button>
      </div>
    </section>

    {!panelOpen && !exploring && <button type="button" className="reopen-panel map-glass" onClick={() => setPanelHidden(false)}><PanelRightOpen /> Site details</button>}
    <aside className={`project-panel ${sheetExpanded ? 'sheet-expanded' : ''}`} ref={panel} hidden={!panelOpen} aria-labelledby="project-name">
      <header className="project-heading">
        <button type="button" className="sheet-handle" aria-label={sheetExpanded ? 'Collapse project details' : 'Expand project details'}
          aria-controls="panel-content" aria-expanded={sheetExpanded} onClick={() => setSheetExpanded(!sheetExpanded)}>
          <span aria-hidden="true" />
        </button>
        <div className="project-title-row">
          <div>
            <div className="location"><MapPin /> Wang Thonglang, Bangkok</div>
            <h1 id="project-name">Soi Lat Phrao 62</h1>
          </div>
          <button type="button" className="icon-button panel-hide" aria-label="Hide project panel" title="Hide project panel" onClick={() => setPanelHidden(true)}><PanelRightClose /></button>
          <button type="button" className="icon-button sheet-toggle" aria-label={sheetExpanded ? 'Collapse details' : 'Expand details'}
            aria-controls="panel-content" aria-expanded={sheetExpanded} onClick={() => setSheetExpanded(!sheetExpanded)}>{sheetExpanded ? <ChevronDown /> : <ChevronUp />}</button>
        </div>
        <div className="project-tags">
          <span className={`pill ${outsideZone ? 'pill-fail' : zoneApplies ? 'zone-pill' : 'pill-review'}`}>{zoneLabel}</span>
          <span className="parcel-id">{filedOutline && !draft ? 'Deed 3128' : 'Reference deed 3128'}</span>
          {!sheetExpanded && allowance && <span className="sheet-summary">Example · {fixed.format(allowance.floorArea)} m² GFA</span>}
        </div>
        {filedOutline && !draft && <p className="project-site-note">The Excel Ladprao–Sutthisan occupies this plot. The concepts assume a cleared site.</p>}
      </header>
      <nav className="panel-nav" aria-label="Project sections">
        {panelSections.map(([id, name]) => <a key={id} href={`#${id}`} onClick={(event) => jumpToSection(event, id)}>{name}</a>)}
      </nav>

      <div className="panel-scroll" id="panel-content" tabIndex={0} aria-label="Project details">
        <details className="compact-map-controls card">
          <summary>Map layers and site review</summary>
          {mapLegend}
          {waterNearby && waterOverlapArea === 0 && <p><strong>Nearby mapped water.</strong> Verify the public-water status, legal boundary and applicable setbacks. The screening distance is not a legal setback.</p>}
        </details>
        <dl className="site-metrics">
          <div><dt>Plot area</dt><dd>{evaluation ? format.format(evaluation.area) : '—'} <span>m²</span></dd></div>
          <div><dt>{filedRoad ? 'Confirmed public ROW' : 'Assumed road width'}</dt><dd>{draft ? '—' : <>{scenarioWidth.format(scenario.roadWidth)} <span>m</span></>}</dd></div>
          <div><dt>Base FAR</dt><dd>{zoneApplies ? <>5 <span>: 1</span></> : '—'}</dd></div>
          <div><dt>Minimum open ground</dt><dd>{minimumOpen != null ? <>{format.format(minimumOpen)} <span>m²</span></> : '—'}</dd></div>
        </dl>
        {!filedRoad && <p className="reference-frontage">Reference deed 3128: {fixed.format(site.frontageWidth)} m at its filed frontage.</p>}
        <div id="envelope" className="panel-section" tabIndex={-1}>
          {evaluation?.fullAllowance && <section className="allowance-disclosure" aria-label="Full regulatory allowance">
            <h3>Full regulatory allowance unresolved</h3><p>{evaluation.fullAllowance.explanation}</p>
            {filedOutline && !draft && <div className="rule-sources">
              <a className="rule-source" href={sources.zoning} target="_blank" rel="noreferrer">2018 BMA planning letter for deed 3128<ArrowUpRight /></a>
            </div>}
            {evaluation.explanation && evaluation.explanation.selectedHeight > 15 && <>
              <p><strong>Special building permit review</strong></p>
              <p>The modeled roof deck is above 15 m. Verify height from road level to the highest point. More than 15 m on that datum meets the special-building height criterion and requires calculation documents with the permit application.</p>
              <div className="rule-sources">
                <a className="rule-source" href={sources.heightDatumLaw} target="_blank" rel="noreferrer">Bangkok ordinance §5(7)<ArrowUpRight /></a>
                <a className="rule-source" href={sources.classificationLaw} target="_blank" rel="noreferrer">Bangkok ordinance §5(107)(c)<ArrowUpRight /></a>
                <a className="rule-source" href={sources.buildingPermitLaw} target="_blank" rel="noreferrer">Bangkok ordinance §7<ArrowUpRight /></a>
              </div>
            </>}
          </section>}
          <EnvelopeRulesPanel evaluation={evaluation} concept={concept} selected={selectedRule} basis={basis} pending={pending}
            failureFeedback={failureFeedback} drawing={draft !== null}
            onSelect={selectRule} onBasis={setRuleBasis} />
          {allowance && evaluation?.explanation && evaluation.maxFloorArea != null && evaluation.openSpaceCoverageLimit != null && showEnvelope && <section className="allowance-summary" aria-label="Modeled study volume at the selected height">
            <div className="allowance-heading"><h3>{needsSiteReview ? 'Study volume for site review' : 'Example study volume'}</h3><p>{formatStudyHeight(allowance.height)} high, {allowance.limitingRule} governs footprint</p></div>
            <dl>
              <div><dt>Floor plate</dt><dd>{fixed.format(allowance.footprintArea)} m²</dd></div>
              <div><dt>Gross floor area</dt><dd>{fixed.format(allowance.floorArea)} m²</dd></div>
              <div><dt>Open ground</dt><dd>{format.format(allowance.openArea)} m²</dd></div>
              <div><dt>Planting reserve</dt><dd>{format.format(allowance.minimumPlantedArea)} m²</dd></div>
            </dl>
            <dl aria-label="Rule limits" className="allowance-limits">
              <div><dt>Setback and height area</dt><dd>{format.format(evaluation.explanation.geometricArea)} m²</dd></div>
              <div><dt>Open-space coverage cap</dt><dd>{format.format(evaluation.openSpaceCoverageLimit)} m²</dd></div>
              <div><dt>Minimum open ground</dt><dd>{format.format(allowance.minimumOpenArea)} m²</dd></div>
              <div><dt>FAR cap</dt><dd>{format.format(evaluation.maxFloorArea)} m²</dd></div>
            </dl>
            <p className="allowance-note">The thin outline marks the setback and height area.</p>
          </section>}
          {showEnvelope && evaluation?.status === 'no-fit' && evaluation.explanation && evaluation.frontSetback !== null && evaluation.privateSetback !== null && evaluation.heightLimit !== null &&
            <section id="setback-height-limits" className="allowance-summary" aria-label="Setback and height limits" tabIndex={-1}
              aria-describedby={condoNoFitReason ? 'setback-height-limits-reason' : undefined}>
              <div className="allowance-heading"><h3>Setback and height limits</h3><p>At the selected height of {formatStudyHeight(evaluation.explanation.selectedHeight)}</p></div>
              <dl>
                <div><dt>Setback and height area</dt><dd>{format.format(evaluation.explanation.geometricArea)} m²</dd></div>
                <div><dt>Modeled height ceiling</dt><dd>{fixed.format(evaluation.heightLimit)} m</dd></div>
                <div><dt>Front setback</dt><dd>{format.format(evaluation.frontSetback)} m</dd></div>
                <div><dt>Private-edge setback</dt><dd>{format.format(evaluation.privateSetback)} m</dd></div>
              </dl>
              {condoNoFitReason ? <p className="allowance-note" id="setback-height-limits-reason">
                {condoNoFitReason} The geometric outline remains available and the full allowance is unresolved.
              </p> : <p className="allowance-note">The geometric outline remains available. No fitting study was found; the full allowance is unresolved and is not zero.</p>}
            </section>}
        </div>

          <section id="design-inputs" className="card settings panel-section" aria-labelledby="settings-title" tabIndex={-1}>
            <header className="panel-heading"><div className="panel-title"><SlidersHorizontal /><h2 id="settings-title">Design inputs</h2></div><button className="icon-button" onClick={reset} aria-label="Reset all design inputs" title="Reset inputs"><RotateCcw /></button></header>

            <div className="settings-body">
              <div className="field"><label htmlFor="building-use">Residential use</label><div className="select-field"><select id="building-use" value={scenario.use} onChange={(event) => changeUse(event.target.value as BuildingUse)}>
                <option value="apartments">Low-rise apartments</option><option value="house">Detached house</option>
              </select><ChevronDown /></div></div>

              <div className="field-grid">
                <div className="field"><label htmlFor="storeys">Storeys</label><div className="select-field"><select id="storeys" value={scenario.storeys} onChange={(event) => change('storeys', Number(event.target.value))}>
                  {(scenario.use === 'house' ? [1, 2] : [1, 2, 3, 4]).map((value) => <option key={value} value={value}>{value}</option>)}
                </select><ChevronDown /></div></div>
                <div className="field"><label htmlFor="floor-height">Floor-to-floor</label><NumberField key={inputReset} id="floor-height" unit="m" value={scenario.floorHeight} min={2.6} max={4.5} step={0.1} onChange={(value) => change('floorHeight', value)} /></div>
              </div>
              {scenario.use === 'apartments' && <p className="field-hint">Storeys, floor height and scale control the compact studies. Taller Condo has its own eight-storey target. Plot and road edits apply to all options.</p>}

              <div className="field scale-field"><div className="range-label"><label htmlFor="footprint-scale">Footprint scale</label><output htmlFor="footprint-scale">{Math.round(scenario.scale * 100)}%</output></div>
                <input type="range" id="footprint-scale" min={0.6} max={1.4} step={0.02} value={scenario.scale} onChange={(event) => change('scale', Number(event.target.value))} />
              </div>

              <div className="field-row"><div className="field"><label htmlFor="frontage">Frontage edge</label><div className="select-field"><select id="frontage" value={scenario.frontage} onChange={(event) => change('frontage', Number(event.target.value))}>
                {scenario.parcel.map((_, i) => <option key={i} value={i}>{i === 0 && filedOutline ? 'North · Soi 62' : `Edge ${i + 1} · scenario`}</option>)}
              </select><ChevronDown /></div></div><div className="field"><label htmlFor="road-width">Road width</label><NumberField key={inputReset} id="road-width" unit="m" value={scenario.roadWidth} min={2} max={40} step={0.25} onChange={(value) => change('roadWidth', value)} />
                <p className="field-hint">{filedRoad ? 'Confirmed frontage' : `Scenario width · ${scenarioWidth.format(scenario.roadWidth)} m`}</p></div></div>

              <div className="setback-summary"><div><span>Front setback</span><strong>{evaluation?.frontSetback != null ? `${format.format(evaluation.frontSetback)} m` : '—'}</strong></div><div><span>Private edges</span><strong>{evaluation?.privateSetback != null ? `${format.format(evaluation.privateSetback)} m` : '—'}</strong></div></div>

              {view === 'plan' && !draft && <div className="vertex-actions">
                <label htmlFor="selected-vertex">Corner</label><select id="selected-vertex" value={vertex} onChange={(event) => setVertex(Number(event.target.value))}>{scenario.parcel.map((_, i) => <option value={i} key={i}>{i + 1}</option>)}</select>
                <button className="icon-button" onClick={insertVertex} disabled={scenario.parcel.length >= maxParcelCorners} aria-label="Insert a plot corner"><Plus /></button>
                <button className="icon-button" onClick={removeVertex} disabled={scenario.parcel.length <= 3 || vertex === scenario.frontage || vertex === (scenario.frontage + 1) % scenario.parcel.length} aria-label="Remove selected plot corner"><Minus /></button>
              </div>}
            </div>

            <div className="source-note"><CircleAlert /><div><strong>Survey verification pending</strong><p>The district confirms 6.00 m at the filed north frontage of deed 3128. The plot corners and legal road edges are traced or modeled. Confirm them and the height datum by survey.</p></div></div>
          </section>
      <section id="concepts" className="concept-section panel-section" aria-labelledby="concepts-title" aria-busy={pending} tabIndex={-1}>
        <div className="section-heading"><div><h2 id="concepts-title">Residential concepts</h2><p>Each checklist uses the current plot and design inputs.</p></div></div>
        {!fittingCount && <div className="card concept-placeholder">{failureFeedback ?? (draft ? 'Finish the outline to evaluate concepts.' : pending ? 'Updating concepts…' : 'No fitting concepts to show.')}</div>}
        {choices.length > 1 && <div className="segmented concept-picker" role="group" aria-label="Choose a concept">
          {choices.map(({ option, concept: choice, selectable }) => <button type="button" key={option.id} disabled={!selectable}
            aria-pressed={selectedChoice === option.id} onClick={(event) => selectConcept(option.id, event.detail > 0)}>
            {option.name}{!choice && <span className="concept-unavailable">{selectable && tallerStudy?.status === 'no-fit' ? 'No fit' : 'Unavailable'}</span>}
          </button>)}
        </div>}
        {choices.length > 0 && <div className="concept-grid">
          {choices.map(({ option, concept: choice, selectable }) => <ConceptPanel key={option.id} option={option} concept={choice} selectable={selectable}
            reason={option.id === 'taller-condo' ? condoReason : undefined} active={selectedChoice === option.id}
            needsSiteReview={needsParcelReview || hasRoadContinuationReview(choice)} onSelect={(event) => selectConceptCard(event, option.id, choice)} />)}
        </div>}
      </section>

      <section id="sources" className="sources-section panel-section" aria-labelledby="sources-title" tabIndex={-1}>
        <div className="section-heading"><div><h2 id="sources-title">Sources and survey status</h2><p>Parcel-specific documents take precedence over general road inventory values.</p></div></div>
        <div className="source-grid">{sourceCards.map((source) => <div className="card source-card" key={source.name}>
          <a href={source.url} target="_blank" rel="noreferrer">{source.name}<ArrowUpRight /></a><p>{source.description}</p>
          {'detail' in source && <a className="source-secondary" href={source.detail.url} target="_blank" rel="noreferrer">{source.detail.name}<ArrowUpRight /></a>}
        </div>)}</div>
        <div className="law-links">
          <a href={sources.planningLaw} target="_blank" rel="noreferrer">2013 Bangkok plan, §14 <ArrowUpRight /></a>
          <a href={sources.buildingLaw} target="_blank" rel="noreferrer">Bangkok building ordinance <ArrowUpRight /></a>
          <a href={sources.nationalLaw} target="_blank" rel="noreferrer">Ministerial Regulation 55 <ArrowUpRight /></a>
          <a href={sources.filing} target="_blank" rel="noreferrer">Full ONEP filing <ArrowUpRight /></a>
        </div>
        <div id="study-scope" className="study-scope">
          <h3>Modeled residential study scope</h3>
          <p>Courtyard Wing and Garden Bar study compact apartments below 2,000 m², with a 1,000 m² cap at 15 m and higher, and detached houses up to two storeys, 8 m and 300 m². Taller Condo studies one block below 23 m and 10,000 m², with surface parking. Its eight-storey target uses the filed roof-deck height.</p>
        </div>
      </section>
      </div>
    </aside>
  </main>;
}
