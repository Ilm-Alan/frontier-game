import { assetUrl, fetchAsset, promote, type Priority } from "../engine/assets";
import type { CueId } from "../../build/audio/recipes";
import type { ActionId, Cast, CharacterView, CombatView, Entity, QuestProgress, Scene, ServerEvents, ShipActivity, Status, Vec3 } from "../shared/protocol";
import type { SpaceAttack } from "../shared/protocol/space";
import { zoneGeometry, zoneOfLayout, type RoomId } from "../shared/world";
import { CONTENT, weaponItem } from "../shared/content";
import { abilitySound, presentationType } from "../shared/abilities";
import { heardAs } from "../shared/combat/effects";
import { statusEntry } from "../shared/combat/statuses";
import { PERSON_SET } from "./anim";
import { presentationOf, shotOf } from "./presentation";
import { contact, type Collider, type FlightWorld } from "../shared/flight";
import { random, type Seed } from "../shared/random";
import { firstRound, LEVEL_UP, strikeAt, USE_ACTIONS, USE_CUES } from "./beats";
import { consumable } from "../shared/consumables";
import { isTick } from "./shots";
import { ENEMY_VERBS, telegraphVerb } from "../shared/enemy-verbs";
import { MIX, type Mix, type Bus, type MusicArea, type MusicTrack, PLAYLISTS, ACOUSTICS, type Acoustic, CUE_BANK, CUE_INDEX, cueOfFile, streams, TIMING, type CueEntry } from "../shared/audio-content";
import { musicArea } from "../shared/music";
import { cabinMusic } from "../shared/jukebox";

/**
 * The game's audio: Stable Audio masters rendered to Opus by build/audio/build.ts, mixed here.
 * voices → {sfx, ui, music} → master → limiter → speakers, with the world's sounds also sent to the room's reverb, and
 * the music through a duck the milestones dip. Each music place plays its tracks in turn (`PLAYLISTS`) and only moves
 * its gain as the listener comes and goes; everything else is a voice from a pool of 32.
 */

const isCue = (id: string): id is CueId => Object.hasOwn(MIX, id);

/** Cues with several takes (`variants` in build/audio/recipes.ts): the footsteps (the captain's and the legged
 * machines'), and the Plasma SMG's pulse and its landing, which come too fast to repeat one take. */
const VARIATIONS = {
  footstep_deck: ["footstep_deck", "footstep_deck-2", "footstep_deck-3", "footstep_deck-4"],
  footstep_dust: ["footstep_dust", "footstep_dust-2", "footstep_dust-3", "footstep_dust-4"],
  machine_step: ["machine_step", "machine_step-2", "machine_step-3", "machine_step-4"],
  pulse_rounds: ["pulse_rounds", "pulse_rounds-2", "pulse_rounds-3", "pulse_rounds-4"],
  pulse_hit: ["pulse_hit", "pulse_hit-2", "pulse_hit-3"],
} as const satisfies Partial<Record<CueId, readonly string[]>>;
/** Every shipped cue file: the music streams from its own (`audioFile`); every other is in the cue bank (`CUE_BANK`). */
export const AUDIO_FILES: readonly string[] = [...Object.keys(MIX), ...Object.values(VARIATIONS).flatMap((takes) => takes.slice(1))];
export const audioFile = (name: string): string => `audio/${name}.opus`;
export const CUE_BUDGET_BYTES = 8 * 1024 * 1024;
const decodedBytes = (buffer: Pick<AudioBuffer, "length" | "numberOfChannels">): number => buffer.length * buffer.numberOfChannels * 4;
/** In insertion (least-recently-used) order, drop idle cue buffers until the decoded budget is met. */
export function evictDecoded<T extends { buffer: Pick<AudioBuffer, "length" | "numberOfChannels"> }>(
  buffers: Map<string, T>, active: ReadonlySet<string>, budget = CUE_BUDGET_BYTES,
): void {
  let bytes = 0;
  for (const { buffer } of buffers.values()) bytes += decodedBytes(buffer);
  if (bytes <= budget) return;
  for (const [name, loaded] of buffers) {
    if (active.has(name)) continue;
    buffers.delete(name);
    bytes -= decodedBytes(loaded.buffer);
    if (bytes <= budget) break;
  }
}
const COMMON_CUES = ["ui_click", "ui_open", "ui_close", "ui_deny", "quest_accept", "quest_complete", "quest_progress", "level_up", "warp_bloom"] as const satisfies readonly CueId[];
/** A space enemy's charged attack is heard winding up on its caster: a drone's burst, a beam's spool, a heavy's machinery. */
export const SIGNATURE_WINDUP = { BLAST: "drone_windup", LANCE: "cutter_spool", SWEEP: "cutter_spool", PULSE: "hoist_windup", BARRAGE: "hoist_windup" } as const satisfies Record<SpaceAttack["kind"], CueId>;
const SCENE_CUES = {
  ZONE: ["footstep_deck", "footstep_dust", "land_dust", "fire", "pulse_rounds", "pulse_hit", "impact_machine", "shield_hit", "auto_jab", "machine_defeat"],
  INTERIOR: ["footstep_deck", "engine_loop", "ship_board", "dock", "cat_meow", "cat_purr", "dog_bark"],
  HELM: ["engine_loop", "thrust_loop", "ship_gun", "enemy_gun", "ship_shield_hit", "shield_impact", "bolt_flyby", ...Object.values(SIGNATURE_WINDUP)],
} as const satisfies Record<Scene, readonly CueId[]>;
/** A scene's immediately useful cues, decoded first; every other cue follows in the background (`arrived`). */
function cuesForScene(scene: Scene | null): readonly string[] {
  return [...COMMON_CUES, ...(scene ? SCENE_CUES[scene] : [])].flatMap(cue =>
    Object.hasOwn(VARIATIONS, cue) ? VARIATIONS[cue as keyof typeof VARIATIONS] : [cue]);
}

/**
 * The one cue for a change to the quest log: a quest accepted over an objective advanced. An update in which a quest
 * leaves the log is a turn-in (heard as `quest_completed`) or an abandon, and stays silent. A quest the player just
 * pressed Accept on (`pressed`) was heard at the press, so its arrival is not announced again.
 */
export function questCue(before: readonly QuestProgress[], after: readonly QuestProgress[], pressed: (questId: string) => boolean = () => false): CueId | null {
  const old = new Map(before.map((quest) => [quest.questId, quest]));
  if (before.some(({ questId }) => !after.some((quest) => quest.questId === questId))) return null;
  let cue: CueId | null = null;
  for (const quest of after) {
    const was = old.get(quest.questId);
    if (!was) {
      if (pressed(quest.questId)) continue;
      return "quest_accept";
    }
    if (quest.objectives.some(({ id, current }) => current > (was.objectives.find((objective) => objective.id === id)?.current ?? 0)))
      cue = "quest_progress";
  }
  return cue;
}

/** 32 voices; when all are busy the lowest priority, then the oldest, is stolen, never one above the newcomer. */
export const VOICES = 32;
interface VoiceSlot { priority: number; started: number }
export function stealable<V extends VoiceSlot>(voices: Iterable<V>, priority: number): V | null {
  let victim: V | null = null;
  for (const voice of voices)
    if (voice.priority <= priority && (!victim || voice.priority < victim.priority ||
      voice.priority === victim.priority && voice.started < victim.started)) victim = voice;
  return victim;
}
/**
 * How many voices one cue may hold at once: a fight of twenty is heard as the latest few of each
 * sound, never a wall of one. The rounds in flight and the bolts zipping past hold fewest.
 */
const CROWD: { perCue: number; cues: Readonly<Partial<Record<CueId, number>>> } = {
  perCue: 4, cues: { travel_plasma: 2, travel_shell: 2, bolt_flyby: 2, shield_impact: 3 },
};
/**
 * Whether a newcomer of `cue` at `priority` plays over `voices`: the voice it takes the place of ([] when there is
 * room), or null when it is dropped. Over its cue's own limit (CROWD) it takes that cue's lowest, then oldest, voice;
 * over the pool's (VOICES), the pool's. Never one above the newcomer, so your own shot always takes another's place.
 */
export function admit<V extends VoiceSlot & { cue: string }>(voices: readonly V[], cue: CueId, priority: number): V[] | null {
  const same = voices.filter((voice) => voice.cue === cue);
  const crowd = same.length >= (CROWD.cues[cue] ?? CROWD.perCue) ? same : voices.length >= VOICES ? voices : null;
  if (!crowd) return [];
  const victim = stealable(crowd, priority);
  return victim ? [victim] : null;
}

/**
 * When to start a sound whose noise arrives `arrival` seconds into its file, played at `rate`, so it is heard `when`
 * seconds from now (TIMING): `delay` seconds from now, `skip` seconds of the file passed over, and how `late` its noise
 * still lands.
 */
export function landing(arrival: number, rate: number, when: number): { delay: number; skip: number; late: number } {
  const lead = arrival / rate, early = when - lead;
  if (early >= 0) return { delay: early, skip: 0, late: 0 };
  const cut = Math.min(-early, Math.max(0, lead - TIMING.attackS));
  return { delay: 0, skip: cut * rate, late: -early - cut };
}

/**
 * The panners: equal-power, inverse distance. On the ground the world's sounds roll
 * off at 1.2 from 3 m, flat past 40 m; the cues a player acts on from range (a machine's windup and release, the
 * player's own hit landing) roll off at 0.4 instead, so a Sprayer winding up at its 12 m reach sits 7 dB under the same
 * windup at 3 m, not 13 dB. In space the distances are a hundred times larger: a ship's engine from 30 m to 900 m.
 * `audibleM`: farther than this a sound is not played (the station's widest room; at the helm, a rock's burst's reach).
 */
export const PANNERS = {
  world: { refDistance: 3, maxDistance: 40, rolloffFactor: 1.2, audibleM: 45 },
  near: { refDistance: 3, maxDistance: 40, rolloffFactor: 0.4, audibleM: 45 },
  space: { refDistance: 30, maxDistance: 900, rolloffFactor: 1, audibleM: 3000 },
} as const;
/** Where `at` sits for an ear at `position` facing `forward` with `up` above it: −1 hard left to 1 hard right. */
export function panOf(ear: { position: Vec3; forward: Vec3; up: Vec3 }, at: Vec3): number {
  const [fx, fy, fz] = ear.forward, [ux, uy, uz] = ear.up;
  const right: Vec3 = [fy * uz - fz * uy, fz * ux - fx * uz, fx * uy - fy * ux];
  const d: Vec3 = [at[0] - ear.position[0], at[1] - ear.position[1], at[2] - ear.position[2]];
  const length = Math.hypot(...d) * Math.hypot(...right);
  return length > 1e-9 ? (d[0] * right[0] + d[1] * right[1] + d[2] * right[2]) / length : 0;
}

/** A ground sound in another room than the listener's comes through the walls: dulled and quieter. */
const OCCLUDED = { lowpassHz: 900, gainDb: -9 } as const;
/** An entity's sounds come from its body, this far above the feet its motion places. */
const BODY_LIFT = 1;

/**
 * A place's tracks play whole, one after another with `gapS` of quiet between; a session starts each place on a track
 * of its own at random. A place left keeps playing unheard for `lingerS`, so stepping out and back never restarts its
 * track; after that it stops, and coming back starts its next track.
 */
const PLAYLIST = { gapS: 6, lingerS: 90 } as const;
/** The reverb's tail: predelay (s) and how fast its highs die against its lows (the one-pole's end coefficient); the sample rate its impulses are first made for, and the longest slice of synthesis between frames (ms). */
const REVERB = { predelayS: 0.012, damping: 0.85, guessRate: 48000, sliceMs: 3 } as const;

