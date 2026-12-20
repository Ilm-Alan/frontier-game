// Sundown (src/shared/sundown.ts holds its measures; depot-shape.ts `sundown` its flight solids): the old sunward
// line's solar observatory and promenade station, orbiting low over Sol so the 54° sun stands forever half set across
// its south glazing. Flight draws `depot:SUNDOWN` + `:rooms` + `:floods`; ground windows look out onto `depot:SUNDOWN`
// with the walked rooms cleanly carved out by build/space/depots.ts.
//
// Brief. What it is: a pressurized golden-age orbital promenade and heliophysics turnaround sixty years old, engineered
// to survive close to Sol and sell the view. What it is made of: a streamlined cream-enamel promenade hull capped on
// the west by a ribbed hemispherical pressure bulkhead and heliophysics plasma-probe booms, ringed with terracotta and
// brass livery bands and structural graphite ribs, with deep arched south observation bays shaded by exterior
// brise-soleil thermal vanes; a protruding faceted Sun Cupola on the south face under a proud ribbed dorsal observatory
// rotunda dome; a dorsal mechanical spine piping waste heat aft into the High Room hull and an armored service conduit;
// an open structural lattice keel truss displaying four ribbed insulated cryo-coolant spheres above a sleek mirrored
// ventral solar chin baffle; twin colossal shaded north heat-rejection radiator wings in dark heat-sink graphite glowing
// molten-orange along dense heat-pipe manifolds on ochre truss booms; two railed east docking berths with brass collars,
// floodlights and magnetic skiff cradles; and a tall tapered dorsal spire carrying a silver heliophysics dish and the
// brass-ringed Half-Sun orbital beacon. Every flight-only glowing window pane stands inside the walked rooms' cut volume
// so ground windows see straight out onto Sol, the docking berths and the glowing north radiator wings with zero blockers.
import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import type { Paint } from "../core/mesh";
import { glow, lampOf } from "../core/paint";
import type { DepotShape } from "../../src/shared/depot-shape";
import { BEACON, BERTHS, HIGH_ROOM, LONG_BAR, SKIFFS, SUN_CUPOLA, SUN_DECK } from "../../src/shared/sundown";
import { handrail, Rig } from "../station/rigging";
import { type Assembly, authoredBox, bar, block, drum } from "./faraday-kit";
import { boxMap } from "./plating";
import { boxBand, boxTruss, collarLip, DEPOT_PAINT, ellipsoidBand, ellipsoidFrame, ellipsoidLocal, hoop, inFrame, Kit, lampAt, lathed, plainBox, rigInto } from "./depot-kit";

/** Sundown's own luminous emblem paint beside the shared depot finishes. */
const HALF_SUN_GLOW: Paint = glow("molten");

/** A sleek golden-age teardrop skiff clamped onto an exterior docking cradle at (x, y, z). */
function dockedSkiff(kit: Kit, x: number, y: number, z: number, yaw: number, band: "band" | "liveryStripe" | "livery"): void {
  const { Manifold } = manifold();
  const place = (m: Manifold) => m.rotate([0, (yaw * 180) / Math.PI, 0]).translate([x, y, z]);
  const hull = lathed([[0, -3.3], [0.36, -2.95], [0.68, -2.0], [0.78, -0.6], [0.74, 0.85], [0.52, 2.25], [0.22, 3.1], [0, 3.25]], 24)
    .rotate([90, 0, 0]).translate([0, 1.15, 0]);
  kit.put("hullLight", place(hull));
  kit.put(band,
    place(lathed([[0.76, -0.25], [0.81, -0.25], [0.81, 0.52], [0.76, 0.52]], 24).rotate([90, 0, 0]).translate([0, 1.15, 0])),
    place(block([-2.15, 1.0, -1.45], [2.15, 1.14, -0.25], 0.05)),
  );
  kit.put("pane", place(Manifold.sphere(1, 20).scale([0.48, 0.4, 0.88]).translate([0, 1.76, 0.95])));
  kit.put("structure",
    place(block([-0.07, 1.5, -3.05], [0.07, 2.55, -1.95], 0.03)),
    place(Manifold.cylinder(0.55, 0.44, 0.32, 16, true).translate([0, 1.15, -3.25])),
  );
  kit.put("brass", place(Manifold.cylinder(0.32, 0.32, 0.46, 16, true).translate([0, 1.15, -3.5])));
  kit.put("amber", place(Manifold.sphere(0.14, 10).translate([0, 2.6, -2.5])));
  for (const s of [-1, 1]) {
    kit.put("iron",
      place(bar([s * 0.58, 0.05, -1.9], [s * 0.58, 0.05, 1.7], 0.11)),
      place(bar([s * 0.58, 0.1, -1.2], [s * 0.42, 0.72, -1.2], 0.08)),
      place(bar([s * 0.58, 0.1, 1.1], [s * 0.42, 0.72, 1.1], 0.08)),
    );
  }
}

