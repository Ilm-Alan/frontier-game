// What each viewer holds of its frame: the entities in its interest, entered whole, then only the fields that changed
// and packed motion, and left when they go out of it. One shard has many frames (a zone, each ship's cabin, open
// space); a viewer sees only its own.
import type { Vec3 } from "../../shared/protocol/envelope";
import type { Entity, EntityLeaveReason, Motion, Scene, ServerEvents } from "../../shared/protocol/entities";
import type { EntityRef } from "../../shared/protocol/ids";
import { encodeMessage, } from "../../shared/protocol/envelope";
import { LOCAL_RANGE, packMotion, packSharedMotion, quantizeMotion } from "../../shared/protocol/entities";
import type { FrameCollision } from "./movement";

export const INTEREST = {
  /** Nothing farther than this is relevant, by default (a frame may set its own `range`: open space sees far). */
  range: 160,
  /**
   * Open ground's range (a zone with no rooms: the moon). Its herds walk rounds 135 to 190 m from the Landing, and at
   * 160 m they blinked out on a lit slope in plain view; past 300 m a figure is a few pixels tall.
   */
  openGround: 300,
  /** Within this everything is relevant, seen or not (someone about to come through a door, a fight next door): the ground's presence range. */
  near: LOCAL_RANGE.ground,
  /** An entity stays this long after it stops being relevant, so a doorway or the range's edge never flickers it. */
  lingerMs: 1000,
} as const;

/**
 * Density changes sample cadence, never which nearby bodies exist in a viewer's replica. In a crowd a captain or a ship
 * out of a fight is sampled less often, and drifting salvage whoever is fighting: it only coasts to rest.
 */
export const MOTION_CADENCE = {
  fullMs: 100, nearCrowdMs: 200, farMs: 500, crowdedViewers: 128, denseViewers: 512,
  nearZone: 30, nearSpace: 2000,
} as const;

/**
 * Every viewer looks over every entity about it each pass, to find what came into its interest, what left and what it
 * may no longer know. In a frame so crowded that those looks would take the tick (its viewers × its entities past
 * `pairs`), the viewers take turns at it, as many a pass as `pairs` covers, and between its turns a viewer is sent only
 * what moved: an entity counts as moving for `moverPasses` after its last move, long enough for the slowest cadence.
 * A spawn, a changed field and a removal reach every viewer at once all the same (`publish`, `remove`), and a viewer
 * new to its frame looks at once.
 */
export const SCAN = { pairs: 100_000, moverPasses: 6 } as const;

/**
 * Sight in a frame split into places (a zone's rooms and the links between them): each position's place is found
 * once a pass, so each viewer-entity pair costs a lookup.
 */
export interface Sight {
  /** The place holding a point. */
  place(at: Vec3): number;
  /** Whether an eye in place `from` sees a body in place `to`. */
  sees(from: number, to: number): boolean;
}
/** One coordinate space in a shard. */
export interface FrameSpec {
  id: string;
  /** How the client draws it. */
  scene: Scene;
  /** What client movement is validated against, and frees a body caught in it; null where players do not walk (open space: the shard moves them). */
  collision: FrameCollision | null;
  /** What an eye can see past `near` (a zone's room-to-room sight); absent: everything. */
  sight?: Sight;
  /** Metres beyond which nothing is relevant (default INTEREST.range). */
  range?: number;
}
export interface Frame extends Required<Omit<FrameSpec, "sight">> {
  sight: FrameSpec["sight"];
  /** Every entity in the frame, players included. */
  readonly entities: Map<string, Entity>;
}

/**
 * Whether a body at `to` belongs in the interest of an eye at `from`, both in `frame`; the sight's places of the two,
 * when the caller already has them.
 */
function relevant(frame: Frame, from: Vec3, to: Vec3, fromPlace?: number, toPlace?: number, squaredDistance?: number): boolean {
  let apart = squaredDistance;
  if (apart === undefined) {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
    apart = dx * dx + dy * dy + dz * dz;
  }
  if (apart <= INTEREST.near * INTEREST.near) return true;
  if (apart > frame.range * frame.range) return false;
  const sight = frame.sight;
  return !sight || sight.sees(fromPlace ?? sight.place(from), toPlace ?? sight.place(to));
}

/**
 * A frame's entities, with their sight places, bucketed by cubes a little wider than anything a viewer can find
 * relevant (`near` or `range`), built once a pass: every entity that could be relevant to a viewer is in the 27 cubes
 * around it.
 */
