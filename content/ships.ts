import type { HelmAbility, ShipHull, ShipModel, ShipStock } from "../src/shared/content/types";

export const SHIP_STOCK: ShipStock = {
  flight: { maxSpeed: 150, accel: 60, brake: 150, warpPace: 1, pitchRate: 90 * Math.PI / 180, yawRate: 90 * Math.PI / 180, rollRate: Math.PI, driftGrip: 0.5 },
  guns: { damage: 10, interval: 0.16, speed: 1100, range: 900 },
  defense: { shields: 480, regen: 48 },
  capacity: 2,
  armorHit: 16,
};

/** The ship every new captain starts with: its painted hull, helm design and first owned room (content/rooms). */
export const STARTER_HULL = "MAIDEN_WAYFARER";
export const STARTER_HELM = "BRIDGE";
export const STARTER_ROOM = "LOUNGE";

export const HELM_ABILITIES: Readonly<Record<string, HelmAbility>> = {
  MISSILE_VOLLEY: { kind: "VOLLEY", name: "Missile Volley", cooldown: 12, damage: 45, missiles: 4, range: 900, speed: 420 },
  TAUNT: { kind: "TAUNT", name: "Open Hail", cooldown: 10, range: 900, seconds: 6, lead: 0.1 },
  FLARE: { kind: "FLARE", name: "Flare", cooldown: 30, kept: 0.5 },
  BULKHEAD: { kind: "BULKHEAD", name: "Bulkhead", cooldown: 30, kept: 0.6, seconds: 8 },
  BARRIER: { kind: "BARRIER", name: "Barrier", cooldown: 20, range: 900, absorb: 150, seconds: 10 },
  FIELD_REPAIR: { kind: "FIELD_REPAIR", name: "Field Repair", cooldown: 8, range: 900, restore: 120 },
  EMP: { kind: "EMP", name: "EMP", cooldown: 20, range: 900, lockout: 6 },
  ION_SNARE: { kind: "ION_SNARE", name: "Ion Snare", cooldown: 25, range: 900, kept: 0.5, seconds: 6 },
  JAMMER: { kind: "JAMMER", name: "Electronics Jammer", cooldown: 25, range: 900, seconds: 4 },
};
/** The helm ability the MISSILES ladder teaches, on every ship's bar after the guns. */
export const MISSILE_VOLLEY = "MISSILE_VOLLEY";

/** The hull models: geometry only, looks and size. A model is never owned; every painted ship below is built on one. */
export const SHIP_MODELS: readonly ShipModel[] = [
  {
    id: "WAYFARER",
    name: "Wayfarer",
    flavor: "A compact ship with a single-seat cockpit.",
    tier: 1,
    family: "FRONTIER",
    radius: 3.1,
    keel: 7.9,
    parts: {"hull":"WAYFARER","cockpit":"WAYFARER","engines":"TWIN","wings":"STUB"},
    mounts: [[1.9,-0.35,3.2],[-1.9,-0.35,3.2]],
  },
  {
    id: "VOYAGER",
    name: "Voyager",
    flavor: "A finned sporting hull inspired by the Lantern circuit.",
    tier: 2,
    family: "FLEET",
    radius: 3,
    keel: 8,
    parts: {"hull":"VOYAGER","cockpit":"VOYAGER","engines":"VOYAGER","wings":"VOYAGER"},
    mounts: [[1.75,-0.4,3.4],[-1.75,-0.4,3.4]],
  },
  {
    id: "PIONEER",
    name: "Pioneer",
    flavor: "Long swept wings and a panoramic canopy.",
    tier: 3,
    family: "FRONTIER",
    radius: 3.75,
    keel: 11.25,
    parts: {"hull":"PIONEER","cockpit":"PIONEER","engines":"PIONEER","wings":"PIONEER"},
    mounts: [[2.25,-0.6,3.6],[-2.25,-0.6,3.6]],
  },
  {
    id: "PATHFINDER",
    name: "Pathfinder",
    flavor: "A sweeping glazed hull with a streamlined nose.",
    tier: 4,
    family: "FLEET",
    radius: 4.1,
    keel: 13.9,
    parts: {"hull":"PATHFINDER","cockpit":"PATHFINDER","engines":"PATHFINDER","wings":"PATHFINDER"},
    mounts: [[2.7,-0.8,5.4],[-2.7,-0.8,5.4]],
  },
];

