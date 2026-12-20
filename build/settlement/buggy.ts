// The co-op's lunar utility rover (Apollo LRV meets golden-age Tintin/McCall hardware), parked along its piece's +x.
//
// Brief. What it is made of and how it was built: a folded tubular blackened-iron space-frame chassis with high lunar
// boulder clearance, resting on four wide brushed-steel mesh wheels (84 cm tall, 24 cm wide) ringed with chevron iron
// cleats, deep recessed hubs, inboard electric drive motors and bolted brass hub caps. Each wheel hangs from double
// wishbone suspension arms and an angled telescoping chrome shock strut, crowned by a swept ochre enamel dust fender
// with a flexible rubber trailing flap to catch vacuum rooster-tails. At the nose sits a sloped, bolted cream-enamel
// battery and thermal-louver bay behind a tubular iron brush bumper with brass tow shackles and twin hooded, gimbaled
// floodlamps. The open cockpit carries a ribbed steel deck pan with footrests, two side-by-side tubular-frame seats
// with cream ribbed cushions and recessed PLSS backpack cutouts, and a central Apollo-style pedestal topped by an
// angled hooded navigation console (cyan heading screen) and a chrome T-handle hand controller between the crew. Behind
// the seats rises an iron tubular roll-bar with amber clearance beacons, protecting a railed aft cargo pallet carrying
// a strapped cream-and-ochre sample chest, three brushed-steel core-sample tubes in brass collars, a lunar scoop, and
// twin spare gas bottles with brass valves. Forward on the battery bay's shoulders stand the unmistakable lunar comms:
// a ribbed cream high-gain parabolic dish on a folding mast aimed skyward toward Earth and a gimbaled survey camera on
// a telescoping post, balanced by a slender aft telemetry whip.
//
// What has happened to it since: hauled stores and core samples across the Landing's regolith; its tyres sit two
// centimetres into the dust, its floor grating and brush bumper are worn down to bare steel, and braided rubber power
// cables trace the frame out to the wheel motors and aft pack.
//
// How it must read in play: from 20 m, an unmistakable lunar rover silhouette — four chunky lugged wheels under curved
// ochre fenders, an open space-frame cockpit, rear cargo pack, and the high-gain dish and camera mast rising cleanly
// off the nose. Broad value blocks (cream bay/seats/chest/dish, ochre fenders, dark iron frame, bright steel treads)
// hold together in Tycho's hard sun. Its collision uses SOLID.top fitted to its body height so a captain can climb onto
// the rover or leap cleanly over it.
//
// What failed before: skinny 9 cm bicycle-spoked wheels, flat rectangular plank mudguards and a tall black finned
// nose box with two oversized round headlamps read as a vintage Model-T jalopy instead of a moon buggy, and its single
// SOLID.wall box blocked jumping over top of it all the way up.
import type { Manifold } from "manifold-3d";
import type { Vec2, Vec3 } from "../core/types";
import { band, box, cylinder, hose, hull, lathe, ring, rod, roundedBox, sphere, strut, studs } from "../machines/kit/geometry";
import { SOLID } from "../../src/shared/terrain";
import type { Piece } from "./yard";

const TAU = Math.PI * 2;
const DEGREES = 180 / Math.PI;
const WHEEL_R = 0.42;
const WHEEL_W = 0.24;
const AXLE_Y = 0.4; // 2 cm into regolith so treads plant firmly on the ground
const TRACK = 0.92;
const WHEELBASE_HALF = 1.08;

/**
 * A curved quarter-arc lunar dust fender wrapping a wheel at `at`, sweeping from angle `fromDeg` to `toDeg`
 * (measured in the xy plane from +x toward +y: 90° is straight above the axle).
 */
function curvedFender(at: Vec3, rInner: number, rOuter: number, width: number, fromDeg: number, toDeg: number, steps = 9): Manifold[] {
  const halfW = width / 2;
  const ringPts = (deg: number): Vec3[] => {
    const a = deg / DEGREES, c = Math.cos(a), s = Math.sin(a);
    return [
      [at[0] + c * rInner, at[1] + s * rInner, at[2] - halfW],
      [at[0] + c * rInner, at[1] + s * rInner, at[2] + halfW],
      [at[0] + c * rOuter, at[1] + s * rOuter, at[2] - halfW],
      [at[0] + c * rOuter, at[1] + s * rOuter, at[2] + halfW],
    ];
  };
  const out: Manifold[] = [];
  for (let i = 0; i < steps; i++) {
    const a0 = fromDeg + (toDeg - fromDeg) * (i / steps);
    const a1 = fromDeg + (toDeg - fromDeg) * ((i + 1) / steps);
    out.push(hull([...ringPts(a0), ...ringPts(a1)]));
  }
  return out;
}

/**
 * A curved edge rib along a fender's side at offset `dz` from the wheel centre.
 */
