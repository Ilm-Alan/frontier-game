// Sundown's bespoke interior furniture, observatory hardware, and security fittings: golden-age orbital club craft
// (mahogany-toned wood, brushed brass, cream enamel, crimson upholstery, deep sage baize, blackened ironwork). Every
// builder stays strictly inside its PropSlot footprint so build/station/solids.ts measures its tops cleanly.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, transform, type Paint, type Part } from "../core/mesh";
import type { PropSlot } from "../../src/shared/world";
import { SEATS } from "../../src/shared/emotes";
import { flat, glow, made, meshPart, PAINTS } from "../core/paint";
import { yawQuat } from "../core/primitives";
import { payDirtCabinet } from "../decor/paydirt";
import { bar, block, drum } from "../space/faraday-kit";
import { hoop, lathed } from "../space/depot-kit";

/** Sundown's lounge material palette (strictly on the game's PALETTE ramps and registered finish recipes). */
export const SUNDOWN_INTERIOR = {
  darkWood: flat("wood", 0.26),
  wood: PAINTS.wood,
  enamelCream: made("enamel", "chalk", 0.82),
  brass: PAINTS.brass,
  chrome: PAINTS.chrome,
  iron: PAINTS.iron,
  cushion: made("rough", "crimson", 0.44),
  baize: flat("sage", 0.36),
  canvas: made("rough", "ochre", 0.64),
  terracottaCloth: made("rough", "terracotta", 0.46),
  ivory: flat("chalk", 0.9),
  rubber: PAINTS.rubber,
  mirror: { family: "trim", recipe: "chrome" } as Paint,
  bottleAmber: made("polished", "ochre", 0.5),
  bottleGreen: made("polished", "sage", 0.38),
  bottleRuby: made("polished", "crimson", 0.4),
  amberStrip: glow("lanternGlass"),
  halfSunGlow: glow("molten"),
  horizonGlow: glow("readout"),
} as const satisfies Readonly<Record<string, Paint>>;

/** Builds named manifold groups in the slot's local frame (origin at base centre, +z front), placed by slot.at & slot.yaw. */
function fitted(slot: PropSlot, groups: readonly (readonly [string, Paint, Manifold[]])[]): Part[] {
  const matrix = compose(slot.at, yawQuat(slot.yaw));
  return groups
    .filter(([, , pieces]) => pieces.length > 0)
    .map(([name, paint, pieces]) =>
      meshPart(`${slot.id}-${name}`, transform(toMesh(manifold().Manifold.union(pieces)), matrix), paint, paint.family !== "emissive"),
    );
}

/**
 * The Long Bar counter: fluted mahogany front with brass inlay channels, cream-enamel overhanging bar top,
 * polished brass foot-rail on floor brackets, three chrome pressure-tap towers with drip tray, and a brass register.
 */
export function longBarCounter(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint;
  const hw = w / 2, hd = d / 2;
  const bodyZ0 = -hd + 0.08, bodyZ1 = hd - 0.16;
  const darkWood: Manifold[] = [
    block([-hw + 0.08, 0.08, bodyZ0], [hw - 0.08, h - 0.09, bodyZ1], 0.03),
  ];
  // Vertical decorative mahogany pilasters & recessed front panels along the bar front.
  const panels: Manifold[] = [];
  const brass: Manifold[] = [
    // Continuous brass kick strip and upper reveal molding.
    block([-hw + 0.06, 0, bodyZ0 - 0.01], [hw - 0.06, 0.08, bodyZ1 + 0.015], 0.01),
    block([-hw + 0.05, h - 0.13, bodyZ0 - 0.02], [hw - 0.05, h - 0.08, bodyZ1 + 0.02], 0.01),
    // Brass foot-rail along the guest side (+z), staying inside footprint hd.
    bar([-hw + 0.25, 0.2, hd - 0.04], [hw - 0.25, 0.2, hd - 0.04], 0.048),
  ];
  for (let x = -hw + 0.45; x <= hw - 0.45; x += 1.45) {
    panels.push(block([x - 0.52, 0.16, bodyZ1 - 0.01], [x + 0.52, h - 0.19, bodyZ1 + 0.035], 0.015));
    brass.push(
      bar([x, 0.2, hd - 0.04], [x, 0.2, bodyZ1], 0.032),
      bar([x, 0, hd - 0.04], [x, 0.2, hd - 0.04], 0.032),
      block([x - 0.04, 0.12, bodyZ1], [x + 0.04, h - 0.16, bodyZ1 + 0.045], 0.008),
    );
  }
  const creamTop: Manifold[] = [
    block([-hw, h - 0.09, -hd], [hw, h, hd - 0.04], 0.028),
  ];
  // Three pressure-tap dispensers on a stainless drip tray, plus the house brass register.
  const chrome: Manifold[] = [
    block([-2.1, h - 0.005, -0.18], [-0.5, h + 0.025, 0.12], 0.006),
  ];
  for (const tx of [-1.7, -1.3, -0.9]) {
    chrome.push(
      drum(tx, -0.08, 0.045, h + 0.02, h + 0.36, 12),
      bar([tx, h + 0.33, -0.08], [tx, h + 0.33, 0.08], 0.032),
    );
    brass.push(
      drum(tx, -0.08, 0.056, h + 0.34, h + 0.4, 12),
      bar([tx, h + 0.39, -0.08], [tx, h + 0.52, -0.14], 0.026),
    );
  }
  // Art-Deco brass cash register at the east end of the counter.
  brass.push(
    block([2.8, h, -0.22], [3.48, h + 0.28, 0.2], 0.03),
    block([2.86, h + 0.28, -0.2], [3.42, h + 0.46, 0.04], 0.025),
    block([2.92, h + 0.04, 0.18], [3.36, h + 0.14, 0.24], 0.01),
  );
  // Warm subtle under-bar LED/filament strip tucked under the overhanging cream top.
  const strip: Manifold[] = [
    block([-hw + 0.15, h - 0.115, bodyZ1 + 0.025], [hw - 0.15, h - 0.092, bodyZ1 + 0.048], 0.004),
  ];
  return fitted(slot, [
    ["body", SUNDOWN_INTERIOR.darkWood, darkWood],
    ["panels", SUNDOWN_INTERIOR.wood, panels],
    ["top", SUNDOWN_INTERIOR.enamelCream, creamTop],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
    ["chrome", SUNDOWN_INTERIOR.chrome, chrome],
    ["strip", SUNDOWN_INTERIOR.amberStrip, strip],
  ]);
}

