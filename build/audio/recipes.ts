import { CONTENT } from "../../src/shared/content";

export const CUE_IDS = [
  "fire", "charge_loop", "charge_release", "disruptor", "interrupt", "explosive", "incendiary", "burn_tick",
  "impact_machine", "impact_crit", "machine_defeat", "drone_windup", "drone_lunge", "sprayer_windup", "sprayer_spray",
  "cutter_windup", "cutter_sweep", "welder_windup", "welder_lunge", "welder_defeat", "loader_windup", "loader_slam",
  "loader_charge", "loader_defeat", "hoist_windup", "hoist_sweep", "hoist_slam", "hoist_defeat", "shield_hit", "player_defeat", "respawn", "quest_accept",
  "quest_progress", "quest_complete", "level_up", "ability_unlock", "loot_open", "loot_take", "equip", "ui_click",
  "ui_deny", "footstep_deck", "footstep_dust", "land_dust", "machine_step", "ship_board", "engine_loop", "dock",
  "music_menu_anthem", "music_station_hub", "music_station_piano", "music_wing_curious", "music_wing_tense", "music_cabin_felt", "music_cabin_dream",
  "music_helm_journey", "music_helm_drift", "music_helm_anthem", "sting_fight_start",
  "pulse_rounds", "pulse_hit", "pulse_tail", "power_burst", "discharge",
  "overclock_up", "overclock_loop", "raking_fire", "blinding_burst", "disoriented_loop", "redline",
  "surge_tick", "weapon_holster", "smg_draw", "cannon_draw",
  "warp_bloom",
  "consumable_use", "food_sip", "vendor_coin", "purchase",
  "auto_jab", "auto_squirt", "auto_snip", "auto_spatter", "auto_shove", "auto_swing", "machine_idle",
  "ui_open", "ui_close", "discovery",
  "thrust_loop", "speed_rush", "warp_loop", "flyby", "ship_collide", "airbrake",
  "warp_engage", "warp_drop",
  "magpie_windup", "magpie_burst", "cutter_spool", "cutter_lunge", "hoist_magnet", "hoist_lash",
  "ship_gun", "bolt_rock", "rock_break", "ore_scoop", "hold_sold",
  "arcade_lever", "arcade_tick", "arcade_drill", "arcade_jackpot",
  "enemy_gun", "ship_shield_hit", "enemy_explode",
  "dog_bark", "dog_snuffle", "dog_yip", "dog_bay", "dog_bichon_yap", "dog_bichon_yip", "cat_meow", "cat_purr",
  "race_start", "race_gate", "race_finish",
  "travel_plasma", "travel_shell", "bolt_flyby", "missile_loop", "shield_impact",
  "bag_thump",
  "rocket_fire", "cryo_rocket", "heavy_warhead", "cryo_burst", "phase_shift", "stasis",
  "isolation_field", "recharge", "hot_launch", "overdrive", "launcher_draw", "rocket_charge",
  "arc_stream", "chain_lightning", "arc_draw", "arc_charge", "arc_siphon", "thunderbolt", "thunderclap",
  "static_burst", "lightning_rod", "ground_out", "arc_mend", "trickle",
  "cell_dump", "jump_start", "fortify", "power_share",
] as const;

export type CueId = (typeof CUE_IDS)[number];

export interface AudioRecipe {
  cue: CueId; bus: "sfx" | "ui" | "music"; mono: boolean;
  /** The caption and length asked for; `init` makes it audio-to-audio: the model starts from that master (repo path),
 * noised to `noise` (σmax, 0.01–1: the higher, the less of it survives). */
  generate: { prompt: string; seconds: number; init?: { master: string; noise: number } };
  master: string;
  /** Further picked seeds of the same prompt, rendered through the same recipe as `<cue>-2`, `<cue>-3`… (the
 * footstep's four variations). */
  variants?: readonly string[];
  trimOnset?: { thresholdDbfs: number; preRollMs: number };
  length?: { seconds: number; fadeOutMs: number };
  loop?: { start: number; end: number; crossfadeMs: number };
  shapeOnset?: { firstMs: number; gainDb: number };
  layers?: readonly { master: string; gainDb: number; offsetMs: number; pitchCents: number }[];
  /** A UI chime heard in sequence with others: checked against `KEY` by the "in key" gate. */
  tonal?: true;
  /** A one-shot's transposition (cents, at most `KEY.maxShiftCents` either way): the master is resampled by it before
 * anything else. A tonal chime's lands it in `KEY`, found per candidate like the loop points; the recipe holds the
 * master's. */
  pitchCents?: number;
  /** A layer meant to be felt under the mix (a rumble) rather than heard: the audibility gate (build/audio/metrics.ts
 * `AUDIBLE`) measures it and does not bind it. */
  sub?: true;
  peakDbfs: -3 | -1;
}

/** The five sound classes; the class RMS gate compares within a class. */
export type SoundClass = "shots" | "impacts" | "machines" | "ui" | "music";
/** Which gate rows bind the cue beyond "All". */
type GateKind = "transient" | "windup" | "loop" | "plain";

/** How a loop's points are found for a master: where the texture after the seam best matches the texture after the
 * start. Recipes hold the points this found for the committed master. */
export type LoopRule = { kind: "sfx"; minS: number; crossfadeMs: number };

/** Each machine's nominal telegraph windup (an attack's own is rules.ts `windupMs`). The windup cue is
 * conformed to exactly this length so it releases with `action_end`. A cue shared by two attacks is conformed between
 * their windups, and the client's rate fit (0.75–1.35×) lands it on each: the Loader's SLAM (850 ms) and CHARGE
 * (1150 ms), Old Hoist's HOOK (1150 ms) and QUAKE (1350 ms). */
const WINDUP_MS = { drone: 800, sprayer: 850, cutter: 1150, welder: 800, loader: 1000, hoist: 1250 } as const;

const TRIM = { thresholdDbfs: -40, preRollMs: 2 } as const;
/** The most onset shaping a shot or impact may take: a boost of at most 9 dB fading to 0 dB over at most the
 * first 50 ms. The generated shots rise to their first crack within 10–25 ms but peak again up to 100 ms later, so a
 * 15 ms span could not reach the crack. Candidates are measured with the least boost inside this limit that meets the
 * attack gate. */
export const ONSET_SHAPE_LIMIT = { firstMs: 50, gainDb: 9 } as const;
/** The key the UI's sequenced chimes share: D major. `pitchClasses` count from C. A
 * transposed chime lands where `landing` weighs most: the tonic triad (D, F♯, A), then the pentatonic's E and B, then
 * the scale's G and C♯; a correction under `minShiftCents` is not made. A tonal take passes when `minShare` of its
 * pitched energy sits on the scale, tuned within `maxDetuneCents` of A = 440 Hz. */
export const KEY = {
  name: "D major", pitchClasses: [2, 4, 6, 7, 9, 11, 1], minShare: .8, maxDetuneCents: 20, minShiftCents: 6, maxShiftCents: 300,
  landing: { 2: 1, 6: 1, 9: 1, 4: .85, 11: .85, 7: .6, 1: .6 } as Readonly<Record<number, number>>,
} as const;
/** SA3's text encoder reads 256 tokens and drops the rest: a prompt stays under this many characters. */
const MAX_PROMPT_CHARS = 1000;

const master = (cue: string) => `assets/audio/${cue}.flac`;
/** SFX are generated 1.5× their used length, at least 1 s: the model always composes an ending. */
const sfxSeconds = (usedS: number) => Math.max(1, Math.ceil(usedS * 15) / 10);

interface Entry { recipe: AudioRecipe; cls: SoundClass; gate: GateKind; loopRule?: LoopRule }
const entries: Entry[] = [];

/** A one-shot SFX/UI cue: trimmed to its onset, conformed to its used length with a fade. */
function oneShot(cue: CueId, cls: SoundClass, gate: GateKind, bus: "sfx" | "ui", usedS: number, fadeOutMs: number,
  prompt: string, extra: Partial<AudioRecipe> = {}): void {
  entries.push({ cls, gate, recipe: {
    cue, bus, mono: true, generate: { prompt, seconds: sfxSeconds(usedS) }, master: master(cue),
    trimOnset: TRIM, length: { seconds: usedS, fadeOutMs }, peakDbfs: -3, ...extra,
  } });
}

/** A rising cue conformed to its windup; the 20 ms fade only avoids a click, because the attack cue follows at
 * release. `generateFactor` is the usual 1.5× unless the takes showed otherwise: the model can peak about 60 % of the way
 * through a generation and then compose its ending, so a longer generation keeps the rise going at release. */
function rising(cue: CueId, cls: SoundClass, usedS: number, prompt: string, generateFactor = 1.5, extra: Partial<AudioRecipe> = {}): void {
  oneShot(cue, cls, "windup", "sfx", usedS, 20, prompt,
    { generate: { prompt, seconds: Math.max(1, Math.ceil(usedS * generateFactor * 10) / 10) }, ...extra });
}

function sfxLoop(cue: CueId, cls: SoundClass, bus: "sfx" | "ui", generateS: number, rule: LoopRule & { kind: "sfx" },
  loop: { start: number; end: number }, prompt: string, extra: Partial<AudioRecipe> = {}): void {
  entries.push({ cls, gate: "loop", loopRule: rule, recipe: {
    cue, bus, mono: true, generate: { prompt, seconds: generateS }, master: master(cue),
    loop: { ...loop, crossfadeMs: rule.crossfadeMs }, peakDbfs: -3, ...extra,
  } });
}

/** The extra a sequenced UI chime's recipe takes: gated on `KEY`, transposed onto it. */
const TONAL = { tonal: true } as const;

const HUM = { sub: true } as const;

