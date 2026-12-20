import { describe, expect, test } from "bun:test";
import { mat4, quat, vec3, type Mat4, type Quat, type Vec3 } from "../../src/engine/math";
import type { Pack } from "../../src/engine/pack";
import type { Instance, InstanceOptions, MeshHandle, PackHandle } from "../../src/engine/world";
import type { Actors, Figure } from "../../src/client/view/actors";
import type { EffectsHook, ViewContext } from "../../src/client/view/context";
import { createCrew, type Crew } from "../../src/client/view/crew";
import { type Key, loopTime, Path, sampleTrack, STORIES, type Story, type Track, YARD_DRONE } from "../../src/shared/crew-stories";
import { PALM } from "../../src/client/anim/person/crew";
import { frameOf } from "../../src/client/anim/person/ik";
import { Pose } from "../../src/client/anim/pose";
import { WORLD_ID, ZONE_LAYOUTS } from "../../src/shared/world";

/** The hub zone's rooms and links. */
const STATION_LAYOUTS = ZONE_LAYOUTS[WORLD_ID]!;

describe("station crew schedules", () => {
  const period = 12;
  const path = new Path([0, 0], 0).hold(1).go([[0, 4]], 1).hold(6).go([[0, 0]], 1).hold(period);
  const track: Track = { path: path.keys };

  test("server time picks the same loop moment across positive and negative periods", () => {
    const story: Story = { id: "arrivals", period, members: [], props: [], view: { eye: [0, 0, 0], target: [0, 0, 1] } };
    expect(loopTime(story, 3000)).toBe(3);
    expect(loopTime(story, 3000 + period * 1000 * 7)).toBe(3);
    expect(loopTime(story, 3000 - period * 1000)).toBe(3);
    expect(sampleTrack(track, 3, period)).toEqual(sampleTrack(track, 3 + period, period));
    expect(sampleTrack(track, -.1, period)).toEqual(sampleTrack(track, period - .1, period));
  });

  /** Every authored crew and drone path with the loop it plays in, named for the fault. */
  const authored = () => {
    const paths: { name: string; keys: readonly Key[]; period: number }[] = [];
    const add = (name: string, track: Track, period: number) => {
      while ("beside" in track) track = track.beside;
      paths.push({ name, keys: track.path, period });
    };
    for (const story of STORIES) for (const body of [...story.members, ...story.props]) add(`${story.id}/${body.id}`, body.track, story.period);
    add("yard drone", YARD_DRONE.track, YARD_DRONE.period);
    return paths;
  };

  test("every authored path runs forward and ends where it began at its loop's end", () => {
    const faults = authored().flatMap(({ name, keys, period }) => {
      const out: string[] = [];
      keys.forEach((key, i) => {
        const before = keys[i - 1];
        if (before && (key.t < before.t || key.t === before.t && Math.hypot(key.at[0] - before.at[0], key.at[1] - before.at[1]) > 1e-6))
          out.push(`${name}: key at ${key.t} s to ${key.at.join(", ")} comes no later than ${before.t} s`);
      });
      const first = keys[0]!, end = keys[keys.length - 1]!;
      if (Math.abs(end.t - period) > 1e-6 || end.at[0] !== first.at[0] || end.at[1] !== first.at[1] || end.y !== first.y)
        out.push(`${name}: ends at ${end.t} s at ${end.at.join(", ")}, not at its loop's end (${period} s) where it began`);
      return out;
    });
    expect(faults).toEqual([]);
  });

  test("the runner's rounded turns never overlap into a step backward", () => {
    const keys = authored().find(({ name }) => name === "hub/sprinter")!.keys, faults: string[] = [];
    for (let i = 2; i < keys.length; i++) {
      const a = keys[i - 2]!.at, b = keys[i - 1]!.at, c = keys[i]!.at;
      const ux = b[0] - a[0], uz = b[1] - a[1], wx = c[0] - b[0], wz = c[1] - b[1];
      const lu = Math.hypot(ux, uz), lw = Math.hypot(wx, wz);
      if (lu > 0 && lw > 0 && (ux * wx + uz * wz) / (lu * lw) < -0.99) faults.push(`hub/sprinter: turns overlap at ${b.join(", ")}`);
    }
    expect(faults).toEqual([]);
  });
});

