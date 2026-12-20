// Combat feel on the engine: every hit, shot and kill the world shows, drawn from the
// code-painted `fx-*` flipbooks and a sheet of procedural shapes painted here, as forward-pass sprites, and from the
// engine's GPU particles. Everything here is presentation: hit-stop freezes one actor's pose and its attached effects,
// the camera kick offsets the view, and neither touches simulation or network time.
//
// The look: light and shape, cartoon-clean. Solid saturated cores with hot centres of their own hue
// (never white), the pulp "zap" ring on a hit, chunky toon puffs of smoke, streak sparks; one colour family per weapon
// type (FAMILIES), so the plasma's cyan is the SMG's and nobody else's. A struck shield is the quiet exception: a thin
// arc and a few faint motes in its blue (STRUCK). The transporter is a golden column of sparkles that resolves a figure
// top to bottom (and takes it bottom to top).
// Every light here is in display terms (engine forward.ts `unlitModule`): it shows as authored in any room, aboard and
// at the helm, and the engine eases what it adds under the added light's shoulder, hue kept. Effects are seen
// constantly: a normal hit's hottest point reaches that shoulder and its glows stay well under it (0.1–0.35).
//
// What an effect is made of: the shapes that read an ability (beams, bolts, orbs, rings, shells, slashes, flashes,
// shards, the jet, stars, columns, ripples) are simulated here and queued as sprites every frame, billboarded,
// stretched along a direction or laid flat in the floor; pools are sized for the session, at most MAX_LIVE effects run
// at once and the oldest burst gives way to a new one. What an effect throws off (sparks, smoke, dust, grit, debris,
// embers and flame) is handed to the GPU particles (engine particles.ts) as bursts: they bounce off the deck and the
// walls, curl in the air, and smoke and dust are lit where they drift.
import { fetchAsset } from "../../engine/assets";
import { UNLIT_SHOULDER } from "../../engine/forward";
import type { Vec3 } from "../../engine/math";
import type { ParticleLook } from "../../engine/particles";
import { TONE_GAIN } from "../../engine/present";
import { linearColor } from "../../shared/look";
import { CONTENT, type ConsumableEffect } from "../../shared/content";
import { autoVerb, telegraphVerb } from "../../shared/enemy-verbs";
import { PALETTE } from "../../shared/look";
import type { ActionId, Cast, CombatHit, CombatLaunch, Entity, EventId } from "../../shared/protocol";
import { facingTarget } from "../../shared/rules";
import { random as seededRandom, type Random, type Seed } from "../../shared/random";
import { ABSORB, LEVEL_UP, SCAN, TRANSPORT, USE_ACTIONS, beamClock, beamCrest, beamGold, firstRound, scanLine, strikeAt } from "../beats";
import { PERSON_SET } from "../anim";
import type { ShotBurst } from "../../shared/content";
import { chainWait, hitLanding, isTick } from "../shots";
import type { ActorAnchors, AnchorName, EffectPlace, EffectsHook, ViewContext } from "./context";
import { MACHINE_DEATH, type MachineRig } from "./machine-death";
import { presentationOf, shotOf, TELEPORT_LOOK } from "../presentation";
import { DAZE, statusEntry } from "../../shared/combat/statuses";

import type { EffectId, FamilyId } from "./effect-ids";
/**
 * `to`: where a travelling effect lands (a projectile, a shell, a jet, a muzzle's aim); for an impact, where the shot
 * came from, so its sparks fly back toward the shooter; for the work beam,
 * the thing worked.
 * `flight`: seconds a projectile takes to land (src/client/shots.ts), so it lands as its hit shows.
 * `seconds`: a held effect's length (chargeOrb, burning, a status, the work beam). `face`: for the work beam, the outward
 * normal of the face it lands on, so its ring spreads on that face instead of facing the eye and cutting into it.
 * `scale`: size. `family`: whose colours (the shooter's weapon type; MACHINE by default). `color`: an sRGB hex or a
 * linear RGB, for the few effects tinted one colour. `arc`: sawArc's sweep in degrees. `power`: the Surge a discharge
 * spent (1–5).
 */
export interface EffectOptions {
  /** Identity of the originating server event; absent for local cosmetic effects. */
  seed?: Seed;
  to?: EffectPlace; flight?: number; seconds?: number; scale?: number; family?: FamilyId; face?: Readonly<Vec3>;
  color?: string | readonly [number, number, number]; arc?: number; power?: number;
  /** Player burst cadence from beats.ts; machines keep their own short spatter. */
  burst?: ShotBurst;
}
export interface EffectTrace { at: number; id: EffectId; actorId?: string; live: number }

/** What effects read of the actors beyond their anchors: the drawn box's size (actor space) and the synced entity. */
interface EffectActors extends ActorAnchors {
  size(id: string, out: Vec3): boolean;
  entity(id: string): Entity | undefined;
  /** Dissolves, or forms, a figure in the transporter's light (Actors.form); null puts it back. */
  form(id: string, state: { line: number; aura: number; gain: number } | null): void;
}
/** The actor-side feel a hit or a shot raises (actors.ts's `recoil` and `hit` flags), and who the local player is. */
interface EffectFeel {
  localId(): string | null;
  /** The local player's Surge (their `combat` view): what a Discharge of theirs spends. Nobody else's is known. */
  surge(): number;
  /** The shooter's (or a striking machine's) recoil at `targetId` (null: nobody): `abilityId`'s own kick. */
  recoil(id: string, targetId: string | null, abilityId?: string): void;
  /** The target's flinch, from the side `sourceId` struck it. */
  hit(id: string, sourceId?: string): void;
}

export interface Effects extends EffectsHook {
  play(id: string, at: EffectPlace, options?: EffectOptions): void;
  /** Ends an actor's held effect early (a cancelled charge). */
  stop(actorId: string, id: EffectId): void;
  /** Freezes that actor's pose and attached effects; presentation only. */
  hitStop(actorId: string, ms: number): void;
  /** True while that actor's hit-stop holds: the actors hold its pose. */
  hitStopped(actorId: string): boolean;
  /** The camera kick's offset this frame, metres along −view (the camera steps back along its own axis). */
  kick(): number;
  // ---- the composer's calls, with their sounds -----------------------------------------------------------------
  /** A player's shot leaving `sourceId` at `targetId`, landing `flight` seconds on (0: struck at once). */
  shot(sourceId: string, targetId: string, abilityId: string, seed: Seed, flight: number): void;
  /** A projectile leaving (`combat_launch`): a player's shot, or a machine's auto crossing the room. */
  launch(launch: CombatLaunch): void;
  impact(hit: CombatHit): void;
  /** An enemy's attack landing (`action_end` COMPLETE of its windup `action`): the ground its shape strikes. */
  attack(sourceId: string, action: Cast): void;
  /** What a cast shows as it takes hold (`on` START) or lets go (END): the ability's `presentation.release`. */
  utility(sourceId: string, action: Cast, on: "START" | "END"): void;
  /** A consumable used: a soft swirl of a Jolt's or Tonic's colour rises round its taker as the palm lands on the suit control (food shows its flask alone). */
  used(sourceId: string, effect: ConsumableEffect): void;
  phaseShift(sourceId: string, from: Vec3, to: Vec3): void;
  /** Per actor per frame: plays and stops the held looks of its statuses. */
  statuses(id: string): void;
  charging(id: string, seconds: number | null, channel?: boolean): void;
  levelUp(id: string): void;
  /** The station's respawn pad has put `position`'s figure back: the transporter resolves it. */
  respawned(position: Vec3, seed: Seed): void;
  /**
 * `id` leaving (`leaving`) or arriving where they stand, in the transporter's gold: leaving, the column takes the
 * figure bottom to top; arriving, it resolves the figure top to bottom.
 */
  beamed(id: string, leaving: boolean): void;
  /** `id`'s beam out was refused: its effect ends at once, the figure stands whole again and the beam's flash is not heard. */
  beamUndone(id: string): void;
  /**
 * Someone working a thing from where they stand (a chest's lock, an interactable; `to`, over `seconds`): the suit's
 * beam runs from their open right palm to it; null ends it at once. `face`: the outward normal of the face `to` stands
 * off, when known.
 */
  working(id: string, work: { to: Vec3; seconds: number; face: Vec3 | null } | null): void;
  /** Steps every effect and queues this frame's sprites (after the actors have posed, before the frame renders). */
  update(dt: number): void;
  clear(): void;
  /** Dev only (`window.frontierFx.trace`): recent plays, with the live count each left behind. */
  trace(): readonly EffectTrace[];
  /** Dev only (`window.frontierFx.hold(true)`): stops every effect's clock where it stands, for a still of it. */
  hold(on: boolean): void;
  /** Dev only (`window.frontierFx.holdAt(id, seconds)`): holds every clock once the next `id` played is `seconds` old. */
  holdAt(id: EffectId, seconds: number): void;
}

/** Another player's sound is the same cue, this many dB down (audio.ts MIX_DB.other). */
const OTHERS_DB = -4;
/** METRICS: live effects at once. */
const MAX_LIVE = 32;
const TRACE_LENGTH = 256;
const GRAVITY = 9.8;

// ---- the game's looks ------------------------------------------------------------------------------------------------

/** How long a player's last Surge stays the answer to how much a Discharge spent, ms (the spend's sync may land first). */
const SURGE_MEMORY_MS = 2000;
/** Only interrupts and killing blows pause poses; ordinary hits never stall an attack's animation. */
const FEEL = {
  interruptStopMs: 60, defeatStopMs: 50,
} as const;

// ---- palette (one colour family per weapon type) ----------------------------------------------------

/**
 * A colour family: `core` the hot centre (a paler tint of the body, never white), `body` the saturated colour a shot
 * reads by, `rim` its deeper edge (sRGB). The pistol's atomic orange, the SMG's plasma cyan, the Disruptor Round's
 * electric blue (a shade deeper and colder than the plasma), the machines' warm work light. A weapon type's models glow
 * in its body colour (build/weapons).
 */
interface Family { core: string; body: string; rim: string }
/** Whose colours an effect wears, named by look: a weapon type's `shot.palette`, an ability's, or the machines' work light (`work`, the default). */
const FAMILIES: Readonly<Record<FamilyId, Family>> = {
  ember: { core: "#FFD27A", body: "#FF8A3D", rim: "#D9482B" },
  plasma: { core: "#B4F5FF", body: PALETTE.cyan[2], rim: "#2F9BD6" },
  arc: { core: "#C9D6FF", body: "#7C9CFF", rim: "#4560E6" },
  work: { core: "#FFE9C4", body: "#FFDDA8", rim: PALETTE.ochre[1] },
  amber: { core: "#FFE3A1", body: "#F5A34B", rim: "#C85432" },
};

/** The transporter's gold: a family of its own. */
const GOLD: Family = { core: "#FFE9A8", body: "#FFC851", rim: "#E09A2E" };
/**
 * The suit's link to a thing it works (workBeam): the cyan of its other tech (a weapon materialising) and of a chest's
 * latch lamp, a step deeper than the SMG's plasma so the two never read as one.
 */
const LINK: Family = { core: "#B9F3FA", body: PALETTE.cyan[1], rim: "#2F9BD6" };
/** The shields' blue (the HUD's), every struck shield's (STRUCK). */
const SHIELD = "#7CC4EA";
/** A dose's swirl (`dose`): a Jolt's in the colour of the meter it fills (the HUD's Shields and Focus, the launcher's Energy), a Tonic's lavender. */
const DOSE = { SHIELDS: SHIELD, FOCUS: "#FFBF80", ENERGY: "#A9E88D", TONIC: "#C7A6FF" } as const;
const HOSTILE = "#D65A46";
const OCHRE = PALETTE.ochre[2];
const CHALK = PALETTE.armour[2];
/** Toon smoke: a light puff off a hit, a dark one off a fire or a wreck. */
const SMOKE = "#9C968F";
const SOOT = PALETTE.graphite[1];
const DUST = PALETTE.deck[1];
const WATER = "#A9DCE8";
const TERRACOTTA = PALETTE.terracotta[2];
/** Overclock's heat shimmer: warm, barely there. */
const HEAT = "#FFE8C8";
/**
 * A hot centre's paling: a shape's hot layer is its own hue at full value, each channel lifted by this power (c^(1 −
 * HOT_PALE)), so an orange pales toward gold rather than salmon (a straight mix toward white lifts its blue as much as
 * its green).
 */
const HOT_PALE = 0.3;
/** The brightest a solid core's paint shows (Particle `solid`), in display terms: the added light's shoulder top as shown. */
const PAINT_TOP = UNLIT_SHOULDER.top / TONE_GAIN;
/**
 * Solid cores (Particle `solid`): the share of a projectile's head and tail (`round`) and its halo (`halo`), of a hit's
 * zap ring (`zap`) and of a muzzle's or a hit's burst of its family's colour (`flash`) painted over what is behind
 * rather than added, so a shot reads over a sunlit deck as it does in a dark room.
 */
const SOLID = { round: 0.9, halo: 0.35, zap: 0.8, flash: 0.8 } as const;
/**
 * A solid core's paint needs a saturated colour: one as pale as the machines' work light would lay a white sticker
 * over what is behind (never white). Its share fades out between these chromas (1 − min/max of its
 * linear channels; the SMG's cyan is 0.79, the work light 0.61), and a pale colour stays light alone.
 */
const PAINT_CHROMA = [0.6, 0.78] as const;

// ---- batches -----------------------------------------------------------------------------------------------------

type SheetId = "spark" | "flash" | "shatter";
type BatchId = SheetId | "shape";
/** Draw order back to front: soft painted volumes first, additive glows last. */
const BATCHES: readonly { id: BatchId; capacity: number }[] = [
  { id: "shatter", capacity: 64 }, { id: "shape", capacity: 384 }, { id: "spark", capacity: 512 },
  { id: "flash", capacity: 128 },
];
/** Facing the eye, stretched along `axis`, flat on the deck, or lying across `axis` (a face's normal). */
const enum Mode { Billboard = 0, Stretched = 1, Flat = 2, Faced = 3 }
/**
 * Metres a quad facing the eye stands nearer it and fades into what is behind it (forward.ts Sprite `depthFade`): a glow
 * on a box, a wall or the deck meets it softly instead of being cut along a hard line. Quads laid on a face or the deck
 * lie in that surface and take none.
 */
const BILLBOARD_FADE = 0.12;
/** Procedural shapes in the `shape` batch; `a` and `b` are the per-kind parameters. */
const enum Shape {
  /** A tracer: `a` tail falloff exponent (1.4, or 0 for none), `b` hot-core gain. */ Beam = 0,
  /** A glowing ball: `a` core radius (0–1), `b` hot-core gain. */ Orb = 1,
  /** One link of a bent beam, open at both ends so the links run on into each other: `b` hot-core gain. */ Link = 5,
  /** An annulus: `a` inner radius (0–1), `b` hot-edge gain. */ Ring = 2,
  /** A rim-lit disc that reads as a sphere of force: `b` hot-rim gain. */ Shell = 3,
  /** A swept sector: `a` leading angle, `b` trail length, radians from forward. */ Slash = 4,
  /** A four-point twinkle: `a` its phase, `b` twinkles a second (0: steady). */ Star = 6,
  /**
 * A column of light that hides what stands in it (stretched): `a` how much (0–1) it covers, `b` metres it stands
 * toward the eye, in front of the figure it covers.
 */
  Column = 7,
  /** A hard-edged ice crystal with a shaded body, pale facet and narrow ridge. */ Ice = 8,
}
const FLIPBOOK = 16;
const DEFAULT_WIDTH: readonly [number, number] = [0.3, 0.3];
/** Water droplets in a narrow, round jet; widths/radius in metres, flight and arch shared with its splash. */
const JET = {
  drops: 48, width: [0.035, 0.07], radius: [0.015, 0.16],
  nozzle: 0.12, reachSeconds: 0.08, arch: 0.05, archMax: 0.5,
  fade: { in: 0.05, out: 0.82 },
} as const;
function jetFade(u: number) {
  const out = Math.min(1, Math.max(0, (u - JET.fade.out) / (1 - JET.fade.out)));
  return Math.min(1, u / JET.fade.in) * (1 - out * out * (3 - 2 * out));
}
/**
 * A projectile (projectiles), metres: a glowing `head`, hot at its middle, in a soft `halo` of
 * its rim colour; a `tail` up to `length` behind it in a fainter `sheath`; and what it sheds on the way: sparks of its
 * core (`motes`) or cinders that drift down (`embers`). Its halo breathes at `pulse` hertz (0: steady). It flies for
 * its shot's flight (the server's `combat_launch`).
 */
interface BoltLook {
  head: number; halo: number; tail: number; sheath: number; length: number; pulse: number;
  sheds?: "motes" | "embers";
}
const BOLTS = {
  /** The pistol's Fire: one crisp round. */
  round: { head: 0.17, halo: 0.36, tail: 0.1, sheath: 0.16, length: 2.4, pulse: 0 },
  /** The Charged Shot: a heavy round, glowing and shedding sparks. */
  charged: { head: 0.2, halo: 0.7, tail: 0.1, sheath: 0.3, length: 3.2, pulse: 14, sheds: "motes" },
  /** Incendiary Rounds: a hotter round trailing cinders. */
  incendiary: { head: 0.16, halo: 0.42, tail: 0.09, sheath: 0.2, length: 2.6, pulse: 0, sheds: "embers" },
  /** Pulse Rounds: the SMG's stream, a smaller energy pulse each. */
  pulse: { head: 0.11, halo: 0.3, tail: 0.06, sheath: 0.1, length: 1.4, pulse: 0 },
  /** Power Burst: a big haloed pulse shedding motes. */
  power: { head: 0.18, halo: 0.58, tail: 0.09, sheath: 0.24, length: 2.2, pulse: 10, sheds: "motes" },
  /** Raking Fire's spray, each of its bolts. */
  rake: { head: 0.1, halo: 0.26, tail: 0.05, sheath: 0, length: 1.1, pulse: 0 },
  rocket: { head: 0.25, halo: 0.55, tail: 0.18, sheath: 0.25, length: 1.4, pulse: 0, sheds: "embers" },
  cryoRocket: { head: 0.23, halo: 0.5, tail: 0.15, sheath: 0.24, length: 1.2, pulse: 8, sheds: "motes" },
} as const satisfies Record<string, BoltLook>;
/**
 * Raking Fire's spray: bolts fanned across the target over `sweep` seconds, each its shot's flight to land. The fan
 * spans `cover` of the target's width and never opens wider than `halfAngle` (radians) either side of the line of
 * fire, so point-blank bolts still land on the hull instead of streaking past it.
 */
const RAKE = { count: 7, sweep: 0.24, cover: 0.7, halfAngle: 0.17 } as const;
/**
 * A heavy round's landing (the Charged Shot, the Explosive Shot, a Discharge) bursts in the shot's own colour at the
 * hit, no wider than the struck body: this many metres across at the least and at the most.
 */
const BLAST = { least: 0.6, most: 1.3 } as const;
/** The Explosive Shot's lob: its arc's height, a share of the distance up to `most` metres. */
const LOB = { rise: 0.12, most: 1.4 } as const;
/** Blinding Burst's starburst rays, and the disorient's motes circling the optics (metres, turns a second). */
const BLIND = { rays: 10, motes: 3, orbit: 0.32, lift: 0.22, orbitHertz: 0.9 } as const;
/**
 * A bolt of lightning (lightning): `corners` jagged pieces (a corner each `step` metres, within the two limits) thrown
 * up to `jag` metres off the line and struck afresh every `restrike` seconds, `width` metres across at scale 1 over
 * a straight sheath `sheath` times as wide, `forks` short spurs, held `life` seconds and fading over the last of it.
 */
const LIGHTNING = { life: 0.24, restrike: 0.04, width: 0.05, sheath: 3.4, step: 0.7, corners: [3, 8], jag: 0.16, forks: 2 } as const;

const STRUCK = {
  bubble: 0.55, swell: 0.12, width: 0.014, segments: 10, moteSize: [0.018, 0.028],
  hit: { spread: [0.45, 0.95], life: 0.25, light: 0.7, motes: 6, speed: [0.8, 1.8], moteLife: [0.25, 0.45] },
  break: { spread: [1.3, 1.9], life: 0.45, light: 0.85, motes: 16, speed: [0.8, 2.2], moteLife: [0.4, 0.7] },
} as const;
/**
 * Redline's trail: laid while the player moves faster than `minSpeed` m/s, a set of streaks every `every` seconds
 * (each `[height, sideways]` off the feet), and a mote now and then while standing.
 */
const REDLINE_TRAIL = {
  minSpeed: 1.5, every: 0.035, idleEvery: 0.15, life: 0.32,
  streaks: [[0.06, -0.12], [0.06, 0.12], [0.5, 0]] as readonly (readonly [number, number])[],
} as const;
/** An effect meant to last longer than this (a status, a burn, a charge) outlasts bursts when MAX_LIVE is reached. */
const HELD_SECONDS = 1;
/** A wreck's effect (machineDeath): when parts pop off it, seconds from the blow, and its smoke's span. */
const WRECK = { pops: [0.08, 0.22, 0.38], smokeFrom: 0.2, smokeSeconds: 4 } as const;
/**
 * The transporter, round a figure standing at the effect's origin (its sequence, in seconds, is beats.ts TRANSPORT): a
 * gold pad `pad` metres across on the deck, a shaft that is a soft column `radius` metres across (veiling the figure to
 * `cover`, standing `toward` metres in front of it and running on `taper` metres over the head, where it draws in and
 * dims into the line; the figure itself dissolves, Actors.form) round a bright line `line.width`
 * metres across, coming down to the pad from `line.foot` metres up; the line always reaches `line.reach` metres above the
 * figure's head, so standing it runs on up out of sight rather than stopping in the air over the figure;
 * a ring of light that spreads `line.spread` radii across the deck over `line.flare` seconds from where the shaft meets
 * it; a scan ring riding the line, `sparkles` twinkling through the shaft and `shed` motes a metre of the ring's travel
 * off it as it crosses. It lingers `linger` seconds past the sequence. The view stays the player's: nothing here moves the camera.
 */
const TRANSPORTER = {
  radius: 0.5, toward: 0.15, cover: 0.3, taper: 1.6, sparkles: 36, pad: 1.05, shed: 34, linger: 0.15,
  line: { width: 0.09, reach: 8, foot: 6, flare: 0.3, spread: 1.6 },
} as const;

const LEVEL = {
  colors: { core: "#FFF6E2", body: "#FFC851", rim: "#D98A1C" } as Family,
  seconds: 2.8, burst: 5.2, burstLife: 0.8, pool: 1.1, halo: 1.8, flash: 3, sparks: 24, glints: 80, glow: 1.2,
  gather: { ring: 2.4, to: 0.5, streaks: 24, from: [2, 3.2] as const, stretch: 0.1, aura: 0.8 },
  column: { width: 0.9, height: 9, rise: 0.16, life: 1 },
  ribbons: 4, width: [0.02, 0.07] as const, heart: 0.4, top: 1.3, turns: 1.2, radius: 0.7, tip: 0.3, spin: 2.2,
  climb: 0.9, stagger: 0.1, trail: 0.55, segments: 14, shed: 0.04, close: 0.3,
  sift: { seconds: 1.2, rate: 90, across: 1.1, over: [0.2, 1.4] as const },
} as const;
/**
 * The suit working a thing from where its wearer stands (a chest's lock, an interactable), in LINK's
 * cyan: a thin beam `core` metres across in a soft sheath `sheath` across that breathes, reaching from the open right palm to
 * the thing in `reach` seconds; a glow `palm` across in the hand and a brighter one `lands` across where it lands,
 * pulsing; `motes` a second running down it to the thing at `run` m/s; and a ring pulsing out to `ring` metres round
 * where it lands, small enough to stay on the face of a toolbox or a panel rather than spill past its edge.
 * Its path is `links` links bowed up at its middle by the least of `bows` metres that carries it over what stands in
 * the way (the crate a case sits on), looked at again every `choose` seconds, and at once when the path it took is no
 * longer clear, and eased to at `ease` a second. What
 * the hand rests on, within `clear` metres of the palm, never counts. With no bow clear it runs straight and stops on
 * what is in the way; landing more than `short` metres before the thing, it is on another face than the thing's, and
 * its ring faces the eye.
 */
