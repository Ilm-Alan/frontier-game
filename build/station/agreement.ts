// A room's drawing held to its collision: what a player can stand on and walk through, as the zone's world says, against what the
// station's room packs draw. The solids' measure (build/station/solids.ts) runs it once a zone's rooms are drawn; no pack depends on it.
import { transform, type PaintFamily } from "../core/mesh";
import { roomBoxes, zoneGeometry, zoneOfLayout, type RoomLayout } from "../../src/shared/world";
import { HEIGHT, JUMP_HEIGHT, RADIUS, standable, type Box } from "../../src/shared/ground";
import type { DrawnPart } from "./room";

// ---- world agreement ----------------------------------------------------------------------------

/** Geometry this close above the floor is floor dressing (sunlight, stripes, water), not an obstacle. */
const FLOOR_TOLERANCE = 0.02;
const CLEARANCE = 0.05;
/** Light, not surface: glass, emissive strips and painted sunlight are never the floor a player stands on. */
const LIGHT_ONLY: readonly PaintFamily[] = ["glass", "emissive", "sunlight"];
/** Soft: a shrub or a tree's leaves give round a player standing in them. */
const SOFT: readonly PaintFamily[] = ["foliage"];
/** How far below a prop's top the drawn surface under a player standing on it may lie: a planter's soil in its rim. */
const TOP_TOLERANCE = 0.06;
/** How far across a jump carries a player onto a prop's top, from the floor or another top: which tops a player reaches. */
const REACH = 2;
/** The grid a prop's top is checked on. */
const TOP_STEP = 0.25;
/**
 * The body's own half-width (the person's shoulders), inside the collision RADIUS's 0.1 m of skin: what a player standing
 * on a top must not meet. A prop's solids reach this far round each cell (solids.ts), so a wall's pipes or a tree's
 * limbs just past a prop's edge keep a player off that edge.
 */
export const BODY = 0.25;

/** Every triangle of `parts`, packed, with its part's name, whether it is surface (not light) and soft (foliage), bucketed in the layout floor's 1 m cells it comes within RADIUS of. */
function triangleIndex(layout: RoomLayout, parts: readonly DrawnPart[]) {
  const { floor } = layout;
  const columns = Math.round(floor.maxX - floor.minX), rows = Math.round(floor.maxZ - floor.minZ);
  const buckets = Array.from({ length: columns * rows }, () => [] as number[]);
  const triangles: number[] = [], owners: string[] = [], solid: boolean[] = [], soft: boolean[] = [];
  for (const part of parts) for (const mesh of part.instances ? part.instances.map(m => transform(part.mesh, m)) : [part.mesh]) {
    const P = mesh.positions, I = mesh.indices;
    for (let t = 0; t < I.length; t += 3) {
      const base = triangles.length / 9;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let k = 0; k < 3; k++) {
        const v = I[t + k]! * 3;
        triangles.push(P[v]!, P[v + 1]!, P[v + 2]!);
        x0 = Math.min(x0, P[v]!); x1 = Math.max(x1, P[v]!); z0 = Math.min(z0, P[v + 2]!); z1 = Math.max(z1, P[v + 2]!);
      }
      owners.push(part.name);
      solid.push(!LIGHT_ONLY.includes(part.paint.family));
      soft.push(SOFT.includes(part.paint.family));
      const i0 = Math.max(0, Math.floor(x0 - RADIUS - floor.minX)), i1 = Math.min(columns - 1, Math.floor(x1 + RADIUS - floor.minX));
      const j0 = Math.max(0, Math.floor(z0 - RADIUS - floor.minZ)), j1 = Math.min(rows - 1, Math.floor(z1 + RADIUS - floor.minZ));
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) buckets[j * columns + i]!.push(base);
    }
  }
  return { columns, rows, buckets, packed: new Float64Array(triangles), owners, solid, soft };
}

