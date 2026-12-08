'use client';

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { RuleOverlay } from '@/lib/envelope-overlay';
import { bounds, frontageRun } from '@/lib/geometry';
import type { Concept, ElevatedPoint, Evaluation, MapContext, Point, Polygon, Region, Ring, Scenario } from '@/lib/types';
import { cityBuildings, mapEdges } from './context-3d';

export interface CameraArrival {
  pending: boolean;
  finish?: () => void;
}

interface Props {
  context: MapContext;
  neighborhoodReady: boolean;
  arrival: RefObject<CameraArrival>;
  scenario: Scenario;
  evaluation: Evaluation | null;
  concept: Concept | null;
  overlay: RuleOverlay | null;
  showEnvelope: boolean;
  showContext: boolean;
  exploring: boolean;
  needsSiteReview: boolean;
  center: Point;
  frame: Point;
  inset: Point;
  cameraReset: number;
  zoom: number;
  onZoom: (zoom: number) => void;
  onUnavailable: () => void;
}

const cameraOffset = new THREE.Vector3(140, 182, 171).setLength(920);
const defaultOrbit = new THREE.Spherical().setFromVector3(cameraOffset);
const approachDuration = 2_900;
const approachTurn = THREE.MathUtils.degToRad(71);
const orbitDuration = 5_600;
const orbitRamp = 400;
const smoothStep = (progress: number) => progress * progress * (3 - 2 * progress);

function orbitProgress(elapsed: number) {
  const remaining = orbitDuration - elapsed;
  const cruise = orbitDuration - orbitRamp;
  if (elapsed < orbitRamp) return elapsed ** 2 / (2 * orbitRamp * cruise);
  if (remaining < orbitRamp) return 1 - remaining ** 2 / (2 * orbitRamp * cruise);
  return (elapsed - orbitRamp / 2) / cruise;
}

function arrivalFrame(coverage: Ring) {
  const { left, right, bottom, top } = bounds(coverage);
  const span = Math.hypot(right - left, top - bottom);
  return {
    target: new THREE.Vector3((left + right) / 2, 1, -(bottom + top) / 2),
    frame: [span * 1.02, span * .84] as Point,
  };
}

function cleanRing(ring: Ring) {
  const first = ring[0];
  const last = ring.at(-1);
  return last && first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring;
}

function vertices(ring: Ring) {
  return cleanRing(ring).map(([x, y]) => new THREE.Vector2(x, y));
}

function shape([shell, ...holes]: Polygon) {
  const result = new THREE.Shape(vertices(shell));
  result.holes = holes.map((hole) => new THREE.Path(vertices(hole)));
  return result;
}

function surface(group: THREE.Group, region: Region, color: string, height = 0, opacity = 1) {
  if (!region.length) return;
  const geometry = new THREE.ShapeGeometry(region.map(shape));
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, opacity, transparent: opacity < 1, toneMapped: false }));
  mesh.position.y = height;
  group.add(mesh);
}

function trace(group: THREE.Group, ring: Ring, color: string, elevation: number | ((point: Point) => number), close = true, opacity = 1) {
  const path = (close ? cleanRing(ring) : ring).map((point): ElevatedPoint => [
    ...point, typeof elevation === 'number' ? elevation : elevation(point),
  ]);
  elevatedTrace(group, path, color, close, opacity);
}

function elevatedTrace(group: THREE.Group, path: ElevatedPoint[], color: string, close: boolean, opacity: number) {
  const positions = path.map(([x, y, height]) => new THREE.Vector3(x, height, -y));
  const geometry = new THREE.BufferGeometry().setFromPoints(close ? [...positions, positions[0]] : positions);
  const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
  group.add(line);
}

function extrude(group: THREE.Group, polygon: Polygon, height: number, roof: string, walls: string) {
  const geometry = new THREE.ExtrudeGeometry(shape(polygon), { depth: height, bevelEnabled: false, steps: 1, curveSegments: 1 });
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, [
    new THREE.MeshLambertMaterial({ color: roof }),
    new THREE.MeshLambertMaterial({ color: walls }),
  ]);
  group.add(mesh);
}

function volume(group: THREE.Group, polygon: Polygon, roof: (point: Point) => number, focusedRule: boolean) {
  const ringPoints = polygon.map(cleanRing);
  const points = ringPoints.flat();
  const [outer, ...holes] = ringPoints.map(vertices);
  const triangles = THREE.ShapeUtils.triangulateShape(outer, holes);
  const data: number[] = [];

  function append(point: Point, height: number) { data.push(point[0], height, -point[1]); }

  for (const triangle of triangles) {
    for (const index of triangle) append(points[index], roof(points[index]));
  }

  for (const ring of ringPoints) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      append(a, 0.09); append(b, 0.09); append(b, roof(b));
      append(a, 0.09); append(b, roof(b)); append(a, roof(a));
    }
    trace(group, ring, '#8ae4db', (point) => roof(point) + 0.03, true, focusedRule ? 0.35 : 0.7);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: '#5fcbba', opacity: focusedRule ? 0.09 : 0.21, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  mesh.renderOrder = 2;
  group.add(mesh);
}

