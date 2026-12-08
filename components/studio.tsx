'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowUp, ArrowUpRight, Box, Check, ChevronDown, CircleAlert, Clock3,
  FileText, Layers3, Map, MapPin, Maximize, Minus, PencilLine, Plus, RotateCcw,
  SlidersHorizontal, Undo2, X,
} from 'lucide-react';
import { ruleOverlay } from '@/lib/envelope-overlay';
import { bounds, editorCoordinateScale, isSimpleParcel, maxCoordinate, maxParcelCorners } from '@/lib/geometry';
import { initialScenario, site, sources } from '@/lib/site';
import type { BuildingUse, Check as RuleCheck, Concept, EnvelopeRuleId, Evaluation, Point, Ring, RuleBasis, Scenario, SiteContext } from '@/lib/types';
import { EnvelopeRulesPanel } from './envelope-rules-panel';
import { PlanView } from './plan-view';

const Scene3D = dynamic(() => import('./scene-3d').then((module) => module.Scene3D), {
  ssr: false,
  loading: () => <p className="scene-hint">Loading 3D context…</p>,
});

const format = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const fixed = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const scenarioWidth = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 3 });

function NumberField({ id, value, min, max, step, unit, onChange }: {
  id: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const numeric = draft === null || draft === '' ? NaN : Number(draft);
  const valid = Number.isFinite(numeric) && numeric >= min && numeric <= max;
  const invalid = draft !== null && !valid && (attempted || draft !== '');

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
        aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined}
        onBlur={apply} onChange={(event) => setDraft(event.currentTarget.value)} onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); apply(); }
          if (event.key === 'Escape') { setDraft(null); setAttempted(false); }
        }} />
      {unit && <span aria-hidden="true">{unit}</span>}
    </div>
    {invalid && <p className="field-error" id={`${id}-error`} role="alert">Enter {min}–{max} {unit}. Still using {value} {unit}.</p>}
  </div>;
}

function CheckItem({ check }: { check: RuleCheck }) {
  return <li className={`check-item ${check.status}`}>
    <span className="check-icon" aria-hidden="true">{check.status === 'pass' ? <Check /> : check.status === 'fail' ? <X /> : <Clock3 />}</span>
    <div className="check-copy">
      <span className="check-title">{check.label}</span>
      <span className="check-requirement">{check.requirement}{check.source && <a href={check.source} target="_blank" rel="noreferrer" aria-label={`Source for ${check.label}`}><ArrowUpRight /></a>}</span>
    </div>
    <div className="check-value"><span>{check.value}</span><span className="check-state">{check.status === 'review' ? 'Review' : check.status}</span></div>
  </li>;
}

function ConceptPanel({ concept, active, needsSiteReview, onSelect }: {
  concept: Concept; active: boolean; needsSiteReview: boolean; onSelect: () => void;
}) {
  const failures = concept.checks.filter((check) => check.status === 'fail').length;
  const passed = concept.checks.filter((check) => check.status === 'pass').length;

  return <article className={`concept-card ${active ? 'current-concept' : ''}`}>
    <header className="concept-head">
      <div>
        <span className="eyebrow">{concept.id === 'courtyard' ? 'Concept A' : 'Concept B'}</span>
        <h3>{concept.name}</h3>
      </div>
      <button className={`button concept-action ${active ? 'chosen' : ''}`} onClick={onSelect} aria-pressed={active}>
        {active ? <><Check /> In view</> : <>Show in view <ArrowUpRight /></>}
      </button>
    </header>
    <p className="concept-description">{concept.description}</p>
    <dl className="concept-metrics">
      <div><dt>Gross floor area</dt><dd>{format.format(concept.floorArea)} <span>m²</span></dd></div>
      <div><dt>Building height</dt><dd>{format.format(concept.height)} <span>m</span></dd></div>
      <div><dt>Open space</dt><dd>{format.format(concept.openArea)} <span>m²</span></dd></div>
    </dl>
    <div className="checklist-heading"><h4>Rule checks</h4><span className={`pill ${failures ? 'pill-fail' : needsSiteReview ? 'pill-review' : 'pill-pass'}`}>
      {failures ? `${failures} failed` : needsSiteReview ? 'Site review' : `${passed} modeled passes`}
    </span></div>
    <ul className="checklist">{concept.checks.map((check) => <CheckItem key={check.id} check={check} />)}</ul>
  </article>;
}

