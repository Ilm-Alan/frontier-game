// Every attack verb an enemy can use, one entry each: the cue it is heard as, and for an auto its shot speed, look and beat. A
// telegraphed attack (`kind: "TELEGRAPH"`) is a wind-up and a release; an auto (`kind: "AUTO"`) is the untelegraphed hit in its
// rests. An enemy's record names verbs and this table says what each one is; the clips that show one are authored in the
// model file of each machine that uses it (build/machines/<name>.ts). A person's record names the weapon gesture it
// plays for each of its verbs (content Enemy `person.gestures`).
import type { CueId } from "../../build/audio/recipes";

/**
 * How a telegraphed attack's strike shows beyond the shape's own effect (view/effects.ts `attack`): `flare` a torch flaring
 * at the muzzle, `lash` an arc of current straight out along a line, `lunge` dust where a line ends, `slam` dust half the cone
 * ahead, `shot` a gun's tracers down a line or fanned across a cone, `blast` a launcher's round going off at a line's far end
 * or across a lobbed circle. Absent: the shape's own (a line's jet, a cone's arc, a circle's ring of dust).
 */
export type StrikeLook = "flare" | "lash" | "lunge" | "slam" | "shot" | "blast";

export interface TelegraphVerb {
  kind: "TELEGRAPH";
  /** Heard from the cast's start, fitted to its length. */
  windup: CueId;
  /** Heard on the strike, the windup's end. */
  release?: CueId;
  look?: StrikeLook;
}

export interface AutoVerb {
  kind: "AUTO";
  /** Heard as the swing strikes. */
  cue: CueId;
  /** Metres a second its shot crosses at; 0 for a blow (the server lands it as it is struck, shots.ts). */
  shotSpeed: number;
  /** How a shot crosses to the suit it lands on (an effect id of view/effects.ts); absent for a blow, whose swing is its look. */
  look?: { trail: string; seconds?: number };
  /**
   * `strike` is the seconds from the hit to the blow landing (or the shot leaving the nozzle and flying); `seconds` is the
   * swing's whole length, its load, strike, follow-through and settle, the same for each of its variants.
   */
  beat: { strike: number; seconds: number };
}