/**
 * The mirrored Back Bar behind Odessa: paneled mahogany base cabinet, full-width mirror, three illuminated oak bottle
 * shelves stocked with sculpted amber/emerald/ruby bottles, brass cornice, and the iconic Half-Sun luminous emblem.
 */
export function backBar(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint;
  const hw = w / 2, hd = d / 2;
  const darkWood: Manifold[] = [
    // Lower storage sideboard + side stiles + crown cornice.
    block([-hw, 0, -hd], [hw, 1.02, hd], 0.025),
    block([-hw, 1.02, -hd], [-hw + 0.22, h - 0.2, hd - 0.06], 0.02),
    block([hw - 0.22, 1.02, -hd], [hw, h - 0.2, hd - 0.06], 0.02),
    block([-hw - 0.02, h - 0.22, -hd], [hw + 0.02, h, hd + 0.02], 0.03),
  ];
  // Intermediate vertical dividers breaking the back bar into three stately bays.
  for (const dx of [-hw / 3, hw / 3]) {
    darkWood.push(block([dx - 0.1, 1.02, -hd], [dx + 0.1, h - 0.2, hd - 0.18], 0.015));
  }
  const mirror: Manifold[] = [
    block([-hw + 0.24, 1.06, -hd + 0.06], [hw - 0.24, h - 0.24, -hd + 0.11], 0),
  ];
  const shelves: Manifold[] = [];
  const brass: Manifold[] = [
    block([-hw + 0.08, 1.0, hd - 0.02], [hw - 0.08, 1.06, hd + 0.03], 0.01),
    block([-hw + 0.06, h - 0.22, hd - 0.02], [hw - 0.06, h - 0.17, hd + 0.04], 0.01),
  ];
  const amber: Manifold[] = [], green: Manifold[] = [], ruby: Manifold[] = [];
  const bottles = [amber, green, ruby] as const;
  const strip: Manifold[] = [];

  [1.56, 2.18, 2.78].forEach((y, row) => {
    shelves.push(block([-hw + 0.22, y - 0.05, -hd + 0.12], [hw - 0.22, y, hd - 0.12], 0.01));
    strip.push(block([-hw + 0.3, y - 0.068, -hd + 0.14], [hw - 0.3, y - 0.05, -hd + 0.17], 0.004));
    for (let x = -hw + 0.45, n = row; x < hw - 0.4; x += 0.3, n++) {
      if (Math.abs(x - (-hw / 3)) < 0.22 || Math.abs(x - (hw / 3)) < 0.22) continue;
      if ((n * 7 + row * 3) % 9 === 0) continue;
      const bodyH = 0.2 + ((n * 5) % 4) * 0.032;
      const r = 0.044 + (n % 3) * 0.007;
      const bz = -hd + 0.36;
      const bottle = lathed(
        [[0, y], [r, y], [r, y + bodyH * 0.72], [r * 0.42, y + bodyH], [r * 0.36, y + bodyH + 0.1], [0, y + bodyH + 0.1]],
        10,
      ).translate([x, 0, bz]);
      bottles[(n * 3 + row) % 3]!.push(bottle);
    }
  });

  // Sculpted brass-ringed Half-Sun luminous emblem mounted proudly over the central back-bar arch.
  const sunY = h + 0.96, sunZ = -hd + 0.16;
  brass.push(
    block([-1.45, h, sunZ - 0.06], [1.45, h + 1.75, sunZ], 0.02),
    hoop(0.62, 0.72, -0.04, 0.04, 32).rotate([90, 0, 0]).intersect(block([-1, 0, -1], [1, 1, 1], 0)).translate([0, sunY - 0.14, sunZ + 0.03]),
  );
  const sunArc: Manifold[] = [
    hoop(0.46, 0.56, -0.03, 0.03, 32).rotate([90, 0, 0]).intersect(block([-1, 0.01, -1], [1, 1, 1], 0)).translate([0, sunY - 0.14, sunZ + 0.06]),
    ...[-56, -28, 0, 28, 56].map(a =>
      block([-0.028, 0.62, -0.028], [0.028, 0.86, 0.028], 0.006).rotate([0, 0, a]).translate([0, sunY - 0.14, sunZ + 0.06]),
    ),
  ];
  const horizon: Manifold[] = [
    block([-1.02, sunY - 0.26, sunZ + 0.04], [1.02, sunY - 0.19, sunZ + 0.085], 0.01),
    block([-0.64, sunY - 0.37, sunZ + 0.04], [0.64, sunY - 0.31, sunZ + 0.085], 0.01),
  ];

  return fitted(slot, [
    ["cabinet", SUNDOWN_INTERIOR.darkWood, darkWood],
    ["shelves", SUNDOWN_INTERIOR.wood, shelves],
    ["mirror", SUNDOWN_INTERIOR.mirror, mirror],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
    ["amber", SUNDOWN_INTERIOR.bottleAmber, amber],
    ["green", SUNDOWN_INTERIOR.bottleGreen, green],
    ["ruby", SUNDOWN_INTERIOR.bottleRuby, ruby],
    ["strip", SUNDOWN_INTERIOR.amberStrip, strip],
    ["half-sun", SUNDOWN_INTERIOR.halfSunGlow, sunArc],
    ["horizon", SUNDOWN_INTERIOR.horizonGlow, horizon],
  ]);
}