const WORK = {
  core: 0.014, sheath: 0.07, reach: 0.18, palm: 0.1, lands: 0.17, motes: 18, run: 2.2, ring: [0.03, 0.12], clear: 0.1, short: 0.03,
  links: 10, bows: [0, 0.12, 0.25, 0.4, 0.6, 0.85], choose: 0.2, ease: 10,
} as const;

// ---- the GPU particles' looks (engine particles.ts) ---------------------------------------------------------------

/**
 * Colour over life is white-based and each burst tints it: sparks and embers by their light (`light`, × intensity),
 * smoke, dust and grit by their paint, which the engine lights where they drift.
 */
const LOOKS = {
  /** A hit's sparks: hot streaks of their light that fly, fall, skip off the deck and cool to a red glint. */
  spark: {
    shape: "streak", blend: "add", color: [[1.7, 1.55, 1.35, 1], [1, 1, 1, 1], [0.8, 0.35, 0.12, 0]], mid: 0.3,
    size: [1, 0.55], stretch: 0.06, drag: 1.8, gravity: GRAVITY, bounce: { restitution: 0.45, friction: 0.3 }, soft: 0.05,
  },
  /** Lighter sparks that float down (a torch's spatter, a burn's cinders), still skipping off what they meet. */
  ember: {
    shape: "streak", blend: "add", color: [[1.5, 1.4, 1.25, 1], [1, 1, 1, 0.9], [0.7, 0.3, 0.1, 0]], mid: 0.4,
    size: [1, 0.6], stretch: 0.05, drag: 1.5, gravity: 3, turbulence: 1.5, turbulenceScale: 1.2,
    bounce: { restitution: 0.3, friction: 0.4 }, soft: 0.05,
  },
  /** Sparks carried up (a speed trail's motes, a beam's lift). */
  rise: {
    shape: "streak", blend: "add", color: [[1.4, 1.35, 1.25, 1], [1, 1, 1, 1], [1, 1, 1, 0]], mid: 0.5,
    size: [1, 0.5], stretch: 0.06, drag: 1.2, gravity: -1, soft: 0.05,
  },
  /** Smoke: the painted toon puffs, solid, lit where they drift, rising a little and curling as they spread and pop. */
  smoke: {
    shape: { sheet: "fx-smoke" }, blend: "alpha", lit: { scatter: 0.45 }, color: [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 0.9]],
    mid: 0.5, size: [0.45, 1], sizeEase: 0.6, drag: 1.6, gravity: -0.35, turbulence: 1.1, turbulenceScale: 0.8, soft: 0.3,
    spin: 0.4, fade: [0.04, 0.1],
  },
  /** Deck dust: heavier than smoke, rolling out low and settling. */
  dust: {
    shape: { sheet: "fx-smoke" }, blend: "alpha", lit: { scatter: 0.3 }, color: [[1, 1, 1, 0.9], [1, 1, 1, 0.7], [1, 1, 1, 0.35]],
    mid: 0.45, size: [0.4, 1], sizeEase: 0.5, drag: 2.4, gravity: 0.3, turbulence: 0.7, turbulenceScale: 0.6, soft: 0.4,
    spin: 0.4, fade: [0.05, 0.2],
  },
  /** Hot air: pale, lit and faintly glowing from the heat under it, rising fast and churning. */
  heat: {
    shape: { sheet: "fx-smoke" }, blend: "alpha", lit: { scatter: 0.3, glow: 0.35 }, color: [[1, 1, 1, 0.9], [1, 1, 1, 0.7], [1, 1, 1, 0.3]],
    mid: 0.4, size: [0.45, 1], sizeEase: 0.6, drag: 1.6, gravity: -2.2, turbulence: 2.4, turbulenceScale: 0.9, soft: 0.5,
    spin: 0.8, fade: [0.08, 0.2],
  },
  /** Flame: the painted tongues (their ramp from terracotta to the sun's gold), their own light, part added. */
  flame: {
    shape: { sheet: "fx-flame" }, blend: "alpha", glow: 0.55, color: [[0.6, 0.55, 0.5, 1], [0.45, 0.42, 0.38, 1], [0.28, 0.25, 0.22, 0.8]],
    size: [0.6, 1], sizeEase: 0.5, drag: 1.6, gravity: -1.5, turbulence: 1.8, turbulenceScale: 1, soft: 0.3,
  },
  /** Debris and grit: hard-edged scraps, lit, tumbling to the deck and skipping to rest. */
  chip: {
    shape: "chip", blend: "alpha", lit: { scatter: 0.1 }, color: [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 0]], mid: 0.85,
    size: [1, 1], drag: 0.5, gravity: GRAVITY, bounce: { restitution: 0.35, friction: 0.45 }, soft: 0.02, spin: 14,
  },
  /** A struck shield's motes (STRUCK): soft specks of its light, thrown off, slowing and drifting up as they fade. */
  glint: {
    shape: "dot", blend: "add", color: [[1, 1, 1, 1], [1, 1, 1, 0.7], [1, 1, 1, 0]], mid: 0.4,
    size: [1, 0.5], drag: 4.5, gravity: -0.5, soft: 0.05,
  },
  /** Motes of light that sift down through a light's afterglow, twinkling out (the transporter's, a level's). */
  mote: {
    shape: "dot", blend: "add", color: [[1, 1, 1, 0.9], [1, 1, 1, 0.9], [1, 1, 1, 0]], mid: 0.45,
    size: [1, 0.55], drag: 0.7, gravity: 0.35, soft: 0.05, fade: [0.15, 0.4],
  },
} as const satisfies Record<string, ParticleLook>;
type LookId = keyof typeof LOOKS;
/** GPU sparks are cheap: each burst throws this many times the sparks the sprite pool could afford, a little thinner. */
const SPARKS = { share: 2, width: 0.8 } as const;

// ---- the procedural shape sheet ------------------------------------------------------------------------------------

/** The sheet the procedural shapes sample: 4 × 4 cells of coverage (white, alpha), painted once at start. */
const SHAPES_SHEET = "fx-shapes";
const enum Cell {
  BeamCore = 0, BeamHot = 1, BeamCoreFlat = 2, BeamHotFlat = 3, OrbGlow = 4, ShellBody = 5, ShellRim = 6, BeamLink = 7, Wedge = 8,
  Star = 10, Column = 11, IceBody = 12, IceFacet = 13, IceRidge = 14,
}
/** The slash is laid as copies of one wedge of the band, this many radians wide, fading along the trail. */
const WEDGE = Math.PI / 12;
const SHEET = 512, CELL = 128;

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const fract = (x: number) => x - Math.floor(x);

/** Uneven hexagonal crystal: pointed crown, broad shoulders and a buried, bevelled foot. */
function iceCover(x: number, y: number): number {
  const top = smoothstep(0.96, 0.94, y), bottom = smoothstep(-0.98, -0.94, y);
  const shoulder = Math.min(1, Math.max(0, (0.94 - y) / 0.64));
  const foot = Math.min(1, Math.max(0, (y + 0.96) / 0.2));
  const left = -0.14 - 0.62 * shoulder * foot;
  const right = -0.14 + 0.9 * shoulder * foot;
  return top * bottom * smoothstep(left - 0.02, left + 0.02, x) * (1 - smoothstep(right - 0.02, right + 0.02, x));
}

/** Coverage, 0–1, of each cell at `x` across and `y` along (−1 … 1, +y the head). */
const CELLS: Readonly<Record<Cell, (x: number, y: number) => number>> = {
  [Cell.BeamCore]: (x, y) => { const head = (y + 1) / 2; return (1 - smoothstep(0.55, 1, Math.abs(x))) * head ** 1.4 * (1 - smoothstep(0.93, 1, head)); },
  [Cell.BeamHot]: (x, y) => (1 - smoothstep(0, 0.3, Math.abs(x))) * ((y + 1) / 2) ** 0.7,
  [Cell.BeamCoreFlat]: (x, y) => (1 - smoothstep(0.55, 1, Math.abs(x))) * (1 - smoothstep(0.93, 1, (y + 1) / 2)),
  [Cell.BeamLink]: (x) => 1 - smoothstep(0.55, 1, Math.abs(x)),
  [Cell.BeamHotFlat]: (x) => 1 - smoothstep(0, 0.3, Math.abs(x)),
  [Cell.OrbGlow]: (x, y) => Math.max(1 - Math.hypot(x, y), 0) ** 2,
  [Cell.ShellBody]: (x, y) => { const r = Math.hypot(x, y); return (1 - smoothstep(0.95, 1, r)) * (Math.min(r, 1) ** 5 * 0.85 + 0.1); },
  [Cell.ShellRim]: (x, y) => { const r = Math.hypot(x, y); return (1 - smoothstep(0.95, 1, r)) * Math.min(r, 1) ** 12; },
  [Cell.Wedge]: (x, y) => {
    const r = Math.hypot(x, y), band = smoothstep(0.34, 0.44, r) * (1 - smoothstep(0.94, 1, r));
    // Hard-sided but antialiased so copies laid edge to edge sum to one.
    return band * Math.min(1, Math.max(0, (WEDGE / 2 - Math.abs(Math.atan2(x, y))) / 0.02 + 0.5));
  },
  // Four tapering spikes round a soft hot centre: the pulp twinkle.
  [Cell.Star]: (x, y) => {
    const spike = (along: number, across: number) => Math.max(0, 1 - Math.abs(along)) ** 1.6 * (1 - smoothstep(0, 0.1 * (1 - Math.abs(along)) + 0.01, Math.abs(across)));
    return Math.max(spike(x, y), spike(y, x), Math.max(0, 1 - Math.hypot(x, y) / 0.38) ** 2);
  },
  // Soft-sided, soft-footed, with faint upright streaks of light in it; its upper half draws in and dims, so its top
  // runs into the bright line up its middle rather than ending square.
  [Cell.Column]: (x, y) => {
    const taper = smoothstep(0, 1, y), across = Math.abs(x) / (1 - 0.9 * taper);
    return (1 - smoothstep(0.3, 1, across)) * smoothstep(-1, -0.85, y) * (1 - taper) ** 1.5
      * (0.78 + 0.22 * (0.5 + 0.5 * Math.cos(across * Math.PI * 5)));
  },
  [Cell.IceBody]: iceCover,
  [Cell.IceFacet]: (x, y) => iceCover(x, y) * smoothstep(-0.14, -0.11, x - (1 - y) * 0.12),
  [Cell.IceRidge]: (x, y) => iceCover(x, y) * (1 - smoothstep(0.015, 0.035, Math.abs(x + 0.14 - (1 - y) * 0.12))),
};

function paintShapes(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SHEET;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(SHEET, SHEET);
  for (const [key, cover] of Object.entries(CELLS)) {
    const cell = Number(key), col = cell % 4, row = Math.floor(cell / 4);
    for (let py = 0; py < CELL; py++) for (let px = 0; px < CELL; px++) {
      const x = ((px + 0.5) / CELL) * 2 - 1, y = 1 - ((py + 0.5) / CELL) * 2;
      const o = ((row * CELL + py) * SHEET + col * CELL + px) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = 255;
      image.data[o + 3] = Math.round(Math.min(1, Math.max(0, cover(x, y))) * 255);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/** A cell's texture window, a texel in from its sides so neighbours never bleed in. */
function cellUv(cell: number, out: [number, number, number, number]) {
  const col = cell % 4, row = Math.floor(cell / 4), e = 1 / SHEET;
  out[0] = col / 4 + e; out[1] = row / 4 + e; out[2] = (col + 1) / 4 - e; out[3] = (row + 1) / 4 - e;
  return out;
}

/** sRGB byte → linear, and back. */
const DECODE = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const encode = (linear: number) => Math.round(255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055));

/**
 * The fx sheets are stored premultiplied (build/textures/fx.ts), and the sprite pass multiplies a texel by its alpha:
 * each sheet is loaded here and uploaded straight (colour ÷ alpha), so it draws once-multiplied as it did in three.
 */
async function straightSheet(ctx: ViewContext, id: SheetId): Promise<string> {
  const response = await fetchAsset(`fx-${id}.webp`);
  const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SHEET;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0, SHEET, SHEET);
  bitmap.close();
  const image = context.getImageData(0, 0, SHEET, SHEET);
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]! / 255;
    for (let c = 0; c < 3; c++) d[i + c] = a > 0 ? encode(Math.min(1, DECODE[d[i + c]!]! / a)) : 0;
  }
  context.putImageData(image, 0, 0);
  const name = `fx-${id}:straight`;
  ctx.renderer.fx.upload(name, canvas);
  // Uploads queue their mip passes on the array's pending list; drained here, as nothing else awaits it after load.
  void ctx.renderer.fx.ready();
  return name;
}

// ---- small vector helpers (in place) --------------------------------------------------------------------------------

