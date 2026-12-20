// The space glint: the find's sparkle on loot floating in space at the helm. Its own artwork (GLINT.sheet), never the
// ground's stardust, which reads a few pixels across at helm distances: a four-point star with long fine rays and a
// short diagonal cross round a white-hot heart, sized in screen pixels so it reads at any range. A glint snaps up, turns
// a little and fades at a point on the eye's side of the find, then the find is dark until the next: its rarity sets
// how often, how many at once, how large and the colour of the rays, so a find's worth reads from across a field and
// the field stays calm. A find that has just appeared runs every glint it has in a quick ripple, so every drop is seen to
// land. Far finds keep a single glint, smaller. Forward sprites added, about the floating origin. Rocks
// that can be mined do not glint: their veins glow (field-view.ts), so flying through a field never blinks.
import type { Sprite } from "../../engine/forward";
import type { Rarity } from "../../shared/content/types";
import type { Vec3 } from "../../shared/flight";
import { fnv1a } from "../../shared/random";
import type { SceneContext } from "../scenes/context";

/**
 * A glint's width at its peak in CSS pixels: `pixels` within `near` metres of the eye, easing to `farPixels` by `far`,
 * never under `metres` across. Each lives `life` seconds, rising to its peak over the first `rise` of that and fading
 * through the rest, `spread` of the find's radius off it. `color`: a common find's rays (linear HDR, enough to bloom);
 * `core`: the heart, `coreShare` of the star across. A find's arrival runs its glints in turn, each `stagger` seconds
 * after the last. `tiers`: per rarity, `slots` glints, each flashing once at a random
 * moment in every `period` seconds (so the dark between a slot's flashes varies), `scale` times the star's size, rays
 * blended `tint` of the way from `color` to the find's own hue at the same brightness (rare's blue goes white in the
 * bloom short of all of it).
 */
export const GLINT = {
  sheet: "fx-space-glint", size: 512,
  pixels: 36, farPixels: 14, near: 60, far: 600, metres: 1.2,
  color: [1.9, 1.6, 1.05], core: [2.4, 2.3, 2.1], coreShare: 0.2,
  turn: 0.5, life: 1.1, rise: 0.12, spread: 0.9, stagger: 0.15,
  tiers: {
    COMMON: { slots: 1, period: 2.8, scale: 0.85, tint: 0 },
    UNCOMMON: { slots: 1, period: 2.4, scale: 0.95, tint: 0.75 },
    RARE: { slots: 2, period: 2.1, scale: 1.05, tint: 1 },
    EPIC: { slots: 2, period: 1.9, scale: 1.15, tint: 0.75 },
    LEGENDARY: { slots: 3, period: 1.7, scale: 1.25, tint: 0.75 },
  },
} as const;

