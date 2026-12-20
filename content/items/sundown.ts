import type { ConsumableItem, DecorItem, QuestItem } from "../../src/shared/content/types";

/**
 * What only Sundown has: the bar's own cold tea, the keepsakes Henrietta sells in the high room, and the aces that
 * went missing from the card table.
 */
const POURS: readonly ConsumableItem[] = [
  {
    id: "SUNDOWNER",
    name: "Sundowner",
    icon: "item.sundowner",
    flavor: "Cold tea with a curl of orange peel in it. Odessa made it herself.",
    kind: "CONSUMABLE", level: 5,
    effect: { kind: "FOOD", food: "TEA", stats: { crit: 1 }, minutes: 30 },
    price: 5,
  },
];

const KEEPSAKES: readonly DecorItem[] = [
  {
    id: "DECOR_HALF_SUN_NEON",
    name: "Sunset Sign",
    icon: "item.decor-half-sun-neon",
    kind: "DECOR",
    category: "WALL",
    mount: "WALL",
    footprint: [0.9, 0.08],
    height: 0.56,
    blocks: false,
    model: "decor:half-sun-neon",
    price: 420,
  },
  {
    id: "DECOR_CARD_TABLE",
    name: "Card Table",
    icon: "item.decor-card-table",
    kind: "DECOR",
    category: "FURNITURE",
    mount: "FLOOR",
    footprint: [1, 1],
    height: 0.78,
    blocks: true,
    model: "decor:card-table",
    price: 460,
  },
  {
    id: "DECOR_DECK_LOUNGER",
    name: "Deck Chair",
    icon: "item.decor-deck-lounger",
    kind: "DECOR",
    category: "FURNITURE",
    mount: "FLOOR",
    footprint: [1, 2],
    solid: [0.6, 1.6],
    height: 0.92,
    blocks: true,
    model: "decor:deck-lounger",
    price: 380,
  },
];

const QUEST: readonly QuestItem[] = [
  {
    id: "PRICKED_ACES",
    name: "Missing Aces",
    icon: "item.pricked-aces",
    flavor: "Four aces from Marisol's cards. They were in a coat pocket on the sun deck.",
    kind: "QUEST",
  },
];

export const SUNDOWN_ITEMS = [...POURS, ...KEEPSAKES, ...QUEST];

export default SUNDOWN_ITEMS;
