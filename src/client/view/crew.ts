// The station crew on the engine: crew-stories.ts's schedule drawn as people and props. Each
// crew member is its own loadout of the person (actors.ts `figure`, build/person/catalog.ts CREW: its work gear in its own
// colours) acting on RIGS.PERSON (anim/person/crew.ts); each prop is drawn in code in the machines' paints
// (src/shared/machine-paint.ts; an in-memory pack, code-mesh.ts). They all follow the server clock. The crew are not
// entities: no nameplate, ring, pick or collision.
import { mat4, type Mat4, type Vec3 } from "../../engine/math";
import type { Pack } from "../../engine/pack";
import type { Instance } from "../../engine/world";
import type { Paint } from "../../shared/look";
import { MACHINE_HEIGHT_SHARE, MACHINE_LENS_RIM, MACHINE_LENSES, MACHINE_PAINTS, type MachineSwatch } from "../../shared/machine-paint";
import { WORLD_ID, ZONE_LAYOUTS } from "../../shared/world";
import { gait, lookToward } from "../anim/animator";
import type { Clip } from "../anim/clip";
import { PERSON_SET } from "../anim/person";
import { palm } from "../anim/person/acting";
import { carry, CREW_ACTS, grasp, PALM, squatLift, TEND_SECONDS, tool, WELD_SECONDS } from "../anim/person/crew";
import { frameOf, grip, PERSON_IK, type Side } from "../anim/person/ik";
import { plantPose } from "../anim/plant";
import { Mixer, Pose } from "../anim/pose";
import { aligning, cross, eulerAt, rotate, sub, unit, type Quat } from "../anim/quat";
import type { Actors, Figure } from "./actors";
import { boxGeometry, codePack, cylinderGeometry, mergeGeometries, transformGeometry, type CodeGeometry } from "./code-mesh";
import type { EffectsHook, ViewContext } from "./context";
import {
  actClock, actWeight, heldAt, loopTime, sampleTrack, STORIES, type Act, type Member, type Prop, type PropKind, type Story, type StoryId, type TrackSample,
} from "../../shared/crew-stories";
import { frustumPlanes, sphereInFrustum } from "./frustum";

/** The machine swatches the props paint, and the lenses: a cyan eye, and a lamp's warm glass. */
type Swatch = Extract<MachineSwatch, "chalk" | "graphite" | "ochre" | "terracotta" | "cyan" | "sage"> | "lens" | "lamp";
const SWATCH_PAINT: Readonly<Record<Swatch, Paint>> = {
  chalk: MACHINE_PAINTS.chalk, graphite: MACHINE_PAINTS.graphite, ochre: MACHINE_PAINTS.ochre, terracotta: MACHINE_PAINTS.terracotta,
  cyan: MACHINE_PAINTS.cyan, sage: MACHINE_PAINTS.sage, lens: MACHINE_LENSES.cyan, lamp: MACHINE_LENSES.ochre,
};

/** A code-drawn part in its prop's frame: its geometry, and the swatch it paints. */
interface Part { geometry: CodeGeometry; swatch: Swatch }
const box = (size: Vec3, at: Vec3, swatch: Swatch): Part => ({ geometry: boxGeometry(size, at), swatch });
/** A part moved by a rotation about x or z (radians) and then to `at`. */
const turned = (geometry: CodeGeometry, axis: "x" | "z", angle: number, at: Vec3) => transformGeometry(geometry,
  mat4.compose(mat4.create(), at, axis === "x" ? [Math.sin(angle / 2), 0, 0, Math.cos(angle / 2)] : [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], [1, 1, 1]));
const wheel = (radius: number, width: number, at: Vec3, swatch: Swatch = "graphite"): Part => ({
  geometry: turned(cylinderGeometry(radius, radius, width, 10), "z", Math.PI / 2, at), swatch,
});
/**
 * Parts merged into one geometry per swatch, in its paint, with the machines' UVs (build/machines paintUvs): value UVs
 * whose value rises with height (over the whole prop) and with a face's tilt up, across the paint's range; a lens's
 * disc coordinates on the face looking along +z (the prop's front).
 */
function paint(parts: readonly Part[]): { swatch: Swatch; paint: Paint; geometry: CodeGeometry }[] {
  const bounds = parts.map(({ geometry: { positions } }) => {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, positions[i + k]!);
      max[k] = Math.max(max[k]!, positions[i + k]!);
    }
    return { min, max };
  });
  const low = Math.min(...bounds.map(({ min }) => min[1])), high = Math.max(...bounds.map(({ max }) => max[1]));
  parts.forEach(({ geometry: { positions, normals, uvs }, swatch }, p) => {
    const { min, max } = bounds[p]!;
    for (let i = 0; i < positions.length / 3; i++) {
      const [x, y, z] = [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
      if (swatch === "lens" || swatch === "lamp") {
        const scale = MACHINE_LENS_RIM / (Math.max(max[0] - min[0], max[1] - min[1]) / 2);
        uvs[i * 2] = (x - (min[0] + max[0]) / 2) * scale;
        uvs[i * 2 + 1] = (y - (min[1] + max[1]) / 2) * scale;
        continue;
      }
      const [lo, hi] = MACHINE_PAINTS[swatch].range ?? [0, 1];
      const rise = (y - low) / (high - low), up = 0.5 + 0.5 * normals[i * 3 + 1]!;
      uvs[i * 2] = x + z;
      uvs[i * 2 + 1] = lo + (hi - lo) * Math.min(1, Math.max(0, MACHINE_HEIGHT_SHARE * rise + (1 - MACHINE_HEIGHT_SHARE) * up));
    }
  });
  const swatches = [...new Set(parts.map(part => part.swatch))];
  return swatches.map(swatch => ({
    swatch, paint: SWATCH_PAINT[swatch], geometry: mergeGeometries(parts.filter(part => part.swatch === swatch).map(part => part.geometry)),
  }));
}
/** A prop's meshes named `<part>:<swatch>`, one per swatch it paints. */
const meshes = (name: string, parts: readonly Part[]) => paint(parts).map(({ swatch, paint, geometry }) => ({ name: `${name}:${swatch}`, paint, geometry }));