/** A bone's rigid frame in the figure's own space: its rotation, then its origin. */
interface Frame { q: Quat; t: Vec3 }
const point = (frame: Frame, p: Readonly<Vec3>): Vec3 => vec3.add(frame.t, quat.rotate(frame.q, p));

/** A crew member on the person's rig, its bones placed by the person's forward kinematics. */
interface TestFigure extends Figure {
  visible: boolean;
  /** A point in a bone's space, in world space, as of the last `update`. */
  at(bone: string, p: Readonly<Vec3>): Vec3;
}
function testFigure(): TestFigure {
  const root = mat4.create(), posed = new Pose("PERSON"), pose = new Pose("PERSON");
  const figure: TestFigure = {
    root, shadowOwner: {}, visible: true,
    place(at, heading) { mat4.compose(root, at, quat.yaw(heading), [1, 1, 1]); },
    pose(next) { posed.copy(next); },
    update() { pose.copy(posed); },
    grip(out) {
      const grip = frameOf(pose, "Socket.Hand.R");
      return mat4.multiply(out, root, mat4.compose(mat4.create(), grip.t, grip.q, [1, 1, 1]));
    },
    at: (bone, p) => mat4.transformPoint(root, point(frameOf(pose, bone), p)),
    setVisible(on) { figure.visible = on; },
    setCover() {},
    dispose() {},
  };
  return figure;
}

/** The crew on a stand-in engine, and what a test reads back from it. */
interface Stage {
  crew: Crew; figures: TestFigure[];
  instances: Instance[]; packs: Map<MeshHandle, { pack: Pack; root: string }>;
}
/**
 * Runs `body` on the crew over a world that keeps its instances, a camera not drawn yet (a zero view × projection
 * culls nothing, so every member is posed) whose eye stands far off, clear of everyone (none fades for crowding
 * it), and test figures; `location` set, as a page has it.
 */
function run(body: (stage: Stage) => void) {
  const priorLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { value: new URL("http://crew-test/"), configurable: true });
  try {
    const packs = new Map<MeshHandle, { pack: Pack; root: string }>(), instances: Instance[] = [];
    const world = {
      addPack(pack: Pack): PackHandle {
        const roots = new Map(pack.json.roots.map(root => [root.name, root.meshes.map((source): MeshHandle => {
          const mesh: MeshHandle = {
            name: source.name, material: source.material, paint: pack.json.materials[source.material]!, source,
            clusterOffset: source.clusterOffset, clusterCount: source.clusterCount, triangleCount: source.triangleCount,
            boundsMin: source.boundsMin, boundsMax: source.boundsMax, vertexOffset: source.vertexOffset, vertexCount: source.vertexCount,
          };
          packs.set(mesh, { pack, root: root.name });
          return mesh;
        })]));
        return { pack, roots, triangleBase: 0 };
      },
      addInstance(mesh: MeshHandle, at: Mat4, options: InstanceOptions = {}): Instance {
        const instance: Instance = {
          index: instances.length, mesh, world: new Float32Array(at), tint: new Float32Array(12), paint: new Float32Array(3), glow: new Float32Array(3),
          visible: true, cover: 1,
          castsShadow: options.castsShadow ?? true, dynamic: options.dynamic ?? false, standing: false, baked: false,
        };
        instances.push(instance);
        return instance;
      },
      touch() {},
      setVisible(instance: Instance, visible: boolean) { instance.visible = visible; },
      setCover(instance: Instance, cover: number) { instance.cover = cover; },
    };
    const ctx = { renderer: { world }, camera: () => ({ viewProj: new Float32Array(16), eye: [0, 50, 500], target: [0, 50, 499] }) } as unknown as ViewContext;
    const figures: TestFigure[] = [];
    const actors: Pick<Actors, "figure"> = {
      figure() {
        const figure = testFigure();
        figures.push(figure);
        return figure;
      },
    };
    const effects: EffectsHook = { play() {}, cameraKick() {} };
    body({ crew: createCrew(ctx, actors, effects), figures, instances, packs });
  } finally {
    if (priorLocation) Object.defineProperty(globalThis, "location", priorLocation);
    else Reflect.deleteProperty(globalThis, "location");
  }
}

