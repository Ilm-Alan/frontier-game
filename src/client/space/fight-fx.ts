// Fight's visuals at the helm (Combat): the enemies from the
// `space-enemies` pack (`enemy:<id>`, nose +z), and a struck shield's answer (SHIELD): a thin arc of its bubble where a
// bolt met it and a few faint motes off it (fight.ts SHIELD_FX).
// Sparks and explosions reuse mining-fx.ts.
import type { SpaceInstance } from "../../engine/space";
import type { MeshHandle } from "../../engine/world";
import { add, conjugate, cross, distance, dot, length, normalize, rightOf, rotate, scale, sub, upOf, type Quat, type Vec3 } from "../../shared/flight";
import { linearColor } from "../../shared/look";
import { SPACE_MODELS } from "../../shared/space";
import { random, type Random, type Seed } from "../../shared/random";
import type { SceneContext } from "../scenes/context";
import { SHIELD_FX, shieldFade } from "./fight";
import type { MiningView } from "./mining-fx";
import { DERELICT_PAINT } from "./ships";

/** An enemy to draw: its entity id, pack root and pose. */
export interface CraftPose { id: string; root: string; position: Vec3; orientation: Quat; derelict: boolean }
/**
 * A body this frame and its shape: `reach(toward)` its surface's distance from its centre toward a point (an enemy's
 * hull, shared/enemy-hull.ts; a ship's sphere), `support(axis)` half its outline across unit `axis`, `bound` the sphere
 * round it, `rayHit` where a ray first meets it, each half extent at least `least` metres (null on a miss).
 */
export interface BodyShape {
  position: Vec3; orientation: Quat; bound: number;
  reach(toward: readonly number[]): number;
  support(axis: readonly number[]): number;
  rayHit(eye: readonly number[], direction: readonly number[], least: number): number | null;
}
/** Where a body is now and its shape (null once it is gone). */
type BodyAt = (id: string) => BodyShape | null;

const SHIELD = {
  light: 0.8, bubble: 1.35, pixels: 4,
  spread: [0.16, 0.42], swell: 0.06, width: 0.012, segments: 10,
  motes: 5, speed: [0.25, 0.7], drag: 3, moteLife: [0.25, 0.5], moteSize: 0.02,
} as const;
/** SHIELD's light: the HUD's shield blue (linear) at its `light`. */
const BLUE = linearColor("#7CC4EA").map(c => c * SHIELD.light);

/** A struck shield on body `id`, `age` s old: where the bolt met it (unit, the body's own axes). */
interface Struck { id: string; age: number; at: Vec3 }
/** A mote off a struck shield: `offset` from its body's centre (system axes), flying at `velocity` m/s. */
interface Mote { id: string; offset: Vec3; velocity: Vec3; age: number; life: number; size: number }

interface FightFx {
  /** The enemies to draw now: new ones appear, missing ones go, the rest move. */
  set(crafts: readonly CraftPose[]): void;
  /** A bolt met body `id`'s shield at `point`; `seed` identifies that server bolt. */
  struck(id: string, point: Vec3, seed: Seed): void;
  /** Draws the struck shields about their bodies. */
  draw(view: MiningView): void;
  clear(): void;
}

/** The way along a bubble, level in a body's frame, at `normal` (unit): across the body's up, or its right where that fails. */
function levelOf(normal: Vec3, orientation: Quat): Vec3 {
  const across = cross(upOf(orientation), normal);
  return normalize(length(across) > 0.2 ? across : cross(rightOf(orientation), normal));
}
/**
 * Where a struck arc shows on a bubble seen from `toEye` (unit, from the body's centre), and the way it runs: where the
 * bolt met it (`normal`), level in the body's frame; or, met on the far side, that normal with its share toward the eye
 * taken out (the bubble's rim on the hit's side), running along the rim. Met dead behind the bubble, the rim's top as
 * seen (`viewUp`).
 */
function shownAt(normal: Vec3, toEye: Vec3, orientation: Quat, viewUp: Vec3): [Vec3, Vec3] {
  const toward = dot(normal, toEye);
  if (toward >= 0) return [normal, levelOf(normal, orientation)];
  const onRim = sub(normal, scale(toEye, toward));
  const centre = normalize(length(onRim) > 0.05 ? onRim : sub(viewUp, scale(toEye, dot(viewUp, toEye))));
  return [centre, normalize(cross(toEye, centre))];
}
const between = (rng: Random, range: readonly [number, number]) => range[0] + rng() * (range[1] - range[0]);