/** Music: stereo, played whole (src/client/audio.ts `PLAYLISTS`), so a track keeps the ending the model composed. */
function music(cue: CueId, generate: AudioRecipe["generate"], rest: Partial<AudioRecipe> = {}): void {
  entries.push({ cls: "music", gate: "plain", recipe: {
    cue, bus: "music", mono: false, generate, master: master(cue), peakDbfs: -1, ...rest,
  } });
}

// The launcher's cues are generated, warm analog pressure and cold: launches thump and roar, the frost cues ring glassy,
// its control and buff cues clamp and surge. It holsters with the shared weapon_holster.
oneShot("rocket_fire", "shots", "transient", "sfx", .85, 160,
  "rocket launcher firing, sci-fi, rocket, launch, synth bass, bass hit, thump, whoosh, roar, analog, punchy, close-mic, dry, an instant deep pneumatic bass thump as a rocket leaves the tube with a short warm roaring whoosh",
  { shapeOnset: { firstMs: 20, gainDb: 1 } });
oneShot("cryo_rocket", "shots", "transient", "sfx", .75, 160,
  "cryo rocket launch, sci-fi, rocket, launch, synth bass, bass hit, ice, frost, crystalline, hiss, punchy, close-mic, dry, an instant deep bass thump of a rocket launching with a cold crystalline icy hiss trailing after it",
  { shapeOnset: { firstMs: 50, gainDb: 9 } });
oneShot("heavy_warhead", "shots", "transient", "sfx", 1.2, 260,
  "heavy warhead launch, sci-fi, rocket, launch, sub-bass, boom, rumble, roar, heavy, analog, close-mic, dry, an instant huge deep bass boom of a heavy rocket launching with a long low roaring rumble",
  { shapeOnset: { firstMs: 50, gainDb: 4 } });
oneShot("cryo_burst", "impacts", "plain", "sfx", .9, 240,
  "ice burst, sci-fi, frost, ice, crystalline, shatter, glassy, ring, cold, close-mic, dry, a sharp burst of ice cracking outward with a glassy crystalline ring fading cold");
oneShot("phase_shift", "ui", "plain", "sfx", .65, 180,
  "teleport blink, sci-fi, teleport, whoosh, suction, warp, pop, warm, analog synth, close-mic, dry, a quick warm electronic suction whoosh ending in a soft round pop");
oneShot("stasis", "ui", "plain", "sfx", .85, 250,
  "stasis lock, sci-fi, freeze, clamp, glassy, chime, hum, cold, low, close-mic, dry, a heavy electric clamp locking shut with a low cold glassy chime humming on");
oneShot("isolation_field", "ui", "plain", "sfx", 1.1, 300,
  "force field closing, sci-fi, shield, force field, hum, resonant, warm, bubble, close-mic, dry, a warm resonant force field bubble humming shut with a soft deep thrum");
sfxLoop("recharge", "machines", "sfx", 5, { kind: "sfx", minS: 2, crossfadeMs: 100 }, { start: .25, end: 3.3331 },
  "power recharge hum, sci-fi, transformer, hum, pulse, warm, steady, loop, analog, close-mic, dry, a soft steady transformer hum with a slow warm electric pulse, running on and on");
oneShot("hot_launch", "ui", "plain", "sfx", .55, 120,
  "ignition armed, sci-fi, ignition, whoomph, roar, latch, clunk, loud, hot, close-mic, dry, a heavy latch clunking shut and a loud hot roaring ignition whoomph");
oneShot("overdrive", "ui", "plain", "sfx", .9, 200,
  "overdrive engaged, sci-fi, power surge, contactor, clunk, rising, hum, heavy, analog, close-mic, dry, a heavy contactor clunking closed and a low analog power surge rising into a strong hum");
oneShot("launcher_draw", "ui", "plain", "sfx", .65, 140,
  "heavy launcher shouldered, sci-fi, gun, latch, clunk, heavy, metal, loud, hum, close-mic, dry, a heavy steel tube swung up with a loud solid clunk, a steel latch locking and a short power hum");
rising("rocket_charge", "shots", 2.5,
  "rocket chamber charging, sci-fi, pressure, rising, hiss, hum, analog, warm, close-mic, dry, a rocket chamber building pressure, a low warm analog hum rising higher with a growing hiss", 1.5);
// The lightning gun's cues are generated, warm analog electricity: arcs and bolts crack and buzz, charges (heals)
// rise and settle, the support cues hum and swell.
oneShot("arc_stream", "shots", "transient", "sfx", .4, 100,
  "electric arc blaster shot, sci-fi, lightning, synth bass, bass hit, zap, crackle, buzz, electronic, punchy, short, close-mic, dry, an instant deep electric bass thump with a bright crackling arc zap on top",
  { shapeOnset: { firstMs: 30, gainDb: 4 } });
oneShot("chain_lightning", "shots", "transient", "sfx", .9, 220,
  "chain lightning, sci-fi, lightning, electric, crack, crackle, zap, buzz, analog, electronic, close-mic, dry, one hard electric crack followed by two quick crackling zaps jumping away, each smaller than the last",
  { shapeOnset: { firstMs: 40, gainDb: 3 } });
oneShot("arc_draw", "ui", "plain", "sfx", .6, 140,
  "lightning gun drawn, sci-fi, gun, latch, clunk, capacitor, hum, static, close-mic, dry, a solid steel latch clunk and a capacitor humming up loud with a crackle of static");
rising("arc_charge", "shots", Math.max(...Object.values(CONTENT.abilities).filter(ability => ability.kind === "CHARGED" && ability.tags?.includes("ARC")).map(ability => ability.charge)),
  "electric charge building, sci-fi, capacitor, charging, electricity, crackle, hum, rising, analog, electronic, close-mic, dry, a capacitor charging up, its electric hum rising higher and higher with crackling static growing denser", 1.5);
sfxLoop("arc_siphon", "machines", "sfx", 5, { kind: "sfx", minS: 2, crossfadeMs: 80 }, { start: .25, end: 3.9848 },
  "electric drain beam, sci-fi, beam, electricity, crackle, hum, buzz, draining, steady, loop, close-mic, dry, a steady crackling electric beam humming low and buzzing as it draws power in");
oneShot("thunderbolt", "shots", "transient", "sfx", 1.1, 260,
  "thunderbolt, sci-fi, lightning strike, thunder, crack, boom, electric, heavy, analog, close-mic, dry, one immediate huge electric crack of a lightning strike with a deep short thunder boom under it",
  { shapeOnset: { firstMs: 40, gainDb: 1 } });
oneShot("thunderclap", "impacts", "plain", "sfx", 1.2, 300,
  "thunderclap shockwave, sci-fi, thunder, electric, boom, blast, whoosh, crackle, heavy, analog, close-mic, dry, a deep thunderclap boom bursting outward with a rushing whoosh and a crackle of static");
oneShot("static_burst", "impacts", "plain", "sfx", 1, 250,
  "static burst, sci-fi, electric, pulse, crackle, shimmer, bright, warm, analog, close-mic, dry, a round pulse of electric static bursting out with a bright crackle and a warm shimmering tail");
oneShot("lightning_rod", "impacts", "plain", "sfx", .8, 200,
  "lightning rod strike, sci-fi, metal, clang, electric, buzz, hum, resonant, close-mic, dry, a metal spike clanging into place and starting to buzz with a low resonant electric hum");
oneShot("ground_out", "impacts", "plain", "sfx", .8, 220,
  "grounding discharge, sci-fi, electricity, fizzle, sizzle, drain, falling, thud, close-mic, dry, a fizzling electric charge draining away downward into the ground with a soft low thud");
oneShot("arc_mend", "ui", "plain", "sfx", .9, 250,
  "shield recharge, sci-fi, healing, energy, hum, rising, chime, warm, soft, analog synth, close-mic, dry, a warm electric hum rising quickly and settling into a soft bright chime");
oneShot("trickle", "ui", "plain", "sfx", .8, 240,
  "gentle trickle charge, sci-fi, healing, energy, sparkle, soft, warm, analog synth, blips, close-mic, dry, a soft warm electric shimmer with a few gentle falling blips like drops");
oneShot("cell_dump", "ui", "plain", "sfx", 1.2, 300,
  "power cell dump, sci-fi, electric, surge, rush, discharge, falling, whine, heavy, analog, close-mic, dry, a heavy electric surge rushing out of a power cell with a whine falling away to nothing");
oneShot("jump_start", "ui", "plain", "sfx", 1.4, 350,
  "defibrillator jump start, sci-fi, electric, capacitor, whine, thump, zap, revive, close-mic, dry, a capacitor whining up high then one heavy electric thump and zap, then a soft rising hum");
oneShot("fortify", "ui", "plain", "sfx", 1.2, 320,
  "overcharge, sci-fi, power up, electric, swell, hum, bright, warm, analog synth, close-mic, dry, a bright electric swell rising into a strong warm humming tone");
oneShot("power_share", "ui", "plain", "sfx", 1, 260,
  "power transfer, sci-fi, electric, flow, hum, rising, warm, pulse, analog synth, close-mic, dry, a warm electric hum flowing upward with quick soft pulses");

oneShot("fire", "shots", "transient", "sfx", .6, 120,
  "laser blaster shot, sci-fi, blaster, laser, synth bass, bass hit, dubstep, wobble, electronic, punchy, short, close-mic, dry, an instant deep synth bass hit with a short growling electronic wobble and a low laser zap",
  { shapeOnset: { firstMs: 40, gainDb: 3 } });
