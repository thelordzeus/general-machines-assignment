import * as THREE from 'three';
import { edges, signedArea } from '@/lib/geometry';
import type { Concept, Point, Ring } from '@/lib/types';
import { containsPoint, ModelParts, randomStream } from './model-materials';

const concrete = '#f7f3e8';
const glazing = ['#53666a', '#728585', '#3c4d50', '#61777d', '#7e9091', '#3b484c'];
const plants = ['#617732', '#7c9044', '#44602d', '#93a24e', '#436833'];

// Build the slabs directly from the solver polygon. Windows, fins and balcony
// screens are placed inward from each edge, with a shared roof datum.
export function residence(group: THREE.Group, concept: Concept) {
  const { footprint, height, storeys } = concept;
  const parts = new ModelParts();
  const random = randomStream(1048);
  const ring = signedArea(footprint) < 0 ? [...footprint].reverse() : footprint;
  const floor = height / storeys;
  const podium = .22;
  const roof = height - .46;
  const shape = new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y)));
  const slabGeometry = new THREE.ExtrudeGeometry(shape, { depth: .24, bevelEnabled: false }).rotateX(-Math.PI / 2);
  const slab = new THREE.InstancedMesh(slabGeometry, new THREE.MeshLambertMaterial({ color: concrete }), storeys);
  for (let i = 0; i < storeys; i++) {
    slab.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, i * floor, 0));
  }
  slab.castShadow = slab.receiveShadow = true;
  group.add(slab);

  const cap = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: .29, bevelEnabled: false }).rotateX(-Math.PI / 2),
    [new THREE.MeshLambertMaterial({ color: '#e4e0d4' }), new THREE.MeshLambertMaterial({ color: concrete })]);
  cap.position.y = roof - .29;
  cap.castShadow = cap.receiveShadow = true;
  group.add(cap);

  const sides = edges(ring);
  const lengths = sides.map(([[ax, ay], [bx, by]]) => Math.hypot(bx - ax, by - ay));
  const recess = Math.min(1.22, Math.min(...lengths) / 5);
  sides.forEach(([[ax, ay], [bx, by]], side) => {
    const span = lengths[side];
    const ux = (bx - ax) / span, uy = (by - ay) / span;
    const angle = Math.atan2(uy, ux);
    const point = (at: number, inward: number): Point => [ax + at * ux - inward * uy, ay + at * uy + inward * ux];
    function piece(paint: string, at: number, inward: number, bottom: number, length: number, depth: number, tall: number) {
      parts.add('box', paint, ...point(at, inward), bottom + tall / 2, length, depth, tall, angle);
    }
    function planter(at: number, inward: number, bottom: number, length: number) {
      piece('#c7b9a3', at, inward, bottom, length, .48, .38);
      for (let i = .17; i < length; i += .32) {
        const [x, y] = point(at - length / 2 + i, inward);
        parts.add('crown', plants[Math.floor(random() * plants.length)], x, y, bottom + .45, .62, .52, .25 + random() * .4, random());
      }
    }

    const bays = Math.max(1, Math.round(span / 4.25));
    const step = span / bays;
    const timber = concept.id === 'garden' ? '#906743' : '#c18a60';
    for (let i = 0; i < storeys; i++) {
      const level = floor * i + podium;
      const clear = (i === storeys - 1 ? roof - .28 : floor * (i + 1)) - level;
      piece('#273635', span / 2, recess + .05, level, span - .08, .08, clear);
      piece('#e4ded0', span / 2, .13, level + clear - .15, span, .26, .16);
      if (i > 0) {
        piece('#e9e2d6', span / 2, .14, level, span, .28, .25);
        piece('#4c5150', span / 2, .11, level + 1, span, .07, .065);
        const count = Math.ceil(span / .94);
        for (let n = 0; n < count; n++) piece('#50524a', span * n / count, .11, level + .25, .048, .055, .76);
      }
      for (let b = 0; b < bays; b++) {
        const start = b * step;
        const mid = start + step / 2;
        const hasScreen = (b + side) % 3 === 0;
        const glass = glazing[Math.floor(random() * glazing.length)];
        piece(glass, mid, recess, level + .12, step - .16, .065, clear - .33);
        piece('#232f2d', mid, recess - .05, level, .09, .1, clear);
        if (random() < .57) {
          const curtain = step * (.08 + .20 * random());
          piece('#b6b3a1', start + .18 + curtain / 2, recess - .045, level + .18, curtain, .04, clear - .48);
        }
        piece(concrete, start + .12, recess * .5, level, b === 0 ? .36 : .20, recess, clear);
        if (hasScreen) {
          piece('#805334', start + step * .18, .43, level, step * .26, .12, clear);
          for (let slat = 0; slat < 7; slat++) {
            piece(timber, start + step * (.05 + slat * .041), .27, level, .09, .24, clear);
          }
        } else if (i > 0 && random() < .6) {
          planter(mid, .34, level + .06, step * .66);
        }
      }
      piece(concrete, span - .14, .5 * recess, level, .28, recess, clear);
      if (i === 0 && span > 10) {
        for (let t = 1; t < span; t += 2.5) parts.shadow(...point(t, 0), 6, 5, angle);
      }
    }

    // Coping, rooftop planters and timber decking below the roof line.
    piece(concrete, span / 2, .11, roof, span, .22, height - roof);
    piece('#e5e1d5', span / 2, .12, height - .06, span, .27, .06);
    if (span > 12 && Math.min(...lengths) > 3.5) {
      piece('#b8b3a4', span / 2, .39, roof, span - .5, .36, .02);
      for (let run = 2; run < span - 5; run += 10.5) {
        if (random() < .72) planter(run + 1.8, .66, roof, 3.6);
      }
      if (side % 2 === 0) {
        const length = Math.min(8, span * .35);
        const center = span * .46;
        piece('#a28060', center, 2.14, roof, length, 2.5, .06);
        for (let t = .1; t < length; t += .22) {
          piece('#c29a75', center - length / 2 + t, 2.14, roof + .06, .175, 2.5, .025);
        }
        piece('#f5f0e2', center, 2.93, roof + .1, length - 1, .42, .33);
      }
    }
    // Only place roof equipment on a continuous run. Test each module so
    // smaller and rotated plates never inherit a full-size roof layout.
    if (side === sides.length - 1 && span > 14) {
      const rows = concept.id === 'taller-condo' ? 6 : 2;
      const columns = Math.min(10, Math.floor((span - 8) / 1.55));
      const start = (span - columns * 1.55) / 2;
      for (let row = 0; row < rows; row++) {
        const inward = (rows > 2 ? 6 : 2.55) + row * 1.94;
        for (let col = 0; col < columns; col++) {
          const at = start + (col + .5) * 1.55;
          if (![-1, 1].every(x => [-1, 1].every(y => containsPoint(point(at + x, inward + y), ring)))) continue;
          piece('#bdbcb2', at, inward, roof + .02, 1.53, 1.75, .16);
          piece('#516271', at, inward, roof + .18, 1.44, 1.66, .06);
          piece('#8f9ca1', at, inward, roof + .24, .026, 1.65, .01);
        }
      }
    }
    if (side === 0 && concept.id === 'taller-condo' && Math.min(...lengths) > 16) {
      for (let i = 0; i < 4; i++) {
        const at = span - 5.6;
        piece('#c5c3b6', at, 5 + i * 2.1, roof, 2.8, 1.8, .34);
        for (let j = 0; j < 8; j++) piece('#898b80', at, 4.4 + i * 2.1 + j * .17, roof + .34, 2.5, .1, .05);
      }
    }
  });
  parts.finish(group);
}

