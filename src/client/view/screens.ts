// The painted pictures on ships' screens (shared/screens.ts): each painting loaded
// once and drawn once onto its picture's page of the renderers' screens sheet, with what code draws over it (its
// course); every screen showing the picture reads its own window of that page, cropped to fill it about its middle (a
// panel's region of it, for a console's row of small screens); and a scope's sweep, one texture every sweep turns.
// view/station.ts `Graphics` lays them on their screens.
import { fetchAsset } from "../../engine/assets";
import { artName } from "../../shared/art";
import { SCREEN_PAINTINGS, SCREEN_PICTURES, type PicturePoint, type ScreenPicture } from "../../shared/screens";

/** A plotted course: ochre, as the star map's, whatever the phosphor; its dash and stroke in source px. */
const COURSE = { stroke: "#F0B45A", glow: "rgba(224, 165, 78, 0.9)", width: 5, dash: [16, 11], ring: 26 } as const;
/** The sweep's phosphor (sRGB): the sensors' teal. */
const SWEEP_INK = [110, 236, 214] as const;

/** The picture with id `id`, or null for an unknown id. */
export const screenPicture = (id: string): ScreenPicture | null => SCREEN_PICTURES[id] ?? null;

const loads = new Map<string, Promise<ImageBitmap | null>>();
/**
 * The paintings the pictures `ids` show, each fetched once (later calls share it), by picture id; one with no painting
 * in the build (outside a served build, or new before its painting lands) is left out, and its screen shows its bare
 * glass.
 */
export async function loadScreenPictures(ids: Iterable<string>): Promise<ReadonlyMap<string, ImageBitmap>> {
  const wanted = [...new Set(ids)].filter(id => SCREEN_PICTURES[id]);
  const bitmaps = await Promise.all(wanted.map(id => {
    const painting = SCREEN_PICTURES[id]!.painting;
    let load = loads.get(painting);
    if (!load) {
      load = fetchAsset(`${artName("screen", painting)}.webp`)
        .then(async response => createImageBitmap(await response.blob()))
        .catch(() => null);
      loads.set(painting, load);
    }
    return load;
  }));
  return new Map(wanted.flatMap((id, k) => bitmaps[k] ? [[id, bitmaps[k]] as const] : []));
}

/**
 * Where panel `panel` of the picture (the whole painting when it has no panels) lands on a screen `w` × `h` (design px)
 * it fills, cropped about its middle: the region it shows (source px), its scale, a source pixel's place on the
 * screen, and the window of the painting the screen shows (left, top, right, bottom as fractions of the painting: the
 * uvs of its picture's page, `drawPicturePage`).
 */
export function pictureFit(picture: ScreenPicture, panel: number, w: number, h: number) {
  const [pw, ph] = SCREEN_PAINTINGS[picture.painting], [u0, v0, u1, v1] = picture.panels?.[panel] ?? [0, 0, 1, 1];
  const region = { x: u0 * pw, y: v0 * ph, w: (u1 - u0) * pw, h: (v1 - v0) * ph };
  const scale = Math.max(w / region.w, h / region.h), x = (w - region.w * scale) / 2 - region.x * scale, y = (h - region.h * scale) / 2 - region.y * scale;
  const window: [number, number, number, number] = [-x / scale / pw, -y / scale / ph, (w - x) / scale / pw, (h - y) / scale / ph];
  return { region, scale, window, place: ([px, py]: PicturePoint): [number, number] => [x + px * scale, y + py * scale] };
}

/** The screens sheet's page a picture is drawn on (`drawPicturePage`): one a picture, whatever screens show it. */
export const picturePage = (id: string) => `picture-${id}`;

/**
 * Draws the whole painting of `picture` (its `bitmap`) over a page `size` px square, stretched to fill it (a screen's
 * uvs, `pictureFit` `window`, undo the stretch), with its glass level to black and its marks over it: every screen of
 * the picture, whatever its panel or shape, reads its own window of the one page.
 */
export function drawPicturePage(ctx: CanvasRenderingContext2D, picture: ScreenPicture, bitmap: ImageBitmap, size: number): void {
  const [pw, ph] = SCREEN_PAINTINGS[picture.painting], sx = size / pw, sy = size / ph;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, 0, 0, size, size);
  if (picture.black) {
    // Its glass level to black, the rest stretched over it (once, as the page is drawn).
    const image = ctx.getImageData(0, 0, size, size), b = picture.black * 255, k = 255 / (255 - b);
    for (let i = 0; i < image.data.length; i += 4)
      for (let c = 0; c < 3; c++) image.data[i + c] = Math.max(0, (image.data[i + c]! - b) * k);
    ctx.putImageData(image, 0, 0);
  }
  if (picture.course) {
    // In the painting's own pixels, stretched as the painting is.
    ctx.save();
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    const { from, via, to } = picture.course;
    ctx.strokeStyle = COURSE.stroke;
    ctx.shadowColor = COURSE.glow;
    ctx.shadowBlur = COURSE.width * 2 * Math.sqrt(sx * sy);
    ctx.lineWidth = COURSE.width;
    ctx.lineCap = "round";
    ctx.setLineDash([...COURSE.dash]);
    ctx.beginPath(); ctx.moveTo(from[0], from[1]); ctx.quadraticCurveTo(via[0], via[1], to[0], to[1]); ctx.stroke();
    // The destination ringed, solid.
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(to[0], to[1], COURSE.ring, 0, 2 * Math.PI); ctx.stroke();
    ctx.restore();
  }
}

/**
 * The sweep's texture (a square page, drawn once): the beam up the page's middle to its top edge, a bright line with its
 * afterglow fading counter-clockwise behind it (the way it has come, turning clockwise), within the disc the page holds.
 * The glow is in the colour (sRGB-encoded linear light, as the sheets decode it), the disc opaque: the
 * renderer adds an added sprite's colour × its alpha.
 */
let sweepPage: HTMLCanvasElement | null = null;
export function sweepTexture(size: number): HTMLCanvasElement {
  if (sweepPage?.width === size) return sweepPage;
  const canvas = sweepPage = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!, image = ctx.createImageData(size, size), half = size / 2;
  const linear = SWEEP_INK.map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  const encode = (v: number) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const dx = (i + 0.5 - half) / half, dy = (j + 0.5 - half) / half, r = Math.hypot(dx, dy);
      if (r >= 1) continue;
      // Radians behind the beam: 0 on it, rising counter-clockwise.
      const behind = (2 * Math.PI - Math.atan2(dx, -dy)) % (2 * Math.PI);
      const glow = Math.max(Math.exp(-behind / 0.02), 0.12 * Math.exp(-behind / 0.8)) * Math.min(1, (1 - r) / 0.03);
      image.data.set([...linear.map(c => encode(c * glow)), 255], (j * size + i) * 4);
    }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