type PropShapes = Record<PropKind, { body: Part[]; head?: Part[]; headAt?: Vec3; arm?: Part[]; armAt?: Vec3 }>;
/**
 * The props, chunky (ART: 1.2–1.5× real size) so each reads at gameplay distance. Each is its body and, where it
 * moves on its own, a head, and an arm where it works with one: the crate; the little maintenance drone, chalk with a
 * cyan eye on a mast that droops while it sleeps (nothing like a hostile's plate); the irrigation bot, a cyan tank on
 * wheels with an ochre nozzle and a carry handle; and Number Nine, the station's first garden robot, a sage bucket on
 * two wheels and a caster under a chalk rim, its maker's plate on its side, a warm work lamp on a stalk for a head and
 * a trowel on its one arm (older and rounder than every robot built since, and nothing like a hostile).
 */
const propShapes = (): PropShapes => ({
  crate: {
    body: [
      box([0.84, 0.56, 0.6], [0, 0, 0], "chalk"),
      ...[-1, 1].map(s => box([0.07, 0.6, 0.64], [s * 0.3, 0, 0], "ochre")),
      ...[-1, 1].map(s => box([0.04, 0.05, 0.34], [s * 0.44, 0.1, 0], "graphite")),
      box([0.5, 0.02, 0.2], [0, 0.285, 0], "terracotta"),
    ],
  },
  drone: {
    body: [
      box([0.44, 0.17, 0.52], [0, 0.16, 0], "chalk"),
      box([0.3, 0.05, 0.3], [0, 0.27, -0.04], "graphite"),
      ...[-1, 1].flatMap(sx => [-1, 1].map(sz => wheel(0.075, 0.06, [sx * 0.25, 0.075, sz * 0.17]))),
    ],
    head: [
      box([0.05, 0.16, 0.05], [0, 0.08, 0], "graphite"),
      box([0.22, 0.13, 0.16], [0, 0.2, 0], "chalk"),
      box([0.14, 0.09, 0.02], [0, 0.2, 0.085], "lens"),
      box([0.015, 0.16, 0.015], [0.07, 0.34, -0.04], "ochre"),
      box([0.04, 0.04, 0.04], [0.07, 0.42, -0.04], "terracotta"),
    ],
    headAt: [0, 0.28, 0.06],
  },
  irrigator: {
    body: [
      box([0.44, 0.1, 0.44], [0, 0.1, 0], "graphite"),
      { geometry: turned(cylinderGeometry(0.19, 0.2, 0.3, 12), "x", 0, [0, 0.3, 0]), swatch: "cyan" },
      box([0.34, 0.03, 0.05], [0, 0.49, 0], "chalk"),
      ...[-1, 1].map(s => box([0.03, 0.06, 0.05], [s * 0.16, 0.46, 0], "chalk")),
      ...[-1, 1].flatMap(sx => [-1, 1].map(sz => wheel(0.06, 0.05, [sx * 0.24, 0.06, sz * 0.15]))),
    ],
    head: [
      { geometry: turned(cylinderGeometry(0.03, 0.03, 0.26, 6), "x", Math.PI / 2, [0, 0, 0.13]), swatch: "ochre" },
      box([0.07, 0.07, 0.06], [0, 0, 0.28], "terracotta"),
      box([0.05, 0.03, 0.01], [0, 0, 0.31], "lens"),
    ],
    headAt: [0, 0.36, 0.14],
  },
  gardener: {
    body: [
      box([0.3, 0.06, 0.3], [0, 0.1, 0], "graphite"),
      ...[-1, 1].map(s => wheel(0.075, 0.05, [s * 0.17, 0.075, 0.02])),
      wheel(0.04, 0.03, [0, 0.04, -0.13]),
      { geometry: turned(cylinderGeometry(0.17, 0.15, 0.26, 16), "x", 0, [0, 0.28, 0]), swatch: "sage" },
      { geometry: turned(cylinderGeometry(0.178, 0.178, 0.035, 16), "x", 0, [0, 0.41, 0]), swatch: "chalk" },
      { geometry: turned(cylinderGeometry(0.15, 0.15, 0.01, 16), "x", 0, [0, 0.425, 0]), swatch: "graphite" },
      box([0.008, 0.06, 0.1], [-0.162, 0.27, 0], "ochre"),
    ],
    // An old work lamp on a stalk: an ochre enamel barrel in a graphite yoke, a chalk bezel round the warm glass in
    // front and a finned graphite cap behind, so it reads as a lamp from every side, not a ball.
    head: [
      box([0.035, 0.11, 0.035], [0, 0.055, 0], "graphite"),
      box([0.17, 0.02, 0.04], [0, 0.11, 0], "graphite"),
      ...[-1, 1].map(s => box([0.014, 0.08, 0.05], [s * 0.078, 0.15, 0], "graphite")),
      { geometry: turned(cylinderGeometry(0.066, 0.06, 0.13, 14), "x", Math.PI / 2, [0, 0.16, 0.01]), swatch: "ochre" },
      { geometry: turned(cylinderGeometry(0.074, 0.074, 0.016, 14), "x", Math.PI / 2, [0, 0.16, 0.08]), swatch: "chalk" },
      box([0.09, 0.09, 0.01], [0, 0.16, 0.091], "lamp"),
      { geometry: turned(cylinderGeometry(0.056, 0.056, 0.02, 14), "x", Math.PI / 2, [0, 0.16, -0.064]), swatch: "graphite" },
      ...[-1, 0, 1].map(k => box([0.1, 0.012, 0.016], [0, 0.16 + k * 0.03, -0.078], "graphite")),
      box([0.15, 0.014, 0.07], [0, 0.232, 0.05], "terracotta"),
    ],
    headAt: [0, 0.43, -0.05],
    arm: [
      box([0.03, 0.03, 0.17], [0, 0, 0.085], "graphite"),
      box([0.024, 0.13, 0.024], [0, -0.065, 0.17], "graphite"),
      box([0.02, 0.05, 0.02], [0, -0.14, 0.17], "ochre"),
      box([0.075, 0.008, 0.1], [0, -0.165, 0.21], "chalk"),
    ],
    armAt: [0.15, 0.34, 0.06],
  },
});
/** Each prop's size over the one drawn: the drone and the bots pushed up to read beside a person (ART: 1.2–1.5×). */
const PROP_SCALE: Readonly<Record<PropKind, number>> = { crate: 1, drone: 1.5, irrigator: 1.3, gardener: 1.4 };
/** The crate's centre above the floor at rest, and carried at the carriers' straight-armed reach. */
const CRATE = { rest: 0.28, carried: 0.92, stumble: { dip: 0.08, roll: 0.2 }, handles: { along: 0.44, up: 0.1, across: 0.17 } } as const;
/** The irrigation bot held at the chest, palms clamping the upper tank sides above its centre of mass. */
const IRRIGATOR = { carried: 0.62, handles: { across: 0.2, up: 0.42 } } as const;
/**
 * Number Nine at work: its trowel arm raised `rest` (radians, down positive) and digging between `dig` at `rate`
 * strokes a second, rocking `bob` metres on each; its lamp hung `sleep` forward asleep, swinging `look` either side
 * awake, and turned on a captain whose camera comes within `notice` metres of it, its lamp lifted `lift` toward them.
 */
