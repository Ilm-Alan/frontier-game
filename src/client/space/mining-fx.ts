// Mining's visuals at the helm (Mine), forward sprites about the floating
// origin once a frame, and the pickups' little models: bolts as bright pulp streaks with a hot head, missiles as a
// white-hot motor over a long pale exhaust; a spark where one lands; a rock's break as a flash, a cloud of sunlit dust
// and a spray of tumbling chips. Pickups keep their physical silhouettes and slow tumble, with a tight glow and
// glints by rarity (glints.ts); confirmed collection shimmers and fades the object where it floats.
import type { Sprite } from "../../engine/forward";
import type { SpaceInstance } from "../../engine/space";
import type { MeshHandle } from "../../engine/world";
import { add, axisAngle, cross, distance, length, multiply, normalize, rightOf, rotate, scale, sub, upOf, type Quat, type Vec3 } from "../../shared/flight";
import type { CargoLook } from "../../shared/haul";
import { CONTENT } from "../../shared/content";
import type { Rarity } from "../../shared/content/types";
import type { ServerEvents } from "../../shared/protocol";
import { SPACE_MODELS } from "../../shared/space";
import { fnv1a, random, type Random, type Seed } from "../../shared/random";
import type { SceneContext } from "../scenes/context";
import { createGlints } from "./glints";
import { oreHue, pickupLoad } from "./mining";

/**
 * A bolt: a hot ball `head` metres across (never under `headPixels`) trailing a tail up to `length` metres, no longer
 * than it has flown, so it never reaches back past its muzzle. The tail is widest and brightest at the head and narrows
 * to `taper` of that as it fades out behind, so which way it flies reads from any side, not just from the chase camera
 * behind (a tail even along its length read as a beam into the ship from in front). At least `pixels` wide. A bolt a few
 * pixels across moves too far a frame for the temporal pass to keep it (its 3 × 3 clip keeps only a solid patch), so
 * the head's flat core stays several pixels wide at any range. Linear HDR.
 */
const BOLT = {
  length: 34, width: 0.45, pixels: 5, taper: 0.3, head: 1.6, headPixels: 12, core: [3.6, 1.6, 0.55], halo: [1.6, 0.5, 0.2], other: [0.6, 1.4, 3],
  enemy: [4.2, 0.4, 0.7], enemyHalo: [1.9, 0.1, 0.25],
} as const;
/** A missile: a white-hot motor `head` metres across (never under `headPixels`) over a pale exhaust up to `trail` metres, as a bolt's tail. */
const MISSILE = { trail: 46, width: 0.5, taper: 0.5, head: 1.2, headPixels: 9, core: [5, 4.2, 3], glow: [2.2, 0.9, 0.3], exhaust: [0.6, 0.62, 0.7] } as const;
/** A spark: `seconds` long, a flash `size` metres across and `chips` motes thrown at up to `speed` m/s. */
const SPARK = { seconds: 0.28, size: 2.2, chips: 7, speed: 26 } as const;
/**
 * A break: a flash, `dust` puffs swelling to `dustGrow`× the rock over `dustSeconds`, `chips` thrown at up to `speed` m/s.
 * The chips are sized and thrown for a rock up to `grit` m in radius; a bigger burst's grow with it and fly farther, so
 * they still read as grit beside its dust.
 */
const BURST = { flashSeconds: 0.35, dust: 9, dustSeconds: 2.6, dustGrow: 1.9, chips: 26, chipSeconds: 1.8, speed: 30, grit: 6 } as const;
/** A ship's gun going off: a hot amber flash `size` metres across at the muzzle for `seconds`, riding the hull. */
const MUZZLE = { seconds: 0.09, size: 2.4, color: [3.6, 1.8, 0.7] } as const;
/**
 * A flash's soft edge against a surface (forward.ts Sprite `depthFade`), a share of its radius: it stands that much nearer
 * the eye and fades over it where a hull or a rock cuts into it, so a ball overlapping the skin glows on it, never sliced.
 */