// A rising charge, not a loop: the charge always lasts as long as the Charged abilities that play it (those that spend no
// Energy: client/audio.ts startCast), so the cue is conformed to it like a windup
// and tells the player by ear when the shot is ready. Asked for as a steady loop, all four seeds crescendoed anyway.
// 2×: at 3 s all four takes had peaked by 1.8 s and were decaying at release (0/4); at 4 s, 2/4 still rise at 2 s.
// "Rising steadily … growing dubstep wobble" peaks early (1/6 rising at release); "higher and higher" rises (2/6).
rising("charge_loop", "shots", Math.max(...Object.values(CONTENT.abilities).filter(ability => ability.kind === "CHARGED" && !ability.costs.some(cost => cost.resource === "ENERGY")).map(ability => ability.charge)),
  "energy weapon charging, sci-fi, charge up, synth bass, growl, wobble, rising, electronic, close-mic, dry, a deep electronic energy weapon charging up, its low growling synth bass rising higher and higher with a wobble getting faster", 2);
// Wordings asking for a drop, a punch or a massive hit pass 1 of 36 takes (swelling past the attack gate or
// clipping); disruptor's glitchy wobble with a growling tail holds (3/8).
oneShot("charge_release", "shots", "transient", "sfx", 1, 200,
  "charged blaster release, sci-fi, electronic impact, hard synth bass, dubstep growl, close, dry, immediate, one charged sci-fi blaster firing an immediate hard bass impact with a brief dubstep growl",
  { generate: {
    prompt: "charged blaster release, sci-fi, electronic impact, hard synth bass, dubstep growl, close, dry, immediate, one charged sci-fi blaster firing an immediate hard bass impact with a brief dubstep growl",
    seconds: 1.5,
  } });
oneShot("disruptor", "shots", "transient", "sfx", .7, 150,
  "One immediate deep electronic impact, a sci-fi disruptor firing a short synth bass thump with a gritty glitch buzz.");
// Seeds 1–8 (1/4 passed; an "instant hard bang at full force" rewording clipped on all four, so this wording got 4 more).
oneShot("explosive", "shots", "transient", "sfx", 1.2, 300,
  "explosive round blast, explosion, detonation, metal, debris, impact, indoor, short, a small explosive round detonating against a metal robot in one sharp blast with scattering metal debris", { shapeOnset: { firstMs: 20, gainDb: 1 } });
// A pop is the clickiest shot (centroid 7.2 kHz, 110 ms body) and sits 3.3 dB under the shots' median with no lift its
// onset allows; a bass thud holds both.
oneShot("incendiary", "shots", "transient", "sfx", .8, 200,
  "incendiary round impact, sci-fi, synth bass, thud, fire, flame, flare, electronic, close-mic, dry, an instant deep synth bass thud bursting into a short hissing flare of flame");

// Impacts: what the shots and the machines hit.
oneShot("interrupt", "impacts", "transient", "sfx", .8, 200,
  "electric disruptor pulse, electricity, static, snap, zap, machine, motor, metallic, close-mic, dry, one sharp static snap on a machine as its whining motor cuts off abruptly", { shapeOnset: { firstMs: 20, gainDb: 1 } });
oneShot("burn_tick", "impacts", "transient", "sfx", .4, 120,
  "flame flare, fire, crackle, pop, sizzle, hot metal, short, close-mic, dry, one instant sharp crackling pop of flame on hot metal and a brief sizzle");
// A metal clank is the clickiest hit beside the synth shots (centroid 5.7 kHz, 80 ms body); the energy thud keeps the
// metal casing. The crit keeps its crunch: its centroid (1.7 kHz) is under every shot's, all body, no click.
oneShot("impact_machine", "impacts", "transient", "sfx", .6, 150,
  "energy bolt impact, sci-fi, synth bass, thud, electric, crackle, metal, robot, punchy, close-mic, dry, an instant deep punchy synth bass thud on a metal machine casing with a short electric crackle");
oneShot("impact_crit", "impacts", "transient", "sfx", .8, 200,
  "heavy armour impact, impact, metal, clank, crunch, ping, armour, close-mic, dry, one hard crunching clank of a heavy round on thick armoured metal with a bright ringing ping");
// An open prompt composes sparks before the break (lead 100–1100 ms) and "loud … at full force" clips (0/8), so this
// one asks for the crack first without asking for loudness.
oneShot("machine_defeat", "impacts", "transient", "sfx", 1.5, 400,
  "robot destroyed, robot, sparks, crack, metal debris, clatter, motor, power down, indoor, close-mic, a sudden short crack of shorting sparks, then metal parts clattering down and a motor whining to a stop", { shapeOnset: { firstMs: 50, gainDb: 5 } });

oneShot("shield_hit", "impacts", "plain", "sfx", .35, 120,
  "energy shield shimmer, sci-fi, force field, shimmer, soft, airy, subtle, brief, close-mic, dry, a subtle brief soft airy shimmer of a spacesuit's energy shield");
// Another player's suit struck, heard where they stand: the bubble itself zapped, so the ear tells a suit's blow from a
// machine's casing (impact_machine) across a fight.
oneShot("shield_impact", "impacts", "plain", "sfx", .4, 120,
  "energy shield hit, sci-fi, force field, zap, impact, electric, glassy, close-mic, a bolt striking a spacesuit's energy shield with a short soft electric zap");
// A blow on Mara's training bag (src/client/view/training.ts), heard on every punch of the first lesson: padded
// canvas, not a machine's casing, so soft, round and short.
oneShot("bag_thump", "impacts", "plain", "sfx", .4, 150,
  "punching bag hit, punch, thud, thump, leather, canvas, padded, soft, boxing, close-mic, dry, one soft deep thump of a fist landing on a heavy leather punching bag");
// Rounds in flight (src/client/audio.ts `TRAVEL`): a slow or visible round carried from the muzzle to where it lands,
// quiet under the shots and faded as it lands: the plasma rounds (Charged Shot, Power Burst), the Explosive Shot's
// lobbed shell, the Disruptor's arc. In space a bolt zips past the eye, and a missile hisses on its way.
oneShot("travel_plasma", "machines", "plain", "sfx", .6, 150,
  "plasma ball flying, sci-fi, plasma, energy, electric hum, whoosh, projectile, close-mic, a glowing ball of plasma flying through the air with a warm buzzing hum");
oneShot("travel_shell", "machines", "plain", "sfx", .6, 150,
  "shell whistle, whistle, falling, projectile, bomb, retro, close-mic, a small shell whistling through the air with a short falling whistle");
oneShot("bolt_flyby", "machines", "plain", "sfx", .5, 150,
  "laser bolt flyby, sci-fi, laser, analog synth, zip, flyby, close-mic, a laser bolt zipping past close by with one quick synth zip");
sfxLoop("missile_loop", "machines", "sfx", 5, { kind: "sfx", minS: 2, crossfadeMs: 60 }, { start: .25, end: 2.3146 },
  "rocket missile in flight, rocket, missile, rocket engine, hiss, roar, steady, loop, close-mic, a small rocket missile flying with a steady hissing roar");
const FOOTSTEP = "boot footstep on metal, footstep, boot, metal deck, clank, muted, soft, indoor, close-mic, dry, a single boot footstep on a metal deck plate with a soft muted clank";
// Existing approved variations remain separate masters; future proposals are generated one at a time.
oneShot("footstep_deck", "impacts", "transient", "sfx", .35, 80, FOOTSTEP,
  { generate: { prompt: FOOTSTEP, seconds: sfxSeconds(.35) }, variants: [2, 3, 4].map(i => master(`footstep_deck-${i}`)) });
// A legged machine's tread (Old Hoist, the Heavy Loader): a heavy steel foot set down on a deck plate, a low thud with a
// clank of its joints, four takes like the captain's step. Of 48 seeds seven passed alone; the four picked are the
// lowest and punchiest that pass together under one onset shaping (centroid 1.9–2.6 kHz, 83–90 % under 150 Hz).
const MACHINE_STEP = "heavy robot footstep, robot, mech, footstep, stomp, heavy, metal, steel deck, thud, clank, servo, hydraulic, low, indoor, close-mic, dry, a single heavy metal robot foot stomping down on a steel deck plate with a deep thud and a short clank of its joints";
oneShot("machine_step", "impacts", "transient", "sfx", .45, 120, MACHINE_STEP,
  { variants: [2, 3, 4].map(i => master(`machine_step-${i}`)), shapeOnset: { firstMs: 40, gainDb: 5 } });
// Open ground (Tycho's regolith): the same boot in soft dry dust, heard through the suit, four takes like the deck's;
// and both boots coming down from a jump, one deep thud with the grit it throws. A step in dust is a dull press, never
// a deck's sharp clank, so it is gated as a plain sound, not as a transient.
const FOOTSTEP_DUST = "soft footstep on dirt, footstep, boot, dirt, soft ground, sand, thud, thump, muffled, dull, low, bass, close-mic, dry, a single heavy boot stepping down on soft packed dirt with a dull low thud and a faint crunch";
oneShot("footstep_dust", "impacts", "plain", "sfx", .35, 80, FOOTSTEP_DUST,
  { generate: { prompt: FOOTSTEP_DUST, seconds: sfxSeconds(.35) }, variants: [2, 3, 4].map(i => master(`footstep_dust-${i}`)) });
oneShot("land_dust", "impacts", "plain", "sfx", .6, 200,
  "landing thud in sand, thud, thump, landing, jump, boots, sand, dust, heavy, deep, muffled, close-mic, dry, two boots landing hard in soft dry sand with one deep muffled thud and a short hiss of scattered grit");

// Machines: the enemies' telegraphs and attacks (1950s robots with character). A
// telegraph is read first: its windup rises to the release. "Rising faster and higher" (or "higher and higher") is
// the wording that keeps a take climbing at release; "rising in pitch" alone levels off, and "building up pressure"
// pulses with gaps. The 2× generations keep the rise going past the model's composed ending.
rising("drone_windup", "machines", WINDUP_MS.drone / 1000,
  "maintenance drone windup, robot, drone, servo, whine, theremin, analog synth, rising, cartoon, retro, indoor, close-mic, dry, a small hovering 1950s maintenance drone's electric servo whine rising faster and higher with a little warbling synth tone climbing with it", 2);
