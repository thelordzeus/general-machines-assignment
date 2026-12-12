'use client';

import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { RuleOverlay } from '@/lib/envelope-overlay';
import { frontageRun, signedArea } from '@/lib/geometry';
import type { Concept, MapContext, Point, Region, Ring, Scenario, StudyEvaluation } from '@/lib/types';

function path(ring: Ring) {
  return ring.length ? `M ${ring.map(([x, y]) => `${x},${-y}`).join(' L ')} Z` : '';
}

function regionPath(region: Region) {
  return region.flatMap((polygon) => polygon.map(path)).join(' ');
}

function Dimension({ a, b, scale, winding, front = false }: {
  a: Point; b: Point; scale: number; winding: number; front?: boolean;
}) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const span = Math.hypot(dx, dy);
  if (span / scale < 20) return null;
  const label = (front && span / scale > 145 ? 'Frontage  ·  ' : '') + span.toFixed(2) + ' m';
  const x = (a[0] + b[0]) / 2 + winding * dy / span * 22 * scale;
  const y = -(a[1] + b[1]) / 2 + winding * dx / span * 22 * scale;
  const width = 18 + label.length * 6;
  return <g transform={`translate(${x} ${y}) scale(${scale})`} aria-hidden="true" pointerEvents="none">
    <rect x={-width / 2} y={-12} width={width} height={24} rx={6} fill={front ? '#253d33' : '#fff'} stroke="#33453522" />
    <text fill={front ? '#fff' : '#22372c'} fontWeight="560" fontSize="11" textAnchor="middle" dy=".35em">{label}</text>
  </g>;
}

function RuleHighlight({ overlay }: { overlay: RuleOverlay }) {
  const coordinates = (points: readonly (readonly [number, number, ...number[]])[]) => points.map(([x, y]) => `${x},${-y}`).join(' ');
  return <g data-rule-overlay={overlay.kind} aria-hidden="true" pointerEvents="none">
    {overlay.kind === 'height' ? <>
      <polygon points={coordinates(overlay.plane)} fill={overlay.color} fillOpacity=".19" stroke={overlay.color} strokeWidth=".3" />
      <polyline points={coordinates(overlay.road)} fill="none" stroke={overlay.color} strokeWidth=".66" />
      {overlay.cut && <polyline points={coordinates(overlay.cut)} fill="none" stroke="#f0dff9" strokeDasharray="1.5 1" strokeWidth=".42" />}
      {overlay.clearance && <circle cx={overlay.clearance[0][0]} cy={-overlay.clearance[0][1]} r=".7" fill="#fff0fc" />}
    </> : <path d={regionPath(overlay.region)} fillRule="evenodd" fill={overlay.color}
      fillOpacity={overlay.kind === 'ground' ? '.43' : '.16'} stroke={overlay.color} strokeWidth=".42" />}
  </g>;
}

const ContextLayer = memo(function ContextLayer({ context, zone }: { context: MapContext; zone: Region }) {
  return <g fillRule="evenodd" aria-hidden="true">
    <path d={regionPath(context.water)} fill="#9fc7cd" />
    <path d={regionPath(context.roadAreas)} fill="#bcbdb7" stroke="#9b9e99" strokeWidth=".15" />
    {context.roadLines.map((line, i) => <polyline key={i} points={line.map(([x, y]) => `${x},${-y}`).join(' ')} fill="none" stroke="#ffffff" opacity=".5" strokeWidth=".25" strokeDasharray="1.8 1.5" />)}
    {context.buildings.filter((building) => !building.subject).map((building) => (
      <path key={building.id} d={regionPath(building.shape)} fill={building.height === null ? 'none' : '#dfded7'} stroke="#b5b7ae" strokeWidth=".22" />
    ))}
    <path d={regionPath(zone)} fill="none" stroke="#53837b" strokeWidth=".3" strokeDasharray="2 2" />
  </g>;
});

