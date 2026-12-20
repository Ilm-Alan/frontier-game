// Pressure hardware in metres. A barrel is a pressure vessel, not a drum: ends, access and services explain its shape.
import type { Manifold } from "manifold-3d";
import type { Mat4, Vec3 } from "../core/types";
import { manifold } from "../core/manifold";
import { extrude } from "../core/shapes";
import { rod } from "../station/rigging";
import { block } from "./faraday-kit";
import { Kit, lathed, type DepotFinish } from "./depot-kit";

export interface PressureModule {
  readonly axis: 0 | 1 | 2;
  readonly center: Readonly<Vec3>;
  readonly radius: number;
  readonly from: number;
  readonly to: number;
  readonly domes: readonly [number, number];
  /** A cone replaces that end's dome; throat is the radius of its berthing opening. */
  readonly cones?: readonly [number | null, number | null];
}

/** Canonical +y barrel into station axes; axial coordinates are absolute, center's axial coordinate is zero. */
export function modulePlace(c: PressureModule, solid: Manifold): Manifold {
  return (c.axis === 0 ? solid.rotate([0, 0, -90]) : c.axis === 2 ? solid.rotate([90, 0, 0]) : solid).translate(c.center);
}

/** Closed pressure volume, including ellipsoidal or conical bulkheads; consumers may cut real hatches and rooms. */
export function moduleBody(c: PressureModule, grow = 0): Manifold {
  const r = c.radius + grow, profile: [number, number][] = [];
  for (const end of [0, 1] as const) {
    const t = end ? c.to : c.from, depth = c.domes[end], throat = c.cones?.[end];
    if (throat != null) {
      const tip = t + (end ? 1 : -1) * (depth + grow);
      profile.push(...(end ? [[r, t], [throat + grow, tip], [0, tip]] : [[0, tip], [throat + grow, tip], [r, t]]) as [number, number][]);
    } else if (depth > 0) {
      for (let k = 0; k <= 12; k++) {
        const a = k / 12 * Math.PI / 2;
        profile.push(end ? [r * Math.cos(a), t + (depth + grow) * Math.sin(a)] : [r * Math.sin(a), t - (depth + grow) * Math.cos(a)]);
      }
    } else profile.push(...(end ? [[r, t + grow], [0, t + grow]] : [[0, t - grow], [r, t - grow]]) as [number, number][]);
  }
  return modulePlace(c, lathed(profile, 8 * Math.max(4, Math.round(c.radius * 1.25))));
}

/** Berthing flange: narrow and stepped at an actual pressure joint, never repeated as barrel ribs. */
export function berthingRing(kit: Kit, c: PressureModule, t: number, radius = c.radius): void {
  for (const [finish, r0, r1, a, b] of [
    ["structure", radius - 0.18, radius + 0.17, -0.22, 0.22],
    ["steel", radius - 0.05, radius + 0.24, -0.07, 0.07],
  ] as const) kit.put(finish, modulePlace(c, lathed([[r0, t + a], [r1, t + a], [r1, t + b], [r0, t + b]], 48)));
}

/** Hollow tapered connection from radius a to b. Its aperture stays open, including when seen end-on. */
export function taperedAdapter(kit: Kit, c: PressureModule, from: number, to: number, a: number, b: number): void {
  kit.put("hullLight", modulePlace(c, lathed([[a, from], [b, to], [b - 0.14, to], [a - 0.14, from]], 48)));
  berthingRing(kit, c, from, a);
  berthingRing(kit, c, to, b);
}

export interface ShieldPanel { from: number; to: number; angle: number; arc: number; tone: number }
/** Seeded angular lanes with independently staggered, unequal axial cuts: no seam circles the vessel. */
export function shieldLayout(c: PressureModule, seed: number): ShieldPanel[] {
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const panels: ShieldPanel[] = [];
  let angle = 0;
  while (angle < 2 * Math.PI - 0.001) {
    const proposed = (2.8 + random() * 2.3) / c.radius, remaining = 2 * Math.PI - angle;
    const arc = remaining < proposed * 1.5 ? remaining : proposed;
    let from = c.from + 0.12;
    let length = 1.2 + random() * 3;
    while (from < c.to - 0.2) {
      const to = Math.min(c.to - 0.12, from + length);
      panels.push({ from, to, angle: angle + 0.025 / c.radius, arc: arc - 0.05 / c.radius, tone: Math.floor(random() * 3) });
      from = to + 0.055;
      length = 2.3 + random() * 3.5;
    }
    angle += arc;
  }
  return panels;
}

