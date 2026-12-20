// Consent to be aboard another's ship: active visits, gateway-owned server state. A party member or mutual friend beams
// straight aboard from a pad, from their own ship's transporter or from its helm; nobody is invited.
import type { ShipVisit, ShipVisitState } from "../../shared/protocol/entities";

interface VisitIO {
  members(id: string): readonly string[];
  /** Whether both captains accepted friendship. */
  friendOf(ownerId: string, id: string): boolean;
  owns(id: string, shipId: string): boolean;
  changed(id: string, state: ShipVisitState): void;
}

export class Visits {
  private readonly active = new Map<string, ShipVisit>();
  constructor(private readonly io: VisitIO) {}
  consent(id: string): ShipVisitState {
    return { visit: this.active.get(id) ?? null };
  }
  private sync(id: string) {
    this.io.changed(id, this.consent(id));
  }

  board(id: string, ownerId: string, shipId: string): ShipVisit {
    if (id === ownerId || !this.welcome(ownerId, id) || !this.io.owns(ownerId, shipId)) throw new Error("NOT_ALLOWED");
    const visit = { ownerId, shipId };
    this.active.set(id, visit);
    this.sync(id);
    return visit;
  }
  private welcome(ownerId: string, id: string) {
    return this.io.members(ownerId).includes(id) || this.io.friendOf(ownerId, id);
  }
  end(id: string) {
    if (this.active.delete(id)) this.sync(id);
  }
  sendHome(ownerId: string, targetId: string) {
    if (this.active.get(targetId)?.ownerId !== ownerId) throw new Error("NOT_YOUR_SHIP");
    this.end(targetId);
  }

  tick() {
    const changed = new Set<string>();
    for (const [id, visit] of this.active)
      if (!this.welcome(visit.ownerId, id) || !this.io.owns(visit.ownerId, visit.shipId)) {
        this.active.delete(id);
        changed.add(id);
      }
    for (const id of changed) this.sync(id);
  }
}
