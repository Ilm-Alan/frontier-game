import { CONTENT } from "../src/shared/content";

export const QUEST_CONTAINER = "FIXTURE_QUEST_CONTAINER";

/** Install only the generic world sources a test needs, before its shard is created. */
export function installQuestWorld() {
  const zone = CONTENT.zones.FARADAY_STATION!;
  const containers = zone.containers;
  zone.containers = [...containers, {
    id: QUEST_CONTAINER, name: "Container fixture", area: "OBSERVATION", model: "biscuit-tin",
    position: [-2, 0, -25], yaw: 0,
    items: [{ item: "ORDER_CHIP", quantity: 1 }],
  }];
  return () => { zone.containers = containers; };
}