/** The palm's surface on a hand, in its socket's frame: the left palm faces the socket's −x, the right's +x. */
const PALMS = { L: [-PALM, 0, 0], R: [PALM, 0, 0] } as const satisfies Record<string, Vec3>;
/** A loop time halfway through member `id`'s first span of `act` in story `storyId`. */
function during(storyId: string, id: string, act: string): number {
  const member = STORIES.find(story => story.id === storyId)!.members.find(candidate => candidate.id === id)!;
  const [from, to] = member.acts.find(([, , name]) => name === act)!;
  return (from + to) / 2;
}

test("hands land on what they carry and lean on: the crate's bar, the rail's top tube, the planter's cap", () => run(({ crew, figures, instances, packs }) => {
  const figureOf = new Map(STORIES.flatMap(story => story.members).map((member, i) => [member.id, figures[i]!]));
  const at = (t: number) => crew.update(t * 1000, 0.016);

  // Carrying a crate (lifted, walking): each fist over its end's bar, across the end face, 0.1 m up.
  at(during("arrivals", "arrivals-lead", "hold"));
  const crate = instances.find(instance => packs.get(instance.mesh)!.root === "crew:crate")!;
  const toCrate = mat4.invert(mat4.create(), crate.world);
  for (const id of ["arrivals-lead", "arrivals-tail"]) for (const side of ["L", "R"] as const) {
    const [x, y, z] = mat4.transformPoint(toCrate, figureOf.get(id)!.at(`Socket.Hand.${side}`, [0, 0, 0]));
    expect({ id, side, onBar: Math.abs(Math.abs(x) - 0.44) < 0.03 && Math.abs(y - 0.12) < 0.03 && Math.abs(z) < 0.2 }).toEqual({ id, side, onBar: true });
  }

  // Leaning on the observation rail: both palms on its top tube.
  const rail = STATION_LAYOUTS.find(({ id }) => id === "OBSERVATION")!.props.find(({ id }) => id === "observation-rail")!;
  const top = rail.at[1] + rail.footprint[1];
  at((during("observation", "pointer", "rail") + during("observation", "watcher", "rail")) / 2);
  for (const id of ["pointer", "watcher"]) for (const side of ["L", "R"] as const) {
    const [, y, z] = figureOf.get(id)!.at(`Socket.Hand.${side}`, PALMS[side]);
    expect({ id, side, y: Math.abs(y - top) < 0.015, z: Math.abs(z - rail.at[2]) < 0.03 }).toEqual({ id, side, y: true, z: true });
  }

  // Tending: the left palm braced on the planter's cap.
  at(during("garden", "gardener", "tend"));
  const palm = figureOf.get("gardener")!.at("Socket.Hand.L", PALMS.L);
  const planter = STATION_LAYOUTS.find(({ id }) => id === "GARDEN_TERRACE")!.props.filter(({ id }) => id.startsWith("garden-planter-east-"))
    .reduce((nearest, candidate) => Math.abs(candidate.at[2] - palm[2]) < Math.abs(nearest.at[2] - palm[2]) ? candidate : nearest);
  expect(Math.abs(palm[1] - (planter.at[1] + planter.footprint[1]))).toBeLessThan(0.015);
}));