/** A golden-age lounge bar stool: flared brass pedestal, foot ring at SEATS.STOOL * 0.38, and crimson tufted seat. */
export function barStool(slot: PropSlot): Part[] {
  const seat = SEATS.STOOL;
  const ring = seat * 0.38;
  const brass: Manifold[] = [
    lathed([[0, 0], [0.22, 0], [0.22, 0.03], [0.1, 0.07], [0.042, 0.12], [0.042, seat - 0.1], [0.14, seat - 0.07], [0, seat - 0.07]], 18),
    hoop(0.15, 0.18, ring, ring + 0.028, 18),
    hoop(0.195, 0.21, seat - 0.095, seat - 0.065, 18),
  ];
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    brass.push(bar([0, ring + 0.014, 0], [Math.cos(a) * 0.16, ring + 0.014, Math.sin(a) * 0.16], 0.018));
  }
  const cushion: Manifold[] = [
    lathed([[0, seat - 0.08], [0.195, seat - 0.08], [0.205, seat - 0.03], [0.18, seat], [0, seat]], 18),
  ];
  return fitted(slot, [
    ["brass", SUNDOWN_INTERIOR.brass, brass],
    ["cushion", SUNDOWN_INTERIOR.cushion, cushion],
  ]);
}

/** A round brass-rimmed green-baize card table with fanned ivory cards and stacked enamel chips. */
export function cardTable(slot: PropSlot): Part[] {
  const [w, h] = slot.footprint;
  const r = Math.min(w, slot.footprint[2]) / 2 - 0.04;
  const top = h - 0.02;
  const iron: Manifold[] = [
    lathed([[0, 0], [0.34, 0], [0.34, 0.04], [0.14, 0.12], [0.075, 0.18], [0.065, top - 0.1], [0.22, top - 0.05], [0, top - 0.05]], 20),
  ];
  const rim: Manifold[] = [
    drum(0, 0, r, top - 0.06, top, 32).subtract(drum(0, 0, r - 0.09, top - 0.018, top + 0.02, 32)),
  ];
  const brass: Manifold[] = [
    hoop(r - 0.008, r + 0.012, top - 0.052, top - 0.012, 32),
    hoop(0.32, 0.35, 0.01, 0.042, 20),
  ];
  const baize: Manifold[] = [drum(0, 0, r - 0.088, top - 0.02, top - 0.002, 32)];
  const cards: Manifold[] = [];
  for (let k = 0; k < 5; k++) {
    cards.push(block([-0.032, 0, -0.048], [0.032, 0.003, 0.048], 0.001).rotate([0, (k - 2) * 16, 0]).translate([-0.08 + k * 0.038, top - 0.001 + k * 0.003, 0.18]));
  }
  const rubyChips: Manifold[] = [
    drum(-0.22, -0.14, 0.024, top - 0.002, top + 0.042, 12),
    drum(-0.16, -0.18, 0.024, top - 0.002, top + 0.024, 12),
  ];
  const goldChips: Manifold[] = [
    drum(-0.2, -0.07, 0.024, top - 0.002, top + 0.032, 12),
    drum(0.24, -0.1, 0.024, top - 0.002, top + 0.048, 12),
  ];
  return fitted(slot, [
    ["pedestal", SUNDOWN_INTERIOR.iron, iron],
    ["rim", SUNDOWN_INTERIOR.darkWood, rim],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
    ["baize", SUNDOWN_INTERIOR.baize, baize],
    ["cards", SUNDOWN_INTERIOR.ivory, cards],
    ["chips-ruby", SUNDOWN_INTERIOR.bottleRuby, rubyChips],
    ["chips-gold", SUNDOWN_INTERIOR.bottleAmber, goldChips],
  ]);
}

