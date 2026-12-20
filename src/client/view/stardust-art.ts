// The ground's loot marker artwork: its stardust particles. Space has its own glint (space/glints.ts).
import type { Vec3 } from "../../engine/math";
import { linearColor } from "../../shared/look";

export const STARDUST_SHEET = "fx-stardust";
const SHEET = 512, CELL = 128;
const CENTRE = linearColor("#FFF5D2"), GOLD = linearColor("#FFD970"), RIM = linearColor("#C9821F");
const encode = (linear: number) => Math.round(255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055));

/** First cell: a supersampled four-point gold-white star inside a crisp ochre rim, premultiplied as GPU particles read it. */
export function paintStardustSheet(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SHEET;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(SHEET, CELL);
  const SAMPLES = 4, core = 0.72, colour: Vec3 = [0, 0, 0];
  for (let py = 0; py < CELL; py++) for (let px = 0; px < CELL; px++) {
    let cover = 0;
    colour[0] = colour[1] = colour[2] = 0;
    for (let sy = 0; sy < SAMPLES; sy++) for (let sx = 0; sx < SAMPLES; sx++) {
      const x = Math.abs(((px + (sx + 0.5) / SAMPLES) / CELL) * 2 - 1), y = Math.abs(1 - ((py + (sy + 0.5) / SAMPLES) / CELL) * 2);
      // A superellipse (|x|^0.6 + |y|^0.6 = 1) reaching 0.97 out.
      const out = (x ** 0.6 + y ** 0.6) ** (1 / 0.6) / 0.97;
      if (out > 1) continue;
      cover++;
      const hot = Math.max(0, 1 - out / core);
      for (let c = 0; c < 3; c++) colour[c] = colour[c]! + (out > core ? RIM[c]! : GOLD[c]! + (CENTRE[c]! - GOLD[c]!) * hot);
    }
    const o = (py * SHEET + px) * 4, n = SAMPLES * SAMPLES;
    for (let c = 0; c < 3; c++) image.data[o + c] = encode(colour[c]! / n);
    image.data[o + 3] = Math.round((cover / n) * 255);
  }
  context.putImageData(image, 0, 0);
  return canvas;
}