oneShot("drone_lunge", "machines", "plain", "sfx", .5, 120,
  "drone lunge, robot, drone, whoosh, metal, thump, servo, chirp, punchy, indoor, close-mic, dry, a quick sharp whoosh into a hard metal thump with a bright little servo chirp");
rising("sprayer_windup", "machines", WINDUP_MS.sprayer / 1000,
  "pump motor revving, robot, pump, motor, whine, bubbling, gurgle, pressure, rising, cartoon, indoor, close-mic, dry, a 1950s irrigation robot's pump motor revving faster and higher, a bubbling whine climbing steeply over a gurgling pressure build", 2);
oneShot("sprayer_spray", "machines", "plain", "sfx", 1, 250,
  "water jet spray, water, jet, spray, pneumatic, whoosh, splatter, robot, powerful, indoor, close-mic, a sudden forceful high-pressure water jet blasting from a robot nozzle with a deep pneumatic whoosh and a splatter");
rising("cutter_windup", "machines", WINDUP_MS.cutter / 1000,
  "saw blade spinning up, robot, saw, motor, whine, metallic, ringing, rising, menacing, workshop, indoor, close-mic, dry, a heavy industrial cutting robot's motor whine and ringing metallic hum rising faster and higher as its saw blade spins up", 2);
oneShot("cutter_sweep", "machines", "plain", "sfx", .9, 200,
  "saw blade swipe, saw, blade, whoosh, metallic, whirr, ringing, sharp, indoor, close-mic, dry, a heavy spinning saw blade sweeping through the air in a fast metallic whoosh with a bright ringing whirr");
// The ship: real hatch, clamp and engine weight, the helm's electronics in the engine's own hum.
oneShot("ship_board", "machines", "plain", "sfx", 2, 400,
  "cockpit hatch closing, hatch, door, hydraulic, hiss, seal, clunk, engine start, hum, spaceship, interior, close-mic, dry, a small spaceship's cockpit hatch sliding shut with a soft hydraulic hiss and a heavy airtight seal clunk, then the engine humming awake");
sfxLoop("engine_loop", "machines", "sfx", 8, { kind: "sfx", minS: 4, crossfadeMs: 250 }, { start: .25, end: 4.9987 },
  "rocket engine idle, engine, idle, hum, drone, analog synth, sawtooth, low-pass, turbine, purr, steady, loop, D, retro, cockpit, a warm analog synth drone of two detuned sawtooth oscillators with a gentle slow pulse and a smooth turbine purr underneath, one smooth unbroken drone",
  HUM);
oneShot("dock", "machines", "plain", "sfx", 2, 400,
  "spaceship docking clamp, clunk, metal, hydraulics, mechanical, power down, sci-fi, close, dry, docking clamps lock on with one heavy dull metal clunk and a long hydraulic sigh as the engine powers down");

// Flight: loops whose gains and rates follow the ship, heard from the chase camera, and the
// edges between them. Asked to run on ("steady and continuous"), a take's body runs on past its loop. The Warp drive is a
// theremin over tube organ.
sfxLoop("thrust_loop", "machines", "sfx", 8, { kind: "sfx", minS: 4, crossfadeMs: 250 }, { start: .25, end: 4.35 },
  "rocket exhaust roar, rocket, exhaust, engine, flame, roar, analog synth, bass, drone, pulse, warm, smooth, steady, loop, D, retro, a steady powerful smooth roar of rocket flame with a deep throbbing synth bass drone underneath and a soft fast pulse, running on and on");
sfxLoop("speed_rush", "machines", "sfx", 10, { kind: "sfx", minS: 4, crossfadeMs: 250 }, { start: .3319, end: 5.9277 },
  "high speed wind rush, wind, air, whoosh, rush, flutter, smooth, warm, steady, loop, flight, a smooth continuous airy whoosh with a soft warm low flutter, like wind past a streamlined canopy, running on and on");
sfxLoop("warp_loop", "machines", "sfx", 10, { kind: "sfx", minS: 4, crossfadeMs: 250 }, { start: .2869, end: 5.0754 },
  "hyperspeed warp drone, sci-fi, hyperspace, theremin, drone, tube organ, hum, vibrato, air, hypnotic, wondrous, steady, loop, D major, retro, a dreamy steady theremin-like drone with a slow warm vibrato over a deep pulsing tube organ hum and soft rushing air, running on and on");
// Asked for a doppler drop and a flutter, the whoosh came out hissy (40–55 % of its energy at 2–5 kHz); a deep,
// muffled pass keeps it warm.
oneShot("flyby", "machines", "plain", "sfx", 1.2, 300,
  "spaceship flyby, rocket, flyby, whoosh, pass by, rumble, flame, deep, muffled, round, warm, close-mic, one deep fast whoosh passing close by, a low warm rumble of rocket flame swelling and falling away like a big engine heard through a canopy");
oneShot("ship_collide", "machines", "plain", "sfx", 1.2, 300,
  "hull collision, spaceship, hull, impact, metal, clang, thud, rattle, cockpit, heavy, close-mic, one heavy hollow metal clang with a deep round thud, like a big steel drum struck once, and a brief rattle of the cabin");
oneShot("airbrake", "machines", "plain", "sfx", 1, 250,
  "air brakes deploying, spaceship, air brake, hydraulic, hiss, clunk, mechanical, whine, thrusters, retro, close-mic, a firm hydraulic hiss with a chunky mechanical clunk and a short descending whine of reverse thrusters");
oneShot("warp_engage", "machines", "plain", "sfx", 2.5, 600,
  "hyperspeed jump, sci-fi, hyperspace, whump, sweep, rising, synth pad, theremin, chord, whoosh, wondrous, D major, space-age, a deep warm synth whump and a bright shimmering upward sweep blooming into a sustained chord of glowing synth pad and theremin, rushing away");
oneShot("warp_drop", "machines", "plain", "sfx", 2, 500,
  "hyperspeed drop, sci-fi, hyperspace, sweep, falling, thump, synth pad, chord, calm, arrival, D major, retro, close-mic, a falling synth sweep gliding down onto a soft deep note with a gentle thump, then a warm settling synth pad chord");

// Mining (Mine): the ship's guns, a bolt biting a rock, the rock bursting, a fragment scooped, the
// hold sold. The gun fires about six bolts a second, so its shot is a short, light analog ray-gun pew that stays out
// of the way of itself; the scoop a tiny pluck (a handful come together, so it is in the key); the break and the sale
// pay off.
// Six a second, so the pew sits low and round: asked for a square wave from a high A, every take put half its energy
// at 2–5 kHz.
oneShot("ship_gun", "shots", "transient", "sfx", .25, 90,
  "ray gun pew, laser, zap, synth, analog, retro, sci-fi, toy, mellow, short, dry, one short soft round analog synth pew dropping in pitch");
oneShot("bolt_rock", "impacts", "plain", "sfx", .4, 120,
  "laser hitting rock, rock, stone, crack, crunch, thud, ping, crystal, gravel, impact, close-mic, dry, a hard crunchy stone crack with a deep punchy thud and a tiny bright crystalline ping, a little gravel trickling after");
// The rock's burst, the enemy's explosion and the wreck's break are long shaped sounds, not hits, so they take the
// machines' class as the Loader's and Old Hoist's falls do: among the impacts their 1–1.5 s bodies set the median
// beyond the reach of the short shot hits.
oneShot("rock_break", "machines", "plain", "sfx", 1.4, 400,
  "asteroid breaking, rock, stone, crack, rubble, gravel, crumble, debris, heavy, close-mic, dry, a deep heavy stone crack breaking into tumbling rubble and crunchy gravel");
oneShot("ore_scoop", "ui", "plain", "sfx", .35, 100,
  "ore pickup pluck, ui, pluck, kalimba, clink, crystal, gem, pickup, delicate, D, close-mic, dry, one tiny bright kalimba-like pluck with a soft crystalline clink",
  { ...TONAL, pitchCents: 8 });
oneShot("hold_sold", "ui", "plain", "ui", 1, 300,
  "reward arpeggio, vibraphone, glockenspiel, arpeggio, rising, chime, success, game, retro, D major, a bright vibraphone and glockenspiel arpeggio rising to a ringing high note");

// Rock Cracker (the cabin's arcade): a prize wheel of asteroids round a mining drill. The lever's pull sets the ring
// whirring, a peg's tick marks each rock passing the drill (up to 15 a second, so tiny and dry), the drill bites the
// chosen rock (rock_break cracks it) and the rare ship prize rises to a fanfare. The lever is foley like a crate's
// latch: among the machines or the UI's tones it sits 4–8 dB under their median. Asked for a clack then a whirr, all 16
// takes ratchet softly and land their loud clack 0.7–0.9 s in, with no lasting whirr; 1.2 s keeps the clack whole.
oneShot("arcade_lever", "ui", "plain", "sfx", 1, 250,
  "slot machine lever pull, lever, ratchet, clack, mechanical, metal, bearings, whirr, spinning, wheel, spin up, arcade, close-mic, dry, a chunky metal slot machine lever yanked down with a quick ratchet clack, then a heavy wheel spinning up on its bearings in a smooth steady whirr",
  { length: { seconds: 1.2, fadeOutMs: 200 } });
oneShot("arcade_tick", "ui", "plain", "sfx", .06, 20,
  "prize wheel tick, click, flapper, tick, plastic, wood, dry, tiny, very short, crisp, game show, close-mic, dry, one tiny dry click of a plastic flapper flicked by a peg on a spinning prize wheel");