interface Props {
  context: MapContext;
  zone: Region;
  scenario: Scenario;
  evaluation: StudyEvaluation | null;
  concept: Concept | null;
  overlay: RuleOverlay | null;
  showEnvelope: boolean;
  showContext: boolean;
  needsSiteReview: boolean;
  selectedVertex: number;
  zoom: number;
  center: Point;
  frame: Point;
  draft: Ring | null;
  onPan: (point: Point) => void;
  onSelectVertex: (index: number) => void;
  onMoveVertex: (index: number, point: Point) => void;
  onGestureStart: () => (() => void) | undefined;
  onDrawPoint: (point: Point) => void;
}

type Gesture = { id: number; viewport: Point; releaseLayout?: () => void } & (
  | { corner: number; offset: Point }
  | { corner: null; start: Point; center: Point; moved: boolean }
);

const directions: Record<string, Point> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
};

function viewportSize(): Point {
  const viewport = window.visualViewport;
  return viewport ? [viewport.width, viewport.height] : [window.innerWidth, window.innerHeight];
}

export function PlanView({
  context, zone, scenario, evaluation, concept, overlay, showEnvelope, showContext, needsSiteReview, selectedVertex, zoom,
  center, frame, draft, onPan, onSelectVertex, onMoveVertex, onGestureStart, onDrawPoint,
}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [size, setSize] = useState<Point>([650, 410]);
  const ratio = size[0] / size[1];
  const width = Math.max(frame[0], frame[1] * ratio) / zoom;
  const height = width / ratio;
  const metresPerPixel = width / size[0];
  const hitRadius = 22 * metresPerPixel;
  const allowance = showEnvelope ? concept?.allowance : null;
  const [[ax, ay], [bx, by]] = frontageRun(scenario.parcel, scenario.frontage).line;

  const endGesture = useCallback(() => {
    const active = gesture.current;
    gesture.current = null;
    active?.releaseLayout?.();
  }, []);

  const cancelResizedGesture = useCallback(() => {
    const active = gesture.current;
    if (!active) return;
    const [width, height] = viewportSize();
    if (width === active.viewport[0] && height === active.viewport[1]) return;

    // A viewport resize remaps screen coordinates even while Studio holds the scene's insets.
    endGesture();
    const node = svg.current;
    if (node?.hasPointerCapture(active.id)) node.releasePointerCapture(active.id);
  }, [endGesture]);

  useLayoutEffect(() => {
    const node = svg.current;
    if (!node) return;
    const initial = node.getBoundingClientRect();
    setSize([Math.max(1, initial.width), Math.max(1, initial.height)]);
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.max(1, entry.contentRect.width);
      const height = Math.max(1, entry.contentRect.height);
      setSize((previous) => previous[0] === width && previous[1] === height ? previous : [width, height]);
    });
    observer.observe(node);
    const viewport = window.visualViewport;
    window.addEventListener('resize', cancelResizedGesture);
    viewport?.addEventListener('resize', cancelResizedGesture);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', cancelResizedGesture);
      viewport?.removeEventListener('resize', cancelResizedGesture);
      endGesture();
    };
  }, [cancelResizedGesture, endGesture]);

  function plotPoint(event: PointerEvent<SVGSVGElement>): Point | null {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return [point.x, -point.y];
  }

  function start(event: PointerEvent<SVGSVGElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return;
    const point = plotPoint(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const gestureStart = { id: event.pointerId, viewport: viewportSize(), releaseLayout: onGestureStart() };
    const start: Point = [event.clientX, event.clientY];
    if (!draft) {
      let corner = -1;
      let distance = hitRadius;
      scenario.parcel.forEach(([x, y], index) => {
        const next = Math.hypot(point[0] - x, point[1] - y);
        if (next < distance) {
          corner = index;
          distance = next;
        }
      });
      if (corner >= 0) {
        onSelectVertex(corner);
        const [x, y] = scenario.parcel[corner];
        gesture.current = { ...gestureStart, corner, offset: [x - point[0], y - point[1]] };
        return;
      }
    }
    gesture.current = { ...gestureStart, corner: null, start, center, moved: false };
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    cancelResizedGesture();
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    if (active.corner !== null) {
      const point = plotPoint(event);
      if (point) onMoveVertex(active.corner, [point[0] + active.offset[0], point[1] + active.offset[1]]);
      return;
    }
    const dx = event.clientX - active.start[0];
    const dy = event.clientY - active.start[1];
    if (active.moved || Math.hypot(dx, dy) > 5) {
      active.moved = true;
      onPan([active.center[0] - dx * metresPerPixel, active.center[1] + dy * metresPerPixel]);
    }
  }

  function finish(event: PointerEvent<SVGSVGElement>) {
    cancelResizedGesture();
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    const point = draft && active.corner === null && !active.moved ? plotPoint(event) : null;
    endGesture();
    if (point) onDrawPoint(point);
  }

  function cancel(event: PointerEvent<SVGSVGElement>) {
    if (gesture.current?.id === event.pointerId) endGesture();
  }

  function mapKeys(event: KeyboardEvent<SVGSVGElement>) {
    if (event.currentTarget !== event.target) return;
    const direction = directions[event.key];
    if (direction) {
      event.preventDefault();
      const step = 28 * metresPerPixel;
      onPan([center[0] + step * direction[0], center[1] + step * direction[1]]);
    } else if (draft && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      onDrawPoint(center);
    }
  }

  function reveal(index: number) {
    onSelectVertex(index);
    const [x, y] = scenario.parcel[index];
    if (Math.abs(x - center[0]) > width / 2 - hitRadius || Math.abs(y - center[1]) > height / 2 - hitRadius) onPan([x, y]);
  }

  return <svg ref={svg} className="plan-svg" viewBox={`${center[0] - width / 2} ${-center[1] - height / 2} ${width} ${height}`}
    aria-label={draft ? 'Draw a plot on the map' : 'Editable site plan in metres'} aria-describedby="plan-instructions" role="group" tabIndex={0}
    onKeyDown={mapKeys} onPointerDown={start} onPointerMove={move} onPointerUp={finish}
    onPointerCancel={cancel} onLostPointerCapture={cancel}>
    <defs>
      <pattern id="metre-grid" patternUnits="userSpaceOnUse" width="10" height="10">
        <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#dae0d9" strokeWidth=".22" />
      </pattern>
      <pattern id="landscape-grid" patternUnits="userSpaceOnUse" width="2.5" height="2.5">
        <circle cx="1.25" cy="1.25" r=".18" fill="#91a77a" opacity=".76" />
      </pattern>
    </defs>
    <rect x={center[0] - width} y={-center[1] - height} width={2 * width} height={2 * height} fill="url(#metre-grid)" aria-hidden="true" />
    {showContext && <ContextLayer context={context} zone={zone} />}
    {draft ? <g aria-hidden="true">
      <polyline points={draft.map(([x, y]) => `${x},${-y}`).join(' ')} fill="none" stroke="#296d56" strokeWidth=".55" />
      {draft.length >= 2 && <line x1={draft[0][0]} y1={-draft[0][1]} x2={draft[1][0]} y2={-draft[1][1]} stroke="#dd602c" strokeWidth=".7" />}
      {draft.length > 1 && <Dimension a={draft[0]} b={draft[1]} scale={metresPerPixel} winding={Math.sign(signedArea(draft)) || -1} front />}
      {draft.map(([x, y], index) => <circle key={index} cx={x} cy={-y} r={4 * metresPerPixel} fill="#296d56" />)}
      <path d={`M ${center[0] - 1.5} ${-center[1]} h 3 M ${center[0]} ${-center[1] - 1.5} v 3`}
        stroke="#dd602c" fill="none" strokeWidth="1" vectorEffect="non-scaling-stroke" />
    </g> : <>
      <path d={path(scenario.parcel)} fill="#dae5c8" stroke="#225443" strokeWidth=".48" strokeLinejoin="round" aria-hidden="true" />
      {concept && <g fillRule="evenodd" aria-hidden="true">
        <path d={regionPath(allowance?.planting ?? concept.planting)} fill="url(#landscape-grid)" />
        <path d={regionPath(concept.paving)} fill="#afb0a9" />
        {concept.parking.map((bay, i) => <path key={i} d={path(bay)} fill="none" stroke="#fffdf5" strokeWidth=".17" />)}
      </g>}
      {evaluation && evaluation.siteReview.waterOverlapArea > 0 &&
        <path d={regionPath(evaluation.siteReview.waterOverlap)} className="water-overlap" fillRule="evenodd" fill="#327981" stroke="#8bd3d7" strokeWidth=".42" aria-hidden="true" />}
      {showEnvelope && evaluation && evaluation.setbackRegion.length > 0 &&
        <path d={regionPath(evaluation.setbackRegion)} className="setback-outline" fillRule="evenodd" fill="none"
          stroke="#366459" strokeWidth={allowance ? '.24' : '.5'} strokeDasharray="1.4 1.3" aria-hidden="true" />}
      {allowance && <path d={regionPath(allowance.region)} fillRule="evenodd" fill="#4fc8b333" stroke="#38968b" strokeWidth=".42" aria-hidden="true" />}
      {concept && <path d={path(concept.footprint)} fill={needsSiteReview ? '#49715f' : '#3b705c'}
        stroke={needsSiteReview ? '#28503e' : '#214639'} strokeWidth=".45" aria-hidden="true" />}
      {evaluation && <line x1={evaluation.road.far[0][0]} y1={-evaluation.road.far[0][1]} x2={evaluation.road.far[1][0]} y2={-evaluation.road.far[1][1]}
        stroke="#ea652d" strokeWidth=".35" strokeDasharray="2 1" aria-hidden="true" />}
      {overlay && <RuleHighlight overlay={overlay} />}
      <line x1={ax} y1={-ay} x2={bx} y2={-by} stroke="#ea652d" strokeWidth=".65" aria-hidden="true" />
      <Dimension a={[ax, ay]} b={[bx, by]} scale={metresPerPixel} winding={Math.sign(signedArea(scenario.parcel))} front />
      {selectedVertex !== scenario.frontage && <Dimension a={scenario.parcel[selectedVertex]} b={scenario.parcel[(selectedVertex + 1) % scenario.parcel.length]}
        scale={metresPerPixel} winding={Math.sign(signedArea(scenario.parcel))} />}
      {scenario.parcel.map(([x, y], index) => <g key={index}>
        <circle cx={x} cy={-y} r={(selectedVertex === index ? 8 : 4.5) * metresPerPixel} fill={selectedVertex === index ? '#e5662d' : '#ffffff'}
          stroke={selectedVertex === index ? "white" : "#1b5747"} strokeWidth="1.8" vectorEffect="non-scaling-stroke" aria-hidden="true" />
        {selectedVertex === index && <text aria-hidden="true" x={x} y={-y} fill="white" textAnchor="middle" dy=".34em"
          fontWeight={650} fontSize={(index < 9 ? 10 : 8) * metresPerPixel}>{index + 1}</text>}
        <circle cx={x} cy={-y} r={hitRadius} fill="transparent" className="plan-handle" tabIndex={0} role="button"
          aria-label={`Plot corner ${index + 1}`} aria-pressed={index === selectedVertex} onFocus={() => reveal(index)}
          onKeyDown={(event) => {
            const direction = directions[event.key];
            if (!direction && event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            if (direction) onMoveVertex(index, [x + direction[0] * 0.5, y + direction[1] * 0.5]);
            else onSelectVertex(index);
          }} />
      </g>)}
    </>}
  </svg>;
}
