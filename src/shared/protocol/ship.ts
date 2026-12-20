// Permanent captain unlocks and the captain's own ship customization in every gameplay scene.
import type { UnlockKind, UpgradeKind } from "../content/types";
import { isInteriorDraft, isPlacement, type InteriorDraft, type Placement, type ShipInterior } from "../interior";
import { PLACEMENT_ID, SIDES, type Side } from "../room-kit";
import { MUSIC_TRACKS, type MusicTrack } from "../audio-content";
import type { Commands } from "./envelope";
import { id, shape } from "./envelope";

export type Unlocks = Record<UnlockKind, string[]>;
/**
 * The captain's active upgrade of each kind, whichever hull they fly: the highest learned tier (shared/ship-upgrades.ts
 * activeUpgrades); a kind with nothing learned is absent.
 */
export type ActiveUpgrades = Partial<Record<UpgradeKind, string>>;

/** The captain's own ship: the exterior (a painted ship) and one interior for the whole ship, its placed pieces in it. */
export interface ShipCustomizationView {
  shipId: string;
  /** The painted ship flown now (a ShipHull id). */
  hullId: string;
  /** Read-only, derived from the learned upgrades. */
  upgrades: ActiveUpgrades;
  /** Rooms the cabin may hold, the helm counted (from the active CABIN tier). Advisory for the client; the server derives its own. */
  capacity: number;
  /** The committed interior: helm designs are ordinary rooms; `placement: null` rooms are owned and in the library, keeping their pieces. */
  interior: ShipInterior;
}

const placementId = (value: unknown): boolean => typeof value === "string" && PLACEMENT_ID.test(value);
const deckPoint = (value: unknown): boolean => Array.isArray(value) && value.length === 2 && value.every(n => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 50);
/** A move's target: where the piece goes (wire shape only; the rules are the shared ones). */
const move = (d: Record<string, unknown>): boolean => shape(d, ["id", "room", "at", "turn"], ["wall", "y", "on"]) && placementId(d.id) && id(d.room) && deckPoint(d.at)
  && Number.isInteger(d.turn) && (d.turn as number) >= 0 && (d.turn as number) < 360 && (d.wall === undefined || SIDES.includes(d.wall as Side))
  && (d.y === undefined || typeof d.y === "number" && Number.isFinite(d.y) && Math.abs(d.y) <= 10) && (d.on === undefined || placementId(d.on));

export const SHIP_CUSTOMIZATION_COMMANDS: Commands = {
  ship_customize: (d) => shape(d, []),
  exterior_apply: (d) => shape(d, ["hullId"]) && id(d.hullId),
  interior_apply: (d) => shape(d, ["interior"]) && isInteriorDraft(d.interior),
  interior_place: (d) => shape(d, ["placement"]) && isPlacement(d.placement),
  interior_move: move,
  interior_remove: (d) => shape(d, ["id"]) && placementId(d.id),
  interior_style: (d) => shape(d, ["room", "style"]) && id(d.room) && id(d.style),
  interior_music: (d) => shape(d, ["trackId"]) && (d.trackId === null || typeof d.trackId === "string" && Object.hasOwn(MUSIC_TRACKS, d.trackId)),
};

declare module "./entities" {
  interface ServerEvents {
    /** A permanent option learned outside a turn-in (a quest's come in its `quest_completed`). */
    unlock_earned: { kind: UnlockKind; id: string };
    ship_customization: { ship: ShipCustomizationView };
  }
  interface ClientCommands {
    ship_customize: Record<string, never>;
    /** Sets the painted ship flown (an unlocked ShipHull). Never touches the interior. */
    exterior_apply: { hullId: string };
    /**
     * Applies the plan: the rooms and the lighting; the ship keeps its own placements, the fixtures following the helm.
     * The server refuses (BLOCKED) when the result has a blocker the ship's interior had not (shared/interior.ts newBlockers) at its own derived capacity, or when a design is not unlocked.
     */
    interior_apply: { interior: InteriorDraft };
    /** Places an owned piece in a placed room, its id minted by the client. Refused with the rule it breaks (shared/interior.ts placementProblems). */
    interior_place: { placement: Placement };
    /** Moves a piece (into another placed room too); what stands on it goes with it. */
    interior_move: { id: string; room: string; at: readonly [number, number]; wall?: Side; y?: number; on?: string; turn: number };
    /** Takes a piece away, and what stands on it; the fixtures are refused (FIXTURE). */
    interior_remove: { id: string };
    /** Furnishes a room in one of its design's styles; one asking for a piece the captain lacks is refused (NOT_UNLOCKED). */
    interior_style: { room: string; style: string };
    /** At a jukebox in their own cabin, the owner sets what it plays aboard: a track they have collected, or null for the area's music. */
    interior_music: { trackId: MusicTrack | null };
  }
}
