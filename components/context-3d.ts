import * as THREE from 'three';
import { signedArea } from '@/lib/geometry';
import type { ContextBuilding, ElevatedPoint, Point, Ring } from '@/lib/types';
import { ModelParts } from './model-materials';

const palette = ['#e8e7e0', '#ece9e3', '#edece8', '#e3e1db', '#dfdcd5', '#f3f2ee'].map((hex) => new THREE.Color(hex));

function openRing(ring: Ring) {
  const [x, y] = ring[0];
  const last = ring[ring.length - 1];
  return last[0] === x && last[1] === y ? ring.slice(0, -1) : ring;
}

// Bake the static city into one mesh and line layers. The study overlays can redraw independently.
export function cityBuildings(buildings: ContextBuilding[]) {
  const group = new THREE.Group();
  const details = new ModelParts();
  const positions: number[] = [];
  const colors: number[] = [];
  const roofEdges: number[] = [];
  const courses: number[] = [];
  const unknownHeightEdges: number[] = [];

  function vertex([x, y]: Point, height: number, color: THREE.Color) {
    positions.push(x, height, -y);
    colors.push(color.r, color.g, color.b);
  }

  for (const building of buildings) {
    const height = building.height;
    for (const polygon of building.shape) {
      const rings = polygon.map(openRing);
      if (height === null || height <= 0) {
        for (const ring of rings) {
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i];
            const b = ring[(i + 1) % ring.length];
            unknownHeightEdges.push(a[0], 0.055, -a[1], b[0], 0.055, -b[1]);
          }
        }
        continue;
      }
      const levels = Math.max(1, Math.min(24, Math.round(building.storeys ?? height / 3.4)));
      const roof = building.subject ? new THREE.Color('#679886') : palette[building.id % palette.length];
      const [outer, ...holes] = rings.map((ring) => ring.map(([x, y]) => new THREE.Vector2(x, y)));
      const points = rings.flat();
      for (const triangle of THREE.ShapeUtils.triangulateShape(outer, holes)) {
        for (const index of triangle) vertex(points[index], height, roof);
      }

      for (const ring of rings) {
        const winding = Math.sign(signedArea(ring));
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i];
          const b = ring[(i + 1) % ring.length];
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const length = Math.hypot(dx, dy);
          if (length < 0.025) continue;

          const nx = winding * dy / length;
          const ny = -winding * dx / length;
          const wall = roof.clone().multiplyScalar(.98);
          const base = wall.clone().multiplyScalar(.68);
          const grade = 0.035;
          vertex(a, grade, base); vertex(b, grade, base); vertex(b, height, wall);
          vertex(a, grade, base); vertex(b, height, wall); vertex(a, height, wall);

          roofEdges.push(a[0], height + 0.033, -a[1], b[0], height + 0.033, -b[1]);
          if (length > 1 && Math.hypot(a[0], a[1] + 30) < 130) {
            const angle = Math.atan2(dy, dx);
            const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
            details.add('box', '#f7f7f2', x - nx * .11, y - ny * .11, height + .14, length, .24, .29, angle);
            for (let dist = 1.5; dist < length; dist += 3) {
              const px = a[0] + dx * dist / length, py = a[1] + dy * dist / length;
              details.shadow(px, py, 8, 5, angle, .013);
              if (height > 4 && dist < length - .8) {
                for (let storey = 0; storey < levels; storey++) {
                  details.add('box', '#c7c8c4', px, py, (storey + .55) * height / levels, 1.55, .08, 1.4, angle);
                }
              }
            }
          }
          for (let floor = 1; floor < levels; floor++) {
            const y = height * floor / levels;
            courses.push(a[0] + nx * .025, y, -a[1] - ny * .025, b[0] + nx * .025, y, -b[1] - ny * .025);
          }
        }
      }
    }
  }

  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  mesh.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  mesh.computeVertexNormals();
  const city = new THREE.Mesh(mesh, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  city.castShadow = city.receiveShadow = true;
  group.add(city, mapLines(roofEdges, '#ffffff', .64), mapLines(courses, '#f9faf7', .5), mapLines(unknownHeightEdges, '#9a9990', .95));
  details.finish(group);
  return group;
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