const NINE = { rest: -0.35, dig: [0.05, 0.75], rate: 2.6, bob: 0.012, sleep: 0.7, look: 0.5, notice: 4, lift: -0.25 } as const;
/** Where Earth is pointed out through the north window: north-east and up, where its limb shows (Observation). */
const EARTH_SKY: Vec3 = (() => {
  const l = Math.hypot(0.62, 0.14, -0.78);
  return [0.62 / l, 0.14 / l, -0.78 / l];
})();
/** The rail's top tube ends at the fixture's authored height. The distant glazing cannot be reached over this barrier. */
const observation = ZONE_LAYOUTS[WORLD_ID]!.find(({ id }) => id === "OBSERVATION")!;
const observationRail = observation.props.find(({ id }) => id === "observation-rail")!;
const WINDOW = { railZ: observationRail.at[2], railY: observationRail.at[1] + observationRail.footprint[1] } as const;
/** The garden work surfaces: brace on the cap, work just inside the soil lip (props/planter.ts). */
const PLANTERS = ZONE_LAYOUTS[WORLD_ID]!.find(({ id }) => id === "GARDEN_TERRACE")!.props.filter(({ id }) => id.startsWith("garden-planter-east-"));
/**
 * The weld: the near/rear chassis seam the torch works (in the drone's frame), run along by `slide` either side of
 * `at`; the torch's nozzle, the centre of its front face in the torch's frame (its mount, the right hand's socket);
 * how close the nozzle must be to the seam for sparks (real contact only), and their size.
 */
const WELD = { at: [-0.08, 0.235, -0.26], slide: 0.03, nozzle: [0, 0.03, 0.19], contact: 0.015, scale: 0.32 } as const;
/** A crew member is posed only while a sphere this big round its middle is in view. */
const POSE_SPHERE = { lift: 1, radius: 1.6 } as const;
/**
 * The boom's near volume: a member whose body comes within `eye` metres of the eye, or within `boom` metres of the
 * line from the eye to what it looks at, fades out of the frame over `fade` seconds (its cover, and so its shadows and
 * what it carries with it) rather than filling a corner of it, and fades back in as it leaves.
 */
const CAMERA_CLEAR = { eye: 2.2, boom: 0.9, fade: 0.2 } as const;
/** The elbows' pull for a hand reaching out (the actor's frame): down and out to its own side. */
const POLE: Readonly<Record<Side, Vec3>> = { L: [0.75, -1, -0.25], R: [-0.75, -1, -0.25] };
const TAU = Math.PI * 2;

