// Exterior source ownership and canonical module variants, shared by the hull designs and selective art producer.
export const HULL_SOURCES = {
  WAYFARER: { entry: "build/ship/hulls/wayfarer.ts", build: "WAYFARER", variants: { hull: "WAYFARER", cockpit: "WAYFARER", engines: "TWIN", wings: "STUB", heart: "HEART" } },
  VOYAGER: { entry: "build/ship/hulls/voyager.ts", build: "VOYAGER", variants: { hull: "VOYAGER", cockpit: "VOYAGER", engines: "VOYAGER", wings: "VOYAGER" } },
  PIONEER: { entry: "build/ship/hulls/pioneer.ts", build: "PIONEER", variants: { hull: "PIONEER", cockpit: "PIONEER", engines: "PIONEER", wings: "PIONEER" } },
  PATHFINDER: { entry: "build/ship/hulls/pathfinder.ts", build: "PATHFINDER", variants: { hull: "PATHFINDER", cockpit: "PATHFINDER", engines: "PATHFINDER", wings: "PATHFINDER" } },
} as const;
