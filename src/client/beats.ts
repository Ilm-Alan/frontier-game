// The moments a combat action shows, in seconds from the message that starts it: the clips key them (anim/), the
// effects draw on them (view/effects.ts), the HUD holds its numbers for them and the sounds land on them (audio.ts), so
// none of them can drift. A projectile's flight is shots.ts's; a machine's fall is
// view/machine-death.ts's.
import type { CueId } from "../../build/audio/recipes";
import { CONTENT, type ConsumableEffect } from "../shared/content";
import { ENEMY_VERBS } from "../shared/enemy-verbs";

/** Seconds from a player's shot (its launch, or an instant one's combat_hit) to its first round leaving the muzzle: the ability's `presentation.firstRound` (a raked burst's arm swings out first, a punch lands late), else on the shot's own frame. */
export const firstRound = (abilityId: string): number => CONTENT.abilities[abilityId]?.presentation?.firstRound ?? 0;
/**
 * Seconds from an attack's message (a launch, or a hit that did not fly) to its blow being struck: `enemyId`'s auto
 * swing striking (its blow lands, or its squirt or spatter leaves the nozzle), or a player's first round leaving the
 * muzzle. A telegraphed attack is struck as its windup ends, when its hit comes. A landed projectile's hit shows this
 * long after it arrives too, as its flight began this long after its launch.
 */
export function strikeAt(enemyId: string | undefined, abilityId: string): number {
  const auto = enemyId ? CONTENT.enemies[enemyId]?.auto : undefined;
  return auto && auto.verb === abilityId ? ENEMY_VERBS[auto.verb].beat.strike : firstRound(abilityId);
}

/** Suit-tech consumables share the control press; every food shares the flask sip at the jaw. */
export const USE_ACTIONS = { JOLT: "use", TONIC: "use", FOOD: "sip" } as const satisfies
  Readonly<Record<ConsumableEffect["kind"], string>>;
/** Suit controls click quietly; a food's little metal flask gives one soft clink as it meets the jaw. */
export const USE_CUES = {
  JOLT: "consumable_use", TONIC: "consumable_use", FOOD: "food_sip",
} as const satisfies Record<ConsumableEffect["kind"], CueId>;
/**
 * A channel's absorb (a launcher model's channel clips, build/weapons/rocket-launcher.ts, and view/effects.ts `recharge`): a run of hauls
 * `seconds` long from the channel's start, each drawing the gathered Energy in at the launcher's muzzle `slam` seconds
 * into it, as the tube drives back into the shoulder and the breech vents.
 */
export const ABSORB = { seconds: 1, slam: 0.38 } as const;

/**
 * The transporter is one sequence, played forwards to arrive and backwards to leave, so the two read as one effect.
 * Forwards, `seconds` long on its own clock (`beamClock`): the shaft of light comes down and meets the pad at `drop`;
 * the figure forms on the scan line over `scan` (from the crown down, the last of the feet landing at `scan[1]`, which
 * is where the arriving clip, anim/person/defeat.ts RESPAWN, has settled into its stance); the shaft then thins away
 * and the gold cools. Leaving, the clock runs back: the gold warms, the figure goes (feet first), and only then the
 * shaft lifts off the pad and goes up, at `scan[0]` before the end. The black comes down at the end of it
 * (scenes/game.ts); the sound crests where the figure is whole or gone (`beamCrest`).
 */
export const TRANSPORT = { seconds: 0.85, drop: 0.2, scan: [0.2, 0.7] as const, aura: 0.6 } as const;

/** Where the sequence stands, seconds into it, `age` seconds into a beam: arriving it runs forwards, leaving backwards. */
export function beamClock(leaving: boolean, age: number): number {
  return Math.min(TRANSPORT.seconds, Math.max(0, leaving ? TRANSPORT.seconds - age : age));
}

/** Seconds into a beam that the figure is whole (arriving) or gone (leaving). */
export function beamCrest(leaving: boolean): number {
  return leaving ? TRANSPORT.seconds - TRANSPORT.scan[0] : TRANSPORT.scan[1];
}

/**
 * Where the scan line stands against the figure, as a share of its height, `age` seconds into a beam: above the crown
 * (`SCAN.top`, all of it gone) before the scan and below the feet (`SCAN.bottom`, all of it there) after, so every part,
 * the helmet and the boots alike, is wholly there or wholly gone at the ends. It comes down over `scan`, easing at both ends.
 */
export const SCAN = { top: 1.15, bottom: -0.15 } as const;
export function scanLine(leaving: boolean, age: number): number {
  const [from, to] = TRANSPORT.scan, t = Math.min(1, Math.max(0, (beamClock(leaving, age) - from) / (to - from)));
  return SCAN.top + (SCAN.bottom - SCAN.top) * t * t * (3 - 2 * t);
}

/**
 * The gold the whole figure wears (0 to 1) `age` seconds into a beam, and the gain of all its gold (view/beam-form.ts):
 * full through the scan and cooling over the rest of the sequence after it.
 */
export function beamGold(leaving: boolean, age: number): { aura: number; gain: number } {
  const t = Math.min(1, Math.max(0, (beamClock(leaving, age) - TRANSPORT.scan[1]) / (TRANSPORT.seconds - TRANSPORT.scan[1])));
  const cooled = 1 - t * t * (3 - 2 * t);
  return { aura: TRANSPORT.aura * cooled, gain: cooled };
}

/**
 * A level reached: the light gathers until it bursts at `peak` (seconds from the
 * `level_up` message), where the effect throws its column and rings, the HUD's headline comes up and the stinger lands.
 */
export const LEVEL_UP = { peak: 0.45 } as const;
