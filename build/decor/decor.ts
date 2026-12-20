import type { AssetDocument, Part } from "../core/mesh";
import { DECOR_SOURCES } from "./catalog";
import { decorDocument } from "./document";
import { basketBed } from "./basket";
import { catBox } from "./cat-box";
import { fern } from "./fern";
import { paperLantern } from "./lantern";
import { brassLamp, fairyLights } from "./lights";
import { herbBox, pothos, succulents } from "./plants";
import { knitRug, ragRug, runner } from "./rug";
import { earthPainting, postcardBoard, starChart, sunPrint } from "./wall-art";
import { curtains, windowShelf } from "./window";
import { fruitBowl, holoGlobe, opalTableLamp, wildflowerJar } from "./tables";
import { brassOrrery, logbooks, modelRacer, trophyCup } from "./shelves";
import { asteroidBeanbag, geodeLamp, meteoriteSlice, rockCrackerCabinet, rockCrackerPoster } from "./arcade";
import { jukebox } from "./jukebox";
import { molePlush, payDirtCabinet, payDirtGlass, payDirtPoster, prospectorsLamp, strongbox } from "./paydirt";
import { litPostLamp, oldBrassLamp, openPlumJar, replantedSeedling } from "./world-changes";
import { cardTable, deckLounger, halfSunNeon } from "./sundown";

/** Every preset by its root name. */
const BUILDERS = { basketBed, catBox, fern, pothos, succulents, herbBox, ragRug, knitRug, runner, paperLantern,
  brassLamp, fairyLights, earthPainting, starChart, postcardBoard, sunPrint, curtains, windowShelf, fruitBowl, wildflowerJar, opalTableLamp, holoGlobe,
  modelRacer, logbooks, trophyCup, brassOrrery, rockCrackerCabinet, geodeLamp, meteoriteSlice, rockCrackerPoster, asteroidBeanbag, jukebox,
  payDirtCabinet, payDirtGlass, payDirtPoster, molePlush, prospectorsLamp, strongbox, halfSunNeon, cardTable, deckLounger, oldBrassLamp,
  replantedSeedling, openPlumJar, litPostLamp };
export const DECOR_MODELS: Readonly<Record<string, () => Part[]>> = Object.fromEntries(
  Object.entries(DECOR_SOURCES).map(([root, source]) => [root, BUILDERS[source.build]]),
);

export function generateDecor(): AssetDocument[] {
  return Object.entries(DECOR_MODELS).map(([root, build]) => decorDocument(root, build(), true));
}

/** One preset alone, as the build ships it: its own pack (`decorPackId`), so a placed bed doesn't fetch the plants. */
export function generateDecorRoot(root: string): AssetDocument[] {
  const build = DECOR_MODELS[root];
  if (!build) throw new Error(`No decor preset ${root}`);
  return [decorDocument(root, build())];
}
