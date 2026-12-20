// The fields at the helm (: fields): every field's pieces round the eye,
// streamed by region from shared/fields.ts (the very pieces flight collides with) and drawn within a budget a view:
// - near: the full model, casting into the sun's cascades; sphere-collision rocks tumble on the server clock;
// - far: the same model coarse (`<root>:far`), still and casting nothing;
// - impostor: a lit soft disc of the piece's tone, a few pixels across;
// - none, once it is under about a pixel.
// A piece's tier follows how big it stands on screen (its radius over its distance, in CSS pixels), the largest first
// when a tier is over its budget. Meshes stay opaque: detail swaps at the thresholds, without screen-door fading.
// A layer is gathered again only when the eye crosses one of its cells, ranked a few times a second, and pieces
// are placed a few hundred a frame at most to bound streaming work. Dust is soft light alone.
// Mining (Mine): broken rocks are hidden until they come back; a bolt's bite flashes its rock and leaves
// it glowing warmer as it cracks. Every mined rock shows its ore in the stone, so it reads apart from scenery: its
// veins (a common one's single thin vein, a seam rock's two broad strata) glow steadily in its ore's colour.
import type { Sprite } from "../../engine/forward";
import type { SpaceInstance } from "../../engine/space";
import type { MeshHandle } from "../../engine/world";
import { distance, forwardOf, normalize, rightOf, scale, upOf, type Quat, type Vec3 } from "../../shared/flight";
import { FIELD_MODELS, fieldCells, fieldLayerRadius, pieceRotation, pieceScale, pieceSolid, type Field, type Piece } from "../../shared/fields";
import { SOL_MINEABLES } from "../../shared/mining";
import { SOL } from "../../shared/space";
import type { SceneContext } from "../scenes/context";
import { oreHue } from "./mining";

/**
 * The tiers' thresholds, a piece's radius on screen in CSS pixels (near at `near` or more, far at `far`, an impostor
 * down to `sprite`, fading out over the last `fade` of it), and each tier's budget of pieces a view. Promotion needs
 * `hysteresis` times the threshold, demotion its inverse, so a piece on an edge never flickers. The coarse far mesh
 * gives way to the full one at `near` (about a dozen pixels across): at 14, nearly 30 pixels across, their different
 * silhouettes, fracture lines and shadows popped visibly flying into a field.
 */
export const FIELD_VIEW = {
  near: 6, far: 2.4, sprite: 0.7, fade: 0.35, hysteresis: 1.15,
  budget: { near: 400, far: 2600, sprite: 5000 },
  /**
   * Mesh instances placed (or taken away) a frame at most, and how often the pieces are ranked: every `rankEvery` seconds,
   * and sooner once the eye has come `rankStride` metres (stock top speed's travel in that time), so a faster ship's
   * nearest pieces swap to their full model no later in their approach.
   */
  placePerFrame: 360, rankEvery: 0.2, rankStride: 30,
  /** A layer is gathered out to its largest piece's impostor reach, but never farther than this, m. */
  reach: 60_000,
} as const;
/**
 * Mining's temporary light, and the steady glow of a mined rock's veins in its ore's colour (`vein`: a common rock's,
 * a seam rock's): never blinking, so a field reads as calm stone with the minable rocks lit from within.
 */
const ROCK_LIGHT = { flash: 1.6, fade: 9, crack: 0.35, vein: { ore: 0.15, seam: 0.25 } } as const;
/** Each family's tone as an impostor (linear albedo), before its field's tint. */
const TONES: Readonly<Record<string, Vec3>> = {
  rock: [0.17, 0.15, 0.13], ice: [0.46, 0.55, 0.62], scrap: [0.2, 0.19, 0.18], hardware: [0.12, 0.12, 0.12],
  cargo: [0.34, 0.29, 0.21], dust: [0.6, 0.62, 0.65],
};
/** Thin, pale strands, not opaque smoke; the field's tint supplies their warmth. */
const DUST = { alpha: 0.045, light: 1.4, width: 0.65, texture: "field-dust", cell: 256 } as const;
const toneOf = (model: string): Vec3 => TONES[
  model.startsWith("rock-") ? "rock" : model.startsWith("ice-") ? "ice" : model.startsWith("cargo:") ? "cargo" : model === FIELD_MODELS.dust ? "dust"
    : model.startsWith("salvage-") ? "scrap" : "hardware"]!;