/**
 * A painted ship: one collectible, one unlock, one card. Three colours in the model's tint slots (primary the body,
 * secondary the stripe, fin and flash, accent the roundel and trim), and its three helm abilities. A name is the ship's
 * own, never carrying its model's word: the model shows in the tooltip and in the shipyard's and Ship window's grouping.
 */
const paint = (model: string, id: string, name: string, primary: string, secondary: string, accent: string, abilities: readonly string[]): ShipHull => {
  const { id: modelId, name: modelName, ...geometry } = SHIP_MODELS.find(({ id: other }) => other === model)!;
  return { ...geometry, id, name, model: modelId, modelName, primary, secondary, accent, abilities };
};

export const SHIPS: readonly ShipHull[] = [
  // Wayfarer: Ellis Yard's cream and workshop orange, the dark runner, a kingfisher's blue and orange, and a salvage patchwork.
  paint("WAYFARER", STARTER_HULL, "Maiden", "#F0E6D2", "#D8742E", "#4A4038", ["FIELD_REPAIR", "BULKHEAD", "EMP"]),
  paint("WAYFARER", "NIGHT_RUNNER_WAYFARER", "Night Runner", "#4F576A", "#E0A54E", "#F0E6D2", ["EMP", "ION_SNARE", "FLARE"]),
  paint("WAYFARER", "KINGFISHER", "Kingfisher", "#1B6F80", "#E8843C", "#F4F0E4", ["FIELD_REPAIR", "BARRIER", "FLARE"]),
  paint("WAYFARER", "RUST_BUCKET_WAYFARER", "Rust Bucket", "#8A5A3C", "#4F8A86", "#D6BF8A", ["TAUNT", "BULKHEAD", "BARRIER"]),
  // The arcade's rare prize, never sold: midnight violet, marquee gold and cherry red.
  paint("WAYFARER", "JACKPOT", "Jackpot", "#2E2A5C", "#E8B83A", "#D0453B", ["JAMMER", "FIELD_REPAIR", "ION_SNARE"]),
  // Pay Dirt's rare prize, never sold: the prospector's suit orange, helmet cream and visor cyan.
  paint("WAYFARER", "PROSPECTOR", "Prospector", "#E07A2C", "#F2E8D5", "#5FC3D6", ["BULKHEAD", "FLARE", "ION_SNARE"]),
  // Voyager: brass on deep teal, glacier blue, courier red and cream.
  paint("VOYAGER", "BRASS_TIDE_VOYAGER", "Brass Tide", "#234B57", "#C79A45", "#E8E2D0", ["TAUNT", "EMP", "BULKHEAD"]),
  paint("VOYAGER", "GLACIER_VOYAGER", "Glacier", "#DCEBF2", "#5FA3C4", "#2B4A66", ["FIELD_REPAIR", "JAMMER", "BARRIER"]),
  paint("VOYAGER", "POSTMASTER", "Postmaster", "#B8312A", "#F1E7D0", "#D9A441", ["TAUNT", "BARRIER", "ION_SNARE"]),
  // Pioneer: soot and lamp gold, orchard green and apple red, survey grey and safety orange.
  paint("PIONEER", "LAMPLIGHTER", "Lamplighter", "#46403A", "#E6B14A", "#F3E3B5", ["BARRIER", "FIELD_REPAIR", "EMP"]),
  paint("PIONEER", "ORCHARD_PIONEER", "Orchard", "#52703A", "#A63A44", "#F2E6CB", ["FIELD_REPAIR", "TAUNT", "BULKHEAD"]),
  paint("PIONEER", "SURVEY_PIONEER", "Survey", "#66737B", "#E2692B", "#F0E6D2", ["JAMMER", "EMP", "ION_SNARE"]),
  // Pathfinder: admiralty navy and gold, black with a red bill, the aurora's green and violet.
  paint("PATHFINDER", "ADMIRALTY_PATHFINDER", "Admiralty", "#33508A", "#E8E2D0", "#C9A24B", ["TAUNT", "BARRIER", "BULKHEAD"]),
  paint("PATHFINDER", "BLACK_SWAN", "Black Swan", "#35373E", "#B8322F", "#E8E6E0", ["FLARE", "JAMMER", "EMP"]),
  paint("PATHFINDER", "AURORA_PATHFINDER", "Aurora", "#1D5A55", "#6A4796", "#9BE3C0", ["FIELD_REPAIR", "BARRIER", "BULKHEAD"]),
];

export default SHIPS;
