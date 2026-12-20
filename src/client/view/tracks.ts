// What feet leave on open ground: dust kicked up at each footfall, a burst of it where a jump lands, a plume down a
// slide, and bootprints that stay a while before the dust takes them back. Open ground only: a deck keeps none of it.
// The dust is the Moon's as a game shows it: pale, lit by the sun, hanging and settling slowly, never a real vacuum's
// instant fall.
import type { Sprite } from "../../engine/forward";
import type { ParticleLook } from "../../engine/particles";
import { JUMP_SPEED, type GroundWorld } from "../../shared/ground";
import { linearColor } from "../../shared/look";
import type { Vec3 } from "../../shared/protocol";
import { drawnHeight } from "../../shared/terrain-drawn";
import type { ViewContext } from "./context";

/**
 * Dust: soft puffs, lit where they hang, slowing as they spread and settling under a light pull. They show against the
 * ground they hug, so they fade into it only at its very surface.
 */
const DUST_LOOK: ParticleLook = {
  shape: { sheet: "fx-smoke" }, blend: "alpha", lit: { scatter: 0.35 }, color: [[1, 1, 1, 1], [1, 1, 1, 0.8], [1, 1, 1, 0]],
  mid: 0.45, size: [0.3, 1], sizeEase: 0.5, drag: 1.3, gravity: 0.6, turbulence: 0.35, turbulenceScale: 0.5, soft: 0.08,
  spin: 0.3, fade: [0.03, 0.55],
};
/** Grit: specks thrown out with the dust, flying far on the light gravity and skipping to rest. */
const GRIT_LOOK: ParticleLook = {
  shape: "chip", blend: "alpha", lit: { scatter: 0.1 }, color: [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 0]], mid: 0.8,
  size: [1, 1], drag: 0.15, gravity: 5, bounce: { restitution: 0.25, friction: 0.6 }, soft: 0.02, spin: 10,
};
/** The dust's colour, a shade paler than the ground it rises from so it shows against it, and the grit's. */
const DUST = linearColor("#ECEAE4"), GRIT = linearColor("#868688");
const STEP = {
  // A foot's kick of dust: how many puffs at a run and at a walk, their size (m), life (s), and how fast they leave
  // (m/s) back along the stride and up. A runner's are a scuff at the ankle, gone within a second: a run is most of
  // what a captain does, so its dust stays a detail and the landing's is the show.
  puffs: [3, 1], size: [0.4, 0.75], life: [0.5, 0.85], back: 1.1, up: [0.6, 1.5], opacity: 0.7,
  grit: 2,
  // A foot stands this far to its side of the body's line.
  aside: 0.11,
} as const;
const LAND = {
  // A landing's ring: its puffs, grit and reach grow with the fall, from a jump on the flat (a ring a few metres
  // across that hangs a second or two) to a drop come down `hard` times as fast.
  hard: 2.2, puffs: [26, 52], grit: [20, 56], out: [3.2, 6], size: [1.1, 2.1], life: [1.5, 2.6], opacity: 1,
} as const;
const SLIDE = { every: 0.04, size: [0.9, 1.5], life: [1, 1.8], grit: 3, opacity: 0.9 } as const;
const PRINT = {
  // A bootprint: its painted square `half` metres from middle to edge, lifted a hair off the ground it lies on. The
  // newest `count` are kept, each `seconds` long, fading over the last `fade` of them, drawn within `within` metres.
  sheet: "tracks:boot", half: 0.3, lift: 0.02, opacity: 0.8, count: 400, seconds: 90, fade: 20, within: 70,
} as const;

/**
 * A suit boot's print, toe up the sheet: the dust it scuffed, wide and faint, and its sole pressed in, a long rounded
 * slab ridged from side to side, the print every picture of a walk on the Moon shows. Big and plain enough to read as
 * a print from a follow camera's ten metres, never as one more stone. Its alpha is how much it darkens.
 */
function paintPrint(): HTMLCanvasElement {
  const size = 512, canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const paint = canvas.getContext("2d")!, middle = size / 2;
  const scuff = paint.createRadialGradient(middle, middle, 40, middle, middle, 250);
  scuff.addColorStop(0, "rgba(255,255,255,0.3)");
  scuff.addColorStop(1, "rgba(255,255,255,0)");
  paint.fillStyle = scuff;
  paint.save();
  paint.translate(middle, middle);
  paint.scale(0.62, 1);
  paint.translate(-middle, -middle);
  paint.fillRect(0, 0, size, size);
  paint.restore();
  // The sole, 0.17 m by 0.42 m: its outline, then the ridges' grooves cut back out of it.
  const wide = 146, long = 358, left = middle - wide / 2, top = middle - long / 2;
  paint.fillStyle = "rgba(255,255,255,1)";
  paint.beginPath();
  paint.roundRect(left, top, wide, long, [wide / 2, wide / 2, wide * 0.42, wide * 0.42]);
  paint.fill();
  paint.globalCompositeOperation = "destination-out";
  paint.fillStyle = "rgba(0,0,0,0.62)";
  for (let y = top + 30; y < top + long - 20; y += 34) paint.fillRect(left, y, wide, 13);
  paint.globalCompositeOperation = "source-over";
  return canvas;
}

