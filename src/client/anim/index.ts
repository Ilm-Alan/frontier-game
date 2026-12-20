// Animation: keyframed clips on the rigs of
// src/shared/rigs.ts, played by a layered animator. The person's set (anim/person) serves every person: players, contacts,
// the crew and the people who fight; each machine plays its own.
import type { Enemy } from "../../shared/content";
import type { RigKind } from "../../shared/rigs";
import type { AnimationSet } from "./animator";
import type { Clip } from "./clip";
import { PERSON_CLIPS, PERSON_SET } from "./person";
import { MACHINE_SHAPES } from "../../shared/machine-models";
import { MACHINE_CLIPS } from "./machine-clips";
import type { MachineClipsOf, MachineShape } from "../../../build/machines/kit/model";
import * as CLIP_KIT from "./machines/kit";
import { animationSet } from "./machines/common";

export { PERSON_SET };

/**
 * The animation set of each machine model (the file of the enemy it is built for, build/machines/<enemy>.ts), by that
 * enemy's id; an `Enemy.model` reuses one. Each is the model's authored clips with the ground support keyed at its scale.
 */
export function machineSets(shapes: Readonly<Record<string, MachineShape>>, clips: Readonly<Record<string, MachineClipsOf>>): Readonly<Record<string, AnimationSet>> {
  return Object.fromEntries(Object.entries(shapes).map(([id, { rig, scale }]) =>
    [id, animationSet(id.toLowerCase().replaceAll("_", "-"), scale, rig, clips[id]!(CLIP_KIT))]));
}
export const MODEL_SETS: Readonly<Record<string, AnimationSet>> = machineSets(MACHINE_SHAPES, MACHINE_CLIPS);
/** The set an enemy plays: its machine model's, or the person's for a person who fights. */
export const enemySet = (enemy: Pick<Enemy, "id" | "model" | "rig">): AnimationSet | undefined =>
  enemy.rig === "PERSON" ? PERSON_SET : MODEL_SETS[enemy.model ?? enemy.id];

/** Every clip a set plays. */
export function setClips(set: AnimationSet): Clip[] {
  return [
    set.locomotion.idle, ...set.locomotion.cycles.flatMap(clips => clips ?? []),
    ...(set.locomotion.turn ? [set.locomotion.turn.left, set.locomotion.turn.right] : []),
    ...Object.values(set.stances).flatMap(stance => [stance.idle, stance.aim, stance.charge, ...Object.values(stance.charges ?? {}), stance.additive, ...Object.values(stance.fire ?? {})]),
    ...Object.values(set.actions).map(action => action.clip), ...(set.spins ?? []).map(spin => spin.clip),
    ...Object.values(set.swings ?? {}).flat(),
  ].filter((clip): clip is Clip => !!clip);
}
const ALL: readonly Clip[] = [...new Set([...PERSON_CLIPS, ...Object.values(MODEL_SETS).flatMap(setClips)])];
/** Every clip by id. */
export const CLIPS: ReadonlyMap<string, Clip> = new Map(ALL.map(clip => [clip.id, clip]));
/** Clips that play over the upper body only: stances' states and upper actions. */
const upper = new Set<Clip>([PERSON_SET, ...Object.values(MODEL_SETS)].flatMap(set => [
  ...Object.values(set.stances).flatMap(stance => [stance.idle, stance.aim, stance.charge, ...Object.values(stance.charges ?? {}), ...Object.values(stance.fire ?? {})]),
  ...Object.values(set.actions).filter(action => action.layer === "upper").map(action => action.clip),
].filter((clip): clip is Clip => !!clip)));

/** Every clip, for review: which rig it plays on, how long it runs, whether it loops, and the layer it plays in. */
export const CLIP_LIST: readonly { id: string; rig: RigKind; duration: number; loop: boolean; layer: "base" | "upper" | "additive" }[] = ALL.map(clip => ({
  id: clip.id, rig: clip.rig, duration: clip.duration, loop: clip.loop,
  layer: clip.additive ? "additive" : upper.has(clip) ? "upper" : "base",
}));
