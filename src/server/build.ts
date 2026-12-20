import { buildIdentity, tuningIdentity } from "../../build/core/identity";

/** Frozen for this process: source edits cannot relabel code already loaded by the server. */
export const BUILD = await buildIdentity();
/** The content and shared rules this process balances play by (analytics group by it). */
export const TUNING = await tuningIdentity();