interface PropView {
  prop: Prop; story: Story;
  /** Its meshes' instances, one per swatch; its head's and its arm's (none when it has none). */
  body: Instance[]; head: Instance[]; arm: Instance[];
  /** Its world matrix (scaled), its head's and its arm's. */
  node: Mat4; headWorld: Mat4; armWorld: Mat4; sample: TrackSample;
}
interface Body {
  member: Member; story: Story; figure: Figure; sample: TrackSample;
  /** The stride's phase (whole cycles) through the loop, integrated once at its pace. */
  phase: Float64Array;
  pose: Pose; mixer: Mixer;
  /** The welder's torch, in its right fist: one instance per swatch, the first the one the fist grips. */
  torch?: Instance[];
  /** How much of it is drawn: 1, easing to 0 while it stands in the camera's near volume (CAMERA_CLEAR). */
  clear: number;
}

export interface Crew {
  /** Places and poses everyone for server time `serverNow` (ms), `dt` seconds on; only what the last frame's camera sees is posed. */
  update(serverNow: number, dt: number): void;
  /** The crew are station life: shown on the station only. */
  setVisible(visible: boolean): void;
}

/** `?dev`: the shot tools' hold on a story (`frontierDev.crew.hold`, as `game:crew-hub` does): it stands at that loop time. */
interface CrewDev {
  hold(story: StoryId | null, seconds?: number): void;
}

/** The stride's phase (whole cycles) through a member's loop, 25 to the second, shared by every crew built on the page. */
const stridePhases = new WeakMap<Member, Float64Array>();
function stridePhase(story: Story, member: Member): Float64Array {
  let phase = stridePhases.get(member);
  if (phase) return phase;
  // Integrate the varying walk/run cadence once. Seeking a story is identical to playing it from the start;
  // multiplying total distance by the current cadence would jump a whole stride whenever a runner stopped.
  phase = new Float64Array(Math.ceil(story.period * 25) + 1);
  const phaseStep = story.period / (phase.length - 1), moves: [Clip, number][] = [];
  let previous = 0;
  for (let i = 1; i < phase.length; i++) {
    const velocity = sampleTrack(member.track, i * phaseStep, story.period).velocity, speed = Math.hypot(...velocity);
    // Cycles a second: the ground speed over the blend's stride (every direction's cycles share their length).
    const stride = gait(PERSON_SET.locomotion, 0, speed, moves), rate = stride > 0 ? speed / stride : 0;
    phase[i] = phase[i - 1]! + (previous + rate) * 0.5 * phaseStep;
    previous = rate;
  }
  stridePhases.set(member, phase);
  return phase;
}

/** The props' geometry, one pack: a body and a head per kind, and the welders' torch, each one mesh per swatch; made once for the page. */
let propCache: { shapes: PropShapes; pack: Pack } | undefined;
function propGeometry() {
  if (propCache) return propCache;
  const shapes = propShapes();
  const pack = codePack("crew-props", [
    ...(Object.keys(shapes) as PropKind[]).map(kind => ({
      name: `crew:${kind}`,
      meshes: [...meshes("body", shapes[kind].body), ...meshes("head", shapes[kind].head ?? []), ...meshes("arm", shapes[kind].arm ?? [])],
    })),
    {
      // Held like a pistol: the handle down through the fist, the body along +z over it.
      name: "crew:torch",
      meshes: meshes("body", [
        box([0.032, 0.11, 0.036], [0, -0.03, -0.005], "graphite"),
        box([0.046, 0.05, 0.13], [0, WELD.nozzle[1], 0.07], "ochre"),
        box([0.024, 0.024, WELD.nozzle[2] - 0.135], [0, WELD.nozzle[1], (WELD.nozzle[2] + 0.135) / 2], "chalk"),
      ]),
    },
  ]);
  return propCache = { shapes, pack };
}