const paints = ['#fcfaf1', '#eff0e9', '#5c6a71', '#272e32', '#e6e4d9', '#a95139', '#95a1a0'];

export function vehicle(parts: ModelParts, cx: number, cy: number, angle: number, random: () => number) {
  const paint = paints[Math.floor(random() * paints.length)];
  const high = random() > .58;
  const glazing = high ? 1.31 : 1.17;
  const piece = (color: string, along: number, across: number, h: number, w: number, d: number, z: number, slope = 0) =>
    parts.add('box', color, cx + along * Math.cos(angle) - across * Math.sin(angle),
      cy + along * Math.sin(angle) + across * Math.cos(angle), h, w, d, z, angle, slope);
  parts.shadow(cx, cy, 8, 3.9, angle);
  piece('#313738', 0, 0, .33, 4.18, 1.76, .22);
  piece(paint, 0, 0, .67, 4.21, 1.77, .61);
  piece('#283436', -.17, 0, glazing, 2.48, 1.62, glazing - .70);
  piece('#314447', 1.17, 0, glazing, .93, 1.62, .13, -.61);
  piece('#283436', -1.49, 0, glazing, .78, 1.62, .13, .7);
  piece(paint, -.21, 0, glazing + .26, 2.13, 1.59, .145);
  for (const s of [-1, 1]) {
    piece('#f7eadd', 2.11, .6 * s, .77, .05, .46, .13);
    piece('#a5362c', -2.11, .65 * s, .75, .05, .35, .17);
    piece(paint, -.14, .81 * s, glazing, .08, .045, .6);
    for (const end of [-1, 1]) piece('#232726', 1.35 * end, .814 * s, .37, .59, .21, .56);
  }
}

export function parking(group: THREE.Group, bays: Ring[]) {
  const parts = new ModelParts();
  const random = randomStream(87);
  for (const bay of bays) {
    for (const [[ax, ay], [bx, by]] of edges(bay)) {
      const span = Math.hypot(ax - bx, ay - by);
      const angle = Math.atan2(by - ay, bx - ax);
      parts.add('box', '#fffbf2', (ax + bx) / 2, (ay + by) / 2, .09, span, .095, .012, angle);
    }
    if (random() < .57) {
      const [a, b] = edges(bay).find(([[x, y], [u, v]]) => Math.hypot(x - u, y - v) > 4) ?? [];
      if (!a || !b) continue;
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]) + (random() > .5 ? Math.PI : 0);
      vehicle(parts, (bay[0][0] + bay[2][0]) / 2, (bay[0][1] + bay[2][1]) / 2, angle, random);
    }
  }
  parts.finish(group);
}
