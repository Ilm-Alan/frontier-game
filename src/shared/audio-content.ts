// Audio presentation data shared by the mixer and authority content gate; no audio device or browser imports.
import type { CueId } from "../../build/audio/recipes";
import { registerWords } from "./copy";
import type { RoomId } from "./world";
import { CONTENT } from "./content";
export type Bus = "sfx" | "ui" | "music";
/**
 * One cue's place in the mix. `level` is the target loudness in dBFS before distance: the RMS of the
 * loudest 100 ms (the measure build/audio conforms each class to), or the whole-file RMS for a `sustained` loop, whose
 * average is what sits under the game. The gain comes from the shipped file as the build decodes it (`CueEntry`), so a
 * redone cue lands at the same level. `priority` is the cue's default for voice stealing; the local player's weapon and
 * other players' shots override it at the call. `duck`: the music dips under it while it plays.
 */
export interface Mix { bus: Bus; level: number; priority: number; sustained?: true; duck?: true }
const weapon = (level: number): Mix => ({ bus: "sfx", level, priority: 4 });
const impact = (level: number): Mix => ({ bus: "sfx", level, priority: 1 });
const machine = (level: number): Mix => ({ bus: "sfx", level, priority: 3 });
const ui = (level: number): Mix => ({ bus: "ui", level, priority: 2 });
const ship = (level: number): Mix => ({ bus: "sfx", level, priority: 2 });
const track = (level: number): Mix => ({ bus: "music", level, priority: 0, sustained: true });
const loop = (level: number, priority: number): Mix => ({ bus: "sfx", level, priority, sustained: true });
/** A round in flight (`TRAVEL`): quiet under the shots, the first stolen. */
const travel = (level: number): Mix => ({ bus: "sfx", level, priority: 0 });
export const MIX = {
  // The shot is the reference; a charged or explosive shot is heavier, the charge itself sits under it.
  fire: weapon(-17), charge_loop: weapon(-21), charge_release: weapon(-15), disruptor: weapon(-17),
  explosive: weapon(-15), incendiary: weapon(-17),
  rocket_fire: weapon(-16), cryo_rocket: weapon(-17), heavy_warhead: weapon(-14), rocket_charge: loop(-24, 4),
  cryo_burst: weapon(-19), phase_shift: weapon(-20), stasis: weapon(-20), isolation_field: weapon(-20),
  recharge: loop(-27, 2), hot_launch: weapon(-21), overdrive: weapon(-20),
  launcher_draw: { bus: "sfx", level: -24, priority: 2 },
  // The lightning gun: its bolts at the shot's level, Thunderbolt and Thunderclap heavier; heals and support under them.
  arc_stream: weapon(-20), chain_lightning: weapon(-15), arc_draw: { bus: "sfx", level: -24, priority: 2 },
  arc_charge: loop(-24, 4), arc_siphon: loop(-22, 4), thunderbolt: weapon(-14), thunderclap: weapon(-15),
  static_burst: weapon(-18), lightning_rod: weapon(-20), ground_out: weapon(-20), arc_mend: weapon(-20), trickle: weapon(-22),
  cell_dump: weapon(-19), jump_start: weapon(-18),
  fortify: weapon(-20), power_share: weapon(-20),
  // Hit confirms sit near the shot at the target's distance; crits, interrupts and kills a step above a plain hit.
  interrupt: impact(-14), burn_tick: impact(-22), impact_machine: impact(-16), impact_crit: impact(-13),
  machine_defeat: impact(-14),
  // A blow taken on the suit's shield, in the head: it comes all through a fight, so a subtle shimmer far under the
  // blow's own sound at the machine (`TAKEN`).
  shield_hit: impact(-28),
  // Windups are the telegraph's audio twin: above the shot, so they cut through a fight and the music.
  drone_windup: machine(-14), drone_lunge: machine(-15), sprayer_windup: machine(-14), sprayer_spray: machine(-16),
  cutter_windup: machine(-13), cutter_sweep: machine(-15),
  // Welders come three or four at once, so each sits under a drone; the Loader is a room's heavy, and Old Hoist the
  // loudest machine in the station. Its klaxon calls the swarm and its fall ends the fight, so both keep a machine's
  // priority, and the klaxon dips the music.
  welder_windup: machine(-16), welder_lunge: machine(-17), welder_defeat: impact(-16),
  loader_windup: machine(-13), loader_slam: machine(-13), loader_charge: machine(-14), loader_defeat: impact(-12),
  hoist_windup: machine(-12), hoist_sweep: machine(-13), hoist_slam: machine(-11),
  // The Faraday ladder's own pairs: Magpie's burst (a drone's level), Shears' lunge and Old Hoist's magnet lash.
  magpie_windup: machine(-14), magpie_burst: machine(-15), cutter_spool: machine(-13), cutter_lunge: machine(-15),
  hoist_magnet: machine(-12), hoist_lash: machine(-13),
  hoist_defeat: { bus: "sfx", level: -10, priority: 3 },
  // The machines' auto attacks: the steady pressure between telegraphs, every 1.5–2.4 s a machine, so each sits 3–5 dB
  // under its own windup and well under the player's shot; the heavies' blows a step above the small machines'.
  auto_jab: impact(-19), auto_squirt: impact(-20), auto_snip: impact(-19), auto_spatter: impact(-20),
  auto_shove: impact(-17), auto_swing: impact(-16),
  // A machine's idle hum, near the player: felt more than heard, the first stolen.
  machine_idle: loop(-30, 0),

  player_defeat: { ...ui(-19), duck: true }, respawn: ui(-21), quest_accept: ui(-20), quest_progress: ui(-24),
  quest_complete: ui(-17), level_up: { ...ui(-17), duck: true }, ability_unlock: ui(-18), loot_open: ui(-26),
  loot_take: ui(-27), equip: ui(-25), ui_click: ui(-32), ui_deny: ui(-25), ui_open: ui(-28), ui_close: ui(-29),
  // Foley: footsteps are felt, not heard (priority 0, the first stolen); a legged machine's tread is heard, under its blows.
  // On open ground the step is in dust, and a jump's landing is a thud the feet feel.
  footstep_deck: { bus: "sfx", level: -33, priority: 0 }, machine_step: { bus: "sfx", level: -24, priority: 0 },
  footstep_dust: { bus: "sfx", level: -31, priority: 0 }, land_dust: impact(-20),
  // The ship. The cabin's hum is the engine idling; helm and flight path loops
  // whose gains and rates follow the flight every frame (flight), so their levels are each one's loudest.
  ship_board: ship(-18), dock: ship(-18),
  engine_loop: loop(-24, 3), thrust_loop: loop(-22, 3), speed_rush: loop(-26, 3),
  warp_loop: loop(-24, 3),
  flyby: ship(-17), ship_collide: { bus: "sfx", level: -13, priority: 3 }, airbrake: ship(-22),
  warp_engage: { ...ship(-15), duck: true }, warp_drop: ship(-16),
  discovery: { ...ui(-19), duck: true },
  // Music sits under the game: the stations' and the wings' tracks at the hub's level, the cabin's and the helm's a step
  // up because there is less else to hear there; the menu's anthem stands in front, with nothing under it but the
  // clicks. Stingers ride the music bus, over the tracks.
  music_menu_anthem: track(-20),
  music_station_hub: track(-28), music_station_piano: track(-28), music_wing_curious: track(-28), music_wing_tense: track(-28),
  music_cabin_felt: track(-27), music_cabin_dream: track(-27),
  music_helm_journey: track(-26), music_helm_drift: track(-26), music_helm_anthem: track(-26),
  sting_fight_start: { bus: "music", level: -20, priority: 2 },

  pulse_rounds: { bus: "sfx", level: -21, priority: 1 }, pulse_hit: { bus: "sfx", level: -23, priority: 1 },
  pulse_tail: { bus: "sfx", level: -25, priority: 1 },
  power_burst: weapon(-16), raking_fire: weapon(-15), blinding_burst: weapon(-15),
  discharge: weapon(-16),
  // The buffs: a cue as they start, and Overclock's hum under the pulses while it lasts.
  overclock_up: weapon(-19), redline: weapon(-18),
  overclock_loop: loop(-31, 2),
  // A blinded machine crackles where it stands, at a machine's priority: it is the fight's state.
  disoriented_loop: loop(-28, 3),
  // The Surge pips tick softly.
  surge_tick: ui(-29),
  weapon_holster: { bus: "sfx", level: -27, priority: 2 }, smg_draw: { bus: "sfx", level: -24, priority: 2 },
  cannon_draw: { bus: "sfx", level: -24, priority: 2 },
  // The beam: the transporter shimmer is the moment you leave or arrive.
  warp_bloom: ship(-18),
  // A consumable's use is the player's own act; a sale a soft confirm, a purchase (credits spent) a step over it.
  consumable_use: ship(-25), food_sip: ship(-27), vendor_coin: ui(-24), purchase: ui(-23),
  // Mining at the helm (space/index.ts plays them): the gun runs six bolts a second, so it sits under the hand cannon
  // like the pulse does (priority 1: a stream never steals a hit or a break); a bite under it, the burst a step over
  // the gun, the scoop a soft clink, the sale the one cheerful UI cue of the loop.
  ship_gun: { bus: "sfx", level: -23, priority: 1 }, bolt_rock: impact(-22), rock_break: impact(-16),
  ore_scoop: { bus: "sfx", level: -27, priority: 1 }, hold_sold: { ...ui(-19), duck: true },
  // Rock Cracker, the cabin's arcade wheel: the lever and the drill's bite a step under the rock's crack; the wheel's
  // tick comes up to 15 a second, so it sits near the console's click and never steals a voice that matters; the
  // jackpot is the one milestone, and dips the music.
  arcade_lever: ship(-21), arcade_tick: { bus: "sfx", level: -30, priority: 1 }, arcade_drill: impact(-19),
  arcade_jackpot: { ...ui(-17), duck: true },
  // Fight at the helm (space/combat.ts plays them): an enemy's gun a step over ours (it is the threat, and it fires
  // slower); a hit on your own Shields rings in the head, soft under the guns, since it comes
  // all through a fight (`TAKEN`); the kill the loudest of the loop.
  enemy_gun: { bus: "sfx", level: -21, priority: 1 }, ship_shield_hit: impact(-26),
  enemy_explode: impact(-14),
  // The cabin's pets (view/pet.ts plays them where each stands): gentle, under the cabin's music; a bark or a bay the
  // loudest of them, still a step under a UI milestone; the purr low and close.
  dog_bark: { bus: "sfx", level: -22, priority: 2 }, dog_snuffle: { bus: "sfx", level: -26, priority: 2 },
  dog_yip: { bus: "sfx", level: -25, priority: 2 }, dog_bay: { bus: "sfx", level: -23, priority: 2 },
  dog_bichon_yap: { bus: "sfx", level: -23, priority: 2 }, dog_bichon_yip: { bus: "sfx", level: -25, priority: 2 },
  cat_meow: { bus: "sfx", level: -24, priority: 2 }, cat_purr: loop(-27, 2),
  // Race (space/race.ts plays them, in the head): the start beep and each gate's chime clear over the flight loops
  // without reaching a milestone; the finish's fanfare is one, and dips the music.
  race_start: ui(-21), race_gate: ui(-22), race_finish: { ...ui(-17), duck: true },
  // Rounds in flight (`TRAVEL`) pass under the shots; at the helm a bolt zipping past the eye and a missile's hiss are
  // heard as the threats they are. Another player's suit struck sits under your own hits on a machine.
  travel_plasma: travel(-27), travel_shell: travel(-26),
  bolt_flyby: { bus: "sfx", level: -22, priority: 1 }, missile_loop: loop(-24, 1), shield_impact: impact(-22),
  // A punch on the training bag: soft, under a machine's casing.
  bag_thump: impact(-18),
} as const satisfies Record<CueId, Mix>;
/** A file's cue: its name without a take's `-<n>`. */
export const cueOfFile = (name: string): CueId => name.replace(/-\d+$/, "") as CueId;
/** A music track streams from its own file; every other cue ships in the cue bank, decoded as it is needed. */
export function streams(name: string): boolean {
  const mix: Mix = MIX[cueOfFile(name)];
  return !!mix.sustained && mix.bus === "music";
}
/** Every cue file but the music, end to end in one file (one request, and one entry in the asset store). */
export const CUE_BANK = "audio/cues.bin";
/** Where each cue file sits in the bank, and what the build measured of it, by file name. */
export const CUE_INDEX = "audio/cues.json";
/**
 * One cue file in the bank: its bytes (`at`, `bytes`, a whole Opus file), its loudness as `Mix.level` measures it
 * (linear RMS), and the seconds into it its noise arrives (`TIMING`; 0 for a loop).
 */