/** What the view draws now: whether it is on, its pieces in each tier, and every piece it knows of. */
export interface FieldViewState { enabled: boolean; near: number; far: number; sprites: number; candidates: number }
export interface FieldView {
  /** Streams, ranks and draws the fields round `eye` (looking along `view`, `fovY` radians over `pixels` CSS pixels high). */
  update(eye: Vec3, view: Quat, fovY: number, pixels: number, seconds: number, serverSeconds: number): void;
  /** The rocks broken now (mining.ts ids): hidden until they come back. */
  setBroken(broken: ReadonlySet<string>): void;
  /** A bolt bit rock `id`, leaving `health` of `max`: it flashes, and glows warmer the nearer it is to breaking. */
  hit(id: string, health: number, max: number): void;
  visible(on: boolean): void;
  /** Matched profiling toggle: every field piece drawn and streamed, or none; omit to inspect. */
  enabled(on?: boolean): FieldViewState;
  dispose(): void;
}

type Tier = 0 | 1 | 2 | 3;
const NONE: Tier = 0, SPRITE: Tier = 1, FAR: Tier = 2, NEAR: Tier = 3;
/** One piece the view knows of: its tier, its meshes while it has them, its turn and mining's light on it. */
interface Shown {
  piece: Piece; field: Field | null; tint: Vec3; tone: Vec3;
  tier: Tier; want: Tier; px: number;
  items: SpaceInstance[]; meshTier: Tier;
  axis: Vec3; rate: number;
  /** A mined piece's mesh variant and its veins' hue and steady glow (null for plain salvage and caches). */
  mining: { suffix: "" | ":ore" | ":seam"; mineral: { hue: Vec3; glow: number } | null; flash: number; crack: number; lit: boolean } | null;
}
/** A gathered source of pieces: a field's named rocks, a layer of its strewn ones, or the places' caches. */
interface Source { field: Field | null; layer: number; largest: number; reach: number; cell: number; key: string; pieces: Piece[] }

/** A piece's slow tumble, from its position (the same on every client). */
function tumbleOf(piece: Piece): { axis: Vec3; rate: number } {
  const h = Math.sin(piece.position[0] * 12.9898 + piece.position[1] * 78.233 + piece.position[2] * 37.719) * 43758.5453;
  const f = h - Math.floor(h);
  return { axis: normalize([Math.sin(f * 40), Math.cos(f * 23), Math.sin(f * 61 + 1)]), rate: (0.015 + 0.06 * f) * (30 / Math.max(10, piece.radius)) };
}