/**
 * How hard a landing at `speed` m/s is, 0 to 1: nothing for a jump on the flat, which a captain makes all day (it comes
 * down at the speed it left, JUMP_SPEED, on any ground), up to a drop come down LAND.hard times as fast. The dust, the
 * thud and the camera's jolt all take their size from it.
 */
export function landingForce(speed: number): number {
  return Math.max(0, Math.min(1, (speed - JUMP_SPEED) / (JUMP_SPEED * (LAND.hard - 1))));
}

interface Print { at: Vec3; along: Vec3; across: Vec3; born: number }

export interface Tracks {
  /** A foot coming down: the body at `at` heading `yaw`, its `left` foot or its right, at a run or (`walking`) a walk. */
  step(at: Readonly<Vec3>, yaw: number, left: boolean, walking: boolean, seed: number): void;
  /** A body landing at `at`, coming down at `speed` m/s. */
  land(at: Readonly<Vec3>, yaw: number, speed: number, seed: number): void;
  /** A body sliding down a face at `at` with `velocity`, this frame of `dt` seconds. */
  slide(id: string, at: Readonly<Vec3>, velocity: Readonly<Vec3>, dt: number): void;
  /** Queues this frame's bootprints near `focus` (after the actors have posed, before the frame renders). */
  update(dt: number, focus: Readonly<Vec3>): void;
  clear(): void;
}

