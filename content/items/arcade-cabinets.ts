import type { DecorItem } from "../../src/shared/content/types";

/** The arcade cabinets: furniture that plays a game (content/arcade.ts). Every captain is given the first; the others are earned. */
export const ARCADE_CABINETS: readonly DecorItem[] = [
  {
    id: "DECOR_ROCK_CRACKER_CABINET",
    name: "Rock Cracker Cabinet",
    icon: "item.decor-rock-cracker-cabinet",
    kind: "DECOR",
    category: "ARCADE",
    mount: "FLOOR",
    footprint: [1, 1],
    solid: [0.8, 0.9],
    height: 1.9,
    blocks: true,
    role: "ARCADE",
    game: "ROCK_CRACKER",
    model: "decor:rock-cracker-cabinet",
  },
  {
    id: "DECOR_PAY_DIRT_CABINET",
    name: "Pay Dirt Cabinet",
    icon: "item.decor-pay-dirt-cabinet",
    kind: "DECOR",
    category: "ARCADE",
    mount: "FLOOR",
    footprint: [1, 1],
    solid: [0.8, 0.9],
    height: 1.9,
    blocks: true,
    role: "ARCADE",
    game: "PAY_DIRT",
    model: "decor:pay-dirt-cabinet",
  },
];

export default ARCADE_CABINETS;