export function createCrew(ctx: ViewContext, actors: Pick<Actors, "figure">, effects: EffectsHook): Crew {
  const world = ctx.renderer.world;
  const { shapes, pack } = propGeometry();
  const handle = world.addPack(pack);
  /** Instances of a root's `<part>:<swatch>` meshes. */
  const place = (root: string, part: string, shadowOwner?: object): Instance[] => handle.roots.get(root)!.filter(mesh => mesh.name.startsWith(`${part}:`))
    .map(mesh => world.addInstance(mesh, mat4.create(), { dynamic: true, shadowOwner }));

  const props = new Map<string, PropView>();
  const bodies: Body[] = [];
  const empty: TrackSample = { at: [0, 0, 0], heading: 0, velocity: [0, 0], travelled: 0, lift: 0 };
  const moves: [Clip, number][] = [];
  for (const story of STORIES) {
    for (const prop of story.props) {
      props.set(prop.id, {
        prop, story, body: place(`crew:${prop.kind}`, "body"), head: place(`crew:${prop.kind}`, "head"), arm: place(`crew:${prop.kind}`, "arm"),
        node: mat4.create(), headWorld: mat4.create(), armWorld: mat4.create(), sample: empty,
      });
    }
    for (const member of story.members) {
      const phase = stridePhase(story, member);
      const figure = actors.figure(member.id);
      bodies.push({
        member, story, figure, sample: empty, phase,
        pose: new Pose("PERSON"), mixer: new Mixer("PERSON"), clear: 1,
        torch: member.acts.some(([, , act]) => act === "weld") ? place("crew:torch", "body", figure.shadowOwner) : undefined,
      });
    }
  }

  let pinned: { story: StoryId; seconds: number } | null = null;
  if ((typeof __FRONTIER_DEV__ === "undefined" || __FRONTIER_DEV__) && new URLSearchParams(location.search).has("dev")) {
    const host = window as unknown as { frontierDev?: { crew?: CrewDev } };
    (host.frontierDev ??= {}).crew = {
      hold(story, seconds = 0) {
        pinned = story && { story, seconds };
      },
    };
  }

  const planes = new Float32Array(20);
  const scratch = mat4.create(), inverse = mat4.create();
  const handles: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]];
  const sparkTicks = new Map<string, number>();
  let visible = true;

  /** Where a gaze or a hand aims: a prop or another crew member. */
  function where(id: string): Vec3 {
    const prop = props.get(id);
    if (prop) return [prop.node[12]!, prop.node[13]!, prop.node[14]!];
    const other = bodies.find(body => body.member.id === id)!;
    return [other.sample.at[0], other.sample.at[1] + 1.5, other.sample.at[2]];
  }
  /** World direction `v` in the member's own frame (its heading undone). */
  function turnToActor(sample: TrackSample, v: Readonly<Vec3>): Vec3 {
    const c = Math.cos(sample.heading), s = Math.sin(sample.heading);
    return [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c];
  }
  /** World point `point` in the member's own frame: where its IK reaches and its eyes look. */
  const toActor = (sample: TrackSample, point: Readonly<Vec3>): Vec3 => turnToActor(sample, sub(point, sample.at));
  /** A palm laid on world point `surface` from above (on a top, a rail): its socket over it, the fingers ahead. */
  function palmDown(pose: Pose, side: Side, sample: TrackSample, surface: Readonly<Vec3>, weight: number): void {
    const at = toActor(sample, surface);
    at[1] += PALM;
    grip(pose, side, { at, q: palm(side, [0, -1, 0], [0, 0, 1]), pole: POLE[side] }, weight);
  }

  /** Places a prop `t` seconds into its story's loop; `focus` is what the camera looks at (the captain it follows). */
  function placeProp(view: PropView, t: number, focus: Readonly<Vec3>) {
    const { prop, story } = view;
    const sample = view.sample = sampleTrack(prop.track, t, story.period);
    const stumble = actWeight(prop.acts, "stumble", t, story.period), awake = actWeight(prop.acts, "cheer", t, story.period);
    const patted = actWeight(prop.acts, "pat", t, story.period);
    const at: Vec3 = [...sample.at];
    let roll = 0;
    const head: Vec3 = [0, 0, 0];
    let arm = 0;
    if (prop.kind === "crate") {
      at[1] += CRATE.rest + (CRATE.carried - CRATE.rest) * sample.lift - CRATE.stumble.dip * stumble;
      roll = CRATE.stumble.roll * stumble * Math.sin(Math.PI * Math.min(1, stumble * 1.4));
    } else if (prop.kind === "drone") {
      // Asleep its mast droops forward; awake it stands, looks about and bobs; patted, it wriggles.
      at[1] += Math.abs(Math.sin(t * 7)) * 0.02 * awake * Math.min(1, Math.hypot(...sample.velocity)) + Math.sin(t * 3.2) * 0.008 * patted;
      head.splice(0, 3, 0.75 * (1 - awake) - 0.25 * patted, Math.sin(t * 1.3) * 0.6 * awake * (1 - patted), Math.sin(t * 3.2) * 0.08 * patted);
    } else if (prop.kind === "irrigator") {
      // Held, it rides at the carrier's chest; running away, its nozzle whips from side to side.
      at[1] += IRRIGATOR.carried * sample.lift + Math.abs(Math.sin(t * 16)) * 0.025 * awake;
      roll = Math.sin(t * 13) * 0.08 * awake;
      head.splice(0, 3, -0.3 * awake, Math.sin(t * 9) * 0.9 * awake
        + Math.sin(t / story.period * Math.PI * 2 * Math.round(story.period * 0.8 / (Math.PI * 2))) * 0.4 * (1 - awake), 0);
    } else if (prop.kind === "gardener") {
      // Asleep its lamp hangs; awake it looks about, and turns its lamp on a captain who comes close; digging, its
      // trowel strokes into the crate and it rocks with each stroke.
      const asleep = actWeight(prop.acts, "breathe", t, story.period), digging = actWeight(prop.acts, "tend", t, story.period);
      const stroke = 0.5 + 0.5 * Math.sin(t * NINE.rate * Math.PI * 2);
      at[1] += NINE.bob * stroke * digging;
      const dx = focus[0] - sample.at[0], dz = focus[2] - sample.at[2];
      const near = (1 - asleep) * (1 - Math.min(1, Math.max(0, (Math.hypot(dx, dz) - NINE.notice) / 1.5)));
      const toward = Math.atan2(Math.sin(Math.atan2(dx, dz) - sample.heading), Math.cos(Math.atan2(dx, dz) - sample.heading));
      const about = Math.sin(t * 0.7) * NINE.look * (1 - digging);
      head.splice(0, 3, NINE.sleep * asleep + NINE.lift * near + 0.3 * digging * (1 - near), about * (1 - near) + Math.max(-1.2, Math.min(1.2, toward)) * near, 0);
      arm = NINE.rest + (NINE.dig[0] + (NINE.dig[1] - NINE.dig[0]) * stroke - NINE.rest) * digging;
    }
    const scale = PROP_SCALE[prop.kind];
    mat4.compose(view.node, at, eulerAt([0, 0, 0, 1] as Quat, 0, 0, sample.heading, roll), [scale, scale, scale]);
    for (const part of view.body) { part.world.set(view.node); world.touch(part); }
    if (view.head.length) {
      mat4.compose(scratch, shapes[prop.kind].headAt!, eulerAt([0, 0, 0, 1] as Quat, 0, head[0], head[1], head[2]), [1, 1, 1]);
      mat4.multiply(view.headWorld, view.node, scratch);
      for (const part of view.head) { part.world.set(view.headWorld); world.touch(part); }
    }
    if (view.arm.length) {
      mat4.compose(scratch, shapes[prop.kind].armAt!, eulerAt([0, 0, 0, 1] as Quat, 0, arm, 0, 0), [1, 1, 1]);
      mat4.multiply(view.armWorld, view.node, scratch);
      for (const part of view.arm) { part.world.set(view.armWorld); world.touch(part); }
    }
  }

  /**
 * Poses a member `t` seconds into its story's loop; `clock` (server seconds) runs its idle and its acts' loops
 * without a seam at the loop's wrap.
 */
  function poseBody(body: Body, t: number, clock: number) {
    const { member, story, figure, pose, mixer } = body;
    const period = story.period;
    const sample = body.sample;
    const w = (act: Act) => actWeight(member.acts, act, t, period);
    const lead = (act: Act) => Math.max(w(act), actWeight(member.acts, act, t + 0.32, period));
    figure.place(sample.at, sample.heading);
    if (!sphereInFrustum(planes, sample.at[0], sample.at[1] + POSE_SPHERE.lift, sample.at[2], POSE_SPHERE.radius)) return;
    const heading = sample.heading, [vx, vz] = sample.velocity, speed = Math.hypot(vx, vz);
    const c = Math.cos(heading), s = Math.sin(heading);
    const phaseIndex = t / period * (body.phase.length - 1), phaseFrom = Math.floor(phaseIndex);
    const phase = body.phase[phaseFrom]! + (body.phase[Math.min(phaseFrom + 1, body.phase.length - 1)]! - body.phase[phaseFrom]!) * (phaseIndex - phaseFrom);
    const personal = clock + member.id.length * 1.7;

    // The walk: the idle giving way to the stride's clips by the ground speed, all on the loop's integrated phase.
    const { locomotion } = PERSON_SET;
    const share = Math.min(1, speed / locomotion.moving);
    const moving = share * share * (3 - 2 * share);
    pose.reset();
    mixer.begin().add(locomotion.idle, personal, 1 - moving);
    gait(locomotion, vx * c - vz * s, vx * s + vz * c, moves);
    for (const [clip, weight] of moves)
      mixer.add(clip, phase * clip.duration, weight * moving);
    mixer.apply(pose);

    // The acts' bodies over it: down to what the hands lift from the floor, then every act by its weight (a one-shot
    // from the start of its span, a loop on the member's clock), then the turns: the breath, the load, the grip.
    const holds = heldAt(member, t), held = holds ? props.get(holds) : undefined;
    const lift = held?.sample.lift ?? 0, hold = w("hold"), holding = lead("hold");
    mixer.begin().add(squatLift, personal, holding * (1 - lift));
    for (const [act, { clip, layer, lead: ahead, clock: span }] of Object.entries(CREW_ACTS))
      if (layer === "full") mixer.add(clip, span ? actClock(member.acts, act as Act, t, period) : personal, ahead ? lead(act as Act) : w(act as Act));
    mixer.apply(pose);
    mixer.additive(pose, PERSON_SET.breathe!, personal, 1);
    mixer.additive(pose, carry, 0, hold * lift);
    mixer.additive(pose, grasp, 0, holding);
    if (body.torch) mixer.additive(pose, tool, 0, 1);
    for (const [act, { clip, layer, lead: ahead }] of Object.entries(CREW_ACTS))
      if (layer === "additive") mixer.additive(pose, clip, personal, ahead ? lead(act as Act) : w(act as Act));

    // The gaze: the head turns (and the chest a little) toward what the member watches, or out to Earth.
    const lookingOut = Math.max(lead("point"), lead("glass"));
    const watch = member.gaze ? Math.max(lead("watch"), lead("weld"), lead("pat"), lead("wag")) : 0;
    if (lookingOut > 0) {
      const yaw = Math.atan2(EARTH_SKY[0], EARTH_SKY[2]) - heading;
      lookToward(pose, PERSON_SET.aim!, 0.55 * Math.atan2(Math.sin(yaw), Math.cos(yaw)), 0, lookingOut);
    } else if (watch > 0 && member.gaze) {
      const [x, y, z] = toActor(sample, where(member.gaze));
      lookToward(pose, PERSON_SET.aim!, Math.atan2(x, z), Math.atan2(y - 1.6, Math.hypot(x, z)), watch);
    }

    // The hands on what they hold and work, through their sockets: solved in the chest's final frame over the acts' arms.
    if (held && holding > 0.001) {
      const node = held.node;
      if (held.prop.kind === "crate") {
        // The handle bar across the end of the crate nearest this carrier, a fist over each end of it.
        mat4.invert(inverse, node);
        const end = mat4.transformPoint(inverse, [sample.at[0], node[13]!, sample.at[2]])[0] >= 0 ? 1 : -1;
        handles[0] = mat4.transformPoint(node, [end * CRATE.handles.along, CRATE.handles.up, CRATE.handles.across]);
        handles[1] = mat4.transformPoint(node, [end * CRATE.handles.along, CRATE.handles.up, -CRATE.handles.across]);
      } else {
        handles[0] = mat4.transformPoint(node, [IRRIGATOR.handles.across, IRRIGATOR.handles.up, 0]);
        handles[1] = mat4.transformPoint(node, [-IRRIGATOR.handles.across, IRRIGATOR.handles.up, 0]);
      }
      const [a, b] = handles.map(point => toActor(sample, point)) as [Vec3, Vec3];
      // The handle on the member's left (+x) takes the left hand.
      const goals: Record<Side, Vec3> = a[0] >= b[0] ? { L: a, R: b } : { L: b, R: a };
      for (const side of ["L", "R"] as const) {
        const at = goals[side], out = side === "L" ? 1 : -1;
        // A fist closed over the crate's bar from above; palms clamped on the bot's tank sides.
        if (held.prop.kind === "crate") at[1] += 0.02;
        else at[0] += PALM * out;
        const q = held.prop.kind === "crate" ? palm(side, [0, -1, 0.2], [0, -0.2, 1]) : palm(side, [-out, 0, 0], [0, 0.2, 1]);
        grip(pose, side, { at, q, pole: POLE[side] }, holding);
      }
    }
    const tend = w("tend"), weld = w("weld"), pat = w("pat");
    if (tend > 0.001) {
      // Bracing on the planter's cap with the left palm, the right hand working the soil just inside its lip in time
      // with the body's stroke (anim/person/crew.ts tend).
      const planter = PLANTERS.reduce((nearest, candidate) => Math.abs(candidate.at[2] - sample.at[2]) < Math.abs(nearest.at[2] - sample.at[2]) ? candidate : nearest);
      const edge = planter.at[0] - planter.footprint[0] / 2, cap = planter.at[1] + planter.footprint[1], dig = Math.sin(TAU * personal / TEND_SECONDS);
      palmDown(pose, "L", sample, [edge + 0.06, cap, sample.at[2] - 0.16], tend);
      const soil = toActor(sample, [edge + 0.17 + 0.04 * Math.max(0, dig), cap - 0.04 + 0.03 * Math.max(0, -dig), sample.at[2] + 0.14]);
      grip(pose, "R", { at: soil, q: palm("R", turnToActor(sample, [0.3, -1, 0]), turnToActor(sample, [1, -0.6, 0])), pole: POLE.R }, tend);
    }
    const drone = props.get("drone");
    if (weld > 0.001 && drone && body.torch) {
      // The torch's nozzle on the seam, running along it, the torch on the line from the shoulder (a straight wrist);
      // the left palm braced flat on the chassis's top plate.
      const seam = toActor(sample, mat4.transformPoint(drone.node, [WELD.at[0] + WELD.slide * Math.sin(TAU * personal / WELD_SECONDS), WELD.at[1], WELD.at[2]]));
      const aim = unit(sub(seam, frameOf(pose, "UpperArm.R").t)), up = unit(cross(cross(aim, [0, 1, 0]), aim));
      const q = aligning([0, 0, 1], [0, 1, 0], aim, up);
      grip(pose, "R", { at: sub(seam, rotate(q, WELD.nozzle)), q, pole: POLE.R }, weld);
      palmDown(pose, "L", sample, mat4.transformPoint(drone.node, [0.12, 0.295, -0.18]), weld);
    }
    if (pat > 0.001 && drone)
      palmDown(pose, "L", sample, mat4.transformPoint(drone.headWorld, [0, 0.265 + 0.03 * Math.max(0, Math.sin(t * 3.2)), 0]), pat);
    const pointing = lead("point"), glass = lead("glass"), rail = lead("rail");
    if (pointing > 0.001) {
      // The arm out straight along the line to Earth from the shoulder, the hand flat.
      const toEarth = turnToActor(sample, EARTH_SKY), shoulder = frameOf(pose, "UpperArm.R").t;
      const at: Vec3 = [shoulder[0] + toEarth[0] * 0.58, shoulder[1] + toEarth[1] * 0.58, shoulder[2] + toEarth[2] * 0.58];
      grip(pose, "R", { at, q: palm("R", [0.3, -1, 0], toEarth), pole: [-1, -0.3, -0.2] }, pointing);
    }
    // The glazing lies beyond the safety rail and an arm's reach: a raised palm frames the view and the other hand
    // bears weight on the real top tube. Never send an IK goal through the barrier to pretend to touch the pane.
    if (glass > 0.001) {
      grip(pose, "R", { at: [-0.22, 1.5, 0.36], q: palm("R", [0.15, 0.1, 1], [0.1, 1, 0]), pole: [-1, -0.6, -0.2] }, glass);
      palmDown(pose, "L", sample, [sample.at[0] - 0.24, WINDOW.railY, WINDOW.railZ], glass);
    }
    if (rail > 0.001) for (const side of ["L", "R"] as const) {
      // Along the rail (world x) to the hand's own side of the member.
      const left = turnToActor(sample, [1, 0, 0])[0] > 0 ? 1 : -1, out = side === "L" ? left : -left;
      palmDown(pose, side, sample, [sample.at[0] + 0.26 * out, WINDOW.railY, WINDOW.railZ], rail);
    }
    // The feet where the clips put them: the walk's pace was integrated to the stride, so a planted sole holds.
    plantPose(pose, PERSON_IK);
    figure.pose(pose);
  }

  /** Writes a member's figure and torch to the GPU (after its placement and any pose). */
  function commitBody(body: Body) {
    body.figure.update();
    if (body.torch) {
      const [grip, ...rest] = body.torch;
      body.figure.grip(grip!.world);
      for (const part of rest) part.world.set(grip!.world);
      for (const part of body.torch) world.touch(part);
    }
  }

  /** A member's cover, and its torch's, at `clear` (CAMERA_CLEAR). */
  function clearBody(body: Body, clear: number) {
    body.clear = clear;
    const cover = clear * clear * (3 - 2 * clear);
    body.figure.setCover(cover);
    if (body.torch) for (const part of body.torch) world.setCover(part, cover);
  }

  /** Whether the torch's nozzle (world) touches the seam anywhere along its run, within `contact` world metres. */
  function onSeam(drone: PropView, nozzle: Readonly<Vec3>): boolean {
    mat4.invert(inverse, drone.node);
    const [x, y, z] = mat4.transformPoint(inverse, nozzle);
    const along = Math.max(0, Math.abs(x - WELD.at[0]) - WELD.slide);
    return Math.hypot(along, y - WELD.at[1], z - WELD.at[2]) * PROP_SCALE.drone <= WELD.contact;
  }

  return {
    setVisible(on) {
      if (on === visible) return;
      visible = on;
      for (const view of props.values()) {
        for (const part of [...view.body, ...view.head, ...view.arm]) {
          world.setVisible(part, on);
          world.setCover(part, 1);
        }
      }
      for (const body of bodies) {
        clearBody(body, 1);
        body.figure.setVisible(on);
        if (body.torch) for (const part of body.torch) world.setVisible(part, on);
      }
    },
    update(serverNow, dt) {
      if (!visible) return;
      const camera = ctx.camera();
      frustumPlanes(camera.viewProj, planes);
      for (const story of STORIES) {
        const hold = pinned?.story === story.id ? pinned.seconds : null;
        const t = hold ?? loopTime(story, serverNow), clock = hold ?? serverNow / 1000;
        for (const view of props.values()) if (view.story === story) placeProp(view, t, camera.target);
        for (const body of bodies) if (body.story === story) body.sample = sampleTrack(body.member.track, t, story.period);
        for (const body of bodies) {
          if (body.story !== story) continue;
          const step = (inNearVolume(body.sample.at, camera.eye, camera.target) ? -dt : dt) / CAMERA_CLEAR.fade;
          const clear = Math.min(1, Math.max(0, body.clear + step));
          if (clear !== body.clear) clearBody(body, clear);
          if (!clear) continue;
          poseBody(body, t, clock);
          commitBody(body);
        }
        // What a member carries fades with it, or a crate would float there on its own: at its least clear carrier's.
        for (const view of props.values()) {
          if (view.story !== story) continue;
          let clear = 1;
          for (const body of bodies) if (body.story === story && heldAt(body.member, t) === view.prop.id) clear = Math.min(clear, body.clear);
          const cover = clear * clear * (3 - 2 * clear);
          for (const part of view.body) world.setCover(part, cover);
          for (const part of [...view.head, ...view.arm]) world.setCover(part, cover);
        }
        // The welds: a spray of sparks off the drone at each tick of a weld, while the drone is in view.
        const sparks = story.sparks, drone = sparks ? props.get(sparks.at) : undefined;
        if (sparks && drone) {
          const tick = Math.floor(t / sparks.every), last = sparkTicks.get(story.id);
          sparkTicks.set(story.id, tick);
          if (dt > 0 && last !== undefined && tick !== last
            && sphereInFrustum(planes, drone.node[12]!, drone.node[13]!, drone.node[14]!, POSE_SPHERE.radius)
            && sparks.spans.some(([from, to]) => t >= from && t < to)) {
            for (const body of bodies) {
              if (body.story !== story || !body.torch) continue;
              const nozzle = mat4.transformPoint(body.torch[0]!.world, WELD.nozzle);
              if (onSeam(drone, nozzle))
                effects.play("weld", nozzle, { seed: `${story.id}:${body.member.id}:${Math.floor(clock / sparks.every)}`, to: mat4.transformPoint(drone.node, [WELD.at[0], WELD.at[1] + 0.4, WELD.at[2] - 0.5]), scale: WELD.scale });
            }
          }
        }
      }
    },
  };
}

/** A member standing at `at` (feet) is in the camera's near volume, between `eye` and `target` (CAMERA_CLEAR). */
function inNearVolume(at: Readonly<Vec3>, eye: Readonly<Vec3>, target: Readonly<Vec3>): boolean {
  // The body as a vertical segment, feet to head: its closest height to the eye stands for it.
  const y = Math.max(at[1], Math.min(at[1] + 1.8, eye[1]));
  const dx = at[0] - eye[0], dy = y - eye[1], dz = at[2] - eye[2];
  if (dx * dx + dy * dy + dz * dz < CAMERA_CLEAR.eye * CAMERA_CLEAR.eye) return true;
  const lx = target[0] - eye[0], ly = target[1] - eye[1], lz = target[2] - eye[2];
  const length2 = lx * lx + ly * ly + lz * lz || 1;
  // Up to the player's near side only: a member beside the player is in the shot, not in the way.
  const u = Math.max(0, Math.min(0.8, (dx * lx + dy * ly + dz * lz) / length2));
  const ox = dx - lx * u, oz = dz - lz * u;
  // Across the line, on the floor plan: anyone standing between the eye and the player.
  return ox * ox + oz * oz < CAMERA_CLEAR.boom * CAMERA_CLEAR.boom;
}
