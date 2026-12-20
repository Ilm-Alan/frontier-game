import type { DecorItem, HullItem } from "../../src/shared/content/types";

/**
 * What only the arcade gives (content/arcade.ts prize tables): keepsakes won at a cabinet, and each game's rare paint.
 * Never shelved, dropped or given by a quest; a prize already known comes as the item, so each carries the price a
 * shelf would ask at its game's level, as any item is priced at its own (a paint a Wayfarer's), which it sells back a
 * share of.
 */
const DECOR: readonly DecorItem[] = [
  {
    id: "DECOR_GEODE_LAMP",
    name: "Geode Lamp",
    icon: "item.decor-geode-lamp",
    kind: "DECOR",
    category: "LIGHTING",
    mount: "SURFACE",
    footprint: [0.3, 0.3],
    height: 0.32,
    blocks: false,
    model: "decor:geode-lamp",
    price: 120,
  },
  {
    id: "DECOR_METEORITE_SLICE",
    name: "Meteorite Slice",
    icon: "item.decor-meteorite-slice",
    kind: "DECOR",
    category: "PROPS",
    mount: "SURFACE",
    footprint: [0.3, 0.15],
    height: 0.34,
    blocks: false,
    model: "decor:meteorite-slice",
    price: 100,
  },
  {
    id: "DECOR_ROCK_CRACKER_POSTER",
    name: "Rock Cracker Poster",
    icon: "item.decor-rock-cracker-poster",
    kind: "DECOR",
    category: "WALL",
    mount: "WALL",
    footprint: [0.7, 0.04],
    height: 1,
    blocks: false,
    model: "decor:rock-cracker-poster",
    price: 80,
  },
  {
    id: "DECOR_ASTEROID_BEANBAG",
    name: "Asteroid Beanbag",
    icon: "item.decor-asteroid-beanbag",
    kind: "DECOR",
    category: "FURNITURE",
    mount: "FLOOR",
    footprint: [1, 1],
    round: true,
    height: 0.6,
    blocks: true,
    model: "decor:asteroid-beanbag",
    price: 140,
  },
  {
    id: "DECOR_PAY_DIRT_POSTER",
    name: "Pay Dirt Poster",
    icon: "item.decor-pay-dirt-poster",
    kind: "DECOR",
    category: "WALL",
    mount: "WALL",
    footprint: [0.7, 0.04],
    height: 1,
    blocks: false,
    model: "decor:pay-dirt-poster",
    price: 100,
  },
  {
    id: "DECOR_MOLE_PLUSH",
    name: "Mole Plush",
    icon: "item.decor-mole-plush",
    kind: "DECOR",
    category: "PROPS",
    mount: "SURFACE",
    footprint: [0.3, 0.3],
    height: 0.3,
    blocks: false,
    model: "decor:mole-plush",
    price: 120,
  },
  {
    id: "DECOR_PROSPECTORS_LAMP",
    name: "Prospector's Lamp",
    icon: "item.decor-prospectors-lamp",
    kind: "DECOR",
    category: "LIGHTING",
    mount: "SURFACE",
    footprint: [0.3, 0.3],
    height: 0.33,
    blocks: false,
    model: "decor:prospectors-lamp",
    price: 150,
  },
  {
    id: "DECOR_STRONGBOX",
    name: "Strongbox",
    icon: "item.decor-strongbox",
    kind: "DECOR",
    category: "PROPS",
    mount: "FLOOR",
    footprint: [1, 0.5],
    solid: [0.7, 0.45],
    height: 0.42,
    blocks: true,
    model: "decor:strongbox",
    price: 170,
  },
];

const HULLS: readonly HullItem[] = [
  { id: "HULL_JACKPOT", name: "Jackpot", icon: "HULL_JACKPOT", kind: "HULL", hull: "JACKPOT", price: 1100 },
  { id: "HULL_PROSPECTOR", name: "Prospector", icon: "HULL_PROSPECTOR", kind: "HULL", hull: "PROSPECTOR", price: 1100 },
];

export const ARCADE_PRIZES = [...DECOR, ...HULLS];

export default ARCADE_PRIZES;
