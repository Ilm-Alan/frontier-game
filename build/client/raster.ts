import sharp from "sharp";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { CONTENT } from "../../src/shared/content";
import { artName, PAINTED_KINDS, PAINTED_MANIFEST, showpieceName, type PaintedKind, type PaintedManifest } from "../../src/shared/art";
import { SCREEN_PAINTINGS, type ScreenPaintingId } from "../../src/shared/screens";
import { DECAL_PAINTINGS, type DecalPaintingId } from "../../src/shared/decals";
import { PAINTINGS_DIR, paintingFile, paintingIds, recordFile, showpieceOf } from "./paintings";
import { filesHash, writeWhole } from "../core/cache";
import { webpOptions, writeEncoded, type RasterResult, type WebpEncoding } from "../core/webp";

/**
 * Each output's encoding, kept by the size and modification time of its sources (as build/client/stamp.ts keys this
 * data), what is done to them and this module's code (sharp is pinned by bun.lock, which `filesHash` covers), so a build
 * encodes only what changed. `<target name>-<key>` holds the bytes, beside it `.json` their size.
 */
const RASTER_CACHE = resolve(import.meta.dir, "../../.generated/raster");
let rasterCode: Promise<string> | undefined;

async function cachedRaster(target: string, sources: readonly string[], recipe: unknown,
  encode: () => Promise<{ data: Buffer; width: number; height: number }>): Promise<RasterResult> {
  rasterCode ??= filesHash(["build/client/raster.ts", "build/client/paintings.ts", "build/core/webp.ts"]);
  const hasher = new Bun.CryptoHasher("sha256").update(await rasterCode).update(JSON.stringify(recipe));
  for (const source of sources) {
    const { size, mtimeMs } = await stat(source);
    hasher.update(`${source}\0${size}\0${mtimeMs}\0`);
  }
  const name = basename(target), file = join(RASTER_CACHE, `${name}-${hasher.digest("hex")}`);
  if (await Bun.file(file).exists()) {
    const { width, height } = await Bun.file(`${file}.json`).json() as { width: number; height: number };
    const bytes = await Bun.file(file).bytes();
    return writeEncoded(target, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), width, height);
  }
  const { data, width, height } = await encode();
  await mkdir(RASTER_CACHE, { recursive: true });
  const stale = (await readdir(RASTER_CACHE)).filter(entry => entry.startsWith(`${name}-`) && !entry.startsWith(basename(file)));
  await Promise.all(stale.map(entry => rm(join(RASTER_CACHE, entry), { force: true })));
  // The size first: the bytes appearing is what makes an entry.
  await writeWhole(`${file}.json`, JSON.stringify({ width, height }));
  await writeWhole(file, data);
  return writeEncoded(target, data, width, height);
}

interface ConvertOptions {
  encoding: WebpEncoding;
  /** Source dimensions; anything else throws. */
  expect?: { width: number; height: number };
  /** Lanczos3 to exactly this size; never enlarges. */
  resize?: { width: number; height: number };
  alpha?: "keep" | "drop";
}
/** `source` is relative to PAINTINGS_DIR, `target` to the output directory. */
interface RasterJob { source: string; target: string; options: ConvertOptions }

async function convertPng(source: string, target: string, options: ConvertOptions): Promise<RasterResult> {
  return cachedRaster(target, [source], options, async () => {
    let image = sharp(source);
    const { width = 0, height = 0 } = await image.metadata();
    if (options.expect && (width !== options.expect.width || height !== options.expect.height))
      throw new Error(`${source}: expected ${options.expect.width}×${options.expect.height}, found ${width}×${height}`);
    if (options.alpha === "drop") image = image.removeAlpha();
    else if (options.alpha === "keep") image = image.ensureAlpha();
    const size = options.resize ?? { width, height };
    if (size.width > width || size.height > height)
      throw new Error(`${source}: cannot enlarge ${width}×${height} to ${size.width}×${size.height}`);
    if (options.resize && (size.width !== width || size.height !== height))
      image = image.resize(size.width, size.height, { kernel: "lanczos3", fit: "fill" });
    const { data, info } = await image.webp(webpOptions(options.encoding)).toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  });
}

