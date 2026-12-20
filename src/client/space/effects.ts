// The helm's flight effects: stationary world dust around the presented ship, streaked along its actual velocity.
// Dust and Warp share that flight axis at every camera angle. Lens clearance keeps streaks out of the camera.
// Server-operated Warp adds long pale-blue streaks clear around the ship's flight axis. Every flying ship's engines
// burn: a hot amber plume proportional to throttle, blue in Warp and fast civilian transfers; turning lights the bells
// gently without a flame (TURN_GLOW). A level reached is the ship wrapped in gold: light rushing in to it and bursting
// out round it in rings and rays (LEVEL).
import type { Sprite } from "../../engine/forward";
import { add, cross, dot, forwardOf, length, normalize, rightOf, rotate, scale, sub, upOf, type Quat, type Vec3 } from "../../shared/flight";
import type { SceneContext } from "../scenes/context";
import { random } from "../../shared/random";
import { LEVEL_UP } from "../beats";
import { partRoots } from "./ships";

/**
 * Speed dust: `count` motes in a `box` metres about the ship, each at least `pixels` wide however far, a streak as long
 * as `shutter` seconds of travel (never past `longest` metres). How many show and how bright follows the ship's pace: its
 * speed on a log scale from `still` m/s (0) to `fast` m/s (1). At rest `idle` of the motes show at `dim` of full light,
 * rising to all of both as pace to the `curve`. Cruise sits low on that scale, so Warp's far denser, paler streaks stay
 * a look of their own while cruise's longer streaks still say how fast the ship is going.
 */
const DUST = { count: 520, box: 120, pixels: 1.4, shutter: 0.05, longest: 18, still: 10, fast: 50_000, idle: 0.12, dim: 0.25, curve: 1.4 } as const;
/**
 * Warp streaks: `count` in a `box` about the ship, as long as `shutter` seconds of travel (at most `longest` metres),
 * faded within `clear` radians of the velocity axis through the ship.
 */
const WARP = { count: 420, box: 600, pixels: 1.8, shutter: 0.022, longest: 520, clear: 0.2 } as const;
/**
 * Plumes, metres: full-throttle and Warp lengths, the flame reaching `reach` of that as it fades out. The glow is `bell`
 * times the bell lip's radius, so each flame fits its own nozzle; it lies across the nozzle's mouth, `lift` of the lip's
 * radius aft of it, rather than facing the camera: a camera-facing disc tilts into the bell and its walls cut it in a
 * crescent that turns with the camera. A flame's root is `width` of the glow, narrowing to
 * `tip` of that at its tail, its hot core `core` as wide and half as long; its root fades in until the camera sees it
 * `clear` of the lip's radius off the mouth's centre. Throttle sets the flame's length and light, not
 * its width: the root is `narrowest` of full width at the faintest burn and full by `widen` throttle; the mouth's glow
 * fills the same way with how hot the bell runs, burning or turning. Colours linear HDR, capped below white so a bell
 * keeps its hue.
 */
const PLUME = { thrust: 8, warp: 12, reach: 1.35, bell: 1.24, lift: 0.04, clear: 0.6, width: 0.75, tip: 0.25, core: 0.4, narrowest: 0.5, widen: 0.15 } as const;
/** A burn's share of full width, the mouth's glow or the flame's root, at `heat` 0–1 of full throttle. */
const widened = (heat: number) => Math.min(1, PLUME.narrowest + (1 - PLUME.narrowest) * heat / PLUME.widen);
/** A full-rate turn lights the bells as this much throttle does, mouth filled lip to lip, with no flame: the flame alone says thrust. */
const TURN_GLOW = 0.35;
/**
 * A level reached, at the helm (the ground's burst is view/effects.ts LEVEL; the headline and the stinger are the same):
 * for LEVEL_UP.peak seconds `rays` rays of light rush in from `from` metres to `to` round the ship's axis, each `long`
 * metres at the start and `thin` metres across; then they burst out to `out` metres, `reach` seconds, as `rings` rings
 * of light (staggered `stagger` seconds, `ring` metres across at the end) race ahead of the ship over `run` metres and
 * a flash `flash` metres across takes the hull. All gone within `seconds`.
 */