export interface CueEntry { at: number; bytes: number; level: number; arrival: number }
/**
 * Landing a sound on its moment. A one-shot's noise arrives where its 5 ms envelope first comes within `belowDb` of
 * its loudest (measured by the build from the shipped file, so a regenerated cue lands as well: a shot's crack, a
 * lunge's thump after its whoosh, a latch after its slide). It is started that much ahead of the moment; a moment too
 * near for that cuts its lead-in instead, never the last `attackS` of its rise (the attack gate's 15 ms), and fades it
 * in over `fadeInS` so the cut never clicks.
 */
export const TIMING = { envelopeMs: 5, belowDb: -6, attackS: 0.015, fadeInS: 0.004 } as const;
/** Stable recording identities, independent of the locations that share them. */
export const MUSIC_TRACKS = registerWords("music track titles", "name", {
  music_menu_anthem: "Frontier",
  music_station_hub: "Lights in the Harbour",
  music_station_piano: "Faraday",
  music_wing_curious: "Curious Machines",
  music_wing_tense: "Works in Motion",
  music_cabin_felt: "Close to Home",
  music_cabin_dream: "Quiet Windows",
  music_helm_journey: "The Long Way",
  music_helm_drift: "Drifting Lights",
  music_helm_anthem: "Under One Sky",
} as const satisfies Partial<Record<CueId, string>>, tracks => Object.values(tracks));
export type MusicTrack = keyof typeof MUSIC_TRACKS;
export type MusicArea = "MENU" | "FARADAY" | "ELLIS" | "GANTRY" | "MOON" | "HIGHPORT" | "MARS" | "VENUS" | "CERES" | "SUN" | "SUNDOWN";
export const PLAYLISTS: Readonly<Record<MusicArea, readonly MusicTrack[]>> = {
  MENU: ["music_menu_anthem"],
  FARADAY: ["music_station_piano", "music_station_hub"],
  ELLIS: ["music_cabin_felt", "music_station_hub"],
  GANTRY: ["music_wing_curious", "music_wing_tense"],
  MOON: ["music_helm_drift", "music_cabin_dream"],
  HIGHPORT: ["music_cabin_dream", "music_cabin_felt"],
  MARS: ["music_helm_journey", "music_wing_tense"],
  VENUS: ["music_helm_anthem", "music_cabin_dream"],
  CERES: ["music_wing_tense", "music_helm_drift"],
  SUN: ["music_wing_curious", "music_helm_journey"],
  // A bar's piano: the two piano recordings, heard from the approach as from the floor.
  SUNDOWN: ["music_station_piano", "music_cabin_felt"],
};
export type Acoustic = { seconds: number; sendDb: number };
/** Each room's reverb (content/zones/*: presentation.acoustics) and the ship cabin's. */
export const ACOUSTICS: Readonly<Record<RoomId, Acoustic> & { CABIN: Acoustic }> = {
  ...Object.fromEntries(Object.values(CONTENT.zones).flatMap(zone => Object.entries(zone.presentation.acoustics))),
  CABIN: { seconds: 0.5, sendDb: -21 },
};
/**
 * A legged machine's footfall, by its rig: the machine step's takes, pitched (rate) and set (dB, over its mix level) to
 * its size, heard where it treads. Wheels, tracks and fans make none.
 */
export const MACHINE_STEPS: Readonly<Partial<Record<string, { rate: number; gainDb: number }>>> = {
  WALKER: { rate: 1, gainDb: 0 }, CRANE: { rate: 0.85, gainDb: 3 },
};
