// Faraday's habitation wheel: a 48 m tube 240 m out, built as 24 modules of 15° that
// each say what is inside them (WHEEL_MODULES), joined by hoops that carry the running lights. Homes are rows of lit
// windows in clusters, warm and cool, dimmed, blinded or dark; workshops are big cool-lit bays standing proud of the
// tube with work going on behind them, and a blister on their crown; stores are blind, with vent stacks, hatches, pipe
// runs and heat fins standing off their crown; two promenades are a lit glazed band; two greenhouse arcs on the sun's
// side are glazed vaults over their crops, lit from within; the scaffold module is wrapped in staging under two cranes.
import type { Manifold } from "manifold-3d";
import type { Vec2 } from "../core/types";
import { manifold, withManifoldScope } from "../core/manifold";
import type { AssetDocument } from "../core/mesh";
import { rng } from "../core/random";
import { FARADAY_SHAPE, WHEEL_MODULES as MODULES } from "../../src/shared/station-shape";
import { Assembly, authoredBox, bar, DEG, ellipsoid, PAINT, revolveAny, torus, tubeArcShell, tubeRib, tubeShell, tubeTile, wedge } from "./faraday-kit";
import { WHEEL_WINDOWS } from "../../src/shared/station-motion";
import { boxMap, ringMap, ringPeriods } from "./plating";

const SPAN = 360 / MODULES.length;
/** Spokes meet the wheel at these joints, which are heavier. */
const SPOKE_JOINTS = new Set(FARADAY_SHAPE.spokes.map(s => Math.round(-s.yaw / DEG)));
/** The greenhouse vault's section (degrees off outboard, toward the top): the sun's side. */
const VAULT = [6, 96] as const;
/** Module `m`'s arc round the ring (radians). */
const arc = (m: number) => [m * SPAN * DEG, (m + 1) * SPAN * DEG] as const;
/** Places along a module's arc at section angle `phi`, `pitch` metres apart, 2 m clear of each joint (radians round the ring). */
function along(m: number, phi: number, pitch: number): number[] {
  const { radius, tube } = FARADAY_SHAPE.wheel, [from, to] = arc(m), r = radius + tube * Math.cos(phi * DEG), length = (to - from) * r;
  const count = Math.floor((length - 4) / pitch);
  return Array.from({ length: count }, (_, k) => from + (2 + pitch / 2 + k * pitch + (length - 4 - count * pitch) / 2) / r);
}
/** Section degrees for `metres` round the tube's skin. */
const across = (metres: number) => metres / FARADAY_SHAPE.wheel.tube / DEG;
/** The homes' decks (section degrees off outboard): four outboard, two inboard. */
const HOME_DECKS = [-16, -5.5, 5.5, 16, 171, 189] as const;
/** Every home window round the wheel, in buildWheel's order: its module, its place along the ring, its deck and the roll that lights it. */
interface HomeWindow { key: string; a: number; phi: number; roll: number }
function homeWindows(): HomeWindow[] {
  const random = rng("faraday-wheel"), out: HomeWindow[] = [];
  for (const [m, kind] of MODULES.entries()) {
    // The workshops draw twelve rolls each between the homes (buildWheel's own order).
    if (kind === "WORKS") for (let n = 0; n < 12; n++) random();
    if (kind !== "HOMES") continue;
    for (const phi of HOME_DECKS) along(m, phi, 2.7).forEach((a, k) => { if (k % 5 !== 4) out.push({ key: `${m}:${phi}:${k}`, a, phi, roll: random() }); });
  }
  return out;
}
/**
 * The homes whose lamps change (shared/station-motion.ts WHEEL_WINDOWS, `faraday:window-<n>`): even `n` a dark window
 * whose lamp comes on now and then, odd `n` a warm-lit one without blinds that goes dark, spread evenly round the wheel.
 */