/** A golden-age lounge club chair facing +z, exact height for SEATS.CHAIR (0.46 m). */
export function clubChair(slot: PropSlot): Part[] {
  const seat = SEATS.CHAIR;
  const iron: Manifold[] = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    iron.push(bar([sx * 0.21, 0, sz * 0.21], [sx * 0.21, sz < 0 ? 0.94 : seat - 0.04, sz * 0.21 - (sz < 0 ? 0.03 : 0)], 0.034));
  }
  const wood: Manifold[] = [
    block([-0.24, seat - 0.06, -0.24], [0.24, seat - 0.01, 0.24], 0.015),
    block([-0.24, 0.62, -0.27], [0.24, 0.94, -0.21], 0.02),
  ];
  const cushion: Manifold[] = [
    block([-0.21, seat - 0.01, -0.2], [0.21, seat + 0.045, 0.21], 0.018),
    block([-0.2, 0.65, -0.22], [0.2, 0.9, -0.17], 0.018),
  ];
  const brass: Manifold[] = [
    bar([-0.22, 0.95, -0.24], [0.22, 0.95, -0.24], 0.028),
  ];
  return fitted(slot, [
    ["frame", SUNDOWN_INTERIOR.iron, iron],
    ["wood", SUNDOWN_INTERIOR.darkWood, wood],
    ["cushion", SUNDOWN_INTERIOR.cushion, cushion],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
  ]);
}

/**
 * A sleek ocean-liner window lounge booth: twin facing curved cream-enamel & mahogany banquettes with crimson cushions
 * flanking an inlaid brass-trimmed window table.
 */
export function loungeBooth(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint;
  const hw = w / 2, hd = d / 2;
  const darkWood: Manifold[] = [];
  const enamel: Manifold[] = [];
  const cushion: Manifold[] = [];
  const brass: Manifold[] = [];
  const iron: Manifold[] = [
    drum(0, 0, 0.26, 0, 0.04, 16),
    drum(0, 0, 0.06, 0.04, 0.72, 12),
  ];
  // Center table.
  darkWood.push(block([-0.46, 0.71, -hd + 0.14], [0.46, 0.77, hd - 0.14], 0.02));
  brass.push(block([-0.48, 0.72, -hd + 0.13], [0.48, 0.755, hd - 0.13], 0.01));
  // Left & right facing banquettes.
  for (const s of [-1, 1] as const) {
    const xIn = s * 0.64, xOut = s * (hw - 0.04);
    const [x0, x1] = [Math.min(xIn, xOut), Math.max(xIn, xOut)];
    const [b0, b1] = s > 0 ? [x1 - 0.18, x1] : [x0, x0 + 0.18];
    const [c0, c1] = s > 0 ? [x0 + 0.02, b0 + 0.02] : [b1 - 0.02, x1 - 0.02];
    enamel.push(block([x0, 0.06, -hd + 0.08], [x1, 0.42, hd - 0.08], 0.03));
    darkWood.push(block([b0, 0.4, -hd + 0.06], [b1, h, hd - 0.06], 0.035));
    cushion.push(
      block([c0, 0.41, -hd + 0.1], [c1, 0.5, hd - 0.1], 0.025),
      block([s > 0 ? b0 - 0.1 : b1, 0.5, -hd + 0.12], [s > 0 ? b0 + 0.02 : b1 + 0.1, h - 0.1, hd - 0.12], 0.025),
    );
    brass.push(
      block([x0, 0, -hd + 0.1], [x1, 0.06, hd - 0.1], 0.01),
      block([b0 - 0.01, h - 0.04, -hd + 0.08], [b1 + 0.01, h + 0.02, hd - 0.08], 0.015),
    );
  }
  return fitted(slot, [
    ["iron", SUNDOWN_INTERIOR.iron, iron],
    ["enamel", SUNDOWN_INTERIOR.enamelCream, enamel],
    ["wood", SUNDOWN_INTERIOR.darkWood, darkWood],
    ["cushion", SUNDOWN_INTERIOR.cushion, cushion],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
  ]);
}

/**
 * Performance dais (0.44 m high with a front entry step), lacquered mahogany upright piano with ivory/ebony keys,
 * brass pedals, music desk, and Osamu's upholstered piano bench.
 */