class Grid {
  readonly cells = new Map<number, { entities: Entity[]; places: number[] }>();
  readonly size: number;
  constructor(frame: Frame) {
    // The margin keeps rounding at exactly `range` from putting a relevant entity two cubes away.
    this.size = Math.max(frame.range, INTEREST.near) * 1.01;
    for (const entity of frame.entities.values()) {
      const at = entity.motion.position, place = frame.sight ? frame.sight.place(at) : -1;
      const key = this.key(Math.floor(at[0] / this.size), Math.floor(at[1] / this.size), Math.floor(at[2] / this.size));
      const cell = this.cells.get(key);
      if (!cell) this.cells.set(key, { entities: [entity], places: [place] });
      else {
        cell.entities.push(entity);
        cell.places.push(place);
      }
    }
  }
  /** Each axis wraps at 2^17 cubes: far cubes may share a key (more candidates, never fewer), neighbours never do. */
  private key(x: number, y: number, z: number): number {
    return ((x & 0x1ffff) * 0x20000 + (y & 0x1ffff)) * 0x20000 + (z & 0x1ffff);
  }
  /** Calls `visit` for every entity in the cubes around `position`, with its place. */
  around(position: Vec3, visit: (entity: Entity, place: number) => void) {
    const x = Math.floor(position[0] / this.size), y = Math.floor(position[1] / this.size), z = Math.floor(position[2] / this.size);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const cell = this.cells.get(this.key(x + dx, y + dy, z + dz));
          if (cell) for (let i = 0; i < cell.entities.length; i++) visit(cell.entities[i]!, cell.places[i]!);
        }
  }
}

/** Fields an update never carries: the key, and motion (packed, or a placement). */
const UNDIFFED: Record<string, true> = { id: true, motion: true, asOf: true };
type Fields = ReadonlyMap<string, string>;
function fieldsOf(entity: Entity): Fields {
  const fields = new Map<string, string>();
  for (const [key, value] of Object.entries(entity))
    if (!UNDIFFED[key] && value !== undefined) fields.set(key, encodeMessage(value));
  return fields;
}
interface Known {
  ref: EntityRef;
  /** Each public field as this viewer last received it, encoded. */
  fields: Fields;
  /** Immutable quantized baseline, shared with viewers holding the same sample (including unsent upright yaw). */
  motion: Int32Array | null;
  /** The entity's motion object `motion` was last brought up to: motions are replaced, never edited, so while the
   * entity still has this one there is nothing to pack. */
  source: Motion | null;
  /** Server time of the last motion actually sent, not the last candidate inspected. */
  motionAt: number;
  /** When it was last relevant. */
  seenAt: number;
  /** The last pass that found it in the viewer's frame. */
  pass: number;
}
/** One viewer's interest: what it holds of every entity it was sent, its own included. */
export class View {
  readonly known = new Map<string, Known>();
  /** Every ref this viewer was told the entity of since its last reset (`entity_enter`, `entity_ref`): a combat row may name these. */
  readonly named = new Set<EntityRef>();
  /** The pass it last looked over its frame (SCAN); 0: not yet, so it looks at the next. */
  looked = 0;
}
export interface Viewer { readonly entity: Entity; readonly view: View; readonly frame: Frame }
interface InterestIO {
  viewers(): Iterable<Viewer>;
  send<K extends keyof ServerEvents>(viewer: Viewer, op: K, d: ServerEvents[K]): void;
  /** The entity as this viewer is shown it (a viewer's own loot rights on a corpse). */
  seenBy(entity: Entity, viewerId: string): Entity;
  /** Whether this viewer may know of the entity at all (loot that is not theirs yet is never sent). */
  sees(entity: Entity, viewerId: string): boolean;
  /** The shard's ref for an entity (base.ts `ref`): one per entity, never repeated in the shard's life. */
  ref(id: string): EntityRef;
}

