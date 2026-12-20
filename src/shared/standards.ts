// Authored station kit standards, not new collision or reachable areas. Metres.

// Volume-first kit obligations. Current room footprints and collision proxies remain
// world.ts authority; these dimensions do not imply a uniform square-tile layout.
export const STATION_KIT = {
  gridIncrements: [1, 2],
  humanPanelWidth: 2, industrialPanelWidth: 4,
  floorSlabSides: [2, 4], slabThickness: 0.5,
  deckHeights: [4, 5],
  catwalkWidth: 2, railingHeight: 1.1,
  railingBlocksTraversal: true, railingBlocksRangedSight: false,
  columnWidth: 0.5, columnDepth: 0.5, columnSpacing: [4, 6],
  columnsFlushWithWalls: true,
  personnelDoorway: { width: 2, height: 2.6, requiredRoutesAlwaysOpen: true },
  bulkheadOpening: { width: 4, height: 3.6, minimumClearHeight: 4.5 },
  ramp: { rise: 2, run: 4 },
  utilityPassage: { minWidth: 2, maxWidth: 3, decks: [4] },
  combatCorridor: { clearWidth: 8, decks: [5], flatFloor: true, midLaneRailing: false },
  workChamber: { minSide: 24, maxSide: 32, minimumDecks: [4, 4], preserveLongestSightline: true },
  vistaChamber: { minWidth: 16, maxWidth: 24 },
  // Authored compositions, not a second table of derived clear heights.
  deckCompositions: {
    compactSocial: [4, 5], recovery: [4, 4, 4], observation: [4, 5, 5], arrivals: [4, 4, 4, 4],
  },
} as const;
