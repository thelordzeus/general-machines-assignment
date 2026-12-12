import * as THREE from 'three';
import type { Point, Ring } from '@/lib/types';

// Use the same samples after a style change, camera move or scenario update.
export function randomStream(seed: number) {
  let state = seed >>> 0;
  return () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
}

// All parts use the survey's x/y plane and heights in metres. Batch repeated
// details into instances so balconies, railings, vehicles and trees stay cheap to orbit.
type Part = 'box' | 'drum' | 'trunk' | 'leaf' | 'crown' | 'canopy' | 'shade';
type Instance = { transform: THREE.Matrix4; tint: THREE.Color };
type Paint = string | THREE.Color;
export type PartLibrary = Map<Part, { geometry: THREE.BufferGeometry; material: THREE.Material }>;

function shadeTexture() {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const r = Math.hypot(i % size - 31.5, Math.floor(i / size) - 31.5) / 32;
    pixels.set([255, 255, 255, 255 * (1 - Math.min(1, r * r)) ** 3], i * 4);
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

function geometry(part: Part) {
  if (part === 'box') return new THREE.BoxGeometry();
  if (part === 'drum') return new THREE.CylinderGeometry(.5, .5, 1, 14);
  if (part === 'trunk') return new THREE.CylinderGeometry(.32, .5, 1, 7);
  if (part === 'shade') return new THREE.PlaneGeometry().rotateX(-Math.PI / 2);

  if (part === 'leaf') return new THREE.IcosahedronGeometry(.5, 0);

  // A dense core with irregular, two-sided sprays along the surface. The
  // crown is shared by all broadleaf trees, including the street trees.
  const random = randomStream(339);
  const core = new THREE.IcosahedronGeometry(.43, 1);
  const vertices: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  function vertex(p: THREE.Vector3, light: number) {
    vertices.push(p.x, p.y, p.z);
    const n = p.clone().normalize();
    normals.push(n.x, n.y, n.z);
    const shade = (.76 + n.y * .23) * light;
    colors.push(shade, shade, shade);
  }
  function distortion(p: THREE.Vector3) {
    return 1 + .14 * Math.sin(8 * p.y + 5 * p.x) * Math.cos(10 * p.z - 5 * p.x);
  }
  const position = core.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(position, i);
    vertex(p.multiplyScalar(distortion(p.clone().normalize())), .65);
  }
  core.dispose();
  const sprays = part === 'canopy' ? 58 : 118;
  for (let i = 0; i < sprays; i++) {
    const direction = new THREE.Vector3().setFromSphericalCoords(1, Math.acos(2 * random() - 1), i * 2.4);
    const center = direction.clone().multiplyScalar((.39 + random() * .08) * distortion(direction));
    const tangent = new THREE.Vector3(random() - .5, random() - .5, random() - .5)
      .cross(direction).normalize().multiplyScalar(.06 + random() * (part === 'canopy' ? .098 : .075));
    const top = center.clone().addScaledVector(direction, .06 + random() * .11);
    const shade = .74 + random() * .66;
    vertex(center.clone().add(tangent), shade);
    vertex(center.clone().sub(tangent), shade);
    vertex(top, shade * 1.35);
    tangent.cross(direction);
    vertex(center.clone().add(tangent), shade);
    vertex(center.clone().sub(tangent), shade);
    vertex(top, shade);
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  mesh.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  mesh.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return mesh;
}

export class ModelParts {
  private batches: Record<Part, Instance[]> = { box: [], drum: [], trunk: [], leaf: [], crown: [], canopy: [], shade: [] };
  private part = new THREE.Object3D();

  add(kind: Part, color: Paint, x: number, y: number, elevation: number, width: number, depth: number,
    height: number, angle = 0, slope = 0) {
    const item = this.part;
    item.position.set(x, elevation, -y);
    item.rotation.set(0, angle, slope, 'YZX');
    item.scale.set(width, height, depth);
    item.updateMatrix();
    this.batches[kind].push({ transform: item.matrix.clone(), tint: new THREE.Color(color) });
  }

  shadow(x: number, y: number, width: number, depth = width, angle = 0, elevation = .096) {
    this.add('shade', '#1a2117', x, y, elevation, width, depth, 1, angle);
  }

  finish(group: THREE.Group, library: PartLibrary = new Map()) {
    for (const [kind, parts] of Object.entries(this.batches) as [Part, Instance[]][]) {
      if (!parts.length) continue;
      const shade = kind === 'shade';
      let model = library.get(kind);
      if (!model) {
        const foliage = kind === 'crown' || kind === 'canopy';
        const material = shade
          ? new THREE.MeshBasicMaterial({ map: shadeTexture(), transparent: true, depthWrite: false, opacity: .38 })
          : new THREE.MeshLambertMaterial({
            vertexColors: foliage, side: foliage ? THREE.DoubleSide : THREE.FrontSide,
          });
        model = { geometry: geometry(kind), material };
        library.set(kind, model);
      }
      const mesh = new THREE.InstancedMesh(model.geometry, model.material, parts.length);
      parts.forEach(({ transform, tint }, index) => {
        mesh.setMatrixAt(index, transform);
        mesh.setColorAt(index, tint);
      });
      mesh.castShadow = mesh.receiveShadow = !shade;
      group.add(mesh);
    }
  }
}

export function containsPoint([x, y]: Point, ring: Ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

// Tileable fine grain plus broad variations. The shape geometry UVs are in metres.
export function groundTexture(kind: 'lawn' | 'water' | 'street') {
  const size = 512;
  const pixels = new Uint8Array(size * size * 4);
  const random = randomStream(2185);
  const noise = Float32Array.from({ length: size * size }, random);
  function sample(x: number, y: number, step: number) {
    const x0 = x - x % step, y0 = y - y % step;
    const x1 = (x0 + step) % size, y1 = (y0 + step) % size;
    const u = x % step / step, v = y % step / step;
    return (noise[x0 + size * y0] * (1 - u) + noise[x1 + size * y0] * u) * (1 - v) +
      (noise[x0 + size * y1] * (1 - u) + noise[x1 + size * y1] * u) * v;
  }
  for (let i = 0; i < noise.length; i++) {
    const x = i % size, y = Math.floor(i / size);
    const mottling = sample(x, y, 64) * .45 + sample(x, y, 16) * .25 + sample(x, y, 4) * .30;
    const brightness = kind === 'water' ? 182 + 38 * mottling + 30 * sample(x, (y * 8) % size, 8)
      : kind === 'lawn' ? 128 + 72 * mottling + 55 * noise[i] : 193 + 26 * mottling + 36 * noise[i];
    pixels.set([brightness, brightness, brightness, 255], i * 4);
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.setScalar(1 / (kind === 'lawn' ? 24 : 32));
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}