export function pianoStage(slot: PropSlot): Part[] {
  const [w, , d] = slot.footprint;
  const hw = w / 2, hd = d / 2, top = 0.44;
  const daisWood: Manifold[] = [
    block([-hw, 0, -hd], [hw, top, hd - 0.35], 0.025),
    block([-hw + 0.5, 0, hd - 0.36], [hw - 0.5, top / 2, hd], 0.02),
  ];
  const brass: Manifold[] = [
    block([-hw - 0.01, top - 0.04, hd - 0.37], [hw + 0.01, top + 0.005, hd - 0.34], 0.008),
  ];
  // Footlights recessed along the stage front edge.
  const bulbs: Manifold[] = [];
  for (const fx of [-1.4, 0, 1.4]) {
    brass.push(block([fx - 0.16, top, hd - 0.54], [fx + 0.16, top + 0.09, hd - 0.4], 0.015));
    bulbs.push(block([fx - 0.12, top + 0.015, hd - 0.56], [fx + 0.12, top + 0.075, hd - 0.52], 0.008));
  }
  // Upright piano standing on the back half of the dais, facing +z (toward Osamu & the bar).
  const pz = -hd + 0.72;
  const darkWood: Manifold[] = [
    block([-0.86, top, pz - 0.34], [0.86, top + 1.32, pz + 0.24], 0.03),
    block([-0.88, top + 1.28, pz - 0.36], [0.88, top + 1.36, pz + 0.28], 0.025),
    // Keybed shelf and sculpted cheek blocks.
    block([-0.84, top + 0.66, pz + 0.22], [0.84, top + 0.75, pz + 0.58], 0.018),
    block([-0.84, top + 0.74, pz + 0.22], [-0.74, top + 0.84, pz + 0.56], 0.012),
    block([0.74, top + 0.74, pz + 0.22], [0.84, top + 0.84, pz + 0.56], 0.012),
    // Front legs under the keybed.
    block([-0.8, top, pz + 0.42], [-0.72, top + 0.68, pz + 0.52], 0.015),
    block([0.72, top, pz + 0.42], [0.8, top + 0.68, pz + 0.52], 0.015),
    // Music desk.
    block([-0.52, top + 0.92, pz + 0.23], [0.52, top + 1.18, pz + 0.27], 0.008),
  ];
  const ivory: Manifold[] = [
    block([-0.73, top + 0.75, pz + 0.26], [0.73, top + 0.78, pz + 0.55], 0.004),
    // Sheet music page resting on the desk.
    block([-0.24, top + 0.94, pz + 0.265], [0.24, top + 1.15, pz + 0.285], 0.002),
  ];
  const ebony: Manifold[] = [];
  for (let x = -0.68, n = 0; x < 0.68; x += 0.068, n++) {
    if (n % 7 === 2 || n % 7 === 6) continue;
    ebony.push(block([x - 0.015, top + 0.778, pz + 0.26], [x + 0.015, top + 0.802, pz + 0.43], 0.003));
  }
  // Three brass foot pedals.
  for (const px of [-0.14, 0, 0.14]) {
    brass.push(block([px - 0.025, top + 0.05, pz + 0.22], [px + 0.025, top + 0.09, pz + 0.36], 0.008));
  }
  // Brass piano lamp perched on the upright crown illuminating the sheet music & ivory keys.
  brass.push(
    block([-0.22, top + 1.36, pz + 0.06], [0.22, top + 1.4, pz + 0.2], 0.008),
    bar([0, top + 1.38, pz + 0.14], [0, top + 1.54, pz + 0.18], 0.024),
    block([-0.28, top + 1.52, pz + 0.14], [0.28, top + 1.58, pz + 0.28], 0.015),
  );
  bulbs.push(block([-0.24, top + 1.505, pz + 0.16], [0.24, top + 1.53, pz + 0.26], 0.006));
  // Osamu's upholstered piano bench centered at local z = 0 (matches PIANO_STOOL).
  const seat = top + SEATS.CHAIR;
  const iron: Manifold[] = [];
  for (const [sx, sz] of [[-0.3, -0.15], [0.3, -0.15], [0.3, 0.15], [-0.3, 0.15]] as const) {
    iron.push(bar([sx, top, sz], [sx, seat - 0.06, sz], 0.036));
  }
  darkWood.push(block([-0.34, seat - 0.09, -0.19], [0.34, seat - 0.04, 0.19], 0.012));
  const cushion: Manifold[] = [block([-0.32, seat - 0.045, -0.17], [0.32, seat + 0.01, 0.17], 0.018)];

  return fitted(slot, [
    ["dais", SUNDOWN_INTERIOR.wood, daisWood],
    ["piano", SUNDOWN_INTERIOR.darkWood, darkWood],
    ["ivory", SUNDOWN_INTERIOR.ivory, ivory],
    ["ebony", SUNDOWN_INTERIOR.rubber, ebony],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
    ["iron", SUNDOWN_INTERIOR.iron, iron],
    ["cushion", SUNDOWN_INTERIOR.cushion, cushion],
    ["footlights", SUNDOWN_INTERIOR.amberStrip, bulbs],
  ]);
}

/**
 * Ruth Calloway's equatorial Solar Refractor Telescope on a stepped observatory dais: cast-iron octagonal pier,
 * brass setting circles, twin counterweights, long lacquered cream-and-brass optical tube aimed up through the Sun
 * Cupola (+z, +16°) with a ribbed dark solar-filter housing and finder scope.
 */
