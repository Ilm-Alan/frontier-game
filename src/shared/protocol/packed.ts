// The hot combat events travel as rows, their fields in a fixed order, where every other event is a keyed object. In
// a fight they are most of what a client is sent besides motion, once for each viewer near. A row names its entities
// by the shard's refs (ids.ts), never their ids: a captain's id is a 36-character UUID. The shard packs a row once for
// every viewer, first telling each viewer any ref it has not been told (`entity_ref`; shard/base.ts `send`), and a
// client's `Rows` unpacks it in arrival order, so nothing else ever sees a row or a ref. Fields that may be absent
// come last: a row ends at its last present one, and null stands for an absent field before it.
import type { ServerEvents } from "./entities";
import type { EntityRef } from "./ids";
import type { CombatHeal, CombatHit, CombatLaunch, Meter } from "./zone";

type Cell = string | number | null;
/** One event kind's row: `pack` for the wire with each entity id as its `ref`, `unpack` back to the event its readers know. */
interface Packer<T> {
  pack(event: T, ref: (id: string) => EntityRef): Cell[];
  unpack(row: readonly Cell[], name: (ref: Cell) => string): T;
}

/** A hit's four flags as bits of one number, in this order. */
const CRIT = 1, DEFEATED = 2, INTERRUPTED = 4, PERIODIC = 8;

const trimmed = (row: Cell[]) => {
  while (row.length && row[row.length - 1] === null) row.pop();
  return row;
};
const meter = (value: Cell, max: Cell, regenPerSecond: Cell, asOf: Cell) => ({ value, max, regenPerSecond, asOf }) as Meter;

/**
 * Every field of a packed event is named where it is packed, and `rest` must come out empty: a field added to the
 * event and not to its row fails to compile here, where it would otherwise be lost on the wire without a sound.
 */
type Packed = Record<string, never>;

const hit: Packer<CombatHit> = {
  pack({ eventId, actionId, sourceId, targetId, abilityId, amount, absorbed, crit, shields, defeated, interrupted, periodic, chain, ...rest }, ref) {
    rest satisfies Packed;
    return trimmed([
      eventId, actionId ?? null, ref(sourceId), ref(targetId), abilityId, amount,
      (crit ? CRIT : 0) | (defeated ? DEFEATED : 0) | (interrupted ? INTERRUPTED : 0) | (periodic ? PERIODIC : 0),
      shields.value, shields.max, shields.regenPerSecond, shields.asOf,
      absorbed ?? null, chain ? ref(chain.from) : null, chain?.link ?? null,
    ]);
  },
  unpack([eventId, actionId, source, target, abilityId, amount, flags, value, max, regenPerSecond, asOf, absorbed, from, link], name) {
    const bits = flags as number;
    return {
      eventId, ...(actionId != null ? { actionId } : {}), sourceId: name(source!), targetId: name(target!), abilityId, amount,
      ...(absorbed != null ? { absorbed } : {}), crit: !!(bits & CRIT), shields: meter(value!, max!, regenPerSecond!, asOf!),
      defeated: !!(bits & DEFEATED), interrupted: !!(bits & INTERRUPTED), ...(bits & PERIODIC ? { periodic: true } : {}),
      ...(from != null ? { chain: { from: name(from), link } } : {}),
    } as CombatHit;
  },
};
const launch: Packer<CombatLaunch> = {
  pack({ actionId, sourceId, targetId, abilityId, flightMs, ...rest }, ref) {
    rest satisfies Packed;
    return [actionId, ref(sourceId), ref(targetId), abilityId, flightMs];
  },
  unpack: ([actionId, source, target, abilityId, flightMs], name) =>
    ({ actionId, sourceId: name(source!), targetId: name(target!), abilityId, flightMs }) as CombatLaunch,
};
const heal: Packer<CombatHeal> = {
  pack({ eventId, sourceId, targetId, abilityId, amount, shields, ...rest }, ref) {
    rest satisfies Packed;
    return [eventId, ref(sourceId), ref(targetId), abilityId, amount, shields.value, shields.max, shields.regenPerSecond, shields.asOf];
  },
  unpack: ([eventId, source, target, abilityId, amount, value, max, regenPerSecond, asOf], name) =>
    ({ eventId, sourceId: name(source!), targetId: name(target!), abilityId, amount, shields: meter(value!, max!, regenPerSecond!, asOf!) }) as CombatHeal,
};

/** The events that travel as rows, by op. */
const PACKED: Readonly<Record<string, Packer<unknown>>> = { combat_hit: hit, combat_launch: launch, combat_heal: heal };

/** Whether `op` travels as a row. */
export const isPacked = (op: string): boolean => Object.hasOwn(PACKED, op);
/** `op`'s event as its row, each entity named by `ref`. */
export const packRow = (op: string, d: unknown, ref: (id: string) => EntityRef): Cell[] => PACKED[op]!.pack(d, ref);

/**
 * One connection's reading of a shard's ops, in arrival order: the entity each ref names, learned from `entity_enter`
 * and `entity_ref`, and each row unpacked with those names. A snapshot or a placement forgets them, as the shard
 * forgets what it told that viewer (interest.ts `reset`). A row naming a ref it was never told is a broken stream.
 */
export class Rows {
  private readonly names = new Map<number, string>();
  /** `op`'s payload as its readers know it. */
  read(op: string, d: unknown): unknown {
    switch (op) {
      case "session_ready":
      case "player_placed":
        this.names.clear();
        return d;
      case "entity_enter": {
        const { ref, entity } = d as ServerEvents["entity_enter"];
        this.names.set(ref, entity.id);
        return d;
      }
      case "entity_ref": {
        const { ref, id } = d as ServerEvents["entity_ref"];
        this.names.set(ref, id);
        return d;
      }
    }
    if (!isPacked(op)) return d;
    if (!Array.isArray(d)) throw new TypeError(`Invalid packed ${op}`);
    return PACKED[op]!.unpack(d as Cell[], ref => this.names.get(ref as number) ?? fail(`${op} names unknown ref ${ref}`));
  }
}
function fail(message: string): never {
  throw new TypeError(message);
}
