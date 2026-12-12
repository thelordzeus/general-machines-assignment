import { ArrowRight, Check, ChevronRight, CircleAlert, Clock3 } from 'lucide-react';
import { areaOf, bounds, edges, signedArea } from '@/lib/geometry';
import type { Concept, Point } from '@/lib/types';

const area = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('en', { maximumFractionDigits: 1, style: 'percent' });

export function CheckSummary({ concept, open }: { concept: Concept; open: () => void }) {
  const pass = concept.checks.filter(check => check.status === 'pass').length;
  const review = concept.checks.filter(check => check.status === 'review').length;
  const fail = concept.checks.length - review - pass;
  return <button className="checks-link" type="button" aria-label={`Rule checks, ${pass} passed, ${review} to review, ${fail} failed`} onClick={open}>
    Rule checks
    <span className="passed"><Check />{pass} passed</span>
    {review > 0 && <span className="review"><Clock3 />{review} to review</span>}
    {fail > 0 && <span className="failed"><CircleAlert />{fail} failed</span>}
    <ChevronRight />
  </button>;
}

export function StudyOverview({ concept, plotArea, onChecks, onEnvelope }: {
  concept: Concept; plotArea: number; onChecks: () => void; onEnvelope: () => void;
}) {
  const pavingArea = areaOf(concept.paving);
  const unpavedWater = concept.openArea - concept.plantedArea - pavingArea;
  const surfaces = [
    { label: 'Building footprint', area: concept.footprintArea, color: 'var(--pine)' },
    { label: 'Planted area', area: concept.plantedArea, color: '#9aba75' },
    { label: 'Paving & parking', area: pavingArea, color: '#d3d1c8' },
  ];
  if (unpavedWater > 0.01) surfaces.push({ label: 'Unpaved mapped water', area: unpavedWater, color: '#93c4d3' });
  const number = (value: number) => area.format(value);
  return <>
    <div className="overview-block concept-overview">
      <div className="overview-title">
        <h2 className="scene-label">{concept.name}</h2>
        <button type="button" className="text-link" onClick={onEnvelope}>View envelope <ArrowRight /></button>
      </div>
      <div className="concept-numbers">
        <div>Gross floor area<strong>{number(concept.floorArea)} <small>m²</small></strong></div>
        <div>Height<strong>{Number(concept.height.toFixed(3))} <small>m</small></strong></div>
        <div>Storeys<strong>{concept.storeys}</strong></div>
        {concept.units !== null && concept.units > 0 && <div>Units<strong>{concept.units}</strong></div>}
        <div>Parking<strong>{concept.parking.length}</strong></div>
      </div>
    </div>
    <div className="overview-block land-use">
      <div className="overview-title">
        <h2>Site coverage</h2>
        <span>FAR <strong>{number(concept.far)}</strong></span>
      </div>
      <div className="area-bar" aria-hidden="true">
        {surfaces.map(s => <span key={s.label} style={{ background: s.color, flexGrow: s.area }} />)}
      </div>
      <dl>{surfaces.map(s => <div key={s.label}>
        <dt><i style={{ background: s.color }} />{s.label}</dt>
        <dd>{number(s.area)} m²</dd><dd>{percent.format(s.area / plotArea)}</dd>
      </div>)}</dl>
    </div>
    <CheckSummary concept={concept} open={onChecks} />
  </>;
}

// A small axonometric section through the actual storeys. Only draw walls
// facing the viewer, sorted back-to-front to preserve the courtyard opening.
export function ConceptModel({ concept }: { concept: Concept }) {
  const { footprint, height, storeys } = concept;
  const box = bounds(footprint);
  const cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2;
  const project = ([x, y]: Point, z: number): Point => [
    .8 * (x - cx) + .6 * (y - cy), .32 * (x - cx) - .42 * (y - cy) - .86 * z,
  ];
  const { left, right, bottom, top } = bounds(footprint.flatMap(p => [project(p, height), project(p, 0)]));
  const width = right - left, depth = top - bottom;
  const ring = signedArea(footprint) > 0 ? footprint : [...footprint].reverse();
  const walls = edges(ring).filter(([a, b]) => project(b, 0)[0] > project(a, 0)[0])
    .sort(([a, b], [u, v]) => project(a, 0)[1] + project(b, 0)[1] - project(u, 0)[1] - project(v, 0)[1]);
  const points = (p: Point[]) => p.map(v => v.join(',')).join(' ');
  return <svg className="model-sketch" aria-hidden="true" viewBox={`${left - 2} ${bottom - 2} ${width + 4} ${depth + 5}`}>
    <polygon fill="#547261" opacity=".2" points={points(footprint.map(p => project(p, -1.5)))} />
    {walls.map(([a, b], i) => {
      const [x, y] = project(a, 0), [u, v] = project(b, 0);
      const w = u - x, columns = Math.ceil(w / 3.4);
      return <g key={i} transform={`matrix(1 ${(v-y) / w} 0 -.86 ${x} ${y})`}>
        <rect width={w} height={height} fill={v > y ? '#cec7b4' : '#888e85'} />
        {Array.from({ length: storeys }, (_, j) => <g key={j}>
          <rect x={.2} y={(j + .18) * height / storeys} width={Math.max(0, w - .4)} height={.65 * height / storeys} fill={v > y ? '#435354' : '#263835'} />
          <rect y={j * height / storeys} width={w} height={.45} fill={v > y ? '#fffcf2' : '#cdcdc4'} />
        </g>)}
        {Array.from({ length: columns }, (_, j) => <rect key={j} x={j * w / columns} width={Math.min(w, j % 3 === 1 ? .9 : .4)}
          height={height} fill={j % 3 === 1 ? '#a87e58' : '#f0ebdc'} />)}
      </g>;
    })}
    <polygon fill="#eae5d7" stroke="#a9afa3" strokeWidth=".35" points={points(footprint.map(p => project(p, height)))} />
  </svg>;
}
