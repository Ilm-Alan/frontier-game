// Break-time budgets use the shared power curve through owner-level guns and the upgrades expected at the rock's level, not radii.
// Stationary rocks need only a short firing hold, well below an ordinary space fight's 8–12 seconds.
export const ROCK_SIZES = {
  SMALL: { breakSeconds: 2.8, fragments: 2 },
  MEDIUM: { breakSeconds: 4.4, fragments: 2 },
  LARGE: { breakSeconds: 7, fragments: 3 },
} as const;
export type RockSize = keyof typeof ROCK_SIZES;
export interface MiningField {
  /** Per-field yields: salvage nodes give one piece; deep fields' denser mediums give three. */
  fragments?: Partial<Record<RockSize, number>>;
  /** What a player reads on each of its rocks, where its ore's name would not say what it is ("Pirate Crate"). */
  name?: string;
  /** Its rocks' solo return, where a quest needs them back sooner than MINE.respawnMs. */
  respawnSeconds?: number;
  rocks: Readonly<Record<RockSize, readonly number[]>>;
}
/** Mined rocks are placed at their scenery size, then drawn and solid this much larger: easier to see and hit, still clear of their neighbours. */
export const MINED_GROWTH = 1.2;
export const MINING_FIELDS: Readonly<Record<string, MiningField>> = {
  ELLIS_SPLIT_BOOSTER: { fragments: { SMALL: 1 }, rocks: {
    SMALL: [0, 1, 2, 3, 4],
    MEDIUM: [],
    LARGE: [],
  } },
  GANTRY_SPOIL_STACKS: { rocks: {
    SMALL: [0, 1, 2, 3, 4],
    MEDIUM: [],
    LARGE: [5],
  } },
  GANTRY_SPILLED_HOPPER: { fragments: { SMALL: 1 }, rocks: {
    SMALL: [0, 1, 2, 3],
    MEDIUM: [],
    LARGE: [],
  } },
  SUN_DIPPER: { fragments: { SMALL: 1 }, rocks: {
    SMALL: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    MEDIUM: [],
    LARGE: [],
  } },
  OUTER_SATELLITE_SNARE: { fragments: { SMALL: 1 }, rocks: {
    SMALL: [0, 1],
    MEDIUM: [2],
    LARGE: [],
  } },
  // The Last Pictures' breakables (quest items fall for anyone who shot one), back within a minute so a captain who finds
  // them broken waits little, with one cheap piece each for anyone else.
  KESTREL_TELESCOPE: { name: "Telescope Debris", respawnSeconds: 60, fragments: { SMALL: 1 }, rocks: {
    SMALL: [0, 1, 2],
    MEDIUM: [],
    LARGE: [],
  } },
  LUNAR_STASH: { name: "Pirate Crate", respawnSeconds: 60, fragments: { SMALL: 1 }, rocks: {
    SMALL: [0, 1, 2],
    MEDIUM: [],
    LARGE: [],
  } },
  GANTRY_ROCKS: { rocks: {
    SMALL: [0, 2, 5, 12, 13, 15, 16, 18, 19, 23, 24, 25, 27, 28, 32, 36, 37, 38, 40, 42, 44, 45, 46, 48, 49, 51, 54, 55, 59, 60, 61, 65, 66, 67, 68, 74, 75, 76, 80, 81, 84, 85, 86, 87, 88, 90, 92, 94, 95, 96, 97, 100, 101, 103, 104, 105, 108, 109, 111, 112, 114, 115, 117, 118, 120, 121, 122, 125, 126, 131, 132, 135, 136, 139, 140, 142, 143, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 159, 160, 161, 162, 165, 167, 170, 172, 174, 175, 177, 178, 179, 180, 181, 185, 187, 192, 193, 195, 197, 198, 200, 202, 203, 205, 206, 208, 209, 212, 213, 214, 217, 218, 219, 220, 221, 222, 223, 224],
    MEDIUM: [3, 4, 6, 7, 8, 20, 21, 22, 30, 33, 41, 43, 50, 53, 57, 58, 69, 72, 73, 78, 89, 93, 98, 99, 102, 106, 129, 133, 141, 144, 157, 169, 171, 176, 182, 183, 188, 191, 210, 216, 225, 226, 227, 229],
    LARGE: [14, 29, 34, 39, 52, 56, 62, 63, 91, 107, 113, 123, 128, 137, 163, 164, 166, 168, 186, 189, 201, 207, 228],
  } },
  LAGRANGE_DRIFT: { rocks: {
    SMALL: [0, 2, 5, 9, 10, 12, 14, 16, 18, 19, 23, 29, 30, 31, 33, 34, 35, 38, 41, 42, 44, 45, 49, 51, 53, 54, 57, 61, 62, 65, 68, 69, 71, 73, 74, 77, 79, 80, 81, 88, 89, 91, 95, 96, 98, 100, 102, 105, 109, 110, 116, 118, 119, 121, 125, 128, 129, 130, 131, 135, 136],
    MEDIUM: [1, 3, 4, 11, 17, 27, 56, 64, 67, 75, 84, 93, 103, 108, 111, 113, 115, 123, 124, 126, 137, 138],
    LARGE: [7, 13, 25, 28, 39, 43, 50, 63, 82, 85, 87, 92, 97, 112, 122, 132, 133, 134],
  } },
  TYCHO_BELT: { rocks: {
    SMALL: [1, 3, 4, 5, 6, 7, 8, 15, 18, 19, 20, 22, 24, 25, 32, 34, 35, 38, 40, 41, 43, 50, 51, 52, 53, 54, 57, 60, 65, 67, 68, 69, 70, 71, 73, 77, 78, 79, 82, 84, 87, 94, 100, 101, 102, 103, 104, 105, 106, 110, 111, 112, 113, 114, 115, 116, 122, 124, 125, 127, 129, 130, 131, 135, 136, 137, 138, 139, 140, 141, 146, 147, 148],
    MEDIUM: [10, 12, 21, 23, 29, 30, 36, 48, 55, 56, 58, 59, 86, 88, 118, 120, 123, 126, 149],
    LARGE: [0, 2, 13, 16, 17, 26, 33, 66, 72, 80, 81, 83, 90, 91],
  } },
  PHOBOS_SHOAL: { fragments: { MEDIUM: 3 }, rocks: {
    SMALL: [2, 14, 18, 34, 37, 57, 59, 65, 79, 80, 84, 88, 95, 97, 101, 104, 107, 119, 131, 134, 142, 145, 149, 158, 161, 162, 163],
    MEDIUM: [20, 21, 24, 25, 36, 38, 39, 41, 48, 52, 53, 54, 55, 60, 61, 62, 63, 67, 69, 70, 72, 73, 83, 85, 89, 90, 93, 94, 96, 102, 109, 116, 117, 118, 121, 122, 127, 128, 129, 130, 132, 136, 137, 140, 143, 146, 147, 148, 150, 151, 153, 160, 165, 167, 169],
    LARGE: [1, 8, 9, 17, 23, 29, 30, 32, 40, 44, 56, 58, 64, 75, 78, 99, 105, 110, 112, 114, 120, 123, 126],
  } },
  CERES_REACH: { fragments: { MEDIUM: 3 }, rocks: {
    SMALL: [0],
    MEDIUM: [1, 2, 3, 4, 5, 11, 12, 13, 18, 19, 20, 21, 22, 23, 28, 29, 30, 31, 32, 33, 34, 36, 41, 42, 44, 46, 48, 49, 51, 53, 60, 62, 64, 66, 71, 72, 73, 76, 78, 84, 87, 88, 89, 90, 92, 95, 96, 101, 102, 103, 105, 108, 109, 111, 112, 113, 116, 118, 121, 123, 126, 131, 132, 133, 134, 139, 143, 144, 145, 148, 149, 153, 154, 157, 159, 160, 164, 167, 168, 169, 170, 171, 173, 175, 178, 179, 185, 188, 189, 191, 192, 195, 197, 199, 200, 203, 204, 207, 208, 210, 211, 212, 218, 225],
    LARGE: [9, 10, 24, 25, 38, 39, 43, 55, 63, 65, 86, 93, 114, 119, 129, 141, 146, 147, 152, 161, 165, 172, 176, 177, 182, 196, 206, 219, 221, 227, 229],
  } },
};
// Landmark caches are shared salvage finds returning after `MINE.cacheRespawnMs`.
export const MINING_CACHES: Readonly<Record<string, { health: number }>> = {
  KESTREL_TELESCOPE: { health: 320 },
  TRANSFER_LIFEBOATS: { health: 320 },
  LUNAR_TUG: { health: 320 },
  LUNAR_LIGHTER: { health: 320 },
  HIGHPORT_TENDER: { health: 320 },
  LUNAR_STASH: { health: 320 },
};
