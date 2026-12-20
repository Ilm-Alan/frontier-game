// The toolkit a machine model's `clips` receives (build/machines/kit/model.ts): clip authoring and the shared building blocks
// of a machine's clips, windups, releases, swings, flinches and death. Rig infrastructure only: no pose here belongs to an
// enemy, and nothing in it is keyed by an enemy's id; each model file authors its own poses with it.
export { curve, defineClip, deriveClip, loop, mirrored, sampled, seq } from "../clip";
export {
  dash, deathCurve, deaths, ease, flinches, kick, lookAt, plus, ready, release, response, spin, stagger, swing, TAU, walkerGaits, windup, zero,
} from "./common";
export { RIGS } from "../../../shared/rigs";
export { ENEMY_SPEED } from "../../../shared/rules";
export { MACHINE_DEATH } from "../../view/machine-death";
