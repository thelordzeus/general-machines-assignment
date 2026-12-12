'use client';

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { RuleOverlay } from '@/lib/envelope-overlay';
import { bounds, frontageRun, edges, signedArea } from '@/lib/geometry';
import type { Concept, ElevatedPoint, MapContext, Point, Polygon, Region, Ring, Scenario, StudyEvaluation } from '@/lib/types';
import { containsPoint, ModelParts, groundTexture } from './model-materials';
import { gardens, streetscape } from './landscape-3d';
import { parking, residence } from './residence-3d';
import { addCity, mapEdges } from './context-3d';
import { urbanGround, type StreetTree } from './urban-ground';

export interface CameraArrival {
  pending: boolean;
  finish?: () => void;
}

export type SceneUnavailableReason = 'webgl-unavailable' | 'webgl-context-lost';
export type SceneCapture = { png: () => string | null };

interface Props {
  context: MapContext;
  hour: number;
  trees: boolean;
  labels: boolean;
  compass: RefObject<HTMLDivElement | null>;
  scaleBar: RefObject<HTMLSpanElement | null>;
  onCaptureChange: (capture: SceneCapture | null) => void;
  arrival: RefObject<CameraArrival>;
  neighborhoodReady: boolean;
  inset: Point;
  focusMode: boolean;
  sheetExpanded: boolean;
  scenario: Scenario;
  evaluation: StudyEvaluation | null;
  concept: Concept | null;
  overlay: RuleOverlay | null;
  showEnvelope: boolean;
  showContext: boolean;
  exploring: boolean;
  center: Point;
  frame: Point;
  cameraReset: number;
  zoomRange: Point;
  zoom: number;
  onZoom: (zoom: number) => void;
  onUnavailable: (reason: SceneUnavailableReason) => void;
}

const cameraOffset = new THREE.Vector3(160, 155, 180).setLength(920);
const cityOffset = new THREE.Vector3(36, 228, 168).setLength(920);
const filedRoof = new THREE.Vector3(-3, 22.95, 30);
const defaultOrbit = new THREE.Spherical().setFromVector3(cameraOffset);
const approachDuration = 2900;
const approachTurn = THREE.MathUtils.degToRad(71);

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

function ground(group: THREE.Group, region: Region, color: string, height: number, finish?: 'lawn' | 'water' | 'street') {
  if (!region.length) return;
  const geometry = new THREE.ShapeGeometry(region.map(shape)).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({
    color, side: THREE.DoubleSide, map: finish ? groundTexture(finish) : null,
  }));
  mesh.position.y = height;
  mesh.receiveShadow = true;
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

function boundary(group: THREE.Group, parcel: Ring, frontage: number) {
  const parts = new ModelParts();
  const { edgeIndices } = frontageRun(parcel, frontage);
  edges(parcel).forEach(([[x, y], [u, v]], index) => {
    const length = Math.hypot(x - u, y - v);
    const angle = Math.atan2(v - y, u - x);
    const front = edgeIndices.has(index);
    const segments = front ? 1 : Math.max(1, Math.round(length / 2.25));
    for (let i = 0; i < segments; i++) {
      const t = (i + .5) / segments;
      parts.add('box', '#ff662d', x + (u - x) * t, y + (v - y) * t, .13, length / segments * (front ? 1 : .72), .37, .045, angle);
    }
  });
  parts.finish(group);
}

