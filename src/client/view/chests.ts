// The zone's chests, drawn from its CHEST entities: a treasure chest where its shared spawn stands
// and a quest container in its place, each its model's root in the `chest` pack (build/station/chest.ts) at the entity's
// spot and turn (on open ground, seated on its slope), shut until this player has opened it (`opened`, per viewer) and open after. One that opens before the
// player's eyes pops its latch and swings its lid back (OPENING), each through its model's own `swing` about its own
// axis (a lid's x, a door's y; a pair of doors are two lid leaves that open together); any other shows
// as it stands at once: open as the zone comes in or on login. Its lid and latch are static casters at rest, placed
// afresh when their rest changes (the shadow maps are drawn again round them), and dynamic only while they swing, so a
// chest standing still asks the lamps for no live shadow. A plain find (a stashed sack) lies as it is.
import { mat4, quat, type Mat4, type Quat, type Vec3 } from "../../engine/math";
import type { Instance, MeshHandle } from "../../engine/world";
import { CONTENT, isPlainFind, PLAIN_FINDS, type ChestModel, type PlainFind } from "../../shared/content";
import { quatYaw, type Entity } from "../../shared/protocol/entities";
import { terrainOf } from "../../shared/terrain";
import { zoneGeometry } from "../../shared/world";
import type { ViewContext } from "./context";
import { groundLean, leanTurn } from "./ground-lean";
import { drawnBoxHit } from "./picking";

/**
 * A chest opening before the player's eyes: its latch tips out over `pop` seconds, overshooting and snapping back; from
 * `lift` seconds the lid swings back over `swing`, overshooting a little and settling.
 */
const OPENING = { pop: 0.2, lift: 0.12, swing: 0.62 } as const;
/** A tall find's stardust (`gather`): its born box spans these shares of its doors' width and height, `depth` m deep (half), `before` m in front of them. */
const GATHER = { across: 0.8, tall: 0.7, depth: 0.1, before: 0.3 } as const;
/** Ease-out-back: `u` (0–1) eased out past 1 and back, `over` setting how far past (1: 4 %, 2.5: 19 %). */
const overshoot = (u: number, over: number) => 1 + (over + 1) * (u - 1) ** 3 + over * (u - 1) ** 2;
/** A turn (radians, 0–2π) of its own for an entity id: FNV-1a over its characters. */
function idYaw(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
  return ((hash >>> 0) / 0x100000000) * 2 * Math.PI;
}

interface ZoneChests {
  /** Ray entry into the currently drawn chest or plain find's mesh boxes. */
  hit(id: string, eye: Readonly<Vec3>, ray: Readonly<Vec3>): number | null;
  /** Draws zone `zoneId`'s chests (none: null), as its entities come. */
  setZone(zoneId: string | null): void;
  /**
 * The zone's CHEST entities as they stand now: each treasure chest and quest container drawn where its entity is,
 * opening when this player has just opened it; each static plain find keeps its shape; any gone, gone: at once, or
 * (`fade` seconds) dithering out where it stood.
 */
  sync(entities: Iterable<Entity>, fade?: number): void;
  /** An opening before the player's eyes plays `dt` seconds more of it, and a chest going fades on. */
  update(dt: number): void;
  /**
 * Where someone standing at `from` works a CHEST channel's `objectId` (the chest's content id),
 * into `out`: a chest's latch face (or, without one, the middle of its upright doors' front, or of its lid), or from
 * behind its front, the middle of its lid; a plain find's top over its body's middle. False when no such chest stands.
 */
  lock(objectId: string, from: Readonly<Vec3>, out: Vec3): boolean;
  /**
 * Where the stardust of CHEST entity `entityId` is born when its find stands tall (a locker's doors): the centre into
 * `at` and the half extents into `box`, in world axes, before its front rather than at its foot inside it. False for
 * a find low on its spot, whose stardust is born there (view/stardust.ts).
 */
  gather(entityId: string, at: Vec3, box: Vec3): boolean;
}

/** A moving part of a model: its anchor's rest matrix, its opening turn about its anchor's x (0) or y (1) axis and its meshes. */
interface Hinge { rest: Mat4; swing: number; axis: 0 | 1; meshes: MeshHandle[] }
/** A box in a model's own space. */
interface Bounds { min: Vec3; max: Vec3 }
/** The box round meshes as they lie in their model's own space. */
function boundsOf(meshes: readonly MeshHandle[]): Bounds {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, mesh.boundsMin[k]!); max[k] = Math.max(max[k]!, mesh.boundsMax[k]!); }
  return { min, max };
}
/**
 * A model as the pack holds it: its fixed meshes and the box round them (its footprint on the ground), its lid leaves
 * (one lid, or a pair of doors) and latch, and its beam ends in its own space.
 */
