// Every kind of prop a room draws (build/station/props.ts) and collides with, and how each blocks. Data about the kinds: a room's
// pack is keyed by the kinds it places (build/station/reads.ts), not by this list, so adding a kind re-keys no other room.
import type { BoxKind } from "./ground";

/** Every kind of prop a room draws (build/station/props.ts) and collides with (`PROP_BOX_KIND`). */
export const PROP_KINDS = [
  "crate", "crateStack", "bench", "console", "planter", "tree",
  "bed", "bin", "rack", "reel", "cradle", "pipeRun",
  "lamp", "rail", "fabricatorBench", "fabricatorPress", "departureBoard", "kiosk",
  "hoist", "berthCradle", "strayedBerthCradle", "hullFrame", "respawnPad", "dais", "charger",
  "weldingBench", "heavyBag", "conveyor", "vent", "catwalk", "handrail",
  "crane", "coreCradle", "consoleDeck", "craneConsole", "coolantPump", "fabricationTerminal",
  "supplyLocker", "recoveryLocker", "dockDesk", "receiverRack", "tapeCabinet", "partsCage",
  "weighBridge", "bayShutter", "irrigationValve", "tuningConsole", "dispatchRack", "ingotPallet",
  "palletJack", "manifestBoard", "packingBench",
  "droneTrestle",
  "freightHoist",
  "jigHull", "cuttingTable", "plateStack", "scrapBin", "salvage",
  "seedlingCrate",
  "longBarCounter", "backBar", "barStool", "cardTable", "clubChair", "loungeBooth",
  "pianoStage", "solarTelescope", "deckLounger", "cashierDesk", "houseSafe",
  "payDirtMachine", "payDirtSpare",
] as const;
export type PropKind = (typeof PROP_KINDS)[number];

/** How a colliding prop blocks: fixtures, rails that stop only walking, and walls. */
export const PROP_BOX_KIND: Readonly<Record<PropKind, BoxKind>> = {
  crate: "FIXTURE", crateStack: "FIXTURE", bench: "FIXTURE", console: "FIXTURE", planter: "FIXTURE", tree: "WALL", bed: "FIXTURE",
  bin: "FIXTURE", rack: "FIXTURE", reel: "FIXTURE", cradle: "FIXTURE", pipeRun: "WALL", lamp: "WALL", rail: "RAILING",
  fabricatorBench: "FIXTURE", fabricatorPress: "FIXTURE", departureBoard: "FIXTURE", kiosk: "FIXTURE", hoist: "FIXTURE", berthCradle: "FIXTURE", strayedBerthCradle: "FIXTURE", hullFrame: "FIXTURE",
  respawnPad: "FIXTURE", dais: "FIXTURE", charger: "FIXTURE", weldingBench: "FIXTURE",
  conveyor: "FIXTURE", vent: "FIXTURE", catwalk: "FIXTURE", handrail: "RAILING", crane: "WALL", coreCradle: "FIXTURE", consoleDeck: "FIXTURE",
  craneConsole: "FIXTURE", coolantPump: "FIXTURE", fabricationTerminal: "FIXTURE", supplyLocker: "FIXTURE", recoveryLocker: "FIXTURE",
  dockDesk: "FIXTURE", receiverRack: "FIXTURE", tapeCabinet: "FIXTURE", partsCage: "FIXTURE", weighBridge: "FIXTURE", bayShutter: "WALL",
  heavyBag: "FIXTURE", irrigationValve: "FIXTURE", tuningConsole: "FIXTURE", dispatchRack: "FIXTURE", ingotPallet: "FIXTURE",
  palletJack: "FIXTURE", manifestBoard: "FIXTURE", packingBench: "FIXTURE",
  droneTrestle: "FIXTURE",
  freightHoist: "FIXTURE",
  jigHull: "FIXTURE", cuttingTable: "FIXTURE", plateStack: "FIXTURE", scrapBin: "FIXTURE", salvage: "FIXTURE",
  seedlingCrate: "FIXTURE",
  longBarCounter: "FIXTURE", backBar: "WALL", barStool: "FIXTURE", cardTable: "FIXTURE", clubChair: "FIXTURE", loungeBooth: "FIXTURE",
  pianoStage: "FIXTURE", solarTelescope: "FIXTURE", deckLounger: "FIXTURE", cashierDesk: "FIXTURE", houseSafe: "FIXTURE",
  payDirtMachine: "WALL", payDirtSpare: "WALL",
};
