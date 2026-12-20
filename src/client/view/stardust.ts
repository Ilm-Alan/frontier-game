// The stardust: a few warm gold-white motes drifting slowly up round whatever holds something for this
// player: a wreck with loot for them, a treasure chest with loot left, a quest container or interactable an open
// objective needs (hud/interaction.ts `offers`, the interact key's own check). It looks the same at every distance and
// reach; the cursor and the prompt say what is in reach. A thing they do not need has none, and none is added once it
// stops holding anything for them (looted, emptied, gone): its motes already up fade out over LOOT_GONE_FADE, with the
// wreck or chest as it goes. It marks the thing, not its model: a chest's entity, an interactable's worked point (its
// focus), a wreck's drawn box.
// Each mote is a GPU particle (engine particles.ts) from the shared stardust-art sheet: a four-point star, a pale gold-white
// core inside an ochre rim, mostly blended with a little of its light added, so it reads as gold on a
// bright deck and glows against dark space.
import type { Vec3 } from "../../engine/math";
import type { ParticleLook } from "../../engine/particles";
import { CONTENT } from "../../shared/content";
import type { Entity } from "../../shared/protocol";
import { fnv1a } from "../../shared/random";
import { interactableFocus } from "../../shared/world";
import { offers } from "../hud/interaction";
import type { ObjectiveMarker } from "../hud/objectives";
import { LOOT_GONE_FADE, type ViewContext } from "./context";
import { paintStardustSheet, STARDUST_SHEET } from "./stardust-art";

/**
 * Round each thing, `alive` motes at once: `least`, and `perMetre` more for each metre its box spans, up to `most`. Each
 * lives `life` seconds, leaving upward within `cone` radians at `speed` m/s and easing to a slow rise, its size × `size`.
 * They are born in a box round the thing: a wreck's drawn box `margin` wider, from `wreckFloor` of its height to its
 * top; a chest's `chest` (half-extents) `chestLift` above its spot (a tall find's, before its front: view/chests.ts
 * `gather`); an interactable's `object` (half-extents)
 * `objectLift` above its focus, which lies on its working surface (born under it, they would rise out of it).
 */
const STARDUST = {
  alive: { least: 3, perMetre: 1.5, most: 7 },
  life: [2, 3] as const, speed: [0.18, 0.32] as const, cone: 0.4, size: [0.85, 1.2] as const,
  margin: 0.15, wreckFloor: 0.3,
  chest: [0.32, 0.2, 0.32] as const, chestLift: 0.25,
  body: [0.4, 0.15, 0.4] as const, bodyLift: 0.2,
  object: [0.35, 0.2, 0.35] as const, objectLift: 0.22,
} as const;
/**
 * Looks a thing's motes take, one each, so a thing's own can fade while others' stay. A look let go stays dark for its
 * motes' longest life, then serves again. Past this many things at once, things share looks.
 */
const LOOKS = 24;
/**
 * The mote's look: half-size in metres, shrinking a little as it rises; fades in and out over these shares of its life.
 * Sized and glowing to read at the gameplay camera on a warm, bright deck (the Recovery Deck's yellow), still a few
 * motes and never confetti.
 */
const LOOK: ParticleLook = {
  shape: { sheet: STARDUST_SHEET, frames: [0, 1] }, blend: "alpha", glow: 0.22,
  color: [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]], size: [0.045, 0.035], fade: [0.12, 0.3],
  drag: 0.35, gravity: -0.08, turbulence: 0.3, turbulenceScale: 1.5, soft: 0.05,
};
const UP: Vec3 = [0, 1, 0];

export interface Stardust {
  /** Dev stills: no motes are added while the effects' clocks hold. */
  hold(on: boolean): void;
  /**
 * Adds this frame's motes round each of `entities` that holds something for this player (`markers`: their objectives
 * in zone `zoneId`), over `dt` seconds.
 */
  update(entities: ReadonlyMap<string, Entity>, markers: readonly ObjectiveMarker[], zoneId: string, dt: number): void;
  clear(): void;
}