// Asked for 1.2 s, every take whines up for about a second and bites in its last 0.1–0.4 s, where a 1.2 s cut would
// fade the bite away; 1.4 s keeps the grind.
oneShot("arcade_drill", "machines", "plain", "sfx", 1.2, 300,
  "mining drill bite, drill, electric motor, whine, spin up, rising, grinding, rock, stone, gritty, close-mic, dry, an electric mining drill motor whining as it spins up quickly, then biting into rock with a gritty grinding crunch",
  { length: { seconds: 1.4, fadeOutMs: 250 } });
oneShot("arcade_jackpot", "ui", "plain", "ui", 2.5, 400,
  "jackpot fanfare, Genre: Soundtrack, Game, Instruments: Brass, Trumpets, Glockenspiel, Cymbal, Moods: Triumphant, Bright, Celebratory, Joyful, Key: D major, a short bright triumphant brass fanfare with sparkling glockenspiel, rising to a big ringing D major chord over a shimmering cymbal swell",
  TONAL);

// Fight (Combat): a pirate's or drone's gun, darker than ours so you hear who is shooting;
// a bolt on Shields (a glassy ring); an enemy blowing up.
oneShot("enemy_gun", "shots", "transient", "sfx", .3, 100,
  "enemy ray gun zap, laser, zap, synth, analog, sawtooth, detuned, low-pass, growl, buzz, dark, alien, retro, sci-fi, short, dry, one short deep analog synth zap with a growling buzz dropping quickly in pitch",
  { shapeOnset: { firstMs: 30, gainDb: 4 } });
oneShot("ship_shield_hit", "impacts", "plain", "sfx", .5, 150,
  "spaceship shield hit, sci-fi, force field, FM bell, glassy, ring, thump, impact, smooth, D major, close-mic, dry, a soft glassy FM bell ringing with a warm round electric thump at the impact");
oneShot("enemy_explode", "machines", "plain", "sfx", 1.6, 500,
  "spaceship explosion, explosion, analog synth, boom, sub-bass, drop, crackle, sparks, debris, rumble, arcade, retro, sci-fi, close-mic, a punchy deep synth boom with a sub-bass drop, a burst of crackling electric debris and glittering sparks, then a rumbling tail fading away");

// Race (Race): the clock starting as you cross the start gate (one note, no countdown: the pilot
// starts it), each gate's bright ping (one every 3–4 s, so short and clean), and the finish's little brass fanfare.
oneShot("race_start", "ui", "plain", "ui", .5, 120,
  "race start beep, ui, beep, go, start, signal, square wave, analog synth, bright, punchy, game, retro, D, close-mic, dry, one bright clean synth note with a quick upward pitch blip at its start, like the go beep of a racing game",
  { ...TONAL, pitchCents: -36 });
oneShot("race_gate", "ui", "plain", "ui", .6, 250,
  "checkpoint ping, ui, ping, chime, celesta, FM bell, bright, crisp, game, D, close-mic, dry, one clean high note on celesta and FM bell with a ringing decay",
  TONAL);
oneShot("race_finish", "ui", "plain", "ui", 2.2, 600,
  "race finish fanfare, victory, muted brass, analog synth brass, glockenspiel, soft cymbal, D major, 1950s space-age pop, retro racing game, triumphant, crisp, a quick rising brass flourish A, D, F sharp, A ending on a held D major chord with a glockenspiel shimmer and a soft cymbal swell",
  { ...TONAL, generate: {
    prompt: "race finish fanfare, victory, muted brass, analog synth brass, glockenspiel, soft cymbal, D major, 1950s space-age pop, retro racing game, triumphant, crisp, a quick rising brass flourish A, D, F sharp, A ending on a held D major chord with a glockenspiel shimmer and a soft cymbal swell",
    seconds: 3.3,
  } });

oneShot("dog_bark", "ui", "plain", "sfx", .45, 120,
  "corgi bark, dog, corgi, bark, woof, pet, animal, happy, close-mic, a small corgi dog barking once, a short friendly playful woof");
oneShot("dog_snuffle", "ui", "plain", "sfx", 1.2, 300,
  "dog sniffing, dog snuffle, close recording of a real small dog breathing through its nose, three quick wet nasal sniffs followed by a gentle breathy snort, relaxed contented pet, natural animal recording");
oneShot("dog_yip", "ui", "plain", "sfx", .35, 100,
  "puppy bark, dog yip, close recording of a real happy corgi puppy giving one short excited bark, a little voiced canine yap with a breathy attack and a rounded throaty finish, natural animal recording");
// Waffles, the beagle pup: a little puppy bay (the hound's "aroo") when patted, over before Biscuit's snuffle follows
// it at 1.5 s; he yips coming over as Biscuit does. The bays run 1.1–1.4 s of the 1.8 s generated.
const BAY = "beagle puppy howl, dog, beagle, puppy, howl, bay, aroo, pet, animal, happy, close-mic, a beagle puppy's short happy howl, one rising little aroo";
oneShot("dog_bay", "ui", "plain", "sfx", 1.4, 200, BAY, { generate: { prompt: BAY, seconds: 1.8 } });
// Marshmallow, the Bichon Frise: a bright little happy yap when patted, and her own tiny squeaky yip as she trots over.
oneShot("dog_bichon_yap", "ui", "plain", "sfx", .6, 150,
  "bichon frise yaps, dog, bichon frise, small dog, yap, bark, pet, animal, happy, close-mic, two quick happy high yaps from a tiny fluffy white bichon frise");
oneShot("dog_bichon_yip", "ui", "plain", "sfx", .35, 100,
  "bichon frise dog yip, small dog bark, close recording of a real bichon frise giving one quick happy high-pitched bark, a bright voiced canine yap with a tiny breathy throaty finish, natural animal recording");
// Mochi, the cat: a meow when she decides to come over, a purr while she is petted. The meows run 1.0–1.4 s of the
// 1.5 s generated.
const MEOW = "cat meow, cat, meow, pet, animal, close-mic, a single cat meowing once";
oneShot("cat_meow", "ui", "plain", "sfx", 1.2, 300, MEOW, { generate: { prompt: MEOW, seconds: 1.5 } });
sfxLoop("cat_purr", "ui", "sfx", 3.6, { kind: "sfx", minS: 2, crossfadeMs: 200 },
  { start: 0.2501, end: 2.2637 }, "a real cat purring, close-mic");

// The machines' auto attacks (CONTENT.enemies `auto`): every 1.5–2.4 s a machine between its telegraphs, so short,
// dry and close; the client varies each one's rate. 1950s robots with character, toy-like rather than brutal: a prod's
// zap, a nozzle's spurt, a snip, a spark spit, a shove, a hook's swing.
oneShot("auto_jab", "machines", "plain", "sfx", .5, 120,
  "robot electric prod jab, robot, electric, zap, crackle, servo, chirp, toy, cartoon, retro, punchy, close-mic, dry, a quick crackling zap with a bright little servo chirp");
oneShot("auto_squirt", "machines", "plain", "sfx", .6, 150,
  "robot water squirt, robot, water, squirt, spurt, gurgle, bubbles, pneumatic, pop, playful, close-mic, dry, a short sharp liquid spurt with a bubbly gurgle and a tiny pneumatic pop");
oneShot("auto_snip", "machines", "plain", "sfx", .5, 120,
  "robot shears snip, robot, shears, scissors, snip, metallic, ting, servo, whine, close-mic, dry, a crisp metallic snip with a bright ringing ting and a short servo whine");
oneShot("auto_spatter", "machines", "plain", "sfx", .6, 150,
  "robot spark spit, robot, welding, sparks, crackle, sizzle, electric, pop, hot, close-mic, dry, a crackling sizzle burst of sparks with a deep soft electric pop under it");
oneShot("auto_shove", "machines", "plain", "sfx", .7, 200,
  "robot arm shove, robot, hydraulic, hiss, metal, thump, thud, heavy, solid, close-mic, dry, a quick hydraulic hiss into a dull heavy metal thump with a deep warm low thud");
oneShot("auto_swing", "machines", "plain", "sfx", .9, 250,
  "crane hook swing, crane, hook, chain, rattle, whoosh, creak, metal, heavy, large hall, a short heavy whoosh with rattling chain links and a deep metal creak");
// One idle hum for every machine, pitched by size in the client.
sfxLoop("machine_idle", "machines", "sfx", 5, { kind: "sfx", minS: 2, crossfadeMs: 100 }, { start: .25, end: 2.9949 },
  "robot idle hum, robot, idle, hum, electric, tube, buzz, servo, ticks, whir, steady, loop, retro, close-mic, a soft steady warm electric hum with a gentle tube buzz, faint rhythmic servo ticks and a soft whir, running on and on");

// Chapter Two's machines, in the loud, hot underside of the station.
// The Welding Drone: small and fast. Its torch ignites and climbs before the spark lunge.
rising("welder_windup", "machines", WINDUP_MS.welder / 1000,
  "welding torch ignition, robot, drone, torch, plasma, roar, buzz, analog synth, whine, rising, indoor, close-mic, dry, a small hovering welding drone's roaring plasma torch with a buzzing synth whine rising faster and higher", 2);
// Sparks alone are all hiss (5 dB under the machines' median) and a whoosh lead sits 4–6 dB under it; the hard metal
// thump leads and holds the level.
oneShot("welder_lunge", "machines", "plain", "sfx", .5, 120,
  "welding drone ram, drone, metal, thump, electric buzz, sparks, crackle, punchy, indoor, close-mic, dry, a hard heavy metal thump with a deep electric buzz right at the start, then a short crackling burst of sparks");
// A bare spark crack (−20.4 dB, 43 % under 150 Hz) fell 2.2 dB under the impacts' median at the most lift its onset
// allows. The caption's takes reach −12 to −14 dB with a deep thump (54–77 % under 150 Hz); three of six swell past the
// attack gate. The pick has the sharpest onset and the torch's sputter and clatter 450–650 ms after the hit.
oneShot("welder_defeat", "impacts", "transient", "sfx", 1, 300,
  "welding drone destroyed, drone, sparks, crack, electric, thump, torch, clatter, indoor, close-mic, a sudden short crack of shorting sparks with a deep electric thump, the torch sputtering out and a small metal clatter",
  { shapeOnset: { firstMs: 30, gainDb: 2 } });