/** Four tapered, gently forked wisps. Painted once; no animated noise or per-frame texture work. */
function dustSheet(): HTMLCanvasElement {
  const canvas = document.createElement("canvas"), cell = DUST.cell;
  canvas.width = canvas.height = cell * 2;
  const context = canvas.getContext("2d")!, image = context.createImageData(cell * 2, cell * 2);
  for (let variant = 0; variant < 4; variant++) {
    for (let py = 0; py < cell; py++) for (let px = 0; px < cell; px++) {
      const x = (px + 0.5) / cell * 2 - 1, y = (py + 0.5) / cell * 2 - 1;
      const taper = Math.max(0, 1 - x * x);
      const bend = 0.08 * Math.sin(x * 2.4 + variant * 1.7) + 0.025 * Math.sin(x * 5 + variant);
      let cover = 0;
      for (let strand = 0; strand < 3; strand++) {
        const centre = bend + (strand - 1) * (0.18 + 0.12 * Math.sin(x * 2.6 + variant));
        const width = (0.16 + strand * 0.05) * (0.25 + 0.75 * taper);
        const distance = (y - centre) / width;
        cover += Math.exp(-distance * distance * 0.5) * (strand === 1 ? 0.55 : 0.25);
      }
      const edge = Math.max(0, 1 - y * y);
      const alpha = Math.min(1, cover * taper * taper * edge * edge);
      const offset = (((variant >> 1) * cell + py) * canvas.width + (variant % 2) * cell + px) * 4;
      image.data[offset] = image.data[offset + 1] = image.data[offset + 2] = 255;
      image.data[offset + 3] = Math.round(alpha * 255);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/**
 * The fields' view. `roots` are the loaded packs' roots (the rocks', the wreck's and the cargo's), read again as they
 * arrive; scenery readiness requires every pack before arrival can reveal the view.
 */
export function createFieldView(ctx: Pick<SceneContext, "renderer">, roots: () => ReadonlyMap<string, readonly MeshHandle[]>): FieldView {
  const space = ctx.renderer.space, world = ctx.renderer.world;
  ctx.renderer.fx.upload(DUST.texture, dustSheet());
  void ctx.renderer.fx.ready();
  const shown = new Map<string, Shown>();
  const sources: Source[] = [];
  for (const field of SOL.fields) {
    if (field.rocks.length) sources.push({ field, layer: -1, largest: Math.max(...field.rocks.map(r => r.radius)), reach: 0, cell: 500, key: "", pieces: [] });
    field.layers.forEach((layer, i) => sources.push({ field, layer: i, largest: fieldLayerRadius(field.kind, layer), reach: 0, cell: layer.cell, key: "", pieces: [] }));
  }
  const caches = SOL.sites.flatMap(poi => poi.cache ? [poi.cache.rock] : []);
  sources.push({ field: null, layer: -1, largest: Math.max(0, ...caches.map(c => c.radius)), reach: 0, cell: 500, key: "", pieces: [] });
  let broken: ReadonlySet<string> = new Set();
  let shownOn = true, on = true, disposed = false, dirty = true, sinceRank = Infinity, pxPerRad = 0;
  const counts = { near: 0, far: 0, sprites: 0 };
  /** Where the eye stood at the last ranking. */
  const rankedAt: Vec3 = [0, 0, 0];

  function gather(source: Source, eye: Vec3) {
    // Reach in steps of a tenth, so a turning field of view regathers only when it truly changes.
    const reach = Math.min(FIELD_VIEW.reach, source.largest * pxPerRad / FIELD_VIEW.sprite), step = Math.round(Math.log(reach) * 10);
    const key = `${Math.floor(eye[0] / source.cell)},${Math.floor(eye[1] / source.cell)},${Math.floor(eye[2] / source.cell)},${step}`;
    if (key === source.key) return;
    source.key = key;
    source.reach = reach;
    const pieces: Piece[] = [];
    // Each piece out to its own impostor reach (plus a cell, so the next gather comes before it would show).
    const keep = (piece: Piece) => distance(piece.position, eye) < piece.radius * pxPerRad / FIELD_VIEW.sprite + source.cell;
    if (source.field === null) pieces.push(...caches.filter(keep));
    else if (source.layer < 0) pieces.push(...source.field.rocks.filter(keep));
    else fieldCells(source.field, source.layer, eye, reach, cell => { for (const piece of cell) if (keep(piece)) pieces.push(piece); });
    // Crossing an unrelated layer's cell often gathers the same pieces (especially none).
    // Only membership changes invalidate every source's reconciliation and tier ranking.
    if (pieces.length === source.pieces.length && pieces.every((piece, i) => piece.id === source.pieces[i]!.id)) return;
    source.pieces = pieces;
    dirty = true;
  }
  /** Brings the known pieces in line with the sources: new ones known, gone ones taken away. */
  function reconcile() {
    const seen = new Set<string>();
    for (const source of sources) for (const piece of source.pieces) {
      seen.add(piece.id);
      if (shown.has(piece.id)) continue;
      const field = source.field, m = SOL_MINEABLES.get(piece.id);
      const veined = m && (m.seam || m.kind === "ROCK"), hue = veined ? oreHue(m.ore) : null;
      shown.set(piece.id, {
        piece, field, tint: field?.tint ?? [1, 1, 1], tone: toneOf(piece.model), tier: NONE, want: NONE, px: 0, items: [], meshTier: NONE, ...tumbleOf(piece),
        mining: m ? { suffix: !hue ? "" : m.seam ? ":seam" : ":ore", mineral: hue && { hue, glow: m.seam ? ROCK_LIGHT.vein.seam : ROCK_LIGHT.vein.ore },
          flash: 0, crack: 0, lit: false } : null,
      });
    }
    for (const [id, s] of shown) if (!seen.has(id)) {
      drop(s);
      shown.delete(id);
    }
  }
  /** Asymmetric collidable pieces keep the same authored pose as flight at every clock and tier. */
  const turned = (s: Shown, serverSeconds: number): Quat =>
    pieceRotation(s.piece, s.field !== null && pieceSolid(s.field, s.piece), s.axis, s.rate, serverSeconds);
  function drop(s: Shown) {
    for (const item of s.items) space.remove(item);
    s.items = [];
    s.meshTier = NONE;
  }
  /** Gives `s` the meshes of `tier` (near or far); false while its pack is not in. */
  function mesh(s: Shown, tier: Tier, serverSeconds: number): boolean {
    const all = roots(), suffix = s.mining?.suffix ?? "";
    const far = tier === FAR ? all.get(`${s.piece.model}:far${suffix}`) : undefined;
    const meshes = far ?? all.get(`${s.piece.model}${suffix}`);
    if (!meshes?.length) return false;
    drop(s);
    const at = { position: s.piece.position, rotation: turned(s, serverSeconds), scale: pieceScale(s.piece) };
    s.items = meshes.flatMap(m => space.placeCopies(m, at, { castsShadow: tier === NEAR }));
    for (const item of s.items) {
      item.instance.paint.set(s.tint);
      const mineral = s.mining?.mineral;
      if (item.instance.mesh.source.extras?.mineral === true && mineral) {
        for (let c = 0; c < 3; c++) {
          item.instance.paint[c] = s.tint[c]! * mineral.hue[c]!;
          item.instance.glow[c] = mineral.hue[c]! * mineral.glow;
        }
      }
      world.setVisible(item.instance, shownOn);
    }
    s.meshTier = tier;
    if (s.mining?.lit) light(s, 0, true);
    return true;
  }
  /** Ranks every known piece by its size on screen into the tier it wants, within each tier's budget. */
  function rank(eye: Vec3) {
    const near: Shown[] = [], far: Shown[] = [], sprite: Shown[] = [];
    for (const s of shown.values()) {
      const d = Math.max(1, distance(s.piece.position, eye) - s.piece.radius * 0.5);
      s.px = s.piece.radius / d * pxPerRad;
      if (broken.has(s.piece.id)) { s.want = NONE; continue; }
      const h = (tier: Tier) => s.tier >= tier ? 1 / FIELD_VIEW.hysteresis : FIELD_VIEW.hysteresis;
      const dust = s.piece.model === FIELD_MODELS.dust;
      const want: Tier = !dust && s.px >= FIELD_VIEW.near * h(NEAR) ? NEAR : !dust && s.px >= FIELD_VIEW.far * h(FAR) ? FAR : s.px >= FIELD_VIEW.sprite * h(SPRITE) ? SPRITE : NONE;
      if (want === NEAR) near.push(s);
      else if (want === FAR) far.push(s);
      else if (want === SPRITE) sprite.push(s);
      s.want = want;
    }
    const cap = (list: Shown[], budget: number, overflow: Shown[] | null, tier: Tier) => {
      if (list.length <= budget) return;
      list.sort((a, b) => b.px - a.px);
      for (const s of list.splice(budget)) { s.want = overflow ? (tier - 1) as Tier : NONE; overflow?.push(s); }
    };
    cap(near, FIELD_VIEW.budget.near, far, NEAR);
    cap(far, FIELD_VIEW.budget.far, sprite, FAR);
    cap(sprite, FIELD_VIEW.budget.sprite, null, SPRITE);
  }
  /** Moves pieces toward the tiers they want, meshes placed or taken away within the frame's budget. */
  function apply(serverSeconds: number) {
    let placed = 0;
    counts.near = counts.far = counts.sprites = 0;
    for (const s of shown.values()) {
      const wantsMesh = s.want >= FAR;
      if (wantsMesh && s.meshTier !== s.want && placed < FIELD_VIEW.placePerFrame) {
        if (mesh(s, s.want, serverSeconds)) placed += s.items.length;
      }
      if (s.items.length && !wantsMesh && placed < FIELD_VIEW.placePerFrame) {
        placed += s.items.length;
        drop(s);
      }
      // Keep the old representation until its replacement is ready; never draw both over each other.
      s.tier = s.meshTier !== NONE ? s.meshTier : s.want >= SPRITE ? SPRITE : NONE;
      if (s.meshTier === NEAR) counts.near++;
      else if (s.meshTier === FAR) counts.far++;
      if (s.tier === SPRITE) counts.sprites++;
    }
  }
  /** Mining's temporary light on a placed mineable rock, without lifting the idle stone's shadows. */
  function light(s: Shown, seconds: number, force = false) {
    const m = s.mining!;
    m.flash *= Math.exp(-seconds * ROCK_LIGHT.fade);
    if (m.flash < 0.01) m.flash = 0;
    const warm = m.crack * ROCK_LIGHT.crack + m.flash;
    const lit = warm > 0;
    if (!lit && !m.lit && !force) return;
    m.lit = lit;
    for (const item of s.items) {
      const mineral = item.instance.mesh.source.extras?.mineral === true ? m.mineral : null;
      item.instance.glow[0] = (mineral ? mineral.hue[0]! * mineral.glow : 0) + warm * 1.2;
      item.instance.glow[1] = (mineral ? mineral.hue[1]! * mineral.glow : 0) + warm * 0.55;
      item.instance.glow[2] = (mineral ? mineral.hue[2]! * mineral.glow : 0) + warm * 0.22;
      world.touch(item.instance);
    }
  }
  /** The impostors and the dust for this frame's view. */
  function draw(eye: Vec3, view: Quat, fovY: number) {
    const right = rightOf(view), up = upOf(view), forward = forwardOf(view);
    // Anything behind the view or well outside its cone is left out (a disc's own size allowed for).
    const cone = Math.cos(Math.min(Math.PI / 2, fovY * 0.95));
    for (const s of shown.values()) {
      if (s.tier === NONE && !s.items.length) continue;
      const p = s.piece.position, to = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], d = Math.hypot(to[0]!, to[1]!, to[2]!);
      if ((to[0]! * forward[0] + to[1]! * forward[1] + to[2]! * forward[2]) < d * cone - s.piece.radius) continue;
      const dust = s.piece.model === FIELD_MODELS.dust;
      if (s.meshTier !== NONE || s.want === NONE) continue;
      let alpha = 1;
      // Out past the impostor's edge it fades to nothing; dust thins as the eye enters it.
      alpha *= Math.min(1, (s.px - FIELD_VIEW.sprite) / (FIELD_VIEW.sprite * FIELD_VIEW.fade / (1 - FIELD_VIEW.fade)));
      if (dust) alpha *= DUST.alpha * Math.min(1, Math.max(0, (d - s.piece.radius * 0.6) / (s.piece.radius * 0.6)));
      if (alpha <= 0.002) continue;
      const size = dust ? s.piece.radius : s.piece.radius * 0.8;
      // Keep each strand aligned with its world-space band as the camera turns.
      const area = s.field?.area;
      const along = dust && area?.shape === "BAND" ? area.along : s.axis;
      let rx = 1, ry = 0;
      if (dust) {
        const x = along[0] * right[0] + along[1] * right[1] + along[2] * right[2];
        const y = along[0] * up[0] + along[1] * up[1] + along[2] * up[2];
        const length = Math.hypot(x, y);
        // A strand seen end-on fades away rather than rotating abruptly at the pole.
        alpha *= Math.min(1, length * 4);
        if (length < 0.001 || alpha <= 0.002) continue;
        rx = x / length; ry = y / length;
      }
      const tone = dust ? scale(s.tone, DUST.light) : s.tone;
      const sprite: Sprite = {
        center: space.local(p),
        right: dust ? [size * (right[0] * rx + up[0] * ry), size * (right[1] * rx + up[1] * ry), size * (right[2] * rx + up[2] * ry)] : scale(right, size),
        up: dust ? [size * DUST.width * (up[0] * rx - right[0] * ry), size * DUST.width * (up[1] * rx - right[1] * ry), size * DUST.width * (up[2] * rx - right[2] * ry)] : scale(up, size),
        color: [tone[0] * s.tint[0], tone[1] * s.tint[1], tone[2] * s.tint[2], Math.min(1, alpha)],
        shape: dust ? "texture" : "disc", blend: "alpha", softness: 0.55, lit: !dust,
        ...(dust ? { texture: DUST.texture, uv: DUST_UVS[Math.min(3, Math.floor(Math.abs(s.piece.rotation[3]) * 4))]! } : {}),
      };
      ctx.renderer.forward.add(sprite);
    }
  }
  function clear() {
    for (const s of shown.values()) drop(s);
    shown.clear();
    for (const source of sources) { source.key = ""; source.pieces = []; }
    dirty = true;
    counts.near = counts.far = counts.sprites = 0;
  }

  return {
    update(eye, view, fovY, pixels, seconds, serverSeconds) {
      if (disposed || !on) return;
      pxPerRad = (pixels / 2) / Math.tan(fovY / 2);
      for (const source of sources) gather(source, eye);
      if (dirty) reconcile();
      sinceRank += seconds;
      if (dirty || sinceRank >= FIELD_VIEW.rankEvery || distance(eye, rankedAt) >= FIELD_VIEW.rankStride) {
        rank(eye);
        sinceRank = 0;
        rankedAt[0] = eye[0]; rankedAt[1] = eye[1]; rankedAt[2] = eye[2];
        dirty = false;
      }
      apply(serverSeconds);
      for (const s of shown.values()) {
        if (s.meshTier === NEAR) {
          const rotation = turned(s, serverSeconds);
          if (rotation !== s.piece.rotation) {
            const at = { position: s.piece.position, rotation, scale: pieceScale(s.piece) };
            for (const item of s.items) space.move(item, at);
          }
        }
        if (s.mining && s.items.length) light(s, seconds);
      }
      if (shownOn) draw(eye, view, fovY);
    },
    setBroken(next) {
      broken = next;
      sinceRank = Infinity;
      // A broken rock goes at once (its fragments fly from where it stood) and comes back whole.
      for (const s of shown.values()) if (s.mining && broken.has(s.piece.id)) {
        drop(s);
        s.want = s.tier = NONE;
        s.mining.flash = s.mining.crack = 0;
        s.mining.lit = false;
      }
    },
    hit(id, health, max) {
      const s = shown.get(id);
      if (!s?.mining) return;
      s.mining.flash = ROCK_LIGHT.flash;
      s.mining.crack = max > 0 ? Math.max(0, Math.min(1, 1 - health / max)) : 0;
    },
    visible(next) {
      shownOn = next;
      for (const s of shown.values()) for (const item of s.items) world.setVisible(item.instance, next);
    },
    enabled(next) {
      if (next !== undefined && next !== on) {
        on = next;
        if (!on) clear();
      }
      return { enabled: on, ...counts, candidates: shown.size };
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}

const DUST_UVS: readonly [number, number, number, number][] = [
  [0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1],
];