/** Tracks on `ground()`, the ground walked now (none: nothing is left). */
export function createTracks(ctx: ViewContext, ground: () => GroundWorld | null): Tracks {
  const particles = ctx.renderer.particles;
  const dust = particles.define("ground dust", DUST_LOOK), grit = particles.define("ground grit", GRIT_LOOK);
  const prints: Print[] = [], sprites: Sprite[] = [];
  let next = 0, clock = 0;
  const sliding = new Map<string, number>();
  const velocity: Vec3 = [0, 0, 0], point: Vec3 = [0, 0, 0], normal: Vec3 = [0, 1, 0];

  /** The drawn open ground's upward normal at (x, z) into `normal`; false on a deck or where there is no open ground. */
  function surface(at: Readonly<Vec3>): boolean {
    const world = ground(), terrain = world?.terrain;
    if (!terrain || !world.open(at as Vec3)) return false;
    const e = terrain.cell / 2, x = at[0], z = at[2];
    const dx = (drawnHeight(terrain, x + e, z) - drawnHeight(terrain, x - e, z)) / (2 * e), dz = (drawnHeight(terrain, x, z + e) - drawnHeight(terrain, x, z - e)) / (2 * e);
    const length = Math.hypot(dx, 1, dz);
    normal[0] = -dx / length; normal[1] = 1 / length; normal[2] = -dz / length;
    return true;
  }
  ctx.renderer.fx.upload(PRINT.sheet, paintPrint());
  void ctx.renderer.fx.ready();
  /** A print: the painted sole in unlit black, so it only ever darkens the dust under it, in sun or in shade. */
  function sprite(): Sprite {
    return { center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color: [0, 0, 0, 0], shape: "texture", blend: "alpha", texture: PRINT.sheet, uv: [0, 0, 1, 1] };
  }
  /** Level direction (vx, vz) laid on the slope whose normal is `normal`: its drop along the normal taken out, then made unit. */
  function lay(vx: number, vz: number, out: Vec3): void {
    const vy = -(normal[0] * vx + normal[2] * vz) / normal[1], length = Math.hypot(vx, vy, vz);
    out[0] = vx / length; out[1] = vy / length; out[2] = vz / length;
  }
  /**
   * Presses a bootprint where the `left` or right foot of a body at `at`, heading `yaw`, comes down, and leaves the
   * foot's place in `point`. `surface(at)` has passed.
   */
  function press(at: Readonly<Vec3>, yaw: number, left: boolean): void {
    // The body's line (a heading of 0 looks down +z) and the foot's side of it.
    const fx = Math.sin(yaw), fz = Math.cos(yaw), side = left ? 1 : -1;
    const x = at[0] + fz * side * STEP.aside, z = at[2] - fx * side * STEP.aside, y = drawnHeight(ground()!.terrain!, x, z);
    const print = prints[next] ??= { at: [0, 0, 0], along: [0, 0, 0], across: [0, 0, 0], born: 0 };
    print.at[0] = x + normal[0] * PRINT.lift; print.at[1] = y + normal[1] * PRINT.lift; print.at[2] = z + normal[2] * PRINT.lift;
    lay(fx, fz, print.along);
    lay(fz, -fx, print.across);
    print.born = clock;
    next = (next + 1) % PRINT.count;
    point[0] = x; point[1] = y; point[2] = z;
  }

  return {
    step(at, yaw, left, walking, seed) {
      if (!surface(at)) return;
      press(at, yaw, left);
      point[1] += 0.08;
      velocity[0] = -Math.sin(yaw) * STEP.back; velocity[1] = 0.2; velocity[2] = -Math.cos(yaw) * STEP.back;
      particles.emit({
        seed, kind: dust, count: STEP.puffs[walking ? 1 : 0], at: point, radius: 0.12, direction: normal, cone: 1.2, velocity,
        speed: [STEP.up[0], STEP.up[1]], life: STEP.life, size: STEP.size, tint: DUST, opacity: walking ? STEP.opacity * 0.75 : STEP.opacity,
      });
      if (!walking) particles.emit({ seed: seed + 1, kind: grit, count: STEP.grit, at: point, radius: 0.08, direction: normal, cone: 1.1, velocity, speed: [0.8, 2.4], life: [0.5, 1.1], size: [0.01, 0.022], tint: GRIT });
    },
    land(at, yaw, speed, seed) {
      if (!surface(at)) return;
      // Both feet come down together.
      press(at, yaw, true);
      press(at, yaw, false);
      const hard = landingForce(speed), mix = (range: readonly [number, number]) => range[0] + (range[1] - range[0]) * hard;
      point[0] = at[0]; point[1] = drawnHeight(ground()!.terrain!, at[0], at[2]) + 0.1; point[2] = at[2];
      // A ring of dust rolling out along the ground, and grit thrown up and out of it.
      particles.emit({
        seed, kind: dust, count: Math.round(mix(LAND.puffs)), at: point, radius: 0.25, radial: true, direction: normal, cone: 1.45,
        speed: [LAND.out[0] * (0.6 + 0.4 * hard), mix(LAND.out)], life: LAND.life, size: [LAND.size[0], mix(LAND.size)], tint: DUST, opacity: LAND.opacity,
      });
      particles.emit({
        seed: seed + 1, kind: grit, count: Math.round(mix(LAND.grit)), at: point, radius: 0.2, direction: normal, cone: 1.2,
        speed: [1.2, 2 + 4 * hard], life: [0.9, 1.8], size: [0.012, 0.03], tint: GRIT,
      });
    },
    slide(id, at, moving, dt) {
      if (!surface(at)) return;
      const due = (sliding.get(id) ?? 0) - dt;
      if (due > 0) { sliding.set(id, due); return; }
      sliding.set(id, SLIDE.every);
      point[0] = at[0]; point[1] = at[1] + 0.15; point[2] = at[2];
      // The plume hangs where the feet passed: it keeps a little of the slide's way and none of its fall.
      velocity[0] = moving[0] * 0.25; velocity[1] = 0.3; velocity[2] = moving[2] * 0.25;
      const seed = (Math.imul(Math.round(at[0] * 100), 73856093) ^ Math.imul(Math.round(at[2] * 100), 19349663)) >>> 0;
      particles.emit({ seed, kind: dust, count: 1, at: point, radius: 0.25, direction: normal, cone: 1.3, velocity, speed: [0.2, 0.9], life: SLIDE.life, size: SLIDE.size, tint: DUST, opacity: SLIDE.opacity });
      particles.emit({ seed: seed + 1, kind: grit, count: SLIDE.grit, at: point, radius: 0.2, direction: normal, cone: 1.3, velocity, speed: [0.8, 2.6], life: [0.6, 1.2], size: [0.01, 0.025], tint: GRIT });
    },
    update(dt, focus) {
      clock += dt;
      let used = 0;
      for (const print of prints) {
        const age = clock - print.born;
        if (age >= PRINT.seconds || Math.hypot(print.at[0] - focus[0], print.at[2] - focus[2]) > PRINT.within) continue;
        const s = sprites[used++] ??= sprite();
        for (let k = 0; k < 3; k++) {
          s.center[k] = print.at[k]!;
          s.up[k] = print.along[k]! * PRINT.half;
          s.right[k] = print.across[k]! * PRINT.half;
        }
        (s.color as [number, number, number, number])[3] = PRINT.opacity * Math.min(1, (PRINT.seconds - age) / PRINT.fade);
        ctx.renderer.forward.add(s);
      }
    },
    clear() {
      prints.length = 0;
      next = 0;
      sliding.clear();
    },
  };
}
