// Every effect the builders draw (view/effects.ts): a status's held look names one of these (shared/combat/statuses.ts), as
// a shot's trail does. A list of its own so content checks need not load the renderer.
export const EFFECT_IDS = ["muzzle", "tracer", "chargedRound", "impact", "impactCrit", "weld", "chargeOrb", "chargeRelease",
  "interruptShatter", "shell", "explosion", "emberTrail", "burning", "lungeDust", "waterJet",
  "splash", "sawArc", "machineDeath", "levelUp", "shieldHit", "shieldBreak",
  "plasmaBolt", "powerBolt", "discharge", "overclock", "rakingSpray", "rearSpark", "blindingFlash", "disoriented",
  "redline", "beamIn", "beamOut", "workBeam",
  "rocket", "cryoRocket", "cryoBurst", "cryoSlow", "cryoRoot", "stasis", "isolation", "silenced", "knockedBack", "pulled",
  "phaseShift", "recharge", "hotLaunch", "overdrive", "stasisRelease", "lightning", "dose"] as const;
export type EffectId = (typeof EFFECT_IDS)[number];
/** The colour families an effect can wear (view/effects.ts FAMILIES), named by look; a weapon type's `shot.palette` and an ability's name one. */
export const FAMILY_IDS = ["ember", "plasma", "arc", "work", "amber"] as const;
export type FamilyId = (typeof FAMILY_IDS)[number];
