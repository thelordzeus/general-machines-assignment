'use client';

import { useRef } from 'react';
import type { PointerEvent } from 'react';
import type { Concept, Evaluation, Point, Region, Ring, Scenario, SiteContext } from '@/lib/types';

function path(ring: Ring) {
  return ring.length ? `M ${ring.map(([x, y]) => `${x},${-y}`).join(' L ')} Z` : '';
}

function regionPath(region: Region) {
  return region.flatMap((polygon) => polygon.map(path)).join(' ');
}

interface Props {
  context: SiteContext;
  scenario: Scenario;
  evaluation: Evaluation | null;
  concept: Concept | null;
  showEnvelope: boolean;
  showContext: boolean;
  selectedVertex: number;
  zoom: number;
  onSelectVertex: (index: number) => void;
  onMoveVertex: (index: number, point: Point) => void;
}

export function PlanView({
  context, scenario, evaluation, concept, showEnvelope, showContext, selectedVertex,
  zoom, onSelectVertex, onMoveVertex,
}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ index: number; pointerId: number } | null>(null);
  const [ax, ay] = scenario.parcel[scenario.frontage];
  const [bx, by] = scenario.parcel[(scenario.frontage + 1) % scenario.parcel.length];
  const width = 205 / zoom;
  const height = 129 / zoom;

  function move(event: PointerEvent<SVGSVGElement>) {
    if (drag.current?.pointerId !== event.pointerId || !svg.current) return;
    const matrix = svg.current.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    onMoveVertex(drag.current.index, [Math.round(point.x * 100) / 100, -Math.round(point.y * 100) / 100]);
  }

  return (
    <svg ref={svg} className="plan-svg" viewBox={`${-width / 2 - 3} ${30 - height / 2} ${width} ${height}`}
      aria-label="Editable site plan in metres" onPointerMove={move}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <defs>
        <pattern id="metre-grid" patternUnits="userSpaceOnUse" width="10" height="10">
          <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#344742" strokeWidth="0.22" />
        </pattern>
        <pattern id="landscape-grid" patternUnits="userSpaceOnUse" width="2.5" height="2.5">
          <circle cx="1.25" cy="1.25" r=".15" fill="#71c3a0" opacity=".52" />
        </pattern>
      </defs>
      <rect x="-500" y="-500" width="1000" height="1000" fill="url(#metre-grid)" />
      {showContext && <g fillRule="evenodd">
        <path d={regionPath(context.water)} fill="#2b5054" />
        <path d={regionPath(context.roadAreas)} fill="#354543" stroke="#54605b" strokeWidth=".15" />
        {context.roadLines.map((line, i) => <polyline key={i} points={line.map(([x, y]) => `${x},${-y}`).join(' ')} fill="none" stroke="#79847c" opacity=".5" strokeWidth=".25" strokeDasharray="1.8 1.5" />)}
        {context.buildings.filter((building) => !building.subject).map((building) => (
          <path key={building.id} d={regionPath(building.shape)} fill={building.height === null ? 'none' : '#4a5b55'} stroke="#77837b" strokeWidth=".18" />
        ))}
      </g>}
      <path d={path(scenario.parcel)} fill="#233c35" fillOpacity=".86" stroke="#e5e9db" strokeWidth=".48" strokeLinejoin="round" />
      {concept && <g fillRule="evenodd">
        <path d={regionPath(concept.planting)} fill="url(#landscape-grid)" />
        <path d={regionPath(concept.paving)} fill="#52625a" />
        {concept.parking.map((bay, i) => <path key={i} d={path(bay)} fill="none" stroke="#a8b7a8" strokeWidth=".17" />)}
      </g>}
      {showEnvelope && evaluation?.envelope.map((band, i) => <path key={i} d={regionPath(band.region)} fill="none" fillRule="evenodd"
        stroke="#74cfd2" strokeWidth=".3" strokeDasharray="2 1.2" />)}
      {concept && <path d={path(concept.footprint)} fill="#a3e6bb" stroke="#e3fff0" strokeWidth=".45" />}
      {evaluation && <line x1={evaluation.road.far[0][0]} y1={-evaluation.road.far[0][1]} x2={evaluation.road.far[1][0]} y2={-evaluation.road.far[1][1]}
        stroke="#efc17e" strokeWidth=".35" strokeDasharray="2 1" />}
      <line x1={ax} y1={-ay} x2={bx} y2={-by} stroke="#efc17e" strokeWidth=".65" />
      {scenario.parcel.map(([x, y], index) => <g key={index}>
        <circle cx={x} cy={-y} r={selectedVertex === index ? 1.25 : 0.85} fill={selectedVertex === index ? '#f3bc71' : '#e5f6e7'} stroke="#20312b" strokeWidth=".35" />
        <circle cx={x} cy={-y} r="2.6" fill="transparent" className="plan-handle" tabIndex={0} role="button"
          aria-label={`Plot corner ${index + 1}`} aria-pressed={index === selectedVertex}
          onFocus={() => onSelectVertex(index)} onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') onSelectVertex(index);
            const delta: Record<string, Point> = { ArrowLeft: [-.5, 0], ArrowRight: [.5, 0], ArrowUp: [0, .5], ArrowDown: [0, -.5] };
            if (delta[event.key]) {
              event.preventDefault();
              onMoveVertex(index, [x + delta[event.key][0], y + delta[event.key][1]]);
            }
          }} onPointerDown={(event) => {
            event.preventDefault();
            svg.current?.setPointerCapture(event.pointerId);
            drag.current = { index, pointerId: event.pointerId };
            onSelectVertex(index);
          }} />
      </g>)}
    </svg>
  );
}