/** The machines that hum: the nearest few within reach, re-chosen a few times a second. */
const IDLE = { count: 4, rangeM: 14, everyMs: 250 } as const;
const PULSE = {
  /** Voices one shooter's pulses may hold, and as many for their landings. At 7 a second (Overclock) a 0.3 s take
 * still overlaps the next; the third cuts the oldest, so however many players fire, a stream never fills the pool. */
  voices: 2,
  /** The auto's cooling tail follows its stop only when it fired this recently (ms). */
  tailMs: 1000,
} as const;
/** The swap: the draw follows the holster's latch (s). */
const SWAP_DRAW_S = 0.3;
/**
 * Rounds in flight: a slow or visible round (its shot's `travel` cue, presentation.ts) is carried from the muzzle to where
 * it lands and faded out over `fadeS` as it does: the plasma rounds, the lobbed shell, the disruptor's arc. One over in
 * less than `minS` (point blank) is not heard on its way, and the fast tracers never are.
 */
const TRAVEL = { minS: 0.12, fadeS: 0.04 } as const;
/**
 * A gun's bolt passing the eye at the helm: one whose straight path comes within `metres` of it zips past as it
 * passes. Not one at your own ship: that one lands on it, and is heard landing.
 */
const FLYBY = { metres: 60 } as const;
/** Sounds that come again and again (footsteps, the machines' autos) play each time at a rate this far either side
 * of 1, so no two land the same. */
const JITTER = 0.06;
/**
 * The hits a player takes, heard in the head: the suit's shield on foot and the ship's shield at
 * the helm (the same cues at a target are the player's own bolts landing). They come all through a fight, so each is
 * heard at most once every `gapS`: a flurry is one shimmer, never a stack that jumps in level.
 */
const TAKEN: { cues: Readonly<Partial<Record<CueId, true>>>; gapS: number } =
  { cues: { shield_hit: true, ship_shield_hit: true }, gapS: 0.3 };
/** How far under its parent hit's sound a jump of a chain is heard, dB. */
const CHAIN_DB = 8;
const MIX_DB = {
  /** Offsets the limiter's makeup gain, so the cue levels above are what leaves the speakers. */
  master: -2,
  /** Another player's sound (a shot, a round in flight, a hit landing, a buff, a swap, a charge, a use) is the same
 * cue, 4 dB down. */
  other: -4,
  /** The muzzle's plain report under a round heard where it lands. */
  underLanding: -6,
  /** A chat line from afar: a tick under the UI. */
  chat: -6,
  /** The music under a `duck` cue. */
  duck: -7,
  /** The cabin's hum: the engine at idle. */
  cabin: -8,
} as const;
/** The cabin's hum runs the engine loop slowed to an idle. */
const CABIN_RATE = 0.85;
/**
 * The flight's sound. Rates and gains follow the ship each frame, gliding over `glide` s:
 * - the engine rumble idles at half gain and opens with the thrust; its rate runs 0.8–1.4 with speed;
 * - the thrust's roar follows persistent throttle, 0.85–1.3 with speed;
 * - the rush of speed grows with the square of speed against normal top speed and doubles near solids (`nearM`);
 * - a flyby whooshes where the nearest solid's surface passes inside `flybyM` above `flybySpeed` of top speed.
 */
const FLIGHT = {
  glide: 0.08, nearM: 80, flybyM: 25, flybySpeed: 0.45, flybyGapMs: 800, collide: 0.12,
  /** Other ships' engines: the nearest few in range. */
  ships: 3, shipRangeM: 900,
} as const;
const HELM_KEYS = ["helm:engine", "helm:thrust", "helm:rush", "helm:warp"] as const;
/** At the helm every placed sound glides to where it is over about a frame (s), so a bolt racing past moves smoothly. */
const HELM_PLACE_S = 1 / 60;
const FADE = {
  /** Music crosses between places over about 2 s (time constant, s). */
  music: 0.6,
  /** A duck's dip and its release (time constants, s). */
  duckIn: 0.04, duckOut: 0.5,
  /** A voice cut short: long enough never to click. */
  stopMs: 30,
  /** A status loop ending: a short release rather than a cut. */
  statusMs: 300,
} as const;
/**
 * Leaving the game: its tab hidden, or the page about to navigate away
 * (`beforeunload`, the earliest a page hears of it) fades the output to silence over `fadeS` and then suspends the
 * context; coming back resumes it and fades the output back up. A suspend, or a page torn down, stops the output
 * mid-waveform, which crunches; the fade lands it on silence first. The glide is exponential, −60 dB at `fadeS`, so
 * most of the way down early: a page torn down before the fade ends is cut far below where it played. Muting takes
 * the same fade. `marginMs`: the suspend waits this long past the fade for the audio clock to render it out.
 */
const PRESENCE = { fadeS: 0.12, marginMs: 40 } as const;
/** The output's fade toward heard (1) or silent (0), from wherever it stands (`PRESENCE`). */
export function fadePresence(gain: AudioParam, heard: boolean, at: number): void {
  gain.cancelScheduledValues(at);
  gain.setTargetAtTime(heard ? 1 : 0, at, PRESENCE.fadeS / Math.log(1000));
}
/** The engage stinger plays on the first engagement after at least this long out of combat. */
const STINGER_REST_MS = 60_000;
/** Windups and charges are conformed to their expected length; the rate stretches them onto the actual one within
 * these bounds, so the rise always peaks at release. */
export const RATE = { min: 0.75, max: 1.35 } as const;

interface AudioTrace {
  /** performance.now when it happened. */
  at: number;
  kind: "event" | "cue" | "stop" | "dropped" | "unloaded" | "room";
  name: string;
  detail?: string;
  /** For a cue: the context's base + output latency, so `at + latencyMs` is when it leaves the speakers. */
  latencyMs?: number;
  /** For a cue: ms from `at` to the moment it answers (`Play.when`), and to its noise arriving (TIMING). */
  momentMs?: number;
  arrivesMs?: number;
  /** For a placed cue: where it sits for the ear, −1 hard left to 1 hard right (`panOf`), and how far (m). */
  pan?: number;
  metres?: number;
}
type PlaylistPlace = MusicArea | `JUKEBOX:${MusicTrack}`;
const tracksOf = (place: PlaylistPlace): readonly MusicTrack[] =>
  place.startsWith("JUKEBOX:") ? [place.slice(8) as MusicTrack] : PLAYLISTS[place as MusicArea];
/** A location's streamed playlist and its independent crossfade gain. */
interface Playlist {
  place: PlaylistPlace; gain: GainNode; turn: number; cue: MusicTrack | null;
  media: HTMLAudioElement | null; source: MediaElementAudioSourceNode | null; level: GainNode | null;
  linger?: number; next?: number; nextAt: number;
}
interface Voice extends VoiceSlot {
  name: string; cue: CueId; key?: string; source: AudioBufferSourceNode; gain: GainNode; panner?: PannerNode; done: boolean;
  /** The file's measured gain: what a held loop's amplitude scales. */
  level: number;
  /** Held targets, so a steady loop does not enqueue identical automation every frame. */
  gainTarget: number;
  rateTarget: number;
  /** When its noise arrives (the context's clock, TIMING). */
  lands: number;
  /** At the helm, where it is in the system: `at` at the context's `since`, moving at `velocity`; placed against the
 * eye every frame. */
  world?: { at: Vec3; velocity?: Vec3; since: number };
}
interface Play {
  /** Where it is now: world coordinates on foot, system coordinates at the helm; omitted for a sound in the head. */
  at?: Vec3;
  /** Metres a second it moves at from `at` (a round in flight, a bolt passing). */
  velocity?: Vec3;
  priority?: number;
  gainDb?: number;
  rolloff?: keyof typeof PANNERS;
  /** A handle for stop; a new play with the same key replaces the old one. */
  key?: string;
  /** Stable event/action identity, or entity + authoritative tick; never a playback counter. */
  seed?: Seed;
  /** Repeated sounds vary their rate by JITTER, from the same event as their take. Requires seed. */
  jitter?: true;
  rate?: number;
  /** Seconds into the buffer. */
  offset?: number;
  loop?: boolean;
  /**
 * Seconds from now to the moment it answers (a muzzle's flash, a blow landing, a hand's touch): its noise arrives
 * then (TIMING, `landing`).
 */
  when?: number;
  /** Seconds from now to start it, whatever its lead-in: a rise conformed to its moment, a round leaving. */
  delayS?: number;
  /** Seconds after its start that it fades out over TRAVEL.fadeS and ends: a round landing. */
  untilS?: number;
  /** False: the music keeps its level under a cue whose mix ducks it (another captain's milestone near you). */
  duck?: false;
  /** What caused it, for the trace. */
  why?: string;
}
interface Listener { position: Vec3; forward: Vec3; up: Vec3 }
export interface AudioFrame {
  listener: Listener;
  scene: Scene;
  /** The room the listener stands in (ZONE only); null in a link or elsewhere. */
  room: RoomId | null;
}
/** The helm, each frame (space/index.ts): the chase camera hears, everything in system coordinates. */
interface FlightSound {
  listener: Listener;
  /** The ship's position and speed (m/s), normal top speed, and persistent engine throttle (0–1). */
  position: Vec3;
  speed: number;
  maxSpeed: number;
  throttle: number;
  /** Throttle down held while the ship moves under its own flight (not on a Warp ride): the airbrake sounds as it starts. */
  braking: boolean;
  flightPath: boolean;
  /** The hull's knock this frame, 0–1. */
  impact: number;
  world: FlightWorld;
  ships: readonly { id: string; position: Vec3; activity?: ShipActivity }[];
}
/** The client's world as it stood before a server message: event hears each message against it. */
interface AudioWorld {
  selfId: string | null;
  entities: ReadonlyMap<string, Entity>;
  character: CharacterView | null;
  /** A quest whose Accept or Complete the player pressed and the server has not yet answered: heard at the press. */
  pressedQuest(questId: string): boolean;
  /** Whether the player pressed a loot take the server has not yet answered: heard at the press. */
  pressedLoot(): boolean;
  /** Whether the player pressed an item use the server has not yet answered: heard at the press. */
  pressedUse(): boolean;
}
type ServerMessage = { [Op in keyof ServerEvents]: { op: Op; d: ServerEvents[Op] } }[keyof ServerEvents];