/** The star in white, its cover in alpha: the sprite's colour paints the rays, a core sprite the heart. */
export function paintGlintSheet(): HTMLCanvasElement {
  const canvas = document.createElement("canvas"), size = GLINT.size;
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!, image = context.createImageData(size, size);
  const ray = (along: number, across: number, reach: number, width: number) =>
    Math.abs(along) >= reach ? 0 : Math.exp(-((across / width) ** 2)) * (1 - Math.abs(along) / reach) ** 1.6;
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const x = (px + 0.5) / size * 2 - 1, y = (py + 0.5) / size * 2 - 1, r = Math.hypot(x, y);
    const d1 = (x + y) / Math.SQRT2, d2 = (x - y) / Math.SQRT2;
    const cover = Math.min(1, Math.exp(-((r / 0.1) ** 2)) + 0.4 * Math.exp(-((r / 0.24) ** 2))
      + ray(x, y, 1, 0.04) + ray(y, x, 1, 0.04) + 0.75 * (ray(d1, d2, 0.5, 0.03) + ray(d2, d1, 0.5, 0.03)));
    const o = (py * size + px) * 4;
    image.data[o] = image.data[o + 1] = image.data[o + 2] = 255;
    image.data[o + 3] = Math.round(cover * 255);
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

export interface Glints {
  /** Starts a frame at `clock` seconds, seen from `eye` (the view's `right` and `up`, `pixel` radians a CSS pixel). */
  frame(eye: Vec3, right: Vec3, up: Vec3, pixel: number, clock: number): void;
  /**
   * The glints of a find `radius` metres round at `at`, seeded by its stable `id`, of `rarity` in `hue`, `age` seconds
   * after it appeared: on arrival its slots flash once each in turn, `GLINT.stagger` apart, then each keeps its own time.
   */
  add(at: Vec3, radius: number, id: string, rarity: Rarity, hue: Readonly<Vec3>, age: number): void;
}

/** A stable 0–1 hash of a thing's `seed` and two whole counters. */
function mix(seed: number, a: number, b: number): number {
  let h = Math.imul(seed ^ Math.imul(a + 0x9e3779b9 | 0, 0x85ebca6b), 0xc2b2ae35) ^ Math.imul(b + 0x27d4eb2f | 0, 0x165667b1);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

/** A glint's brightness `t` of the way through its life: a quick rise, then a long fall to dark. */
function flash(t: number): number {
  if (t < GLINT.rise) { const k = t / GLINT.rise; return k * k * (3 - 2 * k); }
  return (1 - (t - GLINT.rise) / (1 - GLINT.rise)) ** 2;
}

export function createGlints(ctx: Pick<SceneContext, "renderer">): Glints {
  const space = ctx.renderer.space, centre: Vec3 = [0, 0, 0], rays: Vec3 = [0, 0, 0];
  // The forward queue is the renderer's current one (a cabin's native exterior takes its own), read each frame.
  let forward = ctx.renderer.forward;
  const stars: Sprite[] = [], cores: Sprite[] = [];
  let used = 0, uploaded = false, clock = 0, pixel = 0;
  let eye: Vec3 = [0, 0, 0], right: Vec3 = [1, 0, 0], up: Vec3 = [0, 1, 0];
  const span = Math.log(GLINT.far / GLINT.near);
  function add(at: Vec3, radius: number, id: string, rarity: Rarity, hue: Readonly<Vec3>, age: number) {
    if (!uploaded) {
      uploaded = true;
      ctx.renderer.fx.upload(GLINT.sheet, paintGlintSheet());
      void ctx.renderer.fx.ready();
    }
    const tier = GLINT.tiers[rarity], seed = fnv1a(id);
    const ex = eye[0] - at[0], ey = eye[1] - at[1], ez = eye[2] - at[2], d = Math.hypot(ex, ey, ez) || 1;
    const k = Math.min(1, Math.max(0, Math.log(Math.max(d, GLINT.near) / GLINT.near) / span)), far = k * k * (3 - 2 * k);
    const pixels = GLINT.pixels + (GLINT.farPixels - GLINT.pixels) * far;
    const half = Math.max(GLINT.metres, d * pixel * pixels) * tier.scale / 2;
    const bright = GLINT.color[0] / (Math.max(hue[0], hue[1], hue[2]) || 1);
    for (let c = 0; c < 3; c++) rays[c] = GLINT.color[c]! + (hue[c]! * bright - GLINT.color[c]!) * tier.tint;
    const slots = d >= GLINT.far ? 1 : tier.slots, open = tier.period - GLINT.life;
    const arriving = age < GLINT.life + (slots - 1) * GLINT.stagger;
    for (let slot = 0; slot < slots; slot++) {
      let cycle = -1, t = (age - slot * GLINT.stagger) / GLINT.life;
      if (!arriving) {
        const cycles = clock / tier.period + mix(seed, 0, -2) + slot / slots;
        cycle = Math.floor(cycles);
        t = ((cycles - cycle) * tier.period - mix(seed, slot, cycle * 5 + 4) * open) / GLINT.life;
      }
      if (t <= 0 || t >= 1) continue;
      const peak = flash(t);
      // A point on the eye's side, somewhere new each time it comes up.
      const tx = mix(seed, slot, cycle * 5) - 0.5 + 0.6 * ex / d, ty = mix(seed, slot, cycle * 5 + 1) - 0.5 + 0.6 * ey / d;
      const tz = mix(seed, slot, cycle * 5 + 2) - 0.5 + 0.6 * ez / d, reach = radius * GLINT.spread / (Math.hypot(tx, ty, tz) || 1);
      const angle = mix(seed, slot, cycle * 5 + 3) * Math.PI + GLINT.turn * t, c = Math.cos(angle), s = Math.sin(angle);
      const size = half * (0.55 + 0.45 * peak);
      const star = stars[used] ?? (stars[used] = { center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color: [0, 0, 0, 1],
        shape: "texture", blend: "add", texture: GLINT.sheet, uv: [0, 0, 1, 1] });
      const core = cores[used] ?? (cores[used] = { center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color: [0, 0, 0, 1],
        shape: "disc", blend: "add", softness: 1 });
      used++;
      centre[0] = at[0] + tx * reach; centre[1] = at[1] + ty * reach; centre[2] = at[2] + tz * reach;
      const local = space.local(centre), heart = size * GLINT.coreShare;
      const starColor = star.color as [number, number, number, number], coreColor = core.color as [number, number, number, number];
      for (let axis = 0; axis < 3; axis++) {
        star.center[axis] = core.center[axis] = local[axis]!;
        star.right[axis] = (right[axis]! * c + up[axis]! * s) * size;
        star.up[axis] = (up[axis]! * c - right[axis]! * s) * size;
        core.right[axis] = right[axis]! * heart;
        core.up[axis] = up[axis]! * heart;
        starColor[axis] = rays[axis]! * peak;
        coreColor[axis] = GLINT.core[axis]! * peak;
      }
      forward.add(star);
      forward.add(core);
    }
  }
  return {
    frame(nextEye, nextRight, nextUp, nextPixel, nextClock) {
      eye = nextEye; right = nextRight; up = nextUp; pixel = nextPixel; clock = nextClock;
      used = 0;
      forward = ctx.renderer.forward;
    },
    add,
  };
}