const FLASH_FADE = 0.5;
/** Physical objects first: generous silhouettes, slow tumble, and glows smaller than their models. */
const FRAGMENT = { size: 0.72, seamSize: 0.86, spin: 0.35 } as const;
const LOOT = { size: 0.46, centre: -0.6, spin: 0.3, hue: [1, 0.78, 0.42] } as const;
const PICKUP = { glow: 0.28, pixels: 1.5, seconds: 0.26, linger: 0.1 } as const;

/**
 * A bolt to draw: yours (amber), another ship's (cyan), an enemy's (hostile red), or a missile (anyone's: they all look
 * alike); `travelled` metres from its muzzle.
 */
export interface DrawnBolt { position: Vec3; velocity: Vec3; travelled: number; kind: "OWN" | "OTHER" | "ENEMY" | "MISSILE" }
export interface DrawnFragment { id: string; position: Vec3; itemId: string; seam: boolean }
export interface MiningView { eye: Vec3; rotation: Quat; fovY: number; seconds: number }

export interface MiningFx {
  /** A gun of the ship at `pose` fired from `offset` (ship frame): the flash follows the hull as it moves. */
  muzzle(pose: { readonly position: Vec3; readonly orientation: Quat }, offset: Readonly<Vec3>): void;
  /** A bolt struck something at `at`; `seed` identifies that authoritative bolt. */
  spark(at: Vec3, hue: Vec3, seed: Seed): void;
  /** A rock of `radius` at `at` broke; `seed` identifies the break event (entity and server tick). */
  burst(at: Vec3, radius: number, hue: Vec3, seed: Seed): void;
  /** Retains the actual object for a collection flourish, never inferred from an entity disappearing. */
  collect(scoop: ServerEvents["salvage_scooped"]): void;
  /** Draws sparkling pickups and their stationary, confirmed collection shimmers. */
  draw(view: MiningView, bolts: readonly DrawnBolt[], fragments: readonly DrawnFragment[]): void;
  /** Drops every fragment model and effect (leaving the helm). */
  clear(): void;
}

interface Mote { at: Vec3; velocity: Vec3; age: number; life: number; size: number; color: readonly number[]; lit: boolean; grow: number }
/** A physical pickup: mineral cluster, loose hardware, or compact cargo bundle, first drawn at `born` (the glints' clock). */
interface Pebble {
  items: SpaceInstance[]; load: CargoLook | null; root: string; position: Vec3; rotation: Quat;
  axis: Vec3; seam: boolean; hue: Vec3; rarity: Rarity; rich: boolean; born: number;
}
interface Collection { pebble: Pebble; age: number }

/** A stable 0–1 hash of an id. */
function unit(id: string): number {
  return (fnv1a(id) % 10007) / 10007;
}
const randomUnit = (rng: Random): Vec3 => {
  const z = rng() * 2 - 1, a = rng() * Math.PI * 2, r = Math.sqrt(1 - z * z);
  return [Math.cos(a) * r, z, Math.sin(a) * r];
};

