// Player bodies and ship wrecks always last REMAINS.ms; players still down then automatically recover.
// NPC remains last REMAINS.ms, shortened to REMAINS.emptiedMs once empty. Opened chests also clear
// REMAINS.emptiedMs after their last item. Loot belongs to whoever was owed it at the fall: a kill's, or a rock
// break's, to each of its tapper's party near it (the tapper too, if near), a roll or set of its own each (in space,
// each such pilot); a fallen captain's to the captain and everyone near. "Near": CREDIT_RADIUS on foot,
// MINE.wingRange in space.

export const REMAINS = { ms: 5 * 60_000, emptiedMs: 60_000 } as const;