export interface GameAudio {
  /** Creates or resumes the context; call from a user gesture. */
  unlock(): void;
  /** The first scene is in view (its flash ebbing): the cues load, and from now on each place's tracks as it wants them. */
  arrived(): void;
  /** The front door is showing (each frame it draws): the menu's anthem plays, loaded at once. */
  menu(): void;
  setMuted(muted: boolean): void;
  /** Whether refusals are heard (settings.ts `errorSound`); off, `ui_deny` stays silent. */
  setErrorSound(on: boolean): void;
  /** The player's levels (settings.ts), linear 0–1: master scales the master trim, the rest their buses. */
  setVolumes(volumes: Readonly<Record<"master" | Bus, number>>): void;
  /** Every server message, before the client's own handlers (`world`: the client's state before it). */
  event(op: string, d: unknown, world: AudioWorld): void;
  cue(cue: CueId, play?: Play): void;
  /**
   * The effects bus, for a sound made as it is played (an arcade cabinet's own chip, hud/paydirt-sound.ts): the
   * player's volume and mute hold on it. Null until sound is unlocked, and while muted.
   */
  chip(): { context: AudioContext; out: AudioNode } | null;
  /** A rising cue conformed to a windup of `seconds`, heard `late` seconds in, so its rise peaks at the release. */
  windup(cue: CueId, seconds: number, late: number, play?: Play): void;
  stop(key: string): void;
  /** Keeps one keyed loop alive, gliding its level, rate and place; stop releases it. */
  hold(key: string, cue: CueId, amplitude: number, rate: number, at?: Vec3, rolloff?: keyof typeof PANNERS): void;
  /**
 * A player's shot (src/client/view/effects.ts): its first round leaves `at` (the muzzle) as the clip fires it
 * (beats.ts `firstRound`), heard there (yours in the head); `lands` is the target, `flight` seconds later
 * (src/client/shots.ts), where a round heard landing lands and a round in flight is carried to (TRAVEL).
 */
  shot(abilityId: string, local: boolean, at: Vec3, lands: Vec3, flight: number, seed: Seed, sourceId: string): void;
  /**
 * A hit landing at `at`, `seconds` from now (its blow struck, then its flight). `local`: the local player fired it.
 * `target`: what it struck: a machine's casing, a suit's shield (yours or another's), or the training bag's canvas.
 */
  hit(hit: Pick<ServerEvents["combat_hit"], "eventId" | "sourceId" | "targetId" | "abilityId" | "crit" | "defeated" | "interrupted" | "periodic" | "chain">,
    target: "machine" | "localPlayer" | "otherPlayer" | "bag", local: boolean, at: Vec3, seconds: number): void;
  /**
 * A bolt or missile leaving at the helm (space/index.ts `space_bolt`), as drawn: `position` and `velocity` now
 * (system coordinates) and `seconds` left to fly. Its gun is heard as it leaves (yours in the head, another ship's
 * at its muzzle, an enemy's `enemy_gun` there); a gun's bolt passing near the eye zips past as it does (FLYBY); a
 * missile's rocket is carried on it under `key` (`carry` moves it, `stop` ends it).
 */
  spaceBolt(bolt: { key: string; kind: "OWN" | "OTHER" | "ENEMY" | "MISSILE"; origin: Vec3; position: Vec3; velocity: Vec3; seconds: number; atYou: boolean }): void;
  /** Where a carried sound (`key`: a missile's rocket) is now, in system coordinates. */
  carry(key: string, at: Vec3): void;
  /** The player's own footfall: on a deck, or (`dust`) on ground under the sky. */
  footstep(seed: Seed, dust?: boolean): void;
  /** On foot (ZONE or INTERIOR), each frame. */
  frame(frame: AudioFrame): void;
  /** At the helm, each frame; null when the helm is left. */
  flight(frame: FlightSound | null): void;
  /** Dev only (`window.frontierAudio`). */
  trace(): readonly AudioTrace[];
  /** Dev only: the highest output sample over the last ~0.7 s (the meter's window), in dBFS (0 would be clipping). */
  peak(): number;
  /** Dev only: records the output for `ms` and returns it as base64 Ogg/WebM Opus. */
  record(ms: number): Promise<string>;
  /** Dev only: unique decoded PCM retained by cues and reverbs, plus browser-owned music streams. */
  memory(): { cueBytes: number; reverbBytes: number; musicDecodedBytes: number; streams: number; cues: number; budgetBytes: number };
}

declare global {
  interface Window {
    /** Dev-only (`?dev`): the audio trace, output peak, a recorder, and unlock (for scripted listens). */
    frontierAudio?: Pick<GameAudio, "trace" | "peak" | "record" | "unlock" | "memory">;
  }
}

const dbToGain = (db: number) => 10 ** (db / 20);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** A volume slider's 0–1 position as gain: squared, so equal steps sound roughly even and 0 is silence. */
const sliderGain = (position: number) => position * position;
/** Event-seeded pitch; takes exclude this listener's last take without advancing another event's stream. */
function audioDraws(cue: CueId, seed: Seed, jitter = false, last?: string): { name: string; rate: number } {
  const draw = random(`audio:${cue}:${seed}`);
  const takes = Object.hasOwn(VARIATIONS, cue) ? VARIATIONS[cue as keyof typeof VARIATIONS] : undefined;
  let name: string = cue;
  if (takes) {
    const previous = last === undefined ? -1 : (takes as readonly string[]).indexOf(last);
    const index = previous < 0 ? Math.floor(draw() * takes.length) : (previous + 1 + Math.floor(draw() * (takes.length - 1))) % takes.length;
    name = takes[index]!;
  }
  return { name, rate: jitter ? 1 + (draw() * 2 - 1) * JITTER : 1 };
}

/**
 * A room's reverb: two channels of decorrelated noise under an exponential decay to −60 dB at `seconds`, after a short
 * predelay, darkened as it decays by a one-pole low-pass whose coefficient climbs to REVERB.damping (a hall's highs
 * die before its lows). Normalised to unit energy, so the send level alone sets how wet a room is.
 */
function* synthesizeImpulse(sampleRate: number, seconds: number, seed: Seed = "audio:reverb"): Generator<void, Float32Array<ArrayBuffer>[], void> {
  const draw = random(seed);
  const length = Math.round(sampleRate * (seconds + REVERB.predelayS)), pre = Math.round(sampleRate * REVERB.predelayS);
  const channels: Float32Array<ArrayBuffer>[] = [];
  for (let channel = 0; channel < 2; channel++) {
    const out = new Float32Array(length);
    let low = 0, energy = 0;
    for (let i = pre; i < length; i++) {
      const t = (i - pre) / sampleRate, k = REVERB.damping * Math.min(1, t / seconds);
      low = low * k + (draw() * 2 - 1) * (1 - k);
      out[i] = low * Math.exp(-6.91 * t / seconds);
      energy += out[i]! * out[i]!;
      if ((i & 0x3fff) === 0) yield;
    }
    const norm = 1 / Math.sqrt(Math.max(energy, 1e-9));
    for (let i = pre; i < length; i++) out[i]! *= norm;
    channels.push(out);
  }
  return channels;
}