/** A real curved shielding or blanket patch, not a floating flat rectangle. Angles are radians round canonical +y. */
export function curvedPanel(c: PressureModule, panel: Pick<ShieldPanel, "from" | "to" | "angle" | "arc">, inner: number, outer: number): Manifold {
  const points: [number, number][] = [], steps = Math.max(2, Math.ceil(panel.arc * c.radius / 0.65));
  for (const [r, reverse] of [[c.radius + outer, false], [c.radius + inner, true]] as const) {
    for (let k = 0; k <= steps; k++) {
      const turn = panel.angle + panel.arc * (reverse ? 1 - k / steps : k / steps);
      const a = c.axis === 0 ? turn + Math.PI / 2 : c.axis === 2 ? -turn : turn;
      points.push([r * Math.cos(a), -r * Math.sin(a)]);
    }
  }
  if (c.axis !== 2) points.reverse();
  const { CrossSection } = manifold();
  return modulePlace(c, extrude(new CrossSection(points), panel.to - panel.from).rotate([-90, 0, 0]).translate([0, (panel.from + panel.to) / 2, 0]));
}

/**
 * Shielding in restrained tones; the family's paint goes only on the panels under `livery`, each a point (along the
 * module, angle round it as moduleSurface's) chosen for a reason: beside a hatch, at a door's edge, under a mark.
 * Openings and adjoining vessels stay completely clear.
 */
export function shieldModule(kit: Kit, c: PressureModule, seed: number, clearance: Manifold, livery: readonly (readonly [number, number])[] = [], accent: DepotFinish = "band", base: readonly DepotFinish[] = ["hullLight", "podCream", "insulation"]): void {
  for (const panel of shieldLayout(c, seed)) {
    const painted = livery.some(([t, a]) => t >= panel.from && t <= panel.to && ((a - panel.angle) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) <= panel.arc);
    kit.put(painted ? accent : base[panel.tone]!, curvedPanel(c, panel, 0.025, 0.085).subtract(clearance));
  }
}

/** Local surface frame: +x axial, +y across the skin, +z out. */
export function moduleSurface(c: PressureModule, t: number, angle: number, out = 0): Mat4 {
  const u: Vec3 = [0, 0, 0]; u[c.axis] = 1;
  const d: Vec3 = c.axis === 0 ? [0, Math.sin(angle), Math.cos(angle)] : c.axis === 1 ? [Math.cos(angle), 0, Math.sin(angle)] : [Math.cos(angle), Math.sin(angle), 0];
  const v: Vec3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
  const at = c.center.map((p, k) => k === c.axis ? t : p + d[k]! * (c.radius + out)) as Vec3;
  return [...u, 0, ...v, 0, ...d, 0, ...at, 1] as Mat4;
}

/** Insulating blanket in one service field, off-white, hemmed and quilted with broad diamonds, never all-round ribbing. */
export function blanketSection(kit: Kit, c: PressureModule, from: number, to: number, angle: number, arc: number, clearance: Manifold): void {
  const field = { from, to, angle, arc };
  kit.put("canister", curvedPanel(c, field, 0.1, 0.18).subtract(clearance));
  for (const edge of [angle, angle + arc - 0.018]) kit.put("rubber", curvedPanel(c, { ...field, angle: edge, arc: 0.018 }, 0.18, 0.21).subtract(clearance));
  for (let t = from + 0.3; t < to - 0.25; t += 1.2) {
    for (let a = angle + 0.12; a < angle + arc - 0.05; a += 0.13) {
      const m = moduleSurface(c, t, a, 0.21);
      kit.put("steel", rod([-0.45, 0, 0], [0, 0.45, 0.015], 0.015, 4).transform(m), rod([0, 0.45, 0.015], [0.45, 0, 0], 0.015, 4).transform(m));
    }
  }
}

