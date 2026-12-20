// Every machine model whole, by the enemy it is built for: the rig and scale shared code reads with the geometry and contacts only the
// build reads. Imported by the machines pack and the gates, never by the client.
import { MACHINE_SHAPES } from "../../../src/shared/machine-models";
import { MACHINE_BUILDS } from "./builds";
import type { MachineModel } from "./model";

export const MACHINE_MODELS: Readonly<Record<string, MachineModel>> = Object.fromEntries(
  Object.entries(MACHINE_BUILDS).map(([id, build]) => [id, { ...MACHINE_SHAPES[id]!, ...build }]));