const v3 = (): Vec3 => [0, 0, 0];
const set = (o: Vec3, x: number, y: number, z: number): Vec3 => { o[0] = x; o[1] = y; o[2] = z; return o; };
const copy = (o: Vec3, a: Readonly<Vec3>): Vec3 => set(o, a[0], a[1], a[2]);
const addScaled = (o: Vec3, a: Readonly<Vec3>, s: number): Vec3 => set(o, o[0] + a[0] * s, o[1] + a[1] * s, o[2] + a[2] * s);
const add = (o: Vec3, a: Readonly<Vec3>): Vec3 => addScaled(o, a, 1);
const sub = (o: Vec3, a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => set(o, a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const scale = (o: Vec3, s: number): Vec3 => set(o, o[0] * s, o[1] * s, o[2] * s);
const lerp = (o: Vec3, a: Readonly<Vec3>, b: Readonly<Vec3>, t: number): Vec3 =>
  set(o, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
const length = (a: Readonly<Vec3>) => Math.hypot(a[0], a[1], a[2]);
const distance = (a: Readonly<Vec3>, b: Readonly<Vec3>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const normalize = (o: Vec3): Vec3 => { const l = length(o); return l > 0 ? scale(o, 1 / l) : o; };
const cross = (o: Vec3, a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 =>
  set(o, a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
/** Turns `o` about +Y by `angle` (three's applyAxisAngle(UP, angle)). */
const turnY = (o: Vec3, angle: number): Vec3 => {
  const c = Math.cos(angle), s = Math.sin(angle);
  return set(o, o[0] * c + o[2] * s, o[1], -o[0] * s + o[2] * c);
};
const UP: Readonly<Vec3> = [0, 1, 0], Z: Readonly<Vec3> = [0, 0, 1];
const isPoint = (at: EffectPlace): at is Vec3 => Array.isArray(at);

const easeOut = (t: number) => 1 - (1 - t) ** 2;
const random = (effect: Effect, from: number, to: number) => from + effect.random() * (to - from);

const colours = new Map<string, readonly [number, number, number]>();
/** sRGB hex → linear RGB, as three's Color.set did in its linear working space. */
function hex(value: string): readonly [number, number, number] {
  let known = colours.get(value);
  if (!known) colours.set(value, known = linearColor(value));
  return known;
}

// ---- particles and effects ------------------------------------------------------------------------------------------

interface Particle {
  batch: Batch;
  effect: Effect;
  /** World position, or the offset from the effect's origin when `local`. */
  position: Vec3;
  velocity: Vec3;
  axis: Vec3;
  local: boolean;
  mode: Mode;
  /** Follow the velocity for the stretched axis; length grows by `stretch` × speed. */
  alongVelocity: boolean;
  stretch: number;
  gravity: number;
  drag: number;
  width: [number, number];
  length: [number, number];
  rotation: number;
  spin: number;
  age: number;
  life: number;
  delay: number;
  /** Linear RGB × intensity. */
  color: Vec3;
  opacity: number;
  fadeIn: number;
  fadeOut: number;
  /** 0: blended over; 1: purely added; between: partly both (premultiplied, alpha × (1 − glow)). */
  glow: number;
  /**
 * Of a purely added particle, the share of its core laid over what is behind as paint of its own light (unlit,
 * blended) instead of added: added light all but vanishes over a sunlit deck, a solid core reads on any floor (ART
 * "Effects": solid saturated cores). Its hot centre stays added.
 */
  solid: number;
  /** Flipbook frames played over the life (sheet batches) or the Shape kind (shape batch). */
  frame: number;
  frames: number;
  a: number;
  b: number;
  alive: boolean;
}

interface Batch { id: BatchId; pool: Particle[]; live: Particle[] }

interface Effect {
  id: EffectId;
  random: Random;
  actorId?: string;
  anchor?: { actorId: string; anchor: AnchorName };
  origin: Vec3;
  to: Vec3;
  toAnchor?: EffectPlace;
  age: number;
  /** performance.now when it was played. */
  born: number;
  /** The effect keeps ticking (emitting) until this age; it ends once that has passed and its particles are gone. */
  until: number;
  scale: number;
  /** Its colour family (its id, for the effects it plays on), and its one colour (`color`, or the family's body). */
  familyId: FamilyId;
  family: Family;
  color: Vec3;
  particles: Set<Particle>;
  tick?: (effect: Effect, dt: number) => void;
  /** Runs once as it ends, early or not: gives back what it held of an actor (a figure's dissolve). */
  release?: () => void;
  /** Emitter clock. */
  clock: number;
  /** Set once a one-shot follow-up (a shell's burst, a jet's splash) has played. */
  stopped: boolean;
}

type Init = Partial<Omit<Particle, "batch" | "effect" | "position" | "velocity" | "axis" | "color" | "width" | "length" | "ends">> & {
  at?: Readonly<Vec3>; velocity?: Readonly<Vec3>; axis?: Readonly<Vec3>; color?: Readonly<Vec3> | string;
  width?: readonly [number, number]; length?: readonly [number, number];
};

/** A queued sprite, pooled across frames (the forward pass reads it when the frame draws, then forgets it). */
interface Slot {
  center: Vec3; right: Vec3; up: Vec3;
  color: [number, number, number, number];
  shape: "texture" | "disc" | "ring" | "sector" | "rect";
  blend: "add" | "alpha";
  texture?: string;
  uv: [number, number, number, number];
  param?: number;
  softness?: number;
  depthFade?: number;
  lit?: boolean;
}

// ---- the system --------------------------------------------------------------------------------------------------

export function createEffects(ctx: ViewContext, actors: EffectActors, feel: EffectFeel): Effects {
  const audio = ctx.audio;
  const batches = new Map<BatchId, Batch>();
  for (const { id, capacity } of BATCHES) {
    const batch: Batch = { id, pool: [], live: [] };
    for (let i = 0; i < capacity; i++)
      batch.pool.push({
        batch, effect: undefined as unknown as Effect, position: v3(), velocity: v3(), axis: v3(), local: false,
        mode: Mode.Billboard, alongVelocity: false, stretch: 0, gravity: 0, drag: 0, width: [1, 1], length: [1, 1],
        rotation: 0, spin: 0, age: 0, life: 1, delay: 0, color: v3(), opacity: 1, fadeIn: 0, fadeOut: 0,
        glow: 0, solid: 0, frame: 0, frames: FLIPBOOK, a: 0, b: 0, alive: false,
      });
    batches.set(id, batch);
  }
  ctx.renderer.fx.upload(SHAPES_SHEET, paintShapes());
  void ctx.renderer.fx.ready();
  /** Each flipbook's straight upload, once loaded; its particles simulate but draw only from then. */
  const sheets = new Map<SheetId, string>();
  for (const { id } of BATCHES)
    if (id !== "shape") straightSheet(ctx, id).then(name => sheets.set(id, name), error => console.error(error));

  const live: Effect[] = [];
  /**
   * Effects that have ended, and those free to play again: an ended effect is held to the next step, as the code
   * finishing this frame's work may still be holding it.
   */
  const spent: Effect[] = [], spare: Effect[] = [];
  const placed = v3();
  const traced: EffectTrace[] = [];
  const kicks: { metres: number; seconds: number; age: number }[] = [];
  /** Actors held by hit-stop: seconds left. */
  const stops = new Map<string, number>();
  const scratch = v3(), scratch2 = v3(), scratch3 = v3(), colour = v3();
  const velocity = v3(), point = v3(), tracerHead = v3(), tracerTail = v3();
  const size = v3();

  /** `colour` set to a hex or linear colour × `intensity`. */
  function tint(color: string | Readonly<Vec3>, intensity = 1): Vec3 {
    const c = typeof color === "string" ? hex(color) : color;
    return set(colour, c[0] * intensity, c[1] * intensity, c[2] * intensity);
  }

  /** Resolves a place to world space; false when its actor is not drawn here. */
  function resolve(at: EffectPlace, out: Vec3): boolean {
    if (isPoint(at)) {
      copy(out, at);
      return true;
    }
    if (actors.anchor(at.actorId, at.anchor, out)) return true;
    // A rig without that socket plays at its chest.
    return at.anchor !== "chest" && actors.anchor(at.actorId, "chest", out);
  }

  /** The actor's drawn box size, or a person's when it has none. */
  function sizeOf(id: string | undefined, out: Vec3): Vec3 {
    return id && actors.size(id, out) ? out : set(out, 0.8, 1.8, 0.8);
  }
  /** How wide the body standing at `at` is (its drawn box across), within BLAST: a landing's burst stays inside it. */
  function bodyWidth(at: EffectPlace | undefined): number {
    const box = sizeOf(at && !isPoint(at) ? at.actorId : undefined, size);
    return Math.min(BLAST.most, Math.max(BLAST.least, box[0], box[2]));
  }

  function end(effect: Effect) {
    effect.release?.();
    for (const particle of effect.particles) particle.alive = false;
    effect.particles.clear();
    const index = live.indexOf(effect);
    if (index < 0) return;
    live.splice(index, 1);
    spent.push(effect);
  }
  /** The effect to give way when MAX_LIVE is reached: the oldest burst, else the oldest. */
  function burstToEnd(): Effect {
    for (const other of live) if (other.until <= HELD_SECONDS) return other;
    return live[0]!;
  }

  /** A particle with every field reset; null when the sheet's pool is exhausted (the effect simply draws less). */
  function emit(effect: Effect, id: BatchId, init: Init): Particle | null {
    const batch = batches.get(id)!;
    const particle = batch.pool.pop();
    if (!particle) return null;
    particle.effect = effect;
    particle.local = init.local ?? false;
    copy(particle.position, init.at ?? (particle.local ? set(scratch, 0, 0, 0) : effect.origin));
    copy(particle.velocity, init.velocity ?? set(scratch, 0, 0, 0));
    copy(particle.axis, init.axis ?? set(scratch, 0, 1, 0));
    particle.mode = init.mode ?? Mode.Billboard;
    particle.alongVelocity = init.alongVelocity ?? false;
    particle.stretch = init.stretch ?? 0;
    particle.gravity = init.gravity ?? 0;
    particle.drag = init.drag ?? 0;
    // Copied into the particle's own pair: a shared pair would let `span` stretch a beam's width with its length.
    const width = init.width ?? DEFAULT_WIDTH, length = init.length ?? width;
    particle.width[0] = width[0];
    particle.width[1] = width[1];
    particle.length[0] = length[0];
    particle.length[1] = length[1];
    particle.rotation = init.rotation ?? 0;
    particle.spin = init.spin ?? 0;
    particle.age = 0;
    particle.life = init.life ?? 0.5;
    particle.delay = init.delay ?? 0;
    if (typeof init.color === "string") copy(particle.color, hex(init.color));
    else copy(particle.color, init.color ?? effect.color);
    particle.opacity = init.opacity ?? 1;
    particle.fadeIn = init.fadeIn ?? 0;
    particle.fadeOut = init.fadeOut ?? 0;
    particle.glow = init.glow ?? 0;
    particle.solid = init.solid ?? 0;
    particle.frame = init.frame ?? 0;
    particle.frames = init.frames ?? FLIPBOOK;
    particle.a = init.a ?? 0;
    particle.b = init.b ?? 0;
    particle.alive = true;
    batch.live.push(particle);
    effect.particles.add(particle);
    return particle;
  }

  /** A unit vector: uniform on the sphere, or within `cone` radians of `around`. */
  const basisA = v3(), basisB = v3(), basisN = v3();
  function direction(effect: Effect, out: Vec3, around?: Readonly<Vec3>, cone = Math.PI): Vec3 {
    const z = 1 - effect.random() * (1 - Math.cos(cone)), phi = effect.random() * Math.PI * 2, s = Math.sqrt(Math.max(0, 1 - z * z));
    const x = s * Math.cos(phi), y = s * Math.sin(phi);
    if (!around) return set(out, x, y, z);
    // Any frame with `around` as its z: the cone is symmetric about it.
    normalize(copy(basisN, around));
    normalize(cross(basisA, basisN, Math.abs(basisN[1]) < 0.9 ? UP : Z));
    cross(basisB, basisN, basisA);
    return set(out,
      basisA[0] * x + basisB[0] * y + basisN[0] * z,
      basisA[1] * x + basisB[1] * y + basisN[1] * z,
      basisA[2] * x + basisB[2] * y + basisN[2] * z);
  }

  // ---- the GPU particles --------------------------------------------------------------------------------------

  const particles = ctx.renderer.particles;
  const kinds = Object.fromEntries(Object.entries(LOOKS).map(([name, look]) => [name, particles.define(name, look)])) as Record<LookId, number>;
  const gpuAt = v3();

  /** A GPU burst's tint: `color` × `intensity` (display terms), an array of its own. */
  function light(color: string | Readonly<Vec3>, intensity: number): Vec3 {
    const c = typeof color === "string" ? hex(color) : color;
    return [c[0] * intensity, c[1] * intensity, c[2] * intensity];
  }

  /** Round fractional counts up or down at random so trickles keep flowing. */
  function roundCount(effect: Effect, count: number): number {
    return Math.floor(count) + Number(effect.random() < count % 1);
  }

  /**
 * Hot streaks that fly out within `cone` of `around`, fall and cool along their flight, skipping off the deck and
 * the walls. Light ones (`gravity` under 6) float down; `gravity` 0 or less carries them up.
 */
  function sparks(effect: Effect, count: number, o: {
    around?: Readonly<Vec3>; cone?: number; speed: readonly [number, number]; life: readonly [number, number]; width: number;
    color?: string; at?: Readonly<Vec3>; gravity?: number; intensity?: number;
  }) {
    const whole = roundCount(effect, count * SPARKS.share);
    if (!whole) return;
    const gravity = o.gravity ?? GRAVITY, width = o.width * SPARKS.width * effect.scale;
    particles.emit({
      seed: (effect.random() * 0x100000000) >>> 0,
      kind: kinds[gravity <= 0 ? "rise" : gravity < 6 ? "ember" : "spark"], count: whole, at: o.at ?? effect.origin,
      direction: o.around, cone: o.around ? o.cone : Math.PI, speed: [o.speed[0] * effect.scale, o.speed[1] * effect.scale],
      life: o.life, size: [width * 0.7, width * 1.2], tint: light(o.color ?? effect.family.body, o.intensity ?? 0.6),
    });
  }

  /** Scraps and grit thrown within `cone` of `around`: lit, tumbling to the deck and skipping to rest. */
  function chips(effect: Effect, count: number, o: {
    at?: Readonly<Vec3>; around?: Readonly<Vec3>; cone?: number; speed: readonly [number, number]; life: readonly [number, number];
    size: readonly [number, number]; color: string; radius?: number; radial?: boolean;
  }) {
    const whole = roundCount(effect, count);
    if (!whole) return;
    particles.emit({
      seed: (effect.random() * 0x100000000) >>> 0,
      kind: kinds.chip, count: whole, at: o.at ?? effect.origin, radius: o.radius, radial: o.radial, direction: o.around,
      cone: o.around ? o.cone : Math.PI, speed: [o.speed[0] * effect.scale, o.speed[1] * effect.scale], life: o.life,
      size: [o.size[0] * effect.scale, o.size[1] * effect.scale], tint: hex(o.color),
    });
  }

  function flash(effect: Effect, size: number, life: number, color: string | Readonly<Vec3>, intensity = 0.42, at?: Readonly<Vec3>, delay?: number, solid = 0) {
    emit(effect, "flash", {
      at, delay, width: [size * 0.7 * effect.scale, size * effect.scale], life, glow: 1, solid, rotation: effect.random() * Math.PI,
      color: tint(color, intensity),
    });
  }

  /** A rim-lit shell round the effect's actor that flares and fades: the weak spot's, the blinding light's. */
  function shellFlare(effect: Effect, color: string | Readonly<Vec3>, life: number, intensity = 0.19) {
    const box = sizeOf(effect.actorId, scratch3);
    const across = Math.max(box[0], box[2]);
    return emit(effect, "shape", {
      local: true, width: [across * 0.6, across * 0.72], length: [box[1] * 0.58, box[1] * 0.68], life, frame: Shape.Shell,
      b: 0.26, glow: 1, fadeOut: life * 0.8, color: tint(color, intensity),
    });
  }

  /**
 * A struck shield (STRUCK) round the effect's actor: its bubble's arc where the blow from `to` met it (with no `to`,
 * the blow came from the way the actor faces), and the motes off it.
 */
  function struck(effect: Effect, look: typeof STRUCK.hit | typeof STRUCK.break) {
    const box = sizeOf(effect.actorId, scratch3), radius = Math.max(box[0], box[2]) * STRUCK.bubble;
    const way = sub(v3(), effect.to, effect.origin);
    way[1] = 0;
    if (length(way) < 0.05) {
      const yaw = (effect.actorId && actors.yaw(effect.actorId)) || 0;
      set(way, Math.sin(yaw), 0, Math.cos(yaw));
    }
    normalize(way);
    const blue = light(SHIELD, look.light), { segments } = STRUCK;
    const arc = Array.from({ length: segments }, (_, k) => {
      const u = ((k + 0.5) / segments) * 2 - 1;
      return emit(effect, "shape", {
        mode: Mode.Stretched, width: [STRUCK.width, STRUCK.width], life: look.life, frame: Shape.Beam, a: 0, b: 0, glow: 1,
        opacity: 1 - 0.75 * u * u, fadeOut: look.life, color: blue,
      });
    });
    const from = v3(), to = v3(), turn = v3();
    effect.until = look.life;
    effect.tick = (self) => {
      const t = easeOut(Math.min(1, self.age / look.life));
      const spread = look.spread[0] + (look.spread[1] - look.spread[0]) * t, reach = radius * (1 + STRUCK.swell * t);
      arc.forEach((segment, k) => {
        addScaled(copy(from, self.origin), turnY(copy(turn, way), spread * ((2 * k) / segments - 1)), reach);
        addScaled(copy(to, self.origin), turnY(copy(turn, way), spread * ((2 * (k + 1)) / segments - 1)), reach);
        span(segment, from, to);
      });
    };
    const count = roundCount(effect, look.motes);
    if (count) particles.emit({
      seed: (effect.random() * 0x100000000) >>> 0,
      kind: kinds.glint, count, at: addScaled(copy(v3(), effect.origin), way, radius), radius: 0.04, direction: way,
      cone: 1.5, speed: look.speed, life: look.moteLife, size: STRUCK.moteSize, tint: blue,
    });
  }

  /**
 * A puff of smoke (or dust, for chalk and deck colours; hot gas where it `glow`s; `sheet` "flame" for fire): `count`
 * of them within `spread` metres, each growing to about `size[1]` metres, lit where it drifts. `at` is an offset from
 * the effect's origin when `local`.
 */
  function puff(effect: Effect, o: {
    at?: Readonly<Vec3>; velocity?: Readonly<Vec3>; size: readonly [number, number]; life: number; color: string; opacity?: number;
    sheet?: "smoke" | "flame"; glow?: number; delay?: number; local?: boolean; count?: number; spread?: number;
  }) {
    const look: LookId = o.sheet === "flame" ? "flame" : (o.glow ?? 0) > 0 ? "heat" : o.color === CHALK || o.color === DUST ? "dust" : "smoke";
    const at = o.at && o.local ? add(copy(gpuAt, o.at), effect.origin) : o.at ?? effect.origin;
    const end = o.size[1] * effect.scale;
    particles.emit({
      seed: (effect.random() * 0x100000000) >>> 0,
      kind: kinds[look], count: o.count ?? 1, at, radius: o.spread, velocity: o.velocity, speed: [0, 0], life: [o.life * 0.9, o.life * 1.1],
      size: [end * 0.85, end * 1.15], tint: look === "flame" ? white : hex(o.color), opacity: o.opacity ?? 1, delay: o.delay,
    });
  }

  /**
   * A ring of `color` (× `intensity`), its band brightening outward to a `hot` edge (its gain); flat on the deck, on the
   * face whose normal is `face`, or facing the eye.
   */
  function ring(effect: Effect, o: {
    at?: Readonly<Vec3>; flat: boolean; face?: Readonly<Vec3>; radius: readonly [number, number]; life: number; color: string; inner?: number;
    intensity?: number; local?: boolean; hot?: number; delay?: number; glow?: number;
  }) {
    return emit(effect, "shape", {
      at: o.at, local: o.local, mode: o.face ? Mode.Faced : o.flat ? Mode.Flat : Mode.Billboard, axis: o.face ?? Z,
      width: [o.radius[0] * effect.scale, o.radius[1] * effect.scale], life: o.life, delay: o.delay, glow: o.glow ?? 1,
      frame: Shape.Ring, a: o.inner ?? 0.8, b: o.hot ?? 0.1, fadeOut: o.life * 0.6,
      color: tint(o.color, o.intensity ?? 0.24),
    });
  }

  /**
 * The pulp "zap": a hit's ring pulse, a thick band of `color` with a hot inner edge that snaps out from the hit to
 * `radius` metres and is gone, facing the eye.
 */
  function zap(effect: Effect, radius: number, life: number, color: string, at?: Readonly<Vec3>, delay?: number, solid: number = SOLID.zap) {
    return emit(effect, "shape", {
      at, axis: Z, width: [radius * 0.2 * effect.scale, radius * effect.scale], life, delay, glow: 1, solid,
      frame: Shape.Ring, a: 0.68, b: 0.3, fadeOut: life * 0.55, color: tint(color, 0.7),
    });
  }

  /**
 * A comic starburst: `rays` chunky spikes of `color` (× `intensity`) snapping out round `at` (the effect's origin),
 * laid across `facing` (toward whoever should see it square on), alternately long and short.
 */
  const burstSide = v3();
  function starburst(effect: Effect, rays: number, reach: number, width: number, life: number, color: string, facing?: Readonly<Vec3>,
    at?: Readonly<Vec3>, intensity = 0.8) {
    const side = normalize(facing ? cross(burstSide, facing, UP) : set(burstSide, 1, 0, 0));
    if (length(side) < 0.5) set(side, 1, 0, 0);
    const spin = random(effect, 0, Math.PI);
    for (let i = 0; i < rays; i++) {
      const angle = spin + (i / rays) * Math.PI * 2, long = i % 2 ? 0.62 : 1;
      const ray = emit(effect, "spark", {
        at, mode: Mode.Stretched, axis: normalize(addScaled(scale(copy(velocity, side), Math.cos(angle)), UP, Math.sin(angle))),
        width: [width * effect.scale, width * 0.4 * effect.scale], life, glow: 1, solid: SOLID.flash, fadeOut: life * 0.6, color: tint(color, intensity),
      });
      if (!ray) continue;
      ray.length = [reach * 0.25 * long * effect.scale, reach * 0.5 * long * effect.scale];
      addScaled(ray.position, ray.axis, reach * 0.42 * long * effect.scale);
    }
  }

  /** The endpoint of a travelling effect, re-read each frame from `to` while its actor is drawn. */
  function target(effect: Effect): Vec3 {
    if (effect.toAnchor) resolve(effect.toAnchor, effect.to);
    return effect.to;
  }

  function beam(effect: Effect, width: number, color: string | Readonly<Vec3>, intensity: number, solid = 0, falloff = 1.4) {
    return emit(effect, "shape", {
      mode: Mode.Stretched, width: [width, width], life: 10, frame: Shape.Beam, a: falloff, b: 0.29, glow: 1, solid,
      color: tint(color, intensity),
    });
  }

  /** Lays a stretched particle from `from` to `to`. */
  function span(particle: Particle | null, from: Readonly<Vec3>, to: Readonly<Vec3>) {
    if (!particle) return;
    scale(add(copy(particle.position, from), to), 0.5);
    sub(particle.axis, to, from);
    const half = length(particle.axis) / 2;
    particle.length[0] = particle.length[1] = Math.max(half, 0.001);
    if (half < 0.001) set(particle.axis, 0, 1, 0);
  }

  // ---- one builder per effect ------------------------------------------------------------------------------------

  /**
 * A projectile (BOLTS): its head in its halo racing from the muzzle to the target over `flight` seconds, the tail
 * and its sheath stretched behind, shedding what its look sheds; `land` plays where it strikes (none: the hit's
 * impact is the landing). Landing marks it `stopped`, and the hits it carries show then (`landing`).
 */
  function bolt(effect: Effect, look: BoltLook, flight: number, land?: (self: Effect, at: Vec3, back: Vec3) => void) {
    const { core, body, rim } = effect.family;
    const halo = emit(effect, "shape", {
      width: [look.halo, look.halo], life: 10, frame: Shape.Orb, a: 0.05, b: 0, glow: 1, solid: SOLID.halo, color: tint(rim, 0.45),
    });
    const head = emit(effect, "shape", {
      width: [look.head, look.head], life: 10, frame: Shape.Orb, a: 0.5, b: 0.6, glow: 1, solid: SOLID.round, color: tint(body, 0.75),
    });
    const sheath = look.sheath ? beam(effect, look.sheath, rim, 0.15) : null;
    const tail = beam(effect, look.tail, rim, 0.75, SOLID.round);
    const seconds = Math.max(flight, 1 / 60);
    effect.until = seconds;
    effect.tick = (self, dt) => {
      const end = target(self), t = Math.min(1, self.age / seconds), reach = Math.max(0.01, distance(self.origin, end));
      lerp(tracerHead, self.origin, end, t);
      lerp(tracerTail, self.origin, end, Math.max(0, t - look.length / reach));
      if (head) copy(head.position, tracerHead);
      if (halo) {
        copy(halo.position, tracerHead);
        halo.width[0] = halo.width[1] = look.halo * (1 + 0.14 * Math.sin(self.age * look.pulse * Math.PI * 2));
      }
      span(tail, tracerTail, tracerHead);
      span(sheath, tracerTail, tracerHead);
      if (look.sheds === "motes" && t < 1 && (self.clock += dt) > 0.012) {
        self.clock = 0;
        emit(self, "spark", {
          at: tracerHead, velocity: scale(direction(effect, velocity), random(effect, 0.3, 0.9)), mode: Mode.Stretched, alongVelocity: true,
          stretch: 0.05, drag: 2, width: [0.035, 0.015], length: [0.04, 0.02], life: random(effect, 0.2, 0.32), glow: 1,
          color: tint(core, 0.36),
        });
      }
      if (look.sheds === "embers" && t < 1 && (self.clock += dt) > 0.012) {
        self.clock = 0;
        // Cinders shed along the round's path, drifting down and skipping off the deck.
        sub(scratch3, tracerHead, tracerTail);
        particles.emit({
          seed: (effect.random() * 0x100000000) >>> 0,
          kind: kinds.ember, count: roundCount(effect, 3), at: tracerTail, line: scratch3, velocity: set(velocity, 0, 0.5, 0), speed: [0.2, 0.8],
          life: [0.35, 0.7], size: [0.025, 0.035], tint: light(body, 0.36),
        });
      }
      if (t < 1 || self.stopped) return;
      self.stopped = true;
      for (const particle of [head, halo, tail, sheath]) if (particle) particle.life = 0;
      land?.(self, end, sub(scratch2, self.origin, end));
    };
  }

  /** A small pulse striking home: a hot pop, a zap ring and a few sparks back toward the shooter. */
  function pop(self: Effect, at: Readonly<Vec3>, back: Readonly<Vec3>) {
    const { core, body } = self.family;
    flash(self, 0.45, 0.07, core, 0.8, at);
    zap(self, 0.5, 0.11, body, at);
    sparks(self, 3, { at, around: back, cone: 1.1, speed: [3, 6], life: [0.12, 0.22], width: 0.045, intensity: 0.6 });
  }

  /** The transporter's gold pad on the deck at `base`, TRANSPORTER.pad across: a soft disc inside a bright rim. */
  function goldPad(effect: Effect, base: Readonly<Vec3>, life: number, fadeIn: number, fadeOut: number) {
    const { pad } = TRANSPORTER;
    copy(point, base)[1] = base[1] + 0.025;
    const disc = emit(effect, "shape", {
      at: point, mode: Mode.Flat, axis: Z, width: [pad, pad], life, glow: 1, frame: Shape.Ring, a: 0, b: 0.06,
      fadeIn, fadeOut, color: tint(GOLD.body, 0.12),
    });
    const rim = emit(effect, "shape", {
      at: point, mode: Mode.Flat, axis: Z, width: [pad, pad], life, glow: 1, frame: Shape.Ring, a: 0.88, b: 0.15,
      fadeIn, fadeOut, color: tint(GOLD.body, 0.3),
    });
    return { disc, rim };
  }
  /** The transporter's golden column, covering `cover` of the figure standing in it; `span` lays it. */
  function goldColumn(effect: Effect, life: number, cover: number = TRANSPORTER.cover) {
    const { radius, toward } = TRANSPORTER;
    return emit(effect, "shape", {
      mode: Mode.Stretched, width: [radius, radius], life, frame: Shape.Column, a: cover, b: toward, glow: 1,
      color: tint(GOLD.body, 0.3),
    });
  }
  /** The transporter's scan ring, flat at `at`, climbing `rise` metres a second. */
  function goldScan(effect: Effect, at: Readonly<Vec3>, life: number, rise = 0, fade = 0) {
    const across = TRANSPORTER.radius * 0.8;
    return emit(effect, "shape", {
      at, velocity: set(velocity, 0, rise, 0), mode: Mode.Flat, axis: Z, width: [across, across], life, glow: 1,
      frame: Shape.Ring, a: 0.78, b: 0.19, fadeIn: fade, fadeOut: fade, color: tint(GOLD.core, 0.38),
    });
  }
  /** How far the veil `top` metres tall has drawn in toward the line `h` metres up (0 full width, 1 the line): its Column cell. */
  function veilDrawn(h: number, top: number) {
    return smoothstep(0, 1, 2 * h / top - 1);
  }
  /**
   * A gold twinkle somewhere in the veil `top` metres tall round `base`, thinning toward its top and kept inside it as it
   * draws in, drifting up (or down) at `drift` m/s.
   */
  function goldMote(effect: Effect, base: Readonly<Vec3>, top: number, drift: number, life: number, fade = 0) {
    const h = 0.05 + (top * 0.9 - 0.05) * effect.random() ** 1.5;
    const angle = random(effect, 0, Math.PI * 2), r = TRANSPORTER.radius * 0.8 * (1 - 0.9 * veilDrawn(h, top)) * Math.sqrt(effect.random());
    return emit(effect, "shape", {
      at: set(point, base[0] + Math.cos(angle) * r, base[1] + h, base[2] + Math.sin(angle) * r),
      velocity: set(velocity, 0, drift, 0), width: [random(effect, 0.05, 0.11), random(effect, 0.05, 0.11)], life, fadeIn: fade,
      fadeOut: fade * 2, frame: Shape.Star, a: random(effect, 0, 6), b: random(effect, 4, 9), glow: 1,
      color: tint(effect.random() < 0.35 ? GOLD.core : GOLD.body, 0.38),
    });
  }

  /**
 * The transporter round the figure at the effect's origin: one sequence on beats.ts's clock `tau`, forwards to arrive and
 * backwards to leave (TRANSPORT). A shaft of light (a soft column round a bright line, TRANSPORTER) comes down from
 * `line.reach` metres up to stand on the pad at `drop`, where a ring of light flares out across the deck and the pad
 * lights; the figure forms on the scan line (scanLine) crown first with motes sinking off the ring; then the shaft thins
 * away and the gold cools. Leaving it is the same run backwards: the shaft stands, the figure goes feet first on the
 * ring, the deck ring draws back in and the shaft lifts off the pad and goes up. An actor's figure is dissolved by the
 * actors (`form`) in step with it; nothing is laid over the figure.
 */
  function transporter(effect: Effect, leaving: boolean) {
    const id = effect.actorId, { sparkles: count, radius, line: shaft } = TRANSPORTER, [scanFrom, scanTo] = TRANSPORT.scan;
    const height = sizeOf(id, scratch3)[1], standing = height * 1.12;
    const base = copy(v3(), effect.origin), head = v3(), foot = v3(), crown = v3();
    set(crown, base[0], base[1] + standing + shaft.reach, base[2]);
    const life = TRANSPORT.seconds + TRANSPORTER.linger;
    effect.until = life;
    // A captain taken is gone for good with the scene (the black is down by the end): never put back whole for a last frame.
    effect.release = () => { if (id && !leaving) actors.form(id, null); };
    const { disc, rim } = goldPad(effect, base, life, 0, 0);
    const column = goldColumn(effect, life, TRANSPORTER.cover);
    const core = emit(effect, "shape", {
      mode: Mode.Stretched, axis: UP, width: [shaft.width, shaft.width], length: [0.01, 0.01], life, frame: Shape.Beam, a: 0, b: 0.5,
      glow: 1, opacity: 0, color: tint(GOLD.core, 1.1),
    });
    const scan = goldScan(effect, base, life);
    const wide = emit(effect, "shape", {
      at: base, mode: Mode.Flat, axis: Z, width: [radius, radius], life, glow: 1, frame: Shape.Ring, a: 0.86, b: 0.2, opacity: 0,
      color: tint(GOLD.core, 0.6),
    });
    const sparkles: (Particle | null)[] = [];
    for (let i = 0; i < count; i++)
      sparkles.push(goldMote(effect, base, standing + TRANSPORTER.taper, leaving ? random(effect, 0.1, 0.4) : -random(effect, 0.1, 0.3), life));
    let shedFrom = scanLine(leaving, 0);
    effect.tick = self => {
      const age = self.age, tau = beamClock(leaving, age), line = scanLine(leaving, age), scanning = tau > scanFrom && tau < scanTo;
      if (id) actors.form(id, { line, ...beamGold(leaving, age) });
      // `down`: how far the shaft has come to the pad (0 up in the air, 1 standing); `thin`: the tail that takes it away;
      // `strength`: the shaft's light; `flare`: the meeting of shaft and pad.
      const down = smoothstep(0, TRANSPORT.drop, tau), thin = smoothstep(scanTo, TRANSPORT.seconds, tau);
      const strength = Math.min(1, tau / 0.06) * (1 - thin), flare = 1 - smoothstep(0, 0.18, Math.abs(tau - TRANSPORT.drop));
      const aloft = (1 - down) * (1 - down);
      set(foot, base[0], base[1] + shaft.foot * aloft, base[2]);
      set(head, base[0], base[1] + standing + TRANSPORTER.taper + shaft.reach * aloft, base[2]);
      if (column) {
        span(column, foot, head);
        column.width[0] = column.width[1] = radius * (0.5 + 0.5 * down) * (1 - 0.4 * thin);
        column.opacity = strength * 0.85;
      }
      if (core) {
        span(core, foot, crown);
        core.width[0] = core.width[1] = shaft.width * (0.5 + 0.5 * (1 - down)) * (1 - thin);
        core.opacity = strength * (0.35 + 0.65 * (1 - down));
      }
      // The pad lights as the shaft meets it and goes dark as it lifts away; the ring flares across the deck from the meeting.
      const lit = down * (1 - thin), spread = smoothstep(TRANSPORT.drop, TRANSPORT.drop + shaft.flare, tau);
      if (disc) disc.opacity = lit * 0.8;
      if (rim) {
        rim.opacity = lit * (0.7 + 0.6 * flare);
        rim.width[0] = rim.width[1] = TRANSPORTER.pad * (1 + 0.15 * flare);
      }
      if (wide) {
        wide.width[0] = wide.width[1] = radius * (0.9 + shaft.spread * spread);
        wide.opacity = (tau >= TRANSPORT.drop ? 1 : 0) * (1 - spread);
      }
      // The scan ring rides the line while it crosses the figure.
      if (scan) {
        scan.position[1] = base[1] + height * line;
        scan.opacity = scanning ? 1 : 0;
      }
      for (const sparkle of sparkles) {
        if (!sparkle?.alive) continue;
        const up = sparkle.position[1] - base[1], near = 1 - smoothstep(0, 0.8, Math.abs(up - height * line));
        sparkle.opacity = strength * down * (0.2 + 0.8 * near) * (1 - veilDrawn(up, standing + TRANSPORTER.taper)) ** 1.5;
      }
      // Motes shed from the ring as it crosses the figure, so many a metre of its travel (as thick where it eases as where
      // it runs) and thinning toward the crown: lifted away leaving, sinking arriving.
      self.clock += Math.abs(line - shedFrom) * height * TRANSPORTER.shed * smoothstep(0, 0.35, SCAN.top - line);
      shedFrom = line;
      const shed = Math.floor(self.clock);
      self.clock -= shed;
      if (shed) particles.emit({
        seed: (self.random() * 0x100000000) >>> 0, kind: leaving ? kinds.glint : kinds.mote, count: shed,
        at: set(gpuAt, base[0], base[1] + height * line, base[2]),
        box: [radius * 0.75, 0.03, radius * 0.75], velocity: [0, leaving ? 0.9 : -0.5, 0], speed: [0, 0.5], life: [0.45, 0.9],
        size: [0.03, 0.06], tint: light(GOLD.body, 0.8),
      });
    };
  }

  function controlField(effect: Effect, options: EffectOptions, color: string, height: number, radius: number) {
    const seconds = options.seconds ?? 6;
    effect.until = seconds;
    ring(effect, { local: true, at: [0, 0.05, 0], flat: true, radius: [radius, radius], life: seconds, color, inner: 0.88, intensity: 0.35 });
    const shell = emit(effect, "shape", {
      local: true, at: [0, height * 0.5, 0], width: [radius, radius], length: [height * 0.55, height * 0.55],
      life: seconds, frame: Shape.Shell, b: 0.2, glow: 1, fadeIn: 0.15, color: tint(color, 0.18),
    });
    effect.tick = self => { if (shell) shell.opacity = 0.65 + Math.sin(self.age * 4) * 0.15; };
  }

  function launcherGlow(effect: Effect, options: EffectOptions, color: string) {
    const seconds = options.seconds ?? 10;
    effect.until = seconds;
    const orb = emit(effect, "shape", { local: true, width: [0.25, 0.25], life: seconds, frame: Shape.Orb, a: 0.1, b: 0.05, glow: 1, color: tint(color, 0.3) });
    effect.tick = self => { if (orb) orb.opacity = 0.5 + Math.sin(self.age * 10) * 0.25; };
  }

  const builders: Record<EffectId, (effect: Effect, options: EffectOptions) => void> = {
    rocket(effect, options) {
      bolt(effect, BOLTS.rocket, options.flight ?? 0, (self, at, back) => {
        flash(self, 1.2, 0.18, self.family.body, 0.8, at);
        starburst(self, 9, 1.5, 0.09, 0.24, self.family.core, back, at);
        ring(self, { at, flat: false, radius: [0.2, 1.3], life: 0.3, color: self.family.rim, intensity: 0.45 });
        puff(self, { at, size: [0.4, 1.2], life: 0.65, color: SMOKE, opacity: 0.8 });
      });
    },
    cryoRocket(effect, options) {
      bolt(effect, BOLTS.cryoRocket, options.flight ?? 0, (self, at, back) => {
        flash(self, 0.9, 0.15, "#B4F5FF", 0.65, at);
        starburst(self, 8, 1.15, 0.045, 0.3, "#7DDCEB", back, at);
        ring(self, { at, flat: false, radius: [0.1, 1], life: 0.32, color: "#7DDCEB", intensity: 0.35 });
      });
    },
    cryoBurst(effect, options) {
      ring(effect, { at: [effect.origin[0], effect.origin[1] + 0.06, effect.origin[2]], flat: true,
        radius: [0.2, options.scale ?? 6], life: 0.55, color: "#7DDCEB", inner: 0.93, intensity: 0.5 });
      sparks(effect, 18, { around: UP, cone: 1.5, speed: [2, 5], life: [0.3, 0.6], width: 0.055, color: "#B4F5FF" });
    },
    cryoSlow(effect, options) { controlField(effect, options, "#7DDCEB", 0.35, 0.55); },
    cryoRoot(effect, options) {
      const seconds = options.seconds ?? 5, box = sizeOf(effect.actorId, size);
      const rx = Math.max(0.32, box[0] * 0.46), rz = Math.max(0.32, box[2] * 0.46);
      const height = Math.min(1.1, Math.max(0.5, box[1] * 0.42));
      effect.until = seconds;
      // A low, irregular crown traps the feet without hiding the target's weapon or attack silhouette.
      const crystals: { particle: Particle; height: number; base: Vec3 }[] = [];
      for (let i = 0; i < 12; i++) {
        const angle = i * Math.PI * 2 / 12 + random(effect, -0.12, 0.12);
        const x = Math.sin(angle), z = Math.cos(angle), outer = i % 3 === 0;
        const h = height * random(effect, outer ? 0.3 : 0.65, outer ? 0.5 : 1);
        const reach = outer ? 1.25 : random(effect, 0.78, 1);
        const width = random(effect, 0.13, 0.21) * Math.max(1, Math.min(1.6, rx + rz));
        const base: Vec3 = [x * rx * reach, 0.015, z * rz * reach];
        const particle = emit(effect, "shape", {
          local: true, at: base,
          mode: Mode.Stretched, axis: [x * (outer ? 0.9 : 0.3), 1, z * (outer ? 0.9 : 0.3)],
          width: [width, width], length: [h * 0.5, h * 0.5], life: seconds,
          frame: Shape.Ice, color: "#579CC5", fadeIn: 0.06, fadeOut: 0.08,
        });
        if (particle) {
          normalize(particle.axis);
          crystals.push({ particle, height: h, base });
        }
      }
      effect.tick = self => {
        const grow = easeOut(Math.min(1, self.age / 0.18));
        for (const crystal of crystals) {
          const half = crystal.height * 0.5 * grow;
          crystal.particle.length[0] = crystal.particle.length[1] = half;
          addScaled(copy(crystal.particle.position, crystal.base), crystal.particle.axis, half);
        }
      };
    },
    stasis(effect, options) { controlField(effect, options, "#A8B9FF", 2.1, 0.8); },
    stasisRelease(effect) {
      const seconds = 0.16, pulse = beam(effect, 0.075, "#A8B9FF", 0.55, SOLID.round);
      flash(effect, 0.3, 0.1, "#DCE4FF", 0.6);
      effect.until = seconds;
      effect.tick = self => {
        if (!pulse) return;
        span(pulse, self.origin, target(self));
        pulse.opacity = 1 - Math.min(1, self.age / seconds);
        if (self.age >= seconds) pulse.life = 0;
      };
    },
    isolation(effect, options) { controlField(effect, options, "#A9E88D", 2.3, 1.05); },
    silenced(effect, options) {
      // Silence, held at the head: the sound is drawn out of the air. A burst of pale violet as it takes hold (contact), then
      // rings of dull violet close in on the head one after another and vanish (the held state), and a last ring lets go
      // outward as it ends (recovery).
      const seconds = options.seconds ?? 4, violet = "#9A86C8";
      effect.until = seconds;
      flash(effect, 0.9, 0.16, "#D8CCF2", 0.5);
      effect.clock = 0;
      effect.tick = (self, dt) => {
        if (self.stopped) return;
        if (self.age >= seconds - 0.25) {
          self.stopped = true;
          ring(self, { local: true, at: set(point, 0, 0.15, 0), flat: false, radius: [0.15, 0.9], life: 0.3, color: violet, inner: 0.9, intensity: 0.35 });
        } else if ((self.clock -= dt) <= 0) {
          self.clock = 0.6;
          ring(self, { local: true, at: set(point, 0, 0.15, 0), flat: false, radius: [0.7, 0.12], life: 0.55, color: violet, inner: 0.85, intensity: 0.28 });
        }
      };
    },
    knockedBack(effect, options) {
      // Thrown back, held at the feet while it flies: a chalk shock ring and a kick of dust as it lands (contact), scuffed
      // dust rolling off the heels the whole way (the held state), and a last small ring as the feet come down (recovery).
      const seconds = options.seconds ?? 0.6;
      effect.until = seconds;
      ring(effect, { local: true, at: set(point, 0, 0.05, 0), flat: true, radius: [0.2, 1.6], life: 0.3, color: CHALK, inner: 0.8, intensity: 0.35 });
      puff(effect, { local: true, at: set(point, 0, 0.1, 0), size: [0.4, 1.1], life: 0.5, color: DUST, opacity: 0.8, count: 3, spread: 0.4 });
      effect.clock = 0;
      effect.tick = (self, dt) => {
        if (self.stopped) return;
        if (self.age >= seconds - 0.1) {
          self.stopped = true;
          ring(self, { local: true, at: set(point, 0, 0.05, 0), flat: true, radius: [0.2, 0.9], life: 0.25, color: CHALK, inner: 0.85, intensity: 0.3 });
        } else if ((self.clock -= dt) <= 0) {
          self.clock = 0.07;
          puff(self, { local: true, at: set(point, 0, 0.08, 0), size: [0.25, 0.7], life: 0.4, color: DUST, opacity: 0.6, spread: 0.3 });
        }
      };
    },
    pulled(effect, options) {
      // Dragged in, held at the feet while it flies: a steel-blue flash as the grip takes (contact), rings closing in on the
      // feet one after another, the way it is being drawn (the held state), and a small settling ring as it lets go (recovery).
      const seconds = options.seconds ?? 0.6, steel = "#8FB4D9";
      effect.until = seconds;
      flash(effect, 0.8, 0.14, "#CFE2F5", 0.45);
      effect.clock = 0;
      effect.tick = (self, dt) => {
        if (self.stopped) return;
        if (self.age >= seconds - 0.1) {
          self.stopped = true;
          ring(self, { local: true, at: set(point, 0, 0.05, 0), flat: true, radius: [0.3, 0.8], life: 0.22, color: steel, inner: 0.85, intensity: 0.3 });
        } else if ((self.clock -= dt) <= 0) {
          self.clock = 0.13;
          ring(self, { local: true, at: set(point, 0, 0.05, 0), flat: true, radius: [1.3, 0.25], life: 0.3, color: steel, inner: 0.85, intensity: 0.3 });
        }
      };
    },
    phaseShift(effect) {
      ring(effect, { at: [effect.origin[0], effect.origin[1] + 0.05, effect.origin[2]], flat: true, radius: [0.2, 1.2],
        life: 0.35, color: "#A8B9FF", intensity: 0.5 });
      sparks(effect, 16, { around: UP, cone: 0.6, speed: [1, 4], life: [0.2, 0.4], width: 0.05, color: "#A8B9FF" });
    },
    recharge(effect, options) {
      // Upkeep through the launcher (beats.ts ABSORB, build/weapons/rocket-launcher.ts `upkeepCharge`), played at its muzzle: with
      // each haul, streaks of Energy rush in from ahead and round to the raised muzzle and land as the tube slams back
      // into the shoulder, in a flash at the muzzle as the breech vents hot gas back down the tube's line. No dome or
      // ground field: the captain is fighting, not sheltering.
      effect.until = options.seconds ?? 4;
      const breech = v3(), axis = v3(), back = v3();
      let landed = -1;
      effect.tick = (self, dt) => {
        // The tube's line, breech to muzzle; straight up while no launcher is drawn to give one.
        const drawn = !!self.actorId && actors.anchor(self.actorId, "breech", breech) && length(sub(axis, self.origin, breech)) > 0.05;
        if (drawn) normalize(axis);
        else set(axis, 0, 1, 0);
        const haul = Math.floor(self.age / ABSORB.seconds), into = self.age - haul * ABSORB.seconds, run = ABSORB.slam - into;
        if (run <= 0) {
          if (landed === haul) return;
          landed = haul;
          flash(self, 0.45, 0.14, "#A9E88D", 0.6);
          zap(self, 0.35, 0.16, "#A9E88D");
          if (!drawn) return;
          scale(copy(back, axis), -1);
          puff(self, { at: breech, velocity: scale(copy(velocity, back), 1.6), size: [0.12, 0.36], life: 0.45, color: "#FFD9A0", glow: 1, count: 2, spread: 0.04 });
          puff(self, { at: breech, velocity: scale(copy(velocity, back), 0.9), size: [0.2, 0.55], life: 0.8, color: SMOKE, opacity: 0.55 });
          sparks(self, 5, { at: breech, around: back, cone: 0.45, speed: [2, 4], life: [0.12, 0.25], width: 0.03, color: "#FFD9A0" });
          return;
        }
        // No haul starts that the channel ends before it lands.
        if ((self.clock -= dt) > 0 || run < 0.08 || self.age + run > self.until) return;
        self.clock = 0.03;
        for (let i = 0; i < 2; i++) {
          scale(direction(effect, point, axis, 1.4), random(effect, 1, 1.8));
          emit(self, "shape", {
            local: true, at: point, velocity: scale(copy(velocity, point), -1 / run),
            mode: Mode.Stretched, alongVelocity: true, stretch: 0.04, width: [0.035, 0.02], life: run, fadeIn: 0.06, fadeOut: 0.03,
            frame: Shape.Beam, a: 0, b: 0.5, glow: 1, color: tint("#A9E88D", 0.55),
          });
        }
      };
    },
    hotLaunch(effect, options) { launcherGlow(effect, options, "#FFE3A1"); },
    overdrive(effect, options) { launcherGlow(effect, options, "#FF794E"); },
    muzzle(effect) {
      // A hot pop in a burst of the family's colour, and a cone of flame thrown down the line of fire.
      flash(effect, 0.26, 0.075, effect.family.core, 0.9);
      flash(effect, 0.55, 0.1, effect.family.body, 0.75, undefined, undefined, SOLID.flash);
      const aim = sub(scratch2, target(effect), effect.origin);
      if (length(aim) > 0.1) {
        normalize(aim);
        const cone = emit(effect, "spark", {
          mode: Mode.Stretched, axis: aim, width: [0.16 * effect.scale, 0.06], life: 0.07, glow: 1,
          color: scale(copy(colour, effect.color), 0.48),
        });
        if (cone) {
          cone.length = [0.32 * effect.scale, 0.2 * effect.scale];
          addScaled(cone.position, aim, 0.2 * effect.scale);
        }
      }
    },
    tracer(effect, options) {
      // The pistol's Fire: one crisp round, a hot head in a glow of the family's rim and a short tail.
      bolt(effect, BOLTS.round, options.flight ?? 0);
    },
    chargedRound(effect, options) {
      // The Charged Shot: a heavy round, its glow breathing, sparks shed behind it; the hit's own blast is its landing.
      bolt(effect, BOLTS.charged, options.flight ?? 0);
    },
    emberTrail(effect, options) {
      // Incendiary Rounds: a hotter round trailing cinders that drift down and skip off the deck.
      bolt(effect, BOLTS.incendiary, options.flight ?? 0);
    },
    weld(effect, options) {
      // The torch's spatter: a burst of hot beads off the seam that fall and skip across the deck, a few molten drops.
      const outward = options.to ? sub(scratch2, target(effect), effect.origin) : undefined;
      flash(effect, 0.45, 0.08, effect.family.core, 0.42);
      sparks(effect, 8, { around: outward, cone: 0.9, speed: [2, 4.5], life: [0.25, 0.6], width: 0.035 });
      sparks(effect, 2, { around: outward, cone: 1.2, speed: [0.5, 1.5], life: [0.8, 1.3], width: 0.03, color: OCHRE, intensity: 0.31 });
    },
    impact(effect, options) {
      // A round on a hull: a hot pop in the family's colour no bigger than a fist, so the struck machine reads
      // through it; its zap ring snapping out, sparks sprayed back toward the shooter off the struck plate, a fleck or
      // two knocked loose and one small toon puff.
      const { core, body } = effect.family;
      const back = options.to ? sub(scratch2, target(effect), effect.origin) : undefined;
      flash(effect, 0.25, 0.08, core, 0.9);
      flash(effect, 0.55, 0.1, body, 0.75, undefined, undefined, SOLID.flash);
      zap(effect, 0.7, 0.16, body);
      sparks(effect, 8, { around: back, cone: back ? 1.2 : Math.PI, speed: [4, 9], life: [0.22, 0.45], width: 0.075 });
      chips(effect, 3, { around: back, cone: 1.3, speed: [2, 4.5], life: [0.6, 1.1], size: [0.012, 0.026], color: CHALK });
      puff(effect, { size: [0.3, 0.55], life: 0.45, color: SMOKE, opacity: 0.85 });
    },
    impactCrit(effect, options) {
      // The critical hit: the normal hit sharper and brighter, all of it within the struck body's width (bodyWidth), so
      // a crit every couple of seconds never flashes the screen: a brighter pop, a starburst of the family's colour,
      // two zap rings and a hail of sparks.
      const { core, body, rim } = effect.family, w = bodyWidth(effect.anchor);
      const back = options.to ? sub(scratch2, target(effect), effect.origin) : undefined;
      flash(effect, 0.3 * w, 0.1, core, 1.2);
      flash(effect, 0.45 * w, 0.14, body, 0.9, undefined, undefined, SOLID.flash);
      starburst(effect, 8, 0.55 * w, 0.08, 0.16, body, back);
      zap(effect, 0.4 * w, 0.2, core);
      zap(effect, 0.5 * w, 0.24, rim, undefined, 0.05);
      sparks(effect, 14, { around: back, cone: back ? 1.4 : Math.PI, speed: [5, 10], life: [0.22, 0.42], width: 0.065 });
      puff(effect, { size: [0.4, 0.7], life: 0.5, color: SMOKE, opacity: 0.85 });
    },
    chargeOrb(effect, options) {
      const seconds = options.seconds ?? 1;
      const { core, body } = effect.family;
      effect.until = seconds;
      const orb = emit(effect, "shape", {
        local: true, width: [0.06, 0.06], life: seconds + 0.05, frame: Shape.Orb, a: 0.42, b: 0.3, glow: 1,
        color: tint(body, 0.31), fadeIn: 0.08,
      });
      effect.tick = (self, dt) => {
        const t = Math.min(1, self.age / seconds), pulse = 1 + Math.sin(self.age * 30) * 0.08;
        if (orb) orb.width[0] = orb.width[1] = (0.14 + 0.34 * easeOut(t)) * pulse;
        // Motes drawn in to the muzzle, faster as the charge fills.
        if ((self.clock += dt) > 0.07 - 0.04 * t) {
          self.clock = 0;
          scale(direction(effect, point), random(effect, 0.35, 0.55));
          scale(copy(velocity, point), -1 / 0.16);
          emit(self, "spark", {
            local: true, at: point, velocity, mode: Mode.Stretched, alongVelocity: true, stretch: 0.03,
            width: [0.03, 0.02], length: [0.03, 0.03], life: 0.16, glow: 1, color: tint(core, 0.36),
          });
        }
      };
    },
    chargeRelease(effect, options) {
      // The Charged Shot lands: a gold burst no wider than the body it strikes (BLAST), a hot pop at its heart, a
      // starburst and a zap ring, sparks thrown back toward the shooter.
      const w = bodyWidth(effect.anchor), back = options.to ? sub(scratch2, target(effect), effect.origin) : undefined;
      flash(effect, 0.18 * w, 0.08, GOLD.core, 1.0);
      flash(effect, 0.45 * w, 0.14, GOLD.body, 0.8, undefined, undefined, SOLID.flash);
      starburst(effect, 8, 0.75 * w, 0.09, 0.14, GOLD.body, back, undefined, 0.7);
      zap(effect, 0.5 * w, 0.18, GOLD.rim);
      sparks(effect, 12, { around: back, cone: back ? 1.3 : Math.PI, speed: [4, 9], life: [0.2, 0.4], width: 0.06, color: GOLD.body, intensity: 0.34 });
      puff(effect, { size: [0.3, 0.55], life: 0.5, color: SMOKE, opacity: 0.8 });
    },
    lightning(effect, options) {
      // A bolt of electric blue struck from its origin to its target: a jagged run of hot core struck afresh every few
      // frames over a straight soft sheath, two short forks spitting off it, and a pop where it lands. It is over before
      // a projectile would be in the air, so the hit it carries shows with it.
      const { core, body, rim } = effect.family, width = LIGHTNING.width * effect.scale, life = options.seconds ?? LIGHTNING.life;
      const reach = distance(effect.origin, target(effect)), corners = Math.min(LIGHTNING.corners[1], Math.max(LIGHTNING.corners[0], Math.round(reach / LIGHTNING.step)));
      const run = Array.from({ length: corners }, () => beam(effect, width, core, 0.55, SOLID.round, 0));
      const sheath = beam(effect, width * LIGHTNING.sheath, rim, 0.2, 0, 0);
      const forks = Array.from({ length: LIGHTNING.forks }, () => beam(effect, width * 0.7, body, 0.45, 0, 0));
      const joints = Array.from({ length: corners + 1 }, v3), bends = Array.from({ length: corners + 1 }, () => [0, 0]);
      const spurs = Array.from({ length: LIGHTNING.forks }, v3), roots = Array.from({ length: LIGHTNING.forks }, () => 1);
      const strands = [...run, sheath, ...forks];
      let strike = 0, landed = false;
      effect.until = life;
      effect.tick = (self, dt) => {
        const end = target(self);
        if (!landed) {
          landed = true;
          pop(self, end, sub(scratch2, self.origin, end));
        }
        if ((strike -= dt) <= 0) {
          strike = LIGHTNING.restrike;
          const jag = LIGHTNING.jag * Math.min(1, reach / 3) * self.scale;
          bends.forEach((bend, i) => {
            const open = i > 0 && i < corners;
            bend[0] = open ? random(self, -jag, jag) : 0;
            bend[1] = open ? random(self, -jag, jag) * 0.7 : 0;
          });
          spurs.forEach((spur, i) => {
            scale(direction(self, spur), random(self, 0.25, 0.55) * self.scale);
            roots[i] = 1 + Math.floor(self.random() * Math.max(1, corners - 1));
          });
        }
        const side = normalize(cross(scratch3, sub(scratch2, end, self.origin), UP));
        if (length(side) < 0.5) set(side, 1, 0, 0);
        joints.forEach((joint, i) => {
          addScaled(lerp(joint, self.origin, end, i / corners), side, bends[i]![0]!)[1] += bends[i]![1]!;
        });
        for (let i = 0; i < corners; i++) span(run[i]!, joints[i]!, joints[i + 1]!);
        span(sheath, self.origin, end);
        spurs.forEach((spur, i) => span(forks[i]!, joints[roots[i]!]!, add(copy(point, joints[roots[i]!]!), spur)));
        const fade = 1 - smoothstep(life * 0.4, life, self.age);
        for (const particle of strands) if (particle) particle.opacity = fade;
        if (self.age < life || self.stopped) return;
        self.stopped = true;
        for (const particle of strands) if (particle) particle.life = 0;
      };
    },
    interruptShatter(effect) {
      // A windup broken: the machine's charge shatters in chalk and the HUD's interrupt blue.
      flash(effect, 1.2, 0.16, SHIELD, 0.54);
      for (let i = 0; i < 3; i++)
        emit(effect, "shatter", {
          width: [0.9 * effect.scale, 1.7 * effect.scale], life: 0.5, rotation: (i * Math.PI * 2) / 3 + random(effect, -0.3, 0.3),
          spin: random(effect, -1.5, 1.5), color: tint(i === 0 ? CHALK : SHIELD, 1.6), glow: 0.4,
        });
      zap(effect, 1.8, 0.3, SHIELD);
      sparks(effect, 10, { speed: [4, 9], life: [0.2, 0.4], width: 0.055, color: SHIELD });
    },
    shell(effect, options) {
      // The Explosive Shot: a glowing shell lobbed along an arc, sputtering sparks and a smoke thread behind it; it
      // bursts on arrival.
      const { body, rim } = effect.family, flight = Math.max(options.flight ?? 0, 1 / 60);
      const halo = emit(effect, "shape", { width: [0.42, 0.42], life: 10, frame: Shape.Orb, a: 0.05, b: 0, glow: 1, solid: SOLID.halo, color: tint(rim, 0.45) });
      const round = emit(effect, "shape", {
        width: [0.15, 0.15], life: 10, frame: Shape.Orb, a: 0.5, b: 0.3, glow: 1, solid: SOLID.round, color: tint(body, 0.75),
      });
      const tail = beam(effect, 0.07, rim, 0.75, SOLID.round);
      /** The point `t` (0–1) along the lob. */
      const along = (out: Vec3, end: Readonly<Vec3>, t: number) => {
        lerp(out, effect.origin, end, t)[1] += 4 * t * (1 - t) * Math.min(LOB.most, distance(effect.origin, end) * LOB.rise);
        return out;
      };
      effect.until = flight;
      effect.tick = (self, dt) => {
        const end = target(self), t = Math.min(1, self.age / flight);
        along(tracerHead, end, t);
        along(tracerTail, end, Math.max(0, t - 0.12));
        for (const particle of [round, halo]) if (particle) copy(particle.position, tracerHead);
        span(tail, tracerTail, tracerHead);
        if (t < 1 && (self.clock += dt) > 0.02) {
          self.clock = 0;
          puff(self, { at: tracerTail, size: [0.12, 0.3], life: 0.4, color: SMOKE, opacity: 0.8 });
          sparks(self, 1, { at: tracerHead, speed: [0.5, 1.5], life: [0.2, 0.35], width: 0.03, gravity: 3, intensity: 0.36 });
        }
        if (t < 1 || self.stopped) return;
        self.stopped = true;
        for (const particle of [round, halo, tail]) if (particle) particle.life = 0;
        play("explosion", [end[0], end[1], end[2]], { scale: self.scale, family: self.familyId, ...(self.toAnchor ? { to: self.toAnchor } : {}) });
      };
    },
    explosion(effect, options) {
      // A toon fireball no wider than the body it strikes (BLAST, its `to`): a hot pop in an orange-red burst, a
      // starburst and zap ring, flame tongues and dark puffs rolling up out of it, grit, and a short ring on the deck.
      const { core, body, rim } = effect.family, w = bodyWidth(options.to);
      flash(effect, 0.2 * w, 0.08, core, 1.0);
      flash(effect, 0.45 * w, 0.14, rim, 0.75, undefined, undefined, SOLID.flash);
      starburst(effect, 8, 0.75 * w, 0.1, 0.14, body, undefined, undefined, 0.7);
      zap(effect, 0.5 * w, 0.2, body);
      for (let i = 0; i < 3; i++) {
        scale(direction(effect, velocity, UP, 1.2), random(effect, 0.6, 1.4));
        puff(effect, { sheet: "flame", velocity, size: [0.3, 0.5 * w], life: random(effect, 0.25, 0.35), color: CHALK, glow: 0.5 });
      }
      for (let i = 0; i < 3; i++) {
        scale(direction(effect, velocity, UP, 1.3), random(effect, 0.5, 1.2));
        puff(effect, { velocity, size: [0.4, 0.75 * w], life: random(effect, 0.8, 1.1), color: i % 2 ? SOOT : SMOKE, delay: 0.05 + i * 0.03 });
      }
      chips(effect, 8, { around: UP, cone: 1.2, speed: [2.5, 6], life: [0.8, 1.4], size: [0.015, 0.035], color: SOOT });
      sparks(effect, 8, { around: UP, cone: 1.3, speed: [4, 9], life: [0.3, 0.5], width: 0.06, color: rim, intensity: 0.34 });
      copy(point, effect.origin)[1] = Math.max(0.03, effect.origin[1] - 0.5);
      ring(effect, { at: point, flat: true, radius: [0.2, 0.6 * w], life: 0.3, color: rim, inner: 0.8, intensity: 0.22 });
      cameraKick(0.08, 140);
    },
    burning(effect, options) {
      const seconds = options.seconds ?? 0.8;
      effect.until = seconds;
      effect.tick = (self, dt) => {
        if ((self.clock -= dt) > 0) return;
        self.clock = 0.11;
        set(point, random(effect, -0.25, 0.25), random(effect, -0.15, 0.25), random(effect, -0.25, 0.25));
        set(velocity, 0, random(effect, 0.6, 1.1), 0);
        puff(self, { sheet: "flame", local: true, at: point, velocity, size: [0.35, 0.6], life: random(effect, 0.4, 0.55), color: CHALK, glow: 0.35 });
        if (effect.random() < 0.4) puff(self, { local: true, at: point, velocity, size: [0.25, 0.6], life: 0.8, color: SOOT, opacity: 0.8, delay: 0.25 });
      };
      sparks(effect, 4, { around: UP, cone: 0.9, speed: [1, 2.5], life: [0.4, 0.7], width: 0.04, color: OCHRE, gravity: 2 });
    },
    lungeDust(effect) {
      // Dust kicked up low where the strike lands, and grit skittering out; brief, so the telegraph and feet stay clear.
      for (let i = 0; i < 10; i++) {
        const angle = (i / 10) * Math.PI * 2 + random(effect, -0.3, 0.3);
        set(velocity, Math.sin(angle) * random(effect, 1.8, 3), random(effect, 0.2, 0.5), Math.cos(angle) * random(effect, 1.8, 3));
        addScaled(copy(point, effect.origin), velocity, 0.08)[1] = effect.origin[1] + 0.15;
        puff(effect, { at: point, velocity, size: [0.45, 1.1], life: random(effect, 0.55, 0.85), color: CHALK, opacity: 0.85 });
      }
      copy(point, effect.origin)[1] += 0.03;
      ring(effect, { at: point, flat: true, radius: [0.3, 1.8], life: 0.3, color: DUST, inner: 0.6, intensity: 1.4, glow: 0, hot: 0.8 });
      copy(point, effect.origin)[1] += 0.1;
      chips(effect, 18, { at: point, around: UP, cone: 1.25, speed: [1.5, 4], life: [0.5, 0.9], size: [0.008, 0.018], color: DUST });
    },
    waterJet(effect, options) {
      // Separate beads occupy a round cross-section in world space, not a broad camera-facing water ribbon.
      const reachSeconds = options.flight || JET.reachSeconds, seconds = Math.max(options.seconds ?? 0.4, reachSeconds + 0.12);
      const drops = Array.from({ length: JET.drops }, (_, i) => {
        const width = random(effect, JET.width[0], JET.width[1]), angle = random(effect, 0, Math.PI * 2);
        const radius = Math.sqrt(effect.random()), stretch = width * random(effect, 1.4, 2.8);
        return {
          particle: emit(effect, "shape", {
            mode: Mode.Stretched, frame: Shape.Orb, width: [width, width], length: [stretch, stretch],
            a: 0.55, b: 0.04, glow: 0.03, life: seconds, fadeOut: 0.08, color: tint(WATER, random(effect, 0.7, 1.1)),
          }),
          phase: (i + effect.random()) / JET.drops, side: Math.cos(angle) * radius, up: Math.sin(angle) * radius,
        };
      });
      emit(effect, "shape", {
        local: true, frame: Shape.Orb, width: [JET.nozzle, JET.nozzle], a: 0.45, b: 0.03, glow: 0.05, life: seconds, fadeOut: 0.08,
        color: tint(WATER, 0.65),
      });
      const tip = emit(effect, "shape", { frame: Shape.Orb, width: [0.1, 0.1], a: 0.55, b: 0.04, glow: 0.03, life: reachSeconds, color: tint(WATER, 0.9) });
      const forward = v3(), side = v3(), up = v3();
      const along = (out: Vec3, end: Readonly<Vec3>, u: number, arch: number) => {
        lerp(out, effect.origin, end, u)[1] += arch * 4 * u * (1 - u);
        return out;
      };
      effect.until = seconds;
      effect.tick = (self, dt) => {
        const end = target(self), reach = Math.min(1, self.age / reachSeconds);
        const metres = distance(self.origin, end), arch = Math.min(JET.archMax, metres * JET.arch);
        normalize(sub(forward, end, self.origin));
        normalize(cross(side, forward, Math.abs(forward[1]) < 0.9 ? UP : Z));
        cross(up, side, forward);
        if (tip) along(tip.position, end, reach, arch);
        for (const drop of drops) {
          const particle = drop.particle;
          if (!particle) continue;
          const u = fract(self.age / reachSeconds + drop.phase), radius = JET.radius[0] + u * (JET.radius[1] - JET.radius[0]);
          particle.opacity = u <= reach ? jetFade(u) * 0.85 : 0;
          along(particle.position, end, u, arch);
          addScaled(particle.position, side, drop.side * radius);
          addScaled(particle.position, up, drop.up * radius);
          sub(particle.axis, end, self.origin)[1] += arch * 4 * (1 - 2 * u);
        }
        if (reach >= 1 && !self.stopped) {
          self.stopped = true;
          play("splash", [end[0], end[1], end[2]], { scale: self.scale, to: [self.origin[0], self.origin[1], self.origin[2]] });
        }
        if ((self.clock += dt) > 0.03) {
          self.clock = 0;
          along(point, end, random(effect, 0.1, 1) * reach, arch);
          set(velocity, random(effect, -0.6, 0.6), random(effect, 0.4, 1.4), random(effect, -0.6, 0.6));
          emit(self, "shape", {
            at: point, velocity, mode: Mode.Stretched, alongVelocity: true, stretch: 0.03, gravity: GRAVITY, drag: 0.5,
            frame: Shape.Orb, a: 0.5, b: 0.02, width: [0.04, 0.015], length: [0.06, 0.02], life: 0.35,
            color: tint(WATER, 0.9), glow: 0,
          });
        }
      };
    },
    splash(effect, options) {
      // Water breaks against the visible shield surface, then scatters back into a volume, not a painted splash card.
      const back = options.to ? normalize(sub(scratch2, target(effect), effect.origin)) : UP;
      addScaled(copy(point, effect.origin), back, 0.35 * effect.scale);
      for (let i = 0; i < 24; i++) {
        const width = random(effect, 0.035, 0.075) * effect.scale, life = random(effect, 0.25, 0.45);
        scale(direction(effect, velocity, back, 1.3), random(effect, 1.5, 3.5) * effect.scale)[1] += 0.7;
        emit(effect, "shape", {
          at: point, velocity, mode: Mode.Stretched, alongVelocity: true, stretch: 0.025, gravity: GRAVITY, drag: 1,
          frame: Shape.Orb, a: 0.55, b: 0.03, width: [width, 0.01], length: [width * 1.8, 0.015],
          life, fadeOut: life * 0.6, opacity: 0.8, color: tint(WATER, random(effect, 0.7, 1.1)), glow: 0,
        });
      }
    },
    sawArc(effect, options) {
      // The saw's cut sweeps across the cone in 0.22 s, sparks thrown off its leading edge.
      const arc = ((options.arc ?? 90) * Math.PI) / 180, seconds = 0.22;
      sub(scratch2, target(effect), effect.origin)[1] = 0;
      const slash = emit(effect, "shape", {
        mode: Mode.Flat, width: [1, 1], life: seconds + 0.12, frame: Shape.Slash, glow: 1, fadeOut: 0.12,
        color: tint(HOSTILE, 0.36), axis: scratch2,
      });
      const radius = effect.scale;
      if (slash) slash.width = [radius, radius];
      effect.until = seconds;
      effect.tick = (self) => {
        const t = Math.min(1, self.age / seconds), lead = -arc / 2 + arc * easeOut(t);
        if (!slash) return;
        slash.a = lead;
        slash.b = Math.min(arc * 0.7, arc * t + 0.05);
        const forward = slash.axis, yaw = Math.atan2(forward[0], forward[2]) + lead;
        add(set(point, Math.sin(yaw) * radius * 0.85, 0, Math.cos(yaw) * radius * 0.85), self.origin);
        if (t < 1) sparks(self, 3, { at: point, around: set(velocity, Math.cos(yaw), 0.6, -Math.sin(yaw)), cone: 0.6, speed: [3, 6], life: [0.15, 0.3], width: 0.045 });
      };
    },
    machineDeath(effect) {
      // The machine's death on its body (machine-death.ts): the blow's flash and spray of sparks, parts popping off
      // its hull while its systems fail, dust thrown up where it lands, then smoke that thins as it settles.
      const entity = effect.actorId ? actors.entity(effect.actorId) : undefined;
      if (!entity) return;
      const enemy = entity.enemyId !== undefined ? CONTENT.enemies[entity.enemyId] : undefined;
      const timing = MACHINE_DEATH.rigs[(enemy?.rig ?? "CART") as MachineRig];
      const box = copy(v3(), sizeOf(effect.actorId, size)), across = Math.max(box[0], box[2]);
      flash(effect, across * 0.65, 0.1, effect.family.core, 0.38);
      sparks(effect, 20, { cone: Math.PI, speed: [4, 10], life: [0.35, 0.8], width: 0.06 });
      chips(effect, 12, { around: UP, cone: 1.4, speed: [2.5, 6], life: [1.2, 2], size: [0.02, 0.05], color: SOOT, radius: across * 0.2 });
      const pops = WRECK.pops.map((at) => at + random(effect, -0.03, 0.03));
      const burst = v3();
      let landed = false;
      effect.until = WRECK.smokeSeconds;
      effect.tick = (self, dt) => {
        while (pops.length && self.age >= pops[0]!) {
          pops.shift();
          add(set(point, random(effect, -0.4, 0.4) * box[0], random(effect, -0.1, 0.4) * box[1], random(effect, -0.4, 0.4) * box[2]), self.origin);
          direction(effect, burst, UP, 1.2);
          flash(self, 0.45, 0.08, self.family.core, 0.42, point);
          sparks(self, 7, { at: point, around: burst, cone: 0.9, speed: [3, 7], life: [0.2, 0.45], width: 0.05 });
          emit(self, "shatter", {
            at: point, width: [0.35, 0.8], life: 0.5, rotation: random(effect, 0, 6), spin: random(effect, -3, 3), color: tint(SMOKE, 0.8),
          });
          // Bolts and scraps thrown off, tumbling to the floor and skipping to rest.
          chips(self, 6, { at: point, around: burst, cone: 0.9, speed: [2.5, 4.5], life: [1.2, 2], size: [0.025, 0.055], color: SOOT });
          chips(self, 2, { at: point, around: burst, cone: 0.9, speed: [2.5, 4.5], life: [1.2, 2], size: [0.025, 0.05], color: OCHRE });
          puff(self, { at: point, velocity: scale(copy(velocity, burst), 1.2), size: [0.3, 0.8], life: 0.9, color: SOOT, opacity: 0.9 });
        }
        if (!landed && self.age >= timing.land) {
          landed = true;
          const floor = actors.entity(effect.actorId!)?.motion.position[1] ?? entity.motion.position[1];
          copy(point, self.origin)[1] = floor + 0.03;
          ring(self, { at: point, flat: true, radius: [across * 0.25, across * 0.9], life: 0.35, color: DUST, inner: 0.6, intensity: 0.8, glow: 0, hot: 0.8 });
          for (let i = 0; i < 10; i++) {
            const angle = (i / 10) * Math.PI * 2 + random(effect, -0.3, 0.3);
            set(velocity, Math.sin(angle) * random(effect, 1.2, 2.2), random(effect, 0.2, 0.5), Math.cos(angle) * random(effect, 1.2, 2.2));
            addScaled(copy(scratch3, point), velocity, across * 0.2)[1] = point[1] + 0.15;
            puff(self, { at: scratch3, velocity, size: [0.35, 0.8], life: random(effect, 0.6, 0.9), color: CHALK, opacity: 0.55 });
          }
          copy(scratch3, point)[1] += 0.1;
          chips(self, 16, { at: scratch3, radius: across * 0.35, radial: true, speed: [1, 3], life: [0.5, 0.9], size: [0.008, 0.018], color: DUST });
          sparks(self, 8, { at: point, around: UP, cone: 1.3, speed: [2, 4], life: [0.2, 0.35], width: 0.04 });
        }
        // Smoke from the moment its systems fail, thick at first and thinning to wisps as it settles.
        if (self.age < WRECK.smokeFrom || (self.clock -= dt) > 0) return;
        const thin = Math.min(1, (self.age - WRECK.smokeFrom) / (WRECK.smokeSeconds - WRECK.smokeFrom));
        self.clock = 0.06 + 0.12 * thin;
        set(point, random(effect, -0.2, 0.2) * box[0], random(effect, 0, 0.3) * box[1], random(effect, -0.2, 0.2) * box[2]);
        set(velocity, random(effect, -0.2, 0.2), random(effect, 0.7, 1.2), random(effect, -0.2, 0.2));
        puff(self, {
          local: true, at: point, velocity, size: [0.3 + 0.15 * (1 - thin), 1.2], life: random(effect, 1.4, 2.2), color: SOOT,
          opacity: 0.85 - 0.5 * thin, count: thin < 0.5 ? 2 : 1, spread: 0.1 * across,
        });
        if (self.age < timing.settled && effect.random() < 0.3)
          sparks(self, 1, { at: add(point, self.origin), around: UP, cone: 0.7, speed: [1, 2.5], life: [0.4, 0.7], width: 0.035, color: OCHRE, gravity: 2 });
      };
    },
    levelUp(effect) {
      // A level reached (LEVEL): the light gathers (a ring closing on the deck, streaks rushing in, the suit warming to
      // gold) and bursts at LEVEL_UP.peak: a column up through the figure, rings across the deck, a halo round it, a
      // crown flash and a shower of sparks, ribbons twisting up as it goes, then the afterglow sifting down.
      const { core, body, rim } = LEVEL.colors, id = effect.actorId, peak = LEVEL_UP.peak, n = LEVEL.segments;
      const tall = sizeOf(id, v3())[1], top = tall * LEVEL.top;
      effect.until = LEVEL.seconds;
      effect.release = () => { if (id) actors.form(id, null); };
      set(point, 0, 0.03, 0);
      const closing = emit(effect, "shape", {
        local: true, at: point, mode: Mode.Flat, axis: Z, width: [LEVEL.gather.ring, LEVEL.gather.ring], life: peak, glow: 1,
        frame: Shape.Ring, a: 0.8, b: 0.3, fadeIn: 0.12, color: tint(body, 0.55),
      });
      // The pool of light the burst leaves on the deck: building from the first frame, lingering past the rest.
      emit(effect, "shape", {
        local: true, at: point, mode: Mode.Flat, axis: Z, width: [LEVEL.pool * 0.7, LEVEL.pool], life: LEVEL.seconds * 0.85, glow: 1,
        frame: Shape.Ring, a: 0, b: 0.08, fadeIn: peak, fadeOut: LEVEL.seconds * 0.5, color: tint(rim, 0.26),
      });
      // Streaks of light rushing in to the axis from all round, reaching it as the burst goes.
      for (let i = 0; i < LEVEL.gather.streaks; i++) {
        const angle = random(effect, 0, Math.PI * 2), reach = random(effect, LEVEL.gather.from[0], LEVEL.gather.from[1]);
        const lift = random(effect, 0.1, tall * 0.95), delay = random(effect, 0, peak * 0.4), run = peak - delay;
        const x = Math.sin(angle) * reach, z = Math.cos(angle) * reach;
        emit(effect, "shape", {
          local: true, at: set(point, x, lift, z), velocity: set(velocity, -x / run, (tall * 0.55 - lift) / run, -z / run),
          mode: Mode.Stretched, alongVelocity: true, stretch: LEVEL.gather.stretch, width: [0.035, 0.02], life: run, delay,
          fadeIn: 0.08, fadeOut: 0.05, frame: Shape.Beam, a: 0, b: 0.5, glow: 1, color: tint(effect.random() < 0.4 ? core : body, 0.55),
        });
      }
      // Each piece of ribbon: its deep gold band, and the white-hot heart down its middle.
      const piece = (width: number, color: string, intensity: number) => emit(effect, "shape", {
        local: true, mode: Mode.Stretched, width: [width, width], life: LEVEL.seconds, frame: Shape.Beam, a: 0, b: 0.5, glow: 1,
        opacity: 0, color: tint(color, intensity),
      });
      const ribbons = Array.from({ length: LEVEL.ribbons }, (_, i) => ({
        angle: ((i + random(effect, -0.15, 0.15)) / LEVEL.ribbons) * Math.PI * 2, start: peak + random(effect, 0, LEVEL.stagger), shed: 0,
        segments: Array.from({ length: n }, (_, k) => {
          const width = LEVEL.width[0] + (LEVEL.width[1] - LEVEL.width[0]) * (k + 1) / n;
          return { width, layers: [piece(width, rim, 0.8), piece(width * LEVEL.heart, core, 0.55)] };
        }),
      }));
      const crowned = LEVEL.climb + Math.min(...ribbons.map(({ start }) => start));
      /** Where a ribbon starting at `angle` stands `s` (0–1) of the way up: in from the deck's circle to the point, turning. */
      const helix = (out: Vec3, angle: number, s: number, age: number) => {
        const turn = angle + LEVEL.turns * Math.PI * 2 * s + LEVEL.spin * age, r = LEVEL.radius * (1 - s ** 1.6);
        return set(out, Math.sin(turn) * r, 0.02 + s * top, Math.cos(turn) * r);
      };
      /** The column's two beams (its gold body, its white-hot heart) standing from the deck: grown each tick. */
      const shaft: { beam: Particle; width: number }[] = [];
      const from = v3(), to = v3(), crown = v3();
      let burst = false;
      effect.tick = (self, dt) => {
        const age = self.age;
        // The suit warms to gold as the light gathers, takes the burst's flash and cools through the afterglow.
        if (id) actors.form(id, { line: -1, gain: 1,
          aura: age < peak ? LEVEL.gather.aura * (age / peak) ** 2 : 1 - smoothstep(peak, peak + LEVEL.glow, age) });
        if (closing) {
          const u = easeOut(Math.min(1, age / peak));
          closing.width[0] = closing.width[1] = LEVEL.gather.ring + (LEVEL.gather.to - LEVEL.gather.ring) * u;
        }
        if (!burst && age >= peak) {
          burst = true;
          addScaled(copy(crown, self.origin), UP, top);
          set(point, 0, tall * 0.55, 0);
          const chest = add(copy(from, self.origin), point);
          for (const [width, intensity, color] of [[LEVEL.column.width, 0.5, body], [LEVEL.column.width * 0.36, 0.7, core]] as const) {
            const beam = emit(self, "shape", {
              local: true, mode: Mode.Stretched, axis: UP, width: [width, width], length: [0.01, 0.01], life: LEVEL.column.life,
              frame: Shape.Beam, a: 0, b: 0.4, glow: 1, fadeOut: LEVEL.column.life * 0.75, color: tint(color, intensity),
            });
            if (beam) shaft.push({ beam, width });
          }
          set(point, 0, 0.04, 0);
          ring(self, { local: true, at: point, flat: true, radius: [0.5, LEVEL.burst], life: LEVEL.burstLife, color: body, inner: 0.8, hot: 0.35, intensity: 0.75 });
          ring(self, { local: true, at: point, flat: true, radius: [0.3, LEVEL.burst * 0.58], life: LEVEL.burstLife * 0.8, color: core, inner: 0.88, intensity: 0.5, delay: 0.06 });
          zap(self, LEVEL.halo, 0.3, core, chest);
          flash(self, LEVEL.flash, 0.32, core, 0.6, chest);
          flash(self, LEVEL.flash * 0.55, 0.45, body, 0.5, crown);
          starburst(self, 10, LEVEL.halo * 1.3, 0.1, 0.28, body, undefined, chest, 0.6);
          sparks(self, LEVEL.sparks, { at: chest, around: UP, cone: 1.25, speed: [3, 8], life: [0.35, 0.8], width: 0.05, color: core, intensity: 0.75 });
          const glints = roundCount(self, LEVEL.glints * SPARKS.share);
          if (glints) particles.emit({
            seed: (self.random() * 0x100000000) >>> 0, kind: kinds.glint, count: glints, at: chest, radius: 0.25, cone: Math.PI, speed: [1.2, 5],
            life: [0.5, 1.2], size: [0.025, 0.05], tint: light(body, 0.7),
          });
        }
        for (const { beam, width } of shaft) {
          if (!beam.alive) continue;
          const rise = easeOut(Math.min(1, (age - peak) / LEVEL.column.rise)), height = LEVEL.column.height * rise;
          beam.length[0] = beam.length[1] = Math.max(0.01, height / 2);
          beam.position[1] = height / 2;
          beam.width[0] = beam.width[1] = width * (1 - 0.7 * Math.min(1, (age - peak) / LEVEL.column.life));
        }
        for (const ribbon of ribbons) {
          const t = age - ribbon.start, u = Math.min(1, Math.max(0, t) / LEVEL.climb), gather = smoothstep(0, LEVEL.close, t - LEVEL.climb);
          const head = 1 - (1 - u) ** 2, tail = Math.max(0, head - LEVEL.trail) + (1 - Math.max(0, head - LEVEL.trail)) * gather;
          const fade = t <= 0 ? 0 : Math.min(1, t / 0.05) * (1 - gather);
          // Before it climbs and once it has closed into the point it shows nothing: no pieces to lay.
          for (let k = 0; k < n; k++) {
            const { width, layers } = ribbon.segments[k]!;
            // Each piece reaches a little into the next, under its soft head end, so the ribbon reads unbroken.
            const s = tail + (head - tail) * (k + 0.5) / n, thin = 1 - smoothstep(1 - LEVEL.tip, 1, s);
            const opacity = fade * (0.2 + 0.8 * (k + 1) / n) * (0.3 + 0.7 * thin);
            if (opacity) {
              helix(from, ribbon.angle, tail + (head - tail) * k / n, age);
              helix(to, ribbon.angle, tail + (head - tail) * (k + 1.12) / n, age);
            }
            for (let heart = 0; heart < layers.length; heart++) {
              const layer = layers[heart];
              if (!layer?.alive) continue;
              layer.opacity = opacity;
              if (!opacity) continue;
              span(layer, from, to);
              layer.width[0] = layer.width[1] = width * (heart ? LEVEL.heart : 1) * thin;
            }
          }
          // Motes shed from the head as it climbs, drifting out and down a little as they twinkle out.
          if (t <= 0 || u >= 1 || (ribbon.shed -= dt) > 0) continue;
          ribbon.shed = LEVEL.shed;
          helix(point, ribbon.angle, head, age);
          const life = random(effect, 0.5, 0.9), size = random(effect, 0.05, 0.09);
          emit(self, "shape", {
            local: true, at: point, velocity: set(velocity, point[0] * 0.4, -0.15, point[2] * 0.4), drag: 1.5, width: [size, size * 0.4],
            life, fadeIn: 0.05, fadeOut: life * 0.5, frame: Shape.Star, a: random(effect, 0, 6), b: random(effect, 6, 10), glow: 1,
            color: tint(effect.random() < 0.5 ? core : body, 0.45),
          });
        }
        // The afterglow: gold sifting down through the light, and rising off the pool.
        const left = age - peak;
        if (left > 0 && left < LEVEL.sift.seconds) {
          self.clock += dt * LEVEL.sift.rate;
          const count = Math.floor(self.clock);
          self.clock -= count;
          if (count) {
            // Each tick's motes at their own height, fewer and drawn in toward the column higher up: no flat layer.
            const over = self.random() ** 1.5, across = LEVEL.sift.across * (1 - 0.8 * over);
            particles.emit({
              seed: (self.random() * 0x100000000) >>> 0, kind: kinds.mote, count,
              at: addScaled(copy(gpuAt, self.origin), UP, tall + LEVEL.sift.over[0] + (LEVEL.sift.over[1] - LEVEL.sift.over[0]) * over),
              box: [across, 0.1, across], speed: [0, 0.3], life: [1.1, 1.9], size: [0.025, 0.05], tint: light(body, 0.6),
            });
            particles.emit({
              seed: (self.random() * 0x100000000) >>> 0, kind: kinds.glint, count, at: addScaled(copy(gpuAt, self.origin), UP, 0.05),
              box: [LEVEL.radius, 0.02, LEVEL.radius], velocity: [0, 0.7, 0], speed: [0, 0.4], life: [0.7, 1.3], size: [0.02, 0.04], tint: light(core, 0.6),
            });
          }
        }
        // The first head into the crown: a last flash and a few motes thrown off.
        if (self.stopped || age < crowned) return;
        self.stopped = true;
        flash(self, LEVEL.flash * 0.4, 0.3, core, 0.45, crown);
        ring(self, { at: crown, flat: false, radius: [0.1, LEVEL.halo * 0.5], life: 0.35, color: body, inner: 0.78, intensity: 0.4 });
      };
    },
    // ---- the shooter's family's bolts (the SMG's plasma cyan, hot cores); hot ochre for Overclock,
    // terracotta for the rear and for Redline. Pulse Rounds fires five times a second per player, so each of its shots is
    // one short effect that leaves nothing on the floor.
    plasmaBolt(effect, options) {
      // Pulse Rounds: a flicker at the muzzle, a small energy pulse that races to the target, a small zap where it lands.
      const { core, body } = effect.family;
      flash(effect, 0.3, 0.05, body, 0.8);
      const aim = normalize(sub(scratch2, target(effect), effect.origin));
      const cone = emit(effect, "spark", {
        mode: Mode.Stretched, axis: aim, width: [0.1, 0.04], life: 0.045, glow: 1, color: tint(core, 0.9),
      });
      if (cone) {
        cone.length = [0.16, 0.1];
        addScaled(cone.position, aim, 0.12);
      }
      bolt(effect, BOLTS.pulse, options.flight ?? 0, pop);
    },
    powerBolt(effect, options) {
      // Power Burst: a big haloed pulse trailing motes, a zap ring snapping off the muzzle as it leaves, that bursts
      // on the target in a starburst and zap.
      // The muzzle's ring is light alone: painted, it would hide the person it rings.
      const { core, body, rim } = effect.family;
      zap(effect, 0.6, 0.14, body, undefined, undefined, 0);
      bolt(effect, BOLTS.power, options.flight ?? 0, (self, at, back) => {
        // A cyan burst no wider than the body it strikes (BLAST).
        const w = bodyWidth(self.toAnchor);
        flash(self, 0.18 * w, 0.08, core, 1.0, at);
        flash(self, 0.4 * w, 0.12, body, 0.8, at, undefined, SOLID.flash);
        starburst(self, 8, 0.7 * w, 0.08, 0.12, body, back, at, 0.7);
        zap(self, 0.45 * w, 0.18, rim, at);
        sparks(self, 10, { at, around: back, cone: 1.3, speed: [4, 9], life: [0.2, 0.38], width: 0.06, intensity: 0.34 });
        puff(self, { at, size: [0.3, 0.5], life: 0.4, color: SMOKE, opacity: 0.8 });
      });
    },
    discharge(effect, options) {
      // Discharge: every point of Surge in one lance, and a cyan burst on the target whose size (within the body it
      // strikes, BLAST) and light grow with the Surge spent (`power`, 1–5).
      const { core: hot, body, rim } = effect.family;
      const power = Math.min(5, Math.max(1, options.power ?? 1)), size = 0.6 + 0.16 * power, light = 0.75 + 0.15 * power;
      flash(effect, 0.5 * size, 0.1, body, 0.48 * light);
      const core = beam(effect, 0.05 + 0.02 * power, body, 0.48 * light, SOLID.round), sheath = beam(effect, 0.16 + 0.05 * power, rim, 0.08 * light);
      const lance = 0.16;
      effect.until = lance;
      effect.tick = (self) => {
        const end = target(self), t = Math.min(1, self.age / lance);
        lerp(tracerHead, self.origin, end, Math.min(1, t / 0.2));
        for (const particle of [core, sheath]) if (particle) {
          span(particle, self.origin, tracerHead);
          particle.opacity = 1 - t * t;
          if (t >= 1) particle.life = 0;
        }
        if (t < 0.2 || self.stopped) return;
        self.stopped = true;
        const at = copy(point, end), w = bodyWidth(self.toAnchor) * (0.6 + 0.08 * power), glow = Math.min(1.6, light);
        flash(self, 0.2 * w, 0.1, hot, 0.7 * glow, at);
        flash(self, 0.45 * w, 0.16, body, 0.55 * glow, at, undefined, SOLID.flash);
        starburst(self, 10, 0.75 * w, 0.1, 0.16, body, sub(scratch3, self.origin, at), at, 0.7);
        for (let i = 0; i < Math.ceil(power / 2); i++) zap(self, (0.4 + 0.08 * i) * w, 0.22 + 0.05 * i, i ? rim : body, at, i * 0.06);
        sparks(self, 6 + 3 * power, { at, around: sub(scratch3, self.origin, at), cone: 1.4, speed: [4, 7 + power], life: [0.25, 0.45], width: 0.055, intensity: 0.34 });
        copy(scratch3, at)[1] = Math.max(0.03, at[1] - 0.6);
        ring(self, { at: scratch3, flat: true, radius: [0.2, 0.6 * w], life: 0.35, color: rim, inner: 0.86, intensity: 0.19 });
      };
    },
    overclock(effect, options) {
      // Overclock, held on the weapon while it lasts: a hot flare as the coils spin up, then a gold glow at the
      // muzzle and heat shimmering off the shroud (faint warm wisps rising behind it), a spark now and then.
      const seconds = options.seconds ?? 8;
      effect.until = seconds;
      flash(effect, 0.8, 0.16, OCHRE, 0.48);
      ring(effect, { local: true, flat: false, radius: [0.1, 0.9], life: 0.3, color: OCHRE, inner: 0.76, intensity: 0.38 });
      sparks(effect, 8, { speed: [1.5, 3.5], life: [0.25, 0.45], width: 0.035, color: OCHRE, gravity: 2 });
      const glow = emit(effect, "shape", {
        local: true, width: [0.13, 0.13], life: seconds + 0.1, frame: Shape.Orb, a: 0.35, b: 0.19, glow: 1, fadeIn: 0.2,
        color: tint(OCHRE, 0.19),
      });
      effect.tick = (self, dt) => {
        if (glow) glow.opacity = 0.65 + 0.35 * Math.sin(self.age * 31) * Math.sin(self.age * 7.3);
        if ((self.clock -= dt) > 0) return;
        self.clock = 0.07;
        add(set(point, random(effect, -0.05, 0.05), random(effect, 0, 0.05), random(effect, -0.05, 0.05)), self.origin);
        set(velocity, random(effect, -0.08, 0.08), random(effect, 0.45, 0.8), random(effect, -0.08, 0.08));
        puff(self, { at: point, velocity, size: [0.07, 0.32], life: random(effect, 0.45, 0.6), color: HEAT, opacity: 0.2, glow: 0.35 });
        if (effect.random() < 0.2)
          sparks(self, 1, { at: point, around: UP, cone: 0.8, speed: [0.8, 1.8], life: [0.25, 0.4], width: 0.025, color: OCHRE, gravity: 3 });
      };
    },
    rakingSpray(effect, options) {
      // Player rounds follow their recoil clip; the machine spatter keeps its compact fan.
      const { cover, halfAngle } = RAKE, count = options.burst?.count ?? RAKE.count;
      const gap = options.burst?.gap ?? RAKE.sweep / (RAKE.count - 1), sweep = (count - 1) * gap;
      const look = BOLTS.rake, flight = Math.max(options.flight ?? 0, 1 / 60);
      const victim = effect.toAnchor && !isPoint(effect.toAnchor) ? effect.toAnchor.actorId : undefined;
      const box = victim && actors.size(victim, scratch3) ? scratch3 : null;
      const width = cover * (box ? Math.max(0.8, Math.max(box[0], box[2])) : 1);
      const side = v3(), back = v3(), { body, rim } = effect.family;
      const spatter = effect.familyId === "work", endPoint = v3(), facing = v3();
      // The fan used to end at the chest's centre, and its pops sprayed back toward the welder. From behind the
      // captain both were buried in the suit. Meet the visible shield hemisphere instead, retaining scene depth
      // testing so walls and other bodies still occlude the sparks normally.
      const shieldRadius = Math.hypot(box?.[0] ?? 0.8, box?.[2] ?? 0.8) / 2 + 0.12;
      const shots: { parts: (Particle | null)[]; at: number; offset: number; lift: number; done: boolean }[] = [];
      effect.until = sweep + flight;
      effect.tick = (self) => {
        const end = copy(endPoint, target(self));
        if (spatter) {
          normalize(sub(facing, ctx.camera().eye, end));
          addScaled(end, facing, shieldRadius);
        }
        const range = length(sub(side, end, self.origin));
        normalize(cross(side, side, UP));
        const spread = Math.min(width, 2 * range * Math.tan(halfAngle));
        while (shots.length < count && self.age >= shots.length * gap) {
          const u = shots.length / (count - 1);
          flash(self, 0.28, 0.05, body, 0.8);
          shots.push({
            at: shots.length * gap, offset: u - 0.5, lift: random(effect, -0.15, 0.15), done: false, parts: [
              emit(self, "shape", { width: [look.halo, look.halo], life: 10, frame: Shape.Orb, a: 0.05, b: 0, glow: 1, solid: SOLID.halo, color: tint(rim, 0.45) }),
              emit(self, "shape", { width: [look.head, look.head], life: 10, frame: Shape.Orb, a: 0.5, b: 0.6, glow: 1, solid: SOLID.round, color: tint(body, 0.75) }),
              beam(self, look.tail, rim, 0.75, SOLID.round),
            ],
          });
        }
        for (const shot of shots) {
          if (shot.done) continue;
          const t = Math.min(1, (self.age - shot.at) / flight);
          addScaled(copy(point, end), side, shot.offset * spread)[1] += shot.lift;
          lerp(tracerHead, self.origin, point, t);
          lerp(tracerTail, self.origin, point, Math.max(0, t - look.length / Math.max(0.01, range)));
          const [halo, head, tail] = shot.parts;
          for (const orb of [halo, head]) if (orb) copy(orb.position, tracerHead);
          span(tail ?? null, tracerTail, tracerHead);
          if (t < 1) continue;
          shot.done = true;
          self.stopped = true;
          for (const particle of shot.parts) if (particle) particle.life = 0;
          if (spatter) {
            // Torch beads scatter off the suit, not the plasma weapon's large overlapping zap rings.
            flash(self, 0.18, 0.05, self.family.core, 0.65, point);
            sparks(self, 3, { at: point, around: facing, cone: 1.1, speed: [3, 6], life: [0.16, 0.28], width: 0.035, intensity: 0.6 });
          } else pop(self, point, sub(back, self.origin, point));
        }
      };
    },
    dose(effect, options) {

      const hue = typeof options.color === "string" ? options.color : SHIELD;
      effect.until = 0.55;
      let turn = random(effect, 0, Math.PI * 2);
      effect.tick = (self, dt) => {
        if ((self.clock -= dt) > 0) return;
        self.clock = 0.02;
        // Two motes a beat, opposite each other, so the swirl reads as a double helix climbing the suit.
        turn += 0.7;
        for (const side of [0, Math.PI]) {
          const radius = random(effect, 0.3, 0.4), s = Math.sin(turn + side), c = Math.cos(turn + side);
          emit(self, "spark", {
            local: true, at: set(point, s * radius, random(effect, 0.35, 1.25), c * radius), velocity: set(velocity, c * 0.45, random(effect, 0.8, 1.2), -s * 0.45),
            mode: Mode.Stretched, alongVelocity: true, stretch: 0.08, width: [0.08, 0.03], length: [0.13, 0.05], life: random(effect, 0.7, 1),
            fadeIn: 0.1, fadeOut: 0.5, glow: 1, color: tint(hue, 0.6),
          });
        }
      };
    },
    rearSpark(effect, options) {
      // Raking Fire from behind: a terracotta cross struck on the weak spot, a hot flare on its hull and a spray of sparks.
      const back = options.to ? sub(scratch2, target(effect), effect.origin) : set(scratch2, 0, 0, 1);
      flash(effect, 1.5, 0.16, TERRACOTTA, 0.54);
      flash(effect, 0.7, 0.1, OCHRE, 0.48);
      shellFlare(effect, TERRACOTTA, 0.2);
      ring(effect, { flat: false, radius: [0.3, 1.5], life: 0.24, color: TERRACOTTA, inner: 0.8, intensity: 0.38 });
      const side = normalize(cross(v3(), back, UP));
      for (const sign of [-1, 1]) {
        const stroke = emit(effect, "spark", {
          mode: Mode.Stretched, axis: normalize(addScaled(copy(velocity, side), UP, sign)), width: [0.14, 0.05], life: 0.2,
          glow: 1, color: tint(TERRACOTTA, 0.54), fadeOut: 0.1,
        });
        if (stroke) stroke.length = [0.25, 0.8];
      }
      sparks(effect, 16, { around: back, cone: 1.3, speed: [5, 11], life: [0.22, 0.45], width: 0.065, color: TERRACOTTA, intensity: 0.43 });
      sparks(effect, 6, { around: back, cone: 0.9, speed: [4, 8], life: [0.2, 0.35], width: 0.05 });
    },
    blindingFlash(effect) {
      // Blinding Burst lands: a starburst of the daze's gold on the machine's optics, rings of light and its hull
      // flaring chalk.
      flash(effect, 2.6, 0.24, DAZE, 0.72);
      flash(effect, 1.5, 0.34, CHALK, 0.38);
      shellFlare(effect, CHALK, 0.32, 0.24);
      zap(effect, 2.8, 0.36, DAZE);
      zap(effect, 1.9, 0.42, effect.family.body, undefined, 0.06);
      for (let i = 0; i < BLIND.rays; i++) {
        const angle = (i / BLIND.rays) * Math.PI * 2 + random(effect, -0.15, 0.15);
        const ray = emit(effect, "spark", {
          mode: Mode.Stretched, axis: normalize(set(velocity, Math.cos(angle), Math.sin(angle), random(effect, -0.3, 0.3))),
          width: [0.07, 0.02], life: 0.28, glow: 1, fadeOut: 0.2, color: tint(DAZE, 0.48),
        });
        if (ray) {
          ray.length = [0.3, 1.1];
          addScaled(ray.position, ray.axis, 0.35);
        }
      }
    },
    disoriented(effect, options) {
      // The disorient, held on the machine's optics while it lasts: the cartoon daze, three twinkling stars circling
      // its head, and chalk static crackling over the lens in short jagged arcs.
      const seconds = options.seconds ?? 4;
      effect.until = seconds;
      const motes = Array.from({ length: BLIND.motes }, (_, i) => emit(effect, "shape", {
        local: true, width: [0.13, 0.13], life: seconds + 0.1, glow: 1, frame: Shape.Star, a: i * 2.1, b: 3, fadeIn: 0.2,
        color: tint(i ? DAZE : CHALK, 0.36),
      }));
      effect.tick = (self, dt) => {
        motes.forEach((mote, i) => {
          if (!mote) return;
          const angle = self.age * BLIND.orbitHertz * Math.PI * 2 + (i / motes.length) * Math.PI * 2;
          set(mote.position, Math.cos(angle) * BLIND.orbit, BLIND.lift + Math.sin(angle * 2) * 0.05, Math.sin(angle) * BLIND.orbit);
        });
        if ((self.clock -= dt) > 0) return;
        self.clock = random(effect, 0.05, 0.12);
        // One jagged arc: two short strokes from a point on the lens to another.
        scale(direction(effect, tracerTail), random(effect, 0.12, 0.26));
        add(scale(direction(effect, point), 0.09), tracerTail);
        add(scale(direction(effect, tracerHead), 0.09), point);
        for (const [from, to] of [[tracerTail, point], [point, tracerHead]] as const) {
          const stroke = emit(self, "spark", {
            local: true, mode: Mode.Stretched, width: [0.03, 0.03], life: 0.06, glow: 1, color: tint(effect.random() < 0.5 ? CHALK : DAZE, 0.48),
          });
          span(stroke, from, to);
        }
        if (effect.random() < 0.25)
          sparks(self, 2, { at: add(point, self.origin), around: UP, cone: 1.2, speed: [1, 2.5], life: [0.2, 0.35], width: 0.03, color: DAZE, gravity: GRAVITY });
      };
    },
    redline(effect, options) {
      // Redline, held while it lasts: a terracotta burst at the feet as it kicks in, a glow round the suit, and a
      // speed trail streaming from the feet while the player runs.
      const seconds = options.seconds ?? 10;
      effect.until = seconds;
      set(point, 0, 0.04, 0);
      ring(effect, { local: true, at: point, flat: true, radius: [0.3, 2.2], life: 0.4, color: TERRACOTTA, inner: 0.8, intensity: 0.34 });
      for (let i = 0; i < 10; i++) {
        const angle = (i / 10) * Math.PI * 2;
        emit(effect, "spark", {
          local: true, at: set(point, Math.sin(angle) * 0.4, random(effect, 0, 0.3), Math.cos(angle) * 0.4), velocity: set(velocity, 0, random(effect, 2, 3), 0),
          mode: Mode.Stretched, alongVelocity: true, stretch: 0.1, width: [0.05, 0.02], length: [0.1, 0.05], life: random(effect, 0.4, 0.6),
          glow: 1, color: tint(i % 2 ? TERRACOTTA : OCHRE, 0.36),
        });
      }
      set(point, 0, 0.95, 0);
      const aura = emit(effect, "shape", {
        local: true, at: point, width: [0.62, 0.64], length: [1.06, 1.06], life: seconds + 0.1, frame: Shape.Shell, b: 0.17, glow: 1,
        fadeIn: 0.25, color: tint(TERRACOTTA, 0.12),
      });
      const last = copy(v3(), effect.origin), heading = v3(), across = v3();
      effect.tick = (self, dt) => {
        if (aura) aura.opacity = 0.55 + 0.25 * Math.sin(self.age * 6);
        if (dt <= 0) return;
        sub(heading, self.origin, last)[1] = 0;
        const speed = length(heading) / dt;
        copy(last, self.origin);
        if ((self.clock -= dt) > 0) return;
        self.clock = speed > REDLINE_TRAIL.minSpeed ? REDLINE_TRAIL.every : REDLINE_TRAIL.idleEvery;
        if (speed <= REDLINE_TRAIL.minSpeed) {
          add(set(point, random(effect, -0.3, 0.3), 0.05, random(effect, -0.3, 0.3)), self.origin);
          sparks(self, 1, { at: point, around: UP, cone: 0.4, speed: [1, 1.8], life: [0.35, 0.5], width: 0.03, color: TERRACOTTA, gravity: -1 });
          return;
        }
        normalize(heading);
        cross(across, heading, UP);
        for (const [lift, sideways] of REDLINE_TRAIL.streaks) {
          addScaled(addScaled(copy(point, self.origin), across, sideways + random(effect, -0.04, 0.04)), heading, random(effect, -0.1, 0.1))[1] += lift;
          const streak = emit(self, "spark", {
            at: point, axis: heading, mode: Mode.Stretched, velocity: scale(copy(velocity, heading), -0.6),
            width: [0.07, 0.02], life: REDLINE_TRAIL.life, glow: 1, fadeOut: REDLINE_TRAIL.life * 0.7,
            color: tint(lift < 0.2 ? OCHRE : TERRACOTTA, 0.36),
          });
          if (streak) streak.length = [0.45, 0.15];
        }
      };
    },
    shieldHit(effect) {
      // A blow on a shield, a suit's or a machine's: its bubble's arc where the blow met it and a few motes (STRUCK).
      struck(effect, STRUCK.hit);
    },
    shieldBreak(effect) {
      // A suit's shields giving out: the same round half its bubble, longer, with more motes.
      struck(effect, STRUCK.break);
    },
    // ---- the transporter -----------------------------------------------------------------------------------------
    beamIn(effect) {
      transporter(effect, false);
    },
    beamOut(effect) {
      transporter(effect, true);
    },
    workBeam(effect, options) {
      // The suit working a thing from where its wearer stands (WORK): the beam reaches from the open right palm to the thing
      // (`to`) and holds there breathing, motes running down it and a ring pulsing out where it lands now and then (on
      // the face it lands on, when known: a ring facing the eye cuts into a screen seen at an angle); a glow in the palm
      // and a brighter one on the thing. It bows up over what stands between, and never runs through anything: with no
      // way over it stops on what is in the way. It lasts the channel (`seconds`) unless stopped, and follows the palm
      // as the arm works.
      const seconds = options.seconds ?? 3, aim = copy(v3(), effect.to), end = copy(v3(), aim), from = v3(), to = v3();
      const { core, body, rim } = LINK, surfaces = ctx.renderer.world.cameraObstruction;
      effect.until = seconds;
      // Every part lives the channel, fades in as it starts and out as it ends.
      const held = (init: Init) => emit(effect, "shape", { life: seconds + 0.25, glow: 1, fadeIn: 0.08, fadeOut: 0.25, ...init });
      // Its links, the last a beam's own end on the thing.
      const links = Array.from({ length: WORK.links }, (_, i) => {
        const frame = i < WORK.links - 1 ? Shape.Link : Shape.Beam;
        return {
          sheath: held({ mode: Mode.Stretched, width: [WORK.sheath, WORK.sheath], frame, a: 0, b: 0.06, color: tint(rim, 0.13) }),
          beam: held({ mode: Mode.Stretched, width: [WORK.core, WORK.core], frame, a: 0, b: 0.29, color: tint(body, 0.38) }),
        };
      });
      const palm = held({ local: true, width: [WORK.palm, WORK.palm], frame: Shape.Orb, a: 0.3, b: 0.19, color: tint(body, 0.26) });
      const lands = held({ at: end, width: [WORK.lands, WORK.lands], frame: Shape.Orb, a: 0.35, b: 0.29, color: tint(body, 0.34) });
      /** The path at `t` (0 the palm, 1 the thing) bowed `bow` metres up at its middle, into `out` (a quadratic Bézier). */
      const pathAt = (t: number, bow: number, out: Vec3) => {
        const u = 1 - t, o = effect.origin;
        for (let k = 0; k < 3; k++) out[k] = u * u * o[k]! + 2 * t * u * ((o[k]! + aim[k]!) / 2 + (k === 1 ? 2 * bow : 0)) + t * t * aim[k]!;
        return out;
      };
      /**
       * Where the path bowed `bow` stops: the share of it laid before the first surface past `clear` out of the palm, and
       * whether that surface stands before its last link (something in the way, not the thing).
       */
      const stopOn = (bow: number) => {
        const n = WORK.links, start = Math.min(0.5, WORK.clear / Math.max(distance(effect.origin, aim), 1e-4));
        let t0 = start;
        pathAt(t0, bow, from);
        for (let i = 1; i <= n; i++) {
          const t1 = start + ((1 - start) * i) / n, hit = surfaces.first(from, pathAt(t1, bow, to));
          if (hit) return { t: t0 + (t1 - t0) * hit.along, early: i < n };
          t0 = t1;
          copy(from, to);
        }
        return { t: 1, early: false };
      };
      const motes: { particle: Particle; t: number }[] = [];
      let nextRing = WORK.reach, bow = 0, want = 0, chosen = -1, open = false;
      /** Picks the lowest bow that clears what stands between; `open`: one did. */
      const choose = (age: number) => {
        const found = WORK.bows.find(tried => !stopOn(tried).early);
        open = found !== undefined;
        want = found ?? 0;
        chosen = age;
      };
      /**
       * Still reaching out (the arm still rising), the beam takes its bow at once rather than easing into it; eased all but
       * the whole way, it takes the rest, so a path settled is the one chosen and not one grazing what it lifts over.
       */
      const settle = (age: number) => { if (age < WORK.reach || Math.abs(want - bow) <= 0.01) bow = want; };
      effect.tick = (self, dt) => {
        // Cut short (stop pulled `until` in): the frame that carries it past its end lays nothing new.
        if (self.until < seconds) return;
        if (chosen < 0 || self.age - chosen >= WORK.choose) choose(self.age);
        bow += (want - bow) * Math.min(1, dt * WORK.ease);
        settle(self.age);
        let drawn = stopOn(bow);
        // The path chosen clear is blocked now (the palm has moved since): choose again at once, so the beam never stops,
        // glows or rings on something it can bow over while it waits for the next choice.
        if (drawn.early && open && bow === want) {
          choose(self.age);
          settle(self.age);
          drawn = stopOn(bow);
        }
        // Easing between bows, a path that grazes what it is lifting over runs on through rather than flick short.
        const stop = drawn.early && bow !== want ? 1 : drawn.t;
        pathAt(stop, bow, end);
        const short = distance(end, aim) > WORK.short;
        if (lands) copy(lands.position, end);
        const reach = smoothstep(0, WORK.reach, self.age), breath = Math.sin(self.age * 7), head = stop * reach;
        let metres = 0;
        pathAt(0, bow, from);
        for (let i = 0; i < links.length; i++) {
          const { beam, sheath } = links[i]!;
          pathAt((head * (i + 1)) / links.length, bow, to);
          metres += distance(from, to);
          span(beam, from, to);
          span(sheath, from, to);
          if (sheath) sheath.width[0] = sheath.width[1] = WORK.sheath * (1 + 0.15 * breath);
          copy(from, to);
        }
        if (palm) palm.width[0] = palm.width[1] = WORK.palm * (1 + 0.1 * breath);
        if (lands) {
          lands.opacity = smoothstep(0.6, 1, reach);
          lands.width[0] = lands.width[1] = WORK.lands * (1 + 0.18 * Math.sin(self.age * 11));
        }
        if (reach < 1) return;
        if (self.age >= nextRing) {
          nextRing = self.age + 0.55;
          ring(self, { at: end, flat: false, face: short ? undefined : options.face, radius: WORK.ring, life: 0.45, color: body, inner: 0.8, intensity: 0.26 });
        }
        // Motes down the path, each gone as it reaches the thing.
        const pace = (WORK.run * stop) / Math.max(metres, 1e-3);
        for (let i = motes.length - 1; i >= 0; i--) {
          const mote = motes[i]!, mine = mote.particle.alive && mote.particle.effect === self;
          mote.t += dt * pace;
          if (mine && mote.t < stop) {
            pathAt(mote.t, bow, mote.particle.position);
            continue;
          }
          if (mine) mote.particle.life = mote.particle.age;
          motes[i] = motes[motes.length - 1]!;
          motes.pop();
        }
        self.clock += dt * WORK.motes;
        for (; self.clock >= 1; self.clock--) {
          const t = random(effect, 0, 0.8) * stop;
          const particle = emit(self, "shape", {
            at: pathAt(t, bow, point), width: [0.035, 0.015], life: (stop - t) / pace + 0.05,
            frame: Shape.Orb, a: 0.5, b: 0.24, glow: 1, fadeIn: 0.05, color: tint(core, 0.36),
          });
          if (particle) motes.push({ particle, t });
        }
      };
    },
  };

  /** Anchored effects follow their actor: their origin is re-read every frame and their local particles ride on it. */
  function play(name: string, at: EffectPlace, options: EffectOptions = {}) {
    const id = name as EffectId;
    const actorId = isPoint(at) ? undefined : at.actorId;
    if (!resolve(at, placed)) return;
    // Every effect is reproducible from what every client already has: its own event key or the actor's tick.
    const seed = options.seed !== undefined ? `${id}:${options.seed}`
      : `${id}:${actorId ?? placed.join(",")}:${actorId ? actors.entity(actorId)?.asOf ?? 0 : 0}`;
    // Bursts give way first, oldest first: a held effect (a status, a burn) keeps its place through a hail of shots.
    while (live.length >= MAX_LIVE) end(burstToEnd());
    const familyId = options.family ?? "work", family = FAMILIES[familyId];
    const color = options.color === undefined ? hex(family.body) : typeof options.color === "string" ? hex(options.color) : options.color;
    const effect = spare.pop() ?? { origin: v3(), to: v3(), color: v3(), particles: new Set<Particle>() } as Effect;
    effect.random = seededRandom(seed);
    effect.id = id;
    effect.actorId = actorId;
    effect.anchor = isPoint(at) ? undefined : { actorId: at.actorId, anchor: at.anchor };
    copy(effect.origin, placed);
    copy(effect.to, placed);
    effect.toAnchor = options.to;
    effect.age = 0;
    effect.born = performance.now();
    effect.until = 0;
    effect.scale = options.scale ?? 1;
    effect.familyId = familyId;
    effect.family = family;
    copy(effect.color, color);
    effect.clock = 0;
    effect.stopped = false;
    if (options.to) resolve(options.to, effect.to);
    live.push(effect);
    builders[id](effect, options);
    effect.tick?.(effect, 0);
    traced.push({ at: performance.now(), id, ...(actorId ? { actorId } : {}), live: live.length });
    if (traced.length > TRACE_LENGTH) traced.shift();
  }

  /** Ends `actorId`'s effect `id`: its particles gone `fade` seconds on (0: at once, never left standing where it was). */
  function stop(actorId: string, id: EffectId, fade = 0.08) {
    for (const effect of [...live])
      if (effect.actorId === actorId && effect.id === id) {
        effect.until = Math.min(effect.until, effect.age);
        for (const particle of effect.particles) particle.life = Math.min(particle.life, particle.age + fade);
      }
  }

  function hitStop(actorId: string, ms: number) {
    if (!actors.entity(actorId)) return;
    stops.set(actorId, Math.max(stops.get(actorId) ?? 0, ms / 1000));
  }

  function cameraKick(metres: number, ms: number) {
    kicks.push({ metres, seconds: ms / 1000, age: 0 });
  }

  let held = false;
  /** The dev still's pending hold (holdAt): the next effect of `id` to reach `seconds`, played after `after`. */
  let holdFor: { id: EffectId; seconds: number; after: number } | null = null;

  function step(frameDt: number) {
    const dt = held ? 0 : frameDt;
    while (spent.length) {
      const done = spent.pop()!;
      done.tick = undefined;
      done.release = undefined;
      spare.push(done);
    }
    for (const [id, left] of stops) {
      if (left - dt <= 0) stops.delete(id);
      else stops.set(id, left - dt);
    }
    for (let i = kicks.length - 1; i >= 0; i--) if ((kicks[i]!.age += dt) >= kicks[i]!.seconds) kicks.splice(i, 1);
    for (let i = live.length - 1; i >= 0; i--) {
      const effect = live[i]!;
      if (effect.actorId && !actors.entity(effect.actorId)) {
        end(effect);
        continue;
      }
      // Hit-stop holds the whole effect, emitters and particles alike.
      const stepDt = effect.actorId && stops.has(effect.actorId) ? 0 : dt;
      if (effect.anchor) resolve(effect.anchor, effect.origin);
      effect.age += stepDt;
      // Emitters tick through the frame that carries them past `until`, so every follow-up lands.
      if (effect.tick && effect.age - stepDt <= effect.until) effect.tick(effect, stepDt);
      if (holdFor && effect.id === holdFor.id && effect.age >= holdFor.seconds && effect.born >= holdFor.after) {
        held = true;
        holdFor = null;
      }
      for (const particle of effect.particles) {
        if (particle.delay > 0) {
          particle.delay -= stepDt;
          continue;
        }
        particle.age += stepDt;
        if (particle.age >= particle.life) {
          particle.alive = false;
          effect.particles.delete(particle);
          continue;
        }
        if (particle.gravity) particle.velocity[1] -= particle.gravity * stepDt;
        if (particle.drag) scale(particle.velocity, Math.exp(-particle.drag * stepDt));
        addScaled(particle.position, particle.velocity, stepDt);
        particle.rotation += particle.spin * stepDt;
      }
      if (effect.age > effect.until && effect.particles.size === 0) end(effect);
    }
    // The blows struck this frame (a machine's swing, a raked burst's first round), then the hits whose shots land.
    for (let i = 0; i < strikes.length; ) {
      const strike = strikes[i]!;
      if ((strike.left -= dt) > 0) {
        i++;
        continue;
      }
      strikes.splice(i, 1);
      strike.run();
    }
    for (let i = 0; i < landings.length; ) {
      const landing = landings[i]!;
      if ((landing.left -= dt) > 0) {
        i++;
        continue;
      }
      landings.splice(i, 1);
      land(landing.hit);
    }
  }

  // ---- drawing: every live particle as this frame's sprites ----------------------------------------------------

  const slots: Slot[] = [];
  let used = 0;
  function take(): Slot {
    let slot = slots[used];
    if (!slot) slots.push(slot = { center: v3(), right: v3(), up: v3(), color: [0, 0, 0, 0], shape: "texture", blend: "add", uv: [0, 0, 1, 1] });
    used++;
    return slot;
  }
  const eye = v3(), camRight = v3(), camUp = v3(), camForward = v3();
  /** The depth fade of the particle being drawn (BILLBOARD_FADE when it faces the eye). */
  let fading = 0;
  const center = v3(), across = v3(), along = v3(), toEye = v3();
  type Look = {
    add?: boolean; solid?: number; texture?: string; cell?: number; uv?: readonly [number, number, number, number]; param?: number;
    softness?: number; turn?: [Readonly<Vec3>, Readonly<Vec3>];
  };
  /** One sprite of the quad being drawn: its placement and look; the caller sets its blend and colour. */
  function quad(w: number, l: number, shape: Slot["shape"], options: Look): Slot {
    const slot = take();
    copy(slot.center, center);
    scale(copy(slot.right, options.turn?.[0] ?? across), w);
    scale(copy(slot.up, options.turn?.[1] ?? along), l);
    slot.shape = shape;
    slot.texture = options.texture;
    if (options.uv) for (let i = 0; i < 4; i++) slot.uv[i] = options.uv[i]!;
    else if (options.cell !== undefined) cellUv(options.cell, slot.uv);
    slot.param = options.param;
    slot.softness = options.softness;
    slot.lit = false;
    slot.depthFade = fading;
    ctx.renderer.forward.add(slot);
    return slot;
  }
  /** An added sprite of `rgb` × `gain` (display terms). */
  function added(slot: Slot, rgb: Readonly<Vec3>, gain: number, alpha: number) {
    slot.blend = "add";
    slot.color[0] = rgb[0] * gain; slot.color[1] = rgb[1] * gain; slot.color[2] = rgb[2] * gain; slot.color[3] = alpha;
  }

  /**
 * Queues one quad of the particle being drawn: `center` with `across`/`along` (unit) at half-extents `w`/`l`. The
 * particle's glow splits it in a premultiplied mix: its `glow` share of `rgb` is its own light, added; the
 * rest is albedo, blended over at alpha × (1 − glow) and lit where it stands by the engine. `cover` scales an added
 * quad's light and a blended quad's alpha. A hot term (`add`: `rgb` the particle's hot centre, `cover` its gain) glows
 * on what glows; on an albedo's share it is a paler band of the same lit paint. A purely added core's `solid` share is
 * painted over instead (Particle `solid`): its own light, unlit, eased under PAINT_TOP with its hue kept.
 */
  function put(w: number, l: number, rgb: Readonly<Vec3>, cover: number, alpha: number, glow: number, shape: Slot["shape"], options: Look = {}) {
    if (alpha <= 0.002 || cover <= 0) return;
    if (glow >= 0.999) {
      const peak = Math.max(rgb[0], rgb[1], rgb[2], 1e-6);
      const chroma = 1 - Math.min(rgb[0], rgb[1], rgb[2]) / peak;
      const solid = options.add ? 0 : Math.min(1, options.solid ?? 0) * smoothstep(PAINT_CHROMA[0], PAINT_CHROMA[1], chroma);
      if (solid > 0) {
        const paint = quad(w, l, shape, options), ease = Math.min(1, PAINT_TOP / peak);
        paint.blend = "alpha";
        paint.color[0] = rgb[0] * ease; paint.color[1] = rgb[1] * ease; paint.color[2] = rgb[2] * ease;
        paint.color[3] = alpha * Math.min(1, cover) * solid;
      }
      if (solid < 1) added(quad(w, l, shape, options), rgb, cover * (1 - solid), alpha);
      return;
    }
    const keep = 1 - Math.max(0, glow);
    const slot = quad(w, l, shape, options);
    slot.blend = "alpha";
    slot.color[3] = alpha * (options.add ? Math.min(1, cover) : cover) * keep;
    // An albedo reflects at most all the light on it: a colour painted brighter than white keeps its hue.
    const bright = Math.max(1, rgb[0], rgb[1], rgb[2]);
    slot.lit = true;
    slot.color[0] = rgb[0] / bright; slot.color[1] = rgb[1] / bright; slot.color[2] = rgb[2] / bright;
    if (glow > 0.001) added(quad(w, l, shape, options), rgb, glow * cover, alpha);
  }
  /** The cover a second blended layer needs over a first of `first` so the two show `first + second` together. */
  const over = (first: number, second: number, fade: number, glow: number) =>
    glow >= 0.999 ? second : second / Math.max(1e-3, 1 - first * fade * (1 - Math.max(0, glow)));

  const white: Readonly<Vec3> = [1, 1, 1], hot = v3();
  const wedgeX = v3(), wedgeY = v3();
  function draw() {
    used = 0;
    const camera = ctx.camera();
    copy(eye, camera.eye);
    normalize(sub(camForward, camera.target, camera.eye));
    normalize(cross(camRight, camForward, UP));
    if (length(camRight) < 0.5) set(camRight, 1, 0, 0);
    cross(camUp, camRight, camForward);
    for (const { id } of BATCHES) {
      const batch = batches.get(id)!;
      for (let i = batch.live.length - 1; i >= 0; i--) {
        const particle = batch.live[i]!;
        if (particle.alive) continue;
        batch.live[i] = batch.live[batch.live.length - 1]!;
        batch.live.pop();
        batch.pool.push(particle);
      }
      const sheet = id === "shape" ? SHAPES_SHEET : sheets.get(id);
      if (!sheet) continue;
      for (const particle of batch.live) {
        if (particle.delay > 0) continue;
        const t = Math.min(1, particle.age / particle.life), eased = easeOut(t);
        const w = particle.width[0] + (particle.width[1] - particle.width[0]) * eased;
        let l = particle.length[0] + (particle.length[1] - particle.length[0]) * eased;
        copy(center, particle.position);
        if (particle.local) add(center, particle.effect.origin);
        fading = particle.mode === Mode.Billboard ? BILLBOARD_FADE : 0;
        if (particle.mode === Mode.Billboard) {
          const c = Math.cos(particle.rotation), s = Math.sin(particle.rotation);
          set(across, camRight[0] * c + camUp[0] * s, camRight[1] * c + camUp[1] * s, camRight[2] * c + camUp[2] * s);
          set(along, camUp[0] * c - camRight[0] * s, camUp[1] * c - camRight[1] * s, camUp[2] * c - camRight[2] * s);
        } else if (particle.mode === Mode.Stretched) {
          copy(along, particle.axis);
          if (particle.alongVelocity) {
            const speed = length(particle.velocity);
            if (speed > 1e-4) copy(along, particle.velocity);
            l += speed * particle.stretch;
          }
          along[1] += 1e-5;
          normalize(along);
          normalize(sub(toEye, eye, center));
          normalize(cross(across, along, toEye));
          if (length(across) < 0.5) normalize(cross(across, along, Math.abs(along[1]) < 0.9 ? UP : Z));
        } else if (particle.mode === Mode.Faced) {
          // Across the face's normal: `along` its upward edge (or its z, on a face looking up or down), `across` the other.
          const n = particle.axis, side = Math.abs(n[1]) < 0.9 ? UP : Z;
          normalize(cross(across, side, n));
          cross(along, n, across);
        } else {
          normalize(set(along, particle.axis[0], 0, particle.axis[2] + 1e-5));
          set(across, along[2], 0, -along[0]);
        }
        let fade = particle.opacity;
        if (particle.fadeIn > 0) fade *= Math.min(1, particle.age / particle.fadeIn);
        if (particle.fadeOut > 0) fade *= Math.min(1, (particle.life - particle.age) / particle.fadeOut);
        const glow = particle.glow, rgb = particle.color;
        if (id !== "shape") {
          const frame = particle.frame + Math.min(particle.frames - 1, Math.floor(t * particle.frames));
          put(w, l, rgb, 1, fade, glow, "texture", { texture: sheet, cell: frame, solid: particle.solid });
          continue;
        }
        // Its hot centre: its own hue at full value, paled by HOT_PALE's lift (never white).
        const peak = Math.max(rgb[0], rgb[1], rgb[2], 1e-6);
        for (let k = 0; k < 3; k++) hot[k] = Math.max(0, rgb[k]! / peak) ** (1 - HOT_PALE);
        switch (particle.frame as Shape) {
          case Shape.Beam: {
            const flat = particle.a < 0.7;
            put(w, l, rgb, 1, fade, glow, "texture", { texture: sheet, cell: flat ? Cell.BeamCoreFlat : Cell.BeamCore, solid: particle.solid });
            put(w, l, hot, particle.b, fade, glow, "texture", { texture: sheet, cell: flat ? Cell.BeamHotFlat : Cell.BeamHot, add: true });
            break;
          }
          case Shape.Link:
            put(w, l, rgb, 1, fade, glow, "texture", { texture: sheet, cell: Cell.BeamLink, solid: particle.solid });
            put(w, l, hot, particle.b, fade, glow, "texture", { texture: sheet, cell: Cell.BeamHotFlat, add: true });
            break;
          case Shape.Orb: {
            const core = Math.max(0.05, particle.a);
            put(w, l, rgb, 0.7, fade, glow, "texture", { texture: sheet, cell: Cell.OrbGlow, solid: particle.solid });
            put(w * core, l * core, rgb, glow >= 0.999 ? 0.5 : over(0.7, 0.3, fade, glow), fade, glow, "disc", { softness: 0.25, solid: particle.solid });
            put(w * core, l * core, hot, particle.b, fade, glow, "disc", { softness: 0.25, add: true });
            break;
          }
          case Shape.Ring: {
            // The band brightens outward (0.4 → 1 across it) to a hot edge at the rim.
            put(w, l, rgb, 0.55, fade, glow, "ring", { param: particle.a, softness: 0.12 });
            put(w, l, rgb, over(0.55, 0.45, fade, glow), fade, glow, "ring", { param: Math.max(particle.a, 0.5 + particle.a * 0.5), softness: 0.2, solid: particle.solid });
            put(w, l, hot, particle.b, fade, glow, "ring", { param: Math.max(particle.a, 0.94), softness: 0.28, add: true });
            break;
          }
          case Shape.Shell:
            put(w, l, rgb, 1, fade, glow, "texture", { texture: sheet, cell: Cell.ShellBody });
            put(w, l, hot, particle.b, fade, glow, "texture", { texture: sheet, cell: Cell.ShellRim, add: true });
            break;
          case Shape.Slash: {
            // Wedges of the band laid from the leading edge back along the trail, fading as they go.
            const trail = Math.max(particle.b, 0.01), copies = Math.min(24, Math.ceil(trail / WEDGE));
            for (let k = 0; k < copies; k++) {
              const behind = (k + 0.5) * WEDGE, angle = particle.a - behind, c = Math.cos(angle), s = Math.sin(angle);
              set(wedgeY, across[0] * s + along[0] * c, across[1] * s + along[1] * c, across[2] * s + along[2] * c);
              set(wedgeX, across[0] * c - along[0] * s, across[1] * c - along[1] * s, across[2] * c - along[2] * s);
              const turn: [Vec3, Vec3] = [wedgeX, wedgeY];
              put(w, w, rgb, 1, fade * (1 - smoothstep(0, trail, behind)), glow, "texture", { texture: sheet, cell: Cell.Wedge, turn });
              if (k === 0) put(w, w, hot, Math.max(particle.b, 1.5) * 0.054, fade, glow, "texture", { texture: sheet, cell: Cell.Wedge, turn, add: true });
            }
            break;
          }
          case Shape.Star: {
            // A twinkle: it swells and shrinks `b` times a second from its own phase, a hot point at its heart.
            const twinkle = particle.b > 0 ? 0.55 + 0.45 * Math.abs(Math.sin(particle.age * particle.b + particle.a)) : 1;
            put(w * twinkle, l * twinkle, rgb, 1, fade, glow, "texture", { texture: sheet, cell: Cell.Star });
            put(w * twinkle * 0.45, l * twinkle * 0.45, hot, 0.14, fade, glow, "texture", { texture: sheet, cell: Cell.Star, add: true });
            break;
          }
          case Shape.Ice: {
            // Solid, restrained ice rather than an additive force field; separate planes keep the facets legible.
            const body = quad(w, l, "texture", { texture: sheet, cell: Cell.IceBody });
            body.blend = "alpha";
            body.color[0] = rgb[0]; body.color[1] = rgb[1]; body.color[2] = rgb[2]; body.color[3] = fade * 0.94;
            const facet = quad(w, l, "texture", { texture: sheet, cell: Cell.IceFacet });
            facet.blend = "alpha";
            facet.color[0] = 0.43; facet.color[1] = 0.78; facet.color[2] = 0.88; facet.color[3] = fade * 0.9;
            added(quad(w, l, "texture", { texture: sheet, cell: Cell.IceRidge }), hot, 0.22, fade);
            break;
          }
          case Shape.Column: {
            // Stood toward the eye, so it covers the figure in it whole rather than being cut by it: its light laid over
            // what is behind at `a`, unlit (it is its own light), with brighter streaks added up its middle.
            normalize(set(toEye, eye[0] - center[0], 0, eye[2] - center[2]));
            addScaled(center, toEye, particle.b);
            const slot = quad(w, l, "texture", { texture: sheet, cell: Cell.Column });
            slot.blend = "alpha";
            const coverage = fade * particle.a;
            slot.color[0] = rgb[0]; slot.color[1] = rgb[1]; slot.color[2] = rgb[2]; slot.color[3] = coverage;
            if (coverage > 0.002) added(quad(w * 0.5, l, "texture", { texture: sheet, cell: Cell.Column }), hot, 0.11, coverage);
            break;
          }
        }
      }
    }
  }

  // ---- the composer's calls -------------------------------------------------------------------------------------

  const soundPoint = v3();
  /** Where an actor's sound comes from: its muzzle, or its middle (a metre over its feet). */
  function soundAt(id: string, anchor: "muzzle" | "center"): Vec3 {
    if (anchor === "muzzle" && actors.anchor(id, "muzzle", soundPoint)) return [soundPoint[0], soundPoint[1], soundPoint[2]];
    if (!actors.anchor(id, "feet", soundPoint)) copy(soundPoint, actors.entity(id)?.motion.position ?? [0, 0, 0]);
    return [soundPoint[0], soundPoint[1] + 1, soundPoint[2]];
  }

  /** The local player's last Surge above zero, and when it was seen (statuses records it every frame). */
  const surgeSeen = { surge: 0, at: -Infinity };
  /**
 * The Surge a Discharge spent: the local player's Surge, or what it held a moment ago if the spend's sync came
 * first. Nobody else's Surge reaches this client: their Discharge draws at one.
 */
  function surgeSpent(id: string): number {
    if (id !== feel.localId()) return 1;
    const surge = feel.surge();
    return surge > 0 ? surge : performance.now() - surgeSeen.at < SURGE_MEMORY_MS ? surgeSeen.surge : 1;
  }
  /** Each actor's shown statuses, id → startAt: a new startAt (a cast or a recast) plays its look afresh. */
  const shownStatuses = new Map<string, Map<string, number>>();
  const charges = new Map<string, EffectId>();
  /** Whose colours an actor's shots wear: the weapon type in a player's hand, or a machine's work light. */
  function familyOf(id: string): FamilyId {
    const typeId = actors.entity(id)?.weapon?.typeId;
    return (typeId !== undefined && CONTENT.weaponTypes[typeId]?.shot.palette || "work") as FamilyId;
  }
  /** Hits whose shots are still in the air: seconds left until each lands. */
  const landings: { left: number; hit: CombatHit }[] = [];
  /** What a blow not struck yet does when it is (beats.ts `strikeAt`): seconds left, and the strike. */
  const strikes: { left: number; run: () => void }[] = [];
  /** Runs `run` at the strike, `seconds` from now. */
  function struckIn(seconds: number, run: () => void) {
    if (seconds > 0) strikes.push({ left: seconds, run });
    else run();
  }
  /**
 * A hit landing: the struck flinch, the blow on the target's shield (STRUCK; a suit's last one gives it out), a
 * machine's impact, hit-stop, the kill.
 */
  function land(hit: CombatHit) {
    const target = actors.entity(hit.targetId), source = actors.entity(hit.sourceId);
    if (!target) return;
    // Ordinary damage must not drown out a machine's attacks. Ticks, interrupts and killing blows have their
    // own presentation; only direct hits taking at least 5% of maximum Shields request a machine flinch.
    const flinch = !isTick(hit) && !hit.defeated && !hit.interrupted
      && (target.kind !== "ENEMY" || hit.amount >= Math.max(1, (target.shields?.max ?? 0) * 0.05));
    if (flinch) feel.hit(hit.targetId, hit.sourceId);
    const at = { actorId: hit.targetId, anchor: "chest" } as const, from = { actorId: hit.sourceId, anchor: "muzzle" } as const;
    // A training bag takes a blow as a machine does, with no shield to flare (and never a kill). A person who fights
    // wears a suit as a captain does: its last blow gives the shield out, and nothing of a machine's death follows.
    const bag = target.kind === "TRAINING", suit = target.kind !== "ENEMY" && !bag;
    const person = target.kind === "ENEMY" && CONTENT.enemies[target.enemyId ?? ""]?.rig === "PERSON";
    if (!isTick(hit) && !bag) play((suit || person) && hit.defeated ? "shieldBreak" : "shieldHit", at, { seed: hit.eventId, to: from });
    if (suit) return;
    const look = shotOf(hit.abilityId), family = (look?.palette ?? familyOf(hit.sourceId)) as FamilyId, presentation = presentationOf(hit.abilityId);
    if (isTick(hit)) play("burning", at, { seed: hit.eventId, seconds: 0.9 });
    else {
      if (hit.crit) {
        play("impactCrit", at, { seed: hit.eventId, to: from, family });
      }
      // A shot's own impact (a charged shot's blast, a fist's POW), or the generic one where its trail does not land.
      if (look?.strike) play(look.strike, at, { seed: hit.eventId, to: from, family });
      else if (!hit.crit && !look?.lands) play("impact", at, { seed: hit.eventId, to: from, family });
      const kick = presentation?.kick;
      if (kick && (!kick.local || hit.sourceId === feel.localId()))
        cameraKick(kick.perSurge ? kick.metres * surgeSpent(hit.sourceId) : kick.metres, kick.ms);
      if (look?.burns) play("burning", at, { seed: hit.eventId, seconds: look.burns });
      // A hit from the target's rear 180° (the server's own test) flares its weak spot, for an ability that says so.
      if (presentation?.rear && source && !facingTarget(target.motion.position, target.motion.orientation, source.motion.position)) {
        play(presentation.rear, at, { seed: hit.eventId, to: from });
      }
    }
    if (hit.interrupted) {
      play("interruptShatter", { actorId: hit.targetId, anchor: "head" }, { seed: hit.eventId });
      hitStop(hit.targetId, FEEL.interruptStopMs);
    }
    if (hit.defeated) {
      if (!person) play("machineDeath", at, { seed: hit.eventId });
      hitStop(hit.targetId, FEEL.defeatStopMs);
    }
  }
  /** The launches whose hit has come (`impact`), the latest few: a shot without one met a target already down. */
  const hitShots = new Set<ActionId | EventId>();
  function shot(sourceId: string, targetId: string, abilityId: string, seed: ActionId | EventId, flight: number) {
    if (!actors.entity(sourceId) || !actors.entity(targetId)) return;
    feel.recoil(sourceId, targetId, abilityId);
    const look = shotOf(abilityId)!;
    const family = (look.palette ?? familyOf(sourceId)) as FamilyId, presentation = presentationOf(abilityId), first = firstRound(abilityId);
    const from = { actorId: sourceId, anchor: "muzzle" } as const, to = { actorId: targetId, anchor: "chest" } as const;
    // The first round leaves as the clip fires it (a raked burst swings out first: beats.ts `firstRound`).
    struckIn(first, () => {
      if (look.muzzle) play("muzzle", from, { seed, to, family, scale: look.muzzle });
      if (look.trail) play(look.trail, from, { seed, to, family, flight, scale: look.scale, burst: look.burst, ...(presentation?.power === "SURGE" ? { power: surgeSpent(sourceId) } : {}) });
    });
    // A shot whose target fell while it flew strikes the wreck: no hit comes for it, so it bursts there on its own (a
    // trail that lands bursts by itself).
    if (flight > 0 && !look.lands) struckIn(first + flight, () => {
      const wreck = actors.entity(targetId);
      if (!hitShots.has(seed) && (wreck?.defeated || wreck?.kind === "CORPSE")) play(look.strike ?? "impact", to, { seed, to: from, family });
    });
    audio.shot(abilityId, sourceId === feel.localId(), soundAt(sourceId, "muzzle"), soundAt(targetId, "center"), flight, seed, sourceId);
  }

  return {
    play,
    stop,
    hitStop,
    hitStopped: (actorId) => stops.has(actorId),
    cameraKick,
    kick() {
      let metres = 0;
      for (const { metres: peak, seconds, age } of kicks) {
        // Out in the first quarter, eased home over the rest.
        const t = age / seconds;
        metres += peak * (t < 0.25 ? Math.sin((t / 0.25) * Math.PI / 2) : 0.5 + 0.5 * Math.cos(((t - 0.25) / 0.75) * Math.PI));
      }
      return metres;
    },
    shot,
    launch({ actionId, sourceId, targetId, abilityId, flightMs }) {
      const source = actors.entity(sourceId), flight = flightMs / 1000;
      if (source?.kind !== "ENEMY") return shot(sourceId, targetId, abilityId, actionId, flight);
      // A machine's auto crossing the room: it swings, and its squirt or spatter leaves as the swing strikes.
      const auto = CONTENT.enemies[source.enemyId ?? ""]?.auto, look = auto?.verb === abilityId ? autoVerb(auto.verb)?.look : undefined;
      if (!look || !actors.entity(targetId)) return;
      feel.recoil(sourceId, targetId, abilityId);
      struckIn(strikeAt(source.enemyId, abilityId), () => play(look.trail, { actorId: sourceId, anchor: "muzzle" }, {
        seed: actionId, to: { actorId: targetId, anchor: "chest" }, family: "work", flight, ...(look.seconds ? { seconds: look.seconds } : {}),
      }));
    },
    impact(hit) {
      const target = actors.entity(hit.targetId), source = actors.entity(hit.sourceId);
      if (!target) return;
      if (hit.actionId) {
        hitShots.add(hit.actionId);
        if (hitShots.size > 64) hitShots.delete(hitShots.values().next().value!);
      }
      // The hit has landed (a shot's flight is the server's): it shows, and is heard, as its blow is struck (a machine's
      // swing at its strike, a player's first round as it leaves: beats.ts `strikeAt`), after the chain's jumps before it.
      const wait = chainWait(hit), strike = strikeAt(source?.enemyId, hit.abilityId), localId = feel.localId();
      // The machine that struck a suit swings; one whose auto crossed the room swung as it left (`launch`).
      const auto = source?.kind === "ENEMY" ? CONTENT.enemies[source.enemyId ?? ""]?.auto : undefined;
      if (target.kind !== "ENEMY" && source?.kind === "ENEMY" && !(auto?.verb === hit.abilityId && autoVerb(auto.verb)?.look)) feel.recoil(hit.sourceId, hit.targetId, hit.abilityId);
      // A jump of a chain is a bolt of its own from the enemy before it, struck after the jumps behind it.
      if (hit.chain) {
        const arc = hit.chain, thick = shotOf(hit.abilityId)?.scale;
        struckIn(strike + wait, () => play("lightning", { actorId: arc.from, anchor: "chest" }, {
          seed: hit.eventId, to: { actorId: hit.targetId, anchor: "chest" }, family: familyOf(hit.sourceId), ...(thick ? { scale: thick } : {}),
        }));
      }
      const struck = target.kind === "ENEMY" ? "machine" : target.kind === "TRAINING" ? "bag" : hit.targetId === localId ? "localPlayer" : "otherPlayer";
      const lands = hitLanding(hit, source);
      audio.hit(hit, struck, hit.sourceId === localId, soundAt(hit.targetId, "center"), lands);
      if (lands > 0) landings.push({ left: lands, hit });
      else land(hit);
    },
    used(sourceId, effect) {
      const entity = actors.entity(sourceId);
      if (effect.kind === "FOOD" || entity?.kind !== "PLAYER" || entity.defeated) return;
      const color = effect.kind === "TONIC" ? DOSE.TONIC : DOSE[effect.restores as keyof typeof DOSE] ?? SHIELD;
      struckIn(PERSON_SET.actions[USE_ACTIONS[effect.kind]]!.moment!, () => play("dose", { actorId: sourceId, anchor: "feet" }, { color }));
    },
    utility(sourceId, action, on) {
      const release = presentationOf(action.abilityId)?.release;
      if (!release || release.on !== on) return;
      const from = { actorId: sourceId, anchor: release.anchor } as const;
      if (!release.to) play(release.effect, from, { seed: action.actionId });
      else if (action.targetId) play(release.effect, from, {
        seed: action.actionId, to: { actorId: action.targetId, anchor: "chest" }, ...(release.palette ? { family: release.palette as FamilyId } : {}) });
    },
    phaseShift(sourceId, from, to) {
      play(TELEPORT_LOOK.effect, from);
      play(TELEPORT_LOOK.effect, to);
      audio.cue(TELEPORT_LOOK.cue, { at: to, why: `teleport ${sourceId}` });
    },
    attack(sourceId, action) {
      const shape = action.shape;
      if (!shape || !actors.entity(sourceId)) return;
      const [ox, oy, oz] = shape.origin, fx = Math.sin(shape.yaw), fz = Math.cos(shape.yaw);
      const ahead = (metres: number, lift = 0): Vec3 => [ox + fx * metres, oy + lift, oz + fz * metres];
      const look = telegraphVerb(action.abilityId)?.look;
      if (look === "flare")
        // The welder's torch flares where it strikes.
        play("impactCrit", { actorId: sourceId, anchor: "muzzle" }, { seed: action.actionId });
      else if (look === "lash" && shape.kind === "LINE")
        // The hoist's magnet lashes straight out in an arc of current.
        play("lightning", { actorId: sourceId, anchor: "muzzle" }, { seed: action.actionId, to: ahead(shape.length, 0.6), family: familyOf(sourceId) });
      else if (look === "shot") {
        // A gun's rounds leave its muzzle: one down a line, five fanned across a cone.
        const muzzle = { actorId: sourceId, anchor: "muzzle" } as const, reach = shape.kind === "LINE" ? shape.length : shape.kind === "CONE" ? shape.radius : 0;
        const arc = shape.kind === "CONE" ? shape.arcDegrees * Math.PI / 180 : 0, rounds = arc ? 5 : 1;
        play("muzzle", muzzle, { seed: action.actionId, to: ahead(reach, 1.2), family: "work", scale: 1.3 });
        for (let i = 0; i < rounds; i++) {
          const angle = shape.yaw + (rounds > 1 ? (i / (rounds - 1) - 0.5) * arc : 0);
          play("tracer", muzzle, { seed: `${action.actionId}:${i}`, to: [ox + Math.sin(angle) * reach, oy + 1.2, oz + Math.cos(angle) * reach], family: "work", flight: reach / 75 });
        }
      }
      else if (look === "blast") {
        // A launcher's round crosses to a line's far end, or to the middle of a circle lobbed onto a captain's ground,
        // and goes off there: one burst on a line, five across a circle.
        const at = ahead(shape.kind === "LINE" ? shape.length : 0, 0.5), spread = shape.kind === "CIRCLE" ? shape.radius * 0.55 : 0;
        play("rocket", { actorId: sourceId, anchor: "muzzle" }, { seed: action.actionId, to: at, family: "amber", flight: 0.12 });
        play("explosion", at, { seed: action.actionId, family: "amber" });
        for (let i = 0; spread && i < 4; i++) {
          const angle = shape.yaw + Math.PI / 4 + i * Math.PI / 2;
          play("explosion", [at[0] + Math.sin(angle) * spread, at[1], at[2] + Math.cos(angle) * spread], { seed: `${action.actionId}:${i}`, family: "amber" });
        }
      }
      else if (shape.kind === "LINE" && look === "lunge")
        play("lungeDust", ahead(shape.length), { seed: action.actionId });
      else if (look === "slam")
        // The forks crash down half the cone ahead.
        play("lungeDust", ahead(shape.kind === "CONE" ? shape.radius / 2 : 0), { seed: action.actionId });
      else if (shape.kind === "CIRCLE")
        // The ground slam throws dust all round: at its feet and in a ring across its reach.
        for (let i = 0; i <= 6; i++) {
          const angle = shape.yaw + i * Math.PI / 3, reach = i ? shape.radius * 0.6 : 0;
          play("lungeDust", [ox + Math.sin(angle) * reach, oy, oz + Math.cos(angle) * reach], { seed: `${action.actionId}:${i}` });
        }
      else if (shape.kind === "LINE")
        play("waterJet", { actorId: sourceId, anchor: "muzzle" }, { seed: action.actionId, to: ahead(shape.length, 0.25), seconds: 0.4 });
      else if (shape.kind === "CONE")
        play("sawArc", ahead(0, 0.35), { seed: action.actionId, to: ahead(1, 0.35), scale: shape.radius, arc: shape.arcDegrees });
    },
    statuses(id) {
      if (id === feel.localId()) {
        const surge = feel.surge();
        if (surge > 0) {
          surgeSeen.surge = surge;
          surgeSeen.at = performance.now();
        }
      }
      const statuses = actors.entity(id)?.statuses ?? [];
      let shown = shownStatuses.get(id);
      if (!shown && !statuses.length) return;
      shown ??= new Map();
      shownStatuses.set(id, shown);
      for (const status of statuses) {
        const look = statusEntry(status.id)?.look;
        if (!look || shown.get(status.id) === status.startAt) continue;
        if (shown.has(status.id)) stop(id, look.effect as EffectId);
        shown.set(status.id, status.startAt);
        const seed = `${status.id}:${status.startAt}`;
        play(look.effect as EffectId, { actorId: id, anchor: look.anchor }, { seed, seconds: (status.endsAt - status.startAt) / 1000 });
        // A status with a look on its caster (Blinding Burst's daze): the caster's muzzle flashes its colour and the light lands on the bearer's optics.
        if (look.caster) {
          const caster = actors.entity(status.sourceId), family = familyOf(status.sourceId);
          if (caster) {
            if (status.abilityId) feel.recoil(status.sourceId, id, status.abilityId);
            play("muzzle", { actorId: status.sourceId, anchor: "muzzle" }, { seed, to: { actorId: id, anchor: "head" }, color: look.caster.color, family, scale: look.caster.scale });
          }
          play(look.caster.bearerFlash as EffectId, { actorId: id, anchor: "head" }, { seed, family, ...(caster ? { to: { actorId: status.sourceId, anchor: "muzzle" } } : {}) });
        }
      }
      for (const statusId of shown.keys())
        if (!statuses.some(status => status.id === statusId)) {
          stop(id, statusEntry(statusId)!.look!.effect as EffectId);
          shown.delete(statusId);
        }
    },
    charging(id, seconds, channel) {
      const next = seconds === null ? undefined : channel ? "recharge" : "chargeOrb";
      const previous = charges.get(id);
      if (previous === next) return;
      if (previous) stop(id, previous);
      if (!next || seconds === null) {
        charges.delete(id);
        return;
      }
      charges.set(id, next);
      play(next, { actorId: id, anchor: "muzzle" }, { seed: actors.entity(id)?.cast?.actionId, seconds, family: familyOf(id) });
    },
    levelUp(id) {
      play("levelUp", { actorId: id, anchor: "feet" });
    },
    respawned(position, seed) {
      // The captain's own figure on the pad, if it is drawn there: it forms in the column, not only beside it.
      const id = feel.localId();
      play("beamIn", id && actors.anchor(id, "feet", v3()) ? { actorId: id, anchor: "feet" } : [position[0], position[1], position[2]], { seed });
      audio.cue("respawn", { seed, why: "RESPAWN", when: beamCrest(false) });
    },
    beamed(id, leaving) {
      const at = v3();
      if (!actors.anchor(id, "feet", at)) return;
      const mine = id === feel.localId();
      // A captain beamed away is gone from the world the next frame: the effect stands where they were, and the actors
      // dissolve the figure (Actors.remove). Everyone else's figure the effect itself forms or takes.
      play(leaving ? "beamOut" : "beamIn", leaving && !mine ? at : { actorId: id, anchor: "feet" }, { seed: `beam:${actors.entity(id)?.asOf ?? 0}` });
      // The shimmer's crest lands on the peak: the flash where the figure is whole or gone.
      audio.cue("warp_bloom", {
        ...(mine ? {} : { at, gainDb: OTHERS_DB }), when: beamCrest(leaving), why: `${leaving ? "BEAM_OUT" : "BEAM_IN"} ${id}`,
        ...(leaving && mine ? { key: `beam:${id}` } : {}),
      });
    },
    beamUndone(id) {
      for (const effect of [...live]) if (effect.actorId === id && effect.id === "beamOut") end(effect);
      actors.form(id, null);
      audio.stop(`beam:${id}`);
    },
    working(id, work) {
      // A new channel's beam replaces the last one's, should its end have gone unheard. A beam stopped goes at once: its
      // worker may already be walking off, and a beam left standing a moment would hang where their hand was.
      stop(id, "workBeam", 0);
      if (work) play("workBeam", { actorId: id, anchor: "palm" }, {
        seed: actors.entity(id)?.channel?.actionId, to: [work.to[0], work.to[1], work.to[2]], seconds: work.seconds, ...(work.face ? { face: work.face } : {}),
      });
    },
    update(dt) {
      step(dt);
      draw();
      particles.advance(held ? 0 : dt);
    },
    clear() {
      for (const effect of [...live]) end(effect);
      kicks.length = 0;
      stops.clear();
      charges.clear();
      shownStatuses.clear();
      landings.length = 0;
      strikes.length = 0;
      particles.clear();
      hitShots.clear();
    },
    trace: () => traced,
    hold(on) {
      held = on;
      holdFor = null;
    },
    holdAt(id, seconds) {
      holdFor = { id, seconds, after: performance.now() };
    },
  };
}
