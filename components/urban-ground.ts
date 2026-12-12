import * as THREE from 'three';
import { bounds, edges } from '@/lib/geometry';
import type { MapContext, Point, Polygon } from '@/lib/types';
import { ModelParts, randomStream } from './model-materials';
import { vehicle } from './residence-3d';

function pathOf(polygon: Polygon) {
  const path = new Path2D();
  for (const [start, ...points] of polygon) {
    path.moveTo(...start);
    for (const p of points) path.lineTo(...p);
    path.closePath();
  }
  return path;
}

export interface StreetTree { p: Point; radius: number; seed: number }

// Rasterise the same polygons used in the plan once. This keeps landscaping
// and vehicles out of restricted areas without a polygon search per candidate.
export function urbanGround(group: THREE.Group, context: MapContext) {
  const size = 2048;
  const { left, right, top, bottom } = bounds(context.coverage);
  const x0 = (left + right) / 2, y0 = (top + bottom) / 2;
  const scale = size / Math.ceil(Math.max(right - left, top - bottom) + 12);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.setTransform(scale, 0, 0, -scale, size / 2 - x0 * scale, size / 2 + y0 * scale);
  ctx.lineJoin = 'round';
  const blocks = context.buildings.filter(b => b.height && !b.subject).flatMap(b => b.shape.map(pathOf));
  const outlines = context.buildings.filter(b => !b.height || b.subject).flatMap(b => b.shape.map(pathOf));
  const roads = context.roadAreas.map(pathOf);
  const water = context.water.map(pathOf);
  const site = pathOf([context.coverage]);
  function paint(paths: Path2D[], tint: string, border = 0) {
    ctx.fillStyle = ctx.strokeStyle = tint;
    if (border) ctx.lineWidth = border;
    for (const path of paths) {
      ctx.fill(path, 'evenodd');
      if (border) ctx.stroke(path);
    }
  }
  ctx.save();
  ctx.clip(site);
  paint([site], '#00ff00');
  paint(roads, '#ff0000');
  paint([...blocks, ...outlines, ...water], '#000000');
  const mask = ctx.getImageData(0, 0, size, size).data;
  function allows(x: number, y: number, channel: 0 | 1) {
    const i = Math.floor(size / 2 + (x - x0) * scale), j = Math.floor(size / 2 - (y - y0) * scale);
    return i >= 0 && i < size && j >= 0 && j < size && mask[4 * (j * size + i) + channel] === 255;
  }

  const traffic = new ModelParts();
  const random = randomStream(586);
  const cars: Point[] = [];
  for (const line of context.roadLines) {
    for (let i = 1; i < line.length; i++) {
      const [x, y] = line[i - 1];
      const dx = line[i][0] - x, dy = line[i][1] - y;
      const span = Math.hypot(dx, dy);
      if (span < 10) continue;
      for (let at = 5 + random() * 23; at < span - 4; at += 18 + random() * 37) {
        const side = random() > .5 ? 1 : -1;
        const pos = (along: number, across: number): Point => [
          x + (dx * along - dy * across) / span, y + (dy * along + dx * across) / span,
        ];
        const center = pos(at, 1.47 * side);
        if (cars.some(([cx, cy]) => Math.hypot(cx - center[0], cy - center[1]) < 7)) continue;
        if (![-2.2, 2.2].every(end => [.5, 2.45].every(d => allows(...pos(at + end, side * d), 0)))) continue;
        cars.push(center);
        vehicle(traffic, ...center, Math.atan2(dy, dx) + (side === 1 ? 0 : Math.PI), random);
      }
    }
  }
  traffic.finish(group);

  const trees: StreetTree[] = [];
  const planting = randomStream(4710);
  const spacing = 6;
  for (let i = left; i < right; i += spacing) {
    for (let j = bottom; j < top; j += spacing) {
      const x = i + spacing * planting(), y = j + spacing * planting();
      const radius = 1.45 + 2.8 * planting();
      const d = radius * .65;
      if (!allows(x, y, 1) || !allows(x - d, y, 1) || !allows(x + d, y, 1) ||
        !allows(x, y - d, 1) || !allows(x, y + d, 1)) continue;
      trees.push({ p: [x, y], radius, seed: Math.floor(planting() * 4294967296) });
    }
  }

  // Soften the change from grass to forecourts and put contact shade under
  // the walls. All of the colour and shadow bands share one ground texture.
  paint([site], '#aebd84');
  paint(water, '#97ab7b', 7);
  paint(water, '#869f72', 3.4);
  paint(water, '#b7b6a0', 1.7);
  paint(blocks, '#c0c29f', 9);
  paint(blocks, '#cec9b7', 7.3);
  paint(roads, '#bdbba9', 5.2);
  paint(roads, '#dbd5c4', 3.9);
  paint(roads, '#a7a69b', 1.4);
  paint(roads, '#e6deca', .78);
  paint(blocks, '#2d32231a', 3.8);
  paint(blocks, '#222b2033', 1.85);
  paint(blocks, '#20292373', .85);
  ctx.restore();

  const noise = randomStream(25);
  const surface = ctx.getImageData(0, 0, size, size);
  for (let i = 0; i < surface.data.length; i += 4) {
    const delta = (noise() - .5) * 19;
    for (let n = 0; n < 3; n++) surface.data[i + n] += delta;
  }
  ctx.putImageData(surface, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const geometry = new THREE.PlaneGeometry(size / scale, size / scale);
  geometry.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map, alphaTest: .5 }));
  ground.position.set(x0, -.006, -y0);
  ground.receiveShadow = true;
  group.add(ground);
  return trees;
}
