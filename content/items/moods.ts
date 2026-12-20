import type { MoodItem } from "../../src/shared/content/types";

// The cabin's lighting moods past Warm (every captain's), each learned for good from its scheme: Cool on Ellis
// Shipwrights' shelves, Vivid on Highport's, Dim found on the Colossus over its berth. Priced like the rooms they light,
// Dim too, though no shelf sells it.
export const MOOD_ITEMS: readonly MoodItem[] = [
  { id: "MOOD_COOL", name: "Cool Lighting Scheme", icon: "item.mood", kind: "MOOD", mood: "COOL", price: 480 },
  { id: "MOOD_DIM", name: "Dim Lighting Scheme", icon: "item.mood", kind: "MOOD", mood: "DIM", price: 600 },
  { id: "MOOD_VIVID", name: "Vivid Lighting Scheme", icon: "item.mood", kind: "MOOD", mood: "VIVID", price: 900 },
];

export default MOOD_ITEMS;
