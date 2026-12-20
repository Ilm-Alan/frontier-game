// Sundown's shared measures: the solar observatory and promenade station orbiting low over Sol (+x east, +y up, +z south
// toward the 54° half-set sun). Content (content/zones/sundown.ts), the station exterior (build/space/depot-sundown.ts),
// flight solids (src/shared/depot-shape.ts), room generators (build/station/rooms/sundown-*.ts) and tests all read these.

/** Main walked rooms and links (floor.y = 0 everywhere). */
export const SUN_DECK = { x0: 6, x1: 26, z0: -18, z1: 8, ceiling: 11 } as const;
export const LONG_BAR = { x0: -26, x1: 4, z0: -10, z1: 8, ceiling: 10 } as const;
export const HIGH_ROOM = { x0: -24, x1: -4, z0: -22, z1: -12, ceiling: 8 } as const;

export const PROMENADE_LINK = { x0: 4, x1: 6, z0: -3, z1: 3, ceiling: 5.2, along: 0, width: 6, height: 5.2 } as const;
/** The open archway between The Long Bar and The High Room, with Tiny Bello beside it. */
export const VIP_LINK = { x0: -21.2, x1: -16.8, z0: -12, z1: -10, ceiling: 4.5, along: -19, width: 4.4, height: 4.5 } as const;

export const SUN_CUPOLA = {
  along: 16, width: 12, height: 7.2,
  cupola: { out: 3.0, inset: 1.4, top: 6.4, front: 0, drop: 0, mullion: 2.0 },
} as const;

/** Where a beam-down lands on the Sun Deck, facing west down the promenade archway with the sun cupola to the left. */
export const PAD: readonly [number, number, number] = [21, 0, -2];

/** The Long Bar counter, mirrored back bar, bar stools, and performance dais in SUNDOWN_LONG_BAR. */
export const BAR = { x: -7.5, z: -6.5, width: 11.0, height: 1.15, depth: 0.8 } as const;
export const BACK_BAR = { x: -7.5, z: -9.45, width: 11.0, height: 3.6, depth: 0.9 } as const;
export const STOOLS = { x: [-12.0, -10.2, -8.4, -6.6, -4.8, -3.0], z: -5.45 } as const;
export const STAGE = { x: 1.2, z: -7.4, width: 4.8, top: 0.44, depth: 4.4 } as const;
export const PIANO_STOOL = { x: 1.2, z: -7.4 } as const;

/** Card tables in the Long Bar (Marisol sits at TABLES[0]) and Walter Ives's high table in the High Room. */
export const TABLES: readonly (readonly [number, number])[] = [[-10.4, 1.8], [-3.4, 2.0], [-17.4, 1.8]];
export const HIGH_TABLE: readonly [number, number] = [-12.2, -17.0];

export interface ChairRing { count: number; r: number; start: number }
/** Four cardinal club chairs round a table so every chair turns by right angles for measured prop solids. */
export const CARD_CHAIRS: ChairRing = { count: 4, r: 1.15, start: 0 };
export const HIGH_CHAIRS: ChairRing = { count: 4, r: 1.35, start: 0 };
/** Chair `k` of `ring` round the table at `at` (x, z), and the yaw that faces its sitter at the table. */
export function chairAt(at: readonly [number, number], ring: ChairRing, k: number): readonly [x: number, z: number, yaw: number] {
  const a = ring.start + (k * 2 * Math.PI) / ring.count;
  const s = Math.round(Math.sin(a) * 1e6) / 1e6, c = Math.round(Math.cos(a) * 1e6) / 1e6;
  return [at[0] + s * ring.r, at[1] + c * ring.r, Math.atan2(-s, -c)];
}
/** Marisol sits on the north chair (k=2) facing south across her table; Walter sits on the north chair (k=2) facing south. */
export const DEALER_CHAIR = 2;
export const IVES_CHAIR = 2;

/** Window booths along the Long Bar's south sun windows (x centres). */
export const BOOTHS = [-15.2, -8.2, -1.2] as const;

/** Pearl's arcade alcove against the Long Bar's west wall. */
export const CABINET: readonly [number, number] = [-25.1, 0.8];
export const SPARE: readonly [number, number] = [-25.1, -1.6];

/** Henrietta Luo's counting desk in the High Room's north-west corner, facing south to the arch. */
export const CASHIER_DESK = { x: -20.4, z: -18.2, width: 2.0, height: 1.2, depth: 0.95 } as const;
/** Henrietta's chair behind her desk, its front edge a hand's width off the desk and her knees under it. */
export const CASHIER_CHAIR: readonly [number, number] = [CASHIER_DESK.x, CASHIER_DESK.z - 0.8];
/** The house safe behind her, off her right shoulder by the corner, facing south; its footprint. */
export const CASHIER_SAFE = { x: -22.9, z: -21.55, width: 0.9, height: 1.45, depth: 0.7 } as const;

/** The equatorial solar refractor telescope in the Sun Deck facing the Sun Cupola, and the loungers flanking it. */
export const TELESCOPE: readonly [number, number] = [16.0, 5.2];
export const LOUNGERS: readonly (readonly [number, number])[] = [[10.4, 4.9], [12.3, 4.9], [20.6, 4.9], [22.5, 4.9]];

/** Exterior docking berths off the east end of the station (+x) and magnetic skiff cradles along the east flank. */
export const BERTHS = { z: [-10, 4], x: 45, radius: 5.5 } as const;
export const SKIFFS: readonly (readonly [x: number, z: number, y: number, yaw: number])[] = [
  [30.2, -15.5, 2.2, 0.15],
  [30.2, -3.5, 2.2, -0.08],
  [30.2, 8.5, 2.2, 0.2],
];
/** The crown spire and half-sun orbital beacon over the Sun Deck roof. */
export const BEACON = { x: 18.5, z: -10.5, foot: 11.6, top: 28.0 } as const;