function roofPoint({ footprint, height }: Concept) {
  const box = bounds(footprint);
  const mid: Point = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  if (containsPoint(mid, footprint)) return new THREE.Vector3(mid[0], height, -mid[1]);
  // The centre of a C-shaped block is in the garden. Place the leader on
  // the roof of the rear wing instead, independent of the parcel's rotation.
  const winding = Math.sign(signedArea(footprint));
  const sides = edges(footprint).map(([[x, y], [u, v]]) => {
    const length = Math.hypot(u - x, v - y);
    const offset = Math.min(1.7, length * .05) * winding / length;
    const center = new THREE.Vector3((x + u) / 2 - (v - y) * offset, height, -(y + v) / 2 - (u - x) * offset);
    return { center, length };
  });
  return sides.sort((a, b) => b.length - a.length || a.center.z - b.center.z)[0].center;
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
    trace(group, ring, '#0e9183', (point) => roof(point) + 0.03, true, focusedRule ? 0.35 : 0.7);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: '#39a999', opacity: focusedRule ? 0.07 : 0.24, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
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

function free(...groups: THREE.Group[]) {
  const materials = new Set<THREE.Material>();
  const geometries = new Set<THREE.BufferGeometry>();
  for (const group of groups) group.traverse((item) => {
    const renderable = item as THREE.Mesh;
    if (renderable.geometry) geometries.add(renderable.geometry);
    if (renderable instanceof THREE.InstancedMesh) renderable.dispose();
    if (renderable.material) {
      for (const material of Array.isArray(renderable.material) ? renderable.material : [renderable.material]) {
        materials.add(material);
      }
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    if ('map' in material && material.map instanceof THREE.Texture) material.map.dispose();
    material.dispose();
  }
  for (const group of groups) group.clear();
}

export function Scene3D({ context, hour, trees, labels, compass, scaleBar, onCaptureChange, arrival, neighborhoodReady, inset, focusMode, sheetExpanded,
  scenario, evaluation, concept, overlay, showEnvelope, showContext, exploring, center, frame, cameraReset, zoomRange, zoom, onZoom, onUnavailable }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const street = useRef<HTMLDivElement>(null);
  const anchor = useRef<THREE.Vector3 | null>(null);
  const treeSites = useRef<StreetTree[]>([]);
  const built = useRef<{
    sun: THREE.DirectionalLight;
    sky: THREE.HemisphereLight;
    environment: THREE.Group;
    landscaping: THREE.Group;
    streetTrees: THREE.Group;
    analysis: THREE.Group;
    refreshShadows: () => void;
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
  const arrivalMap = useRef({ ready: neighborhoodReady, coverage: context.coverage });
  const reportedZoom = useRef(zoom);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const element = host.current;
    if (!element) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      setUnavailable(true);
      onUnavailable('webgl-unavailable');
      return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eeeae2');
    scene.fog = new THREE.Fog('#f4f1e8', 938, 1450);
    const sky = new THREE.HemisphereLight('#f3f8ff', '#ddd6c8', 1.82);
    const sun = new THREE.DirectionalLight('#fff4df', 2.3);
    sun.castShadow = true;
    const resolution = element.clientWidth < 750 ? 1536 : 3072;
    sun.shadow.mapSize.set(resolution, resolution);
    sun.shadow.normalBias = .045;
    sun.shadow.bias = -.00027;
    sun.shadow.radius = 3;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    scene.add(sky, sun, sun.target);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6400, 6400), new THREE.MeshLambertMaterial({ color: '#dfded4' }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.03;
    ground.receiveShadow = true;
    const grid = new THREE.GridHelper(2500, 250, '#b9b8ad', '#cecdc3');
    grid.position.y = -.02;
    scene.add(ground, grid);
    const environment = new THREE.Group();
    const existingSite = new THREE.Group();
    const study = new THREE.Group();
    const streetTrees = new THREE.Group();
    const landscaping = new THREE.Group();
    const analysis = new THREE.Group();
    scene.add(environment, existingSite, study, landscaping, analysis, streetTrees);

    const camera = new THREE.OrthographicCamera(-100, 100, 65, -65, 0.1, 3500);
    camera.position.copy(cameraOffset);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.outputColorSpace = THREE.SRGBColorSpace;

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
    controls.update();

    let dirty = true;
    const repaint = () => { dirty = true; };
    const refreshShadows = () => {
      renderer.shadowMap.needsUpdate = true;
      repaint();
    };
    let width = 1;
    let height = 1;
    let topSpace = 0;
    let bottomSpace = 0;
    let flight: { started?: number; target: THREE.Vector3; extent: number } | null = null;
    let remaining = 0;
    const project = () => {
      const [span, depth] = viewport.current;
      const [right, bottom] = padding.current;
      const visibleWidth = Math.max(120, width - right);
      const visibleHeight = Math.max(160, height - bottom - topSpace - bottomSpace);
      const portrait = visibleHeight > visibleWidth * 1.1 && element.dataset.site === 'true';
      let worldPerPixel = Math.max((portrait ? span * .93 : span) / visibleWidth, depth / visibleHeight);
      // Fit a tall phone to the north-south extent of the actual map.
      if (element.dataset.site === 'false') worldPerPixel = Math.min(worldPerPixel, depth * 1.22 / height, span * 1.21 / width);
      if (flight) {
        // Interpolate in log space so each part of the approach has a similar zoom speed.
        const start = flight.extent / Math.max(width, height);
        worldPerPixel *= (start / worldPerPixel) ** remaining;
      }
      const scale = height * worldPerPixel / 2;
      camera.left = -scale * (width / height);
      camera.right = -camera.left;
      camera.top = scale;
      camera.bottom = -scale;
      const lift = element.dataset.tower === 'true' ? 5 / worldPerPixel : 0;
      // Shift the point of interest into the clear area while rendering under every surface.
      const x = right / 2;
      const y = (bottom + bottomSpace - topSpace) / 2 - lift;
      camera.setViewOffset(width, height, x * (1 - remaining), y * (1 - remaining), width, height);
      repaint();
    };
    const resize = () => {
      width = Math.max(1, element.clientWidth);
      height = Math.max(1, element.clientHeight);
      const visibleHeight = height - padding.current[1];
      const dock = element.dataset.dock === 'true';
      const expanded = element.dataset.expanded === 'true';
      topSpace = dock ? Math.min(width <= 720 ? 126 : 68, visibleHeight * .4) : 0;
      bottomSpace = dock ? Math.min(expanded ? 12 : 117, visibleHeight * .21) : 0;
      const ratio = renderer.getPixelRatio();
      if (renderer.domElement.width !== Math.floor(width * ratio) || renderer.domElement.height !== Math.floor(height * ratio)) {
        renderer.setSize(width, height, false);
      }
      project();
    };
    built.current = { sun, sky, environment, existingSite, study, streetTrees, landscaping, analysis, grid, controls, camera, resize, repaint, refreshShadows };
    const resizer = new ResizeObserver(resize);
    resizer.observe(element);
    let captureReady = false;
    function capturePng() {
      if (!captureReady || renderer.getContext().isContextLost()) return null;
      if (arrival.current.pending) finishArrival();
      // Exclude the area covered by the inspector from a PNG or printed study.
      const [right, bottom] = padding.current;
      if (width <= right || height <= bottom) return null;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round((width - right) * renderer.getPixelRatio());
        canvas.height = Math.round((height - bottom) * renderer.getPixelRatio());
        const context = canvas.getContext('2d');
        if (!context) return null;
        fitShadows();
        renderer.render(scene, camera);
        context.drawImage(renderer.domElement, 0, 0);
        const url = canvas.toDataURL('image/png');
        return url.startsWith('data:image/png') ? url : null;
      } catch {
        // Canvas readback can fail even after WebGL initialized successfully.
        return null;
      }
    }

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

    const lost = (event: Event) => {
      event.preventDefault();
      captureReady = false;
      onCaptureChange(null);
      setUnavailable(true);
      onUnavailable('webgl-context-lost');
    };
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
    const mapDeadline = performance.now() + 900;
    const orbitPose = defaultOrbit.clone();
    const flightTarget = new THREE.Vector3();
    function finishArrival() {
      arrival.current.pending = false;
      if (!flight) return;
      remaining = 0;
      flight = null;
      camera.position.copy(controls.target).add(cameraOffset);
      camera.lookAt(controls.target);
      project();
    }
    arrival.current.finish = finishArrival;

    // Keep a high-resolution shadow map around the point being inspected.
    // Use a wider map for the aerial view, and only redraw it after a large
    // pan or a change of scale, lighting or geometry.
    function fitShadows() {
      const halfSpan = Math.max(camera.right, camera.top) / camera.zoom;
      const radius = halfSpan > 210 ? 680 : halfSpan > 108 ? 335 : 173;
      const shadow = sun.shadow.camera;
      const focus = controls.target;
      if (shadow.right === radius && Math.hypot(sun.target.position.x - focus.x, sun.target.position.z - focus.z) < radius * .18) return;
      shadow.left = shadow.bottom = -radius;
      shadow.right = shadow.top = radius;
      shadow.far = radius * 3.6;
      shadow.updateProjectionMatrix();
      sun.position.sub(sun.target.position).setLength(radius * 1.8);
      sun.target.position.set(focus.x, 0, focus.z);
      sun.position.add(sun.target.position);
      renderer.shadowMap.needsUpdate = true;
    }

    // Keep the annotations attached while orbiting, without re-rendering React on every frame.
    const projected = new THREE.Vector3();
    const roadAnchor = new THREE.Vector3(2, .1, -3);
    function projectLabels() {
      const theta = flight ? orbitPose.theta : controls.getAzimuthalAngle();
      if (compass.current) compass.current.style.transform = `rotate(${theta + .062}rad)`;
      const pixels = width * camera.zoom / (camera.right - camera.left);
      if (scaleBar.current) {
        const metres = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(n => n * pixels >= 46) ?? 1000;
        scaleBar.current.style.width = `${metres * pixels}px`;
        scaleBar.current.textContent = `${metres} m`;
      }
      function position(node: HTMLDivElement, point: THREE.Vector3, rotation = 0) {
        projected.copy(point).project(camera);
        node.style.left = `${(1 + projected.x) * width / 2}px`;
        node.style.top = `${(1 - projected.y) * height / 2}px`;
        node.style.rotate = `${rotation}rad`;
      }
      if (marker.current) {
        marker.current.style.opacity = String(Math.max(0, 1 - remaining * 5));
        const anchorPoint = marker.current.dataset.filed ? filedRoof : anchor.current;
        if (anchorPoint) position(marker.current, anchorPoint);
      }
      if (street.current) {
        const tilt = Math.atan(Math.tan(theta) * Math.cos(flight ? orbitPose.phi : controls.getPolarAngle()));
        street.current.style.visibility = pixels >= 4 && Math.abs(tilt) < 1.25 ? 'visible' : 'hidden';
        position(street.current, roadAnchor, tilt);
      }
    }

    renderer.setAnimationLoop((time) => {
      if (arrival.current.pending) {
        if (motion.matches) finishArrival();
        else if (!flight) {
          if (!arrivalMap.current.ready && time < mapDeadline) return;
          const { left, right, top, bottom } = bounds(arrivalMap.current.coverage);
          flight = {
            target: new THREE.Vector3((left + right) / 2, 1, -(bottom + top) / 2),
            extent: Math.min(right - left, top - bottom) * .77,
          };
        }
      }
      if (flight) {
        const t = flight.started === undefined ? 0 : Math.max(0, time - flight.started) / approachDuration;
        if (t >= 1) finishArrival();
        else {
          remaining = 1 - t * t * (3 - 2 * t);
          orbitPose.theta = defaultOrbit.theta - approachTurn * remaining;
          orbitPose.phi = THREE.MathUtils.lerp(defaultOrbit.phi, .37, remaining);
          flightTarget.lerpVectors(controls.target, flight.target, remaining);
          camera.position.setFromSpherical(orbitPose).add(flightTarget);
          camera.lookAt(flightTarget);
          project();
        }
      }
      if (!flight) controls.update();
      if (dirty) {
        fitShadows();
        renderer.render(scene, camera);
        if (!captureReady && !renderer.getContext().isContextLost()) {
          captureReady = true;
          onCaptureChange({ png: capturePng });
        }
        // Shader compilation and uploading the first frame can take a while.
        if (flight && flight.started === undefined) flight.started = performance.now();
        projectLabels();
        dirty = false;
      }
    });

    return () => {
      if (arrival.current.finish === finishArrival) delete arrival.current.finish;
      built.current = null;
      captureReady = false;
      onCaptureChange(null);
      resizer.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', lost);
      renderer.domElement.removeEventListener('keydown', orbit);
      controls.removeEventListener('change', changed);
      renderer.setAnimationLoop(null);
      controls.dispose();
      free(environment, existingSite, study, landscaping, streetTrees, analysis);
      sun.shadow.dispose();
      ground.geometry.dispose();
      ground.material.dispose();
      grid.geometry.dispose();
      const material = grid.material;
      for (const entry of Array.isArray(material) ? material : [material]) entry.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [arrival, onUnavailable, onZoom, compass, scaleBar, onCaptureChange]);

  useEffect(() => {
    arrivalMap.current = { ready: neighborhoodReady, coverage: context.coverage };
  }, [neighborhoodReady, context.coverage]);

  useEffect(() => {
    padding.current = inset;
    built.current?.resize();
  }, [inset, focusMode, sheetExpanded]);

  useEffect(() => {
    if (!built.current) return;
    const { sun, sky, refreshShadows } = built.current;
    const angle = (hour - 12) * Math.PI / 13;
    const warmth = Math.abs(Math.sin(angle)) ** 3;
    sun.position.set(-Math.sin(angle) * 210, Math.cos(angle) * 210, 82)
      .setLength(sun.shadow.camera.right * 1.8).add(sun.target.position);
    sun.color.set('#fffaf2').lerp(new THREE.Color('#ffae67'), warmth ** 2);
    sun.intensity = 2.26 + warmth * 1.18;
    sky.intensity = 1.72 - warmth * .51;
    refreshShadows();
  }, [hour]);

  useEffect(() => {
    if (!built.current) return;
    const { environment: group, existingSite, refreshShadows } = built.current;
    treeSites.current = urbanGround(group, context);
    ground(group, context.water, '#71a7ad', .014, 'water');
    ground(group, context.roadAreas, '#8e9091', .02, 'street');
    group.add(
      mapEdges(context.water.flat(), '#b6c3b7', .028, .77),
      mapEdges(context.roadEdges, '#fcfbef', .035, .94),
      mapEdges(context.roadLines, '#fcf9ef', .036, .88, true),
    );
    addCity(context.buildings, group, existingSite);
    refreshShadows();
    return () => free(group, existingSite);
  }, [context]);

  useEffect(() => {
    if (!built.current) return;
    const { environment, existingSite, streetTrees, landscaping, analysis, study, controls, grid, refreshShadows } = built.current;
    environment.visible = showContext || exploring;
    existingSite.visible = exploring;
    streetTrees.visible = trees && (showContext || exploring);
    landscaping.visible = trees && !exploring;
    study.visible = analysis.visible = !exploring;
    grid.visible = !environment.visible;
    controls.mouseButtons.LEFT = exploring ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    controls.mouseButtons.RIGHT = exploring ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    controls.touches.ONE = exploring ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    controls.touches.TWO = exploring ? THREE.TOUCH.DOLLY_ROTATE : THREE.TOUCH.DOLLY_PAN;
    refreshShadows();
  }, [showContext, exploring, trees, labels]);

  useEffect(() => {
    if (!built.current) return;
    const { streetTrees, refreshShadows } = built.current;
    streetscape(streetTrees, treeSites.current, scenario.parcel);
    refreshShadows();
    return () => free(streetTrees);
  }, [context, scenario.parcel]);

  useEffect(() => {
    if (!built.current) return;
    const { study: group, landscaping, resize, refreshShadows } = built.current;
    ground(group, [[scenario.parcel]], concept ? '#aac47d' : '#efe8cf', .06, concept ? 'lawn' : undefined);
    boundary(group, scenario.parcel, scenario.frontage);
    anchor.current = null;
    if (concept) {
      ground(group, concept.paving, '#a8a79d', .08, 'street');
      parking(group, concept.parking);
      residence(group, concept);
      gardens(landscaping, concept.planting, concept.footprint);
      anchor.current = roofPoint(concept);
    }
    resize();
    refreshShadows();
    return () => { free(group); free(landscaping); };
  }, [concept, scenario.parcel, scenario.frontage]);

  useEffect(() => {
    if (!built.current) return;
    const { analysis: group, repaint } = built.current;
    if (evaluation && evaluation.siteReview.waterOverlapArea > 0) {
      const water = evaluation.siteReview.waterOverlap;
      surface(group, water, '#438994', 0.105);
      for (const ring of water.flat()) trace(group, ring, '#29747b', 0.12);
    }
    if (evaluation?.explanation && showEnvelope && evaluation.setbackRegion.length) {
      trace(group, evaluation.road.far, '#c57737', 0.09, false, 0.95);
      for (const ring of evaluation.setbackRegion.flat()) {
        trace(group, ring, '#07534e', 0.115, true, .97);
        if (!concept) trace(group, ring, '#07534e', evaluation.explanation.selectedHeight, true, .9);
      }
    }
    if (showEnvelope && concept) {
      for (const polygon of concept.allowance.region) {
        volume(group, polygon, () => concept.allowance.height, overlay !== null);
        for (let level = 1; level < concept.storeys; level++) {
          for (const ring of polygon) trace(group, ring, '#0e9183', level * concept.allowance.height / concept.storeys, true, 0.46);
        }
      }
    }
    if (overlay) drawRule(group, overlay);
    repaint();
    return () => free(group);
  }, [concept, evaluation, overlay, showEnvelope]);

  useEffect(() => {
    if (!built.current) return;
    const { camera, controls, resize } = built.current;
    [controls.minZoom, controls.maxZoom] = zoomRange;
    viewport.current = frame;
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.cursor.set(center[0], 1, -center[1]);
    controls.maxTargetRadius = Math.max(520, frame[0], frame[1]);
    controls.target.set(center[0], 1, -center[1]);
    camera.position.copy(controls.target).add(exploring ? cityOffset : cameraOffset);
    controls.update();
    controls.enableDamping = damping;
    resize();
  }, [cameraReset, center, frame, exploring, zoomRange]);

  useEffect(() => {
    if (!built.current) return;
    const { camera } = built.current;
    reportedZoom.current = zoom;
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    built.current.repaint();
  }, [zoom]);

  return <div className="scene-canvas" ref={host} data-site={!exploring} data-dock={!exploring && !focusMode}
    data-expanded={sheetExpanded} data-tower={!exploring && concept?.id === 'taller-condo'}>
    {exploring && <div ref={marker} className="roof-tag" data-filed="true">Deed 3128</div>}
    {labels && !exploring && concept && <div ref={marker} className="roof-tag" aria-hidden="true">
      {Number(concept.height.toFixed(3))} m
    </div>}
    {labels && !exploring && showContext && <div ref={street} className="street-label" aria-hidden="true">Soi Lat Phrao 62</div>}
    {unavailable && <p className="scene-hint">WebGL is unavailable in this browser.</p>}</div>;
}
