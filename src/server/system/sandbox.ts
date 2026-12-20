import { cleanOverrides, type FlightStats } from "../../shared/flight";

/** Instance-local development state; ship identity keeps invulnerability scoped to one launch. */
export class SystemSandbox {
  overrides: Partial<FlightStats> = {};
  private readonly protectedShips = new WeakSet<object>();

  tune(patch: Record<string, unknown> | undefined, reset: boolean) {
    if (reset) this.overrides = {};
    if (patch) this.overrides = { ...this.overrides, ...cleanOverrides(patch) };
  }

  invulnerable(ship: object): boolean { return this.protectedShips.has(ship); }

  protect(ship: object, on: boolean) {
    if (on) this.protectedShips.add(ship);
    else this.protectedShips.delete(ship);
  }
}