interface Size { width: number; height: number }
const square = (size: number): Size => ({ width: size, height: size });
/** UI art: a PNG of `from` in PAINTINGS_DIR, resized and encoded lossy, its transparency dropped. */
const painting = (name: string, from: Size, size: Size, quality: number): RasterJob =>
  ({ source: `${name}.png`, target: `${name}.webp`, options: { encoding: { kind: "lossy", quality }, expect: from, alpha: "drop", resize: size } });

/** A size every painting of a kind shares, or each its own (by its id). */
type Sizing = Size | ((id: string) => Size);
/** How each kind's paintings ship (`paintingIds` names them): its source's size and the size it ships at. */
export const PAINTED: Readonly<Record<PaintedKind, { from: Sizing; size: Sizing; quality: number }>> = {

  portrait: { from: { width: 768, height: 1024 }, size: { width: 408, height: 544 }, quality: 90 },
  // A thing looked over, square, twice the look card's 160 px picture for a Retina window.
  thing: { from: square(1024), size: square(320), quality: 90 },
  ability: { from: square(1024), size: square(256), quality: 89 },
  item: { from: square(1024), size: square(128), quality: 90 },
  upgrade: { from: square(1024), size: square(128), quality: 90 },
  icon: { from: square(1024), size: square(128), quality: 90 },
  // Full-width painted destinations, authored wide with room for labels; enough pixels for a Retina window.
  banner: { from: { width: 1536, height: 384 }, size: { width: 1024, height: 256 }, quality: 92 },
  // Each painted ship large in the Ship window's showcase (a 16:9 stage about 600 px wide at the largest fit), painted
  // from its model at twice that for a Retina window.
  showcase: { from: { width: 1280, height: 720 }, size: { width: 1280, height: 720 }, quality: 90 },
  // A ship's screen painting, at its source's own shape: 1024 across holds the closest camera (a screen draws at most
  // 512 high).
  screen: {
    from: id => { const [width, height] = SCREEN_PAINTINGS[id as ScreenPaintingId]; return { width, height }; },
    size: id => { const [width, height] = SCREEN_PAINTINGS[id as ScreenPaintingId]; return { width: 1024, height: Math.round((1024 * height) / width) }; },
    quality: 92,
  },
  // A world decal's painting (a poster) at half its source; the effect array resamples it to its square layer on load
  // (src/engine/textures.ts) and the decal's box gives it back its shape.
  decal: {
    from: id => { const [width, height] = DECAL_PAINTINGS[id as DecalPaintingId]; return { width, height }; },
    size: id => { const [width, height] = DECAL_PAINTINGS[id as DecalPaintingId]; return { width: width / 2, height: height / 2 }; },
    quality: 92,
  },
};

/**
 * The character sheet's weapon showpiece (hud.css `.character-weapon`, about 20:13 at every fit), made from the weapon's
 * square item painting so it never stretches the 128² icon; 768 across holds a Retina window.
 */
const SHOWPIECE: Size = { width: 768, height: 499 };
/** The tallest band (source px) a weapon on a plain painted ground may take; the frame widens past the painting to hold it. */
const SHOWPIECE_TALLEST = 800;
/** The room left above and below the weapon, a share of its height on each side. */
const SHOWPIECE_ROOM = 0.03;
/** How far (source px) the painting's sides fade into the blurred ground beside them. */
const SHOWPIECE_FEATHER = 90;

/**
 * A painted weapon's showpiece: a band of its painting centred on the weapon, tall enough to hold it with a little room
 * (up to `SHOWPIECE_TALLEST`). A band taller than the full-width cut is wider than the painting: the painting sits over
 * its own band stretched, blurred and dimmed, its sides feathered into that ground.
 */
