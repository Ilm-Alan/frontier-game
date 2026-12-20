// The prop builders by kind. Each builds its piece around the slot's base centre, inside its footprint in plan (the
// footprint is the collision box world.ts derives), then turns it by the slot's yaw. Prop bevels are 0.03–0.08 m.
// build/station/prop-files.ts names the file each kind's builder is made in: a room's pack is keyed by the builders of the
// kinds it places alone, not by this registry.
import type { PropKind } from "../../src/shared/prop-kinds";
import type { PropBuilder } from "./props/kit";
import { tree } from "./props/tree";
import { planter } from "./props/planter";
import { bed } from "./props/bed";
import { bench } from "./props/bench";
import { lamp } from "./props/lamp";
import { crate } from "./props/crate";
import { pipeRun } from "./props/pipe-run";
import { crateStack } from "./props/crate-stack";
import { consoleProp } from "./props/console";
import { bin } from "./props/bin";
import { rack } from "./props/rack";
import { rail } from "./props/rail";
import { respawnPad } from "./props/respawn-pad";
import { fabricatorBench } from "./props/fabricator-bench";
import { departureBoard } from "./props/departure-board";
import { kiosk } from "./props/kiosk";
import { charger, cradle, dais, fabricationTerminal, fabricatorPress, hoist, recoveryLocker, reel, supplyLocker, weldingBench } from "./industry";
import { droneTrestle } from "./recovery-fittings";
import { berthCradle, strayedBerthCradle } from "./berth";
import { hullFrame } from "./yard-frame";
import { catwalk, consoleDeck, conveyor, coolantPump, coreCradle, crane, craneConsole, handrail, vent } from "./heavy";
import { bayShutter, dispatchRack, dockDesk, ingotPallet, partsCage, receiverRack, tapeCabinet, tuningConsole, weighBridge } from "./dock-fittings";
import { manifestBoard, packingBench, palletJack } from "./freight-fittings";
import { freightHoist } from "./freight-hoist";
import { cuttingTable, jigHull, plateStack, scrapBin } from "./cutting-fittings";
import { heavyBag } from "./training-bag";
import { irrigationValve } from "./garden-valve";
import { salvage } from "./props/salvage";
import { seedlingCrate } from "./props/seedling-crate";
import {
  backBar, barStool, cardTable, cashierDesk, clubChair, deckLounger, houseSafe, longBarCounter, loungeBooth,
  payDirtMachine, payDirtSpare, pianoStage, solarTelescope,
} from "./sundown-fittings";

export const PROPS: Readonly<Record<PropKind, PropBuilder>> = {
  crate, crateStack, bench, console: consoleProp, planter, tree, bed, bin, rack, reel, cradle, pipeRun, lamp, rail, fabricatorBench, fabricatorPress, departureBoard, kiosk, hoist, berthCradle, strayedBerthCradle, hullFrame, respawnPad, dais, charger, weldingBench, heavyBag, conveyor, vent, catwalk, handrail, crane, coreCradle, consoleDeck, craneConsole, coolantPump, fabricationTerminal, supplyLocker, recoveryLocker, dockDesk, receiverRack, tapeCabinet, partsCage, weighBridge, bayShutter, irrigationValve, tuningConsole, dispatchRack, ingotPallet, palletJack, manifestBoard, packingBench, droneTrestle, freightHoist, jigHull, cuttingTable, plateStack, scrapBin, salvage, seedlingCrate,
  longBarCounter, backBar, barStool, cardTable, clubChair, loungeBooth, pianoStage, solarTelescope, deckLounger, cashierDesk, houseSafe, payDirtMachine, payDirtSpare,
};
