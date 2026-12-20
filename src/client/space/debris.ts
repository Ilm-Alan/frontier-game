// The Split Booster's breakup (content/ellis-approach.ts BOOSTER_DEBRIS) in system coordinates, and each piece's slow
// tumble as a pure function of the server clock, so the helm and the cabin's windows turn it alike on every client.
// Nothing here collides: the pieces are scenery, never moving solids.
import { BOOSTER_DEBRIS, type BoosterDebrisModel } from "../../../content/ellis-approach";
import { axisAngle, multiply, rotate, type Quat, type Vec3 } from "../../shared/flight";
import { fromLocal, SOL } from "../../shared/space";

/** Within this many of its own sizes of the eye a piece's turning is visible. */
export const DEBRIS_SIZES_SEEN = 600;

/** One piece in system coordinates: its model, centre, size (its model's scale), attitude at server time 0 and its turning axis and rate (rad/s). */
export interface Debris { model: BoosterDebrisModel; position: Vec3; size: number; rotation: Quat; axis: Vec3; rate: number }

const faraday = SOL.structures.find(station => station.id === "FARADAY")!;
export const SOL_DEBRIS: readonly Debris[] = BOOSTER_DEBRIS.map(piece => ({
  model: piece.model, position: fromLocal(faraday, piece.offset), size: piece.size,
  rotation: piece.rotation, axis: rotate(faraday.orientation, piece.axis), rate: piece.rate,
}));

/** A piece's attitude `seconds` into the server clock: its start turned about its fixed axis at its steady rate. */
export const debrisRotation = (piece: Debris, seconds: number): Quat =>
  multiply(axisAngle(piece.axis, (piece.rate * seconds) % (2 * Math.PI)), piece.rotation);