async function convertShowpiece(id: string, sourceDir: string, outDir: string): Promise<RasterResult> {
  const source = paintingFile("item", id, sourceDir), record = recordFile("item", id, sourceDir), from = PAINTED.item.from as Size;
  return cachedRaster(`${outDir}/${showpieceName(id)}.webp`, existsSync(record) ? [source, record] : [source], { showpiece: id }, async () => {
    const { width = 0, height = 0 } = await sharp(source).metadata();
    if (width !== from.width || height !== from.height) throw new Error(`${source}: expected ${from.width}×${from.height}, found ${width}×${height}`);
    const showpiece = showpieceOf(id, sourceDir);
    if (!showpiece) throw new Error(`item ${id}: no showpiece extent; write "showpiece": { "extent": [top, bottom] } in ${record}`);
    const [top, bottom] = showpiece.extent;
    const cut = Math.round(width * SHOWPIECE.height / SHOWPIECE.width);
    const tallest = showpiece.scene ? cut : SHOWPIECE_TALLEST;
    const band = Math.min(Math.max(Math.round((bottom - top) * (1 + 2 * SHOWPIECE_ROOM)), cut), tallest);
    const bandTop = Math.min(Math.max(Math.round((top + bottom - band) / 2), 0), height - band);
    const strip = await sharp(source).removeAlpha().extract({ left: 0, top: bandTop, width, height: band }).raw().toBuffer({ resolveWithObject: true });
    const raw = { raw: { width, height: band, channels: strip.info.channels } };
    const side = Math.round((band * SHOWPIECE.width / SHOWPIECE.height - width) / 2);
    let image = sharp(strip.data, raw);
    if (side > 0) {
      const row = Uint8Array.from({ length: width }, (_, x) => Math.round(255 * Math.min(1, x / SHOWPIECE_FEATHER, (width - 1 - x) / SHOWPIECE_FEATHER)));
      const fade = Buffer.alloc(width * band);
      for (let y = 0; y < band; y++) fade.set(row, y * width);
      const painting = await sharp(strip.data, raw).joinChannel(fade, { raw: { width, height: band, channels: 1 } }).png().toBuffer();
      const ground = await sharp(strip.data, raw).resize(width + 2 * side, band, { fit: "fill" }).blur(40).modulate({ brightness: 0.7 }).png().toBuffer();
      image = sharp(ground).composite([{ input: painting, left: side, top: 0 }]);
    }
    const framed = await image.raw().toBuffer({ resolveWithObject: true });
    const { data, info } = await sharp(framed.data, { raw: framed.info }).resize(SHOWPIECE.width, SHOWPIECE.height, { kernel: "lanczos3", fit: "fill" })
      .webp(webpOptions({ kind: "lossy", quality: PAINTED.item.quality })).toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  });
}

/** The app mark, painted like the rest (1024² in PAINTINGS_DIR): the favicons and home-screen icons, linked in index.html. */
export const MARK = "mark-frontier";
/** How a favicon is cut from the painting: `inset` px trimmed off each side of the 1024² (the rocket fills it, so small sizes crop in); `ring` how far the orbit ring fades toward the ground outside the rocket's silhouette (0 keeps it); saturation and contrast lifts and the sharpening sigma that keep a few pixels crisp; `rim` the opacity of a one-pixel brass edge that holds the tile's outline against dark tab bars. */
interface MarkLook { inset: number; ring: number; saturation: number; contrast: number; sharpen: number; rim: number }
/** The mark's PNGs: rounded like a tile in a tab, square for iOS (which rounds its own). The 16 and 32 are re-cut for their size: cropped tight, ring faded back, punched up and sharpened so the rocket stays the one clear shape against light and dark tab bars. */
export const FAVICONS: readonly { target: string; size: number; rounded: boolean; look: MarkLook }[] = [
  { target: "favicon-16.png", size: 16, rounded: true, look: { inset: 50, ring: 0.8, saturation: 1.35, contrast: 1.2, sharpen: 0.8, rim: 0.4 } },
  { target: "favicon-32.png", size: 32, rounded: true, look: { inset: 30, ring: 0.5, saturation: 1.3, contrast: 1.2, sharpen: 0.7, rim: 0.3 } },
  { target: "apple-touch-icon.png", size: 180, rounded: false, look: { inset: 0, ring: 0, saturation: 1.05, contrast: 1, sharpen: 0.5, rim: 0 } },
  { target: "icon-512.png", size: 512, rounded: true, look: { inset: 0, ring: 0, saturation: 1, contrast: 1, sharpen: 0, rim: 0 } },
];
/** The mark's ground (the painting's field), which the faded ring settles into. */
const MARK_GROUND = "#10171c";
/** The brass of the painting's rings and bands, for the small tiles' edge. */
const MARK_RIM = "#e0b04a";
/** The rocket, its fins and its flame on the 1024² painting: the part of the mark that stays at full strength. */
const MARK_HULL = "968,52 880,260 700,500 625,470 620,560 500,720 412,878 360,780 330,730 220,820 0,990 0,900 150,700 300,670 90,640 250,430 520,300 760,135";

