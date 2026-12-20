// The shape of a machine model file, build/machines/<enemy>.ts (the enemy's id, lower case, dashes for underscores): everything
// a ground enemy needs beyond its content record, as five named exports. The rules and the animation registry read `rig` and
// `scale`; only the client and the tools call `clips`; only the build and the clearance gate read `geometry` and `contacts`
// (tools/lib/discovered.ts imports each group into the module that needs it).
//
// The exports are separate so the client bundle shakes the geometry out: a bundler drops an unused named export but keeps every
// property of an object literal. A model file holds no runtime import of either toolkit: each is the argument of the function
// that needs it. So the client bundle never carries the geometry generator (manifold's WASM), and the server and every
// worker load all models just for their scale.
import type { RigKind } from "../../../src/shared/rigs";
import type { Vec3 } from "../../core/types";
import type * as GeometryToolkit from "./geometry";
import type { MachinePart } from "./geometry";
import type * as ClipToolkit from "../../../src/client/anim/machines/kit";
import type { MachineClips } from "../../../src/client/anim/machines/common";

export type MachineRig = Exclude<RigKind, "PERSON">;
export type GeometryKit = typeof GeometryToolkit;
export type ClipKit = typeof ClipToolkit;

/** `rig`: the skeleton it is built on (src/shared/rigs.ts); the enemy's `rig` must name it. `scale`: its uniform scale (below). */
export interface MachineShape {
  rig: MachineRig;
  /**
   * Its uniform scale: the geometry, bone offsets and anchors all scale, and so does its body (MACHINE_BODY_RADIUS) and the
   * clips' ground support.
   */
  scale: number;
}

export interface MachineGeometry {
  parts(rng: () => number): MachinePart[];
  /** Rest-pose positions (before `scale`) carried by the named bones. */
  anchors: { muzzle: { bone: string; at: Vec3 }; head: { bone: string; at: Vec3 } };
}

/** Part pairs that touch by design (a joint's ball in its socket, a tyre under its fender; empty for none), for the clearance gate. */
export type MachineContacts = readonly (readonly [string, string])[];

/** Its parts and anchors; called at build time only. */
export type MachineGeometryOf = (kit: GeometryKit) => MachineGeometry;

/**
 * Its authored clips: idle, gaits, a windup and a release for each telegraphed verb it uses (and a dash for one that
 * dashes), swings for its auto's verb, flinches and death. Ground support is keyed to `scale` when the set is made.
 */
export type MachineClipsOf = (kit: ClipKit) => MachineClips;

/** What the build reads of a model file: its geometry, and the contacts that go with it. */
export interface MachineBuild {
  geometry: MachineGeometryOf;
  contacts: MachineContacts;
}

/** A model file's whole, as the build and the gates read it. */
export type MachineModel = MachineShape & MachineBuild;
