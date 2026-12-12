import * as THREE from 'three';
import { bounds, cross, dot, edges, length, minus, multiply, plus, pointToSegment, signedArea } from '@/lib/geometry';
import type { ContextBuilding, ElevatedPoint, Point, Polygon, Ring } from '@/lib/types';
import { bay, cityMaterials } from './city-materials';
import { containsPoint, ModelParts, type PartLibrary, randomStream } from './model-materials';

const plaster = ['#fbf6eb', '#f0ebe0', '#e9e5d9', '#fff5e4', '#e6dfd2', '#e6ebdf', '#e8e3da', '#f2d9bf'];
const tileColors = ['#ab6d56', '#b9775b', '#9b6453', '#886255', '#7a8587', '#636f78', '#748081', '#927564', '#7e909c'];
const terraces = ['#d3cabc', '#d3d3ca', '#d2cbbb', '#c8c3b5', '#c1c1b6'];
const shades = ['#819391', '#97866e', '#787d7d', '#8d9a95', '#b08973'];
const trim = new THREE.Color('#f7f5ec');

function openRing(ring: Ring) {
  const [x, y] = ring[0];
  const last = ring[ring.length - 1];
  return last[0] === x && last[1] === y ? ring.slice(0, -1) : ring;
}

// Collect indexed faces per material and map tile. A street block outside the
// camera frustum can then be skipped, without switching to a box representation.
class Faces {
  positions: number[] = [];
  colors: number[] = [];
  uv: number[] = [];
  indices: number[] = [];

  point([x, y]: Point, z: number, color: THREE.Color, u: number, v: number, light = 1) {
    this.positions.push(x, z, -y);
    this.uv.push(u, v);
    this.colors.push(color.r * light, color.g * light, color.b * light);
  }

  wall(a: Point, b: Point, z: number, za: number, zb: number, color: THREE.Color, style: number, variation: number) {
    const start = this.positions.length / 3;
    const u = variation / 8, v = 1 - (style + 1) / 8;
    const light = z < .1 ? .66 : .95;
    this.point(a, z, color, u + .005, v + .005, light);
    this.point(b, z, color, u + .12, v + .005, light);
    this.point(b, zb, color, u + .12, v + .12);
    this.point(a, za, color, u + .005, v + .12);
    this.indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }

  finish(group: THREE.Group, material: THREE.Material) {
    if (!this.positions.length) return;
    const mesh = new THREE.BufferGeometry();
    mesh.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    mesh.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    mesh.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    mesh.setIndex(this.indices);
    mesh.computeVertexNormals();
    const object = new THREE.Mesh(mesh, material);
    object.castShadow = object.receiveShadow = true;
    group.add(object);
  }
}

// The long edge defines the local axes for ridges, tile courses and roof equipment.
function roofAxes(ring: Ring) {
  const vector = edges(ring).map(([a, b]) => minus(b, a)).sort((a, b) => length(b) - length(a))[0];
  let axis = multiply(vector, 1 / length(vector));
  const coordinates = (p: Point): Point => [dot(axis, p), cross(axis, p)];
  let box = bounds(ring.map(coordinates));
  if (box.top - box.bottom > box.right - box.left) {
    axis = [-axis[1], axis[0]];
    box = bounds(ring.map(coordinates));
  }
  const midX = (box.left + box.right) / 2, midY = (box.top + box.bottom) / 2;
  const local = (p: Point): Point => [dot(axis, p) - midX, cross(axis, p) - midY];
  const world = (x: number, y: number): Point => [
    axis[0] * (x + midX) - axis[1] * (y + midY), axis[1] * (x + midX) + axis[0] * (y + midY),
  ];
  return { width: box.right - box.left, depth: box.top - box.bottom, angle: Math.atan2(axis[1], axis[0]), local, world };
}

type Axes = ReturnType<typeof roofAxes>;
type Random = () => number;

// Clip the triangulated footprint and its outer edges to one roof slope.
// This also preserves courtyards and stepped, L-shaped and concave plans.
function clip(points: Ring, distance: (p: Point) => number, closed: boolean) {
  if (!points.length) return points;
  const result: Ring = [];
  let a = closed ? points[points.length - 1] : points[0];
  let da = distance(a);
  for (const b of points) {
    const db = distance(b);
    if ((da < 0) !== (db < 0)) result.push(plus(a, multiply(minus(b, a), da / (da - db))));
    if (db >= 0) result.push(b);
    a = b;
    da = db;
  }
  return result;
}

