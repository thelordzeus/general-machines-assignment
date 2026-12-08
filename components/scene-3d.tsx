'use client';

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Concept, Evaluation, Point, Polygon, Region, Ring, Scenario, SiteContext } from '@/lib/types';

interface Props {
  context: SiteContext;
  scenario: Scenario;
  evaluation: Evaluation | null;
  concept: Concept | null;
  showEnvelope: boolean;
  showContext: boolean;
  cameraReset: number;
  zoom: number;
  onUnavailable: () => void;
}

const reference = new THREE.Vector3(-4, 1, 29);
const cameraStart = new THREE.Vector3(116, 117, 156);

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
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, opacity, transparent: opacity < 1 }));
  mesh.position.y = height;
  group.add(mesh);
}

function trace(group: THREE.Group, ring: Ring, color: string, elevation: number | ((point: Point) => number), close = true, opacity = 1) {
  const path = close ? [...cleanRing(ring), ring[0]] : ring;
  const positions = path.map((point) => new THREE.Vector3(point[0], typeof elevation === 'number' ? elevation : elevation(point), -point[1]));
  const geometry = new THREE.BufferGeometry().setFromPoints(positions);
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

function volume(group: THREE.Group, polygon: Polygon, roof: (point: Point) => number) {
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
    trace(group, ring, '#8ae4db', (point) => roof(point) + 0.03, true, 0.7);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: '#5fcbba', opacity: 0.21, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  mesh.renderOrder = 2;
  group.add(mesh);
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

export function Scene3D({ context, scenario, evaluation, concept, showEnvelope, showContext, cameraReset, zoom, onUnavailable }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const built = useRef<{
    environment: THREE.Group;
    study: THREE.Group;
    controls: OrbitControls;
    camera: THREE.OrthographicCamera;
  }>(null);
  const [unavailable, setUnavailable] = useState(false);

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
    scene.background = new THREE.Color('#1a2926');
    scene.fog = new THREE.Fog('#1a2926', 200, 370);
    const hemisphere = new THREE.HemisphereLight('#ecf5e4', '#628163', 2.15);
    const sun = new THREE.DirectionalLight('#fff3d4', 2.3);
    sun.position.set(-140, 160, -100);
    scene.add(hemisphere, sun);

    const grid = new THREE.GridHelper(600, 60, '#3d5147', '#344940');
    grid.position.y = -0.04;
    scene.add(grid);
    const environment = new THREE.Group();
    const study = new THREE.Group();
    scene.add(environment, study);

    const camera = new THREE.OrthographicCamera(-100, 100, 65, -65, 0.1, 700);
    camera.position.copy(cameraStart);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D view of the plot, envelope and surrounding buildings');
    renderer.domElement.setAttribute('role', 'img');
    element.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.maxPolarAngle = Math.PI / 2.15;
    controls.minZoom = 0.42;
    controls.maxZoom = 4;
    controls.target.copy(reference);
    controls.update();
    built.current = { environment, study, controls, camera };

    const resizer = new ResizeObserver(() => {
      const width = Math.max(1, element.clientWidth);
      const height = Math.max(1, element.clientHeight);
      // Preserve the whole site on short and narrow viewports.
      const scale = Math.max(65, 81 / (width / height));
      camera.left = -scale * (width / height);
      camera.right = -camera.left;
      camera.top = scale;
      camera.bottom = -scale;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    });
    resizer.observe(element);

    const lost = (event: Event) => { event.preventDefault(); onUnavailable(); };
    renderer.domElement.addEventListener('webglcontextlost', lost);
    renderer.setAnimationLoop(() => {
      controls.update();
      renderer.render(scene, camera);
    });

    return () => {
      built.current = null;
      resizer.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', lost);
      renderer.setAnimationLoop(null);
      controls.dispose();
      free(environment);
      free(study);
      grid.geometry.dispose();
      const material = grid.material;
      for (const entry of Array.isArray(material) ? material : [material]) entry.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [onUnavailable]);

  useEffect(() => {
    const group = built.current?.environment;
    if (!group) return;
    surface(group, context.water, '#345d60', 0.015);
    surface(group, context.roadAreas, '#43554e', 0.02);
    for (const edge of context.roadEdges) trace(group, edge, '#74837a', 0.035, false, 0.65);
    for (const building of context.buildings) {
      if (building.subject) continue;
      for (const polygon of building.shape) {
        if (building.height === null) {
          trace(group, polygon[0], '#52655d', 0.07);
        } else {
          extrude(group, polygon, building.height, '#6b7b70', '#485f54');
        }
      }
    }
    return () => free(group);
  }, [context]);

  useEffect(() => {
    if (built.current) built.current.environment.visible = showContext;
  }, [showContext]);

  useEffect(() => {
    if (!built.current) return;
    const { study: group } = built.current;
    surface(group, [[scenario.parcel]], '#334f3c', 0.06);
    trace(group, scenario.parcel, '#dff1ce', 0.13);
    const a = scenario.parcel[scenario.frontage];
    const b = scenario.parcel[(scenario.frontage + 1) % scenario.parcel.length];
    trace(group, [a, b], '#ffcd88', 0.18, false);

    if (concept) {
      surface(group, concept.planting, '#387252', 0.075);
      surface(group, concept.paving, '#68776c', 0.08);
      for (const bay of concept.parking) trace(group, bay, '#baccc0', 0.1);
      extrude(group, [concept.footprint], concept.height, '#aee0b4', '#76ba9b');
      for (let i = 1; i <= scenario.storeys; i++) {
        trace(group, concept.footprint, '#dbffe6', i * scenario.floorHeight + 0.026, true, 0.82);
      }
    }

    if (evaluation && showEnvelope) {
      trace(group, evaluation.road.far, '#e5b878', 0.09, false, 0.8);
      const [x, y] = a;
      const [nx, ny] = evaluation.road.inward;
      for (const band of evaluation.envelope) {
        const roof = band.roof === 'scope' ? () => band.height : ([px, py]: Point) => {
          return Math.max(0.09, 2 * (scenario.roadWidth + (px - x) * nx + (py - y) * ny));
        };
        for (const polygon of band.region) volume(group, polygon, roof);
      }
    }
    return () => free(group);
  }, [concept, evaluation, scenario, showEnvelope]);

  useEffect(() => {
    if (!built.current) return;
    const { camera, controls } = built.current;
    camera.position.copy(cameraStart);
    controls.target.copy(reference);
    controls.update();
  }, [cameraReset]);

  useEffect(() => {
    if (!built.current) return;
    const { camera } = built.current;
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
  }, [zoom]);

  return <div className="scene-canvas" ref={host}>{unavailable && <p className="scene-hint">WebGL is unavailable in this browser.</p>}</div>;
}