/** The alpha (0–255) of the ground laid over the cropped painting at `size`: `ring` outside the softened, grown silhouette, none within. */
async function ringFade(size: number, inset: number, ring: number): Promise<Buffer> {
  const side = 1024 - 2 * inset;
  const hull = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#000"/><polygon points="${MARK_HULL}" fill="#fff" stroke="#fff" stroke-width="70" stroke-linejoin="round"/></svg>`);
  const soft = await sharp(hull).blur(8).extract({ left: inset, top: inset, width: side, height: side }).png().toBuffer();
  const inside = await sharp(soft).resize(size, size, { kernel: "lanczos3" }).extractChannel(0).raw().toBuffer();
  return Buffer.from(inside.map(value => Math.round((255 - value) * ring)));
}

async function convertMark(source: string, outDir: string): Promise<RasterResult[]> {
  return Promise.all(FAVICONS.map(favicon => cachedRaster(`${outDir}/${favicon.target}`, [source], favicon, async () => {
    const { size, rounded, look } = favicon, side = 1024 - 2 * look.inset;
    let image = sharp(source).removeAlpha().extract({ left: look.inset, top: look.inset, width: side, height: side })
      .resize(size, size, { kernel: "lanczos3" });
    if (look.saturation !== 1) image = image.modulate({ saturation: look.saturation });
    if (look.contrast !== 1) image = image.linear(look.contrast, -128 * (look.contrast - 1));
    if (look.ring > 0) {
      const ground = await sharp({ create: { width: size, height: size, channels: 3, background: MARK_GROUND } })
        .joinChannel(await ringFade(size, look.inset, look.ring), { raw: { width: size, height: size, channels: 1 } }).png().toBuffer();
      image = sharp(await image.png().toBuffer()).composite([{ input: ground }]);
    }
    if (look.sharpen > 0) image = sharp(await image.png().toBuffer()).sharpen({ sigma: look.sharpen, m1: 0.5, m2: 2 });
    if (rounded) {
      const radius = Math.round(size * 0.22);
      const tile = (attributes: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect ${attributes}/></svg>`);
      if (look.rim > 0) {
        const rim = tile(`x="0.5" y="0.5" width="${size - 1}" height="${size - 1}" rx="${radius - 0.5}" fill="none" stroke="${MARK_RIM}" stroke-opacity="${look.rim}"`);
        image = sharp(await image.png().toBuffer()).composite([{ input: rim }]);
      }
      const mask = tile(`width="${size}" height="${size}" rx="${radius}" fill="#fff"`);
      image = sharp(await image.ensureAlpha().png().toBuffer()).composite([{ input: mask, blend: "dest-in" }]);
    }
    return { data: await image.png({ compressionLevel: 9, effort: 10 }).toBuffer(), width: size, height: size };
  })));
}

/**
 * Converts every painting the content shows and writes their manifest (`PAINTED_MANIFEST`), the app mark's favicons and
 * the transparent title wordmark. The content gate has already refused content whose painting is missing.
 */
export async function convertRasters(outDir: string, sourceDir = PAINTINGS_DIR): Promise<{ results: RasterResult[]; painted: PaintedManifest }> {
  const painted: PaintedManifest = paintingIds(CONTENT);
  const sized = (sizing: Sizing, id: string) => typeof sizing === "function" ? sizing(id) : sizing;
  const jobs = PAINTED_KINDS.flatMap(kind => painted[kind].map(id =>
    painting(artName(kind, id), sized(PAINTED[kind].from, id), sized(PAINTED[kind].size, id), PAINTED[kind].quality)));
  jobs.push({ source: "wordmark-frontier.png", target: "wordmark-frontier.webp",
    options: { encoding: { kind: "lossless" }, expect: { width: 1755, height: 246 }, alpha: "keep" } });
  const mark = `${sourceDir}/${MARK}.png`;
  const [results, showpieces, favicons] = await Promise.all([
    Promise.all(jobs.map(job => convertPng(`${sourceDir}/${job.source}`, `${outDir}/${job.target}`, job.options))),
    Promise.all(painted.item.filter(id => CONTENT.items[id]?.kind === "WEAPON").map(id => convertShowpiece(id, sourceDir, outDir))),
    existsSync(mark) ? convertMark(mark, outDir) : [],
  ]);
  await Bun.write(`${outDir}/${PAINTED_MANIFEST}`, JSON.stringify(painted));
  return { results: [...results, ...showpieces, ...favicons], painted };
}