function roofSurface(surface: Faces, walls: Faces, parts: ModelParts, axes: Axes, rings: Polygon, color: THREE.Color,
  wallColor: THREE.Color, height: number, rise: number, hip: boolean) {
  const { width, depth, local, world } = axes;
  const points = rings.flat();
  const [outer, ...holes] = rings.map(ring => ring.map(([x, y]) => new THREE.Vector2(x, y)));
  const triangles = THREE.ShapeUtils.triangulateShape(outer, holes).map(t => t.map(i => local(points[i])));
  const planes = rise ? [
    ([, y]: Point) => depth / 2 - y, ([, y]: Point) => depth / 2 + y,
  ] : [() => 0];
  if (hip) planes.push(([x]) => (width / 2 - x) * 1.2, ([x]) => (width / 2 + x) * 1.2);
  const base = height - (rise || .27);
  for (const [side, plane] of planes.entries()) {
    const others = planes.filter(other => other !== plane);
    const z = (p: Point) => base + plane(p) * rise * 2 / depth;
    const cut = (ring: Ring, closed: boolean) => others.reduce((face, other) => clip(face, p => other(p) - plane(p), closed), ring);
    const along = side < 2 ? 0 : 1;
    for (const triangle of triangles) {
      const face = cut(triangle, true);
      if (face.length < 3) continue;
      const first = surface.positions.length / 3;
      for (const p of face) surface.point(world(...p), z(p), color, p[along] / 5, p[1 - along] / 5);
      for (let i = 2; i < face.length; i++) surface.indices.push(first, first + i - 1, first + i);
      if (!rise) continue;
      // Cap only the ridges shared by two slopes, once per seam.
      for (const [a, b] of edges(face)) {
        if (planes.slice(side + 1).some(other => Math.abs(other(a) - plane(a)) + Math.abs(other(b) - plane(b)) < .001)) {
          beam(parts, world(...a), world(...b), z(a), z(b), color, .15, .13);
        }
      }
    }
    if (!rise) continue;
    for (const ring of rings) {
      for (const edge of edges(ring)) {
        const [a, b] = cut(edge.map(local), false);
        if (!a || !b || length(minus(b, a)) < .02) continue;
        const start = world(...a), end = world(...b);
        if (Math.max(z(a), z(b)) > base + .001) walls.wall(start, end, base, z(a), z(b), wallColor, bay.render, 0);
        beam(parts, start, end, z(a) - .07, z(b) - .07, color, .42, .16);
      }
    }
  }
}

function beam(parts: ModelParts, a: Point, b: Point, za: number, zb: number, tint: THREE.Color, wide: number, thick: number) {
  const [dx, dy] = minus(b, a);
  const span = Math.hypot(dx, dy);
  if (span < .015) return;
  parts.add('box', tint, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (za + zb) / 2,
    Math.hypot(span, zb - za) + .04, wide, thick, Math.atan2(dy, dx), Math.atan2(zb - za, span));
}

function roofEquipment(parts: ModelParts, rings: Polygon, axes: Axes, deck: number, random: Random) {
  const { width, depth, angle, world } = axes;
  const boundary = rings.flatMap(edges);
  const occupied: Point[] = [];
  const count = Math.min(12, Math.ceil(Math.abs(signedArea(rings[0])) / 110));
  for (let i = 0; i < count * 8 && occupied.length < count; i++) {
    const x = width * (random() - .5), y = depth * (random() - .5);
    const center = world(x, y);
    if (!containsPoint(center, rings[0]) || rings.slice(1).some(hole => containsPoint(center, hole))) continue;
    if (occupied.some(p => length(minus(p, center)) < 4.2)) continue;
    const space = Math.min(...boundary.map(([a, b]) => pointToSegment(center, a, b)));
    if (space < 1.5) continue;
    const large = !occupied.length && space > 2.55 && width * depth > 135 && random() > .2;
    occupied.push(center);
    function box(color: string, dx: number, dy: number, z: number, w: number, d: number, h: number) {
      parts.add('box', color, ...world(x + dx, y + dy), deck + z, w, d, h, angle);
    }
    parts.shadow(...center, large ? 10 : 6, large ? 7 : 4.5, angle, deck + .023);
    if (large) {
      box('#d8d4c8', 0, 0, .81, 3.5, 2.7, 1.62);
      box('#898477', 0, 0, 1.59, 3.6, 2.8, .08);
      box('#f1eee1', 0, 0, 1.69, 3.85, 3.1, .14);
      box('#7e847f', -.62, -1.36, .75, .81, .04, 1.5);
      for (let n = 0; n < 4; n++) box('#837d70', .69, -1.36, 1.12 + n * .105, 1.1, .07, .065);
    } else if (random() < .23) {
      box('#848880', 0, 0, .105, 1.58, 1.58, .21);
      parts.add('drum', '#babbaf', ...center, deck + .96, 1.29, 1.29, 1.54);
      for (const h of [.34, 1, 1.64]) parts.add('drum', '#e8e7dc', ...center, deck + h, 1.35, 1.35, .075);
      parts.add('drum', '#848983', ...center, deck + 1.77, .7, .7, .12);
    } else if (random() < .34 && space > 1.95) {
      box('#a8a9a1', 0, 0, .18, 3.3, 1.83, .13);
      for (let panel = -1; panel <= 1; panel++) box('#516475', panel * 1.06, 0, .29, 1, 1.68, .12);
    } else {
      box('#e8e5da', 0, 0, .37, 1.65, .91, .72);
      for (const offset of [-.39, .39]) {
        parts.add('drum', '#727a79', ...world(x + offset, y), deck + .75, .62, .62, .05);
      }
      box('#a9aba7', 0, 0, .08, 2.05, 1.04, .16);
    }
  }
}