// The Heavy Loader: big and slow. One hydraulic windup warns of both its slam and its shoulder charge.
rising("loader_windup", "machines", WINDUP_MS.loader / 1000,
  "loader robot heave, robot, hydraulics, pistons, groan, motor, strain, analog synth, rising, ominous, indoor, close-mic, dry, a heavy 1950s loader robot's hydraulic pistons groaning and its big motor straining higher and higher with a low growling synth tone climbing under it", 2);
// Asked for size ("one huge metal crash"), every take clipped; naming the blow without size holds the peak.
oneShot("loader_slam", "machines", "plain", "sfx", .9, 250,
  "robot arm slam, robot, metal, clang, thud, steel, impact, resonant, indoor, close-mic, dry, a loader robot's steel arms coming down onto a metal deck with one hard metal clang and a deep resonant thud, like a giant steel drum");
oneShot("loader_charge", "machines", "plain", "sfx", 1, 300,
  "robot charge, robot, footsteps, metal, stomp, hydraulics, surge, roar, indoor, close-mic, heavy metal footfalls pounding in a quick rhythm with a roaring hydraulic surge");
// The two big falls are machines coming apart, not hits: the killing shot's own impact is the confirm, and the fall
// follows it with a body. Every take asked for a crack first builds up to its crash over 30 ms to 2 s, so
// they take the machines' gates, the class that holds long, shaped sounds. The robot's dying power-down is the payoff.
oneShot("loader_defeat", "machines", "plain", "sfx", 2, 500,
  "loader robot destroyed, robot, sparks, crack, hydraulics, hiss, metal debris, clatter, power down, analog synth, indoor, close-mic, a sharp crack of shorting sparks, hydraulics hissing out, heavy steel parts clattering onto the deck and the motor winding down in a long descending synth power-down tone");
// Old Hoist, the solo crane walker of the Reactor Heart: its winch winds up the hook's sweep and ground slam.
rising("hoist_windup", "machines", WINDUP_MS.hoist / 1000,
  "crane winch windup, robot, crane, winch, motor, chain, rattle, analog synth, groan, rising, menacing, large hall, a giant crane walker's heavy winch motor and chain rattling faster and higher with a deep groaning synth tone climbing under it", 2);
oneShot("hoist_sweep", "machines", "plain", "sfx", 1, 300,
  "crane hook swing, crane, hook, chain, rattle, whoosh, sweep, heavy, large hall, a huge crane hook swinging hard through the air on a heavy chain in a deep whooshing sweep with rattling chain links");
oneShot("hoist_slam", "machines", "plain", "sfx", 1.5, 400,
  "crane hook slam, crane, impact, metal, boom, gong, shockwave, debris, rattle, large hall, a giant crane walker slamming its hook into a steel floor, a massive metal impact with a deep booming shockwave like a giant gong struck low and rattling debris");
oneShot("hoist_defeat", "machines", "plain", "sfx", 3, 800,
  "crane robot destroyed, robot, crane, cable snap, crack, metal groan, crash, rumble, power down, analog synth, epic, large hall, a steel cable snapping, groaning metal, heavy parts crashing down into a long low rumble and a great motor winding down in a slow descending synth power-down tone");

// The faraday ladder's new moves each have their own pair, so the windup fits its own length (the client's rate fit
// only stretches a cue 0.75–1.35×: a 0.8 s drone windup under Magpie's 1.46 s burst would end 0.4 s before it).
// Magpie's point-blank burst: a small drone gathering a charge, then a ring of air and sparks round it.
rising("magpie_windup", "machines", 1.45,
  "scavenger drone charge up, robot, drone, capacitor, whine, pneumatic, hiss, chirp, analog synth, rising, cartoon, retro, indoor, close-mic, dry, a small scavenger drone's capacitor whine and pneumatic hiss gathering in a chirpy charge-up, faster and higher with a warbling synth tone climbing with it", 2);
oneShot("magpie_burst", "machines", "plain", "sfx", .6, 150,
  "pneumatic electric burst, robot, pneumatic, hiss, pop, burst, electric, zap, crackle, cartoon, retro, indoor, close-mic, dry, a small robot blowing out a sudden ring of compressed air and electric sparks in one sharp pneumatic pop and a crackling zap");
// Shears' lunge: its saw spooling up tight, then driven straight at you (the sweep is a wide swing, this a thrust).
rising("cutter_spool", "machines", 1.2,
  "saw spooling, robot, shears, circular saw, motor, whine, ratchet, metallic, screech, rising, tense, workshop, indoor, close-mic, dry, a cutting robot's circular saw spooling up in a tight ratcheting metallic whine climbing steeply to a screaming spin", 2);
oneShot("cutter_lunge", "machines", "plain", "sfx", .7, 180,
  "saw lunge, saw, blade, thrust, whoosh, metallic, screech, scrape, bite, sharp, indoor, close-mic, dry, a spinning saw blade thrusting forward in one fast lunging whoosh and biting into metal with a bright screeching scrape");
// Old Hoist's magnet: a lash of current along a line, charged first as a deepening hum.
rising("hoist_magnet", "machines", 1.2,
  "electromagnet charging, robot, crane, electromagnet, transformer, hum, buzz, electric, rising, menacing, large hall, a giant crane's electromagnet charging, a deep transformer hum swelling and a buzzing electric whine climbing over it", 2);
oneShot("hoist_lash", "machines", "plain", "sfx", .8, 220,
  "high voltage arc, electric arc, transformer, deep buzz, hum, roar, crackle, sustained, heavy, thick, large hall, close-mic, dry, a huge crane magnet discharging a thick sustained electric arc, a deep roaring transformer buzz with crackling sparks, loud and full");

// UI: the player's own state and the console, heard in the head. The chimes heard one after another (the console's
// clicks, panels and refusals, the quest's ticks, the Surge pips, the race's signals, the ore scoop) share the key and
// are transposed onto it; the rest play as generated.
oneShot("player_defeat", "ui", "plain", "ui", 2, 500,
  "power down, sci-fi, analog synth, theremin, vibraphone, sad, melancholy, tender, gentle, B minor, 1950s, a warm synth tone sighing slowly down like a theremin over one soft low vibraphone note, slowing and fading out to silence");
oneShot("respawn", "ui", "plain", "ui", 1.5, 400,
  "power on shimmer, sci-fi, analog synth, pad, sine, blips, rising, hopeful, gentle, D major, retro, a warm synth pad swelling up from silence under a rising run of soft sine blips, ending bright and steady");

oneShot("quest_accept", "ui", "plain", "ui", .3, 200,
  "quest accepted, ui, bloop, bubble, analog synth, sine, pitch glide, rising, round, soft, retro, 1950s sci-fi, close-mic, dry, one soft round bubbly synth bloop gliding upward",
  { ...TONAL, pitchCents: -52 });
oneShot("quest_progress", "ui", "plain", "ui", .6, 200,
  "progress tick, marimba, celesta, mallet, tick, coin, bright, small, game, D, a tiny bright mallet note on marimba doubled by celesta with a crisp attack and a short ringing decay",
  { ...TONAL, pitchCents: 200 });
// The turn-in's own master is a small bloop, on F♯ and A as generated (key share 0.84; raised a minor third it would sit
// on A, C and D♯); the pickup's bloop, as the pickup plays it, follows as it ends. Each is in the key, but two glides
// cross every pitch class between them (key share 0.62–0.83 over ten takes and every transposition), so the pair is not
// gated on it.
oneShot("quest_complete", "ui", "plain", "ui", .55, 250,
  "objective progress, ui, bloop, analog synth, sine, small, quick, soft, round, rising, retro, 1950s sci-fi, close-mic, dry, one small quick soft round synth bloop hopping upward",
  { layers: [{ master: master("quest_accept"), gainDb: 0, offsetMs: 160, pitchCents: -52 }] });
// The level-up milestone: a rising Rewards arpeggio in the soundtrack's own voice (piano, strings, delay guitar),
// landing as the light rises from the captain's feet and ringing out while it climbs. Asked for a chord that "swells",
// all ten takes held a pad wash with no phrase; a "rising arpeggio … climbing to a high note" climbs D–F♯–A.
oneShot("level_up", "ui", "plain", "ui", 2.5, 600,
  "level up stinger, Genre: Soundtrack, Cinematic, Post-Rock, Instruments: Piano, Vibraphone, Glockenspiel, Strings, Delay Electric Guitar, Moods: Triumphant, Uplifting, Joyful, Wondrous, Key: D major, a quick bright rising arpeggio of piano and vibraphone climbing to a high note, landing on a warm D major chord of strings that rings out with a shimmering echoing guitar");
oneShot("ability_unlock", "ui", "plain", "ui", 2, 500,
  "power unlocked, magical, analog synth, swell, FM bell, celesta, cascade, sparkle, wondrous, game, D major, retro, a soft warm synth swell rising into a sparkling cascade of FM bell and celesta notes, ending on a bright ringing high note");
oneShot("loot_open", "ui", "plain", "ui", .8, 200,
  "crate latch opening, latch, crate, metal, clunk, mechanical, air puff, close-mic, dry, a metal supply crate's latch snapping open with a chunky mechanical clunk and a short puff of air");
oneShot("loot_take", "ui", "plain", "ui", .5, 150,
  "metal part pickup, clink, metal, small, pickup, foley, close-mic, dry, picking up a small metal machine part with a short soft clink");
oneShot("equip", "ui", "plain", "ui", .6, 150,
  "armour latch, armour, latch, click, mechanical, analog synth, thump, solid, D, retro, close-mic, dry, armour clicking into place with a firm mechanical latch click and a warm low synth thump");