export function changingWindows(): (HomeWindow & { lit: boolean })[] {
  const all = homeWindows(), half = WHEEL_WINDOWS.count / 2;
  const spread = (list: HomeWindow[]) => Array.from({ length: half }, (_, i) => list[Math.floor((i + 0.5) * list.length / half)]!);
  const dark = spread(all.filter(w => w.roll < 0.14)), warm = spread(all.filter(w => w.roll >= 0.4 && w.roll <= 0.85));
  return Array.from({ length: WHEEL_WINDOWS.count }, (_, n) => ({ ...(n % 2 ? warm : dark)[n >> 1]!, lit: n % 2 === 1 }));
}
/** A changing window's lamp-lit lower pane: where a lit home's is, or (a dark window's lamp) standing just proud of its dark glass. */
export function changingWindowPane(w: { a: number; phi: number; lit: boolean }): Manifold {
  return tubeTile(FARADAY_SHAPE.wheel, w.a, (w.phi - across(0.375)) * DEG, [0.1, 1.3, 0.95], w.lit ? 0.02 : 0.05);
}

export function buildWheel(exterior: Assembly, glazing: Assembly, selectedModule?: number): void {
  const { Manifold } = manifold(), wheel = FARADAY_SHAPE.wheel, t = wheel.tube;
  const map = ringMap(wheel.center, wheel.radius, t), periods = ringPeriods(wheel.radius, t);
  const fine = { ...wheel, segments: 512 };
  const modules = [...MODULES.entries()].filter(([m]) => selectedModule === undefined || m === selectedModule);
  // Standalone cut faces are not part of the flight ring. Give them parallel, offset planes instead of radial planes
  // through the origin (which the coplanar gate can confuse with nearby, near-parallel crop-row ends). The hull ends
  // 1 cm inside the joint and the belts another 1 cm inside it, leaving a single hull finish on each cut face rather
  // than independently triangulated hull/belt caps whose float32 boundaries overlap by tiny slivers.
  const middle = selectedModule === undefined ? 0 : (selectedModule + 0.5) * SPAN * DEG;
  const endPlateOffset = 0.01 / Math.sin(SPAN * DEG / 2);
  const selectedSpan = selectedModule === undefined ? null : wedge(...arc(selectedModule), 400, 60)
    .translate(endPlateOffset * Math.cos(middle), 0, endPlateOffset * Math.sin(middle));
  const section = (solid: Manifold): Manifold => selectedSpan ? solid.intersect(selectedSpan) : solid;
  const beltSpan = selectedSpan?.translate(endPlateOffset * Math.cos(middle), 0, endPlateOffset * Math.sin(middle));
  const beltSection = (solid: Manifold): Manifold => beltSpan ? solid.intersect(beltSpan) : solid;
  const greens = modules.filter(([, kind]) => kind === "GREEN").map(([m]) => m);

  // The tube, its speed belts at crown and keel, and the vault cut away where the greenhouses are.
  // Keep the vault cutter past the standalone hull ends; coincident cutter caps can leave zero-thickness fragments.
  const vaultRing = tubeShell(fine, VAULT[0], VAULT[1], t - 0.8, t + 0.08, 18);
  const vaults = Manifold.union(greens.map(m => vaultRing.intersect(wedge(...arc(m), 400, 60))));
  const belts = beltSection(Manifold.union([tubeShell(fine, 62, 84, t - 0.5, t + 0.12, 6), tubeShell(fine, -84, -62, t - 0.5, t + 0.12, 6)]));
  exterior.add("wheel-tube", section(torus(fine, 64)).subtract(vaults).subtract(belts), PAINT.hull, map, periods);
  // Each working module's outboard face carries its own enamel skin, its tone by its trade and its plates offset, so no
  // two modules read as one wallpaper.
  for (const [m, kind] of modules) {
    if (kind === "GREEN" || kind === "PROMENADE") continue;
    const shift = (m * 7.3) % 20, moduleMap: typeof map = (p, n) => { const [u, v] = map(p, n); return [u + shift, v + (m % 3) * 0.9]; };
    const [from, to] = arc(m), skin = tubeArcShell(wheel, -32, 32, t - 0.1, t + 0.06, from + 1.2 / wheel.radius, to - 1.2 / wheel.radius, 16);
    exterior.add(`wheel-skin-${m}`, skin, kind === "WORKS" ? PAINT.hullLight : kind === "STORE" ? PAINT.hullShade : PAINT.hull, moduleMap, periods);
  }
  exterior.add("wheel-belts", belts.subtract(vaults), PAINT.band, map, periods);

  // Joint hoops round the tube at every module's end, heavier where a spoke comes in, each with three running lights.
  const hoopAt = (a: number, width: number, proud: number): Manifold => {
    const profile: Vec2[] = [[t - 0.3, -width / 2], [t + proud, -width / 2 + proud], [t + proud, width / 2 - proud], [t - 0.3, width / 2]];
    return revolveAny(profile, 64).rotate(90, 0, 0).translate(wheel.radius, 0, 0).rotate(0, -a / DEG, 0).translate(wheel.center[0], wheel.center[1], wheel.center[2]);
  };
  const hoops: Manifold[] = [], lamps: Manifold[] = [];
  for (let m = 0; m < MODULES.length; m++) {
    if (selectedModule !== undefined && m !== selectedModule && m !== (selectedModule + 1) % MODULES.length) continue;
    const degrees = m * SPAN, spoke = SPOKE_JOINTS.has(degrees) || SPOKE_JOINTS.has(degrees - 360), a = degrees * DEG;
    hoops.push(hoopAt(a, spoke ? 4.4 : 1.8, spoke ? 1.7 : 1.0));
    for (const phi of [0, 90, -90, 45, -45]) lamps.push(tubeTile(wheel, a, phi * DEG, [0.22, 0.6, 0.6], (spoke ? 1.7 : 1.0) - 0.02));
  }
  exterior.add("wheel-hoops", Manifold.union(hoops), PAINT.hullShade, map, periods);

  const random = rng("faraday-wheel");
  const lit: Record<"warm" | "cool" | "dim" | "bay" | "bayMid" | "bayDim" | "sheen", Manifold[]> = { warm: [], cool: [], dim: [], bay: [], bayMid: [], bayDim: [], sheen: [] };
  const dark: Manifold[] = [], blinds: Manifold[] = [], sills: Manifold[] = [], fittings: Manifold[] = [], bands: Manifold[] = [];
  const grow: Manifold[] = [], mullions: Manifold[] = [], crops: Manifold[][] = [[], []], relief: Manifold[] = [], fins: Manifold[] = [];
  const staging: Manifold[] = [], cranes: Manifold[] = [], work: Manifold[] = [];
  // The lit homes whose lamps change are the motion pack's (changingWindows): their lit panes are not built here.
  const changing = new Set(changingWindows().filter(w => w.lit).map(w => w.key));
  for (const [m, kind] of MODULES.entries()) {
    if (selectedModule !== undefined && m !== selectedModule) {
      // Preserve the chosen module's authored RNG sequence without constructing earlier modules.
      if (m < selectedModule) {
        if (kind === "WORKS") for (let n = 0; n < 12; n++) random();
        else if (kind === "HOMES") for (const phi of HOME_DECKS)
          for (let k = 0; k < along(m, phi, 2.7).length; k++) if (k % 5 !== 4) random();
      }
      continue;
    }
    const [from, to] = arc(m), inner = wedge(from + 1.2 / wheel.radius, to - 1.2 / wheel.radius, 400, 60);
    if (kind === "HOMES") {
      // Four decks outboard and two inboard, clusters of four windows under hoods. Each window is a room: its lamp-lit
      // lower part warm, cool or dimmed, some with their blinds down, its upper part the dark of the ceiling; a few dark.
      for (const phi of HOME_DECKS) {
        const spots = along(m, phi, 2.7);
        for (let k = 0; k < spots.length; k++) {
          if (k % 5 === 4) continue;
          const a = spots[k]!, roll = random();
          if (roll < 0.14) dark.push(tubeTile(wheel, a, phi * DEG, [0.1, 1.3, 1.7], 0.02));
          else {
            const tone = roll < 0.24 ? "cool" : roll < 0.4 ? "dim" : "warm";
            if (!changing.has(`${m}:${phi}:${k}`)) lit[tone].push(tubeTile(wheel, a, (phi - across(0.375)) * DEG, [0.1, 1.3, 0.95], 0.02));
            dark.push(tubeTile(wheel, a, (phi + across(0.475)) * DEG, [0.08, 1.3, 0.75], 0.02));
            if (roll > 0.85) for (const s of [-0.2, 0.15]) blinds.push(tubeTile(wheel, a, (phi - across(0.375 - s)) * DEG, [0.04, 1.36, 0.09], 0.11));
          }
          if (k % 5 === 0) {
            const run = Math.min(4, spots.length - k), r = wheel.radius + t * Math.cos(phi * DEG), centre = (spots[k]! + spots[k + run - 1]!) / 2;
            const length = (spots[k + run - 1]! - spots[k]!) * r + 2.2;
            for (const side of [-1, 1]) sills.push(tubeTile(wheel, centre, (phi + side * 2.6) * DEG, [0.5, length, 0.35], -0.05, 0.08));
          }
        }
      }
    } else if (kind === "WORKS") {
      // Two big bays a side standing proud of the tube in deep frames, lit cool from inside: the floor's lamps low, the
      // dark of the high hall above, a machine and a crane beam against the light behind the mullions.
      for (const phi of [-6.5, 6.5]) for (const at of [0.3, 0.7]) {
        const a = from + (to - from) * at, r = wheel.radius + t * Math.cos(phi * DEG);
        sills.push(tubeTile(wheel, a, phi * DEG, [1.6, 13.4, 5.6], -0.4, 0.15).subtract(tubeTile(wheel, a, phi * DEG, [1, 12.2, 4.6], 0.85)));
        lit.bay.push(tubeTile(wheel, a, (phi - across(1.4)) * DEG, [0.1, 12, 1.6], 0.82));
        lit.bayMid.push(tubeTile(wheel, a, phi * DEG, [0.1, 12, 1.2], 0.81));
        lit.bayDim.push(tubeTile(wheel, a, (phi + across(1.4)) * DEG, [0.1, 12, 1.6], 0.8));
        // A faint sheen down the glass where the sky catches it.
        lit.sheen.push(tubeTile(wheel, a + (2.5 - random() * 5) / r, phi * DEG, [0.03, 0.7, 4.3], 0.9));
        // A lathe on the floor (its bed, headstock and tailstock), the hall's crane beam overhead and its hook let down.
        const shift = (random() - 0.5) * 5, hook = shift + (random() > 0.5 ? 3 : -3);
        blinds.push(tubeTile(wheel, a + shift / r, (phi - across(1.85)) * DEG, [0.07, 5, 0.35], 0.93));
        blinds.push(tubeTile(wheel, a + (shift - 2.1) / r, (phi - across(1.35)) * DEG, [0.07, 1.1, 0.75], 0.93));
        blinds.push(tubeTile(wheel, a + (shift + 2.2) / r, (phi - across(1.5)) * DEG, [0.07, 0.6, 0.45], 0.93));
        blinds.push(tubeTile(wheel, a, (phi + across(0.9)) * DEG, [0.07, 11.6, 0.22], 0.93));
        blinds.push(tubeTile(wheel, a + hook / r, (phi + across(0.15)) * DEG, [0.07, 0.06, 1.3], 0.93));
        blinds.push(tubeTile(wheel, a + hook / r, (phi - across(0.55)) * DEG, [0.07, 0.35, 0.3], 0.93));
        for (let k = -2; k <= 2; k++) mullions.push(tubeTile(wheel, a + k * 2.4 / r, phi * DEG, [0.3, 0.2, 4.6], 0.86));
      }
      // The blister on the crown, a band round it and a row of lit ports along each side.
      for (const blister of FARADAY_SHAPE.blisters.filter(b => b.name === `wheel-blister-${m}`)) {
        const [bx, by, bz] = blister.half, place = (s: Manifold) => s.rotate(0, blister.yaw / DEG, 0).translate(blister.center[0], blister.center[1], blister.center[2]);
        const shell = ellipsoid({ center: [0, 0, 0], half: [bx * 0.97, by * 0.97, bz * 0.97] }, 48);
        const [girdle, body] = shell.split(manifold().Manifold.cube([2 * bx, 2 * by, 1.6], true));
        exterior.add(`${blister.name}`, place(body), PAINT.hullLight, boxMap(blister.center, blister.yaw));
        exterior.add(`${blister.name}-girdle`, place(girdle), PAINT.band, boxMap(blister.center, blister.yaw));
        const ports: Manifold[] = [];
        for (const side of [-1, 1]) for (let k = -4; k <= 4; k++) {
          if (k === 0) continue;
          const z = k * bz * 0.17, x = bx * 0.97 * Math.sqrt(1 - (z / (bz * 0.97)) ** 2 - 0.25 ** 2);
          ports.push(manifold().Manifold.cube([0.6, 0.8, 1.4], true).translate(side * (x - 0.25), by * 0.25, z));
        }
        lit.bay.push(place(manifold().Manifold.union(ports)));
      }
    } else if (kind === "STORE" || kind === "SCAFFOLD") {
      // Blind: louvred vent stacks down the middle, hatches on the flanks, a pipe run along the shoulder.
      for (const a of along(m, 0, 8)) {
        fittings.push(tubeTile(wheel, a, 0, [1.1, 3, 1.8], -0.3, 0.08));
        for (let k = -2; k <= 2; k++) fittings.push(tubeTile(wheel, a, k * 0.75 * DEG, [1.4, 2.6, 0.12], -0.3, 0));
      }
      for (const a of along(m, 28, 14)) for (const phi of [28, -28]) {
        const r = wheel.radius + t * Math.cos(phi * DEG);
        for (const side of [-1, 1]) {
          fittings.push(tubeTile(wheel, a + side * 1.6 / r, phi * DEG, [0.25, 0.3, 3.5], 0, 0.05));
          fittings.push(tubeTile(wheel, a, (phi + side * 3.8) * DEG, [0.25, 3.5, 0.3], 0, 0.05));
        }
        fittings.push(tubeTile(wheel, a, phi * DEG, [0.12, 2.8, 2.8], 0, 0.04));
      }
      for (const phi of [44, 50]) {
        const r = wheel.radius + (t + 0.5) * Math.cos(phi * DEG), y = (t + 0.5) * Math.sin(phi * DEG);
        fittings.push(revolveAny([[r - 0.4, y - 0.4], [r + 0.4, y - 0.4], [r + 0.4, y + 0.4], [r - 0.4, y + 0.4]], 512)
          .intersect(wedge(from + 1 / r, to - 1 / r, 400, 60)));
      }
    } else if (kind === "PROMENADE") {
      // A glazed band the length of the module, lamp-lit below and darker above, its mullions every 3 m.
      const r = wheel.radius + t * Math.cos(3 * DEG), span = wedge(from + 2 / r, to - 2 / r, 400, 60);
      lit.warm.push(tubeShell(fine, -5, 4.5, t - 0.2, t + 0.1, 6).intersect(span));
      lit.dim.push(tubeShell(fine, 4.5, 11, t - 0.2, t + 0.08, 4).intersect(span));
      for (const a of along(m, 3, 3)) mullions.push(tubeTile(wheel, a, 3 * DEG, [0.3, 0.3, 7.4], 0));
      for (const phi of [-6.5, 12.5]) sills.push(tubeShell(fine, phi - 0.6, phi + 0.6, t - 0.2, t + 0.35, 2).intersect(wedge(from + 1 / r, to - 1 / r, 400, 60)));
    } else {
      // The greenhouse: crops in rows under the vault, grow lamps between them, the glazing's bars over it all.
      for (let row = 0; row < 9; row++) {
        const lo = VAULT[0] + row * 10;
        crops[row % 2]!.push(tubeShell(fine, lo + 1, lo + 8.5, t - 0.8, t + 0.06, 3).intersect(inner));
        grow.push(tubeShell(fine, lo + 8.6, lo + 9.4, t - 0.8, t + 0.03, 1).intersect(inner));
      }
      for (const a of along(m, 50, 3.2)) mullions.push(tubeRib(wheel, a, VAULT[0], VAULT[1], t + 0.07, t + 0.45, 0.35, 18));
      const bars = wedge(from + 0.8 / wheel.radius, to - 0.8 / wheel.radius, 400, 60);
      for (let k = 1; k < 9; k++) mullions.push(tubeShell(fine, VAULT[0] + k * 10 - 0.5, VAULT[0] + k * 10 + 0.5, t + 0.07, t + 0.45, 1).intersect(bars));
    }
    if (kind !== "GREEN") {
      // A stringer along each flank, standing proud enough to break the tube's profile, and a terracotta service band
      // along the lower outboard face.
      for (const phi of [-40, 40]) relief.push(tubeShell(fine, phi - 0.6, phi + 0.6, t - 0.2, t + 0.6, 2).intersect(inner));
      bands.push(tubeArcShell(wheel, -25.5, -22.5, t - 0.2, t + 0.1, from + 4 / wheel.radius, to - 4 / wheel.radius, 2));
    }
    if (kind === "SCAFFOLD") buildScaffold(m, staging, cranes, work);
  }
  // The stores' heat fins standing off their crowns, ribbed across.
  for (const fin of FARADAY_SHAPE.heatFins) {
    if (selectedModule !== undefined && !fin.name.startsWith(`wheel-heat-fin-${selectedModule}-`)) continue;
    const [fx, fy, fz] = fin.half, place = (s: Manifold) => s.rotate(0, fin.yaw / DEG, 0).translate(fin.center[0], fin.center[1], fin.center[2]);
    fins.push(authoredBox(fin));
    for (let k = -2; k <= 2; k++) fins.push(place(manifold().Manifold.cube([2 * fx + 0.4, 0.35, 2 * fz - 0.6], true).translate(0, k * fy * 0.32, 0)));
  }
  exterior.add("wheel-sills", Manifold.union(sills), PAINT.hullShade, map, periods);
  exterior.add("wheel-fittings", Manifold.union(fittings), PAINT.hullShade, map, periods);
  exterior.add("wheel-relief", Manifold.union(relief), PAINT.hull, map, periods);
  exterior.add("wheel-service-bands", Manifold.union(bands), PAINT.band, map, periods);
  exterior.add("wheel-heat-fins", Manifold.union(fins), PAINT.radiator, boxMap([0, 0, 0]));
  exterior.add("wheel-mullions", Manifold.union(mullions), PAINT.mullion);
  exterior.add("wheel-blinds", Manifold.union(blinds), PAINT.rail);
  exterior.add("greenhouse-crops", Manifold.union(crops[0]!), PAINT.leaf);
  exterior.add("greenhouse-crops-dark", Manifold.union(crops[1]!), PAINT.leafDark);
  exterior.add("wheel-dark-windows", Manifold.union(dark), PAINT.glass);
  exterior.add("scaffold-staging", Manifold.union(staging), PAINT.rail);
  exterior.add("scaffold-cranes", Manifold.union(cranes), PAINT.stripe);
  glazing.add("wheel-windows", Manifold.union(lit.warm), PAINT.window);
  glazing.add("wheel-windows-cool", Manifold.union(lit.cool), PAINT.windowCool);
  glazing.add("wheel-windows-dim", Manifold.union(lit.dim), PAINT.windowDim);
  glazing.add("wheel-bays", Manifold.union(lit.bay), PAINT.bay);
  glazing.add("wheel-bays-mid", Manifold.union(lit.bayMid), PAINT.bayMid);
  glazing.add("wheel-bays-sheen", Manifold.union(lit.sheen), PAINT.baySheen);
  glazing.add("wheel-bays-high", Manifold.union(lit.bayDim), PAINT.bayDim);
  glazing.add("greenhouse-grow-lamps", Manifold.union(grow), PAINT.growLight);
  glazing.add("wheel-running-lights", Manifold.union(lamps), PAINT.signal);
  glazing.add("scaffold-work-lights", Manifold.union(work), PAINT.work);
}

