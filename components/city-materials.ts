import * as THREE from 'three';
import { randomStream } from './model-materials';

// A bay occupies one cell, including a margin to keep the adjacent styles out
// of the mipmaps. Colours are modulated by the plaster tint of each building.
export const bay = { render: 0, window: 1, sliding: 2, balcony: 3, shutters: 4, entrance: 5, shop: 6, garage: 7 };
const cell = 128;
const variants = 8;

function texture(ctx: CanvasRenderingContext2D, tiled: boolean) {
  const map = new THREE.CanvasTexture(ctx.canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  if (tiled) map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide, vertexColors: true });
}

function canvas(size: number) {
  const image = document.createElement('canvas');
  image.width = image.height = size;
  return image.getContext('2d')!;
}

function facade() {
  const ctx = canvas(cell * variants);
  const random = randomStream(836);
  function rect(x: number, y: number, w: number, h: number, color: string | CanvasGradient) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  function fade(y: number, height: number, start: string, end: string) {
    const tint = ctx.createLinearGradient(0, y, 0, y + height);
    tint.addColorStop(0, start);
    tint.addColorStop(1, end);
    return tint;
  }
  function glazing(x: number, y: number, w: number, h: number, panes: number, door = false) {
    const metal = random() > .55 ? '#c4c3b9' : '#565852';
    rect(x, y + 3, w + 2, h + 4, '#52473642');
    rect(x - 2, y - 2, w + 4, h + 5, '#fdfbf2');
    rect(x, y, w, h, '#424744');
    rect(x + 2, y + 3, w - 4, h - 5, metal);
    const size = (w - 6) / panes;
    for (let i = 0; i < panes; i++) {
      const left = x + 4 + i * size;
      const light = random();
      rect(left, y + 5, size - 2, h - 9, fade(y, h, '#364545', light > .6 ? '#a6b7b6' : '#70868e'));
      rect(left, y + 5, size - 2, h * .32, '#1c252b42');
      if (light > .63) {
        const curtain = (size - 2) * (.4 + random() * .6);
        rect(left, y + 5, curtain, h - 9, light > .86 ? '#f5e9d7b8' : '#e3dfd279');
        for (let j = 2; j < curtain; j += 4) rect(left + j, y + 5, 1, h - 9, '#1f2a3026');
      }
      rect(left, y + 6, 1, h - 10, '#edf8fc83');
    }
    rect(x, y, w, h * .26, fade(y, h * .26, '#14151180', '#14151100'));
    if (door) rect(x + 2, y + h * .24, w - 4, 2, metal);
    else rect(x - 3, y + h, w + 6, 3, '#ffffff');
  }

  for (let row = 0; row < variants; row++) {
    for (let v = 0; v < variants; v++) {
      ctx.save();
      ctx.translate(v * cell, row * cell);
      rect(0, 0, cell, cell, fade(0, cell, '#cac5ba', '#fcfbf9'));
      rect(0, 0, cell, 26, fade(0, 26, '#25282645', '#25282600'));
      if (row === bay.window) {
        glazing(29, 32, 70, 56, 2);
      } else if (row === bay.sliding) {
        glazing(14, 24, 100, 66, v % 2 ? 3 : 4);
      } else if (row === bay.balcony) {
        rect(5, 6, 118, 115, fade(6, 115, '#8d8577', '#dadacf'));
        glazing(15, 23, 98, 91, 3, true);
        for (let j = 10; j < 120; j += 9) rect(j, 80, 1.6, 36, '#383f3e');
        rect(7, 78, 114, 3, '#404643');
        rect(7, 81, 114, 1, '#ece4da');
      } else if (row === bay.shutters) {
        glazing(27, 29, 74, 63, 2);
        for (const x of [10, 101]) {
          rect(x, 29, 17, 65, '#927963');
          for (let j = 31; j < 91; j += 4) rect(x + 1, j, 15, 2, '#5e5144');
        }
      } else if (row === bay.entrance) {
        glazing(64, 35, 49, 54, 2);
        rect(15, 30, 43, 94, '#534337');
        for (let j = 21; j < 54; j += 5) rect(j, 36, 4, 84, '#896951');
        rect(46, 78, 2, 16, '#eeddbc');
      } else if (row === bay.shop) {
        glazing(7, 20, 114, 102, 4, true);
        rect(9, 99, 110, 16, '#555f59');
      } else if (row === bay.garage) {
        rect(10, 27, 108, 101, '#67655d');
        for (let y = 33; y < 124; y += 5) rect(13, y, 102, 4, '#abaca8');
      }
      rect(0, 117, cell, 3, '#5e554d1c');
      rect(0, 120, cell, 8, '#efeee9');
      ctx.restore();
    }
  }
  return texture(ctx, false);
}

function roof(pitched: boolean) {
  const ctx = canvas(512);
  const random = randomStream(234);
  const height = pitched ? 32 : 128;
  const width = pitched ? 16 : 128;
  for (let y = 0; y < 512; y += height) {
    for (let x = 0; x < 512; x += width) {
      const shade = pitched ? Math.round(214 + random() * 34) : Math.round(221 + random() * 15);
      ctx.fillStyle = 'rgb(' + shade + ',' + shade + ',' + shade + ')';
      ctx.fillRect(x, y, width, height);
      if (pitched) {
        const curve = ctx.createLinearGradient(x, y, x + width, y);
        curve.addColorStop(0, '#271c154d');
        curve.addColorStop(.6, '#ffffff31');
        curve.addColorStop(1, '#271c1533');
        ctx.fillStyle = curve;
        ctx.fillRect(x, y, width, height);
      }
      ctx.fillStyle = pitched ? '#231f174d' : '#5d544620';
      ctx.fillRect(x, y, width, 2);
      ctx.fillRect(x, y, 1, height);
    }
  }
  return texture(ctx, true);
}

export function cityMaterials() {
  return { facade: facade(), terrace: roof(false), tiles: roof(true) };
}