export function solarTelescope(slot: PropSlot): Part[] {
  const { Manifold } = manifold();
  const baseH = 0.22;
  const iron: Manifold[] = [
    // Stepped octagonal observatory plinth & heavy cast-iron equatorial pier.
    lathed([[0, 0], [1.18, 0], [1.18, baseH], [0, baseH]], 8, 22.5),
    lathed([[0, baseH], [0.42, baseH], [0.34, baseH + 0.22], [0.24, baseH + 1.05], [0.28, baseH + 1.18], [0, baseH + 1.18]], 16),
    // Equatorial fork & counterweight shaft.
    block([-0.22, baseH + 1.15, -0.18], [0.22, baseH + 1.56, 0.18], 0.04),
    bar([0, baseH + 1.46, 0], [-0.52, baseH + 1.24, -0.18], 0.036),
    drum(-0.46, -0.15, 0.13, baseH + 1.16, baseH + 1.34, 16),
  ];
  const brass: Manifold[] = [
    hoop(1.12, 1.22, baseH - 0.04, baseH + 0.02, 8).rotate([0, 22.5, 0]),
    hoop(0.26, 0.35, baseH + 1.05, baseH + 1.15, 20),
    // Declination & right-ascension setting circles.
    Manifold.cylinder(0.06, 0.26, 0.26, 24, true).rotate([0, 90, 0]).translate([0.22, baseH + 1.46, 0]),
    // Telescope tube bands, focuser drawtube, and eyepiece.
    Manifold.cylinder(0.14, 0.195, 0.195, 24, true).rotate([-16, 0, 0]).translate([0, baseH + 1.62, 0.12]),
    Manifold.cylinder(0.14, 0.185, 0.185, 24, true).rotate([-16, 0, 0]).translate([0, baseH + 1.82, 0.82]),
    Manifold.cylinder(0.32, 0.08, 0.06, 18, true).rotate([-16, 0, 0]).translate([0, baseH + 1.38, -0.68]),
    Manifold.cylinder(0.14, 0.045, 0.045, 16, true).rotate([-16, 0, 0]).translate([0, baseH + 1.33, -0.88]),
    // Finder scope mounted alongside the main barrel.
    Manifold.cylinder(0.85, 0.045, 0.04, 14, true).rotate([-16, 0, 0]).translate([0.22, baseH + 1.86, 0.18]),
  ];
  const enamel: Manifold[] = [
    // Main lacquered cream refractor tube aimed south (+z) and upward (+16°).
    Manifold.cylinder(1.75, 0.175, 0.14, 24, true).rotate([-16, 0, 0]).translate([0, baseH + 1.68, 0.32]),
  ];
  // Ribbed dark graphite solar-filter hood at the sunward objective lens.
  const filter: Manifold[] = [
    Manifold.cylinder(0.32, 0.22, 0.19, 24, true).rotate([-16, 0, 0]).translate([0, baseH + 1.94, 1.16]),
  ];
  const glowRing: Manifold[] = [
    Manifold.cylinder(0.03, 0.16, 0.16, 20, true).rotate([-16, 0, 0]).translate([0, baseH + 1.98, 1.32]),
  ];
  return fitted(slot, [
    ["pier", SUNDOWN_INTERIOR.iron, iron],
    ["tube", SUNDOWN_INTERIOR.enamelCream, enamel],
    ["filter", SUNDOWN_INTERIOR.rubber, filter],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
    ["lens", SUNDOWN_INTERIOR.amberStrip, glowRing],
  ]);
}

/**
 * A sleek mid-century orbital observatory recliner: brushed chrome & brass tubular sled frame, curved mahogany
 * armrests, plush ribbed crimson upholstery cushion, and cream headrest bolster aimed at the 54° Sun.
 */
export function deckLounger(slot: PropSlot): Part[] {
  const { Manifold } = manifold();
  const chrome: Manifold[] = [];
  const brass: Manifold[] = [];
  const wood: Manifold[] = [];
  for (const s of [-1, 1] as const) {
    // Tubular brushed-chrome sled runners and diagonal recliner cradle struts.
    chrome.push(
      bar([s * 0.31, 0.03, -0.58], [s * 0.31, 0.03, 0.68], 0.036),
      bar([s * 0.31, 0.03, -0.54], [s * 0.31, 0.42, -0.46], 0.034),
      bar([s * 0.31, 0.03, 0.64], [s * 0.31, 0.34, 0.56], 0.034),
      bar([s * 0.31, 0.34, 0.56], [s * 0.31, 0.44, -0.34], 0.036),
      bar([s * 0.31, 0.44, -0.34], [s * 0.31, 0.88, -0.74], 0.036),
    );
    // Curved dark-mahogany armrests on brass stanchions.
    brass.push(
      bar([s * 0.33, 0.38, -0.26], [s * 0.33, 0.56, -0.26], 0.022),
      bar([s * 0.33, 0.35, 0.24], [s * 0.33, 0.54, 0.24], 0.022),
    );
    wood.push(
      block([s * 0.33 - 0.036, 0.54, -0.32], [s * 0.33 + 0.036, 0.585, 0.28], 0.012),
    );
  }
  chrome.push(
    bar([-0.31, 0.03, 0.64], [0.31, 0.03, 0.64], 0.032),
    bar([-0.31, 0.03, -0.54], [0.31, 0.03, -0.54], 0.032),
  );
  // Moulded cream-enamel shell cradling plush ribbed crimson cushions + bolster headrest.
  const shell: Manifold[] = [
    Manifold.cube([0.6, 0.04, 1.06], true).rotate([-10, 0, 0]).translate([0, 0.36, 0.16]),
    Manifold.cube([0.6, 0.04, 0.72], true).rotate([46, 0, 0]).translate([0, 0.62, -0.5]),
  ];
  const cushion: Manifold[] = [
    Manifold.cube([0.56, 0.09, 1.02], true).rotate([-10, 0, 0]).translate([0, 0.41, 0.16]),
    Manifold.cube([0.56, 0.09, 0.68], true).rotate([46, 0, 0]).translate([0, 0.66, -0.47]),
  ];
  const piping: Manifold[] = [-0.2, 0, 0.2].flatMap(z => [
    Manifold.cube([0.57, 0.018, 0.03], true).translate([0, 0.045, z]).rotate([-10, 0, 0]).translate([0, 0.41, 0.16]),
  ]);
  const pillow: Manifold[] = [
    Manifold.cylinder(0.46, 0.075, 0.075, 16, true).rotate([0, 90, 0]).translate([0, 0.84, -0.62]),
  ];
  return fitted(slot, [
    ["chrome", SUNDOWN_INTERIOR.chrome, chrome],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
    ["wood", SUNDOWN_INTERIOR.darkWood, wood],
    ["shell", SUNDOWN_INTERIOR.enamelCream, shell],
    ["cushion", SUNDOWN_INTERIOR.cushion, cushion],
    ["piping", SUNDOWN_INTERIOR.canvas, piping],
    ["pillow", SUNDOWN_INTERIOR.enamelCream, pillow],
  ]);
}