export function createFightFx(ctx: SceneContext, at: BodyAt): FightFx {
  const space = ctx.renderer.space;
  let roots: ReadonlyMap<string, readonly MeshHandle[]> | null = null;
  let pending: readonly CraftPose[] = [];
  const drawn = new Map<string, { root: string; derelict: boolean; items: SpaceInstance[] }>();
  const struck: Struck[] = [];
  const motes: Mote[] = [];
  /** The enemies' pack, asked for the first time crafts are set (space packs stay off the boot path). */
  let requested = false;
  /** The eye and its up at the last draw: a struck shield's motes leave from where its arc shows. */
  let looking: { eye: Vec3; up: Vec3 } | null = null;

  function remove(id: string) {
    const craft = drawn.get(id);
    if (craft) for (const item of craft.items) space.remove(item);
    drawn.delete(id);
  }
  /** A mote off body `id`'s bubble (`radius`) at `normal` (unit, system axes), thrown along it and a little out. */
  function shed(id: string, radius: number, normal: Vec3, along: Vec3, rng: Random) {
    const across = cross(normal, along);
    const way = normalize(add(add(scale(along, rng() * 2 - 1), scale(across, rng() * 2 - 1)), scale(normal, between(rng, [0.25, 0.6]))));
    motes.push({
      id, offset: scale(normal, radius), velocity: scale(way, radius * between(rng, SHIELD.speed)), age: 0, life: between(rng, SHIELD.moteLife),
      size: radius * SHIELD.moteSize,
    });
  }

  const fx: FightFx = {
    set(crafts) {
      pending = crafts;
      if (!requested && crafts.length) {
        requested = true;
        void ctx.pack(SPACE_MODELS.enemies.pack).then(enemies => {
          roots = enemies.handle.roots;
          fx.set(pending);
        }, () => {});
      }
      if (!roots) return;
      const seen = new Set<string>();
      for (const c of crafts) {
        seen.add(c.id);
        const at = { position: c.position, rotation: c.orientation };
        const d = drawn.get(c.id);
        if (d && d.root === c.root && d.derelict === c.derelict) {
          for (const item of d.items) space.move(item, at);
          continue;
        }
        if (d) remove(c.id);
        drawn.set(c.id, {
          root: c.root, derelict: c.derelict,
          items: (roots.get(c.root) ?? []).map(mesh => space.place(mesh, at, { castsShadow: true })),
        });
        if (c.derelict) for (const item of drawn.get(c.id)!.items) {
          if (item.instance.mesh.paint.family === "emissive") item.instance.paint.fill(0, 0, 3);
          else item.instance.paint.set(DERELICT_PAINT);
          item.instance.glow.fill(0);
          ctx.renderer.world.touch(item.instance);
        }
      }
      for (const id of [...drawn.keys()]) if (!seen.has(id)) remove(id);
    },
    struck(id, point, seed) {
      const rng = random(seed), body = at(id);
      if (!body) return;
      const normal = normalize(sub(point, body.position)), radius = body.reach(point) * SHIELD.bubble;
      struck.push({ id, age: 0, at: rotate(conjugate(body.orientation), normal) });
      const [from, along] = looking
        ? shownAt(normal, normalize(sub(looking.eye, body.position)), body.orientation, looking.up)
        : [normal, levelOf(normal, body.orientation)];
      for (let i = 0; i < SHIELD.motes; i++) shed(id, radius, from, along, rng);
    },
    draw(view) {
      const forward = ctx.renderer.forward;
      const { eye, rotation, seconds } = view;
      const right = rightOf(rotation), up = upOf(rotation);
      looking = { eye, up };
      const pixel = (2 * Math.tan(view.fovY / 2)) / Math.max(1, ctx.size().height);
      /** A thin stroke from `a` to `b`, `half` wide either side, facing the eye. */
      const stroke = (a: Vec3, b: Vec3, half: number, k: number) => {
        const centre = scale(add(a, b), 0.5), across = cross(sub(b, a), sub(eye, centre));
        if (length(across) === 0) return;
        forward.add({
          center: space.local(centre), right: scale(normalize(across), half), up: scale(sub(b, a), 0.5),
          color: [BLUE[0]! * k, BLUE[1]! * k, BLUE[2]! * k, 1], shape: "rect", blend: "add", softness: 0.5,
        });
      };
      for (let i = struck.length - 1; i >= 0; i--) {
        const s = struck[i]!;
        s.age += seconds;
        const life = SHIELD_FX.struck, body = at(s.id), k = shieldFade(s.age, life);
        if (!body || k <= 0) { struck.splice(i, 1); continue; }
        const radius = body.reach(add(body.position, rotate(body.orientation, s.at))) * SHIELD.bubble;
        const half = Math.max(radius * SHIELD.width, distance(body.position, eye) * pixel * SHIELD.pixels) / 2;
        // The patch where the bolt met the bubble, spreading and swelling as it fades, dimmer toward its ends.
        const toEye = normalize(sub(eye, body.position)), t = 1 - (1 - s.age / life) ** 2;
        const [normal, level] = shownAt(rotate(body.orientation, s.at), toEye, body.orientation, up);
        const spread = SHIELD.spread[0] + (SHIELD.spread[1] - SHIELD.spread[0]) * t, reach = radius * (1 + SHIELD.swell * t);
        const point = (u: number) => add(body.position, scale(add(scale(normal, Math.cos(u * spread)), scale(level, Math.sin(u * spread))), reach));
        for (let j = 0; j < SHIELD.segments; j++) {
          const from = (2 * j) / SHIELD.segments - 1, to = (2 * (j + 1)) / SHIELD.segments - 1, mid = (from + to) / 2;
          stroke(point(from), point(to), half, k * (1 - 0.75 * mid * mid));
        }
      }
      for (let i = motes.length - 1; i >= 0; i--) {
        const m = motes[i]!, body = at(m.id);
        m.age += seconds;
        if (!body || m.age >= m.life) { motes.splice(i, 1); continue; }
        m.offset = add(m.offset, scale(m.velocity, seconds));
        m.velocity = scale(m.velocity, Math.exp(-SHIELD.drag * seconds));
        const p = add(body.position, m.offset), size = Math.max(m.size, distance(p, eye) * pixel * SHIELD.pixels);
        forward.add({
          center: space.local(p), right: scale(right, size), up: scale(up, size), shape: "disc", blend: "add", softness: 0.5,
          color: [BLUE[0]! * (1 - m.age / m.life), BLUE[1]! * (1 - m.age / m.life), BLUE[2]! * (1 - m.age / m.life), 1],
        });
      }
    },
    clear() {
      for (const id of [...drawn.keys()]) remove(id);
      pending = [];
      struck.length = 0;
      motes.length = 0;
    },
  };
  return fx;
}