/**
 * On a 1 m grid over every cell of the layout's floor that a player can stand on, a downward ray from 1 m up must
 * land on generated floor within FLOOR_TOLERANCE of groundHeight, and no triangle may enter the player's body:
 * the RADIUS cylinder from CLEARANCE above the ground to HEIGHT. Returns one line per failing cell.
 */
export function worldAgreement(layout: RoomLayout, parts: readonly DrawnPart[]): string[] {
  const { floor } = layout, { collides, groundHeight } = zoneGeometry(zoneOfLayout(layout.id)).world;
  const { columns, rows, buckets, packed, owners, solid } = triangleIndex(layout, parts);
  const violations: string[] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const x = floor.minX + i + 0.5, z = floor.minZ + j + 0.5;
      // Where the player's own collision (world.ts) lets them stand on this floor.
      if (collides([x, floor.y, z]) || groundHeight([x, floor.y, z]) !== floor.y) continue;
      const ground = floor.y;
      let hit = -Infinity;
      const intruders = new Set<string>();
      for (const t of buckets[j * columns + i]!) {
        const tri = packed.subarray(t * 9, t * 9 + 9);
        if (solid[t]) hit = Math.max(hit, rayDown(tri, x, z, ground + 1));
        if (cylinderHits(tri, x, z, ground + CLEARANCE, ground + HEIGHT, RADIUS)) intruders.add(owners[t]!);
      }
      if (Math.abs(hit - ground) > FLOOR_TOLERANCE)
        violations.push(`(${x}, ${z}): floor at ${Number.isFinite(hit) ? hit.toFixed(3) : "none"}, ground ${ground}`);
      if (intruders.size) violations.push(`(${x}, ${z}): ${[...intruders].sort().join(", ")} inside the player`);
    }
  return violations;
}

/**
 * Every prop top a player reaches (from the floor, or from another top within a jump of it and REACH across) on a
 * TOP_STEP grid: wherever world.ts lets a player stand on it, a drawn surface (anything but foliage, as solids.ts
 * measures) reaches to within TOP_TOLERANCE of the top inside the body's RADIUS, so nobody stands on air, and nothing but foliage enters the body
 * from CLEARANCE above the top to HEIGHT. Returns one line per failing top: its first failing point and how many failed.
 */
export function topAgreement(layout: RoomLayout, parts: readonly DrawnPart[]): string[] {
  const { floor } = layout, { collides, groundHeight } = zoneGeometry(zoneOfLayout(layout.id)).world;
  const { columns, rows, buckets, packed, owners, soft } = triangleIndex(layout, parts);
  const boxes = roomBoxes(layout).filter(standable);
  const topOf = (box: Box) => box.center[1] + box.size[1] / 2;
  const across = (a: Box, b: Box) => Math.hypot(Math.max(0, Math.abs(a.center[0] - b.center[0]) - (a.size[0] + b.size[0]) / 2),
    Math.max(0, Math.abs(a.center[2] - b.center[2]) - (a.size[2] + b.size[2]) / 2));
  const reached = new Set(boxes.filter(box => box.kind === "FLOOR"));
  for (let grew = true; grew;) {
    grew = false;
    for (const box of boxes)
      if (!reached.has(box) && [...reached].some(from => topOf(box) - topOf(from) <= JUMP_HEIGHT && across(from, box) <= REACH)) {
        reached.add(box);
        grew = true;
      }
  }
  const violations: string[] = [];
  for (const box of reached) {
    if (box.kind === "FLOOR") continue;
    const top = topOf(box);
    let first = "", failed = 0;
    for (let x = box.center[0] - box.size[0] / 2 + TOP_STEP / 2; x < box.center[0] + box.size[0] / 2; x += TOP_STEP)
      for (let z = box.center[2] - box.size[2] / 2 + TOP_STEP / 2; z < box.center[2] + box.size[2] / 2; z += TOP_STEP) {
        if (collides([x, top, z]) || groundHeight([x, top, z]) !== top) continue;
        const i = Math.floor(x - floor.minX), j = Math.floor(z - floor.minZ);
        if (i < 0 || j < 0 || i >= columns || j >= rows) continue;
        let supported = false;
        const intruders = new Set<string>();
        for (const t of buckets[j * columns + i]!) {
          const tri = packed.subarray(t * 9, t * 9 + 9);
          if (!soft[t] && !supported && cylinderHits(tri, x, z, top - TOP_TOLERANCE, top + CLEARANCE, RADIUS)) supported = true;
          if (!soft[t] && cylinderHits(tri, x, z, top + CLEARANCE, top + HEIGHT, BODY)) intruders.add(owners[t]!);
        }
        if (supported && !intruders.size) continue;
        failed++;
        first ||= `(${x.toFixed(2)}, ${z.toFixed(2)})${supported ? "" : " on air"}${intruders.size ? `, ${[...intruders].sort().join(", ")} inside the player` : ""}`;
      }
    if (failed) violations.push(`${box.id} top ${top.toFixed(2)}: ${failed} points, first ${first}`);
  }
  return violations;
}

