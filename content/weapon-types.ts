import type { WeaponType } from "../src/shared/content/types";

// A weapon type is this record plus one model file, build/weapons/<type id, lower case, dashes for underscores>.ts: its model,
// muzzle, hold, showpiece framing and the clips it plays. `shot` is the look of every damaging ability it carries unless
// the ability's own `presentation.shot` differs; `palette` names the effects colour family its shots and its captain's effects wear.
export const WEAPON_TYPES: readonly WeaponType[] = [
  {
    id: "PISTOL",
    name: "Pistol",
    baselines: ["FIRE"],
    cycle: 1.5,
    range: 30,
    shot: { trail: "tracer", scale: 1, muzzle: 1, palette: "ember" },
    shotSpeed: 75,
    sounds: { draw: "cannon_draw", holster: "weapon_holster", fire: "fire" },
    plasma: false,
  },
  {
    id: "SMG",
    name: "SMG",
    baselines: ["PULSE_ROUNDS"],
    cycle: 1,
    range: 20,
    shot: { trail: "plasmaBolt", scale: 1, muzzle: 0, lands: true, palette: "plasma" },
    shotSpeed: 62,
    sounds: { draw: "smg_draw", holster: "weapon_holster", fire: "pulse_rounds", autoHit: "pulse_hit" },
    plasma: true,
  },
  {
    id: "ROCKET_LAUNCHER",
    name: "Rocket Launcher",
    baselines: ["EXPLOSIVE_ROCKET", "CRYO_ROCKET", "HEAVY_WARHEAD"],
    cycle: 1.5,
    range: 40,
    shot: { trail: "rocket", scale: 1, muzzle: 1.5, lands: true, travel: "travel_shell", palette: "amber" },
    shotSpeed: 32,
    sounds: { draw: "launcher_draw", holster: "weapon_holster", fire: "rocket_fire", charge: "rocket_charge", channel: "recharge" },
    plasma: false,
  },

  {
    id: "LIGHTNING_GUN",
    name: "Lightning Gun",
    baselines: ["ARC_BOLT", "ARC_SIPHON"],
    cycle: 1.5,
    range: 30,
    shot: { trail: "lightning", scale: 1, muzzle: 0.8, palette: "arc" },
    shotSpeed: 200,
    sounds: { draw: "arc_draw", holster: "weapon_holster", fire: "arc_stream", charge: "arc_charge", channel: "arc_siphon" },
    plasma: false,
    healer: true,
  },
];

export default WEAPON_TYPES;
