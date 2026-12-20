// The person's animation set (RIGS.PERSON): the player character's motion. Its weapon stances and their gestures are the weapon
// model files' (build/weapons/<type>.ts `person`, found by discovery: weapon-people.ts), keyed by the weapon type's id.
import type { WeaponPerson, WeaponPersonFn } from "../../../../build/weapons/kit/model";
import type { AnimationSet, Stance } from "../animator";
import type { Clip } from "../clip";
import { solveInteract } from "./abilities";
import { ACTION_CLIPS, PERSON_ACTIONS } from "./actions";
import { AIR, AIR_ACTIONS, AIR_CLIPS } from "./air";
import { CONTACT_STANCES } from "./contacts";
import { CREW_CLIPS } from "./crew";
import { DIRECTION_CLIPS, GAIT_FIELD } from "./directions";
import { EMOTE_ACTIONS, EMOTE_CLIPS } from "./emotes";
import { budgetAim, PERSON_IK } from "./ik";
import * as PERSON_KIT from "./kit";
import { breathe, idle, run, walk } from "./locomotion";
import { BANK, turn, TURN_CLIPS } from "./turns";
import { WEAPON_PEOPLE } from "./weapon-people";

/** Every weapon's stance and gestures, authored with the person's toolkit, by weapon type id. */
export function weaponPeople(people: Readonly<Record<string, WeaponPersonFn>>): Readonly<Record<string, WeaponPerson>> {
  return Object.fromEntries(Object.entries(people).map(([id, person]) => [id, person(PERSON_KIT)]));
}
/** The person's set with `people`'s weapons: one stance each, keyed by weapon type id. */
export function personSet(made: Readonly<Record<string, WeaponPerson>>): AnimationSet {
  const stances: Record<string, Stance> = Object.fromEntries(Object.entries(made).map(([id, { stance }]) => [id, stance]));
  return {
    id: "person", rig: "PERSON",
    locomotion: { idle, cycles: GAIT_FIELD, turn, moving: 0.75, rest: [5, 10] },
    breathe, bank: BANK, air: AIR,
    stances: { ...stances, ...CONTACT_STANCES },
    actions: { ...PERSON_ACTIONS, ...Object.assign({}, ...Object.values(made).map(({ actions }) => actions)), ...AIR_ACTIONS, ...EMOTE_ACTIONS },
    // Travel is sampled in the aiming body's frame; the residual look shares one hip-relative torso budget.
    aim: {
      yaw: { Spine: 0.3, Chest: 0.5, Neck: 0.1, Head: 0.1 },
      pitch: { Spine: 0.25, Chest: 0.55, Neck: 0.1, Head: 0.1 },
      limits: [1.2, 0.8], bodyYaw: 35 * Math.PI / 180, solve: budgetAim,
      // A contact turns its head to whoever talks to it or comes near (view/actors.ts CONTACT_GLANCE), about as far as a neck turns, and keeps its seat or stance.
      look: { yaw: { Neck: 0.45, Head: 0.55 }, pitch: { Neck: 0.4, Head: 0.6 }, limits: [1.2, 0.5] },
    },
    ik: PERSON_IK,
    interact: solveInteract,
  };
}
/** Every clip of the weapons' stances (their states, charges and shots) and gestures, once each. */
export function weaponClips(made: Readonly<Record<string, WeaponPerson>>): Clip[] {
  const clips = Object.values(made).flatMap(({ stance, actions }) => [
    stance.idle, stance.aim, stance.charge, stance.stand, stance.additive, ...Object.values(stance.charges ?? {}), ...Object.values(stance.fire ?? {}),
    ...Object.values(actions ?? {}).map(action => action.clip),
  ]);
  return [...new Set(clips.filter((clip): clip is Clip => !!clip))];
}

const MADE = weaponPeople(WEAPON_PEOPLE);
export const PERSON_SET: AnimationSet = personSet(MADE);

export const PERSON_CLIPS: readonly Clip[] = [
  idle, breathe, walk, run, ...weaponClips(MADE), ...ACTION_CLIPS, ...DIRECTION_CLIPS, ...TURN_CLIPS, ...AIR_CLIPS,
  ...CREW_CLIPS, ...EMOTE_CLIPS, ...Object.values(CONTACT_STANCES).map(stance => stance.idle!),
];