/** Height where the vertical line through (x, z) meets the triangle below `from`, or −∞. */
function rayDown(tri: Float64Array, x: number, z: number, from: number): number {
  const [ax, ay, az, bx, by, bz, cx, cy, cz] = tri as unknown as [number, number, number, number, number, number, number, number, number];
  const d = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
  if (Math.abs(d) < 1e-12) return -Infinity;
  const s = ((z - az) * (cx - ax) - (x - ax) * (cz - az)) / d;
  const t = ((x - ax) * (bz - az) - (z - az) * (bx - ax)) / d;
  if (s < -1e-9 || t < -1e-9 || s + t > 1 + 1e-9) return -Infinity;
  const y = ay + s * (by - ay) + t * (cy - ay);
  return y <= from ? y : -Infinity;
}

/** Whether the triangle enters the vertical cylinder of `radius` about (x, z) between heights y0 and y1. */
function cylinderHits(tri: Float64Array, x: number, z: number, y0: number, y1: number, radius: number): boolean {
  let polygon: number[][] = [[tri[0]!, tri[1]!, tri[2]!], [tri[3]!, tri[4]!, tri[5]!], [tri[6]!, tri[7]!, tri[8]!]];
  for (const [limit, sign] of [[y0, 1], [y1, -1]] as const) {
    const clipped: number[][] = [];
    for (let k = 0; k < polygon.length; k++) {
      const p = polygon[k]!, q = polygon[(k + 1) % polygon.length]!;
      const dp = (p[1]! - limit) * sign, dq = (q[1]! - limit) * sign;
      if (dp >= 0) clipped.push(p);
      if (dp * dq < 0) {
        const f = dp / (dp - dq);
        clipped.push([p[0]! + (q[0]! - p[0]!) * f, limit, p[2]! + (q[2]! - p[2]!) * f]);
      }
    }
    polygon = clipped;
    if (!polygon.length) return false;
  }
  let inside = polygon.length >= 3, sign = 0;
  for (let k = 0; k < polygon.length; k++) {
    const p = polygon[k]!, q = polygon[(k + 1) % polygon.length]!;
    const ex = q[0]! - p[0]!, ez = q[2]! - p[2]!;
    const cross = ex * (z - p[2]!) - ez * (x - p[0]!);
    if (Math.abs(cross) > 1e-12) {
      if (sign === 0) sign = Math.sign(cross);
      else if (Math.sign(cross) !== sign) inside = false;
    }
    const length = ex * ex + ez * ez;
    const f = length > 0 ? Math.min(1, Math.max(0, ((x - p[0]!) * ex + (z - p[2]!) * ez) / length)) : 0;
    if ((p[0]! + ex * f - x) ** 2 + (p[2]! + ez * f - z) ** 2 < radius * radius) return true;
  }
  return inside && sign !== 0;
}