export const ENEMY_VERBS = {
  LUNGE: { kind: "TELEGRAPH", windup: "drone_windup", release: "drone_lunge", look: "lunge" },
  SPRAY: { kind: "TELEGRAPH", windup: "sprayer_windup", release: "sprayer_spray" },
  SWEEP: { kind: "TELEGRAPH", windup: "cutter_windup", release: "cutter_sweep" },
  SPARK: { kind: "TELEGRAPH", windup: "welder_windup", release: "welder_lunge", look: "flare" },
  SLAM: { kind: "TELEGRAPH", windup: "loader_windup", release: "loader_slam", look: "slam" },
  CHARGE: { kind: "TELEGRAPH", windup: "loader_windup", release: "loader_charge", look: "lunge" },
  HOOK: { kind: "TELEGRAPH", windup: "hoist_windup", release: "hoist_sweep" },
  QUAKE: { kind: "TELEGRAPH", windup: "hoist_windup", release: "hoist_slam" },
  FLOOD: { kind: "TELEGRAPH", windup: "sprayer_windup", release: "sprayer_spray" },
  CUTTER_WHIRL: { kind: "TELEGRAPH", windup: "cutter_windup", release: "cutter_sweep" },
  CUTTER_LUNGE: { kind: "TELEGRAPH", windup: "cutter_spool", release: "cutter_lunge", look: "lunge" },
  MAGNETIC_HOOK: { kind: "TELEGRAPH", windup: "hoist_magnet", release: "hoist_lash", look: "lash" },
  BURST: { kind: "TELEGRAPH", windup: "magpie_windup", release: "magpie_burst" },
  LASH: { kind: "TELEGRAPH", windup: "welder_windup", release: "hoist_lash", look: "lash" },
  // A person's: a rush down a line that ends in a blow, a pistol's steadied shot, a plasma gun raked across a cone.
  RUSH: { kind: "TELEGRAPH", windup: "overclock_up", release: "auto_shove", look: "lunge" },
  AIMED_SHOT: { kind: "TELEGRAPH", windup: "charge_loop", release: "charge_release", look: "shot" },
  RAKE: { kind: "TELEGRAPH", windup: "smg_draw", release: "raking_fire", look: "shot" },
  POWER_SHOT: { kind: "TELEGRAPH", windup: "charge_loop", release: "power_burst", look: "shot" },
  // A launcher's: a rocket lobbed onto the captain's ground, and a warhead steadied down a line.
  ROCKET: { kind: "TELEGRAPH", windup: "rocket_charge", release: "rocket_fire", look: "blast" },
  WARHEAD: { kind: "TELEGRAPH", windup: "rocket_charge", release: "rocket_fire", look: "blast" },
  JAB: { kind: "AUTO", cue: "auto_jab", shotSpeed: 0, beat: { strike: 0.22, seconds: 1.05 } },
  SQUIRT: { kind: "AUTO", cue: "auto_squirt", shotSpeed: 34, look: { trail: "waterJet", seconds: 0.3 }, beat: { strike: 0.2, seconds: 0.85 } },
  SNIP: { kind: "AUTO", cue: "auto_snip", shotSpeed: 0, beat: { strike: 0.26, seconds: 1.15 } },
  SPATTER: { kind: "AUTO", cue: "auto_spatter", shotSpeed: 28, look: { trail: "rakingSpray" }, beat: { strike: 0.2, seconds: 0.85 } },
  SHOVE: { kind: "AUTO", cue: "auto_shove", shotSpeed: 0, beat: { strike: 0.3, seconds: 1.4 } },
  SWING: { kind: "AUTO", cue: "auto_swing", shotSpeed: 0, beat: { strike: 0.34, seconds: 1.5 } },
  ZAP: { kind: "AUTO", cue: "auto_spatter", shotSpeed: 120, look: { trail: "lightning", seconds: 0.25 }, beat: { strike: 0.2, seconds: 0.85 } },
  // A person's: a fist, a pistol's shot, a plasma gun's round, a launcher's shell.
  BRAWL: { kind: "AUTO", cue: "bag_thump", shotSpeed: 0, beat: { strike: 0.15, seconds: 0.5 } },
  GUNSHOT: { kind: "AUTO", cue: "fire", shotSpeed: 75, look: { trail: "tracer" }, beat: { strike: 0, seconds: 0.4 } },
  PLASMA: { kind: "AUTO", cue: "pulse_rounds", shotSpeed: 62, look: { trail: "plasmaBolt" }, beat: { strike: 0.05, seconds: 0.2 } },
  SHELL: { kind: "AUTO", cue: "rocket_fire", shotSpeed: 32, look: { trail: "rocket" }, beat: { strike: 0.1, seconds: 0.6 } },
} as const satisfies Readonly<Record<string, TelegraphVerb | AutoVerb>>;

type Verbs = typeof ENEMY_VERBS;
/** The verbs of telegraphed attacks and of autos, as the registry holds them. */
export type EnemyVerb = { [K in keyof Verbs]: Verbs[K]["kind"] extends "TELEGRAPH" ? K : never }[keyof Verbs];
export type EnemyAutoVerb = { [K in keyof Verbs]: Verbs[K]["kind"] extends "AUTO" ? K : never }[keyof Verbs];

/** The registry entry of `verb`, when it is one of that kind. */
export function telegraphVerb(verb: string): TelegraphVerb | undefined {
  const entry: TelegraphVerb | AutoVerb | undefined = Object.hasOwn(ENEMY_VERBS, verb) ? ENEMY_VERBS[verb as keyof Verbs] : undefined;
  return entry?.kind === "TELEGRAPH" ? entry : undefined;
}
export function autoVerb(verb: string): AutoVerb | undefined {
  const entry: TelegraphVerb | AutoVerb | undefined = Object.hasOwn(ENEMY_VERBS, verb) ? ENEMY_VERBS[verb as keyof Verbs] : undefined;
  return entry?.kind === "AUTO" ? entry : undefined;
}
/** Every verb of each kind, in registry order. */
export const TELEGRAPH_VERBS = (Object.keys(ENEMY_VERBS) as (keyof Verbs)[]).filter(verb => ENEMY_VERBS[verb].kind === "TELEGRAPH") as EnemyVerb[];
export const AUTO_VERBS = (Object.keys(ENEMY_VERBS) as (keyof Verbs)[]).filter(verb => ENEMY_VERBS[verb].kind === "AUTO") as EnemyAutoVerb[];
