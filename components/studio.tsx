'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowUp, ArrowUpRight, Box, Check, ChevronDown, CircleAlert, Clock3,
  FileText, Layers3, Map, MapPin, Maximize, Minus, Plus, RotateCcw,
  SlidersHorizontal, X,
} from 'lucide-react';
import { initialScenario, site, sources } from '@/lib/site';
import type { BuildingUse, Check as RuleCheck, Concept, Evaluation, Point, Scenario, SiteContext } from '@/lib/types';
import { PlanView } from './plan-view';

const Scene3D = dynamic(() => import('./scene-3d').then((module) => module.Scene3D), {
  ssr: false,
  loading: () => <p className="scene-hint">Loading 3D context…</p>,
});

const format = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const fixed = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function NumberField({ id, value, min, max, step, unit, onChange }: {
  id: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (value: number) => void;
}) {
  const [temporary, setTemporary] = useState<string | null>(null);

  return <div className="number-field">
    <input id={id} type="number" min={min} max={max} step={step} value={temporary ?? value}
      onBlur={() => setTemporary(null)} onChange={(event) => {
        const next = event.currentTarget.value;
        setTemporary(next);
        const numeric = event.currentTarget.valueAsNumber;
        if (Number.isFinite(numeric) && numeric >= min && numeric <= max) onChange(numeric);
      }} />
    {unit && <span aria-hidden="true">{unit}</span>}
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

function ConceptPanel({ concept, active, onSelect }: { concept: Concept; active: boolean; onSelect: () => void }) {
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
    <div className="checklist-heading"><h4>Rule checks</h4><span className={`pill ${failures ? 'pill-fail' : 'pill-pass'}`}>{failures ? `${failures} failed` : `${passed} modeled passes`}</span></div>
    <ul className="checklist">{concept.checks.map((check) => <CheckItem key={check.id} check={check} />)}</ul>
  </article>;
}

const sourceCards = [
  { name: 'District frontage letter', description: '22 October 2018. Confirms the 6.00 m public right-of-way at deed 3128.', url: sources.road },
  { name: 'Planning office letter', description: '18 October 2018. Confirms Yo.7-10 for the deed.', url: sources.zoning },
  { name: 'Site plan and deed area', description: 'The filed plan gives the 83.87 m frontage. The Land Office records 5,364 m².', url: sources.plan, detail: { name: 'Land Office letter', url: sources.area } },
  { name: 'Bangkok map layers', description: 'BMA 2025 footprints, roads and water. Existing heights come from recorded values.', url: sources.basemap, detail: { name: 'Yo.7-10 polygon', url: sources.zoneGeometry } },
] as const;

export function Studio({ context, initialEvaluation }: { context: SiteContext; initialEvaluation: Evaluation }) {
  const [scenario, setScenario] = useState<Scenario>(initialScenario);
  const [result, setResult] = useState<{ scenario: Scenario; data?: Evaluation; error?: string }>({ scenario: initialScenario, data: initialEvaluation });
  const [view, setView] = useState<'3d' | 'plan'>('3d');
  const [webglError, setWebglError] = useState(false);
  const [active, setActive] = useState<Concept['id']>('courtyard');
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [showContext, setShowContext] = useState(true);
  const [vertex, setVertex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [cameraReset, setCameraReset] = useState(0);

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
  const evaluation = current?.data ?? null;
  const concept = evaluation?.concepts.find(({ id }) => id === active) ?? null;
  const modeled = evaluation?.mode !== 'filed';

  function change<K extends keyof Scenario>(key: K, value: Scenario[K]) {
    setScenario((previous) => Object.is(previous[key], value) ? previous : { ...previous, [key]: value });
  }

  function changeUse(use: BuildingUse) {
    setScenario((previous) => ({ ...previous, use, storeys: use === 'house' ? 2 : 3, floorHeight: use === 'house' ? 3.3 : 3.6 }));
  }

  function moveVertex(index: number, point: Point) {
    setScenario((previous) => {
      const parcel = previous.parcel.map((oldPoint, i) => i === index ? point : oldPoint);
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

  function fit() { setZoom(1); setCameraReset((reset) => reset + 1); }
  function reset() { setScenario(initialScenario); setVertex(0); fit(); }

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
          <div className="project-tags"><span className="pill zone-pill">Yo.7-10</span><span>Deed 3128</span><span className="tag-separator" /> <span>The Excel Ladprao–Sutthisan</span></div>
        </div>
        <dl className="site-metrics">
          <div><dt>Plot area</dt><dd>{evaluation ? format.format(evaluation.area) : '—'} <span>m²</span></dd></div>
          <div><dt>Public right-of-way</dt><dd>{fixed.format(scenario.roadWidth)} <span>m</span></dd></div>
          <div><dt>Base FAR</dt><dd>5 <span>: 1</span></dd></div>
          <div><dt>Open-space ratio</dt><dd>6<span>% of GFA</span></dd></div>
        </dl>
      </section>

      <div className="workspace">
        <section className="card viewer" aria-labelledby="viewer-title">
          <header className="panel-heading viewer-heading">
            <div className="panel-title"><Box /><h2 id="viewer-title">Site model</h2></div>
            <div className="segmented" role="group" aria-label="Site view">
              <button disabled={webglError} onClick={() => setView('3d')} aria-pressed={view === '3d'}><Box /> 3D view</button>
              <button onClick={() => setView('plan')} aria-pressed={view === 'plan'}><Map /> Edit plot</button>
            </div>
          </header>

          <div className={`scene ${view === 'plan' ? 'plan-scene' : ''}`}>
            {view === '3d' ? <Scene3D context={context} scenario={scenario} evaluation={evaluation} concept={concept}
              showEnvelope={showEnvelope} showContext={showContext} cameraReset={cameraReset} zoom={zoom} onUnavailable={unavailable} /> :
              <PlanView context={context} scenario={scenario} evaluation={evaluation} concept={concept} showEnvelope={showEnvelope} showContext={showContext}
                selectedVertex={vertex} zoom={zoom} onSelectVertex={setVertex} onMoveVertex={moveVertex} />}
            <div className="scene-label"><span className="scene-label-dot" />{concept?.name ?? 'Plot boundary'}</div>
            {view === 'plan' && <div className="north-mark" aria-label="North up"><span>N</span><ArrowUp /></div>}
            <div className="view-actions" aria-label="Map zoom controls">
              <button aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(2.75, value * 1.18))}><Plus /></button>
              <button aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(0.5, value / 1.18))}><Minus /></button>
              <button aria-label="Reset view" onClick={fit}><Maximize /></button>
            </div>
            <div className="scene-guide">{view === '3d' ? 'Drag to orbit · Scroll to zoom' : 'Drag a corner to edit the plot'}</div>
          </div>

          <footer className="viewer-footer">
            <div className="legend"><span><i className="key key-mass" /> Concept</span><label><input type="checkbox" checked={showEnvelope} onChange={(event) => setShowEnvelope(event.target.checked)} /><i className="key key-envelope" /> Envelope</label><label><input type="checkbox" checked={showContext} onChange={(event) => setShowContext(event.target.checked)} /><i className="key key-context" /> Context</label></div>
            <span className="viewer-provenance">{!current ? 'Calculating…' : webglError ? 'Plan view active' : evaluation?.mode === 'scenario' ? 'Scenario geometry' : 'Plan-derived boundary'}</span>
          </footer>
        </section>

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
              <div className="field"><label htmlFor="floor-height">Floor-to-floor</label><NumberField id="floor-height" unit="m" value={scenario.floorHeight} min={2.6} max={4.5} step={0.1} onChange={(value) => change('floorHeight', value)} /></div>
            </div>

            <div className="field scale-field"><div className="range-label"><label htmlFor="footprint-scale">Footprint scale</label><output htmlFor="footprint-scale">{Math.round(scenario.scale * 100)}%</output></div>
              <input type="range" id="footprint-scale" min={0.6} max={1.4} step={0.02} value={scenario.scale} onChange={(event) => change('scale', Number(event.target.value))} />
            </div>

            <div className="field-row"><div className="field"><label htmlFor="frontage">Frontage edge</label><div className="select-field"><select id="frontage" value={scenario.frontage} onChange={(event) => change('frontage', Number(event.target.value))}>
              {scenario.parcel.map((_, i) => <option key={i} value={i}>{i === 0 ? 'North · Soi 62' : `Edge ${i + 1} · scenario`}</option>)}
            </select><ChevronDown /></div></div><div className="field"><label htmlFor="road-width">Road width</label><NumberField id="road-width" unit="m" value={scenario.roadWidth} min={2} max={40} step={0.25} onChange={(value) => change('roadWidth', value)} /></div></div>

            <div className="setback-summary"><div><span>Front setback</span><strong>{evaluation ? `${format.format(evaluation.frontSetback)} m` : '—'}</strong></div><div><span>Private edges</span><strong>{evaluation ? `${format.format(evaluation.privateSetback)} m` : '—'}</strong></div></div>

            {view === 'plan' && <div className="vertex-actions">
              <label htmlFor="selected-vertex">Corner</label><select id="selected-vertex" value={vertex} onChange={(event) => setVertex(Number(event.target.value))}>{scenario.parcel.map((_, i) => <option value={i} key={i}>{i + 1}</option>)}</select>
              <button className="icon-button" onClick={insertVertex} disabled={scenario.parcel.length >= 32} aria-label="Insert a plot corner"><Plus /></button>
              <button className="icon-button" onClick={removeVertex} disabled={scenario.parcel.length <= 3 || vertex === scenario.frontage || vertex === (scenario.frontage + 1) % scenario.parcel.length} aria-label="Remove selected plot corner"><Minus /></button>
            </div>}
          </div>

          <div className="source-note"><CircleAlert /><div><strong>{modeled && evaluation ? 'Edited scenario' : 'Survey verification pending'}</strong><p>{modeled && evaluation ? 'Edited inputs are evaluated as a design scenario.' : 'The district confirms 6.00 m at the frontage. Exact plot corners and legal road edges still need survey control.'}</p></div></div>
        </aside>
      </div>

      {current?.error && <p className="error-message" role="alert"><CircleAlert />{current.error}</p>}

      <section className="concept-section" aria-labelledby="concepts-title" aria-busy={!current}>
        <div className="section-heading"><div><h2 id="concepts-title">Residential concepts</h2><p>Two redevelopment options on the same parcel. Each checklist uses your current inputs.</p></div><span className="pill study-pill">Massing study</span></div>
        {evaluation ? <div className="concept-grid">{evaluation.concepts.map((item) => <ConceptPanel key={item.id} concept={item} active={active === item.id} onSelect={() => setActive(item.id)} />)}</div>
          : <div className="card concept-placeholder" aria-live="polite">{current?.error ? 'Update the plot or inputs to evaluate both concepts.' : 'Updating both concepts…'}</div>}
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
      </section>
    </main>
  </>;
}