/**
 * A thing giving off stardust: the share of a mote owed it, its motes' seeds and look, the frame it was last seen
 * giving, and a wreck's drawn box across and tall (0 until known).
 */
interface Thing { owed: number; seed: number; sequence: number; look: number; frame: number; across: number; tall: number }
/** One of the motes' looks: its kind, how many things give off its motes, and how long until it is let go and fades. */
interface Look { kind: number; look: ParticleLook; users: number; fading: number; dark: number }

/**
 * Stardust reads a wreck's box from `size`, a fallen captain's animated chest from `bodyCenter`, and where a tall
 * chest's motes are born (a locker's, before its doors) from `gather`, which is false for any find low on its spot.
 */
export function createStardust(ctx: ViewContext, size: (id: string, out: Vec3) => boolean, bodyCenter: (id: string, out: Vec3) => boolean,
  gather: (id: string, at: Vec3, box: Vec3) => boolean): Stardust {
  const particles = ctx.renderer.particles;
  // The sheet is in before its look names it (a name unknown to the layers is fetched as an asset).
  ctx.renderer.fx.upload(STARDUST_SHEET, paintStardustSheet());
  void ctx.renderer.fx.ready();
  // Each look's colours, scaled as it fades (the motes' light with their cover: blended and added alike).
  const looks: Look[] = Array.from({ length: LOOKS }, (_, i) => {
    const look: ParticleLook = { ...LOOK, color: [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]] };
    return { kind: particles.define(`stardust-${i}`, look), look, users: 0, fading: 0, dark: 0 };
  });
  /** Sets look `i`'s light to `share` of its own. */
  function light(i: number, share: number) {
    const entry = looks[i]!;
    for (const color of entry.look.color) (color as unknown as number[]).fill(share);
    particles.define(`stardust-${i}`, entry.look);
  }
  /** A look for a new thing: a free one, else the live one fewest things share, else the one nearest its end of dark. */
  function take(): number {
    let shared = -1, waiting = 0;
    for (let i = 0; i < LOOKS; i++) {
      const entry = looks[i]!;
      if (!entry.users && !entry.dark) { entry.users++; return i; }
      if (entry.users && (shared < 0 || entry.users < looks[shared]!.users)) shared = i;
      if (!entry.users && entry.dark < looks[waiting]!.dark) waiting = i;
    }
    if (shared < 0) {
      shared = waiting;
      looks[shared]!.fading = looks[shared]!.dark = 0;
      light(shared, 1);
    }
    looks[shared]!.users++;
    return shared;
  }
  /** A thing lets go of its look: its last user's motes fade, then the look stays dark until they are gone. */
  function release(i: number) {
    const entry = looks[i]!;
    if (--entry.users > 0) return;
    entry.fading = LOOT_GONE_FADE;
    entry.dark = STARDUST.life[1];
  }

  const things = new Map<string, Thing>();
  /** Each zone's interactables' focuses, by id: on the prop's surface (shared/world.ts `interactableFocus`). */
  const focuses = new Map<string, ReadonlyMap<string, Readonly<Vec3>>>();
  const at: Vec3 = [0, 0, 0], box: Vec3 = [0, 0, 0], scratch: Vec3 = [0, 0, 0];
  const burst = {
    seed: 0, kind: 0, count: 1, at, box, direction: UP, cone: STARDUST.cone, speed: STARDUST.speed, life: STARDUST.life,
    size: STARDUST.size,
  };
  const meanLife = (STARDUST.life[0] + STARDUST.life[1]) / 2;
  let held = false;
  // This frame's inputs, for `visit` (no closure per frame).
  let frame = 0, step = 0, needs: readonly ObjectiveMarker[] = [];
  let focus: ReadonlyMap<string, Readonly<Vec3>> = new Map();

  /** Sets `at` and `box` round the thing; how many motes it keeps alive, 0 when it cannot be placed yet. */
  function place(entity: Entity, thing: Thing): number {
    const position = entity.motion.position, x = position[0], y = position[1], z = position[2];
    let across: number;
    if (entity.bodyOf) {
      if (!bodyCenter(entity.id, at)) return 0;
      at[1] += STARDUST.bodyLift;
      box[0] = STARDUST.body[0]; box[1] = STARDUST.body[1]; box[2] = STARDUST.body[2];
      across = STARDUST.body[0] * 2;
    } else if (entity.kind === "CORPSE") {
      if (!thing.tall) {
        if (!size(entity.id, scratch)) return 0;
        thing.across = Math.max(scratch[0], scratch[2]);
        thing.tall = scratch[1];
      }
      across = thing.across + STARDUST.margin * 2;
      const half = (thing.tall * (1 - STARDUST.wreckFloor)) / 2;
      at[0] = x; at[1] = y + thing.tall - half; at[2] = z;
      box[0] = box[2] = across / 2; box[1] = half;
    } else if (entity.kind === "CHEST") {
      if (gather(entity.id, at, box)) across = Math.max(box[0], box[2]) * 2;
      else {
        at[0] = x; at[1] = y + STARDUST.chestLift; at[2] = z;
        box[0] = STARDUST.chest[0]; box[1] = STARDUST.chest[1]; box[2] = STARDUST.chest[2];
        across = STARDUST.chest[0] * 2;
      }
    } else {
      const point = focus.get(entity.objectId ?? "");
      if (!point) return 0;
      at[0] = point[0]; at[1] = point[1] + STARDUST.objectLift; at[2] = point[2];
      box[0] = STARDUST.object[0]; box[1] = STARDUST.object[1]; box[2] = STARDUST.object[2];
      across = STARDUST.object[0] * 2;
    }
    const { least, perMetre, most } = STARDUST.alive;
    return Math.min(most, least + perMetre * across);
  }

  function visit(entity: Entity) {
    if (!offers(entity, needs)) return;
    let thing = things.get(entity.id);
    if (!thing) {
      const seed = fnv1a(`stardust:${entity.id}`);
      // A start part-way to its first mote, so things that begin together don't pulse together.
      things.set(entity.id, thing = { owed: (seed % 1024) / 1024, seed, sequence: 0, look: take(), frame, across: 0, tall: 0 });
    }
    thing.frame = frame;
    const alive = place(entity, thing);
    thing.owed += (alive / meanLife) * step;
    for (; thing.owed >= 1; thing.owed--) {
      burst.seed = (thing.seed + thing.sequence++) >>> 0;
      burst.kind = looks[thing.look]!.kind;
      particles.emit(burst);
    }
  }
  /** A thing no longer giving (looted, emptied, unneeded or gone) adds no more motes, and its own fade. */
  function sweep(thing: Thing, id: string) {
    if (thing.frame === frame) return;
    things.delete(id);
    release(thing.look);
  }
  /** Fades the looks let go over `dt` seconds, and lights each again once its motes are gone. */
  function settle(dt: number) {
    for (let i = 0; i < LOOKS; i++) {
      const entry = looks[i]!;
      if (!entry.dark) continue;
      if (entry.fading) {
        entry.fading = Math.max(0, entry.fading - dt);
        light(i, entry.fading / LOOT_GONE_FADE);
      }
      entry.dark = Math.max(0, entry.dark - dt);
      if (!entry.dark) light(i, 1);
    }
  }

  return {
    hold(on) {
      held = on;
    },
    update(entities, markers, zoneId, dt) {
      frame++;
      step = held ? 0 : dt;
      needs = markers;
      let known = focuses.get(zoneId);
      if (!known) focuses.set(zoneId, known = new Map((CONTENT.zones[zoneId]?.interactables ?? []).map(object => [object.id, interactableFocus(zoneId, object)])));
      focus = known;
      entities.forEach(visit);
      things.forEach(sweep);
      settle(step);
    },
    clear() {
      things.clear();
      for (let i = 0; i < LOOKS; i++) {
        const entry = looks[i]!;
        entry.users = entry.fading = entry.dark = 0;
        light(i, 1);
      }
    },
  };
}
