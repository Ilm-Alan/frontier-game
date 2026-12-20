import { WALL_THICKNESS } from "../../src/shared/world";

/**
 * Wall depth behind the face: glazed arches and bay doors run through it. Blind arches recess less than half a shared
 * wall, so where two rooms' arches stand back to back the fittings flush with one recess's back (panel ribs, boards,
 * sign plates) never share a plane with the other's (coplanar, they z-fight through it).
 */
export const WALL = { thickness: 0.7, recess: WALL_THICKNESS / 2 - 0.03, pier: 1.4 } as const;