/** A recessed panoramic window bay cut into a south hull face. */
function southWindowCut(x0: number, x1: number, y0: number, y1: number, zFace: number): Manifold {
  return block([x0, y0, zFace - 1.5], [x1, y1, zFace + 0.8], 0.18);
}

/**
 * Sundown's orbital exterior into `assembly`; `lit` receives approach floods that cast light in flight (`:floods`).
 * Walked room volumes are carved out by build/space/depots.ts `cutDepot` (margin 0.61 m beyond room floor bounds).
 * All flight-only glowing window panes sit strictly inside that cut volume so ground windows never see them.
 */
export function buildSundown(assembly: Assembly, shape: DepotShape, lit: Assembly): void {
  const { Manifold } = manifold();
  const kit = new Kit();
  const lamps = new Kit();
  const rig = new Rig();
  const one = (name: string) => shape.boxes.find(b => b.name === name)!;
  const ball = (name: string) => shape.ellipsoids.find(e => e.name === name)!;

  // ---- 1. Main streamlined Promenade Hull, Dorsal Spine, Sun Deck Wing, Aft High Room & West Bulkhead ------
  const hall = one("hall");
  const spine = one("dorsal-spine");
  const sunWing = one("sun-deck-wing");
  const highHull = one("high-room-hull");
  const conduit = one("service-conduit");

  const southZ = hall.center[2] + hall.half[2]; // 9.0 (rooms' south wall is 8.0, hollow reaches 8.61)
  const eastX = hall.center[0] + hall.half[0]; // 27.0 (Sun Deck east wall is 26.0, hollow reaches 26.61)
  const northHighZ = highHull.center[2] - highHull.half[2]; // -23.0 (High Room north wall is -22.0, hollow -22.61)
  const northSunZ = sunWing.center[2] - sunWing.half[2]; // -19.0 (Sun Deck north wall is -18.0, hollow -18.61)

  const cx = SUN_CUPOLA.along, cw = SUN_CUPOLA.width / 2;
  const cupolaMouthCut = block([cx - cw - 0.15, -2.5, SUN_DECK.z1 - 0.4], [cx + cw + 0.15, 7.55, southZ + 0.6], 0.08);
  const cupolaBandCut = block([cx - cw - 0.35, -2.5, SUN_DECK.z1 + 0.2], [cx + cw + 0.35, 7.6, southZ + 0.6], 0);

  // South Long Bar arched/rounded observation bays: flight glow strictly inside hollow (z = 8.15..8.45 < 8.61).
  const hallCuts: Manifold[] = [];
  const southBays = [-22, -16, -10, -4, 2] as const;
  for (const bx of southBays) {
    hallCuts.push(southWindowCut(bx - 2.3, bx + 2.3, 1.1, 8.3, southZ));
    // Layered warm flight window backing with recessed dark vertical mullions & warm upper transom band.
    kit.put("window", block([bx - 2.18, 1.25, LONG_BAR.z1 + 0.16], [bx + 2.18, 5.4, LONG_BAR.z1 + 0.44], 0.04));
    kit.put("windowDim", block([bx - 2.18, 5.55, LONG_BAR.z1 + 0.16], [bx + 2.18, 8.15, LONG_BAR.z1 + 0.44], 0.04));
    kit.put("iron",
      block([bx - 0.08, 1.2, LONG_BAR.z1 + 0.45], [bx + 0.08, 8.2, LONG_BAR.z1 + 0.56], 0.01),
      block([bx - 2.2, 5.38, LONG_BAR.z1 + 0.45], [bx + 2.2, 5.57, LONG_BAR.z1 + 0.56], 0.01),
    );
    // Exterior graphite surround frame, brass sill ledge, and brise-soleil thermal shade louvers on upper half.
    kit.put("structure",
      block([bx - 2.52, 0.9, southZ - 0.16], [bx + 2.52, 8.54, southZ + 0.16], 0.06)
        .subtract(block([bx - 2.26, 1.16, southZ - 0.6], [bx + 2.26, 8.28, southZ + 0.6], 0.14)),
    );
    for (let y = 4.5; y <= 8.0; y += 0.64) {
      kit.put("iron", block([bx - 2.32, y - 0.045, southZ + 0.05], [bx + 2.32, y + 0.045, southZ + 0.54], 0.01));
    }
    kit.put("brass", block([bx - 2.45, 0.78, southZ - 0.04], [bx + 2.45, 0.96, southZ + 0.28], 0.02));
  }

  // East Sun Deck arrival windows (looking out onto the berths & docked skiffs): flight glow inside hollow (x = 26.15..26.45).
  for (const bz of [-9.0, -3.5, 2.0]) {
    hallCuts.push(block([eastX - 1.5, 1.1, bz - 1.9], [eastX + 0.8, 7.9, bz + 1.9], 0.16));
    kit.put("window", block([SUN_DECK.x1 + 0.16, 1.25, bz - 1.75], [SUN_DECK.x1 + 0.44, 7.75, bz + 1.75], 0.04));
    kit.put("iron", block([SUN_DECK.x1 + 0.45, 1.2, bz - 0.08], [SUN_DECK.x1 + 0.56, 7.8, bz + 0.08], 0.01));
    kit.put("structure",
      block([eastX - 0.16, 0.9, bz - 2.12], [eastX + 0.16, 8.12, bz + 2.12], 0.05)
        .subtract(block([eastX - 0.6, 1.16, bz - 1.86], [eastX + 0.6, 7.86, bz + 1.86], 0.12)),
    );
  }

  // Cut out the entire Sun Cupola mouth from the main hull (including the -2.2 m observation well below floor y = 0).
  hallCuts.push(cupolaMouthCut);
  assembly.add("hall", authoredBox(hall).subtract(Manifold.union(hallCuts)), DEPOT_PAINT.hullLight, boxMap(hall.center));

  // Dorsal mechanical spine & copper thermal transfer headers running along the Long Bar roof.
  assembly.add("dorsal-spine", authoredBox(spine), DEPOT_PAINT.structure, boxMap(spine.center));
  for (let x = -23; x <= 3; x += 6.5) {
    kit.put("copper", drum(x, -1.5, 1.15, 12.6, 13.7, 20));
    kit.put("brass", hoop(1.12, 1.28, 13.1, 13.32, 20).translate([x, 0, -1.5]));
  }
  for (const dz of [-1.2, 1.2]) {
    kit.put("copper", bar([-24.5, 13.45, -1.5 + dz], [5.5, 13.45, -1.5 + dz], 0.24));
  }

  // Sculpted west hemispherical pressure bulkhead dome + attitude verniers + twin heliophysics plasma-probe booms.
  const westCap = ball("west-bulkhead");
  const westDome = inFrame(ellipsoidFrame(westCap), ellipsoidLocal(westCap, 0, 44))
    .intersect(block([-42, -8, -14], [-27.05, 16, 14], 0));
  assembly.add("west-bulkhead", westDome, DEPOT_PAINT.hullLight, boxMap(westCap.center));
  kit.put("band",
    ellipsoidBand(westCap, 0, -1.6, 0.9, 0.16, 44).intersect(block([-42, -8, -14], [-27.25, 16, 14], 0)),
    ellipsoidBand(westCap, 1, 0, 0.85, 0.16, 44).intersect(block([-42, -8, -14], [-27.25, 16, 14], 0)),
  );
  kit.put("brass",
    ellipsoidBand(westCap, 0, -0.65, 0.22, 0.2, 44).intersect(block([-42, -8, -14], [-27.25, 16, 14], 0)),
    ellipsoidBand(westCap, 0, -2.55, 0.22, 0.2, 44).intersect(block([-42, -8, -14], [-27.25, 16, 14], 0)),
  );
  // Central copper pressure boss & slender west heliophysics telemetry truss boom.
  kit.put("copper", lathed([[0, 0], [1.75, 0], [1.6, 1.2], [0.9, 1.8], [0, 1.8]], 24).rotate([0, 0, 90]).translate([-31.6, 5.4, -0.9]));
  const westBoom = one("west-probe-boom");
  boxTruss(kit, { ...westBoom, half: [4.8, 0.72, 0.72] }, "structure", "iron", 0.2, 2.4);
  for (const x of [-34.0, -37.2, -39.8]) {
    kit.put("brass", hoop(1.05, 1.22, -0.1, 0.1, 24).rotate([0, 0, 90]).translate([x, 5.2, -1.0]));
  }
  kit.put("amber", Manifold.sphere(0.42, 14).translate([-40.8, 5.2, -1.0]));
  // Upper & lower vernier thruster pods on the west bulkhead shoulders.
  for (const dy of [-3.2, 3.2]) {
    kit.put("structure", block([-31.4, 5.4 + dy - 0.55, -2.1], [-28.8, 5.4 + dy + 0.55, 0.3], 0.12));
    kit.put("brass", drum(-30.6, -0.9, 0.34, 5.4 + dy + (dy > 0 ? 0.5 : -1.1), 5.4 + dy + (dy > 0 ? 1.1 : -0.5), 14));
  }

  // Sun Deck northern wing (north windows onto the glowing radiators; flight glow strictly inside hollow > -18.61).
  const sunNorthCuts: Manifold[] = [];
  for (const bx of [15.2, 20.6]) {
    sunNorthCuts.push(block([bx - 2.0, 1.2, northSunZ - 0.8], [bx + 2.0, 7.0, northSunZ + 1.5], 0.16));
    kit.put("windowDim", block([bx - 1.85, 1.35, SUN_DECK.z0 - 0.44], [bx + 1.85, 6.85, SUN_DECK.z0 - 0.16], 0.04));
    kit.put("structure",
      block([bx - 2.22, 1.0, northSunZ - 0.16], [bx + 2.22, 7.22, northSunZ + 0.16], 0.05)
        .subtract(block([bx - 1.96, 1.26, northSunZ - 0.6], [bx + 1.96, 6.96, northSunZ + 0.6], 0.12)),
    );
  }
  assembly.add("sun-deck-wing", authoredBox(sunWing).subtract(Manifold.union(sunNorthCuts)), DEPOT_PAINT.hullLight, boxMap(sunWing.center));

  // Aft High Room pressure hull (north viewports overlooking the glowing ember radiator wings; flight glow > -22.61).
  const highCuts: Manifold[] = [];
  for (const bx of [-19, -14, -9]) {
    highCuts.push(block([bx - 1.8, 1.1, northHighZ - 0.8], [bx + 1.8, 6.4, northHighZ + 1.5], 0.16));
    kit.put("windowDim", block([bx - 1.65, 1.25, HIGH_ROOM.z0 - 0.44], [bx + 1.65, 6.25, HIGH_ROOM.z0 - 0.16], 0.04));
    kit.put("structure",
      block([bx - 2.02, 0.92, northHighZ - 0.16], [bx + 2.02, 6.6, northHighZ + 0.16], 0.05)
        .subtract(block([bx - 1.76, 1.16, northHighZ - 0.6], [bx + 1.76, 6.36, northHighZ + 0.6], 0.12)),
    );
  }
  assembly.add("high-room-hull", authoredBox(highHull).subtract(Manifold.union(highCuts)), DEPOT_PAINT.hull, boxMap(highHull.center));

  // Armored service conduit linking the Sun Deck and High Room behind The Long Bar.
  assembly.add("service-conduit", authoredBox(conduit), DEPOT_PAINT.structure, boxMap(conduit.center));
  for (let x = -3.5; x <= 5.5; x += 2.25) {
    kit.put("iron", block([x - 0.18, conduit.center[1] - conduit.half[1] - 0.18, conduit.center[2] - conduit.half[2] - 0.18],
      [x + 0.18, conduit.center[1] + conduit.half[1] + 0.18, conduit.center[2] + conduit.half[2] + 0.18], 0.05));
  }
  for (const dz of [-0.9, 0.9]) {
    kit.put("copper", bar([-4.5, 4.9, -15 + dz], [6.5, 4.9, -15 + dz], 0.24));
  }

  // Structural graphite hull ribs between window bays + terracotta & brass livery bands (cut cleanly clear of the Sun Cupola!).
  for (const x of [-25, -19, -13, -7, -1, 5, 24.8]) {
    kit.put("structure", boxBand(hall, 0, x - hall.center[0], 0.54, 0.24));
  }
  kit.put("band",
    boxBand(hall, 1, -4.95, 1.0, 0.14).subtract(cupolaBandCut),
    boxBand(hall, 1, 4.35, 1.0, 0.14).subtract(cupolaBandCut),
    boxBand(highHull, 1, 3.05, 0.85, 0.14),
  );
  kit.put("brass",
    boxBand(hall, 1, 3.7, 0.22, 0.19).subtract(cupolaBandCut),
    boxBand(hall, 1, -4.3, 0.22, 0.19).subtract(cupolaBandCut),
  );

  // ---- 2. Protruding Faceted Sun Cupola & Proud Ribbed Dorsal Observatory Rotunda Dome ----------------------
  // Interior cupola runs z = 8.0..11.0, x = 10..22 -> 11.4..20.6, y = -2.2..7.2 -> 1.4..6.4.
  // Exterior shell wraps strictly outside those bounds so ground views see straight out onto the 54° Sun!
  const cz = southZ; // 9.0
  const cupolaShell = Manifold.hull([
    block([cx - cw - 0.45, -2.4, cz - 0.15], [cx + cw + 0.45, 7.6, cz + 0.25], 0.16),
    block([cx - cw + 1.05, 1.05, SUN_DECK.z1 + 3.05], [cx + cw - 1.05, 6.75, SUN_DECK.z1 + 3.4], 0.16),
  ]);
  const cupolaCut = Manifold.hull([
    block([cx - cw + 0.05, -2.15, cz - 0.6], [cx + cw - 0.05, 7.22, cz + 0.3], 0.06),
    block([cx - cw + 1.42, 1.42, SUN_DECK.z1 + 2.7], [cx + cw - 1.42, 6.38, SUN_DECK.z1 + 3.9], 0.06),
  ]);
  kit.put("structure", cupolaShell.subtract(cupolaCut));
  // Flight-only warm cupola glow sits strictly inside hollow (z = 8.15..8.45 < 8.61) so ground views never see it!
  kit.put("window", block([cx - cw + 0.3, 0.4, SUN_DECK.z1 + 0.16], [cx + cw - 0.3, 7.0, SUN_DECK.z1 + 0.44], 0.04));
  // Exterior sloped brise-soleil brow visor perched ABOVE the cupola head (shades deep floor slightly, clears eye-level Sun).
  kit.put("band", block([cx - cw + 0.8, 6.72, SUN_DECK.z1 + 3.1], [cx + cw - 0.8, 7.02, SUN_DECK.z1 + 4.35], 0.06));
  kit.put("brass", block([cx - cw + 0.9, 6.66, SUN_DECK.z1 + 4.25], [cx + cw - 0.9, 6.84, SUN_DECK.z1 + 4.46], 0.02));
  // Heavy flanking cheek struts tying the Sun Cupola cleanly down into the keel (clear of the lower sloping glass).
  for (const s of [-1, 1]) {
    kit.put("structure", bar([cx + s * (cw - 0.6), -2.8, cz - 1.4], [cx + s * (cw - 0.9), 1.0, SUN_DECK.z1 + 3.1], 0.34));
  }

  // Proud ribbed dorsal observatory rotunda dome rising cleanly above the Sun Deck skylight (y = 11.4..16.2).
  const crown = ball("observatory-crown");
  const crownBaseY = 11.55;
  const crownSolid = inFrame(ellipsoidFrame(crown), ellipsoidLocal(crown, 0, 48))
    .intersect(block([-50, crownBaseY, -50], [50, 24, 50], 0));
  const crownAperture = block([crown.center[0] - 6.0, crownBaseY - 0.3, crown.center[2] - 3.9], [crown.center[0] + 6.0, 17.5, crown.center[2] + 3.9], 0.45);
  assembly.add("observatory-crown", crownSolid.subtract(crownAperture), DEPOT_PAINT.hullLight, boxMap(crown.center));
  // Recessed transparent dome glazing (-0.08 m) and proud brass meridian arches (+0.11 m) + terracotta rotunda collar.
  const crownPane = inFrame(ellipsoidFrame(crown), ellipsoidLocal(crown, -0.08, 48))
    .intersect(block([crown.center[0] - 6.1, crownBaseY + 0.1, crown.center[2] - 4.0], [crown.center[0] + 6.1, 17.0, crown.center[2] + 4.0], 0.2));
  const crownRibs = inFrame(ellipsoidFrame(crown), ellipsoidLocal(crown, 0.11, 48))
    .subtract(inFrame(ellipsoidFrame(crown), ellipsoidLocal(crown, -0.03, 48)))
    .intersect(block([-50, crownBaseY + 0.1, -50], [50, 24, 50], 0));
  kit.put("pane", crownPane);
  for (let x = crown.center[0] - 4.4; x <= crown.center[0] + 4.4; x += 2.2) {
    kit.put("brass", crownRibs.intersect(block([x - 0.15, crownBaseY + 0.1, -20], [x + 0.15, 17.2, 20], 0)));
  }
  for (const dz of [-1.8, 1.8]) {
    kit.put("brass", crownRibs.intersect(block([crown.center[0] - 8.8, crownBaseY + 0.1, crown.center[2] + dz - 0.12], [crown.center[0] + 8.8, 17.2, crown.center[2] + dz + 0.12], 0)));
  }
  kit.put("band", ellipsoidBand(crown, 1, 0.55, 0.72, 0.18, 48));
  kit.put("brass", ellipsoidBand(crown, 1, 1.15, 0.2, 0.22, 48));

  // ---- 3. Open Structural Keel Truss, Four Visible Cryo-Coolant Spheres & Sleek Ventral Chin Baffle --------
  const keel = one("keel");
  boxTruss(kit, { ...keel, half: [27.8, 3.8, 9.2] }, "structure", "iron", 0.52, 6);

  // Four prominently visible ribbed insulated cryo-coolant spheres slung along the open keel truss.
  for (const tank of shape.ellipsoids.filter(e => e.name.startsWith("coolant-tank-"))) {
    const [tx, ty, tz] = tank.center;
    assembly.add(tank.name, inFrame(ellipsoidFrame(tank), ellipsoidLocal(tank, 0, 40)), DEPOT_PAINT.insulation, boxMap(tank.center));
    kit.put("band", ellipsoidBand(tank, 1, 0, 0.76, 0.18, 40));
    kit.put("brass", ellipsoidBand(tank, 1, 1.45, 0.28, 0.15, 40), ellipsoidBand(tank, 1, -1.45, 0.28, 0.15, 40));
    kit.put("steel",
      hoop(3.8, 4.28, ty - 0.25, ty + 0.25, 32).translate([tx, 0, tz]),
      bar([tx, ty + 3.7, tz], [tx, -0.8, tz], 0.36),
    );
    kit.put("copper", bar([tx, ty, tz - 3.5], [tx, ty, -22.5], 0.34));
  }
  kit.put("copper",
    bar([-19, -6.4, -22.5], [19, -6.4, -22.5], 0.44),
    bar([-15, -6.4, -22.5], [-15, 2.5, -22.5], 0.44),
    bar([14, -6.4, -22.5], [14, 2.5, -22.5], 0.44),
  );

  // Sleek silver-mirror & ochre ventral solar chin baffle tucked under the keel lip (leaves the 4 spheres proudly visible!).
  const keelShield = one("keel-shield");
  kit.put("podOchre", inFrame(keelShield, block([-27.2, -2.05, -0.35], [27.2, 2.05, 0.35], 0.1)));
  for (let x = -24; x <= 24; x += 4.0) {
    kit.put("mirror", inFrame(keelShield, block([x - 1.72, -1.75, 0.28], [x + 1.72, 1.75, 0.56], 0.04)));
    kit.put("structure", inFrame(keelShield, block([x - 2.04, -2.18, -0.48], [x - 1.82, 2.18, 0.54], 0.03)));
  }
  for (const x of [-24, -12, 0, 12, 24]) {
    kit.put("iron",
      bar([x, -9.8, 4.8], [x, -7.2, -1.0], 0.3),
      bar([x, -11.4, 6.2], [x, -9.2, -1.0], 0.3),
    );
  }

  // ---- 4. Twin Shaded North Heat-Rejection Radiator Wings (dark graphite heat sinks + molten-orange manifolds)
  for (const [k, rx] of ([-15, 14] as const).entries()) {
    const boom = one(`rad-boom-${k}`);
    boxTruss(kit, { ...boom, half: [1.45, 1.45, 13.5] }, "podOchre", "iron", 0.3, 4.5);
    // Ribbed copper thermal accumulator drum at each boom root.
    kit.put("copper", drum(rx, -22.8, 1.9, -1.4, 6.4, 24));
    kit.put("brass", hoop(1.85, 2.15, 0.5, 1.0, 24).translate([rx, 0, -22.8]), hoop(1.85, 2.15, 4.1, 4.6, 24).translate([rx, 0, -22.8]));
    // Twin stepped dark-graphite radiator wings glowing molten-orange along dense heat-pipe manifolds.
    for (const dir of [-1, 1] as const) {
      const yBase = dir > 0 ? 4.4 : -14.8;
      const yTop = dir > 0 ? 19.6 : 0.4;
      const yMid = (yBase + yTop) / 2;
      // Stepped trapezoidal wing silhouette: inner bays full width (±9.1 m), outer tips stepped in (±6.6 m).
      const innerY0 = dir > 0 ? yBase : yMid;
      const innerY1 = dir > 0 ? yMid : yTop;
      const outerY0 = dir > 0 ? yMid : yBase;
      const outerY1 = dir > 0 ? yTop : yMid;
      for (const [wy0, wy1, halfW] of [[innerY0, innerY1, 9.1], [outerY0, outerY1, 6.6]] as const) {
        kit.put("copperDark",
          bar([rx - halfW, wy0, -37.0], [rx + halfW, wy0, -37.0], 0.3),
          bar([rx - halfW, wy1, -37.0], [rx + halfW, wy1, -37.0], 0.3),
          bar([rx - halfW, wy0, -37.0], [rx - halfW, wy1, -37.0], 0.28),
          bar([rx + halfW, wy0, -37.0], [rx + halfW, wy1, -37.0], 0.28),
        );
        for (const side of [-1, 1] as const) {
          const px0 = rx + (side < 0 ? -(halfW - 0.38) : 0.42);
          const px1 = rx + (side < 0 ? -0.42 : halfW - 0.38);
          // Dark heat-sink graphite fin plates (never chalk-white!) contrasting sharply with the molten heat-pipes.
          kit.put("scorched", block([px0, wy0 + 0.32, -37.14], [px1, wy1 - 0.32, -36.86], 0.03));
          for (let y = wy0 + 0.95; y < wy1 - 0.6; y += 1.25) {
            kit.put("moltenDim", block([px0 + 0.14, y - 0.11, -37.21], [px1 - 0.14, y + 0.11, -36.79], 0.01));
          }
        }
      }
      // Heavy copper central spine header + diagonal stays back to the boom.
      kit.put("copper", bar([rx, yBase, -37.0], [rx, yTop, -37.0], 0.42));
      for (const sx of [-1, 1] as const) {
        kit.put("iron", bar([rx + sx * 8.4, yMid, -37.0], [rx, 2.5, -26.5], 0.22));
      }
      // Wingtip obstruction beacons.
      const tipY = dir > 0 ? yTop + 0.35 : yBase - 0.35;
      kit.put("red", Manifold.sphere(0.32, 12).translate([rx - 6.6, tipY, -37.0]));
      kit.put("amber", Manifold.sphere(0.32, 12).translate([rx + 6.6, tipY, -37.0]));
    }
    kit.put("red", Manifold.sphere(0.42, 14).translate([rx, 2.5, -49.2]));
  }

  // ---- 5. Tall Crown Spire, Mirror Heliophysics Dish & Brass-Ringed Half-Sun Orbital Beacon -----------------
  const sx = BEACON.x, sz = BEACON.z;
  for (const [dx, dz] of [[-1.3, -1.3], [1.3, -1.3], [1.3, 1.3], [-1.3, 1.3]] as const) {
    kit.put("structure", bar([sx + dx, BEACON.foot - 0.4, sz + dz], [sx + dx * 0.24, BEACON.top - 3.2, sz + dz * 0.24], 0.15));
  }
  for (let y = BEACON.foot + 1.2; y < BEACON.top - 3.4; y += 2.0) {
    const t = (y - BEACON.foot) / (BEACON.top - 3.2 - BEACON.foot);
    const w = 1.3 * (1 - 0.76 * t);
    kit.put("iron", hoop(w * 1.32, w * 1.44, y - 0.08, y + 0.08, 4).rotate([0, 45, 0]).translate([sx, 0, sz]));
  }
  // Silver-mirror parabolic solar-flux dish aimed south toward Sol.
  const dishY = BEACON.foot + 6.4;
  kit.put("mirror", lathed([[0, 0], [1.6, 0.42], [2.15, 0.88], [2.2, 1.0], [0, 0.2]], 28).rotate([82, 0, 0]).translate([sx, dishY, sz + 1.2]));
  kit.put("brass", hoop(2.1, 2.24, 0.86, 1.02, 28).rotate([82, 0, 0]).translate([sx, dishY, sz + 1.2]));
  // Iconic Half-Sun orbital beacon floating cleanly above the observatory dome & radiator silhouette.
  const emblemY = BEACON.top - 0.4;
  kit.put("brass", hoop(2.6, 2.96, -0.16, 0.16, 40).rotate([90, 0, 0]).translate([sx, emblemY, sz]));
  const halfSun = Manifold.union([
    hoop(1.38, 1.62, -0.11, 0.11, 40).rotate([90, 0, 0]).intersect(block([-2.6, 0.04, -1], [2.6, 2.6, 1], 0)),
    block([-2.4, -0.28, -0.11], [2.4, -0.06, 0.11], 0.02),
    ...[-60, -30, 0, 30, 60].map(a => block([-0.09, 1.82, -0.09], [0.09, 2.42, 0.09], 0.02).rotate([0, 0, a])),
  ]).translate([sx, emblemY, sz]);
  assembly.add("sundown-beacon-emblem", halfSun, HALF_SUN_GLOW);
  kit.put("red", Manifold.sphere(0.35, 14).translate([sx, emblemY + 3.3, sz]));

  // ---- 6. East Orbital Docking Berths, Rigged Handrails, Floodlights & Magnetic Skiff Cradles ---------------
  const eastStrut = one("baffle-east-strut");
  boxTruss(kit, { ...eastStrut, half: [2.8, 1.6, 12.5] }, "structure", "iron", 0.28, 4);
  for (const [x, z, y, yaw] of SKIFFS) {
    kit.put("structure", bar([eastX - 0.2, y - 0.4, z], [x, y - 0.1, z], 0.34));
    dockedSkiff(kit, x, y, z, yaw, z < -8 ? "band" : z < 2 ? "liveryStripe" : "livery");
  }

  BERTHS.z.forEach((bz, k) => {
    const arm = one(`berth-arm-${k}`);
    const pad = one(`berth-pad-${k}`);
    plainBox(assembly, arm, "hullLight");
    for (let x = arm.center[0] - arm.half[0] + 2; x < arm.center[0] + arm.half[0] - 1; x += 3) {
      kit.put("band", block([x - 0.22, arm.center[1] - arm.half[1] - 0.16, bz - arm.half[2] - 0.16],
        [x + 0.22, arm.center[1] + arm.half[1] + 0.16, bz + arm.half[2] + 0.16], 0.05));
    }
    // Fine station-scale handrails along each pressurized docking transfer arm.
    const ax0 = arm.center[0] - arm.half[0] + 1.0, ax1 = arm.center[0] + arm.half[0] - 1.0, ay = arm.center[1] + arm.half[1];
    for (const szOff of [-1, 1]) {
      handrail(rig, [[ax0, ay, bz + szOff * (arm.half[2] - 0.18)], [ax1, ay, bz + szOff * (arm.half[2] - 0.18)]], 1.0, 2.2);
    }
    plainBox(assembly, pad, "band");
    for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
      const fx = pad.center[0] + a * (pad.half[0] - 0.7);
      const fz = pad.center[2] + b * (pad.half[2] - 0.7);
      const fy = pad.center[1] + pad.half[1];
      kit.put("amber", lampAt(pad, [a * (pad.half[0] - 0.7), pad.half[1] + 0.2, b * (pad.half[2] - 0.7)], [0.42, 0.28, 0.42]));
      if (a < 0) {
        kit.put("iron", drum(fx, fz, 0.12, fy, fy + 2.8, 10));
        lamps.put("light", Manifold.sphere(0.24, 12).translate([fx, fy + 3.0, fz]));
      }
    }
  });
  for (const ring of shape.collars) collarLip(assembly, ring);

  // Subtle approach floodlights flanking the Sun Cupola brow so the hull glows warmly in flight.
  for (const sxOff of [-1, 1] as const) {
    const fx = SUN_CUPOLA.along + sxOff * (SUN_CUPOLA.width / 2 + 1.8);
    kit.put("iron", block([fx - 0.22, 8.6, southZ - 0.1], [fx + 0.22, 9.0, southZ + 0.55], 0.04));
    lamps.put("light", block([fx - 0.16, 8.52, southZ + 0.25], [fx + 0.16, 8.64, southZ + 0.52], 0.02));
  }

  rigInto(kit, rig);
  kit.flush(assembly, "sundown");
  lamps.flush(lit, "sundown-lamps");
  for (const part of lit.parts) if (part.paint.family === "emissive") lampOf(part, "LANTERN");
}
