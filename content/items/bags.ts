import type { BagItem } from "../../src/shared/content/types";

/**
 * The pack ladder: the smallest costs 15 minutes of income at its level, and each two more slots three times the last,
 * so only the first packs are cheap and a large one is a savings goal.
 */
export const BAGS: readonly BagItem[] = [
  {
    id: "SURVEY_SATCHEL",
    name: "Survey Tool Pack",
    icon: "item.survey-satchel",
    kind: "BAG",
    slots: 4,
    price: 158, priceLevel: 2,
  },
  {
    id: "CARGO_DUFFEL",
    name: "Faraday Utility Pack",
    icon: "item.cargo-duffel",
    kind: "BAG",
    slots: 6,
    price: 473, priceLevel: 3,
  },
  {
    id: "HARVEST_PACK",
    name: "Landing Harvest Pack",
    icon: "item.harvest-pack",
    kind: "BAG",
    slots: 8,
    price: 1418, priceLevel: 5,
  },
  {
    id: "EXPEDITION_PACK",
    name: "Expedition Frame Pack",
    icon: "item.expedition-pack",
    kind: "BAG",
    slots: 14,
    price: 38273, priceLevel: 10,
  },
];

export default BAGS;