export function createMiningFx(ctx: SceneContext): MiningFx {
  const space = ctx.renderer.space, world = ctx.renderer.world;
  let roots: ReadonlyMap<string, readonly MeshHandle[]> | null = null;
  /** The cargo pack's roots: loot's loads. */
  let cargoRoots: ReadonlyMap<string, readonly MeshHandle[]> | null = null;
  /** The rocks' and the cargo's packs, asked for the first time pickups are drawn (space packs stay off the boot path). */
  let requested = false;
  /** Seconds drawn: the glints' clock. */
  let clock = 0;
  const glints = createGlints(ctx);
  const motes: Mote[] = [];
  const flashes: { at: Vec3; age: number; life: number; size: number; color: readonly number[]; follow?: { pose: { readonly position: Vec3; readonly orientation: Quat }; offset: Vec3 } }[] = [];
  const pebbles = new Map<string, Pebble>();
  const collections = new Map<string, Collection>();
  const seen = new Set<string>();

  function requestPacks() {
    if (requested) return;
    requested = true;
    void ctx.pack(SPACE_MODELS.rocks.pack).then(loaded => { roots = loaded.handle.roots; }, () => {});
    void ctx.pack(SPACE_MODELS.cargo.pack).then(loaded => { cargoRoots = loaded.handle.roots; }, () => {});
  }
  /** Cargo is hung from its top; mineral clusters and hardware are centred on their origins. */
  function poseOf(p: Pebble, at: Vec3) {
    const size = p.load ? LOOT.size : p.root === "pickup:scrap" ? 0.95 : p.root === "pickup:capacitor" ? 0.8
      : p.seam ? FRAGMENT.seamSize : FRAGMENT.size;
    return { position: p.load ? sub(at, rotate(p.rotation, [0, LOOT.centre * size, 0])) : at, rotation: p.rotation, scale: size };
  }
  function place(f: DrawnFragment): Pebble {
    const u = unit(f.id), item = CONTENT.items[f.itemId];
    const hardware = f.itemId === "SCRAP_PLATE" ? "pickup:scrap" : f.itemId === "BURNT_CAPACITOR" ? "pickup:capacitor" : null;
    const load = hardware ? null : pickupLoad(f.itemId);
    const rarity: Rarity = item && "rarity" in item ? item.rarity : "COMMON";
    const hue: Vec3 = rarity === "LEGENDARY" ? [1.3, 0.6, 0.15] : rarity === "EPIC" ? [1, 0.35, 1.2]
      : rarity === "RARE" ? [0.3, 0.65, 1.3] : rarity === "UNCOMMON" ? [0.35, 1, 0.4]
      : load || hardware ? [...LOOT.hue] : oreHue(f.itemId);
    const root = hardware ?? (load ? SPACE_MODELS.cargo.roots[load] : `pickup:ore-${Math.floor(u * 3)}`);
    const rotation = axisAngle(normalize([u - 0.5, 0.6, 0.4 - u]), u * 6.28);
    const axis = normalize([Math.sin(u * 40), Math.cos(u * 23), Math.sin(u * 61 + 1)]);
    const pebble: Pebble = { items: [], load, root, position: f.position, rotation, axis, seam: f.seam, hue, rarity,
      rich: rarity !== "COMMON" || f.seam, born: clock };
    const at = poseOf(pebble, f.position);
    const meshes = (load ? cargoRoots : roots)?.get(root);
    pebble.items = (meshes ?? []).map(mesh => {
      const instance = space.place(mesh, at, { castsShadow: false });
      // Keep the dark matrix and metal paint; colour only the ore's mineral faces.
      if (!load && !hardware && mesh.name.includes("mineral")) {
        instance.instance.paint.set(hue);
      }
      // Enough fill to keep silhouettes readable in shade, never an emissive ball.
      instance.instance.glow.set([hue[0] * 0.035, hue[1] * 0.035, hue[2] * 0.035]);
      world.touch(instance.instance);
      return instance;
    });
    return pebble;
  }
  function drop(p: Pebble) {
    for (const item of p.items) space.remove(item);
  }

  const disc = (at: Vec3, size: number, color: readonly number[], right: Vec3, up: Vec3, softness = 1, blend: Sprite["blend"] = "add", lit = false, depthFade = 0): Sprite => ({
    center: space.local(at), right: scale(right, size), up: scale(up, size), color: [color[0]!, color[1]!, color[2]!, color[3] ?? 1],
    shape: "disc", blend, softness, depthFade, ...(lit ? { lit } : {}),
  });
  /**
   * A tail from `head` back along `dir` for `long` metres, facing the eye: `width` half-wide at the head, narrowing to
   * `taper` of that and fading out behind. None seen end-on (looking down the bolt's path: its head shows it).
   */
  function tail(head: Vec3, dir: Vec3, long: number, width: number, taper: number, color: readonly number[], eye: Vec3) {
    const across = cross(dir, sub(eye, head)), size = length(across);
    if (long <= 0 || size < 1e-6) return;
    // The flame shape's root (−up) is its full, bright end: the head.
    ctx.renderer.forward.add({
      center: space.local(sub(head, scale(dir, long / 2))), right: scale(across, width / size), up: scale(dir, -long / 2),
      color: [color[0]!, color[1]!, color[2]!, 1], shape: "flame", param: taper, blend: "add", softness: 1,
    });
  }
  /** A bolt's or missile's head: a harder `core` disc `size` across in a soft `halo` disc `spread` times that. */
  function head(at: Vec3, size: number, spread: number, core: readonly number[], halo: readonly number[], right: Vec3, up: Vec3) {
    ctx.renderer.forward.add(disc(at, size * spread, halo, right, up));
    ctx.renderer.forward.add(disc(at, size, core, right, up, 0.3));
  }

  return {
    muzzle(pose, offset) {
      const local: Vec3 = [offset[0], offset[1], offset[2]];
      flashes.push({ at: add(pose.position, rotate(pose.orientation, local)), age: 0, life: MUZZLE.seconds, size: MUZZLE.size, color: MUZZLE.color, follow: { pose, offset: local } });
    },
    spark(at, hue, seed) {
      const rng = random(seed);
      flashes.push({ at, age: 0, life: SPARK.seconds, size: SPARK.size, color: [2.6 * hue[0] + 1, 2.6 * hue[1] + 0.8, 2.6 * hue[2] + 0.5] });
      for (let i = 0; i < SPARK.chips; i++)
        motes.push({ at, velocity: scale(randomUnit(rng), SPARK.speed * (0.4 + 0.6 * rng())), age: 0, life: SPARK.seconds * (1 + rng()), size: 0.18, color: [2.4, 1.3, 0.5], lit: false, grow: 0 });
    },
    burst(at, radius, hue, seed) {
      const rng = random(seed);
      flashes.push({ at, age: 0, life: BURST.flashSeconds, size: radius * 2.2, color: [2 + hue[0], 1.6 + hue[1], 1.2 + hue[2]] });
      for (let i = 0; i < BURST.dust; i++) {
        const dir = randomUnit(rng);
        motes.push({ at: add(at, scale(dir, radius * 0.4)), velocity: scale(dir, 2 + 4 * rng()), age: 0, life: BURST.dustSeconds * (0.7 + 0.5 * rng()),
          size: radius * (0.5 + 0.4 * rng()), color: [0.42, 0.37, 0.32, 0.55], lit: true, grow: BURST.dustGrow });
      }
      const grit = Math.max(1, radius / BURST.grit);
      for (let i = 0; i < BURST.chips; i++) {
        const dir = randomUnit(rng), glows = i % 3 === 0;
        motes.push({ at: add(at, scale(dir, radius * 0.6)), velocity: scale(dir, BURST.speed * Math.sqrt(grit) * (0.3 + 0.7 * rng())), age: 0,
          life: BURST.chipSeconds * (0.6 + 0.6 * rng()), size: (0.25 + 0.45 * rng()) * grit,
          color: glows ? [hue[0] * 1.8, hue[1] * 1.8, hue[2] * 1.8] : [0.5, 0.45, 0.4, 1], lit: !glows, grow: 0 });
      }
    },
    collect(scoop) {
      if (collections.has(scoop.fragmentId)) return;
      requestPacks();
      const pebble = pebbles.get(scoop.fragmentId)
        ?? place({ id: scoop.fragmentId, itemId: scoop.itemId, position: scoop.position, seam: false });
      // Replica fragment positions are pooled and reused; this cosmetic owns its last visible location.
      pebble.position = [...pebble.position];
      pebbles.delete(scoop.fragmentId);
      collections.set(scoop.fragmentId, { pebble, age: 0 });
    },
    draw(view, bolts, fragments) {
      const forward = ctx.renderer.forward;
      if (fragments.length) requestPacks();
      const { eye, rotation, seconds } = view;
      clock += seconds;
      const right = rightOf(rotation), up = upOf(rotation);
      const pixel = (2 * Math.tan(view.fovY / 2)) / Math.max(1, ctx.size().height);
      glints.frame(eye, right, up, pixel, clock);

      for (const b of bolts) {
        const speed = length(b.velocity);
        if (speed < 1) continue;
        const dir = scale(b.velocity, 1 / speed), d = distance(b.position, eye);
        if (b.kind === "MISSILE") {
          const width = Math.max(MISSILE.width, d * pixel * 3) / 2, long = Math.min(MISSILE.trail, b.travelled);
          tail(b.position, dir, long, width * 2.2, MISSILE.taper, MISSILE.exhaust, eye);
          tail(b.position, dir, long * 0.3, width, MISSILE.taper, MISSILE.glow, eye);
          head(b.position, Math.max(MISSILE.head, d * pixel * MISSILE.headPixels) / 2, 2.4, MISSILE.core, MISSILE.glow, right, up);
          continue;
        }
        const width = Math.max(BOLT.width, d * pixel * BOLT.pixels) / 2, long = Math.min(BOLT.length, b.travelled);
        const core = b.kind === "OWN" ? BOLT.core : b.kind === "ENEMY" ? BOLT.enemy : BOLT.other;
        const halo = b.kind === "OWN" ? BOLT.halo : b.kind === "ENEMY" ? BOLT.enemyHalo : [core[0] * 0.4, core[1] * 0.4, core[2] * 0.4];
        tail(b.position, dir, long, width * 2.4, BOLT.taper, halo, eye);
        tail(b.position, dir, long * 0.8, width, BOLT.taper, core, eye);
        head(b.position, Math.max(BOLT.head, d * pixel * BOLT.headPixels) / 2, 2, core, halo, right, up);
      }

      // Despawn, expiry, and interest changes simply remove a pickup; only collect() starts a shimmer.
      seen.clear();
      for (const f of fragments) {
        if (collections.has(f.id)) continue;
        seen.add(f.id);
        let p = pebbles.get(f.id);
        if (!p || (!p.items.length && (p.load ? cargoRoots : roots))) {
          const born = p?.born;
          if (p) drop(p);
          p = place(f);
          if (born !== undefined) p.born = born;
          pebbles.set(f.id, p);
        }
        p.position = f.position;
        p.rotation = multiply(axisAngle(p.axis, (p.load ? LOOT.spin : FRAGMENT.spin) * seconds), p.rotation);
        const at = poseOf(p, f.position);
        for (const item of p.items) space.move(item, at);
        const d = distance(f.position, eye), g = p.rich ? 0.16 : 0.065;
        const glow = Math.max(PICKUP.glow, d * pixel * PICKUP.pixels);
        forward.add(disc(f.position, glow, [p.hue[0] * g, p.hue[1] * g, p.hue[2] * g, 1], right, up));
        // Owned by the visible pickup: drift and origin rebases follow it, and collection, despawn and expiry stop its
        // glints on the same frame.
        glints.add(f.position, at.scale, f.id, p.rarity, p.hue, clock - p.born);
      }
      for (const [id, p] of pebbles) {
        if (seen.has(id)) continue;
        // No pickup flourish for an unconfirmed disappearance.
        drop(p);
        pebbles.delete(id);
      }
      for (const [id, collection] of collections) {
        collection.age += seconds;
        const p = collection.pebble;
        if (collection.age >= PICKUP.seconds + PICKUP.linger) {
          drop(p);
          collections.delete(id);
          continue;
        }
        const t = Math.min(1, collection.age / PICKUP.seconds);
        p.rotation = multiply(axisAngle(p.axis, (p.load ? LOOT.spin : FRAGMENT.spin) * seconds), p.rotation);
        const at = poseOf(p, p.position), cover = 1 - t * t * (3 - 2 * t);
        const sheen = Math.sin(Math.PI * t) * 0.3;
        for (const item of p.items) {
          item.instance.glow.set([p.hue[0] * 0.035 + sheen, p.hue[1] * 0.035 + sheen, p.hue[2] * 0.035 + sheen]);
          space.move(item, at);
          world.setCover(item.instance, cover);
        }
        // Two tiny highlights cross the object's edges and linger after its full-size silhouette fades.
        const fade = Math.min(1, collection.age / 0.045)
          * Math.min(1, (PICKUP.seconds + PICKUP.linger - collection.age) / 0.15);
        const d = distance(p.position, eye), ray = Math.max(0.24, d * pixel * 1.8), thin = Math.max(0.025, d * pixel * 0.4);
        for (let j = 0; j < 2; j++) {
          const sweep = Math.min(1, Math.max(0, (collection.age - j * 0.035) / PICKUP.seconds));
          const edge = rotate(p.rotation, [(-0.65 + 1.3 * sweep) * at.scale, (j ? -0.3 : 0.3) * at.scale, 0.2 * at.scale]);
          const center = space.local(add(p.position, edge));
          const color: Sprite["color"] = [(0.7 + p.hue[0] * 0.5) * fade, (0.7 + p.hue[1] * 0.5) * fade, (0.7 + p.hue[2] * 0.5) * fade, 1];
          forward.add({ center, right: scale(right, ray), up: scale(up, thin), color, shape: "rect", blend: "add", softness: 1 });
          forward.add({ center, right: scale(right, thin), up: scale(up, ray), color, shape: "rect", blend: "add", softness: 1 });
        }
      }

      for (let i = flashes.length - 1; i >= 0; i--) {
        const f = flashes[i]!;
        f.age += seconds;
        if (f.age >= f.life) { flashes.splice(i, 1); continue; }
        if (f.follow) f.at = add(f.follow.pose.position, rotate(f.follow.pose.orientation, f.follow.offset));
        const k = 1 - f.age / f.life;
        const size = Math.max(f.size * (0.6 + 0.6 * (1 - k)), distance(f.at, eye) * pixel * 6);
        // Soft against what it touches: a gun's flash meets its own hull, a spark or a burst its rock, without a hard cut.
        forward.add(disc(f.at, size, [f.color[0]! * k, f.color[1]! * k, f.color[2]! * k, 1], right, up, 0.7, "add", false, size * FLASH_FADE));
      }
      for (let i = motes.length - 1; i >= 0; i--) {
        const m = motes[i]!;
        m.age += seconds;
        if (m.age >= m.life) { motes.splice(i, 1); continue; }
        m.at = add(m.at, scale(m.velocity, seconds));
        m.velocity = scale(m.velocity, Math.exp(-seconds * (m.lit && m.grow ? 0.6 : 0.4)));
        const k = 1 - m.age / m.life, size = m.size * (1 + m.grow * (1 - k));
        if (m.lit) forward.add(disc(m.at, size, [m.color[0]!, m.color[1]!, m.color[2]!, (m.color[3] ?? 1) * Math.min(1, k * 2)], right, up, m.grow ? 1 : 0.3, "alpha", true));
        else forward.add(disc(m.at, Math.max(size, distance(m.at, eye) * pixel * 1.5), [m.color[0]! * k, m.color[1]! * k, m.color[2]! * k, 1], right, up, 0.8));
      }
    },
    clear() {
      for (const p of pebbles.values()) drop(p);
      pebbles.clear();
      motes.length = 0;
      flashes.length = 0;
      for (const s of collections.values()) drop(s.pebble);
      collections.clear();
    },
  };
}