function architecture(building: ContextBuilding, rings: Polygon, height: number, parts: ModelParts, walls: Faces, flat: Faces, sloped: Faces) {
  const random = randomStream(Math.imul(building.id, 2654435761));
  const pick = (colors: string[]) => colors[Math.floor(random() * colors.length)];
  const axes = roofAxes(rings[0]);
  const { width, depth } = axes;
  if (depth < .02) return;
  const small = height < 10.5 && depth < 21 && width < 38;
  const pitched = small && random() < .74 && Math.abs(signedArea(rings[0])) > width * depth * .54;
  const rise = pitched ? Math.min(height * .24, depth * (.18 + random() * .14), 3.1) : 0;
  const hip = pitched && random() < .67;
  const eave = height - (rise || .27);
  const levels = Math.max(1, Math.min(24, Math.round(building.storeys ?? eave / 3.2)));
  const floor = (eave - .04) / levels;
  const roof = new THREE.Color(building.subject ? '#729a87' : pick(pitched ? tileColors : terraces));
  const wall = new THREE.Color(pick(plaster));
  const accent = pick(shades);
  const windows = small ? [bay.window, bay.shutters, bay.sliding] : [bay.sliding, bay.window, bay.sliding];
  const style = windows[Math.floor(random() * windows.length)];
  const shops = !building.subject && random() < .25;
  roofSurface(pitched ? sloped : flat, walls, parts, axes, rings, roof, wall, height, rise, hip);
  if (!pitched && height > 3) roofEquipment(parts, rings, axes, eave, randomStream(building.id));

  for (const [index, ring] of rings.entries()) {
    const winding = Math.sign(signedArea(ring)) * (index ? -1 : 1);
    for (const [a, b] of edges(ring)) {
      const delta = minus(b, a);
      const span = length(delta);
      if (span < .025) continue;
      const axis = multiply(delta, 1 / span);
      const angle = Math.atan2(axis[1], axis[0]);
      function piece(color: string | THREE.Color, along: number, out: number, z: number, w: number, d: number, h: number) {
        parts.add('box', color, a[0] + axis[0] * along + axis[1] * winding * out,
          a[1] + axis[1] * along - axis[0] * winding * out, z, w, d, h, angle);
      }
      const center = span / 2;
      const bays = Math.max(1, Math.round(span / (small ? 3.45 : 3.15)));
      const step = span / bays;
      const balcony = span > 5.8 && levels > 1 && (building.subject || random() < (small ? .24 : .58));
      const entrance = span > 4 && random() > .38 ? Math.floor(random() * bays) : -1;
      const bayHeight = Math.min(floor, 4.6);
      const upper = floor - bayHeight;
      const clerestory = upper >= 3 && span > 1.6;
      if (!pitched) piece(trim, center, -.075, height - .15, span + .11, .23, .3);
      if (span > 2) {
        piece(trim, center, .03, eave - .11, span, balcony ? 1.17 : .26, .19);
        if (shops) piece(accent, center, .54, bayHeight * .83, span, 1.23, .15);
        if (balcony) {
          for (let i = 0; i <= bays; i += 2) piece(trim, i * step, .18, eave / 2, .19, .53, eave);
        }
      }
      for (let level = 0; level < levels; level++) {
        const z = .04 + floor * level;
        // Keep doors at human scale even for tall, single-storey buildings.
        if (upper > 0) {
          if (!clerestory) walls.wall(a, b, z + bayHeight, z + floor, z + floor, wall, bay.render, 0);
          if (span > 2) {
            piece(trim, center, .11, z + bayHeight, span, .34, .14);
            if (upper > 1.35) {
              for (let n = 0; n < 3; n++) piece(accent, center, .025, z + floor - .55 - .16 * n, span * .89, .09, .095);
            }
          }
        }
        if (level && span > 1.7) {
          piece(trim, center, balcony ? .28 : .02, z, span, balcony ? .82 : .25, .16);
          if (balcony) {
            piece('#9baba9', center, .62, z + .5, span, .064, .75);
            piece('#565b59', center, .62, z + .92, span, .083, .075);
          }
        }
        for (let i = 0; i < bays; i++) {
          const start = plus(a, multiply(axis, i * step));
          const end = plus(a, multiply(axis, (i + 1) * step));
          const panel = span < 1.5 ? bay.render : level ? (balcony ? bay.balcony : style)
            : shops ? bay.shop : i === entrance ? bay.entrance : small && random() < .18 ? bay.garage : style;
          walls.wall(start, end, z, z + bayHeight, z + bayHeight, wall, panel, Math.floor(random() * 8));
          if (clerestory) {
            const panels = Math.ceil(upper / 5.5);
            const pitch = upper / panels;
            for (let n = 0; n < panels; n++) {
              const sill = z + bayHeight + n * pitch;
              walls.wall(start, end, sill, sill + pitch, sill + pitch, wall, bay.sliding, (n + i) % 8);
              piece(accent, (i + .5) * step, .17, sill + pitch * .87, step * .94, .5, .11);
            }
            piece(trim, i * step, .095, z + bayHeight + upper / 2, .17, .28, upper);
          }
          if (!level && !shops && i === entrance) piece(accent, step * (i + .5), .4, z + bayHeight * .83, step, .92, .11);
        }
      }
    }
  }
}

