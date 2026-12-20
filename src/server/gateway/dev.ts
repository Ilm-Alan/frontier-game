// Dev and sandbox ops answered by the gateway (`dev.<name>`), `--dev` only. Shards answer `zone.<name>` and
// `system.<name>` (ShardBase `devTable`); `dev.ops` lists them all so the sandbox panels describe themselves.
import { validArrival, validShardAddress } from "../../shared/protocol/entities";
import type { Gateway } from "./gateway";

export interface GatewayDevOp {
  /** One line: the args and what it does. */
  args: string;
  /** It only moves the captain or reads state (shard/base.ts `DevOp`). */
  inert?: boolean;
  run(gateway: Gateway, characterId: string, args: Record<string, unknown>): unknown;
}
export function devOps(): Readonly<Record<string, GatewayDevOp>> {
  return {
    ops: {
      args: "{} — every dev op (gateway and shards) with its args",
      inert: true,
      run: (gateway) => ({ ops: gateway.devOps() }),
    },
    goto: {
      args: "{ address: { kind: \"ZONE\", id } | { kind: \"SYSTEM\", id, region }, arrival?: Arrival } — transfer yourself (default LOGIN)",
      inert: true,
      run: (gateway, characterId, args) => {
        if (!validShardAddress(args.address)) throw new Error("address: { kind: \"ZONE\", id } | { kind: \"SYSTEM\", id, region }");
        if (args.arrival !== undefined && !validArrival(args.arrival)) throw new Error("arrival: an Arrival");
        gateway.transfer(characterId, args.address, args.arrival ?? { kind: "LOGIN" });
        return { to: args.address };
      },
    },
    who: {
      args: "{} — every character in the world: shard, state, online",
      inert: true,
      run: (gateway) => ({ characters: gateway.who() }),
    },
  };
}