oneShot("ui_click", "ui", "plain", "ui", .15, 40,
  "console button click, ui, click, button, tock, analog synth, muted, soft, rounded, retro, A, close-mic, dry, a soft rounded click of a 1950s spaceship console button, a tiny muted synth tock",
  { ...TONAL, pitchCents: -126 });

oneShot("ui_deny", "ui", "plain", "ui", .19, 40,
  "ui blip, analog synth, very short, dull, muted, round, staccato, retro, E, close-mic, dry, one very short dull muted round synth bup on the E above middle C",
  { layers: [{ master: master("ui_deny"), gainDb: -1, offsetMs: 90, pitchCents: -300 }] });
oneShot("ui_open", "ui", "plain", "ui", .3, 80,
  "ui panel open, interface, blip, synth, analog, triangle wave, retro, sci-fi, D, two quick rising synth notes as a console panel opens",
  { ...TONAL, pitchCents: -133 });
oneShot("ui_close", "ui", "plain", "ui", .3, 80,
  "ui panel close, interface, blip, synth, analog, triangle wave, retro, sci-fi, D, two quick falling synth notes as a console panel closes",
  { ...TONAL, pitchCents: -34 });
oneShot("discovery", "ui", "plain", "ui", 2, 500,
  "discovery sting, sci-fi, radar, ping, theremin, vibraphone, melody, wondrous, curious, awe, D major, 1950s, space-age, two soft bright radar pings, then a gentle theremin melody gliding up and settling over a warm vibraphone chord");

// The Plasma SMG's shots, its buffs and its resources. Its shots are synth bass hits like the cannon's.
// Pulse Rounds runs at 5 shots a second (7 under Overclock), so four picked seeds of one prompt alternate and no two
// consecutive pulses are the same take; its landing has three. The "sub-bass thump" and "instant deep synth bass
// hit" wordings give pure sub (99 % under 150 Hz, nothing a small speaker plays); this one keeps a growl over the sub.
// Variants share one recipe: of 28 seeds, nine pass at one shaping, the most (+9 dB fading over 30 ms) that lifts the
// bass hit's own onset. The four picked alternate sub-heavy and growl-heavy takes; their first 10 ms peak 6.8–9.7 dB
// over their RMS (a spark snap's 9.6–12.4 dB).
const PULSE = "plasma blaster shot, sci-fi, blaster, laser, synth bass, sub-bass, drop, dubstep, wobble, growl, electronic, punchy, short, close-mic, dry, a heavy sub-bass drop with a short dubstep wobble growl";
oneShot("pulse_rounds", "shots", "transient", "sfx", .3, 120, PULSE,
  { generate: { prompt: PULSE, seconds: sfxSeconds(.3) }, variants: [2, 3, 4].map(i => master(`pulse_rounds-${i}`)),
    shapeOnset: { firstMs: 30, gainDb: 9 } });
// A spark snap (centroid 10.6–11 kHz, first 10 ms crest 11.4–15.8 dB) is the click heard most, landing with every
// pulse. "A deep punchy synth bass thud" rings on past 200 ms and "no snap … gritty buzz" swells (2/12 passed); a
// short synth thump with a tiny zap stays short (90–100 ms bodies at 5 a second) with its energy in the growl band.
// All 12 of the caption's takes pass; the three picked pass unshaped and are the deepest (centroid 1.4–2.3 kHz,
// 34–43 % under 150 Hz) that keep the impacts' median (−15.8 dB) within reach of the sparse crackles: the burn tick
// sits 1.8 dB under it at the most lift its onset allows. The long-form prompt's takes (3–9 % under 150 Hz) left the
// quietest 2.0 dB under once the training bag's thump joined the class.
const PULSE_HIT = "energy bolt hit, sci-fi, synth, thump, zap, gritty, electronic, robot, soft, short, close-mic, dry, an instant short deep synth thump with a tiny gritty electronic zap";
oneShot("pulse_hit", "impacts", "transient", "sfx", .35, 120, PULSE_HIT,
  { generate: { prompt: PULSE_HIT, seconds: sfxSeconds(.35) }, variants: [2, 3].map(i => master(`pulse_hit-${i}`)) });
oneShot("pulse_tail", "machines", "plain", "sfx", 1, 400,
  "plasma gun cooldown, sci-fi, analog synth, bass, growl, slide, vent, puff, ticks, cooling, electronic, close-mic, dry, a low growling synth bass sliding gently down in pitch and fading out with a soft breathy vent puff and tiny cooling ticks");
oneShot("power_burst", "shots", "transient", "sfx", .7, 200,
  "plasma blast, sci-fi, blaster, laser, sub-bass, drop, dubstep, wobble, growl, synth, electronic, heavy, short, close-mic, dry, an instant deep sub-bass drop with a growling dubstep synth wobble",
  { shapeOnset: { firstMs: 30, gainDb: 1 } });
// Discharge spends 1–5 Surge for 1W to 3.1W; one approved recording supplies every spend.
oneShot("discharge", "shots", "transient", "sfx", .8, 200,
  "One immediate deep electronic impact, a plasma blaster discharging a short synth bass thump with an electric dubstep growl.",
  { shapeOnset: { firstMs: 40, gainDb: 9 } });
oneShot("overclock_up", "machines", "plain", "sfx", 1, 250,
  "weapon overclock, sci-fi, electric, whine, spin up, rising, hum, energising, retro, close-mic, dry, an electric whine spinning up quickly and rising to a steady bright hum");
sfxLoop("overclock_loop", "machines", "sfx", 5, { kind: "sfx", minS: 2, crossfadeMs: 60 }, { start: .2502, end: 4.1969 },
  "overclocked plasma gun hum, sci-fi, electric, hum, whir, pulsing, steady, loop, close-mic, dry, a steady high electric hum with a soft fast pulsing whir");
// Raking Fire is a spray: a rattle of bass shots over half a second, not one hit. Every passing rattle sits 2–2.4 dB
// under the shots' median at the most lift its onset allows; the Hand Cannon's bass shot at −2 dB under its first
// shot gives the burst the body to hold its level.
oneShot("raking_fire", "shots", "transient", "sfx", .8, 200,
  "plasma submachine gun burst, sci-fi, blaster, burst, rapid fire, synth bass, rattle, growl, electronic, punchy, short, close-mic, dry, a rapid burst of deep synth bass blaster shots, a punchy first shot into a fast growling electronic rattle",
  { shapeOnset: { firstMs: 50, gainDb: 4 }, layers: [{ master: master("fire"), gainDb: -2, offsetMs: 0, pitchCents: 0 }] });
oneShot("blinding_burst", "shots", "transient", "sfx", .7, 200,
  "plasma flash, sci-fi, flash, bass boom, synth, laser, shimmer, electronic, short, close-mic, dry, a single deep electronic bass boom with a bright synth laser shimmer");
sfxLoop("disoriented_loop", "machines", "sfx", 5, { kind: "sfx", minS: 2, crossfadeMs: 60 }, { start: .25, end: 3.393 },
  "dazzled robot, robot, static, crackle, glitch, servo, chirps, bleeps, cartoon, dizzy, steady, loop, close-mic, dry, soft crackling electric static with glitchy warbling servo chirps and little confused bleeps, running on and on");
oneShot("redline", "machines", "plain", "sfx", 1.2, 400,
  "thruster sprint, sci-fi, thrusters, whoosh, surge, analog synth, rising, thump, exhilarating, retro, close-mic, dry, a quick powerful whoosh surging forward with a rising synth tone and a punchy low thump at the start");
oneShot("surge_tick", "ui", "plain", "ui", .25, 80,
  "surge tick, ui, FM bell, blip, tick, crystalline, bright, small, game, D, close-mic, dry, one tiny crystalline FM bell blip with an instant attack and a quick decay",
  TONAL);
oneShot("weapon_holster", "ui", "plain", "sfx", .6, 150,
  "weapon holster, weapon, holster, metal, slide, magnetic, latch, click, foley, close-mic, dry, a weapon stowed onto a spacesuit mount with a quick soft metal slide and a firm magnetic latch click");
oneShot("smg_draw", "ui", "plain", "sfx", .9, 250,
  "plasma gun draw, weapon, draw, metal, slide, rack, analog synth, power up, rising, D major, retro, close-mic, dry, a quick metal slide rack and a rising synth power-up tone with a soft bubbling buzz");
oneShot("cannon_draw", "ui", "plain", "sfx", .7, 200,
  "pistol draw, weapon, draw, holster, metal, slide, click, analog synth, power up, hum, rising, D, retro, close-mic, dry, a firm metal slide click and a low warm synth power-up hum rising");