/** Worksite rules: short reachable rails, one service box/vent, patch, tray, grapple and a shielded EVA lamp.
 * Hatches get paired grips; joints get a connector aerial; work areas get an extended tool/communications boom.
 * Call only at real access/joints/work areas: empty barrel fields intentionally receive no hardware.
 */
export function hardwareCluster(kit: Kit, c: PressureModule, t: number, angle: number, purpose: "hatch" | "joint" | "work"): void {
  const m = moduleSurface(c, t, angle, 0.12);
  const put = (finish: DepotFinish, ...solids: Manifold[]) => kit.put(finish, ...solids.map(s => s.transform(m)));
  put("patchA", block([-1.5, -1.25, 0], [1.1, 1.15, 0.11], 0.04));
  put("podCream", block([-1.25, -0.85, 0.1], [-0.25, 0.45, 0.6], 0.08));
  put("structure", block([-0.1, -0.7, 0.1], [0.85, 0.25, 0.23], 0.04));
  for (let k = 0; k < 5; k++) put("steel", block([0.02, -0.57 + k * 0.15, 0.22], [0.73, -0.51 + k * 0.15, 0.32], 0.01));
  for (const y of purpose === "hatch" ? [-1.6, 1.55] : [1.55]) {
    put("stripe", rod([-1.4, y, 0.42], [1.3, y, 0.42], 0.035, 8));
    for (const x of [-1.35, 0, 1.25]) put("steel", rod([x, y, -0.04], [x, y, 0.42], 0.028, 6));
  }
  put("structure", block([-1.6, 0.75, 0.1], [-1.05, 1.2, 0.5], 0.04));
  put("work", block([-1.52, 0.79, 0.48], [-1.13, 1.13, 0.54], 0.02));
  put("rubber", rod([-1.35, 0.7, 0.18], [-1.35, -1.4, 0.18], 0.045, 6), rod([-1.35, -1.4, 0.18], [2.1, -1.4, 0.18], 0.045, 6));
  // A ladder tray supports the elbowed cable, rather than a decorative line laid on the paint.
  for (const x of [-1.49, -1.21]) put("steel", rod([x, 0.7, 0.13], [x, -1.4, 0.13], 0.02, 6));
  for (const y of [-1.54, -1.26]) put("steel", rod([-1.35, y, 0.13], [2.1, y, 0.13], 0.02, 6));
  for (const x of [-1.3, -0.5, 0.3, 1.1, 1.9]) put("steel", rod([x, -1.56, 0.13], [x, -1.24, 0.13], 0.018, 6));
  for (const y of [-0.9, -0.2, 0.5]) put("steel", rod([-1.51, y, 0.13], [-1.19, y, 0.13], 0.018, 6));
  put("steel", rod([1.3, -0.5, 0], [1.3, -0.5, 0.9], 0.07, 8), rod([0.95, -0.5, 0.6], [1.65, -0.5, 0.6], 0.04, 6));
  if (purpose !== "hatch") {
    const reach = purpose === "work" ? 3.2 : 1.7;
    put("steel", rod([0.75, 0.75, -0.05], [0.75, 0.75, reach], 0.045, 8), rod([0.25, 0.4, -0.05], [0.75, 0.75, 1.0], 0.03, 6));
    put("hullLight", block([0.15, 0.65, reach - 0.15], [1.35, 0.85, reach + 0.15], 0.05));
    put("brass", rod([0.75, 0.75, reach], [0.75, 0.75, reach + 1.2], 0.018, 6));
  }
}

/** Explicit service path between modules: parallel hoses in a ladder tray, supported at bends and every two metres. */
export function moduleConduit(kit: Kit, points: readonly Vec3[], radius = 0.065): void {
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!, b = points[k]!, length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    for (const offset of [-0.16, 0.16]) kit.put("rubber", rod([a[0], a[1] + offset, a[2]], [b[0], b[1] + offset, b[2]], radius, 8));
    const steps = Math.max(1, Math.ceil(length / 2));
    for (let j = 0; j <= steps; j++) {
      const p = a.map((v, axis) => v + (b[axis]! - v) * j / steps) as Vec3;
      kit.put("steel", rod([p[0], p[1] - 0.25, p[2]], [p[0], p[1] + 0.25, p[2]], 0.035, 6));
    }
  }
}