/**
 * Henrietta Luo's counting desk, the office she sits at in the High Room's north-west corner: a mahogany pedestal desk
 * 2 m by 0.95 m and 0.78 m high, its writing top inlaid in green leather. Its captain's side (+z) is a closed front of
 * raised panels over a brass inlay band; her side (−z) has a kneehole between two pedestals of drawers. On the top a
 * banker's lamp, the house ledger open in front of her and a tray of the house's chips. The house safe stands behind
 * her (houseSafe).
 * She stood in an L-shaped brass teller cage here, serving through a window in its bars. Nobody could go in or saw why
 * she was shut in, and from the room it read as a pen in the corner; its counter also crowded the spot she stood on.
 * The safe built into the desk as its right pedestal read from the captain's side as a grey box bolted to the wood.
 */
export function cashierDesk(slot: PropSlot): Part[] {
  const [w, , d] = slot.footprint;
  const hw = w / 2, hd = d / 2, top = 0.78, slab = 0.05, ped = 0.5;
  const pedestals = [-1, 1].map(s => [s < 0 ? -hw + 0.03 : hw - 0.03 - ped, s < 0 ? -hw + 0.03 + ped : hw - 0.03] as const);
  const darkWood: Manifold[] = [
    block([-hw, top - slab, -hd], [hw, top, hd], 0.015),
    // The pedestals on their plinths, and the front between them on the captain's side.
    ...pedestals.flatMap(([x0, x1]) => [block([x0, 0.06, -hd + 0.03], [x1, top - slab, hd - 0.03], 0.02), block([x0 + 0.03, 0, -hd + 0.06], [x1 - 0.03, 0.06, hd - 0.06], 0.01)]),
    block([-hw + 0.03 + ped, 0.24, hd - 0.08], [hw - 0.03 - ped, top - slab, hd - 0.03], 0.015),
  ];
  // Raised panels in a lighter wood: three drawer fronts on each pedestal toward her, one panel on each part of the front.
  const panels: Manifold[] = [
    ...pedestals.flatMap(([x0, x1]) => [0.08, 0.3, 0.5].map(y => block([x0 + 0.04, y, -hd + 0.01], [x1 - 0.04, y + 0.18, -hd + 0.03], 0.01))),
    ...pedestals.map(([x0, x1]) => block([x0 + 0.06, 0.12, hd - 0.03], [x1 - 0.06, top - slab - 0.16, hd - 0.01], 0.01)),
    block([-hw + 0.03 + ped + 0.06, 0.3, hd - 0.03], [hw - 0.03 - ped - 0.06, top - slab - 0.16, hd - 0.01], 0.01),
  ];
  const lampX = -hw + 0.32;
  const brass: Manifold[] = [
    // Inlay band along the captain's side, and a thin edge round the top.
    block([-hw + 0.06, top - slab - 0.1, hd - 0.025], [hw - 0.06, top - slab - 0.08, hd - 0.015], 0.004),
    block([-hw - 0.005, top - 0.012, -hd - 0.005], [hw + 0.005, top - 0.004, hd + 0.005], 0.003),
    // Drawer pulls.
    ...pedestals.flatMap(([x0, x1]) => [0.17, 0.39, 0.59].map(y => block([(x0 + x1) / 2 - 0.07, y, -hd - 0.005], [(x0 + x1) / 2 + 0.07, y + 0.02, -hd + 0.012], 0.004))),
    // The banker's lamp at her right, its stem; the chip tray at her left.
    drum(lampX, -hd + 0.28, 0.08, top, top + 0.03, 16),
    bar([lampX, top + 0.03, -hd + 0.28], [lampX, top + 0.32, -hd + 0.28], 0.014),
    block([0.42, top, -0.12], [0.82, top + 0.012, 0.12], 0.004),
  ];
  const leather: Manifold[] = [block([-hw + 0.12, top, -hd + 0.1], [hw - 0.12, top + 0.004, hd - 0.12], 0.002)];
  const lampShade: Manifold[] = [block([lampX - 0.15, top + 0.3, -hd + 0.2], [lampX + 0.15, top + 0.38, -hd + 0.36], 0.02)];
  const lampGlow: Manifold[] = [block([lampX - 0.12, top + 0.28, -hd + 0.22], [lampX + 0.12, top + 0.31, -hd + 0.34], 0.006)];
  // The ledger open toward her: a crimson binding under two ivory leaves.
  const binding: Manifold[] = [block([-0.34, top + 0.004, -0.3], [0.34, top + 0.018, 0.12], 0.004)];
  const pages: Manifold[] = [-1, 1].map(s => block([s > 0 ? 0.01 : -0.32, top + 0.018, -0.28], [s > 0 ? 0.32 : -0.01, top + 0.03, 0.1], 0.003));
  // Stacks of the house's chips on the tray, cream and ruby by turns, at uneven heights.
  const creamChips: Manifold[] = [], rubyChips: Manifold[] = [];
  [[0.5, -0.05, 0.07], [0.6, 0.05, 0.1], [0.7, -0.05, 0.05], [0.5, 0.05, 0.04], [0.6, -0.05, 0.08], [0.74, 0.06, 0.06]].forEach(([x, z, tall], k) =>
    (k % 2 === 0 ? creamChips : rubyChips).push(drum(x!, z!, 0.028, top + 0.012, top + 0.012 + tall!, 16)));
  return fitted(slot, [
    ["wood", SUNDOWN_INTERIOR.darkWood, darkWood],
    ["panels", SUNDOWN_INTERIOR.wood, panels],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
    ["leather", SUNDOWN_INTERIOR.baize, leather],
    ["binding", SUNDOWN_INTERIOR.cushion, binding],
    ["pages", SUNDOWN_INTERIOR.ivory, pages],
    ["chips-cream", SUNDOWN_INTERIOR.ivory, creamChips],
    ["chips-ruby", SUNDOWN_INTERIOR.bottleRuby, rubyChips],
    ["shade", SUNDOWN_INTERIOR.bottleGreen, lampShade],
    ["lamp-glow", SUNDOWN_INTERIOR.amberStrip, lampGlow],
  ]);
}

