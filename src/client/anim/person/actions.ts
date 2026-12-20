// The person's set actions (AnimationSet `actions`, played by name: view/actors.ts and the Animator's hit, kill, revive
// and loop): the gestures abilities share, the hit reactions, and the defeat and return. A weapon's own gestures (a channel's
// legs, a launcher's self casts) are its model file's (build/weapons/), merged in by the set (person/index.ts).
import type { Action } from "../animator";
import type { Clip } from "../clip";
import { interact, MOMENT, overclock, redline, sip, use } from "./abilities";
import { death, deathLeft, respawn, revive, reviveLeft } from "./defeat";
import { getUp, hitBack, hitFront, hitLeft, hitRight, knockdown, stagger } from "./reactions";

export const PERSON_ACTIONS: Readonly<Record<string, Action>> = {
  // Stationary full-body channels; loop(name, false) fades out directly, with no release action or held end pose.
  interact: { clip: interact, layer: "full", fade: 0.2 },
  // Over the stride: buffs, the suit-tech press and the food sip.
  overclock: { clip: overclock, layer: "upper", fade: 0.1, moment: MOMENT.overclock },
  redline: { clip: redline, layer: "additive", moment: MOMENT.redline },
  use: { clip: use, layer: "upper", fade: 0.1, moment: MOMENT.use },
  sip: { clip: sip, layer: "upper", fade: 0.1, moment: MOMENT.sip },
  // A flinch from the front (the Animator mirrors every other one), and from the other sides when the blow's is known.
  hit: { clip: hitFront, layer: "additive" },
  "hit:back": { clip: hitBack, layer: "additive" },
  "hit:left": { clip: hitLeft, layer: "additive" },
  "hit:right": { clip: hitRight, layer: "additive" },
  stagger: { clip: stagger, layer: "full", fade: 0.08 },
  // Down until "get-up" (or the defeat) takes over.
  knockdown: { clip: knockdown, layer: "full", hold: true, override: true, fade: 0.06 },
  "get-up": { clip: getUp, layer: "full", override: true, fade: 0.05 },
  death: { clip: death, layer: "full", hold: true, override: true, fade: 0.1 },
  "death:left": { clip: deathLeft, layer: "full", hold: true, override: true, fade: 0.1 },
  revive: { clip: revive, layer: "full", override: true, fade: 0.05 },
  "revive:left": { clip: reviveLeft, layer: "full", override: true, fade: 0.05 },
  // A cut, under the transporter's column (view/effects.ts): played on the respawn and on an arrival by the transporter.
  respawn: { clip: respawn, layer: "full", override: true, fade: 0 },
};

export const ACTION_CLIPS: readonly Clip[] = [...new Set(Object.values(PERSON_ACTIONS).map(action => action.clip))];