export function createAudio(options: { dev: boolean; heard?: (trackId: MusicTrack) => void }): GameAudio {
  let context: AudioContext | null = null;
  let buses: Record<Bus, GainNode> | null = null;
  /** The music tracks' own gain: the milestones dip it, the stingers on the music bus pass over it. */
  let musicDuck: GainNode | null = null;
  let output: AudioNode | null = null;
  let meter: AnalyserNode | null = null;
  let meterSamples: Float32Array<ArrayBuffer> | null = null;
  let muted = false, errorSound = true;
  /** The output's fade after the limiter (`PRESENCE`), and whether it is turned up (the game heard) or down. */
  let presence: GainNode | null = null, present = true;
  /** The page said it is leaving (`beforeunload`); a key or a click in it since means it stayed. */
  let leaving = false;
  /** Counts the presence's turns: a suspend waiting out its fade is dropped when the game comes back first. */
  let presenceTurn = 0;
  /** When each hit taken was last heard (the context's clock), for `TAKEN`. */
  const takenAt: Partial<Record<CueId, number>> = {};
  let master: GainNode | null = null;
  let volumes: Readonly<Record<"master" | Bus, number>> = { master: 1, music: 1, sfx: 1, ui: 1 };
  /** Each file's decode under way, so two asks share one. */
  const fileLoads = new Map<string, Promise<void>>();
  /** `arrived` is when loading may start (never behind the first flash). */
  let arrived = false;
  /** Each file decoded: its buffer, the gain that mixes it at its level, and where a one-shot's noise arrives (TIMING). */
  const buffers = new Map<string, { buffer: AudioBuffer; gain: number; arrival: number }>();
  const pendingPlays = new Map<string, { key?: string; cancelled: boolean }>();
  /**
   * The cue bank and its index (`CUE_BANK`), and the music's levels: asked for with the page, behind anything loading
   * now, and held. Any cue is then a decode away, and a track starts without a round trip for its level.
   */
  let bank: Promise<{ bytes: ArrayBuffer; index: Readonly<Record<string, CueEntry>> }> | null = null;
  const musicLevels: Promise<Record<string, { rms: number; duration: number }>> = fetchAsset("audio/music.json", "next").then(response => response.json());
  musicLevels.catch(() => undefined);
  /** Each music place playing (`PLAYLISTS`), heard or lingering. */
  const playlists = new Map<PlaylistPlace, Playlist>();
  const voices = new Set<Voice>();
  const keyed = new Map<string, Voice>();
  /** Each distinct reverb length's convolver, once built (`reverbStep`); rooms of one length share it. */
  const convolvers = new Map<number, ConvolverNode>();
  const REVERB_SECONDS = [...new Set(Object.values(ACOUSTICS).map(room => room.seconds))];
  /** Synthesized impulses not yet handed to a convolver, the sample rate they are for, and the one being made. */
  const impulses = new Map<number, Float32Array<ArrayBuffer>[]>();
  let impulseRate = 0, reverbTimer = 0;
  let synth: { seconds: number; run: Generator<void, Float32Array<ArrayBuffer>[], void> } | null = null;
  reverbSoon();
  let acoustic: Acoustic | null = null;
  const traced: AudioTrace[] = [];
  const TRACE_LIMIT = 4000;
  let selfId: string | null = null;
  let musicZone: string | null = null;
  let shipPosition: Vec3 | null = null, aboardShip: string | null = null;
  /** What the jukebox of the cabin aboard plays (shared/jukebox.ts `cabinMusic`), null for the area's music. */
  let cabinTrack: MusicTrack | null = null;
  const heardTracks = new Set<MusicTrack>();
  let inCombat = false, defeated = false;
  let leftCombatAt = -Infinity;
  let lastRoom: RoomId | null = null;
  let lastScene: Scene | null = null;
  /** The music place heard; undefined until first set. */
  let musicOn: PlaylistPlace | null | undefined;
  /** The listener (the panner's own copy, for the audible range and the trace's pan): at the helm, the origin. */
  let ear: Listener = { position: [0, 0, 0], forward: [0, 0, -1], up: [0, 1, 0] };
  /** At the helm, the chase camera in the system: every sound there is placed against it (`placed`). */
  let eye: Vec3 | null = null;
  /** The local player's last combat clock, so each `combat` is heard for what it changed. */
  let combat: CombatView | null = null;
  /** Each entity's statuses as last heard (the local player's from `combat`, the rest from their entity). */
  const statusesOf = new Map<string, readonly Status[]>();
  /** Each other player's weapon type in hand, so a change of weapon is heard. */
  const inHand = new Map<string, string>();
  /** Each enemy's content id, so it winds up, swings and falls with its own sounds. */
  const enemies = new Map<string, string>();
  /** The entities as the last message saw them (the client's live replica): where the idle machines hum. */
  let entities: ReadonlyMap<string, Entity> = new Map();
  let idleAt = -Infinity;
  /** Each entity's cast under way (action_start, or caught mid-cast on entering), so its end is heard as its release. */
  const casts = new Map<string, Cast>();
  /** Each machine's release scheduled on its strike (`startCast`), by the cast it ends. */
  const releases = new Map<string, ActionId>();
  /** The wreck whose loot window is open. */
  let lootOpen: string | null = null;
  /** Each shooter's last pulse (performance.now) and its count, which picks its voice slot. */
  const pulses = new Map<string, { at: number; count: number }>();
  /** No consecutive same take, listener-local even when some other client's event was inaudible here. */
  const lastTakes: Partial<Record<CueId, string>> = {};
  /** The helm's last frame, so a ride beginning or ending, a knock and a solid passing are heard. */
  let helm: { braking: boolean; flightPath: boolean; impact: number; clearance: number; flybyAt: number } | null = null;
  const helmShips = new Set<string>();

  function trace(row: Omit<AudioTrace, "at">) {
    if (!options.dev) return;
    traced.push({ at: performance.now(), ...row });
    if (traced.length > TRACE_LIMIT) traced.splice(0, traced.length - TRACE_LIMIT);
  }
  function ensureContext(): AudioContext {
    if (context) return context;
    const ctx = new AudioContext({ latencyHint: "interactive" });
    // A limiter before the speakers: nothing clips however many cues stack (Chrome's compressor looks ahead 6 ms).
    // Its threshold sits above any single cue's peak, so it only ever catches stacks and never flattens a lone shot;
    // the master trim offsets the compressor's automatic makeup gain (about +2.3 dB at this threshold and ratio).
    const limiter = new DynamicsCompressorNode(ctx, { threshold: -4, knee: 0, ratio: 20, attack: 0.001, release: 0.1 });
    master = new GainNode(ctx, { gain: dbToGain(MIX_DB.master) * sliderGain(volumes.master) });
    presence = new GainNode(ctx, { gain: 1 });
    master.connect(limiter).connect(presence).connect(ctx.destination);
    buses = {
      sfx: new GainNode(ctx, { gain: sliderGain(volumes.sfx) }), ui: new GainNode(ctx, { gain: sliderGain(volumes.ui) }),
      music: new GainNode(ctx, { gain: sliderGain(volumes.music) }),
    };
    for (const bus of Object.values(buses)) bus.connect(master);
    musicDuck = new GainNode(ctx, { gain: 1 });
    musicDuck.connect(buses.music);
    output = presence;
    if (options.dev) {
      meter = new AnalyserNode(ctx, { fftSize: 32768 });
      meterSamples = new Float32Array(meter.fftSize);
      presence.connect(meter);
    }
    context = ctx;
    reverbSoon();
    // Made while the game is unheard (muted, or left before the files load), it turns down and suspends before
    // anything plays.
    settle();
    return ctx;
  }

  function settle() {
    if (!context || !presence) return;
    const ctx = context, heard = !muted && !leaving && document.visibilityState === "visible";
    if (heard) void ctx.resume().then(() => {
      if (!present) return;
      for (const list of playlists.values()) resumeTrack(list);
    });
    if (heard === present) return;
    present = heard;
    const turn = ++presenceTurn;
    fadePresence(presence.gain, heard, ctx.currentTime);
    trace({ kind: "event", name: "presence", detail: heard ? "heard" : "left" });
    if (!heard) setTimeout(() => {
      if (turn !== presenceTurn) return;
      if (muted) for (const voice of [...voices]) fadeOut(voice, 0);
      for (const list of playlists.values()) list.media?.pause();
      void ctx.suspend();
    }, PRESENCE.fadeS * 1000 + PRESENCE.marginMs);
  }
  function evictCues() {
    let bytes = 0;
    for (const { buffer } of buffers.values()) bytes += decodedBytes(buffer);
    if (bytes <= CUE_BUDGET_BYTES) return;
    evictDecoded(buffers, new Set([...voices].map(voice => voice.name)));
  }
  /** The cue bank, asked for once; a cue asked to play (`now`) takes it ahead of every prefetch still on its way. */
  function cueBank(priority: Priority): NonNullable<typeof bank> {
    if (bank) {
      if (priority === "now") for (const file of [CUE_BANK, CUE_INDEX]) promote(file);
      return bank;
    }
    const loading = Promise.all([fetchAsset(CUE_BANK, priority).then(response => response.arrayBuffer()),
      fetchAsset(CUE_INDEX, priority).then(response => response.json() as Promise<Record<string, CueEntry>>)])
      .then(([bytes, index]) => ({ bytes, index }));
    loading.catch(() => { if (bank === loading) bank = null; });
    return bank = loading;
  }
  /** Decodes a cue file from the bank: it mixes at the level and lands on the moment the build measured (`CueEntry`). */
  function loadFile(name: string, urgent: boolean): Promise<void> {
    if (buffers.has(name)) return Promise.resolve();
    const held = cueBank(urgent ? "now" : "next"), known = fileLoads.get(name);
    if (known) return known;
    if (streams(name)) throw new Error(`Music must stream: ${name}`);
    const ctx = ensureContext();
    const loading = (async () => {
      try {
        const { bytes, index } = await held, entry = index[name];
        if (!entry) throw new Error("not in the cue bank");
        // Decoding takes the bytes it is given: a copy of the file's, so the bank stays whole.
        const buffer = await ctx.decodeAudioData(bytes.slice(entry.at, entry.at + entry.bytes));
        buffers.set(name, { buffer, gain: dbToGain(MIX[cueOfFile(name)].level) / Math.max(1e-6, entry.level), arrival: entry.arrival });
        evictCues();
      } catch (error) {
        console.warn(`audio: ${name} unavailable`, error);
      } finally {
        fileLoads.delete(name);
      }
    })();
    fileLoads.set(name, loading);
    return loading;
  }
  /** A scene's likely cues, decoded ahead (off the main thread). */
  function preload(scene: Scene | null) {
    for (const cue of cuesForScene(scene)) void loadFile(cue, false);
  }
  /** Starts a place's music on a track of its own at random, or keeps it from stopping now it is wanted again. */
  function startPlaylist(place: PlaylistPlace) {
    const known = playlists.get(place);
    if (known) {
      clearTimeout(known.linger);
      known.linger = undefined;
      return;
    }
    const gain = new GainNode(context!, { gain: 0 });
    gain.connect(musicDuck!);
    // Each page load starts each place somewhere in its list (a draw of its own, not a game die).
    const turn = Math.floor(random(`${place}:${performance.timeOrigin}`)() * tracksOf(place).length);
    const list: Playlist = { place, gain, turn, cue: null, media: null, source: null, level: null, nextAt: 0 };
    playlists.set(place, list);
    nextTrack(list, 0);
  }
  function releaseTrack(list: Playlist) {
    const media = list.media;
    list.media = null;
    if (media) {
      media.onended = media.onplaying = media.onerror = null;
      media.pause();
      media.removeAttribute("src");
      media.load();
    }
    list.source?.disconnect();
    list.level?.disconnect();
    list.source = list.level = null;
  }
  function resumeTrack(list: Playlist) {
    if (!context || !present || context.state !== "running") return;
    // A place's music primed behind the loading cover (`primeMusic`) waits, buffered, for the scene to come into view.
    if (!arrived && list.place !== "MENU") return;
    if (list.nextAt > context.currentTime) {
      clearTimeout(list.next);
      list.next = window.setTimeout(() => resumeTrack(list), (list.nextAt - context.currentTime) * 1000);
      return;
    }
    if (list.media) void list.media.play().catch(error => {
      trace({ kind: "event", name: "music blocked", detail: String(error) });
    });
  }
  /**
   * The element streams directly from its asset URL; no fetchAsset/blob or whole-track PCM ever enters JS. Made at the
   * start of the gap before it, it buffers its opening through the gap, so it starts on time.
   */
  function nextTrack(list: Playlist, delayS: number) {
    const tracks = tracksOf(list.place), cue = tracks[list.turn++ % tracks.length]!;
    releaseTrack(list);
    list.cue = cue;
    list.nextAt = context!.currentTime + delayS;
    void musicLevels.then(levels => {
      if (playlists.get(list.place) !== list || list.cue !== cue) return;
      const measured = levels[cue]!;
      const media = new Audio(), ctx = context!;
      media.preload = "auto";
      media.crossOrigin = "anonymous";
      media.src = assetUrl(audioFile(cue));
      const source = ctx.createMediaElementSource(media);
      const level = new GainNode(ctx, { gain: dbToGain(MIX[cue].level) / measured.rms });
      source.connect(level).connect(list.gain);
      list.media = media; list.source = source; list.level = level;
      media.onplaying = () => {
        trace({ kind: "event", name: "music", detail: `${list.place} ${cue}` });
        heardTrack(list);
      };
      media.onended = () => {
        if (list.media === media) nextTrack(list, PLAYLIST.gapS);
      };
      media.onerror = () => trace({ kind: "event", name: "music unavailable", detail: `${cue}: ${media.error?.message}` });
      resumeTrack(list);
    }).catch(error => console.warn(`audio: ${cue} unavailable`, error));
  }
  function stopPlaylist(list: Playlist) {
    playlists.delete(list.place);
    clearTimeout(list.linger);
    clearTimeout(list.next);
    releaseTrack(list);
    list.gain.disconnect();
  }
  function heardTrack(list: Playlist) {
    if (!list.cue || list.place === "MENU" || list.place.startsWith("JUKEBOX:") || musicOn !== list.place || !present ||
      !volumes.master || !volumes.music || list.media?.paused || heardTracks.has(list.cue)) return;
    heardTracks.add(list.cue);
    options.heard?.(list.cue);
  }
  /** The place heard comes up to its level, starting if it was not playing; every other fades out and lingers. */
  function heed() {
    if (!context) return;
    const on = musicOn;
    if (on && (arrived || on === "MENU")) startPlaylist(on);
    for (const list of playlists.values()) {
      // Before the first scene is in view only the menu is heard; a place primed for it comes up as it appears.
      const heard = list.place === on && (arrived || list.place === "MENU");
      list.gain.gain.setTargetAtTime(heard ? 1 : 0, context.currentTime, FADE.music);
      if (heard) heardTrack(list);
      if (!heard) list.linger ??= window.setTimeout(() => stopPlaylist(list), PLAYLIST.lingerS * 1000);
    }
  }
  /** The music the listener's place wants, crossing from one place to another slowly. */
  function hearMusic(place: PlaylistPlace | null) {
    if (place === musicOn) return;
    musicOn = place;
    heed();
    trace({ kind: "room", name: place ? `${place} music` : "no music" });
  }
  /**
   * The first scene's music, primed as its session arrives, behind the loading cover: its first track buffers, so it
   * starts as the scene comes into view instead of a stream's start-up later. Unheard until then (`heed`, `resumeTrack`).
   */
  function primeMusic(scene: Scene) {
    const wanted = musicFor(scene);
    if (!arrived && context && wanted) startPlaylist(wanted);
  }
  /** The music a scene wants: in a cabin, its jukebox's track, else its place's (`musicArea`). */
  function musicFor(scene: Scene): PlaylistPlace | null {
    const area = musicArea(scene === "ZONE" ? musicZone : null, shipPosition);
    const selected = scene === "INTERIOR" ? cabinTrack : null;
    return selected ? `JUKEBOX:${selected}` : area ?? null;
  }
  /** Queues the next slice of the reverbs' work: synthesis while there is any, then a convolver per ready impulse once there is a context. */
  function reverbSoon() {
    if (reverbTimer) return;
    const more = synth || REVERB_SECONDS.some(seconds => !impulses.has(seconds) && !convolvers.has(seconds)) || (context && impulses.size > 0);
    if (more) reverbTimer = window.setTimeout(reverbStep, 0);
  }
  /**
   * The reverbs are made a few milliseconds at a time between frames from page load (a room's whole impulse takes
   * tens of milliseconds, all of them half a second), for the sample rate the context will most likely have, and redone
   * for the real one if it differs. A room whose reverb is not built yet is heard dry, never waited on.
   */
  function reverbStep() {
    reverbTimer = 0;
    const ctx = context, rate = ctx?.sampleRate ?? REVERB.guessRate;
    if (rate !== impulseRate) { impulseRate = rate; impulses.clear(); synth = null; }
    if (ctx) for (const [seconds, channels] of impulses) {
      // One convolver a step: handing it its buffer prepares its transform.
      const buffer = new AudioBuffer({ numberOfChannels: 2, length: channels[0]!.length, sampleRate: rate });
      channels.forEach((data, i) => buffer.copyToChannel(data, i));
      const convolver = new ConvolverNode(ctx, { buffer, disableNormalization: true });
      convolver.connect(buses!.sfx);
      convolvers.set(seconds, convolver);
      impulses.delete(seconds);
      reverbSoon();
      return;
    }
    const started = performance.now();
    while (performance.now() - started < REVERB.sliceMs) {
      if (!synth) {
        const seconds = REVERB_SECONDS.find(each => !impulses.has(each) && !convolvers.has(each));
        if (seconds === undefined) break;
        synth = { seconds, run: synthesizeImpulse(rate, seconds) };
      }
      const step = synth.run.next();
      if (step.done) { impulses.set(synth.seconds, step.value); synth = null; }
    }
    reverbSoon();
  }
  function release(voice: Voice) {
    if (voice.done) return;
    voice.done = true;
    voices.delete(voice);
    if (voice.key && keyed.get(voice.key) === voice) keyed.delete(voice.key);
    voice.source.disconnect();
    voice.gain.disconnect();
    voice.panner?.disconnect();
    evictCues();
  }
  function fadeOut(voice: Voice, ms: number = FADE.stopMs) {
    if (voice.done || !context) return;
    const t = context.currentTime;
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, t);
    voice.gain.gain.linearRampToValueAtTime(0, t + ms / 1000);
    voice.source.stop(t + ms / 1000);
    release(voice);
  }
  /** Dips the music while a `duck` cue plays. */
  function duck(seconds: number) {
    if (!context || !musicDuck) return;
    const t = context.currentTime, g = musicDuck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(dbToGain(MIX_DB.duck), t, FADE.duckIn);
    g.setTargetAtTime(1, t + seconds, FADE.duckOut);
  }
  /** Where `at` sits for the panners: on foot as it is; at the helm against the eye (the listener stands at the origin,
 * so the panners never see the system's 64-bit coordinates). */
  const placed = (at: Vec3): Vec3 => eye ? [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]] : at;
  /** Puts a panner at `at` at the context's time `t`, or ramps it there over `rampS` seconds. */
  function setPosition(panner: PannerNode, at: Vec3, t: number, rampS = 0) {
    if (rampS) {
      const end = t + rampS;
      panner.positionX.linearRampToValueAtTime(at[0], end);
      panner.positionY.linearRampToValueAtTime(at[1], end);
      panner.positionZ.linearRampToValueAtTime(at[2], end);
    } else {
      panner.positionX.setValueAtTime(at[0], t);
      panner.positionY.setValueAtTime(at[1], t);
      panner.positionZ.setValueAtTime(at[2], t);
    }
  }
  /** Moves a playing voice to `at` (world coordinates on foot, system coordinates at the helm). */
  function move(voice: Voice, at: Vec3) {
    if (!context || !voice.panner) return;
    if (eye) {
      const world = voice.world;
      if (world) {
        world.at[0] = at[0]; world.at[1] = at[1]; world.at[2] = at[2];
        world.velocity = undefined;
        world.since = context.currentTime;
      } else voice.world = { at: [...at], since: context.currentTime };
    } else if (voice.panner.positionX.value !== at[0] || voice.panner.positionY.value !== at[1] || voice.panner.positionZ.value !== at[2])
      setPosition(voice.panner, at, context.currentTime);
  }
  function play(name: string, play: Play = {}): Voice | null {
    const cue = cueOfFile(name), mix: Mix = MIX[cue];
    if (!context || muted || context.state !== "running" || (cue === "ui_deny" && !errorSound)) return null;
    const draws = play.seed === undefined ? undefined : audioDraws(cue, play.seed, play.jitter, lastTakes[cue]);
    name = draws?.name ?? name;
    if (draws) lastTakes[cue] = name;
    const loaded = buffers.get(name);
    if (!loaded) {
      trace({ kind: "unloaded", name, detail: play.why });
      const askedAt = context.currentTime;
      if (play.loop) void loadFile(name, true);
      else if (!pendingPlays.has(name)) {
        const pending = { key: play.key, cancelled: false };
        pendingPlays.set(name, pending);
        void loadFile(name, true).then(() => {
          pendingPlays.delete(name);
          if (pending.cancelled || !buffers.has(name) || !context || !present) return;
          const elapsed = context.currentTime - askedAt;
          if (elapsed > Math.max(0.25, play.when ?? play.delayS ?? 0)) return;
          const delayed = { ...play, seed: undefined, rate: play.rate ?? draws?.rate };
          if (play.when !== undefined) delayed.when = Math.max(0, play.when - elapsed);
          if (play.delayS !== undefined) delayed.delayS = Math.max(0, play.delayS - elapsed);
          playCue(name, delayed);
        });
      }
      return null;
    }
    buffers.delete(name);
    buffers.set(name, loaded);
    const ctx = context, now = ctx.currentTime, rate = play.rate ?? draws?.rate ?? 1;
    // Its moment: its noise lands `when` from now (TIMING); a rise or a round leaving starts `delayS` from now instead.
    const timing = play.when === undefined ? { delay: play.delayS ?? 0, skip: 0, late: 0 } : landing(loaded.arrival, rate, play.when);
    const start = now + timing.delay, lands = start + Math.max(0, loaded.arrival - (play.offset ?? 0) - timing.skip) / rate;
    // A hit taken, in the head, is heard at most once every `TAKEN.gapS`, by when it lands.
    if (TAKEN.cues[cue] && !play.at) {
      if (lands - (takenAt[cue] ?? -Infinity) < TAKEN.gapS) {
        trace({ kind: "dropped", name, detail: `${play.why ?? ""} within ${TAKEN.gapS} s of the last` });
        return null;
      }
      takenAt[cue] = lands;
    }
    // A sound beyond its panner's reach is not heard; on foot, one in another room comes through the wall.
    const rolloff = play.rolloff ?? (eye ? "space" : "world"), rel = play.at && placed(play.at);
    const metres = rel ? Math.hypot(rel[0] - ear.position[0], rel[1] - ear.position[1], rel[2] - ear.position[2]) : 0;
    if (metres > PANNERS[rolloff].audibleM) {
      trace({ kind: "dropped", name, detail: `${play.why ?? ""} beyond ${PANNERS[rolloff].audibleM} m` });
      return null;
    }
    const there = play.at && !eye && lastScene === "ZONE" && lastRoom ? zoneGeometry(zoneOfLayout(lastRoom)).roomAt(play.at[0], play.at[2]) : null;
    const occluded = !!there && !!lastRoom && there !== lastRoom;
    const priority = play.priority ?? mix.priority;
    if (play.key) {
      const previous = keyed.get(play.key);
      if (previous) fadeOut(previous);
    }
    const room = admit([...voices], cue, priority);
    if (!room) {
      trace({ kind: "dropped", name, detail: `${play.why ?? ""} crowded` });
      return null;
    }
    for (const victim of room) fadeOut(victim, 10);
    const source = new AudioBufferSourceNode(ctx, { buffer: loaded.buffer, loop: !!play.loop, playbackRate: rate });
    const level = loaded.gain * dbToGain((play.gainDb ?? 0) + (occluded ? OCCLUDED.gainDb : 0));
    const gain = new GainNode(ctx, { gain: level });
    // A lead-in cut short fades in so the cut never clicks; a round landing fades out as it lands.
    if (timing.skip > 0) {
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level, start + TIMING.fadeInS);
    }
    const end = play.untilS === undefined ? null : start + play.untilS;
    if (end !== null) {
      gain.gain.setValueAtTime(level, Math.max(start + TIMING.fadeInS, end - TRAVEL.fadeS));
      gain.gain.linearRampToValueAtTime(0, end);
    }
    let node: AudioNode = source;
    if (occluded) node = node.connect(new BiquadFilterNode(ctx, { type: "lowpass", frequency: OCCLUDED.lowpassHz }));
    node.connect(gain);
    let panner: PannerNode | undefined;
    let out: AudioNode = gain;
    if (rel) {
      const { refDistance, maxDistance, rolloffFactor } = PANNERS[rolloff];
      panner = new PannerNode(ctx, {
        panningModel: "equalpower", distanceModel: "inverse", refDistance, maxDistance, rolloffFactor,
        positionX: rel[0], positionY: rel[1], positionZ: rel[2],
      });
      // On foot a moving sound rides its path on the panner's own ramps; at the helm `world` places it every frame.
      if (play.velocity && !eye) {
        const v = play.velocity, span = end === null ? loaded.buffer.duration / rate : end - start;
        const from = [0, 1, 2].map((k) => rel[k]! + v[k]! * timing.delay) as Vec3;
        setPosition(panner, from, start);
        [panner.positionX, panner.positionY, panner.positionZ].forEach((axis, k) => axis.linearRampToValueAtTime(from[k]! + v[k]! * span, start + span));
      }
      out = gain.connect(panner);
    }
    out.connect(buses![mix.bus]);
    // The world's sounds and the player's own sound in the room: the room answers them.
    const reverb = acoustic && convolvers.get(acoustic.seconds);
    if (mix.bus === "sfx" && acoustic && reverb && !play.loop) out.connect(new GainNode(ctx, { gain: dbToGain(acoustic.sendDb) })).connect(reverb);
    const voice: Voice = {
      name, cue, key: play.key, priority, started: now, source, gain, panner, done: false, level: loaded.gain, lands,
      gainTarget: gain.gain.value, rateTarget: source.playbackRate.value,
      ...(eye && play.at ? { world: { at: [...play.at], velocity: play.velocity, since: now } } : {}),
    };
    source.onended = () => release(voice);
    source.start(start, clamp((play.offset ?? 0) + timing.skip, 0, loaded.buffer.duration - 0.01));
    if (end !== null) source.stop(end);
    voices.add(voice);
    if (play.key) keyed.set(play.key, voice);
    if (mix.duck && play.duck !== false) duck(loaded.buffer.duration / rate);
    trace({
      kind: "cue", name, detail: play.why, latencyMs: Math.round((ctx.baseLatency + (ctx.outputLatency || 0)) * 1000),
      ...(play.when === undefined ? {} : { momentMs: Math.round(play.when * 1000) }), arrivesMs: Math.round((lands - now) * 1000),
      ...(rel ? { pan: Math.round(panOf(ear, rel) * 100) / 100, metres: Math.round(metres * 10) / 10 } : {}),
    });
    return voice;
  }
  const playCue = play;
  function stop(key: string) {
    for (const pending of pendingPlays.values()) if (pending.key === key) pending.cancelled = true;
    const voice = keyed.get(key);
    if (!voice) return;
    fadeOut(voice);
    trace({ kind: "stop", name: voice.name, detail: key });
  }
  /**
 * A loop that follows the game: started under `key` the first time it is held, then each call glides its amplitude
 * (0–1 of its mixed level), its rate and its place.
 */
  function hold(key: string, cue: CueId, amp: number, rate: number, at?: Vec3, rolloff?: keyof typeof PANNERS) {
    const voice = keyed.get(key) ?? play(cue, { key, loop: true, gainDb: -Infinity, rate, at, rolloff, why: key });
    if (!voice || !context) return;
    const t = context.currentTime;
    const level = voice.level * amp;
    if (level !== voice.gainTarget) {
      voice.gainTarget = level;
      voice.gain.gain.setTargetAtTime(level, t, FLIGHT.glide);
    }
    if (rate !== voice.rateTarget) {
      voice.rateTarget = rate;
      voice.source.playbackRate.setTargetAtTime(rate, t, FLIGHT.glide);
    }
    if (at) move(voice, at);
  }
  /** The rate that stretches a rising cue onto `seconds`, and where to start when it began `late` seconds ago. */
  function fit(name: string, seconds: number, late = 0) {
    const duration = buffers.get(name)?.buffer.duration ?? seconds;
    const rate = clamp(duration / Math.max(0.05, seconds + late), RATE.min, RATE.max);
    return { rate, offset: late * rate };
  }
  function setListener(listener: Listener) {
    const l = context!.listener, t = context!.currentTime;
    ear = { position: [...listener.position], forward: [...listener.forward], up: [...listener.up] };
    if (l.positionX) {
      l.positionX.setValueAtTime(listener.position[0], t);
      l.positionY.setValueAtTime(listener.position[1], t);
      l.positionZ.setValueAtTime(listener.position[2], t);
      l.forwardX.setValueAtTime(listener.forward[0], t);
      l.forwardY.setValueAtTime(listener.forward[1], t);
      l.forwardZ.setValueAtTime(listener.forward[2], t);
      l.upX.setValueAtTime(listener.up[0], t);
      l.upY.setValueAtTime(listener.up[1], t);
      l.upZ.setValueAtTime(listener.up[2], t);
    } else {
      l.setPosition(...listener.position);
      l.setOrientation(...listener.forward, ...listener.up);
    }
  }
  /** Where the listener is: its music, its room's reverb, and the hatch and clamps between cabin and helm. */
  function place(scene: Scene, room: RoomId | null) {
    if (scene === "ZONE" && room && room !== lastRoom) {
      lastRoom = room;
      trace({ kind: "room", name: room });
    }
    if (scene !== lastScene) {
      if (lastScene === "INTERIOR" && scene === "HELM") play("ship_board", { why: "helm" });
      if (lastScene === "HELM" && scene === "INTERIOR") play("dock", { why: "cabin" });
      lastScene = scene;
      if (arrived) preload(scene);
    }
    const where = scene === "ZONE" ? lastRoom : null;
    hearMusic(musicFor(scene));
    acoustic = where ? ACOUSTICS[where] ?? null : scene === "INTERIOR" ? ACOUSTICS.CABIN : null;
    const cabin = scene === "INTERIOR";
    if (cabin && !keyed.has("cabin") && buffers.has("engine_loop"))
      play("engine_loop", { key: "cabin", loop: true, rate: CABIN_RATE, gainDb: MIX_DB.cabin, why: scene });
    else if (!cabin && keyed.has("cabin")) stop("cabin");
  }
  /** The nearest few machines hum where they stand; the rest fall quiet. */
  function idle(listener: Vec3, now: number) {
    const humming = new Set<string>();
    if (now - idleAt < IDLE.everyMs) {
      for (const key of keyed.keys()) if (key.startsWith("idle:")) humming.add(key.slice(5));
    } else {
      idleAt = now;
      const near: { id: string; d: number }[] = [];
      for (const entity of entities.values()) {
        if (!entity.enemyId || entity.defeated) continue;
        const [x, y, z] = entity.motion.position, d = Math.hypot(x - listener[0], y - listener[1], z - listener[2]);
        if (d <= IDLE.rangeM) near.push({ id: entity.id, d });
      }
      for (const { id } of near.sort((a, b) => a.d - b.d).slice(0, IDLE.count)) humming.add(id);
      for (const key of [...keyed.keys()]) if (key.startsWith("idle:") && !humming.has(key.slice(5))) {
        const voice = keyed.get(key);
        if (voice) fadeOut(voice, FADE.statusMs);
      }
    }
    for (const id of humming) {
      const entity = entities.get(id), rate = entity?.enemyId ? CONTENT.enemies[entity.enemyId]?.sounds.idleRate : undefined;
      if (!entity || rate === undefined) continue;
      hold(`idle:${id}`, "machine_idle", 1, rate, body(entity));
    }
  }
  /** Every helm loop and other ship's engine stops. */
  function leaveHelm() {
    for (const key of HELM_KEYS) stop(key);
    for (const id of helmShips) stop(`ship:${id}`);
    helmShips.clear();
    helm = null;
    eye = null;
  }
  function flight(f: FlightSound) {
    const t = performance.now(), speedFrac = clamp(f.speed / Math.max(1, f.maxSpeed), 0, 1.5);
    const rushFrac = clamp(f.speed / Math.max(1, f.maxSpeed), 0, 1), warping = f.flightPath;
    // The nearest solid's surface, for the rush and the flyby: a sphere of FLIGHT.nearM about the ship.
    let clearance = Infinity, toward: Vec3 | null = null;
    const solids: Collider[] = [];
    f.world.colliders(f.position, FLIGHT.nearM, (c) => solids.push(c));
    for (const c of solids) {
      const touch = contact(f.position, FLIGHT.nearM, c);
      if (touch && FLIGHT.nearM - touch.depth < clearance) {
        clearance = FLIGHT.nearM - touch.depth;
        toward = touch.normal;
      }
    }
    const near = clamp(1 - clearance / FLIGHT.nearM, 0, 1);
    const was = helm ?? { braking: f.braking, flightPath: f.flightPath, impact: f.impact, clearance, flybyAt: -Infinity };
    hold("helm:engine", "engine_loop", warping ? 0.6 : 0.5 + 0.5 * f.throttle, 0.8 + 0.4 * speedFrac);
    hold("helm:thrust", "thrust_loop", warping ? 0.3 : f.throttle ** 1.3, 0.85 + 0.3 * speedFrac);
    hold("helm:rush", "speed_rush", warping ? 0.25 : rushFrac ** 2 * (0.5 + 0.5 * near) * 2, 0.8 + 0.5 * rushFrac);
    if (helm) {
      if (f.braking && !was.braking && f.speed > 5) play("airbrake", { why: "brake" });
      if (f.impact - was.impact > FLIGHT.collide) play("ship_collide", { gainDb: 20 * Math.log10(clamp(f.impact, 0.3, 1)), why: `impact ${f.impact.toFixed(2)}` });
      if (toward && clearance < FLIGHT.flybyM && was.clearance >= FLIGHT.flybyM && speedFrac > FLIGHT.flybySpeed && t - was.flybyAt > FLIGHT.flybyGapMs) {
        const surface = [0, 1, 2].map((k) => f.position[k]! - toward![k]! * clearance) as Vec3;
        play("flyby", { at: surface, gainDb: 20 * Math.log10(clamp(speedFrac, 0.5, 1)), why: "flyby" });
        was.flybyAt = t;
      }
      if (f.flightPath !== was.flightPath) {
        play(f.flightPath ? "warp_engage" : "warp_drop", { why: "flight path" });
      }
    }
    hold("helm:warp", "warp_loop", warping ? 1 : 0, 1);
    helm = { braking: f.braking, flightPath: f.flightPath, impact: f.impact, clearance, flybyAt: was.flybyAt };
    // The nearest few other ships' engines, where they are.
    const flying = f.ships.filter((s) => s.activity === "FLYING" || s.activity === "FLIGHT_PATH")
      .map((s) => ({ ...s, d: Math.hypot(...placed(s.position)) })).filter((s) => s.d <= FLIGHT.shipRangeM)
      .sort((a, b) => a.d - b.d).slice(0, FLIGHT.ships);
    for (const id of helmShips) if (!flying.some((s) => s.id === id)) stop(`ship:${id}`);
    helmShips.clear();
    for (const s of flying) {
      helmShips.add(s.id);
      hold(`ship:${s.id}`, "thrust_loop", s.activity === "FLYING" ? 0.6 : 1, s.activity === "FLYING" ? 0.95 : 1.15, s.position);
    }
  }

  function combatState(next: { inCombat: boolean; defeated: boolean } | null | undefined, arriving = false) {
    const now = performance.now();
    const engaged = !!next?.inCombat, down = !!next?.defeated;
    if (!arriving && engaged && !inCombat && now - leftCombatAt >= STINGER_REST_MS) play("sting_fight_start", { why: "engage" });
    if (!arriving && down && !defeated) play("player_defeat", { why: "defeat" });
    if (!engaged && inCombat) leftCombatAt = now;
    inCombat = engaged;
    defeated = down;
  }
  /** The shooter's pulse count after this pulse: its voice slots alternate, so its stream holds at most `PULSE.voices`. */
  function pulsed(sourceId: string): number {
    const pulse = pulses.get(sourceId) ?? { at: 0, count: 0 };
    pulses.set(sourceId, { at: performance.now(), count: pulse.count + 1 });
    return pulse.count + 1;
  }
  /** Where an entity's sounds come from: its body. */
  function body(entity: Entity | undefined): Vec3 | undefined {
    if (!entity) return undefined;
    const [x, y, z] = entity.motion.position;
    return [x, y + BODY_LIFT, z];
  }
  /** An entity left the local player's world: its loops, cast and channel stop, and nothing more is known of it. */
  function forget(id: string) {
    for (const status of statusesOf.get(id) ?? []) {
      const voice = keyed.get(`status:${id}:${status.id}`);
      if (voice) fadeOut(voice, FADE.statusMs);
    }
    stop(`cast:${id}`);
    stop(`release:${id}`);
    stop(`idle:${id}`);
    statusesOf.delete(id);
    inHand.delete(id);
    enemies.delete(id);
    casts.delete(id);
    releases.delete(id);
    pulses.delete(id);
  }
  /**
 * A new weapon taken in hand: the old one latches onto the suit as the hand empties, then the new one is drawn (each by
 * its weapon type's sounds).
 */
  function swap(from: string, to: string, at: Vec3 | undefined, gainDb: number) {
    const holster = CONTENT.weaponTypes[from]?.sounds.holster;
    const draw = CONTENT.weaponTypes[to]?.sounds.draw;
    if (holster && isCue(holster)) play(holster, { at, gainDb, when: 0, why: `swap ${from}` });
    if (draw && isCue(draw)) play(draw, { at, gainDb, when: holster ? SWAP_DRAW_S : 0, why: `swap ${to}` });
  }
  /**
 * What an entity's statuses changed, as sound: a status starting is its ability's sound (Overclock's spin-up,
 * Redline's whoosh, Blinding Burst's flash at the machine it blinds), and its loop while it lasts. `quiet` (a first
 * sighting) only starts the loops of statuses already running.
 */
  function statuses(id: string, next: readonly Status[], quiet: boolean, position: Vec3 | undefined) {
    const before = quiet ? undefined : statusesOf.get(id);
    statusesOf.set(id, next);
    const local = id === selfId, at = local ? undefined : position;
    for (const status of next) {
      const entry = statusEntry(status.id);
      if (before?.some((was) => was.id === status.id && was.startAt === status.startAt)) continue;
      const mine = status.sourceId === selfId;
      const sound = { at, gainDb: mine ? 0 : MIX_DB.other, rolloff: mine ? "near" : "world", why: status.id } as const;
      if (!quiet) {
        trace({ kind: "event", name: "status", detail: `${id} +${status.id}` });
        // A self-cast buff is heard as the body tells it (its gesture's `moment`); anything else as it takes hold.
        const action = status.sourceId === id && status.abilityId ? presentationOf(status.abilityId)?.gesture : undefined;
        const cue = status.abilityId && abilitySound(status.abilityId);
        if (cue && (entry?.sound.heard ?? true) && isCue(cue))
          play(cue, { ...sound, when: action ? gestureMoment(action) : 0, ...(mine ? {} : { priority: MIX.impact_machine.priority }) });
      }
      // A recast keeps its loop.
      const loop = entry?.sound.loop, key = `status:${id}:${status.id}`;
      if (loop && (local || loop.everyone) && !keyed.has(key) && isCue(loop.cue)) play(loop.cue, { ...sound, key, loop: true });
    }
    for (const status of before ?? []) {
      if (next.some((now) => now.id === status.id)) continue;
      trace({ kind: "event", name: "status", detail: `${id} -${status.id}` });
      const voice = keyed.get(`status:${id}:${status.id}`);
      if (voice) fadeOut(voice, FADE.statusMs);
    }
  }
  /** The local player's combat clock: its statuses, the auto's tail when it stops, and its Surge and Focus. */
  function observe(next: CombatView, quiet: boolean) {
    const before = quiet ? null : combat;
    combat = next;
    if (selfId) statuses(selfId, next.statuses, quiet, undefined);
    if (!before) return;
    const pulse = selfId ? pulses.get(selfId) : undefined;
    if (before.auto?.targetId && !next.auto?.targetId && pulse && performance.now() - pulse.at <= PULSE.tailMs)
      play("pulse_tail", { why: "auto off" });
    const surge = next.meters.SURGE?.value ?? 0;
    if (surge > (before.meters.SURGE?.value ?? 0)) play("surge_tick", { why: `surge ${surge}` });
  }
  /** Seconds into its clip that the person's gesture `name` tells: where its sound lands. */
  const gestureMoment = (name: string): number => PERSON_SET.actions[name]?.moment ?? 0;
  /**
 * A cast heard from its start, `late` seconds in: an enemy's windup (by its move's verb), or a charge (the local
 * player's in the head, another's where they stand).
 */
  function startCast(id: string, action: Cast, enemy: boolean, at: Vec3 | undefined, late: number) {
    casts.set(id, action);
    const key = `cast:${id}`, why = `${action.abilityId} ${id}`;
    const seconds = Math.max(0, action.endAt - action.startAt) / 1000 - late;
    const attack = enemy ? telegraphVerb(action.abilityId) : undefined;
    if (attack) {
      play(attack.windup, { at, key, rolloff: "near", ...fit(attack.windup, seconds, late), why });
      // The release lands on the strike, the windup's end (anim/machines/common.ts `windup`), its lead-in (a lunge's
      // whoosh, a sweep's rush) started ahead of it; a cast cut short stops it unheard (`action_end`).
      const scheduled = attack.release && play(attack.release, { at, key: `release:${id}`, rolloff: "near", when: seconds, why: `${why} release` });
      if (scheduled) releases.set(id, action.actionId);
    } else {
      const ability = CONTENT.abilities[action.abilityId];
      // A cast that shows itself as it takes hold (its `presentation.release`) is heard then, by its own cue.
      const cast = presentationOf(action.abilityId)?.release?.on === "START" ? abilitySound(action.abilityId) : undefined;
      if (cast && isCue(cast)) {
        play(cast, { at: id === selfId ? undefined : at, why });
        return;
      }
      if ((!action.channel && ability?.kind !== "CHARGED") || seconds <= 0) return;
      // The weapon's own charge and channel loops (the launcher's pressure rise, the lightning gun's capacitor), else the shared ones.
      const sounds = CONTENT.weaponTypes[presentationType(action.abilityId)]?.sounds;
      const own = action.channel ? sounds?.channel : sounds?.charge;
      const cue = own && isCue(own) ? own : action.channel ? "recharge" : "charge_loop";
      const fitSound = action.channel ? { loop: true, untilS: seconds } : fit(cue, seconds, late);
      if (id === selfId) play(cue, { key, ...fitSound, why });
      else play(cue, { at, key, priority: MIX.impact_machine.priority, gainDb: MIX_DB.other, ...fitSound, why });
    }
  }
  /** Seconds a cast had run when an entity sampled at `asOf` came into view: a lower bound, since its motion
 * may have been sampled before it was sent. */
  const lateBy = (asOf: number, startAt: number) => Math.max(0, asOf - startAt) / 1000;
  /** One message, heard against the world as it stood before it. */
  function hear(message: ServerMessage, world: AudioWorld) {
    switch (message.op) {
      case "session_ready": {
        const d = message.d;
        if (selfId !== d.player.id) heardTracks.clear();
        selfId = d.player.id;
        musicZone = d.shard.kind === "ZONE" ? d.shard.id : null;
        aboardShip = d.space?.ship.id ?? null;
        shipPosition = d.space?.state.state.position ?? null;
        cabinTrack = d.space ? cabinMusic(d.space.interior) : null;
        const character = d.zone?.character ?? (world.character?.id === selfId ? world.character : null);
        for (const track of character?.music.unlocked ?? []) heardTracks.add(track);
        leftCombatAt = -Infinity;
        for (const id of new Set([...statusesOf.keys(), ...casts.keys()])) forget(id);
        combat = null;
        combatState(d.zone?.combat, true);
        if (d.zone) observe(d.zone.combat, true);
        // The context and its reverbs are made now, behind the load cover: a convolver takes its impulse in one
        // main-thread step of tens of milliseconds, which in view would stall the reveal. The cues and the music sound
        // only once the first scene is in view (`arrived`); its music buffers meanwhile.
        ensureContext();
        primeMusic(d.scene);
        return;
      }
      case "shard_changed": {
        const { arrival } = message.d;
        trace({ kind: "event", name: "shard_changed", detail: arrival.kind });
        // The old shard's world is gone with everything heard in it. The shimmer of a beam is the transporter's own
        // (view/effects.ts `beamed`), landed on its flash.
        for (const id of new Set([...statusesOf.keys(), ...casts.keys(), ...enemies.keys()])) forget(id);
        return;
      }
      case "ship_refit":
        if (message.d.shipId === aboardShip) cabinTrack = cabinMusic(message.d.interior);
        return;
      case "ship_state":
        if (message.d.shipId === aboardShip) shipPosition = message.d.state.position;
        return;
      case "combat": {
        // Each `combat` carries only what changed: heard against the whole clock.
        if (!combat) return;
        const next = { ...combat, ...message.d };
        combatState(next);
        observe(next, false);
        return;
      }
      case "entity_enter": {
        const { entity } = message.d, at = body(entity);
        if (entity.enemyId) enemies.set(entity.id, entity.enemyId);
        if (entity.kind === "PLAYER" && entity.id !== selfId && entity.weapon) inHand.set(entity.id, entity.weapon.typeId);
        if (entity.statuses && entity.id !== selfId) statuses(entity.id, entity.statuses, true, at);
        if (entity.cast) startCast(entity.id, entity.cast, !!entity.enemyId, at, lateBy(entity.asOf, entity.cast.startAt));
        return;
      }
      case "entity_update": {
        const d = message.d, held = world.entities.get(d.id), at = body(held);
        if (d.enemyId) enemies.set(d.id, d.enemyId);
        if ("weapon" in d && held?.kind === "PLAYER" && d.id !== selfId) {
          const was = inHand.get(d.id), next = d.weapon?.typeId;
          if (was !== undefined && next !== undefined && was !== next) swap(was, next, at, MIX_DB.other);
          if (next !== undefined) inHand.set(d.id, next);
        }
        if (d.statuses && d.id !== selfId) statuses(d.id, d.statuses, false, at);
        return;
      }
      case "entity_leave":
        forget(message.d.id);
        return;
      case "action_start": {
        const { sourceId, action } = message.d, source = world.entities.get(sourceId);
        trace({ kind: "event", name: "action_start", detail: `${sourceId} ${action.abilityId}` });
        const enemy = !!source?.enemyId && !!CONTENT.enemies[source.enemyId];
        startCast(sourceId, action, enemy, body(source), 0);
        return;
      }
      case "action_end": {
        const { sourceId, actionId, outcome } = message.d, cast = casts.get(sourceId);
        trace({ kind: "event", name: "action_end", detail: `${sourceId} ${outcome}` });
        if (cast?.actionId !== actionId) return;
        casts.delete(sourceId);
        stop(`cast:${sourceId}`);
        const scheduled = releases.get(sourceId) === actionId, key = `release:${sourceId}`, pending = keyed.get(key);
        releases.delete(sourceId);
        const release = enemies.has(sourceId) && outcome === "COMPLETE" ? telegraphVerb(cast.abilityId)?.release : undefined;
        // Cut short, the release waiting on its strike stops unheard. Struck sooner than the windup's own reckoning,
        // it lands now; never scheduled (the windup went unheard), it plays now.
        if (!release) stop(key);
        else if (!scheduled || (pending && context && pending.lands - context.currentTime > TIMING.attackS))
          play(release, { at: body(world.entities.get(sourceId)), key, rolloff: "near", when: 0, why: `action_end ${cast.abilityId}` });
        return;
      }
      case "combat_launch":
      case "combat_hit": {
        const d = message.d, hit = message.op === "combat_hit" ? message.d : null;
        trace({ kind: "event", name: message.op, detail: `${d.sourceId}→${d.targetId} ${d.abilityId}${hit?.crit ? " crit" : ""}${hit?.defeated ? " defeat" : ""}` });
        // A machine's auto attack: its swing, spray or bolt where it stands as its swing strikes (beats.ts `strikeAt`;
        // the landing on a player is their shield's). One that crosses the room is heard as it leaves.
        const enemyId = enemies.get(d.sourceId), auto = enemyId ? CONTENT.enemies[enemyId]?.auto : undefined;
        if (auto && d.abilityId === auto.verb && !hit === ENEMY_VERBS[auto.verb].shotSpeed > 0)
          play(CONTENT.enemies[enemyId!]!.sounds.auto ?? ENEMY_VERBS[auto.verb].cue, {
            at: body(world.entities.get(d.sourceId)), rolloff: d.targetId === selfId ? "near" : "world", seed: hit?.eventId ?? d.actionId, jitter: true,
            when: strikeAt(enemyId, d.abilityId), why: `${auto.verb} ${d.sourceId}`,
          });
        return;
      }
      case "item_used": {
        // A consumable's use, heard as the hand does it (its gesture's `moment`): yours in the head, another's where they stand.
        const { sourceId, itemId } = message.d, local = sourceId === selfId, kind = consumable(itemId)?.effect.kind;
        // Your own press was heard when you pressed it (hud/index.ts).
        if (!kind || local && world.pressedUse()) return;
        play(USE_CUES[kind], {
          at: local ? undefined : body(world.entities.get(sourceId)), gainDb: local ? 0 : MIX_DB.other,
          when: gestureMoment(USE_ACTIONS[kind]), why: `${kind} ${sourceId}`,
        });
        return;
      }
      case "level_up": {
        // Yours in the head; a captain near you dinging, where they stand and quieter. It lands on the burst (LEVEL_UP.peak).
        const { sourceId, level } = message.d, local = sourceId === selfId;
        play("level_up", {
          at: local ? undefined : body(world.entities.get(sourceId)), gainDb: local ? 0 : MIX_DB.other, ...(local ? {} : { duck: false as const }),
          when: LEVEL_UP.peak, why: `level ${level} ${sourceId}`,
        });
        return;
      }
      case "quest_completed":
        if (!world.pressedQuest(message.d.questId)) play("quest_complete", { why: message.d.questId });
        if (message.d.items.length) play("ability_unlock", { why: message.d.questId });
        return;
      case "character_update": {
        const d = message.d, before = world.character;
        if (!before) return;
        const cue = d.quests ? questCue(before.quests, d.quests, world.pressedQuest) : null;
        if (cue) play(cue, { why: message.op });
        if (d.weapon && d.weapon.instanceId !== before.weapon?.instanceId) {
          const was = before.weapon ? weaponItem(before.weapon.itemId) : undefined, next = weaponItem(d.weapon.itemId);
          if (was && next) swap(was.type, next.type, undefined, 0);
        }
        return;
      }
      case "item_received": {
        // Bought items are heard as the purchase (the HUD's); looted ones as they land in the bag.
        const { source, itemId } = message.d;
        if (source === "LOOT" && !world.pressedLoot()) play("loot_take", { why: itemId });
        return;
      }
      case "loot_window":
        if (lootOpen !== message.d.sourceId) play("loot_open", { why: message.op });
        lootOpen = message.d.sourceId;
        return;
      case "loot_closed":
        if (lootOpen === message.d.sourceId) lootOpen = null;
        return;
      case "chat_broadcast": {
        // A line from afar ticks; a LOCAL line is seen as a bubble over its speaker.
        const { channel: via, fromId } = message.d;
        if (via !== "LOCAL" && fromId !== selfId) play("ui_click", { gainDb: MIX_DB.chat, why: `chat ${via}` });
        return;
      }
      case "discovered":
        play("discovery", { why: message.d.placeId });
        return;
    }
  }

  // Leaving the game and coming back (`PRESENCE`).
  document.addEventListener("visibilitychange", settle);
  window.addEventListener("beforeunload", () => {
    leaving = true;
    settle();
  });
  // The cue bank (1.6 MB) from the page's opening, waiting behind anything loading now: by the time a scene is in view
  // it is here, and a cue's first sound needs only a decode.
  void cueBank("next");

  return {
    arrived() {
      if (arrived) return;
      arrived = true;
      // Only the scene's likely sounds decode ahead; any other is a decode away when asked for (the bank came with the
      // page), never dropped for waiting on the network. The music primed for the scene starts now, already buffered.
      heed();
      for (const list of playlists.values()) resumeTrack(list);
      preload(lastScene);
    },
    menu() {
      hearMusic("MENU");
    },
    unlock() {
      // A key or a click in the page: it is still here, whatever navigation it announced.
      leaving = false;
      if (!muted && !context) {
        ensureContext();
        // The music asked for before there was a context (the menu's) starts now.
        heed();
      }
      settle();
    },
    setMuted(value) {
      muted = value;
      settle();
    },
    setErrorSound(on) {
      errorSound = on;
    },
    setVolumes(next) {
      volumes = { ...next };
      trace({ kind: "event", name: "volumes", detail: Object.entries(volumes).map(([bus, level]) => `${bus} ${level}`).join(" ") });
      if (!context || !master || !buses) return;
      // A short glide, so a dragged slider never zippers.
      master.gain.setTargetAtTime(dbToGain(MIX_DB.master) * sliderGain(volumes.master), context.currentTime, 0.02);
      for (const bus of Object.keys(buses) as Bus[]) buses[bus].gain.setTargetAtTime(sliderGain(volumes[bus]), context.currentTime, 0.02);
      for (const list of playlists.values()) heardTrack(list);
    },
    event(op, d, world) {
      selfId = world.selfId ?? selfId;
      entities = world.entities;
      hear({ op, d } as ServerMessage, world);
    },
    cue(cue, options) {
      play(cue, options);
    },
    chip: () => context && buses && !muted && context.state === "running" ? { context, out: buses.sfx } : null,
    windup(cue, seconds, late, options) {
      play(cue, { ...options, ...fit(cue, seconds, late) });
    },
    stop,
    hold,
    shot(abilityId, local, at, lands, flight, seed, sourceId) {
      const ability = CONTENT.abilities[abilityId], look = shotOf(abilityId), sound = abilitySound(abilityId);
      // Non-damaging statuses are heard when applied; damaging rockets report at their muzzle.
      // A machine's auto (no library ability) is heard from its combat_hit.
      if (!ability || (heardAs(ability).status && !heardAs(ability).blow)) return;
      if (!sound || !isCue(sound)) {
        trace({ kind: "unloaded", name: sound ?? abilityId, detail: `${abilityId}: no such cue` });
        return;
      }
      // Its first round leaves as the clip fires it (beats.ts `firstRound`): your own report in the head, another's at
      // their muzzle.
      const priority = local ? MIX.fire.priority : MIX.impact_machine.priority;
      const gainDb = local ? 0 : MIX_DB.other, muzzle = local ? undefined : at, first = firstRound(abilityId);
      // A slow or visible round is carried from the muzzle to where it lands (TRAVEL).
      if (look?.travel && flight >= TRAVEL.minS)
        play(look.travel, { at, velocity: [0, 1, 2].map((k) => (lands[k]! - at[k]!) / flight) as Vec3, delayS: first, untilS: flight, gainDb, why: abilityId });
      if (ability.kind === "AUTO") {
        // A stream: event-seeded takes in the shooter's own voice slots, at a pulse's priority whoever fires.
        const slot = pulsed(sourceId) % PULSE.voices;
        play(sound, { seed, at: muzzle, gainDb, priority: MIX[sound].priority - (local ? 0 : 1), key: `pulse:${sourceId}:${slot}`, when: first, why: abilityId });
        return;
      }
      if (!look?.landing) {
        play(sound, { at: muzzle, priority, gainDb, when: first, why: abilityId });
        return;
      }
      play("fire", { at: muzzle, priority, gainDb: gainDb + MIX_DB.underLanding, when: first, why: abilityId });
      play(sound, { at: lands, priority, gainDb, rolloff: local ? "near" : "world", when: first + flight, why: abilityId });
    },
    hit(hit, target, local, at, seconds) {
      const why = hit.abilityId, rolloff = local ? "near" : "world", when = seconds;
      // A blow on the training bag is a soft thump in its canvas, whatever struck it.
      if (target === "bag") {
        if (!hit.periodic) play("bag_thump", { at, rolloff, gainDb: local ? 0 : MIX_DB.other, when, why });
        return;
      }
      // Every blow on a suit meets its shield: yours a shimmer in the head (TAKEN), another's a zap where they stand.
      if (target !== "machine") {
        if (!hit.periodic) play(target === "localPlayer" ? "shield_hit" : "shield_impact", { at: target === "localPlayer" ? undefined : at, when, why });
        return;
      }
      const ability = CONTENT.abilities[hit.abilityId], gainDb = local ? 0 : MIX_DB.other;
      // A machine rings where it is struck; a person who fights is heard as its suit's shield (Enemy.sounds.impact).
      const struck = CONTENT.enemies[enemies.get(hit.targetId) ?? ""]?.sounds.impact ?? "impact_machine";
      const autoHit = CONTENT.weaponTypes[presentationType(hit.abilityId)]?.sounds.autoHit;
      // A pulse lands in its shooter's own voice slots; a damage-over-time tick burns; a round heard where it lands
      // carries its own impact (LANDING), and a status ability is heard as its status. A jump of a chain is a softer
      // blow than the one it arcs from, however many follow.
      if (hit.chain) play(hit.crit ? "impact_crit" : struck, { at, rolloff, gainDb: gainDb - CHAIN_DB, when, why });
      else if (ability?.kind === "AUTO" && autoHit && isCue(autoHit) && !hit.crit) {
        const slot = (pulses.get(hit.sourceId)?.count ?? 0) % PULSE.voices;
        play(autoHit, { seed: hit.eventId, at, rolloff, gainDb, when, priority: MIX[autoHit].priority - (local ? 0 : 1), key: `pulseHit:${hit.sourceId}:${slot}`, why });
      } else if (isTick(hit)) play("burn_tick", { at, rolloff, gainDb, when, why });
      else if (!(ability && heardAs(ability).status) && !shotOf(hit.abilityId)?.landing) play(hit.crit ? "impact_crit" : struck, { at, rolloff, gainDb, when, why });
      if (hit.interrupted) play("interrupt", { at, rolloff, gainDb, when, why });
      if (hit.defeated) {
        const enemyId = enemies.get(hit.targetId);
        play((enemyId && CONTENT.enemies[enemyId]?.sounds.defeat) ?? "machine_defeat", { at, rolloff, gainDb, when, why });
      }
    },
    spaceBolt({ key, kind, origin, position, velocity, seconds, atYou }) {
      // Its gun as it leaves: yours in the head, another ship's at its muzzle, an enemy's darker gun there.
      if (kind === "OWN") play("ship_gun", { when: 0, why: "own" });
      else if (kind === "OTHER") play("ship_gun", { at: origin, gainDb: MIX_DB.other, when: 0, why: key });
      else if (kind === "ENEMY") play("enemy_gun", { at: origin, when: 0, why: key });
      else {
        // A missile's rocket rides it (`carry`) until it lands or runs out (`stop`).
        play("missile_loop", { at: position, velocity, key, loop: true, why: key });
        return;
      }
      if (kind === "OWN" || atYou || !eye) return;
      // A bolt passing near the eye zips past as it passes (FLYBY): its closest approach on its straight path.
      const p = placed(position), speed2 = velocity[0] ** 2 + velocity[1] ** 2 + velocity[2] ** 2;
      const t = speed2 > 0 ? -(p[0] * velocity[0] + p[1] * velocity[1] + p[2] * velocity[2]) / speed2 : -1;
      const miss = Math.hypot(...[0, 1, 2].map((k) => p[k]! + velocity[k]! * t));
      if (t > 0 && t < seconds && miss <= FLYBY.metres)
        play("bolt_flyby", { at: position, velocity, when: t, gainDb: kind === "OTHER" ? MIX_DB.other : 0, why: `${key} by ${Math.round(miss)} m` });
    },
    carry(key, at) {
      const voice = keyed.get(key);
      if (voice) move(voice, at);
    },
    footstep(seed, dust = false) {
      play(dust ? "footstep_dust" : "footstep_deck", { seed, jitter: true, why: "footfall" });
    },
    frame({ listener, scene, room }) {
      if (!context || context.state !== "running") return;
      setListener(listener);
      place(scene, room);
      if (scene === "ZONE") idle(listener.position, performance.now());
    },
    flight(f) {
      if (!f) {
        leaveHelm();
        return;
      }
      if (!context || context.state !== "running") return;
      shipPosition = f.position;
      // The chase camera hears at the origin, and every sound at the helm is placed against it (`placed`), each frame
      // as the ship and the sound move.
      eye = [...f.listener.position];
      setListener({ position: [0, 0, 0], forward: f.listener.forward, up: f.listener.up });
      place("HELM", null);
      for (const key of [...keyed.keys()]) if (key.startsWith("idle:")) stop(key);
      flight(f);
      const t = context.currentTime;
      for (const voice of voices) {
        if (!voice.world || !voice.panner) continue;
        const { at, velocity, since } = voice.world;
        setPosition(voice.panner, placed(velocity ? [0, 1, 2].map((k) => at[k]! + velocity[k]! * (t - since)) as Vec3 : at), t, HELM_PLACE_S);
      }
    },
    trace: () => traced,
    memory() {
      const unique = new Set<AudioBuffer>();
      for (const { buffer } of buffers.values()) unique.add(buffer);
      for (const voice of voices) if (voice.source.buffer) unique.add(voice.source.buffer);
      let cueBytes = 0, reverbBytes = 0;
      for (const buffer of unique) cueBytes += decodedBytes(buffer);
      for (const reverb of convolvers.values()) if (reverb.buffer) reverbBytes += decodedBytes(reverb.buffer);
      return { cueBytes, reverbBytes, musicDecodedBytes: 0, streams: [...playlists.values()].filter(list => list.media).length,
        cues: unique.size, budgetBytes: CUE_BUDGET_BYTES };
    },
    peak() {
      if (!meter || !meterSamples) return -180;
      meter.getFloatTimeDomainData(meterSamples);
      let peak = 0;
      for (let i = 0; i < meterSamples.length; i++) peak = Math.max(peak, Math.abs(meterSamples[i]!));
      return 20 * Math.log10(Math.max(peak, 1e-9));
    },
    async record(ms) {
      const ctx = ensureContext();
      const tap = new MediaStreamAudioDestinationNode(ctx);
      output!.connect(tap);
      const recorder = new MediaRecorder(tap.stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 160_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      const stopped = Promise.withResolvers<void>();
      recorder.onstop = () => stopped.resolve();
      recorder.start();
      const elapsed = Promise.withResolvers<void>();
      setTimeout(elapsed.resolve, ms);
      await elapsed.promise;
      recorder.stop();
      await stopped.promise;
      output!.disconnect(tap);
      const read = Promise.withResolvers<string>();
      const reader = new FileReader();
      reader.onload = () => read.resolve((reader.result as string).slice((reader.result as string).indexOf(",") + 1));
      reader.readAsDataURL(new Blob(chunks, { type: recorder.mimeType }));
      return read.promise;
    },
  };
}