/**
 * The house safe behind Henrietta's desk: a blackened iron strongbox on a plinth, its door on the front (+z) set in a
 * bevelled frame with brass hinge straps, a brass combination dial over a three-spoke handle wheel, and a brass
 * nameplate band across the top. The footprint is the safe's.
 */
export function houseSafe(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint;
  const hw = w / 2, hd = d / 2, plinth = 0.08;
  const iron: Manifold[] = [
    block([-hw + 0.03, 0, -hd + 0.03], [hw - 0.03, plinth, hd - 0.03], 0.01),
    block([-hw, plinth, -hd], [hw, h, hd], 0.04),
    // The door, standing proud of its frame.
    block([-hw + 0.1, plinth + 0.1, hd - 0.01], [hw - 0.1, h - 0.16, hd + 0.03], 0.02),
  ];
  const doorY = (plinth + 0.1 + h - 0.16) / 2, wheelY = doorY - 0.16;
  const brass: Manifold[] = [
    // Hinge straps on the door's left edge, the nameplate band, the dial and the handle wheel's hub and spokes.
    ...[plinth + 0.25, h - 0.36].map(y => block([-hw + 0.06, y, hd + 0.025], [-hw + 0.28, y + 0.05, hd + 0.04], 0.006)),
    block([-hw + 0.14, h - 0.12, hd - 0.005], [hw - 0.14, h - 0.06, hd + 0.01], 0.004),
    manifold().Manifold.cylinder(0.035, 0.08, 0.08, 24, true).rotate([90, 0, 0]).translate([0, doorY + 0.12, hd + 0.045]),
    manifold().Manifold.cylinder(0.04, 0.035, 0.035, 12, true).rotate([90, 0, 0]).translate([0, wheelY, hd + 0.05]),
    ...[0, 120, 240].map(a => bar([0, wheelY, hd + 0.06], [Math.sin(a * Math.PI / 180) * 0.15, wheelY + Math.cos(a * Math.PI / 180) * 0.15, hd + 0.06], 0.012)),
  ];
  return fitted(slot, [
    ["iron", SUNDOWN_INTERIOR.iron, iron],
    ["brass", SUNDOWN_INTERIOR.brass, brass],
  ]);
}

/** Pearl's working Pay Dirt arcade cabinet (reuses build/decor/paydirt.ts verbatim). */
export function payDirtMachine(slot: PropSlot): Part[] {
  const matrix = compose(slot.at, yawQuat(slot.yaw));
  return payDirtCabinet().map(part => ({ ...part, name: `${slot.id}-${part.name}`, mesh: transform(part.mesh, matrix) }));
}

/** Pearl's dead spare Pay Dirt cabinet (dark screen, awaiting capacitors from the Sun Dipper). */
export function payDirtSpare(slot: PropSlot): Part[] {
  const matrix = compose(slot.at, yawQuat(slot.yaw));
  return payDirtCabinet()
    .filter(part => !part.name.startsWith("cabinet-screen"))
    .map(part => ({ ...part, name: `${slot.id}-${part.name}`, mesh: transform(part.mesh, matrix) }));
}