const sourceCards = [
  { name: 'District frontage letter', description: '22 October 2018. Confirms the 6.00 m public right-of-way at deed 3128.', url: sources.road },
  { name: 'Planning office letter', description: '18 October 2018. Confirms Yo.7-10 for the deed.', url: sources.zoning },
  { name: 'Site plan and deed area', description: 'The filed plan gives the 83.87 m frontage. The Land Office records 5,364 m².', url: sources.plan, detail: { name: 'Land Office letter', url: sources.area } },
  { name: 'Bangkok map layers', description: 'BMA 2025 footprints, roads and water. Existing heights come from recorded values.', url: sources.basemap, detail: { name: 'Yo.7-10 polygon', url: sources.zoneGeometry } },
] as const;

const filedCenter: Point = [-3, -30];
const filedFrame: Point = [205, 130];
const bounded = (value: number) => Math.min(maxCoordinate, Math.max(-maxCoordinate, value));
const snapPoint = ([x, y]: Point): Point => [
  Math.round(bounded(x) * editorCoordinateScale) / editorCoordinateScale,
  Math.round(bounded(y) * editorCoordinateScale) / editorCoordinateScale,
];

export function Studio({ context, initialEvaluation }: { context: SiteContext; initialEvaluation: Evaluation }) {
  const viewer = useRef<HTMLElement>(null);
  const [scenario, setScenario] = useState<Scenario>(initialScenario);
  const [result, setResult] = useState<{ scenario: Scenario; data?: Evaluation; error?: string }>({ scenario: initialScenario, data: initialEvaluation });
  const [view, setView] = useState<'3d' | 'plan'>('3d');
  const [webglError, setWebglError] = useState(false);
  const [active, setActive] = useState<Concept['id']>('courtyard');
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [selectedRule, setSelectedRule] = useState<EnvelopeRuleId | null>(null);
  const [ruleBasis, setRuleBasis] = useState<RuleBasis>('example');
  const [showContext, setShowContext] = useState(true);
  const [vertex, setVertex] = useState(0);
  const [planCenter, setPlanCenter] = useState<Point>(filedCenter);
  const [cameraCenter, setCameraCenter] = useState<Point>(filedCenter);
  const [frame, setFrame] = useState<Point>(filedFrame);
  const [planZoom, setPlanZoom] = useState(1);
  const [cameraZoom, setCameraZoom] = useState(1);
  const [cameraReset, setCameraReset] = useState(0);
  const [inputReset, setInputReset] = useState(0);
  const [draft, setDraft] = useState<Ring | null>(null);
  const [draftError, setDraftError] = useState('');

  const unavailable = useCallback(() => { setView('plan'); setWebglError(true); }, []);

  useEffect(() => {
    if (scenario === initialScenario) return;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const response = await fetch('/api/evaluate', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(scenario), signal: controller.signal,
        });
        const data = await response.json();
        if (controller.signal.aborted) return;
        setResult(response.ok ? { scenario, data } : { scenario, error: data.error ?? 'The scenario could not be evaluated.' });
      } catch {
        if (!controller.signal.aborted) setResult({ scenario, error: 'The rule server could not be reached. Change an input to retry.' });
      }
    }, 110);

    return () => { clearTimeout(timeout); controller.abort(); };
  }, [scenario]);

  const current = scenario === initialScenario ? { scenario, data: initialEvaluation } : result.scenario === scenario ? result : null;
  const evaluation = draft ? null : current?.data ?? null;
  const concept = evaluation?.concepts.find(({ id }) => id === active) ?? evaluation?.concepts[0] ?? null;
  const allowance = concept?.allowance;
  const minimumOpen = allowance?.minimumOpenArea ?? evaluation?.explanation?.rules['open-space'].example.limit;
  const basis = concept ? ruleBasis : 'example';
  const overlay = showEnvelope && selectedRule && evaluation ? ruleOverlay(selectedRule, basis, evaluation, concept) : null;
  const waterOverlapArea = evaluation?.siteReview.waterOverlapArea ?? 0;
  const mapCoverage = evaluation?.siteReview.mapCoverage;
  const needsSiteReview = waterOverlapArea > 0 || mapCoverage === 'outside' || mapCoverage === 'partial';
  const filedOutline = scenario.parcel === initialScenario.parcel;
  const filedRoad = filedOutline && scenario.frontage === 0 && scenario.roadWidth === site.frontageWidth;
  const zoneApplies = evaluation && evaluation.status !== 'outside-zone';
  const pending = !draft && !current;
  const problem = draftError || (!draft && current?.error) || evaluation?.message;
  const noFit = evaluation && evaluation.status !== 'ready';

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
    setPlanZoom(1);
    setCameraZoom(1);
    setCameraReset((reset) => reset + 1);
  }

  function changeZoom(factor: number) {
    const previous = view === 'plan' ? planZoom : cameraZoom;
    const zoom = Math.min(2.75, Math.max(0.5, previous * factor));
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

  return <>
    <header className="app-header">
      <div className="shell header-inner">
        <a className="brand" href="/" aria-label="Bangkok Envelope home"><span className="brand-mark"><Layers3 /></span> Bangkok Envelope</a>
        <a href="#sources" className="header-link"><FileText /> Project sources <ArrowUpRight className="outward" /></a>
      </div>
    </header>

    <main className="shell">
      <section className="project-overview" aria-labelledby="project-name">
        <div>
          <div className="location"><MapPin /> Wang Thonglang, Bangkok</div>
          <h1 id="project-name">Soi Lat Phrao 62</h1>
          <div className="project-tags"><span className={`pill ${evaluation?.status === 'outside-zone' ? 'pill-fail' : 'zone-pill'}`}>{evaluation?.status === 'outside-zone' ? 'Outside Yo.7-10' : 'Yo.7-10'}</span><span>{filedOutline ? 'Deed 3128' : 'Reference deed 3128'}</span><span className="tag-separator" /> <span>The Excel Ladprao–Sutthisan</span></div>
        </div>
        <dl className="site-metrics">
          <div><dt>Plot area</dt><dd>{evaluation ? format.format(evaluation.area) : '—'} <span>m²</span></dd></div>
          <div><dt>Confirmed public ROW</dt><dd>{fixed.format(site.frontageWidth)} <span>m</span></dd></div>
          <div><dt>Base FAR</dt><dd>{zoneApplies ? <>5 <span>: 1</span></> : '—'}</dd></div>
          <div><dt>Minimum open ground</dt><dd>{minimumOpen != null ? <>{format.format(minimumOpen)} <span>m²</span></> : '—'}</dd></div>
        </dl>
      </section>

      <div className="workspace">
        <section className="card viewer" aria-labelledby="viewer-title" tabIndex={-1} ref={viewer}>
          <header className="panel-heading viewer-heading">
            <div className="panel-title"><Box /><h2 id="viewer-title">Site model</h2></div>
            <div className="segmented" role="group" aria-label="Site view">
              <button disabled={webglError || draft !== null} onClick={() => setView('3d')} aria-pressed={view === '3d'}><Box /> 3D view</button>
              <button onClick={() => setView('plan')} aria-pressed={view === 'plan'}><Map /> Edit plot</button>
            </div>
          </header>

          <div className={`viewer-status ${problem || noFit || needsSiteReview ? 'viewer-warning' : ''}`}>
            <div className="viewer-status-copy" role={(!draft && current?.error) || draftError ? 'alert' : 'status'}>
              <strong>{draft ? `Drawing · ${draft.length} corners` : pending ? 'Updating the model…' : current?.error ? 'Outline needs attention'
                : evaluation?.status === 'outside-zone' ? 'Outside the supported zone' : noFit ? 'No fitting model'
                : needsSiteReview ? 'Site review required' : `${evaluation?.concepts.length ?? 0} fitting ${evaluation?.concepts.length === 1 ? 'concept' : 'concepts'}`}</strong>
              {problem && <p>{problem}</p>}
              {waterOverlapArea > 0 && <p><strong>Mapped water overlap.</strong> BMA water covers {format.format(waterOverlapArea)} m² of this plot. Verify the water boundary and legal status.</p>}
              {mapCoverage === 'outside' && <p><strong>Outside loaded BMA map coverage.</strong> Nearby buildings, roads and water require separate verification.</p>}
              {mapCoverage === 'partial' && <p><strong>Partial BMA map coverage.</strong> Part of the plot extends beyond the loaded buildings, roads and water extract.</p>}
              {draft && !problem && <p>Tap the map to add corners. The first straight side sets the frontage.</p>}
            </div>
            {draft ? <div className="draw-actions">
              <button className="icon-button" aria-label="Undo last corner" disabled={!draft.length} onClick={() => { setDraft(draft.slice(0, -1)); setDraftError(''); }}><Undo2 /></button>
              <button className="button finish-draw" disabled={draft.length < 3} onClick={finishDraft}>Finish outline</button>
              <button className="button" onClick={() => { setDraft(null); setDraftError(''); }}>Cancel</button>
            </div> : <button className="button draw-plot" onClick={() => { setView('plan'); setDraft([]); setDraftError(''); }}><PencilLine /> Draw plot</button>}
          </div>

          <div className={`scene ${view === 'plan' ? 'plan-scene' : ''}`}>
            {view === '3d' ? <Scene3D context={context} scenario={scenario} evaluation={evaluation} concept={concept} overlay={overlay}
              showEnvelope={showEnvelope} showContext={showContext} needsSiteReview={needsSiteReview} center={cameraCenter} frame={frame} cameraReset={cameraReset} zoom={cameraZoom} onUnavailable={unavailable} /> :
              <PlanView context={context} scenario={scenario} evaluation={evaluation} concept={concept} overlay={overlay} showEnvelope={showEnvelope} showContext={showContext}
                needsSiteReview={needsSiteReview} selectedVertex={vertex} zoom={planZoom} center={planCenter} frame={frame} draft={draft} onPan={pan}
                onSelectVertex={setVertex} onMoveVertex={moveVertex} onDrawPoint={drawPoint} />}
            <div className={`scene-label ${concept ? (needsSiteReview ? 'review' : 'fitting') : ''}`}><span className="scene-label-dot" />{concept?.name ?? (draft ? 'New outline' : 'Plot boundary')}</div>
            {view === 'plan' && <div className="north-mark" aria-label="North up"><span>N</span><ArrowUp /></div>}
            <div className="view-actions" role="group" aria-label="Viewer zoom controls">
              <button aria-label="Zoom in" onClick={() => changeZoom(1.18)}><Plus /></button>
              <button aria-label="Zoom out" onClick={() => changeZoom(1 / 1.18)}><Minus /></button>
              <button aria-label="Reset view" onClick={() => fit(draft && draft.length ? draft : scenario.parcel)}><Maximize /></button>
            </div>
            {view === '3d' ? <p className="scene-guide" id="orbit-instructions">Drag or use arrow keys to orbit</p> :
              <p className="scene-guide" id="plan-instructions">{draft ? 'Drag to pan · Enter adds at crosshair' : 'Drag a corner to edit · Drag the map to pan'}</p>}
          </div>

          <footer className="viewer-footer">
            <div className="legend">
              {concept && <span><i className={`key ${needsSiteReview ? 'key-review' : 'key-mass'}`} /> Concept</span>}
              <label><input type="checkbox" checked={showEnvelope} onChange={(event) => {
                setShowEnvelope(event.target.checked);
                if (!event.target.checked) setSelectedRule(null);
              }} /><i className="key key-envelope" /> {allowance ? (needsSiteReview ? 'Study volume' : 'Allowed volume') : 'Setback and height limits'}</label>
              {allowance && showEnvelope && <span><i className="key key-outline" /> Setback + height outline</span>}
              <label><input type="checkbox" checked={showContext} onChange={(event) => setShowContext(event.target.checked)} /><i className="key key-context" /> Context</label>
              {waterOverlapArea > 0 && <span><i className="key key-water" /> Water overlap</span>}
              {overlay && <span className="legend-focus"><i className="key" style={{ backgroundColor: overlay.color }} /> {overlay.label}</span>}
            </div>
            <span className="viewer-provenance">{webglError ? 'Plan view active' : filedOutline && !draft ? 'Plan-derived boundary' : 'Scenario outline'}</span>
          </footer>
          {allowance && evaluation?.explanation && evaluation.maxFloorArea != null && evaluation.openSpaceCoverageLimit != null && showEnvelope && <section className="allowance-summary" aria-label={needsSiteReview ? 'Study volume for site review' : 'Allowed volume at the selected height'}>
            <div className="allowance-heading"><h3>{needsSiteReview ? 'Study volume for site review' : 'Example allowed volume'}</h3><p>{format.format(allowance.height)} m high · {allowance.limitingRule} governs footprint</p></div>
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
            <section className="allowance-summary" aria-label="Setback and height limits">
              <div className="allowance-heading"><h3>Setback and height limits</h3><p>At the selected height of {format.format(evaluation.explanation.selectedHeight)} m</p></div>
              <dl>
                <div><dt>Setback and height area</dt><dd>{format.format(evaluation.explanation.geometricArea)} m²</dd></div>
                <div><dt>Modeled height ceiling</dt><dd>{fixed.format(evaluation.heightLimit)} m</dd></div>
                <div><dt>Front setback</dt><dd>{format.format(evaluation.frontSetback)} m</dd></div>
                <div><dt>Private-edge setback</dt><dd>{format.format(evaluation.privateSetback)} m</dd></div>
              </dl>
              <p className="allowance-note">These limits show the setback and street-height checks. A fitting concept also needs to pass the area and access checks.</p>
            </section>}
        </section>

        <div className="workspace-sidebar">
          <EnvelopeRulesPanel evaluation={evaluation} concept={concept} selected={selectedRule} basis={basis} pending={pending}
            onSelect={selectRule} onBasis={setRuleBasis} />
          <aside className="card settings" aria-labelledby="settings-title">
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

            <div className="source-note"><CircleAlert /><div><strong>Survey verification pending</strong><p>The district confirms 6.00 m at the filed frontage. The plot corners and legal road edges are traced or modeled. Confirm them and the height datum by survey.</p></div></div>
          </aside>
        </div>
      </div>

      <section className="concept-section" aria-labelledby="concepts-title" aria-busy={pending}>
        <div className="section-heading"><div><h2 id="concepts-title">Residential concepts</h2><p>Each checklist uses the current plot and design inputs.</p></div></div>
        {evaluation?.concepts.length ? <div className="concept-grid">{evaluation.concepts.map((item) => <ConceptPanel key={item.id} concept={item} active={concept?.id === item.id} needsSiteReview={needsSiteReview} onSelect={() => {
          setActive(item.id);
          viewer.current?.focus({ preventScroll: true });
          viewer.current?.scrollIntoView({ block: 'start' });
        }} />)}</div>
          : <div className="card concept-placeholder">{draft ? 'Finish the outline to evaluate concepts.' : pending ? 'Updating both concepts…' : 'No fitting concepts to show.'}</div>}
      </section>

      <section id="sources" className="sources-section" aria-labelledby="sources-title">
        <div className="section-heading"><div><h2 id="sources-title">Sources and survey status</h2><p>Parcel-specific documents take precedence over general road inventory values.</p></div></div>
        <div className="source-grid">{sourceCards.map((source) => <div className="card source-card" key={source.name}>
          <a href={source.url} target="_blank" rel="noreferrer">{source.name}<ArrowUpRight /></a><p>{source.description}</p>
          {'detail' in source && <a className="source-secondary" href={source.detail.url} target="_blank" rel="noreferrer">{source.detail.name}<ArrowUpRight /></a>}
        </div>)}</div>
        <div className="law-links">
          <a href={sources.planningLaw} target="_blank" rel="noreferrer">2013 Bangkok plan, §14 <ArrowUpRight /></a>
          <a href={sources.buildingLaw} target="_blank" rel="noreferrer">Bangkok building ordinance <ArrowUpRight /></a>
          <a href={sources.nationalLaw} target="_blank" rel="noreferrer">Ministerial Regulation 55 <ArrowUpRight /></a>
        </div>
        <div id="study-scope" className="study-scope">
          <h3>Modeled residential study scope</h3>
          <p>The app studies low-rise apartments below 23 m and 2,000 m² gross floor area, with a 1,000 m² cap at 15 m and higher. It models detached houses up to two storeys, 8 m and 300 m². Each example also needs connected ground within the setback and height outline after allowing for paving.</p>
        </div>
      </section>
    </main>
  </>;
}