/** Named representatives retain the flight module's authored fittings and RNG, with standalone hull end plates. */
export const WHEEL_ART_MODULES = { homes: 0, greenhouse: 1, workshop: 17, store: 8, promenade: 6, scaffold: 20 } as const;

/** A single wheel module, including its joint hoops and window lights, never the station's dock or spine. */
export function generateWheelModule(root: string): AssetDocument {
  const name = root.slice("module:".length) as keyof typeof WHEEL_ART_MODULES;
  const index = WHEEL_ART_MODULES[name];
  if (!root.startsWith("module:") || index === undefined) throw new Error(`No station module ${root}; available: ${Object.keys(WHEEL_ART_MODULES).join(", ")}`);
  return withManifoldScope(() => {
    const exterior = new Assembly(), glazing = new Assembly();
    buildWheel(exterior, glazing, index);
    const complete = new Assembly();
    complete.bodies.push(...exterior.bodies, ...glazing.bodies);
    complete.check();
    return { id: "station-exterior", root, anchors: [], dark: true, rays: false, parts: [...exterior.parts, ...glazing.parts] };
  });
}

/**
 * The maintenance scaffold round module `m`: frames of staging round the tube's top and outboard face 2.5 m off it,
 * poles along between them and planks on top, work lights on every frame, and two jib cranes on the crown with a
 * plate hanging from one.
 */
