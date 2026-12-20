import type { Part } from "../../core/mesh";
import { glow } from "../../core/paint";
import type { LandmarkDefinition } from "./types";
import {
  reflector, frontRim, rearBand, instrument, lens, stalk, machinery, deck,
  hatchRim, hatch, servicePanels, cradleBars, rearRibs, handrails,
} from "../../../src/shared/landmarks/tranquility-beacon";

export const landmark = {
  generate({ M, toMesh, box, strut, chalk, dark, flat, part }) {
    const parts: Part[] = [];
    // A flared enamel reflector, not a luminous hoop: the only light is the small optical head.
    for (const [name, shape, paint] of [
      ["broad-enamel-navigation-reflector", reflector, chalk],
      ["rolled-metal-reflector-lip", frontRim, { ...flat("chalk", 0.78), recipe: "metal" as const }],
      ["rear-reflector-mounting-band", rearBand, dark],
    ] as const) {
      const slope = (shape.top - shape.bottom) / shape.height;
      const shell = M.cylinder(shape.height, shape.bottom, shape.top, 96, true).subtract(
        M.cylinder(shape.height + 2, shape.bottom - shape.thickness - slope, shape.top - shape.thickness + slope, 96, true),
      ).translate(...shape.center);
      parts.push(part(name, [toMesh(shell)], paint));
    }
    parts.push(
      part("reflector-keel-and-lantern-stalk", [box(stalk.center, stalk.size), box(machinery.center, machinery.size)], chalk),
      part("splayed-reflector-cradle-and-rear-ribs", [...cradleBars, ...rearRibs].map(([a, b, radius]) => strut(a, b, radius)), { ...flat("slate", 0.48), recipe: "metal" }),
      part("oval-navigation-optical-head", [toMesh(M.sphere(1, 48).scale(instrument.half).translate(...instrument.center), 180)], { ...flat("slate", 0.32), recipe: "metal" }),
      { ...part("quiet-cyan-navigation-lens", [toMesh(M.sphere(1, 40).scale(lens.half).translate(...lens.center), 180)], glow("navLensCyan")), occludes: false },
      part("service-step-and-keel-access-panels", [box(deck.center, deck.size), ...servicePanels.map(({ center, size }) => box(center, size)), box(hatch.center, hatch.size)], dark),
      part("human-scale-service-hatch-and-handrails", [box(hatchRim.center, hatchRim.size), ...handrails.map(([a, b, radius]) => strut(a, b, radius))], { ...flat("chalk", 0.72), recipe: "metal" }),
    );
    return parts;
  },
} satisfies LandmarkDefinition;