interface Model { fixed: MeshHandle[]; box: Bounds; lids: Hinge[]; latch: Hinge | null; lock: Vec3; top: Vec3; gather: { at: Vec3; half: Vec3 } | null }

/** A chest drawn. */
interface Placed {
  /** Its treasure chest's or quest container's content id. */
  chestId: string;
  model: Model;
  /** Its spot and turn, and its lid leaves' and latch's anchors there. */
  at: Mat4;
  lids: Mat4[];
  latch: Mat4 | null;
  fixed: Instance[];
  /** The moving parts (each lid leaf's meshes, then the latch's) as last placed, in `pose`: their opening, and whether they move. */
  parts: Instance[];
  pose: { lid: number; latch: number; moving: boolean } | null;
  open: boolean;
  /** Seconds into the opening it plays; null when none plays. */
  opening: number | null;
}

export async function createChests(ctx: ViewContext): Promise<ZoneChests> {
  const { pack, handle } = await ctx.pack("chest");
  const world = ctx.renderer.world;
  const root = (name: string) => ({ meshes: handle.roots.get(name)!, anchors: pack.json.roots.find(candidate => candidate.name === name)!.anchors });
  const models = new Map<ChestModel, Model>();
  function model(name: ChestModel): Model {
    const known = models.get(name);
    if (known) return known;
    const { meshes, anchors } = root(name);
    const hinge = (row: (typeof anchors)[number]): Hinge =>
      ({ rest: new Float32Array(row.matrix), swing: Number(row.extras.swing), axis: row.extras.axis === "y" ? 1 : 0, meshes: meshes.filter(mesh => mesh.source.anchor === row.name) });
    const lids = anchors.filter(row => row.extras.anchor === "lid").map(hinge), latchRow = anchors.find(row => row.extras.anchor === "latch");
    const latch = latchRow ? hinge(latchRow) : null;
    // A worker's beam ends, in the chest's own space: the latch's front face (an upright door's, without one), and the
    // middle of the shut lid's top. Each is the middle of a face of the box round the hinges' meshes at rest.
    const bounds = (hinges: readonly Hinge[]): Bounds => {
      const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (const { rest, meshes: parts } of hinges) for (const mesh of parts) for (let corner = 0; corner < 8; corner++) {
        const at = mat4.transformPoint(rest, [corner & 1 ? mesh.boundsMax[0] : mesh.boundsMin[0], corner & 2 ? mesh.boundsMax[1] : mesh.boundsMin[1], corner & 4 ? mesh.boundsMax[2] : mesh.boundsMin[2]]);
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, at[k]!); max[k] = Math.max(max[k]!, at[k]!); }
      }
      return { min, max };
    };
    const front = (box: Bounds): Vec3 => [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, box.max[2]];
    const lidBox = bounds(lids), top: Vec3 = [(lidBox.min[0] + lidBox.max[0]) / 2, lidBox.max[1], (lidBox.min[2] + lidBox.max[2]) / 2];
    const lock = latch ? front(bounds([latch])) : lids[0]!.axis === 1 ? front(lidBox) : top;
    // A tall find (upright doors) has its stardust gather before its front, over its doors' middle, rather than at its foot inside it.
    const gather = lids[0]!.axis === 1
      ? { at: [(lidBox.min[0] + lidBox.max[0]) / 2, (lidBox.min[1] + lidBox.max[1]) / 2, lidBox.max[2] + GATHER.before] as Vec3,
        half: [(lidBox.max[0] - lidBox.min[0]) / 2 * GATHER.across, (lidBox.max[1] - lidBox.min[1]) / 2 * GATHER.tall, GATHER.depth] as Vec3 }
      : null;
    const fixed = meshes.filter(mesh => !mesh.source.anchor);
    // A find that is doors alone (its carcass a prop of the room it stands in) has its leaves' box for a footprint:
    // the box round no meshes is infinite, and stood on open ground it leant a chest's placement into a singular one.
    const made: Model = { fixed, box: fixed.length ? boundsOf(fixed) : lidBox, lids, latch, lock, top, gather };
    models.set(name, made);
    return made;
  }
  // Each plain find, its box, and its beam's end in its own space: the top of its body over the body's middle.
  const PLAIN = new Map((Object.keys(PLAIN_FINDS) as PlainFind[]).map(name => {
    const meshes = root(name).meshes, body = meshes.find(mesh => mesh.name === PLAIN_FINDS[name])!;
    const top: Vec3 = [(body.boundsMin[0] + body.boundsMax[0]) / 2, body.boundsMax[1], (body.boundsMin[2] + body.boundsMax[2]) / 2];
    return [name, { meshes, top, box: boundsOf(meshes) }] as const;
  }));
  const turn = mat4.create(), part = mat4.create();
  let zone: string | null = null;
  const up: Vec3 = [0, 1, 0];
  /**
   * A model's matrix at an entity's spot, turned `yaw` about y and on open ground seated square on the slope under
   * its footprint `box` (ground-lean.ts); level on a deck or a stone's top.
   */
  function placement(entity: Entity, yaw: number, box: Bounds): Mat4 {
    const ground = zone && terrainOf(zone) ? zoneGeometry(zone).world : null, [x, y, z] = entity.motion.position;
    const lift = groundLean(ground, entity.motion.position, yaw, box.min, box.max, up) ?? 0;
    const turned = quat.multiply(leanTurn(up, 1, [0, 0, 0, 1] as Quat), [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
    return mat4.compose(mat4.create(), [x, y + lift, z], turned, [1, 1, 1]);
  }
  /** Chests drawn by entity id. */
  const placed = new Map<string, Placed>();
  /** Static plain finds, keyed by their content id for the worker's beam. */
  const plains = new Map<string, { id: string; at: Mat4; top: Vec3; instances: Instance[] }>();
  /** Chests gone that still fade out where they stood: their instances, moved to the live shadows, and seconds left of `seconds`. */
  const leaving: { instances: Instance[]; left: number; seconds: number }[] = [];
  /** Takes a chest's instances away: at once, or fading over `fade` seconds as dynamic ones (a static caster's shadow would hold whole). */
  function letGo(instances: Instance[], fade: number) {
    if (fade > 0) leaving.push({ seconds: fade, left: fade,
      instances: instances.map(instance => world.addInstance(instance.mesh, instance.world, { castsShadow: instance.castsShadow, dynamic: true, cameraCollision: true })) });
    for (const instance of instances) world.removeInstance(instance);
  }
  function dropLeaving() {
    for (const { instances } of leaving) for (const instance of instances) world.removeInstance(instance);
    leaving.length = 0;
  }

  /**
 * Poses a chest's lid leaves (`lid` of their swing) and latch (`latch` of its swing). At rest the parts are static
 * casters, placed afresh when their rest changes; `moving`, dynamic ones.
 */
  function pose(chest: Placed, lid: number, latch: number, moving: boolean) {
    const was = chest.pose;
    if (was && was.lid === lid && was.latch === latch && was.moving === moving) return;
    const afresh = !was || !was.moving || !moving;
    if (afresh) for (const instance of chest.parts) world.removeInstance(instance);
    let k = 0;
    for (const [hinge, at, amount] of [...chest.model.lids.map((hinge, h) => [hinge, chest.lids[h]!, lid] as const),
      ...(chest.model.latch && chest.latch ? [[chest.model.latch, chest.latch, latch] as const] : [])]) {
      const angle = hinge.swing * amount, half = Math.sin(angle / 2);
      mat4.compose(turn, [0, 0, 0], [hinge.axis === 0 ? half : 0, hinge.axis === 1 ? half : 0, 0, Math.cos(angle / 2)], [1, 1, 1]);
      mat4.multiply(part, at, turn);
      for (const mesh of hinge.meshes) {
        if (afresh) chest.parts[k] = world.addInstance(mesh, part, { castsShadow: true, dynamic: moving, cameraCollision: true });
        else {
          chest.parts[k]!.world.set(part);
          world.touch(chest.parts[k]!);
        }
        k++;
      }
    }
    chest.pose = { lid, latch, moving };
  }

  function remove(chest: Placed, fade = 0) {
    letGo([...chest.fixed, ...chest.parts], fade);
  }
  /** A treasure chest or quest container at its entity's spot, shut or open as it stands. */
  function place(entity: Entity): Placed | null {
    const content = CONTENT.zones[zone ?? ""], chestId = entity.chestId!;
    const name = (content?.chests.find(({ id }) => id === chestId) ?? content?.containers.find(({ id }) => id === chestId))?.model;
    if (!name) return null;
    const built = model(name), at = placement(entity, quatYaw(entity.motion.orientation), built.box);
    return {
      chestId, model: built, at, lids: built.lids.map(hinge => mat4.multiply(mat4.create(), at, hinge.rest)), latch: built.latch && mat4.multiply(mat4.create(), at, built.latch.rest),
      fixed: built.fixed.map(mesh => world.addInstance(mesh, at, { castsShadow: true, cameraCollision: true })), parts: [], pose: null, open: !!entity.opened, opening: null,
    };
  }

  return {
    hit(id, eye, ray) {
      const chest = placed.get(id);
      let instances: readonly Instance[] = [];
      if (chest) instances = chest.fixed;
      else for (const plain of plains.values()) if (plain.id === id) { instances = plain.instances; break; }
      let nearest: number | null = null;
      for (const group of [instances, chest?.parts ?? []]) for (const instance of group) {
        const distance = drawnBoxHit(eye, ray, instance.mesh.boundsMin, instance.mesh.boundsMax, instance.world);
        if (distance !== null && (nearest === null || distance < nearest)) nearest = distance;
      }
      return nearest;
    },
    sync(entities, fade = 0) {
      const present = new Set<string>();
      for (const entity of entities) {
        if (entity.kind !== "CHEST" || !zone) continue;
        present.add(entity.id);
        const content = CONTENT.zones[zone];
        const find = content?.chests.find(({ id }) => id === entity.chestId) ?? content?.containers.find(({ id }) => id === entity.chestId);
        if (find && isPlainFind(find.model)) {
          if (!plains.has(find.id)) {
            const { meshes, top, box } = PLAIN.get(find.model)!;
            const at = placement(entity, quatYaw(entity.motion.orientation) || idYaw(entity.id), box);
            plains.set(find.id, { id: entity.id, at, top, instances: meshes.map(mesh => world.addInstance(mesh, at, { castsShadow: true, cameraCollision: true })) });
          }
          continue;
        }
        const chest = placed.get(entity.id);
        if (!chest) {
          const made = place(entity);
          if (made) placed.set(entity.id, made);
        } else if (!!entity.opened !== chest.open) {
          // Opened before the player's eyes: it plays. Shut again: as it stands.
          chest.open = !!entity.opened;
          chest.opening = chest.open ? 0 : null;
        }
      }
      for (const [id, { id: entityId, instances }] of plains) if (!present.has(entityId)) {
        letGo(instances, fade);
        plains.delete(id);
      }
      for (const [id, chest] of placed) if (!present.has(id)) {
        remove(chest, fade);
        placed.delete(id);
      }
    },
    setZone(zoneId) {
      dropLeaving();
      for (const { instances } of plains.values()) for (const instance of instances) world.removeInstance(instance);
      plains.clear();
      for (const chest of placed.values()) remove(chest);
      placed.clear();
      zone = zoneId;
    },
    update(dt) {
      for (let i = leaving.length - 1; i >= 0; i--) {
        const going = leaving[i]!;
        going.left -= dt;
        if (going.left > 0) {
          for (const instance of going.instances) world.setCover(instance, going.left / going.seconds);
          continue;
        }
        for (const instance of going.instances) world.removeInstance(instance);
        leaving.splice(i, 1);
      }
      for (const chest of placed.values()) {
        if (chest.opening !== null) chest.opening += dt;
        let lid = chest.open ? 1 : 0, latch = lid;
        const t = chest.opening;
        if (t !== null && t >= OPENING.lift + OPENING.swing) chest.opening = null;
        else if (t !== null) {
          latch = overshoot(Math.min(1, t / OPENING.pop), 2.5);
          lid = overshoot(Math.min(1, Math.max(0, (t - OPENING.lift) / OPENING.swing)), 1.4);
        }
        pose(chest, lid, latch, chest.opening !== null);
      }
    },
    gather(entityId, at, box) {
      const chest = placed.get(entityId), gather = chest?.model.gather;
      if (!chest || !gather) return false;
      const m = chest.at, hx = Math.abs(m[0]!) * gather.half[0] + Math.abs(m[8]!) * gather.half[2], hz = Math.abs(m[2]!) * gather.half[0] + Math.abs(m[10]!) * gather.half[2];
      at.splice(0, 3, ...mat4.transformPoint(m, gather.at));
      box.splice(0, 3, hx, gather.half[1], hz);
      return true;
    },
    lock(objectId, from, out) {
      const plain = plains.get(objectId);
      if (plain) {
        out.splice(0, 3, ...mat4.transformPoint(plain.at, plain.top));
        return true;
      }
      // A scattered find stands in several places: the one being worked is the one its worker stands at.
      let chest: Placed | undefined, least = Infinity;
      for (const candidate of placed.values()) {
        if (candidate.chestId !== objectId) continue;
        const metres = Math.hypot(from[0] - candidate.at[12]!, from[2] - candidate.at[14]!);
        if (metres < least) [chest, least] = [candidate, metres];
      }
      if (!chest) return false;
      // Before its front (its +z, the matrix's third column), the lock; behind it, the lid, over the case between.
      const { at } = chest, before = (from[0] - at[12]!) * at[8]! + (from[2] - at[14]!) * at[10]! > 0;
      out.splice(0, 3, ...mat4.transformPoint(at, before ? chest.model.lock : chest.model.top));
      return true;
    },
  };
}