function fenderLip(at: Vec3, rInner: number, rOuter: number, dz: number, thick: number, fromDeg: number, toDeg: number, steps = 9): Manifold[] {
  const halfT = thick / 2;
  const ringPts = (deg: number): Vec3[] => {
    const a = deg / DEGREES, c = Math.cos(a), s = Math.sin(a);
    return [
      [at[0] + c * rInner, at[1] + s * rInner, at[2] + dz - halfT],
      [at[0] + c * rInner, at[1] + s * rInner, at[2] + dz + halfT],
      [at[0] + c * rOuter, at[1] + s * rOuter, at[2] + dz - halfT],
      [at[0] + c * rOuter, at[1] + s * rOuter, at[2] + dz + halfT],
    ];
  };
  const out: Manifold[] = [];
  for (let i = 0; i < steps; i++) {
    const a0 = fromDeg + (toDeg - fromDeg) * (i / steps);
    const a1 = fromDeg + (toDeg - fromDeg) * ((i + 1) / steps);
    out.push(hull([...ringPts(a0), ...ringPts(a1)]));
  }
  return out;
}

/**
 * Builds the lunar utility rover on `p` (nose along +x, wheels resting at y = 0).
 */
export function buggy(p: Piece): void {
  const wheelSpecs: readonly { x: number; z: number; front: boolean; side: 1 | -1 }[] = [
    { x: WHEELBASE_HALF, z: TRACK, front: true, side: 1 },
    { x: WHEELBASE_HALF, z: -TRACK, front: true, side: -1 },
    { x: -WHEELBASE_HALF, z: TRACK, front: false, side: 1 },
    { x: -WHEELBASE_HALF, z: -TRACK, front: false, side: -1 },
  ];

  const frame: Manifold[] = [];
  const steel: Manifold[] = [];
  const chrome: Manifold[] = [];
  const brass: Manifold[] = [];
  const shell: Manifold[] = [];
  const trim: Manifold[] = [];
  const rubber: Manifold[] = [];
  const warm: Manifold[] = [];
  const readout: Manifold[] = [];
  const amber: Manifold[] = [];
  const mark: Manifold[] = [];

  // ---- 1. Tubular space-frame chassis, floor deck & brush bumper --------------------------------------------
  // Main lower longitudinal rails (z = ±0.48) and raised outer sill guardrails (z = ±0.58)
  for (const s of [-1, 1] as const) {
    const zIn = s * 0.46, zOut = s * 0.56;
    frame.push(
      strut([-1.52, 0.44, zIn], [1.44, 0.44, zIn], [0.06, 0.065], 0.012),
      // Upper sill rail along cockpit and cargo bay
      rod([-1.50, 0.58, zOut], [0.68, 0.58, zOut], 0.022, 6),
      // Stanchions tying upper sill rail to main rail
      ...[-1.46, -0.58, 0.02, 0.64].map(x => rod([x, 0.44, zIn], [x, 0.58, zOut], 0.018, 6)),
      // Angled front frame horns narrowing into bumper
      strut([1.42, 0.44, zIn], [1.56, 0.52, s * 0.36], [0.055, 0.055], 0.01),
      // Suspension shock towers at front and rear axles
      strut([WHEELBASE_HALF - 0.14, 0.46, zIn], [WHEELBASE_HALF, 0.78, s * 0.50], [0.045, 0.045], 0.008),
      strut([WHEELBASE_HALF + 0.14, 0.46, zIn], [WHEELBASE_HALF, 0.78, s * 0.50], [0.045, 0.045], 0.008),
      strut([-WHEELBASE_HALF - 0.14, 0.46, zIn], [-WHEELBASE_HALF, 0.76, s * 0.50], [0.045, 0.045], 0.008),
      strut([-WHEELBASE_HALF + 0.14, 0.46, zIn], [-WHEELBASE_HALF, 0.76, s * 0.50], [0.045, 0.045], 0.008),
      // Rear tail bumper corners
      rod([-1.52, 0.44, zIn], [-1.62, 0.48, s * 0.40], 0.024, 6),
    );
  }
  // Crossmembers tying the space-frame together
  for (const x of [-1.50, -WHEELBASE_HALF, -0.56, 0.08, 0.68, WHEELBASE_HALF, 1.42]) {
    frame.push(strut([x, 0.44, -0.48], [x, 0.44, 0.48], [0.055, 0.055], 0.01));
  }
  // Front tubular brush guard bumper & brass tow shackles (kept below the floodlamps so beams stay clear)
  frame.push(
    rod([1.58, 0.50, -0.52], [1.58, 0.50, 0.52], 0.026, 8),
    rod([1.58, 0.63, -0.44], [1.58, 0.63, 0.44], 0.020, 8),
    ...[-1, 1].flatMap(s => [
      rod([1.58, 0.50, s * 0.52], [1.52, 0.50, s * 0.62], 0.024, 6),
      rod([1.58, 0.50, s * 0.42], [1.58, 0.63, s * 0.42], 0.020, 6),
      rod([1.58, 0.63, s * 0.42], [1.40, 0.72, s * 0.40], 0.018, 6),
    ]),
    // Rear bumper bar
    rod([-1.62, 0.48, -0.44], [-1.62, 0.48, 0.44], 0.024, 8),
  );
  for (const s of [-1, 1]) {
    brass.push(
      band(0.042, 0.012, [1.62, 0.50, s * 0.30], "z", 10),
      band(0.038, 0.011, [-1.65, 0.48, s * 0.28], "z", 10),
    );
  }

  // Ribbed steel floor deck pan (cockpit + aft cargo floor) and angled crew footrests
  steel.push(
    box([2.24, 0.032, 0.96], 0.008, [-0.40, 0.475, 0]),
    // Raised traction tread ribs across cockpit floor
    ...Array.from({ length: 7 }, (_, i) => box([0.024, 0.012, 0.86], 0.004, [0.58 - i * 0.14, 0.496, 0])),
    // Sloped crew footrest plate against forward bulkhead
    box([0.16, 0.024, 0.86], 0.006, [0.64, 0.56, 0], [0, 0, 42]),
    // Skid belly pan under battery bay
    box([0.82, 0.028, 0.88], 0.008, [1.06, 0.405, 0]),
  );

  // ---- 2. Four wide lugged lunar mesh wheels, hub motors, double-wishbone suspension & curved ochre fenders ----
  for (const { x, z, front, side } of wheelSpecs) {
    const at: Vec3 = [x, AXLE_Y, z];
    const inSign = -side; // points inboard toward chassis

    // Wide brushed-steel wire-mesh outer tire drum, open spoked web & inboard electric hub motor
    steel.push(
      ring(0.352, WHEEL_R - 0.008, WHEEL_W, 0.014, at, "z", 24),
      // Narrow inner bump-stop ring leaving open air between hub and outer tire like Apollo LRV mesh wheels
      ring(0.245, 0.272, 0.065, 0.008, at, "z", 20),
      // 8 radial steel web spokes radiating from the central hub to the outer tire rim
      ...Array.from({ length: 8 }, (_, k) => {
        const a = k * TAU / 8 + 0.2;
        return strut(
          [x + Math.cos(a) * 0.14, AXLE_Y + Math.sin(a) * 0.14, z + side * 0.02],
          [x + Math.cos(a) * 0.36, AXLE_Y + Math.sin(a) * 0.36, z + side * 0.02],
          [0.028, 0.022], 0.005,
        );
      }),
      // Inboard electric hub-motor housing with cooling ribs
      cylinder(0.145, 0.15, 0.016, [x, AXLE_Y, z + inSign * 0.15], "z", 16),
      ...[-0.035, 0.0, 0.035].map(off => ring(0.142, 0.165, 0.016, 0.004, [x, AXLE_Y, z + inSign * (0.15 + off)], "z", 16)),
      // Steering/suspension upright knuckle collar
      box([0.12, 0.24, 0.10], 0.016, [x, AXLE_Y + 0.04, z + inSign * 0.24]),
    );
    // Crisp chrome rim-edge bead on the outboard tire lip so the wide lunar wheel catches light cleanly
    chrome.push(band(0.382, 0.012, [x, AXLE_Y, z + side * (WHEEL_W / 2 - 0.004)], "z", 24));

    // Recessed blackened-iron central hub drum & 12 bold chevron tread cleats around the outer tire
    frame.push(
      cylinder(0.165, 0.13, 0.014, at, "z", 16),
      // 12 bold chevron tread cleats around the wide outer steel tire
      ...Array.from({ length: 12 }, (_, k) => {
        const a = k * TAU / 12, deg = a * DEGREES;
        const r = WHEEL_R - 0.002;
        return [
          box([0.024, 0.036, WHEEL_W * 0.45], 0.005, [0, 0, 0], [0, 22, deg]).translate([x + Math.cos(a) * r, AXLE_Y + Math.sin(a) * r, z - WHEEL_W * 0.22]),
          box([0.024, 0.036, WHEEL_W * 0.45], 0.005, [0, 0, 0], [0, -22, deg]).translate([x + Math.cos(a) * r, AXLE_Y + Math.sin(a) * r, z + WHEEL_W * 0.22]),
        ];
      }).flat(),
    );

    // Outboard brass hub cap & 6 wheel lug bolts
    brass.push(
      cylinder(0.115, 0.055, 0.012, [x, AXLE_Y, z + side * 0.075], "z", 12),
      cylinder(0.055, 0.045, 0.010, [x, AXLE_Y, z + side * 0.105], "z", 10),
      ...Array.from({ length: 6 }, (_, k) => {
        const a = k * TAU / 6;
        return cylinder(0.015, 0.022, 0.004, [x + Math.cos(a) * 0.088, AXLE_Y + Math.sin(a) * 0.088, z + side * 0.105], "z", 6);
      }),
    );

    // Double-wishbone A-arms & steering tie-rod
    const knuckleZ = z + inSign * 0.24;
    const railZ = side * 0.46;
    frame.push(
      // Lower A-arm (two converging tubes)
      rod([x - 0.18, 0.41, railZ], [x, AXLE_Y - 0.07, knuckleZ], 0.018, 6),
      rod([x + 0.18, 0.41, railZ], [x, AXLE_Y - 0.07, knuckleZ], 0.018, 6),
      // Upper A-arm
      rod([x - 0.15, 0.56, railZ], [x, AXLE_Y + 0.13, knuckleZ], 0.016, 6),
      rod([x + 0.15, 0.56, railZ], [x, AXLE_Y + 0.13, knuckleZ], 0.016, 6),
    );
    // Telescoping shock strut: ochre upper sleeve + chrome lower piston shaft from shock tower to knuckle
    const towerTop: Vec3 = [x, front ? 0.77 : 0.75, side * 0.50];
    const shockBot: Vec3 = [x, AXLE_Y + 0.12, knuckleZ];
    const shockMid: Vec3 = [
      towerTop[0] * 0.45 + shockBot[0] * 0.55,
      towerTop[1] * 0.45 + shockBot[1] * 0.55,
      towerTop[2] * 0.45 + shockBot[2] * 0.55,
    ];
    trim.push(rod(towerTop, shockMid, 0.032, 8));
    chrome.push(rod(shockMid, shockBot, 0.018, 8));
    // Steering tie-rod (inboard steel rod)
    steel.push(rod([x + (front ? -0.10 : 0.10), 0.43, railZ], [x + (front ? -0.06 : 0.06), AXLE_Y, knuckleZ], 0.013, 6));

    // Curved ochre lunar dust fender sweeping over top & rear of wheel (clear of the chevron cleats by 2.5 cm)
    const fFrom = 42, fTo = 158;
    trim.push(
      ...curvedFender(at, 0.482, 0.508, WHEEL_W + 0.056, fFrom, fTo, 9),
      // Slight downward side-curtain skirts on outer & inner edges of fender
      ...fenderLip(at, 0.458, 0.508, (WHEEL_W + 0.056) / 2 - 0.012, 0.024, fFrom, fTo, 9),
      ...fenderLip(at, 0.458, 0.508, -(WHEEL_W + 0.056) / 2 + 0.012, 0.024, fFrom, fTo, 9),
    );
    // Steel fender mounting stays from upright knuckle up under fender crown
    steel.push(
      rod([x, AXLE_Y + 0.14, knuckleZ], [x - 0.08, AXLE_Y + 0.47, z + inSign * 0.08], 0.014, 6),
      rod([x, AXLE_Y + 0.14, knuckleZ], [x + 0.12, AXLE_Y + 0.45, z + inSign * 0.08], 0.014, 6),
    );
    // Flexible rubber trailing dust flap at rear edge of fender
    rubber.push(
      ...curvedFender(at, 0.482, 0.500, WHEEL_W + 0.036, fTo - 2, fTo + 18, 3),
    );
  }

  // ---- 3. Sloped cream-enamel forward battery & thermal-louver electronics bay ------------------------------
  // Chamfered sloped nose body (x from 0.68 to 1.44, z ±0.45, y from 0.46 up to 0.92 sloping to 0.78 at nose)
  shell.push(
    hull([
      [0.68, 0.46, -0.45], [0.68, 0.46, 0.45],
      [0.68, 0.90, -0.42], [0.68, 0.90, 0.42],
      [1.16, 0.90, -0.41], [1.16, 0.90, 0.41],
      [1.44, 0.76, -0.37], [1.44, 0.76, 0.37],
      [1.44, 0.46, -0.42], [1.44, 0.46, 0.42],
    ]),
  );
  // Ochre identity nose stripe hugging the tapered front cowling cleanly (no protruding corners)
  trim.push(
    hull([
      [1.16, 0.88, -0.42], [1.16, 0.88, 0.42],
      [1.16, 0.915, -0.415], [1.16, 0.915, 0.415],
      [1.36, 0.815, -0.39], [1.36, 0.815, 0.39],
      [1.36, 0.78, -0.395], [1.36, 0.78, 0.395],
    ]),
    ...[-1, 1].map(s => box([0.36, 0.055, 0.018], 0.005, [0.94, 0.84, s * 0.442])),
  );
  // Recessed dark thermal radiator louvers laid flush along top of battery bay (sleek Apollo thermal-blanket louver deck)
  frame.push(
    box([0.44, 0.035, 0.64], 0.008, [0.92, 0.91, 0]),
    ...Array.from({ length: 7 }, (_, i) => box([0.024, 0.036, 0.58], 0.005, [0.74 + i * 0.06, 0.935, 0], [0, 0, -18])),
    // Bolted front electronics service hatch on nose face
    box([0.035, 0.22, 0.50], 0.008, [1.445, 0.61, 0]),
    // Side inspection louvers on battery bay flanks
    ...[-1, 1].map(s => box([0.38, 0.18, 0.024], 0.006, [0.94, 0.68, s * 0.445])),
  );
  brass.push(
    // Corner fastener bolts on front service hatch & side latches
    studs([
      { at: [1.46, 0.69, -0.21], normal: [1, 0, 0] }, { at: [1.46, 0.69, 0.21], normal: [1, 0, 0] },
      { at: [1.46, 0.53, -0.21], normal: [1, 0, 0] }, { at: [1.46, 0.53, 0.21], normal: [1, 0, 0] },
    ], 0.022, 0.008),
    ...[-1, 1].map(s => box([0.08, 0.032, 0.024], 0.006, [0.94, 0.81, s * 0.448])),
  );

  // Twin hooded, gimbaled lunar floodlamps on tubular brackets above the brush bumper
  for (const s of [-1, 1] as const) {
    const lz = s * 0.30, lx = 1.46, ly = 0.83;
    frame.push(
      // Mounting stanchion & U-yoke
      rod([1.40, 0.72, lz], [lx, ly - 0.08, lz], 0.015, 6),
      box([0.05, 0.024, 0.16], 0.006, [lx, ly - 0.08, lz]),
      // Cylindrical lamp housing with slight upper visor hood
      cylinder(0.082, 0.12, 0.014, [lx, ly, lz], "x", 14),
      box([0.09, 0.018, 0.14], 0.004, [lx + 0.05, ly + 0.075, lz]),
    );
    chrome.push(band(0.080, 0.014, [lx + 0.058, ly, lz], "x", 14));
    warm.push(cylinder(0.068, 0.018, 0.005, [lx + 0.060, ly, lz], "x", 14));
    brass.push(
      ...[-1, 1].map(u => cylinder(0.018, 0.024, 0.005, [lx, ly, lz + u * 0.088], "z", 8)),
    );
  }

  // ---- 4. Open lunar cockpit: tubular crew seats & central Apollo T-controller console -----------------------
  for (const s of [-1, 1] as const) {
    const sz = s * 0.30;
    // Exposed tubular iron seat frame & side hip-bolster guard rails (open sides for pressure suits)
    frame.push(
      ...[-0.19, 0.19].flatMap(dz => [
        // Support legs from floor deck
        rod([0.22, 0.48, sz + dz], [0.22, 0.62, sz + dz], 0.016, 6),
        rod([-0.18, 0.48, sz + dz], [-0.22, 0.62, sz + dz], 0.016, 6),
        // Seat pan side rails turning up into backrest uprights
        rod([0.26, 0.62, sz + dz], [-0.20, 0.62, sz + dz], 0.017, 6),
        rod([-0.20, 0.62, sz + dz], [-0.30, 1.24, sz + dz], 0.017, 6),
      ]),
      // Top headrest cross-tube & outer armrest loop
      rod([-0.30, 1.24, sz - 0.19], [-0.30, 1.24, sz + 0.19], 0.017, 6),
      rod([0.16, 0.62, sz + s * 0.21], [0.16, 0.80, sz + s * 0.22], 0.015, 6),
      rod([0.16, 0.80, sz + s * 0.22], [-0.23, 0.82, sz + s * 0.22], 0.015, 6),
    );
    // Cream-enamel/canvas ribbed seat pan & sculpted backrest (recessed slightly at centre for PLSS life-support pack)
    shell.push(
      roundedBox([0.46, 0.085, 0.36], 0.032, [0.03, 0.64, sz], 5),
      // Lower lumbar pad & upper shoulder bolster with gap/recess between for suit backpack clearance
      roundedBox([0.085, 0.20, 0.36], 0.032, [-0.21, 0.78, sz], 5),
      roundedBox([0.080, 0.18, 0.36], 0.030, [-0.27, 1.11, sz], 5),
      // Side ribs framing the PLSS backpack slot
      ...[-0.14, 0.14].map(dz => roundedBox([0.075, 0.22, 0.08], 0.025, [-0.24, 0.95, sz + dz], 4)),
    );
    // Rubber armrest pad & lap belt strap + brass buckle
    rubber.push(
      roundedBox([0.34, 0.035, 0.045], 0.014, [-0.03, 0.825, sz + s * 0.22], 4),
      box([0.05, 0.018, 0.34], 0.005, [-0.08, 0.688, sz]),
    );
    brass.push(box([0.055, 0.026, 0.065], 0.006, [-0.08, 0.695, sz]));
  }

  // Central Apollo-style control pedestal, T-handle hand controller & hooded cyan navigation console
  frame.push(
    // Pedestal column rising between the crew seats
    strut([0.22, 0.48, 0], [0.46, 0.94, 0], [0.10, 0.12], 0.02),
    // Angled instrument console housing with flush glare-shield sun hood
    box([0.22, 0.24, 0.26], 0.022, [0.50, 1.00, 0], [0, 0, -28]),
    box([0.15, 0.022, 0.26], 0.005, [0.41, 1.11, 0], [0, 0, -28]),
  );
  // Glowing cyan heading/navigation instrument screen facing the crew (-x)
  readout.push(box([0.018, 0.15, 0.19], 0.004, [0.39, 1.01, 0], [0, 0, -28]));
  // Brass toggle switches & amber status lamp on console face
  brass.push(
    ...[-0.06, 0, 0.06].map(z => rod([0.44, 0.91, z], [0.40, 0.89, z], 0.007, 5)),
  );
  amber.push(sphere(0.016, [0.43, 1.09, 0.09], 6));
  // Central T-handle hand controller (mounted on its own floor column braced to the pedestal between the crew seats)
  frame.push(
    strut([0.22, 0.48, 0], [0.22, 0.76, 0], [0.08, 0.08], 0.014),
    strut([0.22, 0.72, 0], [0.36, 0.78, 0], [0.06, 0.06], 0.012),
    box([0.12, 0.09, 0.11], 0.016, [0.22, 0.78, 0]),
  );
  chrome.push(
    rod([0.22, 0.82, 0], [0.20, 1.02, 0], 0.014, 8),
    rod([0.20, 1.02, -0.10], [0.20, 1.02, 0.10], 0.014, 8),
  );
  rubber.push(
    cylinder(0.022, 0.085, 0.008, [0.20, 1.02, -0.07], "z", 10),
    cylinder(0.022, 0.085, 0.008, [0.20, 1.02, 0.07], "z", 10),
  );

  // ---- 5. Tubular roll-bar arch & aft cargo / geological science pallet -------------------------------------
  // Roll-bar arch rising behind the seats with angled rear kickers to chassis tail
  frame.push(
    ...[-1, 1].flatMap(s => [
      rod([-0.46, 0.56, s * 0.54], [-0.52, 1.48, s * 0.44], 0.026, 8),
      // Rear diagonal kickers bracing roll-bar to aft chassis corners
      rod([-0.51, 1.38, s * 0.45], [-1.42, 0.58, s * 0.54], 0.022, 8),
      // Corner grab handles on roll-bar uprights
      rod([-0.48, 1.06, s * 0.50], [-0.40, 1.06, s * 0.50], 0.012, 6),
      rod([-0.40, 1.06, s * 0.50], [-0.42, 1.24, s * 0.48], 0.012, 6),
      rod([-0.42, 1.24, s * 0.48], [-0.50, 1.24, s * 0.48], 0.012, 6),
    ]),
    // Upper roll-bar crossbar & curved corner elbows
    rod([-0.52, 1.50, -0.42], [-0.52, 1.50, 0.42], 0.026, 8),
    ...[-1, 1].map(s => sphere(0.030, [-0.52, 1.49, s * 0.43], 8)),
  );
  // Aft amber clearance beacons mounted on roll-bar shoulders
  for (const s of [-1, 1]) {
    frame.push(cylinder(0.032, 0.05, 0.008, [-0.56, 1.48, s * 0.34], "x", 10));
    amber.push(sphere(0.030, [-0.59, 1.48, s * 0.34], 8));
  }

  // Aft cargo pallet side rails & rear tailgate bar
  frame.push(
    ...[-1, 1].flatMap(s => [
      rod([-1.50, 0.76, s * 0.54], [-0.52, 0.76, s * 0.54], 0.018, 6),
      ...[-1.48, -1.00, -0.54].map(x => rod([x, 0.58, s * 0.55], [x, 0.76, s * 0.54], 0.015, 6)),
    ]),
    rod([-1.50, 0.76, -0.54], [-1.50, 0.76, 0.54], 0.018, 6),
    // Aft-slung thermal power pack / radiator tucked neatly under rear deck overhang
    box([0.28, 0.18, 0.68], 0.022, [-1.42, 0.34, 0]),
    ...Array.from({ length: 6 }, (_, i) => box([0.24, 0.14, 0.016], 0.004, [-1.42, 0.34, -0.25 + i * 0.10])),
  );

  // Strapped lunar sample chest on left-center of aft cargo pallet
  const cx = -1.00, cz = 0.14, cy = 0.74;
  shell.push(box([0.70, 0.48, 0.56], 0.025, [cx, cy, cz]));
  trim.push(
    // Ochre lid crown & identity stripe
    box([0.72, 0.08, 0.58], 0.016, [cx, cy + 0.22, cz]),
    box([0.715, 0.065, 0.575], 0.010, [cx, cy - 0.04, cz]),
  );
  frame.push(
    // Protective corner irons & tie-down straps anchoring chest to pallet
    ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sz]) =>
      box([0.07, 0.50, 0.07], 0.010, [cx + sx! * 0.33, cy, cz + sz! * 0.26]),
    ),
    ...[-0.18, 0.18].map(dx => box([0.045, 0.52, 0.60], 0.008, [cx + dx, cy + 0.01, cz])),
  );
  brass.push(
    // Latches on rear face & top carry handles
    ...[-0.14, 0.14].map(dz => box([0.032, 0.085, 0.055], 0.007, [cx - 0.36, cy + 0.16, cz + dz])),
    ...[-1, 1].map(sz => rod([cx - 0.12, cy + 0.27, cz + sz * 0.18], [cx + 0.12, cy + 0.27, cz + sz * 0.18], 0.011, 6)),
  );

  // Right-side geological core-tube rack, twin spare coolant/O2 bottles & emergency extinguisher
  // Twin horizontal/angled spare gas bottles in steel cradle (right side of aft pallet, z = -0.34)
  for (const bx of [-0.82, -1.10]) {
    shell.push(lathe([[0, 0], [0.095, 0], [0.105, 0.02], [0.105, 0.44], [0.08, 0.52], [0.04, 0.56], [0, 0.56]], [bx, 0.50, -0.34], "y", 12));
    frame.push(
      band(0.112, 0.012, [bx, 0.64, -0.34], "y", 12),
      band(0.112, 0.012, [bx, 0.86, -0.34], "y", 12),
    );
    brass.push(
      cylinder(0.032, 0.06, 0.007, [bx, 1.09, -0.34], "y", 8),
      band(0.038, 0.009, [bx, 1.13, -0.34], "y", 10),
    );
  }
  // Three brushed-steel geological core-sample tubes racked upright on the tailgate
  for (let k = 0; k < 3; k++) {
    const tz = -0.40 + k * 0.12;
    steel.push(cylinder(0.032, 0.58, 0.007, [-1.47, 0.80, tz], "y", 10));
    brass.push(
      cylinder(0.038, 0.032, 0.006, [-1.47, 1.10, tz], "y", 10),
      band(0.038, 0.009, [-1.47, 0.76, tz], "y", 10),
    );
  }
  // Lunar geology scoop / sampling rake clipped along left cargo rail
  steel.push(
    rod([-1.42, 0.78, 0.58], [-0.56, 0.78, 0.58], 0.012, 6),
    box([0.14, 0.09, 0.11], 0.012, [-1.44, 0.78, 0.59]),
  );
  // Compact red fire extinguisher / cutoff bottle clamped to roll-bar left upright
  mark.push(cylinder(0.052, 0.28, 0.012, [-0.51, 0.92, 0.45], "y", 10));
  brass.push(cylinder(0.022, 0.05, 0.006, [-0.51, 1.08, 0.45], "y", 8));

  // ---- 6. Iconic lunar communications: High-Gain Dish Antenna, Survey TV Camera & Telemetry Whip ------------
  // High-Gain Parabolic Dish on folding mast at forward-right shoulder of battery bay (x = 0.86, z = -0.48)
  const dishBase: Vec3 = [0.86, 0.88, -0.44];
  const dishHead: Vec3 = [0.88, 1.56, -0.50];
  steel.push(
    rod(dishBase, dishHead, 0.022, 8),
    // Bracing strut to battery bay flank
    rod([1.06, 0.88, -0.38], [0.87, 1.24, -0.47], 0.014, 6),
  );
  brass.push(
    // Base flange & azimuth/elevation gimbal yoke
    cylinder(0.052, 0.036, 0.008, dishBase, "y", 10),
    cylinder(0.048, 0.065, 0.010, dishHead, "y", 10),
    box([0.12, 0.08, 0.14], 0.014, [dishHead[0], dishHead[1] + 0.05, dishHead[2]]),
  );

  // Parabolic dish bowl (radius 0.40 m, aimed up ~52° and forward-right toward Earth, pivoting cleanly on the yoke)
  const DR = 0.40, DDEPTH = 0.115, DSKIN = 0.018, DFOCUS = (DR * DR) / (4 * DDEPTH);
  const dishBowl = (r: number) => 0.03 + DDEPTH * (r / DR) ** 2;
  const dishSet = (shape: Manifold) => shape.rotate([-34, -22, -16]).translate([dishHead[0], dishHead[1] + 0.06, dishHead[2]]);
  const dSteps = 8, dRadii = Array.from({ length: dSteps + 1 }, (_, i) => (DR * i) / dSteps);
  // Counter-clockwise lathe winding (back out, rim up, face in) so normals face outward cleanly
  shell.push(
    dishSet(lathe([
      ...dRadii.map(r => [r, dishBowl(r) - DSKIN] as Vec2),
      ...[...dRadii].reverse().map(r => [r, dishBowl(r)] as Vec2),
    ], [0, 0, 0], "y", 28)),
  );
  frame.push(
    dishSet(band(DR, 0.014, [0, dishBowl(DR) - DSKIN / 2, 0], "y", 28)),
    dishSet(cylinder(0.085, 0.055, 0.010, [0, 0.005, 0], "y", 14)),
  );
  steel.push(
    // 8 curved radial structural ribs hugging the parabolic reflector surface in 3 segments
    ...Array.from({ length: 8 }, (_, k) => {
      const a = k * TAU / 8, c = Math.cos(a), s = Math.sin(a);
      const stops = [0.06, 0.17, 0.29, DR - 0.01];
      return stops.slice(1).map((r1, i) => {
        const r0 = stops[i]!;
        return dishSet(rod([c * r0, dishBowl(r0) + 0.003, s * r0], [c * r1, dishBowl(r1) + 0.003, s * r1], 0.007, 5));
      });
    }).flat(),
    // 3 feed-horn tripod struts converging to focal point
    ...[0, 1, 2].map(k => {
      const a = k * TAU / 3 + 0.4, c = Math.cos(a), s = Math.sin(a);
      return dishSet(rod([c * DR * 0.86, dishBowl(DR * 0.86), s * DR * 0.86], [c * 0.02, 0.03 + DFOCUS, s * 0.02], 0.008, 5));
    }),
  );
  chrome.push(
    dishSet(cylinder(0.032, 0.09, 0.007, [0, 0.03 + DFOCUS, 0], "y", 10)),
  );
  brass.push(
    dishSet(band(0.042, 0.010, [0, 0.03 + DFOCUS - 0.03, 0], "y", 12)),
  );

  // Gimbaled lunar TV / survey camera on forward-left mast (x = 1.00, z = +0.40)
  const camBase: Vec3 = [1.00, 0.88, 0.38];
  const camHead: Vec3 = [1.02, 1.38, 0.40];
  steel.push(rod(camBase, camHead, 0.016, 8));
  brass.push(
    cylinder(0.042, 0.028, 0.006, camBase, "y", 10),
    box([0.07, 0.06, 0.09], 0.010, camHead),
    // Lens hood ring
    band(0.042, 0.009, [camHead[0] + 0.14, camHead[1] + 0.06, camHead[2]], "x", 12),
  );
  shell.push(box([0.20, 0.12, 0.13], 0.018, [camHead[0] + 0.01, camHead[1] + 0.06, camHead[2]]));
  chrome.push(cylinder(0.036, 0.06, 0.007, [camHead[0] + 0.12, camHead[1] + 0.06, camHead[2]], "x", 12));
  frame.push(cylinder(0.028, 0.02, 0.005, [camHead[0] + 0.145, camHead[1] + 0.06, camHead[2]], "x", 12));
  amber.push(sphere(0.014, [camHead[0] + 0.11, camHead[1] + 0.11, camHead[2] + 0.04], 6));

  // Aft-right low-gain helical telemetry whip mast
  steel.push(rod([-1.46, 0.76, -0.52], [-1.52, 1.92, -0.54], 0.010, 6));
  brass.push(
    cylinder(0.028, 0.05, 0.006, [-1.46, 0.78, -0.52], "y", 8),
    ...[0, 1, 2, 3].map(i => band(0.024, 0.006, [-1.515, 1.66 + i * 0.045, -0.538], "y", 8)),
    sphere(0.020, [-1.52, 1.94, -0.54], 8),
  );

  // ---- 7. Braided rubber power cables / umbilicals ----------------------------------------------------------
  rubber.push(
    // Power umbilicals from forward battery bay along chassis rails out to rear hub motors and aft pack
    ...[-1, 1].map(s => hose([
      [0.86, 0.56, s * 0.42],
      [0.98, 0.48, s * 0.58],
      [WHEELBASE_HALF, AXLE_Y + 0.06, s * (TRACK - 0.18)],
    ], 0.015, 6)),
    ...[-1, 1].map(s => hose([
      [-0.80, 0.46, s * 0.44],
      [-0.96, 0.45, s * 0.58],
      [-WHEELBASE_HALF, AXLE_Y + 0.06, s * (TRACK - 0.18)],
    ], 0.015, 6)),
    // Camera umbilical down mast into battery bay
    hose([[1.00, 1.38, 0.34], [0.96, 1.12, 0.32], [0.94, 0.90, 0.34]], 0.012, 6),
    // Dish feed cable down mast into battery bay
    hose([[0.86, 1.54, -0.44], [0.83, 1.22, -0.42], [0.82, 0.89, -0.40]], 0.012, 6),
  );

  // Emit all finishes
  p.add("frame", () => frame);
  p.add("steel", () => steel);
  p.add("chrome", () => chrome);
  p.add("brass", () => brass);
  p.add("shell", () => shell);
  p.add("trim", () => trim);
  p.add("rubber", () => rubber);
  p.add("warm", () => warm);
  p.add("readout", () => readout);
  p.add("amber", () => amber);
  p.add("mark", () => mark);

  // ---- 8. Collision: SOLID.top fitted to the rover's real body height so players can stand on or jump over it ----
  // Lower body: wheels, curved fenders, forward battery bay & aft cargo pallet (top at 0.92 m)
  p.solid([-1.62, -1, -1.06], [1.58, 0.92, 1.06], SOLID.top);
  // Upper core: crew seats, console & aft strapped sample chest / bottles (top at 1.26 m)
  p.solid([-1.46, 0.70, -0.56], [0.54, 1.26, 0.56], SOLID.top);
}
