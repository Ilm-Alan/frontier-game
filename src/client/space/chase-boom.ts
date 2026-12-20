import { flightPathEntry, length, type Collider, type FlightWorld, type Quat, type Vec3 } from "../../shared/flight";

/** Release only collision shortening, never the ship's translation, attitude or unobstructed boom. */
const RELEASE_PER_SECOND = 0.5;
const MAX_RELEASE_SECONDS = 0.05;
const SURFACE_GAP = 0.001;

/**
 * The whole boom must be clear, including thin solids and a solid whose far face the requested eye has passed.
 * Retraction takes effect immediately: easing inward would leave the eye inside the obstruction. Only extension
 * is rate limited, so losing a contact at an edge/tangent cannot suddenly restore metres of boom. Every extension
 * is clipped against this frame's world and drawn ships, rather than easing towards an obsolete collision result.
 * The pivot must be outside solids (the flown hull owns its clearance); reset on placement or scene changes.
 */
export class ChaseBoom {
  private share = 1;
  private limit = 1;
  private pivot!: Vec3;
  private boom!: Vec3;
  private gap = 0;
  private readonly scratch = { position: [0, 0, 0] as Vec3, velocity: [0, 0, 0] as Vec3, inverse: [0, 0, 0, 1] as Quat };

  constructor(private readonly clearance: number) {}

  private readonly visit = (solid: Collider): void => {
    const entry = flightPathEntry(this.pivot, this.boom, this.clearance, 1, solid, this.scratch);
    if (entry !== null) this.limit = Math.min(this.limit, Math.max(0, entry - this.gap));
  };

  reset(): void {
    this.share = 1;
  }

  step(pivot: Vec3, boom: Vec3, dt: number, world: FlightWorld, ships: readonly Collider[]): number {
    this.pivot = pivot; this.boom = boom;
    const reach = length(boom);
    this.gap = reach > 0 ? SURFACE_GAP / reach : 0;
    this.limit = 1;
    world.colliders(pivot, reach + this.clearance, this.visit);
    for (const ship of ships) this.visit(ship);
    this.share = Math.min(this.limit, this.share + RELEASE_PER_SECOND * Math.min(MAX_RELEASE_SECONDS, Math.max(0, dt)));
    return this.share;
  }
}
