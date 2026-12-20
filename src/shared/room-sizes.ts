// The sizes of every walked interior, the one source for the station's rooms and links and every ship's cabin (
// "Room sizes" gives the reasons; H is the 1.85 m body). `minimum` is hard: fails a space,
// a walk or a piece under it. `target` is what to build to. Metres.
//
// The camera's numbers are derived from the default boom (CAMERA, at both aspects the game is judged at), found with the
// game's own boom against one box at a time, so a change to the camera moves them and the test names what no longer
// fits. They live here rather than beside CAMERA in rules.ts because they run shared/boom-eye.ts, which reads rules.ts.
import { sweptCamera } from "./boom-eye";
import { restingBoom, type CameraBound } from "./camera";
import { CAMERA } from "./rules";

export const ASPECTS = { "16:9": 16 / 9, laptop: 1512 / 982 } as const;
/** A body's half width aboard (shared/cabin-walk.ts CABIN_CLEARANCE): how near a wall it stands. */
const BODY = 0.3;

/** The least `x` in [lo, hi] for which `ok(x)` holds (it holds from some point up), to a millimetre. */
function least(lo: number, hi: number, ok: (x: number) => boolean): number {
  while (hi - lo > 0.001) { const mid = (lo + hi) / 2; if (ok(mid)) hi = mid; else lo = mid; }
  return hi;
}

/** What the default boom asks of a room at one aspect. */
export interface BoomNeeds {
  /** The headroom that keeps the whole boom's eye centre under the ceiling. */
  ceiling: number;
  /** The clear depth behind a standing body that keeps the whole boom. */
  behind: number;
}

/** The default boom's needs at `aspect`, from the game's own boom (sweptCamera); the boom runs behind heading 0, toward −z. */
export function boomNeeds(aspect: number): BoomNeeds {
  const rest = restingBoom(CAMERA.pitchDegrees, CAMERA.boom, aspect);
  // Whether the whole boom stands in `room`.
  const whole = (room: CameraBound) => sweptCamera([0, 0, 0], 0, CAMERA.pitchDegrees, CAMERA.boom, aspect, { bounds: [room] }).reach >= rest.reach - 1e-6;
  return {
    ceiling: least(0, 20, h => whole({ lo: [-50, 0, -50], hi: [50, h, 50], chamfer: 0 })),
    behind: least(0, 30, d => whole({ lo: [-50, 0, -d], hi: [50, 20, 50], chamfer: 0 })),
  };
}

const needs = Object.values(ASPECTS).map(boomNeeds);
/** Up to the next 5 cm. */
const up = (v: number) => Math.ceil(v * 20 - 1e-6) / 20;
/** The default boom's needs at the aspect that asks most of each, to the 5 cm. */
export const BOOM_NEEDS: BoomNeeds = {
  ceiling: up(Math.max(...needs.map(n => n.ceiling))),
  behind: up(Math.max(...needs.map(n => n.behind))),
};

export const ROOM_SIZES = {
  minimum: {

    passage: 2.6,
    /** A walk between anything a body meets: two bodies abreast with a hand either side; low pieces pass under the boom. */
    lane: 2.0,
    /** A room's open middle, its widest clear circle: five standing round a 1.6 m ring with room behind them. */
    aisle: 3.0,
    /** A dead-end reach to one piece (the helm, a pet's place): two bodies' width, to turn round in. */
    reach: 1.2,

    doorWidth: 2.0,
    /**
 * A doorway's head, and a connector's ceiling: a crest (2.06 m) clears it by most of a metre; lower than
 * BOOM_NEEDS.ceiling, the default boom's eye dips in only while it passes under (a doorway's head) or along it.
     */
    doorHeight: 2.9,
    /** Over played floor: the whole default boom's eye centre. Jumps may meet the ceiling. */
    ceiling: BOOM_NEEDS.ceiling,
    /** A room's narrow side: its open middle and a piece against each long wall. */
    width: 4.6,
    /** A room's long side: the whole boom's clear depth behind a body standing at its far end. */
    length: up(BOOM_NEEDS.behind + BODY),
    /** A piece over this, right behind a player, stands over the default boom's eye: the eye passes inside it (cut). */
    tall: 2.65,
    /** How near a wall a tall piece stands, in a room too small to walk round it with the whole boom. */
    wallGap: 0.5,
    /** The clear depth behind a standing body that keeps the whole default boom. */
    behind: BOOM_NEEDS.behind,
  },
  target: {

    passage: 3.5,
    lane: 2.6,
    aisle: 4,

    doorWidth: 2.4, doorHeight: 3.7,
    ceiling: 4,

    width: 7.4, length: up(2 * BOOM_NEEDS.behind),
    /** The share of standing points and headings that keep the whole default boom. */
    whole: 0.5,
  },
} as const;