function drawRule(group: THREE.Group, overlay: RuleOverlay) {
  const { color } = overlay;
  if (overlay.kind === 'height') {
    const { plane, cut, clearance, road } = overlay;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(plane.flatMap(([x, y, height]) => [x, height, -y]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color, side: THREE.DoubleSide, transparent: true, opacity: 0.19, depthWrite: false,
    }));
    mesh.renderOrder = 3;
    group.add(mesh);
    elevatedTrace(group, plane, color, true, 0.85);
    trace(group, road, color, 0.2, false);
    if (cut) elevatedTrace(group, cut.map(([x, y, height]) => [x, y, height + 0.03]), color, false, 0.8);
    if (clearance) elevatedTrace(group, clearance, '#fff0fc', false, 1);
    return;
  }
  surface(group, overlay.region, color, 0.118, overlay.kind === 'ground' ? 0.48 : 0.27);
  for (const ring of overlay.region.flat()) {
    trace(group, ring, color, 0.145, true, 0.95);
    if (overlay.kind === 'floors') {
      for (let level = 1; level <= overlay.storeys; level++) {
        trace(group, ring, color, level * overlay.height / overlay.storeys + 0.06, true, 0.95);
      }
    }
  }
}

function free(group: THREE.Group) {
  group.traverse((item) => {
    const renderable = item as THREE.Mesh;
    renderable.geometry?.dispose();
    if (renderable.material) {
      for (const material of Array.isArray(renderable.material) ? renderable.material : [renderable.material]) material.dispose();
    }
  });
  group.clear();
}