music("music_menu_anthem", { prompt: "main theme anthem, Genre: Soundtrack, Cinematic, Post-Rock, Instruments: Solo Piano, Strings, Choir Pads, Tremolo Electric Guitars, Delay Guitars, Drums, Moods: Noble, Hopeful, Wondrous, Epic, Uplifting, BPM: 80, Key: D major, a solo piano plays a noble memorable melody, strings and choir pads join, it swells into a soaring post-rock climax with tremolo guitars and drums, then settles back to quiet piano", seconds: 380 });
music("music_station_hub", { prompt: "calm hopeful ambient music, beatless, Genre: Ambient, Soundtrack, Instruments: Synth Pads, Plucked Strings, Soft Mallets, Moods: Calm, Hopeful, Warm, Unhurried, BPM: 90, Key: C major", seconds: 120 });
music("music_station_piano", { prompt: "warm neoclassical piano, Genre: Neoclassical, Soundtrack, Instruments: Piano, Soft Strings, Ambient Pads, Moods: Warm, Hopeful, Homely, Gentle, Uplifting, BPM: 90, Key: C major, a warm flowing piano melody with soft strings and pads, hopeful and welcoming", seconds: 240 });
music("music_wing_curious", { prompt: "curious exploration, Genre: Soundtrack, Ambient, Neoclassical, Instruments: Piano, Low Drone Pads, Strings, Cello, Moods: Curious, Mysterious, Adventurous, Pensive, BPM: 80, Key: D minor, sparse piano notes over a low warm drone with quiet strings, curious and searching", seconds: 240 });
music("music_wing_tense", { prompt: "adventurous build, Genre: Soundtrack, Post-Rock, Cinematic, Instruments: Piano, Low Drone, Delay Guitars, Strings, Drums, Moods: Tense, Adventurous, Determined, Driving, BPM: 92, Key: A minor, a sparse minor piano figure over a low drone grows with pulsing drums and echoing guitars into a determined adventurous build", seconds: 240 });
music("music_cabin_felt", { prompt: "intimate piano, Genre: Neoclassical, Ambient, Instruments: Felt Piano, Soft Strings, Ambient Pads, Moods: Calm, Warm, Reflective, Cozy, Hopeful, BPM: 70, Key: D major, a soft intimate felt piano melody with gentle sustained strings and a warm pad, quiet and close", seconds: 240 });
music("music_cabin_dream", { prompt: "dreamy piano, Genre: Ambient, Post-Rock, Neoclassical, Instruments: Piano, Soft Electric Guitar, Ambient Pads, Moods: Calm, Dreamy, Warm, Hopeful, BPM: 72, Key: E major, a quiet piano melody with soft distant echoing guitar and warm pads, gentle and dreamy", seconds: 240 });
music("music_helm_journey", { prompt: "instrumental post-rock journey, Genre: Post-Rock, Shoegaze, Cinematic, Instruments: Tremolo Electric Guitars, Delay Guitars, Synth Pads, Bass Guitar, Drums, Moods: Epic, Wondrous, Euphoric, Expansive, BPM: 88, Key: A major, a slow-building instrumental with chiming delay guitars over a steady drum groove, rising to a huge euphoric wall of tremolo guitars", seconds: 240 });
music("music_helm_drift", { prompt: "drifting post-rock, Genre: Post-Rock, Ambient, Instrumental, Instruments: Clean Electric Guitar, Delay Guitar, Ambient Pads, Piano, Strings, Soft Drums, Moods: Peaceful, Wondrous, Calm, Hopeful, BPM: 70, Key: E major, gentle echoing guitar melodies float over long pads and soft strings, with soft drums arriving late, like drifting through the stars", seconds: 240 });
// The helm's one quotation of the anthem: audio-to-audio from its master at σ 0.6, which keeps its melody, form and
// ending (chroma 0.78 frame by frame) while the guitars and drums take the climax. At 240 s the takes stopped mid-climax
// where the trimmed anthem did, so it runs the anthem's full length.
music("music_helm_anthem", {
  prompt: "anthem in space, Genre: Post-Rock, Ambient, Cinematic, Instrumental, Instruments: Delay Electric Guitars, Tremolo Guitar, Ambient Pads, Piano, Bass, Drums, Moods: Wondrous, Vast, Hopeful, Noble, Uplifting, BPM: 80, the noble piano melody carried by shimmering delay-washed guitars over long pads, slowly building with drums into a wide soaring swell of wonder",
  seconds: 380, init: { master: master("music_menu_anthem"), noise: .6 },
});

music("sting_fight_start", { prompt: "combat sting, beatless, Genre: Soundtrack, Space Age, Instruments: Analog Synth Bass, Theremin, Muted Brass, Moods: Tense, Thrilling, Suspenseful, BPM: 96, Key: B minor, a sudden soft low synth bass hit, a rising theremin wail and a quiet muted brass chord", seconds: 5 },
  { trimOnset: TRIM, length: { seconds: 3.5, fadeOutMs: 800 }, pitchCents: -198 });

// The way up and back down: the transporter's shimmer plays as a beam leaves.
oneShot("warp_bloom", "machines", "plain", "sfx", 1.5, 400,
  "transporter beam, sci-fi, transporter, teleport, glockenspiel, celesta, analog synth, pad, shimmer, whoosh, magical, D major, retro, a sparkling cascade of tinkling glockenspiel and celesta notes rising over a warm shimmering synth pad, with a soft whoosh as it blooms and fades");

// Two shared consumable gestures, each with its own quiet voice: suit controls acknowledge the tech dose,
// while the ration flask gives a little close sip and a muted tin-fitting clink.
oneShot("consumable_use", "ui", "plain", "sfx", .18, 60,
  "suit control confirmation, sci-fi, soft button press, padded tap, warm analog synth, rounded low blip, close, dry, a gentle muted control press followed immediately by one short warm electronic confirmation blip");
oneShot("food_sip", "ui", "plain", "sfx", .55, 160,
  "small flask sip, quiet sip, soft tin clink, close foley, dry, a brief gentle sip from a small metal flask with a tiny muted tin clink as its rim touches a fitting");
oneShot("vendor_coin", "ui", "plain", "ui", .6, 200,
  "credits chime, coin, chime, vibraphone, clink, reward, game, friendly, warm, D major, retro, close-mic, dry, two quick bright rising vibraphone notes with a tiny coin clink on the first");
oneShot("purchase", "ui", "plain", "ui", .7, 200,
  "purchase acknowledgement, soft retro terminal confirmation, warm analog synth, dry close recording, a gentle rounded two-note rising electronic plip with a short soft decay, understated friendly approval, pleasant quiet interface sound");

const byCue = Object.fromEntries(entries.map(e => [e.recipe.cue, e])) as Record<CueId, Entry>;
for (const cue of CUE_IDS) {
  const r = byCue[cue]?.recipe;
  if (!r) throw new Error(`recipes.ts: no recipe for ${cue}`);
  if (r.generate.prompt.length > MAX_PROMPT_CHARS) throw new Error(`recipes.ts: ${cue}'s prompt is ${r.generate.prompt.length} characters (at most ${MAX_PROMPT_CHARS})`);
  // Loop points are found on the master as generated; a transposed loop would move them.
  if (r.pitchCents !== undefined && (r.loop || Math.abs(r.pitchCents) > KEY.maxShiftCents))
    throw new Error(`recipes.ts: ${cue} transposes ${r.pitchCents} cents; only a one-shot may, by at most ${KEY.maxShiftCents}`);
}

export const RECIPES: Readonly<Record<CueId, AudioRecipe>> =
  Object.fromEntries(CUE_IDS.map(cue => [cue, byCue[cue].recipe])) as Record<CueId, AudioRecipe>;
export const CUE_CLASS: Readonly<Record<CueId, SoundClass>> =
  Object.fromEntries(CUE_IDS.map(cue => [cue, byCue[cue].cls])) as Record<CueId, SoundClass>;
/** The UI's loudness groups beside its tones, jingles and alarms (`ui`): the small cues (blips, plucks, draws, the
 * refusal's two bups, the sale's and the delivery's payoffs) and the plain foley (latches, clinks, a stamp, a patch's
 * clamp, the console's click). Over their loudest 100 ms at the same peak the small cues sit about 3 dB under the tones
 * and the foley about 7 dB under the small cues, and no limiting a click survives closes those gaps; a click as loud
 * over 100 ms as an alarm would not be wanted. */
const UI_GROUP: Partial<Record<CueId, string>> = {
  equip: "ui-small", surge_tick: "ui-small", smg_draw: "ui-small", cannon_draw: "ui-small", arc_draw: "ui-small", ore_scoop: "ui-small",
  hold_sold: "ui-small", ui_deny: "ui-small",
  arcade_lever: "ui-foley", arcade_tick: "ui-foley",
  loot_open: "ui-foley", loot_take: "ui-foley", weapon_holster: "ui-foley",
  ui_click: "ui-foley", consumable_use: "ui-foley", food_sip: "ui-foley",
};
/** The group the class loudness gate and conform compare within: the class of sound, except the UI's (`UI_GROUP`).
 * The footstep variations (the captain's; the legged machines', a group of their own takes) each match each other, not
 * the impacts: they repeat every stride, and four of them would otherwise set the impacts' median. The machines' auto attacks match each other too: short blows under the windups, the snip's
 * best take sits 2.2 dB under the machines' median at the most lift it takes. The ship's gun matches nothing: a light
 * pew six times a second, mixed under the hand cannon (−23), its 16 round takes sit 2–6 dB under the bass shots
 * at the most lift their onsets allow. The rounds in flight match each other (soft steady passes, not blows). Music
 * matches nothing either: a piece's dynamics are its own (a quiet piano piece is not lifted toward an anthem's peak),
 * and the client measures each at decode to place it (src/client/audio.ts `MIX`). */
export const LOUDNESS_GROUP: Readonly<Record<CueId, string>> = Object.fromEntries(CUE_IDS.map(cue =>
  [cue, cue === "footstep_deck" || cue === "footstep_dust" ? "footsteps" : cue === "machine_step" ? cue : cue === "ship_gun" ? "ship-gun" : cue.startsWith("auto_") ? "autos" : /^(dog|cat)_/.test(cue) ? "pet"
    : cue.startsWith("travel_") || cue === "bolt_flyby" ? "travel" : byCue[cue].cls === "music" ? cue
      : UI_GROUP[cue] ?? byCue[cue].cls])) as Record<CueId, string>;
export const CUE_GATE: Readonly<Record<CueId, GateKind>> =
  Object.fromEntries(CUE_IDS.map(cue => [cue, byCue[cue].gate])) as Record<CueId, GateKind>;
export const LOOP_RULES: Readonly<Partial<Record<CueId, LoopRule>>> =
  Object.fromEntries(entries.flatMap(e => e.loopRule ? [[e.recipe.cue, e.loopRule]] : []));