export class Interest {
  private passes = 0;
  private readonly snapshots = new WeakMap<Entity, Fields>();
  private readonly patches = new WeakMap<Fields, Map<string, Map<string | undefined, Fields>>>();
  private readonly motions = new WeakMap<Motion, { raw: Int32Array; yaw?: Map<number, Int32Array> }>();
  private readonly baseline = new Int32Array(12);
  /** Same-batch sources only; reused per viewer so sharing never crosses an interest boundary. */
  private readonly sharedMotions = new Map<Motion, Known>();
  /** In a crowded frame, which viewer's turn to look comes next (SCAN). */
  private readonly turns = new WeakMap<Frame, number>();
  /** Each entity's motion as the last pass over a crowded frame found it, and the pass it last changed. */
  private readonly moved = new WeakMap<Entity, { motion: Motion; pass: number }>();
  constructor(private readonly io: InterestIO) {}
  /** The viewer holds only itself, as it now stands (a snapshot, a new frame), and has been told no refs: its client forgets them too (packed.ts `Rows`). */
  reset(viewer: Viewer) {
    viewer.view.known.clear();
    viewer.view.named.clear();
    viewer.view.looked = 0;
    viewer.view.known.set(viewer.entity.id, { ref: this.io.ref(viewer.entity.id), fields: this.fields(viewer.entity, true), motion: null, source: null,
      motionAt: Infinity, seenAt: Infinity, pass: Infinity });
  }
  /** The viewer was sent this field of an entity it holds outside an update (a combat sync). */
  received(viewer: Viewer, id: string, field: string, encoded: string) {
    const known = viewer.view.known.get(id);
    if (known) known.fields = this.patch(known.fields, field, encoded);
  }
  /** Enters everything now relevant to the viewer that it does not hold. */
  admit(viewer: Viewer, now: number) {
    const frame = viewer.frame, from = viewer.entity.motion.position, place = frame.sight?.place(from);
    for (const entity of frame.entities.values())
      if (!viewer.view.known.has(entity.id) && relevant(frame, from, entity.motion.position, place) && this.io.sees(entity, viewer.entity.id))
        this.enter(viewer, entity, this.fields(entity), now);
  }
  /**
   * An entity in `frame` appeared or its public state changed: each viewer holding it gets the fields of what it is
   * shown (`seenBy`) that it has not seen, or lets it go if it may no longer see it; each in whose interest it now is,
   * who may see it and lacks it gets it whole. Motion travels in the pass; with `placed` (a spawn, a teleport) a
   * changed motion goes now, as a placement. The fields are encoded only once some viewer needs them.
   */
  publish(entity: Entity, frame: Frame, now: number, placed = false) {
    const base = this.fields(entity, true);
    let motion: Int32Array | null = null;
    const at = entity.motion.position, place = frame.sight?.place(at);
    for (const viewer of this.io.viewers()) {
      if (viewer.frame !== frame) continue;
      const known = viewer.view.known.get(entity.id), sees = this.io.sees(entity, viewer.entity.id);
      if (!known) {
        if (sees && relevant(frame, viewer.entity.motion.position, at, undefined, place)) this.enter(viewer, entity, base, now);
        continue;
      }
      if (!sees) {
        viewer.view.known.delete(entity.id);
        this.io.send(viewer, "entity_leave", { id: entity.id, reason: "OUT_OF_RANGE" });
        continue;
      }
      const shown = this.io.seenBy(entity, viewer.entity.id);
      const fields = shown === entity ? base : this.shown(entity, shown, base);
      let update: Record<string, unknown> | null = null;
      for (const [key, value] of fields)
        if (known.fields.get(key) !== value) (update ??= { id: entity.id })[key] = shown[key as keyof Entity];
      known.fields = fields;
      if (placed && known.motion) {
        motion ??= this.motion(entity.motion);
        if (!known.motion.every((value, i) => value === motion![i])) {
          update ??= { id: entity.id };
          update.motion = entity.motion;
          update.asOf = entity.asOf;
          known.motion = motion;
          known.motionAt = now;
        }
        known.source = entity.motion;
      }
      if (update) this.io.send(viewer, "entity_update", update as ServerEvents["entity_update"]);
    }
  }
  /** An entity went: every viewer holding it lets it go (never the entity's own viewer, whose view is reset). */
  remove(id: string, reason: EntityLeaveReason) {
    for (const viewer of this.io.viewers())
      if (viewer.entity.id !== id && viewer.view.known.delete(id)) this.io.send(viewer, "entity_leave", { id, reason });
  }
  /**
   * The publish tick: per viewer, enters for what came into interest, one packed batch of what moved, and leaves for
   * what has been out of interest past the linger. A viewer looks only at the entities in the grid cubes around it
   * and at what it already holds (anything else is out of its range); motion is quantised once per entity a pass,
   * and only for viewers whose copy predates the entity's current motion. In a crowded frame the viewers take turns
   * to look, and between turns are sent what moved (SCAN).
   */
  pass(now: number) {
    const pass = ++this.passes, at = Math.round(now);
    const densities = new Map<Frame, number>();
    for (const viewer of this.io.viewers()) densities.set(viewer.frame, (densities.get(viewer.frame) ?? 0) + 1);
    const grids = new Map<Frame, Grid>();
    // Per frame this pass: the first viewer whose turn it is and how many take one, how many viewers have come by, and its movers once asked.
    const looks = new Map<Frame, { first: number; many: number; came: number; movers: Entity[] | null }>();
    for (const viewer of this.io.viewers()) {
      const self = viewer.entity, known = viewer.view.known, frame = viewer.frame;
      const from = self.motion.position, place = frame.sight?.place(from);
      const density = densities.get(frame)!;
      let records: number[] | null = null;
      const shared = this.sharedMotions;
      shared.clear();
      /** Brings the viewer's copy of an entity whose motion changed up to it, when the pair's cadence is due. */
      const follow = (entity: Entity, held: Known, apart: number) => {
        let cadence: number = MOTION_CADENCE.fullMs;
        const combat = self.inCombat || self.cast || entity.inCombat || entity.cast;
        const defense = entity.defense, viewerDefense = self.defense;
        const damaged = entity.kind === "SHIP" && defense && defense.shields < 1 ||
          self.kind === "SHIP" && viewerDefense && viewerDefense.shields < 1;
        const sparse = entity.kind === "SALVAGE" || !combat && !damaged && (entity.kind === "PLAYER" || entity.kind === "SHIP");
        if (density >= MOTION_CADENCE.crowdedViewers && sparse) {
          const near = frame.scene === "HELM" ? MOTION_CADENCE.nearSpace : MOTION_CADENCE.nearZone;
          cadence = density >= MOTION_CADENCE.denseViewers || apart > near * near ? MOTION_CADENCE.farMs : MOTION_CADENCE.nearCrowdMs;
        }
        if (now - held.motionAt < cadence) return;
        const source = shared.get(entity.motion);
        if (source) {
          packSharedMotion(records ??= [], held.ref, source.ref, entity.asOf, at);
          held.motion = source.motion;
          held.source = entity.motion;
          held.motionAt = now;
          return;
        }
        const motion = this.motion(entity.motion), baseline = this.baseline;
        baseline.set(held.motion!);
        const sent = packMotion(records ??= [], held.ref, baseline, motion, entity.asOf, at);
        if (sent) held.motionAt = now;
        // Equal samples converge too, rather than retaining one identical array per admission time.
        held.motion = baseline[3] === motion[3] ? motion : this.motion(entity.motion, baseline[3]);
        held.source = entity.motion;
        if (sent) shared.set(entity.motion, held);
      };
      const visit = (entity: Entity, entityPlace?: number) => {
        if (entity.id === self.id) return;
        const to = entity.motion.position, dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
        const apart = dx * dx + dy * dy + dz * dz;
        const held = known.get(entity.id), inside = relevant(frame, from, to, place, entityPlace, apart);
        if (!held) {
          if (!inside || !this.io.sees(entity, self.id)) return;
          this.enter(viewer, entity, this.fields(entity), now);
          return;
        }
        // No longer the viewer's to know of (a pickup's party left): gone at once, never lingering.
        if (!this.io.sees(entity, self.id)) {
          known.delete(entity.id);
          this.io.send(viewer, "entity_leave", { id: entity.id, reason: "OUT_OF_RANGE" });
          return;
        }
        held.pass = pass;
        if (inside) held.seenAt = now;
        else if (now - held.seenAt > INTEREST.lingerMs) {
          known.delete(entity.id);
          this.io.send(viewer, "entity_leave", { id: entity.id, reason: "OUT_OF_RANGE" });
          return;
        }
        if (held.source !== entity.motion) follow(entity, held, apart);
      };
      let look = looks.get(frame);
      if (!look) {
        const crowded = density * frame.entities.size > SCAN.pairs, many = crowded ? Math.max(1, Math.floor(SCAN.pairs / frame.entities.size)) : density;
        const first = crowded ? (this.turns.get(frame) ?? 0) % density : 0;
        if (crowded) this.turns.set(frame, first + many);
        looks.set(frame, (look = { first, many, came: 0, movers: null }));
      }
      const turn = look.came++;
      if (viewer.view.looked === 0 || (turn - look.first + density) % density < look.many) {
        viewer.view.looked = pass;
        let grid = grids.get(frame);
        if (!grid) grids.set(frame, (grid = new Grid(frame)));
        grid.around(from, visit);
        // What it holds beyond those cubes lingers or leaves; anything no longer in its frame is out of its interest.
        for (const [id, held] of known) {
          if (held.pass === Infinity || held.pass === pass) continue;
          const entity = frame.entities.get(id);
          if (entity) visit(entity);
          else {
            known.delete(id);
            this.io.send(viewer, "entity_leave", { id, reason: "OUT_OF_RANGE" });
          }
        }
      } else {
        for (const entity of (look.movers ??= this.movers(frame, pass))) {
          const held = entity.id === self.id ? undefined : known.get(entity.id);
          if (!held || held.source === entity.motion) continue;
          const to = entity.motion.position, dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
          follow(entity, held, dx * dx + dy * dy + dz * dz);
        }
      }
      // TypeScript does not track the visit callback's lazy allocation through the grid traversal.
      const packed = records as number[] | null;
      if (packed?.length) this.io.send(viewer, "entity_motion", { at, m: packed });
      shared.clear();
    }
  }
  /** The entities of a crowded frame whose motion changed within SCAN.moverPasses of this pass. */
  private movers(frame: Frame, pass: number): Entity[] {
    const movers: Entity[] = [];
    for (const entity of frame.entities.values()) {
      let last = this.moved.get(entity);
      if (!last) this.moved.set(entity, (last = { motion: entity.motion, pass }));
      else if (last.motion !== entity.motion) {
        last.motion = entity.motion;
        last.pass = pass;
      }
      if (pass - last.pass < SCAN.moverPasses) movers.push(entity);
    }
    return movers;
  }
  /** Yaw is not transmitted while tilted; viewers may retain different upright yaw baselines for one sample. */
  private motion(source: Motion, yaw?: number): Int32Array {
    let snapshot = this.motions.get(source);
    if (!snapshot) {
      snapshot = { raw: quantizeMotion(source) };
      this.motions.set(source, snapshot);
    }
    if (yaw === undefined || yaw === snapshot.raw[3]) return snapshot.raw;
    const variants = snapshot.yaw ??= new Map();
    let baseline = variants.get(yaw);
    if (!baseline) {
      baseline = snapshot.raw.slice();
      baseline[3] = yaw;
      variants.set(yaw, baseline);
    }
    return baseline;
  }
  private fields(entity: Entity, refresh = false): Fields {
    let fields = this.snapshots.get(entity);
    if (refresh || !fields) {
      fields = fieldsOf(entity);
      this.snapshots.set(entity, fields);
    }
    return fields;
  }
  private patch(base: Fields, field: string, value: string | undefined): Fields {
    if (base.get(field) === value && (value !== undefined || !base.has(field))) return base;
    let fields = this.patches.get(base);
    if (!fields) this.patches.set(base, fields = new Map());
    let values = fields.get(field);
    if (!values) fields.set(field, values = new Map());
    let result = values.get(value);
    if (!result) {
      const copy = new Map(base);
      if (value === undefined) copy.delete(field); else copy.set(field, value);
      values.set(value, result = copy);
    }
    return result;
  }
  /** Private overrides reuse shared immutable patches; the common public path allocates no viewer snapshot. */
  private shown(entity: Entity, shown: Entity, base: Fields): Fields {
    let fields = base;
    for (const key of new Set([...Object.keys(entity), ...Object.keys(shown)])) {
      if (UNDIFFED[key]) continue;
      const value = shown[key as keyof Entity];
      if (value === entity[key as keyof Entity]) continue;
      fields = this.patch(fields, key, value === undefined ? undefined : encodeMessage(value));
    }
    return fields;
  }
  private enter(viewer: Viewer, entity: Entity, base: Fields, now: number) {
    const ref = this.io.ref(entity.id);
    viewer.view.named.add(ref);
    const shown = this.io.seenBy(entity, viewer.entity.id);
    const fields = shown === entity ? base : this.shown(entity, shown, base);
    // Public and equal private snapshots are immutable and shared; motion deltas remain viewer-local.
    viewer.view.known.set(entity.id, {
      ref, fields, motion: this.motion(entity.motion), source: entity.motion, motionAt: now, seenAt: now, pass: this.passes,
    });
    this.io.send(viewer, "entity_enter", { ref, entity: shown });
  }
}
