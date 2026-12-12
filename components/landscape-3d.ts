import * as THREE from 'three';
import { bounds, pointToSegment } from '@/lib/geometry';
import type { MapContext, Point, Region, Ring } from '@/lib/types';
import { containsPoint, ModelParts, randomStream } from './model-materials';

const greens = ['#6d924e', '#869f54', '#4f773e', '#71934e', '#476f36', '#9ca95e'];
const cityGreens = ['#adb695', '#a7ad91', '#a1af98', '#c2c7ae', '#aeb39d'];

type Random = () => number;

function tree(parts: ModelParts, [x, y]: Point, r: number, random: Random, muted = false) {
  const h = r * (1.14 + 1.04 * random());
  const palette = muted ? cityGreens : greens;
  const tint = new THREE.Color(palette[Math.floor(random() * palette.length)]);
  const ground = muted ? .012 : .097;
  parts.shadow(x, y, r * 3.15, r * 3.15, 0, ground);
  parts.add('trunk', muted ? '#847660' : '#66533c', x, y, h / 2, r * .125, r * .13, h);
  parts.add('crown', tint.clone().multiplyScalar(.62), x, y, h - r * .06, r * 1.55, r * 1.55, r * 1.5, random());
  const clusters = muted ? 10 : 18;
  for (let i = 0; i < clusters; i++) {
    const t = i * 2.4, extent = Math.sqrt((i + .2) / clusters);
    const cx = x + Math.cos(t) * extent * r * .91;
    const cy = y + Math.sin(t) * extent * r * .91;
    const z = h + (.59 - extent * extent * .87 + random() * .46) * r;
    const d = (.56 + .54 * random()) * r * (muted ? 1.16 : .93);
    const color = tint.clone().multiplyScalar(1.36 - extent * .68 + random() * .32);
    parts.add('crown', color, cx, cy, z, d, d * .88, d * (.78 + random() * .36), t);
    if (i % 3 === 0) {
      const rise = z - h * .56;
      const branchLength = Math.hypot(cx - x, cy - y, rise);
      parts.add('trunk', '#776d54', (cx + x) / 2, (cy + y) / 2, z - rise / 2, r * .065, r * .065,
        branchLength, t, -Math.acos(rise / branchLength));
    }
    if (muted) continue;
    // Irregular silhouettes and sunlit tips around the canopy.
    for (let j = 0; j < 5; j++) {
      const a = random() * Math.PI * 2, v = random() * 1.9 - .48;
      const radius = Math.cos(v) * d * .46;
      const width = d * (.13 + random() * .16);
      parts.add('leaf', color.clone().multiplyScalar(.76 + random() * .65),
        cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, z + Math.sin(v) * d * .45,
        width, width * .84, width * .82, a, v);
    }
  }
}

// Curved fronds made of narrow paired leaflets with a drooping profile.
function palm(parts: ModelParts, [x, y]: Point, r: number, random: Random) {
  const height = r * (2.2 + random());
  parts.add('trunk', '#907856', x, y, height / 2, .33, .33, height);
  parts.shadow(x, y, 4);
  for (let i = 0; i < 14; i++) {
    const angle = i * 2.4;
    const spread = r * (.8 + random() * .6);
    const lift = random() * .92 + .35;
    const color = new THREE.Color(greens[i % greens.length]);
    for (let j = 0; j < 10; j++) {
      const t = (j + .5) / 10;
      const slope = Math.atan(lift - 2 * t);
      parts.add('leaf', color, x + spread * t * Math.cos(angle), y + spread * t * Math.sin(angle),
        height + spread * t * (lift - t), spread * .32, spread * .30 * (1 - t * t), .12, angle, slope);
    }
  }
}

function within(p: Point, polygon: Ring[]) {
  return containsPoint(p, polygon[0]) && polygon.slice(1).every(hole => !containsPoint(p, hole));
}

function clearance(p: Point, rings: Ring[]) {
  let distance = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      distance = Math.min(distance, pointToSegment(p, ring[i], ring[(i + 1) % ring.length]));
    }
  }
  return distance;
}

export function gardens(group: THREE.Group, planting: Region, footprint: Ring) {
  if (!planting.length) return;
  const random = randomStream(829);
  const parts = new ModelParts();
  const trees: Point[] = [];
  const { left, bottom, right, top } = bounds(planting.flat(2));
  const inside = (p: Point) => planting.some(poly => within(p, poly));
  const area = (right - left) * (top - bottom);
  const maxTrees = Math.min(90, Math.round(area / 118));
  // Group the canopy around the edges. Leave the façades, entrances and court visible.
  for (let i = 0; i < 1200 && trees.length < maxTrees; i++) {
    const p: Point = [left + random() * (right - left), bottom + random() * (top - bottom)];
    if (!inside(p)) continue;
    const d = clearance(p, planting.flat());
    const large = random() < .75;
    const radius = large ? 1.6 + random() * 2.25 : 1.4 + random() * 1.2;
    if (d < radius * .68 || (d > 6 && random() < .88) || clearance(p, [footprint]) < radius + 3) continue;
    if (trees.some(([x, y]) => Math.hypot(x - p[0], y - p[1]) < radius + 2.9)) continue;
    trees.push(p);
    if (large) tree(parts, p, radius, random);
    else palm(parts, p, radius, random);
  }
  const clusters = Math.min(170, Math.ceil(area / 48));
  for (let i = 0; i < clusters && trees.length; i++) {
    const [x, y] = trees[i % trees.length];
    const angle = random() * 6.28, offset = random() * 3;
    const p: Point = [x + Math.cos(angle) * offset, y + Math.sin(angle) * offset];
    if (!inside(p)) continue;
    const color = new THREE.Color(greens[Math.floor(random() * greens.length)]);
    for (let n = 0; n < 9; n++) {
      const q: Point = [p[0] + random() * 2 - 1, p[1] + random() * 2 - 1];
      if (!inside(q)) continue;
      const d = random() * 1.14 + .44;
      parts.add('crown', color.clone().multiplyScalar(.61 + random() * .67), ...q, d * .33, d, d, d * .84, random());
      parts.shadow(...q, d * 2.15);
    }
  }
  parts.finish(group);
}

// The streetscape is illustrative. Exclude mapped roads, water, footprints
// and the proposed parcel before placing any off-site vegetation.
export function streetscape(group: THREE.Group, context: MapContext, parcel: Ring) {
  const parts = new ModelParts();
  const random = randomStream(6108);
  const reach = 145;
  const shapes = [...context.roadAreas, ...context.water, ...context.buildings.flatMap(b => b.shape)]
    .map(polygon => ({ polygon, ...bounds(polygon[0]) }))
    .filter(b => b.left < reach && b.right > -reach && b.bottom < reach && b.top > -reach - 30);
  const trees: Point[] = [];
  function allowed(p: Point) {
    return !containsPoint(p, parcel) && !shapes.some(b => p[0] >= b.left && p[0] <= b.right &&
      p[1] >= b.bottom && p[1] <= b.top && within(p, b.polygon));
  }
  for (let i = 0; i < 2200; i++) {
    const p: Point = [(random() - .5) * 2 * reach, (random() - .5) * 2 * reach - 30];
    const radius = random() * 2.48 + 1.66;
    if (!allowed(p) || trees.some(([x, y]) => Math.hypot(x - p[0], y - p[1]) < radius + 3)) continue;
    if (clearance(p, [parcel]) < radius) continue;
    trees.push(p);
    tree(parts, p, radius, random, true);
  }
  parts.finish(group);
}