const LEVEL = {
  rays: 28, from: 24, to: 3.5, long: 7, thin: 0.35, out: 34, reach: 0.9, rings: 3, stagger: 0.12, ring: 26, run: 30, flash: 12, seconds: 1.8,
  hues: { core: [1.7, 1.5, 1.05], body: [1.7, 1.0, 0.25] },
} as const;
const HUES = {
  thrust: { core: [2.2, 1.35, 0.6], plume: [1.6, 0.75, 0.25], halo: [0.95, 0.42, 0.14] },
  warp: { core: [1.2, 1.6, 2.2], plume: [0.5, 0.85, 1.7], halo: [0.2, 0.42, 0.9] },
} as const;

/** Presented ship `position`, camera `eye`, and actual `velocity` are all in system coordinates, never GPU-local. */
interface EffectsView { position: Vec3; eye: Vec3; rotation: Quat; fovY: number; seconds: number; velocity: Vec3; warping: boolean }
/** A ship whose engines burn: `power` 0–1, or warping (blue); `turn` 0–1, its turn rate as a share of its hull's. */
export interface EngineShip {
  id: string; hull: string; position: readonly number[]; orientation: readonly number[];
  power: number; turn: number; warping: boolean;
}

interface FlightEffects {
  /** Call after space.camera establishes this frame's origin, before rendering. */
  draw(view: EffectsView, ships: readonly EngineShip[]): void;
  /** A level reached: the light gathers to the first of `ships` (the player's own) and bursts out round it. */
  levelUp(): void;
}

/** Nearest representative of a stationary, system-anchored lattice coordinate around the ship. */
function wrapped(seed: number, position: number, size: number): number {
  let p = Math.floor(position / size) * size + seed * size;
  if (p - position > size / 2) p -= size;
  if (p - position < -size / 2) p += size;
  return p;
}

interface Mote {
  seed: Vec3;
  sprite: Sprite & { color: [number, number, number, number] };
}

/** Camera jitter keyed only to the authoritative state tick and stepped effect clock. */
export function flightShake(tick: number, seconds: number): Vec3 {
  const rng = random(`space:shake:${tick}:${seconds}`);
  return [rng() - 0.5, rng() - 0.5, rng() - 0.5];
}

