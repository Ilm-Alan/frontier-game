// What each zone's terrain generator (build/terrain/<kebab id>.ts) reads beside its code, where the asset registry and
// the terrain file writer read it without loading the generators.

/** The measured files each zone's terrain is made from, repo-relative, by the zone's kebab id: they key its outputs. */
export const TERRAIN_SOURCES: Readonly<Record<string, readonly string[]>> = {
  tycho: ["assets/data/tycho-lola-512ppd.i16"],
};