export function Scene3D({ context, neighborhoodReady, arrival, scenario, evaluation, concept, overlay, showEnvelope, showContext, exploring, needsSiteReview, center, frame, inset, cameraReset, zoom, onZoom, onUnavailable }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const built = useRef<{
    environment: THREE.Group;
    existingSite: THREE.Group;
    study: THREE.Group;
    grid: THREE.GridHelper;
    controls: OrbitControls;
    camera: THREE.OrthographicCamera;
    resize: () => void;
    repaint: () => void;
  }>(null);
  const viewport = useRef(frame);
  const padding = useRef(inset);
  const reportedZoom = useRef(zoom);
  const arrivalMap = useRef({ coverage: context.coverage, ready: neighborhoodReady });
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    arrivalMap.current = { coverage: context.coverage, ready: neighborhoodReady };
  }, [context.coverage, neighborhoodReady]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      setUnavailable(true);
      onUnavailable();
      return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#25343f');
    scene.fog = new THREE.Fog('#283744', 1010, 1500);
    const hemisphere = new THREE.HemisphereLight('#e7f4ff', '#647984', 2);
    const sun = new THREE.DirectionalLight('#fff1df', 2.35);
    sun.position.set(-140, 160, -100);
    scene.add(hemisphere, sun);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6400, 6400), new THREE.MeshBasicMaterial({ color: '#283744', toneMapped: false }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.03;
    const grid = new THREE.GridHelper(2500, 250, '#405a64', '#344955');
    grid.position.y = -.02;
    scene.add(ground, grid);
    const environment = new THREE.Group();
    const existingSite = new THREE.Group();
    const study = new THREE.Group();
    scene.add(environment, existingSite, study);

    const camera = new THREE.OrthographicCamera(-100, 100, 65, -65, 0.1, 3500);
    camera.position.copy(cameraOffset);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D view of the plot, envelope and surrounding buildings');
    renderer.domElement.setAttribute('aria-describedby', 'orbit-instructions');
    renderer.domElement.setAttribute('role', 'img');
    renderer.domElement.tabIndex = 0;
    element.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enableZoom = true;
    controls.dampingFactor = 0.12;
    controls.maxPolarAngle = Math.PI / 2.15;
    controls.minZoom = 0.5;
    controls.maxZoom = 4;
    controls.update();

    let dirty = true;
    const repaint = () => { dirty = true; };
    let width = 1;
    let height = 1;
    let flightFrame: Point | null = null;
    const project = () => {
      const [span, depth] = flightFrame ?? viewport.current;
      const [right, bottom] = padding.current;
      const worldPerPixel = Math.max(span / Math.max(120, width - right), depth / Math.max(160, height - bottom));
      const scale = height * worldPerPixel / 2;
      camera.left = -scale * (width / height);
      camera.right = -camera.left;
      camera.top = scale;
      camera.bottom = -scale;
      camera.setViewOffset(width, height, right / 2, bottom / 2, width, height);
      repaint();
    };
    const resize = () => {
      width = Math.max(1, element.clientWidth);
      height = Math.max(1, element.clientHeight);
      renderer.setSize(width, height, false);
      project();
    };
    built.current = { environment, existingSite, study, grid, controls, camera, resize, repaint };
    const resizer = new ResizeObserver(resize);
    resizer.observe(element);

    function orbit(event: KeyboardEvent) {
      const step = Math.PI / 15;
      if (event.shiftKey && event.key === 'ArrowLeft') controls.pan(32, 0);
      else if (event.shiftKey && event.key === 'ArrowRight') controls.pan(-32, 0);
      else if (event.shiftKey && event.key === 'ArrowUp') controls.pan(0, 32);
      else if (event.shiftKey && event.key === 'ArrowDown') controls.pan(0, -32);
      else if (event.key === 'ArrowLeft') controls.rotateLeft(step);
      else if (event.key === 'ArrowRight') controls.rotateLeft(-step);
      else if (event.key === 'ArrowUp') controls.rotateUp(step);
      else if (event.key === 'ArrowDown') controls.rotateUp(-step);
      else return;
      event.preventDefault();
      repaint();
    }

    const lost = (event: Event) => { event.preventDefault(); onUnavailable(); };
    const changed = () => {
      if (camera.zoom !== reportedZoom.current) {
        reportedZoom.current = camera.zoom;
        onZoom(camera.zoom);
      }
      repaint();
    };
    renderer.domElement.addEventListener('webglcontextlost', lost);
    renderer.domElement.addEventListener('keydown', orbit);
    controls.addEventListener('change', changed);

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mapDeadline = performance.now() + 800;
    let arrivalDecided = false;
    let flight: (ReturnType<typeof arrivalFrame> & { started: number }) | null = null;
    const orbitPose = defaultOrbit.clone();
    const flightTarget = new THREE.Vector3();

    function finishArrival() {
      arrival.current.pending = false;
      arrivalDecided = true;
      if (!flight) return;
      flight = null;
      flightFrame = null;
      camera.position.copy(controls.target).add(cameraOffset);
      camera.lookAt(controls.target);
      project();
    }

    arrival.current.finish = finishArrival;
    renderer.setAnimationLoop((time) => {
      if (!arrivalDecided) {
        if (arrival.current.pending && !motion.matches) {
          if (!arrivalMap.current.ready && time < mapDeadline) return;
          flight = { ...arrivalFrame(arrivalMap.current.coverage), started: time };
        }
        arrival.current.pending = false;
        arrivalDecided = true;
      }

      if (flight && (motion.matches || time - flight.started >= approachDuration + orbitDuration)) finishArrival();
      if (flight) {
        const elapsed = time - flight.started;
        if (elapsed < approachDuration) {
          const approach = smoothStep(elapsed / approachDuration);
          orbitPose.theta = defaultOrbit.theta - approachTurn * (1 - approach);
          orbitPose.phi = THREE.MathUtils.lerp(.69, defaultOrbit.phi, approach);
          flightTarget.lerpVectors(flight.target, controls.target, approach);
          const [span, depth] = viewport.current;
          flightFrame = [flight.frame[0] * (span / flight.frame[0]) ** approach, flight.frame[1] * (depth / flight.frame[1]) ** approach];
        } else {
          orbitPose.theta = defaultOrbit.theta + 2 * Math.PI * orbitProgress(elapsed - approachDuration);
          orbitPose.phi = defaultOrbit.phi;
          flightTarget.copy(controls.target);
          flightFrame = null;
        }
        camera.position.setFromSpherical(orbitPose).add(flightTarget);
        camera.lookAt(flightTarget);
        project();
      } else controls.update();

      if (dirty) {
        renderer.render(scene, camera);
        dirty = false;
      }
    });

    return () => {
      if (arrival.current.finish === finishArrival) delete arrival.current.finish;
      built.current = null;
      resizer.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', lost);
      renderer.domElement.removeEventListener('keydown', orbit);
      controls.removeEventListener('change', changed);
      renderer.setAnimationLoop(null);
      controls.dispose();
      free(environment);
      free(existingSite);
      free(study);
      ground.geometry.dispose();
      ground.material.dispose();
      grid.geometry.dispose();
      const material = grid.material;
      for (const entry of Array.isArray(material) ? material : [material]) entry.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [arrival, onUnavailable, onZoom]);

  useEffect(() => {
    if (!built.current) return;
    const { environment: group, existingSite, repaint } = built.current;
    surface(group, context.water, '#225769', 0.014);
    surface(group, context.roadAreas, '#435969', 0.02);
    group.add(
      mapEdges(context.water.flat(), '#619198', 0.028, 0.48),
      mapEdges(context.roadEdges, '#8899a6', 0.035, 0.52),
      mapEdges(context.roadLines, '#bba88d', 0.036, 0.27, true),
      cityBuildings(context.buildings.filter(({ subject }) => !subject)),
    );
    existingSite.add(cityBuildings(context.buildings.filter(({ subject }) => subject)));
    repaint();
    return () => { free(group); free(existingSite); };
  }, [context]);

  useEffect(() => {
    if (!built.current) return;
    const { environment, existingSite, study, controls, grid, repaint } = built.current;
    environment.visible = showContext || exploring;
    existingSite.visible = exploring;
    study.visible = !exploring;
    grid.visible = !environment.visible;
    controls.mouseButtons.LEFT = exploring ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    controls.mouseButtons.RIGHT = exploring ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    controls.touches.ONE = exploring ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    controls.touches.TWO = exploring ? THREE.TOUCH.DOLLY_ROTATE : THREE.TOUCH.DOLLY_PAN;
    repaint();
  }, [showContext, exploring]);

  useEffect(() => {
    if (!built.current) return;
    const { study: group, repaint } = built.current;
    surface(group, [[scenario.parcel]], '#2a524b', 0.06);
    trace(group, scenario.parcel, '#dff1ce', 0.13);
    trace(group, frontageRun(scenario.parcel, scenario.frontage).line, '#ffcd88', 0.18, false);

    if (concept) {
      surface(group, showEnvelope ? concept.allowance.planting : concept.planting, '#477967', 0.075);
      surface(group, concept.paving, '#68776c', 0.08);
      for (const bay of concept.parking) trace(group, bay, '#baccc0', 0.1);
      extrude(group, [concept.footprint], concept.height, needsSiteReview ? '#e4c080' : '#aee0b4', needsSiteReview ? '#aa8559' : '#76ba9b');
      for (let i = 1; i <= scenario.storeys; i++) {
        trace(group, concept.footprint, needsSiteReview ? '#ffebc0' : '#dbffe6', i * scenario.floorHeight + 0.026, true, 0.82);
      }
    }

    if (evaluation && evaluation.siteReview.waterOverlapArea > 0) {
      const water = evaluation.siteReview.waterOverlap;
      surface(group, water, '#327981', 0.105);
      for (const ring of water.flat()) trace(group, ring, '#8bd3d7', 0.12);
    }

    if (evaluation?.explanation && showEnvelope && evaluation.setbackRegion.length) {
      trace(group, evaluation.road.far, '#e5b878', 0.09, false, 0.8);
      for (const ring of evaluation.setbackRegion.flat()) {
        trace(group, ring, '#a7c0ba', 0.115, true, 0.78);
        if (!concept) trace(group, ring, '#a7c0ba', evaluation.explanation.selectedHeight, true, 0.68);
      }
    }

    if (showEnvelope && concept) {
      for (const polygon of concept.allowance.region) {
        volume(group, polygon, () => concept.allowance.height, overlay !== null);
        for (let level = 1; level < scenario.storeys; level++) {
          for (const ring of polygon) trace(group, ring, '#8ae4db', level * scenario.floorHeight, true, 0.26);
        }
      }
    }
    if (overlay) drawRule(group, overlay);
    repaint();
    return () => free(group);
  }, [concept, evaluation, scenario, overlay, showEnvelope, needsSiteReview]);

  useEffect(() => {
    if (!built.current) return;
    const { camera, controls, resize } = built.current;
    viewport.current = frame;
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.cursor.set(center[0], 1, -center[1]);
    controls.maxTargetRadius = Math.max(520, frame[0], frame[1]);
    controls.target.set(center[0], 1, -center[1]);
    camera.position.copy(controls.target).add(cameraOffset);
    controls.update();
    controls.enableDamping = damping;
    resize();
  }, [cameraReset, center, frame]);

  useEffect(() => {
    padding.current = inset;
    built.current?.resize();
  }, [inset]);

  useEffect(() => {
    if (!built.current) return;
    const { camera } = built.current;
    reportedZoom.current = zoom;
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    built.current.repaint();
  }, [zoom]);

  return <div className="scene-canvas" ref={host}>{unavailable && <p className="scene-hint">WebGL is unavailable in this browser.</p>}</div>;
}