function buildScaffold(m: number, staging: Manifold[], cranes: Manifold[], work: Manifold[]): void {
  const wheel = FARADAY_SHAPE.wheel, centre = (m + 0.5) * SPAN * DEG, frames = [-20, -12, -4, 4, 12, 20];
  const phis = Array.from({ length: 11 }, (_, k) => -40 + k * 17);
  const at = (along: number, phi: number, out: number) => {
    const a = centre + along / wheel.radius, r = wheel.radius + (wheel.tube + out) * Math.cos(phi * DEG);
    return [r * Math.cos(a), (wheel.tube + out) * Math.sin(phi * DEG), r * Math.sin(a)] as [number, number, number];
  };
  for (const f of frames) {
    for (let k = 1; k < phis.length; k++) staging.push(bar(at(f, phis[k - 1]!, 2.5), at(f, phis[k]!, 2.5), 0.3));
    for (const phi of phis) staging.push(bar(at(f, phi, 0.2), at(f, phi, 2.5), 0.22));
    for (const phi of [10, 61, 112]) work.push(bar(at(f, phi, 2.2), at(f, phi, 2.8), 0.5));
  }
  for (const phi of phis.filter((_, k) => k % 2 === 0))
    for (let k = 1; k < frames.length; k++) staging.push(bar(at(frames[k - 1]!, phi, 2.5), at(frames[k]!, phi, 2.5), 0.24));
  for (const phi of [78, 95]) staging.push(bar(at(frames[0]!, phi, 2.6), at(frames.at(-1)!, phi, 2.6), 0.5));
  // Two jib cranes on the crown: a mast, a jib along the ring, a cable and a plate on the hook.
  for (const side of [-1, 1]) {
    const base = at(side * 10, 90, 0), top: [number, number, number] = [base[0], 46, base[2]], tip = at(side * 10 - side * 12, 90, 0);
    cranes.push(bar(base, top, 0.9), bar(top, [tip[0], 45.5, tip[2]], 0.7), bar([top[0], 44, top[2]], [(top[0] + tip[0]) / 2, 45.5, (top[2] + tip[2]) / 2], 0.35));
    if (side > 0) {
      staging.push(bar([tip[0], 45, tip[2]], [tip[0], 34, tip[2]], 0.12));
      staging.push(bar([tip[0] - 1.5, 33.6, tip[2]], [tip[0] + 1.5, 33.6, tip[2]], 0.6));
    }
  }
}
