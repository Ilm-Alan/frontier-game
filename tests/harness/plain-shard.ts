// A minimal shard on ShardBase for the server infrastructure's own tests: one walkable frame on a flat floor (a
// 40 m square room with a wall at x = 10 from z = -5 to 5), and a `travel` op that transfers the player. It runs in
// process and, as `shard`, in a child process.
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { shape } from "../../src/shared/protocol/envelope";
import type { Arrival, Entity, ShardAddress } from "../../src/shared/protocol/entities";
import { motionAt, validShardAddress } from "../../src/shared/protocol/entities";
import { createWorld, GRAVITY } from "../../src/shared/ground";
import type { ShardEnv, ShardModule } from "../../src/server/shard/api";
import { ShardBase, type Placement } from "../../src/server/shard/base";
import type { CharacterRecord } from "../../src/server/shard/store";

/** Where each arrival lands. */
export const PLAIN_SPAWNS: Record<Arrival["kind"], Vec3> = {
  NEW: [0, 0, 0], LOGIN: [1, 0, 1], BEAM: [5, 0, 5], RECALL: [-5, 0, -5], REGION: [-5, 0, -5], RESPAWN: [0, 0, 2],
};
const WALL = { x: 10, minZ: -5, maxZ: 5 };
/** The floor at height 0 everywhere a test walks, for the shard's own step of a silent body (the wall is the sweep's alone). */
const PLAIN_FLOOR = createWorld([{ id: "floor", kind: "FLOOR", center: [0, -0.1, 0], size: [2000, 0.2, 2000] }]);

export class PlainShard extends ShardBase {
  readonly frame = "MAIN";
  readonly arrivals: Arrival[] = [];
  /** Arrivals of this kind are refused (a recall with no ship). */
  refuse: Arrival["kind"] | null = null;
  constructor(env: ShardEnv) {
    super(env, {
      travel: (d) => shape(d, ["to"]) && validShardAddress(d.to),
    });
    this.addFrame({
      id: this.frame, scene: env.address.kind === "ZONE" ? "ZONE" : "INTERIOR", range: 100,
      collision: {
        // The wall stops any sweep crossing x = 10 between its ends.
        clearSweep: (from, to) => {
          if ((from[0] - WALL.x) * (to[0] - WALL.x) > 0 || from[0] === to[0]) return true;
          const z = from[2] + (to[2] - from[2]) * (WALL.x - from[0]) / (to[0] - from[0]);
          return z < WALL.minZ || z > WALL.maxZ;
        },
        groundHeight: () => 0,
        ceilingHeight: () => Infinity,
        gravity: GRAVITY,
        steep: () => false,
        follows: () => false,
        open: () => false,
        // A floor everywhere and a wall of no thickness: nothing to be caught in.
        stuck: () => false,
        freeSpot: () => null,
        stepMovement: (state, input, dt) => PLAIN_FLOOR.stepMovement(state, input, dt),
      },
    });
  }
  protected arrive(record: CharacterRecord, arrival: Arrival): Placement {
    this.arrivals.push(arrival);
    if (arrival.kind === this.refuse) throw new Error("NO_SHIP");
    const { frameId, position, yaw } = record.location;
    if (arrival.kind === "LOGIN" && frameId === this.frame && position) return { frameId, position, yaw };
    return { frameId: this.frame, position: PLAIN_SPAWNS[arrival.kind], yaw: 0 };
  }
  protected override onCommand(player: { id: string }, op: string, d: Record<string, unknown>) {
    if (op !== "travel") throw new Error("INVALID_INPUT");
    const to = d.to as ShardAddress;
    this.env.transfer(player.id, to, to.kind === "ZONE" ? { kind: "BEAM", padId: "PAD" } : { kind: "RECALL", shipId: "SHIP", zoneId: null });
  }
  /** A test NPC whose `mine` field is per viewer: true only for its `owner`. */
  npc(id: string, position: Vec3, owner: string): Entity & { owner: string } {
    const entity = { id, kind: "NPC", name: id, motion: motionAt(position), asOf: this.env.now(), owner };
    this.spawn(entity, this.frame);
    return entity;
  }
  /** Republishes an entity after a change (`placed`: it was put somewhere). */
  changed(entity: Entity, placed = false) {
    this.publish(entity, placed);
  }
  protected override seenBy(entity: Entity, viewerId: string): Entity {
    return "owner" in entity ? { ...entity, mine: entity.owner === viewerId } as Entity : entity;
  }
}
export const shard: ShardModule = { schema: [], create: (env) => new PlainShard(env) };