export function createFlightEffects(ctx: SceneContext): FlightEffects {
  const rng = random("space:flight:dust");
  const mote = (): Mote => ({
    seed: [rng(), rng(), rng()],
    sprite: { center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color: [0, 0, 0, 1], shape: "rect", blend: "add", softness: 1 },
  });
  const dust = Array.from({ length: DUST.count }, mote);
  const streaks = Array.from({ length: WARP.count }, mote);
  const point: Vec3 = [0, 0, 0], flow: Vec3 = [0, 0, 0], toEye: Vec3 = [0, 0, 0], side: Vec3 = [0, 0, 0];
  let engineMounts: ReadonlyMap<string, readonly { at: Vec3; radius: number }[]> = new Map();
  let mountsRequested = false;
  function requestMounts() {
    if (mountsRequested) return;
    mountsRequested = true;
    void ctx.pack("ship").then(loaded => {
      // Engine nozzles: the `engine` anchors of each part root, in the ship's frame, each with its bell's radius.
      const mounts = new Map<string, { at: Vec3; radius: number }[]>();
      for (const root of loaded.pack.json.roots) {
        const anchors = root.anchors.filter(a => a.extras.anchor === "engine").map(a => ({ at: [a.matrix[12]!, a.matrix[13]!, a.matrix[14]!] as Vec3, radius: Number(a.extras.radius) }));
        if (anchors.length) mounts.set(root.name, anchors);
      }
      engineMounts = mounts;
    }, () => {});
  }
  let clock = 0;

  /** The nearest a streak about `p`, `long` metres along unit `flow`, comes to `eye`. */
  function nearest(p: Vec3, eye: Vec3, flow: Vec3, long: number): number {
    const x = eye[0] - p[0], y = eye[1] - p[1], z = eye[2] - p[2];
    const t = Math.max(-long / 2, Math.min(long / 2, x * flow[0] + y * flow[1] + z * flow[2]));
    return Math.hypot(x - flow[0] * t, y - flow[1] * t, z - flow[2] * t);
  }

  function drawMotes(view: EffectsView, pixel: number) {
    const { position, eye, velocity, warping } = view;
    const speed = length(velocity);
    if (warping && speed < 1) return;
    // Even very slow drift follows velocity; a stationary mote's tiny extent uses a fixed world axis, never the orbit.
    if (speed > 0) scale(velocity, 1 / speed, flow);
    else { flow[0] = 0; flow[1] = 0; flow[2] = 1; }
    const settings = warping ? WARP : DUST;
    const long = Math.min(settings.longest, settings.shutter * speed + (warping ? 0 : 0.06));
    const pace = Math.min(1, Math.max(0, Math.log(speed / DUST.still) / Math.log(DUST.fast / DUST.still))) ** DUST.curve;
    const level = warping ? 2.4 : DUST.dim + (1 - DUST.dim) * pace;
    const shown = warping ? WARP.count : Math.ceil(DUST.count * (DUST.idle + (1 - DUST.idle) * pace));
    // Cross the floating-origin boundary once. Each retained sprite owns its buffers until the forward pass consumes it.
    const local = ctx.renderer.space.local(position);
    const motes = warping ? streaks : dust;
    for (let i = 0; i < shown; i++) {
      const { seed, sprite } = motes[i]!;
      for (let k = 0; k < 3; k++) point[k] = wrapped(seed[k]!, position[k]!, settings.box);
      const x = point[0] - position[0], y = point[1] - position[1], z = point[2] - position[2];
      const distance = Math.hypot(x, y, z);
      let fade = Math.max(0, 1 - distance / (settings.box / 2));
      // The hollow is the streaks' axis through the ship, not a cone about camera forward.
      if (warping) {
        const off = Math.acos(Math.min(1, Math.abs(x * flow[0] + y * flow[1] + z * flow[2]) / Math.max(distance, 1e-3)));
        fade *= Math.min(1, Math.max(0, off - WARP.clear) / WARP.clear);
      } else fade *= Math.min(1, nearest(point, position, flow, long) / 5);
      // Independently avoid smearing across the lens, even when the camera orbits outside the ship's clear lane.
      fade *= Math.min(1, nearest(point, eye, flow, long) / 5);
      if (fade <= 0.02) continue;
      sub(eye, point, toEye);
      cross(flow, toEye, side);
      const sideLength = length(side);
      if (sideLength < 1e-9) continue;
      const width = Math.max(warping ? 0.05 : 0.025, length(toEye) * pixel * settings.pixels) / 2;
      for (let k = 0; k < 3; k++) {
        sprite.center[k] = point[k]! - position[k]! + local[k]!;
        sprite.right[k] = side[k]! * width / sideLength;
        sprite.up[k] = flow[k]! * long / 2;
      }
      const a = level * fade;
      sprite.color[0] = (warping ? 0.55 : 1.3) * a;
      sprite.color[1] = (warping ? 0.75 : 1.2) * a;
      sprite.color[2] = (warping ? 1 : 1.05) * a;
      ctx.renderer.forward.add(sprite);
    }
  }

  /** Engine sprites, reused frame to frame (the forward pass consumes them within the frame); `used` this frame's. */
  const plumes: (Sprite & { color: [number, number, number, number] })[] = [];
  let used = 0;
  const rootsOf = new Map<string, string[]>();
  const camRight: Vec3 = [0, 0, 0], camUp: Vec3 = [0, 0, 0], back: Vec3 = [0, 0, 0], at: Vec3 = [0, 0, 0], local: Vec3 = [0, 0, 0];
  const across: Vec3 = [0, 0, 0], lipRight: Vec3 = [0, 0, 0], lipUp: Vec3 = [0, 0, 0];
  function sprite(shape: Sprite["shape"], softness: number, color: readonly number[], alpha: number): Sprite & { color: [number, number, number, number] } {
    const s = plumes[used++] ??= { center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color: [0, 0, 0, 1], shape, blend: "add", softness };
    s.shape = shape; s.softness = softness;
    s.color[0] = color[0]!; s.color[1] = color[1]!; s.color[2] = color[2]!; s.color[3] = alpha;
    return s;
  }
  /** A glow across the nozzle's mouth, in the lip's plane `lift` metres aft of it. */
  function disc(radius: number, lift: number, color: readonly number[], alpha: number, softness: number) {
    const s = sprite("disc", softness, color, alpha);
    for (let k = 0; k < 3; k++) { s.center[k] = local[k]! + back[k]! * lift; s.right[k] = lipRight[k]! * radius; s.up[k] = lipUp[k]! * radius; }
    ctx.renderer.forward.add(s);
  }
  /**
   * A flame from the bell along `back`, `long` metres, `width` half-width at its root narrowing to `tip` of it, fading
   * in over its first `hidden` metres.
   */
  function flame(long: number, width: number, tip: number, hidden: number, color: readonly number[], alpha: number) {
    const s = sprite("flame", 1, color, alpha);
    s.param = tip; s.root = Math.min(1, hidden / long);
    for (let k = 0; k < 3; k++) { s.center[k] = local[k]! + back[k]! * long / 2; s.right[k] = across[k]! * width; s.up[k] = back[k]! * long / 2; }
    ctx.renderer.forward.add(s);
  }

  function drawEngines(ship: EngineShip, view: EffectsView) {
    const power = ship.warping ? 1 : ship.power;
    const glow = Math.max(power, TURN_GLOW * ship.turn);
    if (glow <= 0.01) return;
    const shipLocal = ctx.renderer.space.local(ship.position as Vec3);
    rightOf(ship.orientation as Quat, lipRight); upOf(ship.orientation as Quat, lipUp);
    const hue = ship.warping ? HUES.warp : HUES.thrust;
    // A flicker shared by the ship's bells, a few per cent, so the burn lives without strobing.
    const flicker = 1 + 0.06 * Math.sin(clock * 37 + ship.position[0]!) + 0.04 * Math.sin(clock * 23.7);
    const long = (ship.warping ? PLUME.warp : PLUME.thrust * power) * flicker;
    scale(forwardOf(ship.orientation, back), -1, back);
    let roots = rootsOf.get(ship.hull);
    if (!roots) rootsOf.set(ship.hull, roots = partRoots(ship.hull));
    for (const root of roots) {
      for (const { at: mount, radius } of engineMounts.get(root) ?? []) {
        // The halo fills the mouth as wide as a burn of the same heat would, so a turn lights the bell lip to lip as a
        // burn does, and a burn's bell always covers its flame's root. Widened past its glow, the halo dims to match,
        // and the hot centre keeps the glow's size: a gentle burn or a turn reads as a dim, deep nozzle, not a lamp.
        const hot = PLUME.bell * radius * glow, size = PLUME.bell * radius * widened(glow);
        rotate(ship.orientation, mount, at);
        add(shipLocal, at, local);
        add(ship.position, at, at);
        sub(view.eye, at, toEye);
        const aft = dot(toEye, back), off = length(cross(back, toEye, across));
        normalize(across, across);
        disc(size, PLUME.lift * radius, hue.halo, (0.55 + 0.35 * glow) * Math.sqrt(hot / size), 1);
        disc(hot * 0.42, PLUME.lift * radius, hue.core, 1, 0.7);
        if (power <= 0.01) continue;
        const breadth = PLUME.bell * radius * PLUME.width * widened(power);
        // Seen from aft, a flame's root over the mouth is the edge of a flat sheet: it fades in until the camera sees
        // it `clear` of the lip's radius off the mouth's centre, where it leaves the mouth's glow.
        const clear = PLUME.clear * radius, hidden = aft > 0 ? clear * aft / (off + clear) : 0;
        // The flame and its hot core, both fading out from the bell; added together the root burns hottest.
        flame(long * PLUME.reach, breadth, PLUME.tip, hidden, hue.plume, 0.3 + 0.3 * power);
        flame(long * PLUME.reach / 2, breadth * PLUME.core, PLUME.tip, hidden, hue.core, 0.55 + 0.35 * power);
      }
    }
  }

  /** When the level's light began on this effect's clock, or null. */
  let levelled: number | null = null;
  const axisX: Vec3 = [0, 0, 0], axisY: Vec3 = [0, 0, 0], axisZ: Vec3 = [0, 0, 0], ray: Vec3 = [0, 0, 0], where: Vec3 = [0, 0, 0];
  const smooth = (e0: number, e1: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  function drawLevel(ship: EngineShip, view: EffectsView, age: number) {
    const peak = LEVEL_UP.peak, { core, body } = LEVEL.hues;
    rightOf(ship.orientation as Quat, axisX); upOf(ship.orientation as Quat, axisY); forwardOf(ship.orientation as Quat, axisZ);
    const shipLocal = ctx.renderer.space.local(ship.position as Vec3);
    const burst = Math.max(0, age - peak), out = smooth(0, LEVEL.reach, burst), gathering = Math.min(1, age / peak);
    // The rays: in toward the axis, then out from it, in the plane across the ship's nose.
    const reach = age < peak ? LEVEL.from + (LEVEL.to - LEVEL.from) * gathering ** 2 : LEVEL.to + (LEVEL.out - LEVEL.to) * (1 - (1 - out) ** 2);
    const long = age < peak ? LEVEL.long * (0.4 + 0.6 * gathering) : LEVEL.long * (1 + 2 * out);
    const alpha = age < peak ? 0.2 + 0.8 * gathering : 1 - out;
    for (let i = 0; i < LEVEL.rays; i++) {
      const angle = (i / LEVEL.rays) * Math.PI * 2 + (i % 2) * 0.05;
      for (let k = 0; k < 3; k++) {
        ray[k] = axisX[k]! * Math.cos(angle) + axisY[k]! * Math.sin(angle);
        where[k] = view.position[k]! + ray[k]! * reach;
      }
      sub(view.eye, where, toEye);
      cross(ray, toEye, side);
      const sideLength = length(side);
      if (sideLength < 1e-9 || alpha <= 0.01) continue;
      const hue = i % 2 ? core : body, s = sprite("rect", 1, hue, alpha * (i % 2 ? 0.7 : 1));
      for (let k = 0; k < 3; k++) {
        s.center[k] = shipLocal[k]! + ray[k]! * reach;
        s.right[k] = side[k]! * LEVEL.thin / sideLength;
        s.up[k] = ray[k]! * long / 2;
      }
      ctx.renderer.forward.add(s);
    }
    if (age < peak) return;
    // The rings racing ahead of the nose, and the flash on the hull.
    for (let r = 0; r < LEVEL.rings; r++) {
      const u = (burst - r * LEVEL.stagger) / (LEVEL.seconds - peak - r * LEVEL.stagger);
      if (u <= 0 || u >= 1) continue;
      const radius = LEVEL.to + (LEVEL.ring - LEVEL.to) * (1 - (1 - u) ** 2), a = (1 - u) * (1 - 0.2 * r);
      const s = sprite("ring", 0.35, r % 2 ? core : body, a);
      s.param = 0.9;
      for (let k = 0; k < 3; k++) {
        s.center[k] = shipLocal[k]! + axisZ[k]! * LEVEL.run * u * u;
        s.right[k] = axisX[k]! * radius;
        s.up[k] = axisY[k]! * radius;
      }
      ctx.renderer.forward.add(s);
    }
    const flash = 1 - smooth(0, 0.35, burst);
    if (flash > 0.01) {
      const s = sprite("disc", 1, core, flash);
      for (let k = 0; k < 3; k++) {
        s.center[k] = shipLocal[k]!;
        s.right[k] = camRight[k]! * LEVEL.flash;
        s.up[k] = camUp[k]! * LEVEL.flash;
      }
      ctx.renderer.forward.add(s);
    }
  }

  return {
    draw(view, ships) {
      if (ships.length) requestMounts();
      clock += view.seconds;
      used = 0;
      // The angle a pixel spans at the frame's height.
      const pixel = (2 * Math.tan(view.fovY / 2)) / Math.max(1, ctx.size().height);
      drawMotes(view, pixel);
      for (const ship of ships) drawEngines(ship, view);
      if (levelled !== null && ships[0]) {
        rightOf(view.rotation, camRight); upOf(view.rotation, camUp);
        if (clock - levelled > LEVEL.seconds) levelled = null;
        else drawLevel(ships[0], view, clock - levelled);
      }
    },
    levelUp() {
      levelled = clock;
    },
  };
}