function cityBuildings(buildings: ContextBuilding[], materials: ReturnType<typeof cityMaterials>, library: PartLibrary) {
  const group = new THREE.Group();
  const unknownHeightEdges: number[] = [];
  const tiles = new Map<string, ContextBuilding[]>();
  for (const building of buildings) {
    const [x, y] = building.shape[0][0][0];
    const key = Math.floor(x / 112) + ',' + Math.floor(y / 112);
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key)!.push(building);
  }
  for (const buildings of tiles.values()) {
    const details = new ModelParts();
    const walls = new Faces(), terraces = new Faces(), roofs = new Faces();
    for (const building of buildings) {
      for (const polygon of building.shape) {
        const rings = polygon.map(openRing);
        if (building.height && building.height > 0) {
          architecture(building, rings, building.height, details, walls, terraces, roofs);
        } else {
          for (const [a, b] of rings.flatMap(edges)) unknownHeightEdges.push(a[0], .055, -a[1], b[0], .055, -b[1]);
        }
      }
    }
    walls.finish(group, materials.facade);
    terraces.finish(group, materials.terrace);
    roofs.finish(group, materials.tiles);
    details.finish(group, library);
  }
  if (unknownHeightEdges.length) group.add(mapLines(unknownHeightEdges, '#827f73', .95));
  return group;
}

export function addCity(buildings: ContextBuilding[], neighborhood: THREE.Group, filed: THREE.Group) {
  const materials = cityMaterials();
  const library: PartLibrary = new Map();
  neighborhood.add(cityBuildings(buildings.filter(b => !b.subject), materials, library));
  filed.add(cityBuildings(buildings.filter(b => b.subject), materials, library));
}

function mapLines(positions: number[], color: string, opacity: number) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, opacity, transparent: true, depthWrite: false, toneMapped: false }));
}

export function mapEdges(paths: Ring[], color: string, height: number, opacity: number, dashed = false) {
  const positions: number[] = [];
  const append = ([x, y, z]: ElevatedPoint) => positions.push(x, z, -y);
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1];
      const [bx, by] = path[i];
      const length = Math.hypot(bx - ax, by - ay);
      if (!dashed || length < 4) {
        append([ax, ay, height]);
        append([bx, by, height]);
        continue;
      }
      for (let offset = 0; offset < length; offset += 5.4) {
        const start = offset / length;
        const end = Math.min(offset + 2.6, length) / length;
        append([ax + (bx - ax) * start, ay + (by - ay) * start, height]);
        append([ax + (bx - ax) * end, ay + (by - ay) * end, height]);
      }
    }
  }
  return mapLines(positions, color, opacity);
}
