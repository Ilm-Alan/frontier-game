import { Replica } from "../net/replica";
import type { ServerEvents } from "../../shared/protocol";

/** Cabin exterior interest has its own admissions and motion-reference namespace, separate from occupants. */
export class ExteriorReplica extends Replica {
  /** Consume in transport order, including placements which do not remount the cabin. */
  receive(op: string, d: unknown): boolean {
    if (op === "player_placed") {
      // The authority replaces exterior interest on every placement, including REFIT and unsticking.
      this.clear();
      return false;
    }
    if (op !== "exterior") return false;
    const event = d as ServerEvents["exterior"];
    this.apply(event.op, event.d as never);
    return true;
  }
}
