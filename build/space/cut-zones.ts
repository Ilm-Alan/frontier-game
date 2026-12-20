import { CONTENT } from "../../src/shared/content";

/** The depots cut along their walked rooms: the zones whose windows look out on a depot's model (the depots' pack key reads these zones' rooms: build/space/reads.ts). */
export const CUT_ZONES: readonly string[] = Object.values(CONTENT.zones).filter(zone => zone.windows && zone.windows.exterior.model !== "STATION").map(zone => zone.id);
