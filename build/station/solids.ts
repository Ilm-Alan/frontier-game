// Each zone's collision: colliding props measured and validated from that zone's room packs, then composed onto
// src/shared/prop-solids.json without rebuilding untouched zones. build/build.ts runs this before the zone's bake.
//
// Over a SOLID_CELL grid on a prop's footprint, in its own frame, each cell is solid from the prop's base up through
// every drawn surface (not painted sunlight, not foliage) and the inside of every closed drawn solid, with no room for a
// body between them, so a prop's tops are its drawn tops: a desk's work surface and the screen and bins standing on it,
// a planter's rim, a tilted console's slope in steps, the drone in its cradle, the press's crown over its 2.7 m housing.
// Equal neighbouring cells merge into boxes. The step then checks the station against the fresh collision (agreement.ts
// `worldAgreement`, `topAgreement`) and fails the build where they disagree.
import { join, resolve } from "node:path";
import { assetFileReads, SOLIDS_FILE } from "../core/asset-file";
import { cached } from "../core/cache";
import { generatorKey, type PackReads } from "../core/pack-key";
import { solidsText, writeZoneSolids } from "../core/solids-cache";
import { meshPieces } from "../core/coplanar";
import { transform, type MeshData, type Paint, type PaintFamily } from "../core/mesh";
import type { AssetId, Mat4 } from "../core/types";
import { readPack, type Pack } from "../../src/engine/pack";
import { CLUSTER_WORDS } from "../../src/engine/pack-format";
import { CONTENT } from "../../src/shared/content";
import { lookOf, ROOM_LOOKS, ZONE_PALETTES } from "../../src/shared/look";
import { roomSun } from "../../src/shared/station-sun";
import { PROP_BOX_KIND } from "../../src/shared/prop-kinds";
import { ALL_LAYOUTS, propSolid, useSolids, ZONE_LAYOUTS, zoneGeometry, zoneOfLayout, type PropSlot, type RoomLayout, type SolidBox } from "../../src/shared/world";
import { HEIGHT } from "../../src/shared/ground";
import { BODY, topAgreement, worldAgreement } from "./agreement";

/** The grid a footprint is measured on, metres. */
const SOLID_CELL = 0.1;
/** Cell tops round to this many centimetres (under the CLEARANCE a body's feet may sink), so a strap or a bevel a centimetre proud makes no box of its own. */
const SOLID_RISE = 3;
/** Sunlight and foliage are never solid: painted sunlight is light, and a shrub gives round a body. */
const NOT_SOLID: readonly PaintFamily[] = ["sunlight", "foliage"];
/** The heights a triangle spans over a cell, and whether it only comes within BODY of the cell. */
type Span = [low: number, high: number, near: boolean];
type Corner = readonly [number, number, number];
/** A run of solid a body's room over a cell's stack, from its lowest surface to its top (`measureSolids`). */
interface Deck { cell: number; bottom: number; top: number }
/** Anything lower than this over the prop's base is floor dressing, not a solid. */
const DRESSING = 0.02;
const ROOT = resolve(import.meta.dir, "../..");

export interface PackMesh { name: string; mesh: MeshData; paint: Paint; instances?: Mat4[] }

/**
 * Every mesh of a pack (or of its root named `only`) with its material's paint, rebuilt from its clusters: in its
 * root's space, anchored meshes placed by their anchor at rest, instanced ones with their matrices.
 */
export function packMeshes(pack: Pack, only?: string): PackMesh[] {
  return pack.json.roots.filter(root => only === undefined || root.name === only).flatMap(root => root.meshes.map(entry => {
    const indices: number[] = [];
    for (let c = entry.clusterOffset; c < entry.clusterOffset + entry.clusterCount; c++) {
      const o = c * CLUSTER_WORDS, vertexStart = pack.clusters[o + 5]!, triangleStart = pack.clusters[o + 6]!;
      const triangles = (pack.clusters[o + 7]! >>> 8) & 0xff;
      for (let t = 0; t < triangles; t++) {
        const corners = pack.clusterTriangles[triangleStart + t]!;
        for (let k = 0; k < 3; k++) indices.push(pack.clusterVertices[vertexStart + ((corners >>> (k * 8)) & 0xff)]! - entry.vertexOffset);
      }
    }
    const positions = pack.positions.slice(entry.vertexOffset * 3, (entry.vertexOffset + entry.vertexCount) * 3);
    let mesh: MeshData = { positions, normals: new Float32Array(positions.length), indices: new Uint32Array(indices) };
    if (entry.anchor) mesh = transform(mesh, root.anchors.find(anchor => anchor.name === entry.anchor)!.matrix as Mat4);
    // Written from the generator's paints, so its texture ids are the registered ones.
    const paint = pack.json.materials[entry.material] as Paint;
    return { name: entry.name, mesh, paint, ...(entry.instances ? { instances: entry.instances as Mat4[] } : {}) };
  }));
}

/** Every measured prop's solids (world.ts `propSolid`) of `layouts` (one zone's), keyed by slot id, from that zone drawn as `meshes`. */
export function measureSolids(meshes: readonly PackMesh[], layouts: readonly RoomLayout[]): Record<string, SolidBox[]> {
  const grids = layouts.flatMap(layout => layout.props.filter(propSolid)).map(slot => {
    const [w, , d] = slot.footprint;
    if (Math.abs(Math.sin(2 * slot.yaw)) > 1e-9) throw new Error(`${slot.id}: a measured prop turns by right angles`);
    const nx = Math.round(w / SOLID_CELL), nz = Math.round(d / SOLID_CELL);
    const turned = Math.abs(Math.sin(slot.yaw)) > 0.5, [hx, hz] = turned ? [d / 2, w / 2] : [w / 2, d / 2];
    return { slot, nx, nz, cos: Math.cos(slot.yaw), sin: Math.sin(slot.yaw), spans: new Map<number, Span[]>(), crossings: new Map<number, number[]>(),
      bounds: [slot.at[0] - hx - BODY, slot.at[2] - hz - BODY, slot.at[0] + hx + BODY, slot.at[2] + hz + BODY] as const };
  });
  // Every piece of every placed mesh has its own number.
  let pieceBase = 0;
  for (const { mesh: source, paint, instances } of meshes) {
    if (NOT_SOLID.includes(paint.family)) continue;
    const pieces = meshPieces(source);
    for (const mesh of instances ? instances.map(m => transform(source, m)) : [source]) {
      const P = mesh.positions, I = mesh.indices;
      for (let t = 0; t < I.length; t += 3) {
        const tri = [0, 1, 2].map(k => [P[I[t + k]! * 3]!, P[I[t + k]! * 3 + 1]!, P[I[t + k]! * 3 + 2]!] as const);
        const x0 = Math.min(tri[0]![0], tri[1]![0], tri[2]![0]), x1 = Math.max(tri[0]![0], tri[1]![0], tri[2]![0]);
        const z0 = Math.min(tri[0]![2], tri[1]![2], tri[2]![2]), z1 = Math.max(tri[0]![2], tri[1]![2], tri[2]![2]);
        let covered: boolean | undefined;
        for (const { slot, nx, nz, cos, sin, spans, crossings, bounds } of grids) {
          if (x1 <= bounds[0] || x0 >= bounds[2] || z1 <= bounds[1] || z0 >= bounds[3]) continue;
          // Into the slot's frame (world.ts `localBox` inverted), from its footprint's corner: x across, z along, y up.
          const local = tri.map(([x, y, z]) => {
            const dx = x - slot.at[0], dz = z - slot.at[2];
            return [cos * dx - sin * dz + slot.footprint[0] / 2, y - slot.at[1], sin * dx + cos * dz + slot.footprint[2] / 2] as const;
          });
          crossCells(local, pieceBase + pieces.of[t / 3]!, nx, nz, crossings);
          if (Math.max(local[0]![1], local[1]![1], local[2]![1]) <= DRESSING) continue;
          const reach = (axis: 0 | 2, end: typeof Math.min, n: number) =>
            Math.max(0, Math.min(n - 1, Math.floor((end(local[0]![axis], local[1]![axis], local[2]![axis]) + (end === Math.min ? -BODY : BODY)) / SOLID_CELL)));
          const [w, , d] = slot.footprint;
          for (let i = reach(0, Math.min, nx); i <= reach(0, Math.max, nx); i++) for (let j = reach(2, Math.min, nz); j <= reach(2, Math.max, nz); j++) {
            const [cx0, cz0, cx1, cz1] = [i * SOLID_CELL, j * SOLID_CELL, (i + 1) * SOLID_CELL, (j + 1) * SOLID_CELL];
            const own = clipToCell(local, cx0, cz0, cx1, cz1);
            // Within BODY of the cell only counts what lies wholly outside the footprint (a wall's pipes, a tree's
            // limbs): what lies inside has cells of its own, and the collision RADIUS keeps a body off them.
            const near = own ? null : clipToCell(local, cx0 - BODY, cz0 - BODY, cx1 + BODY, cz1 + BODY);
            if (near && clipToCell(local, Math.max(0, cx0 - BODY), Math.max(0, cz0 - BODY), Math.min(w, cx1 + BODY), Math.min(d, cz1 + BODY))) continue;
            // A neighbouring measured prop already supplies its own collision; its faces need no duplicate
            // clearance on the current prop's edge.
            if (near && (covered ??= grids.some(({ bounds: b }) =>
              x0 >= b[0] + BODY - 1e-4 && z0 >= b[1] + BODY - 1e-4 &&
              x1 <= b[2] - BODY + 1e-4 && z1 <= b[3] - BODY + 1e-4))) continue;
            const span = own ?? near;
            if (!span || span[1] <= DRESSING) continue;
            const entry: Span = [span[0], span[1], !own];
            const list = spans.get(j * nx + i);
            if (list) list.push(entry);
            else spans.set(j * nx + i, [entry]);
          }
        }
      }
      pieceBase += pieces.count;
    }
  }
  return Object.fromEntries(grids.map(({ slot, nx, nz, spans, crossings }) => {
    // Each cell's top in centimetres, up from the base through every surface and every closed solid's inside a body
    // could not stand under (a block taller than a body is one solid, not a floor under a roof: the press's housing
    // read as two surfaces 2.7 m apart left a pit under its crown, "I fell through the roof … can't get out");
    // Nearby hardware wholly past the footprint keeps its actual vertical span, separate from the prop's
    // own tops; a low stand must never turn the air above a reel into a wall.
    // A prop hung off the floor (the Arrivals shuttle hull) is a closed body nobody gets inside: solid from its lowest
    // drawn surface over the cell (its `bottoms`, the air under it left open) up through every surface within its
    // footprint, however hollow its drawing ("i fall right thru this ship"). Over a floor prop's stack, past a body's
    // room, what more of it is drawn (a hoist's beam, a charger's arm, the press's crown overhanging its plinth) is a
    // deck of its own up through every surface over it with no room for a body: solid from its lowest surface, walked
    // under and stood on as drawn. Anything starting above the prop's footprint height is the room's: a ceiling, a
    // beam, a lamp overhead.
    const tops = new Int32Array(nx * nz), bottoms = new Int32Array(nx * nz), hung = slot.at[1] > 0;
    const cm = (y: number) => Math.round(y * 100 / SOLID_RISE) * SOLID_RISE;
    const decks: Deck[] = [], details: Deck[] = [];
    for (const [cell, list] of spans) {
      list.push(...insides(crossings.get(cell)));
      list.sort((a, b) => a[0] - b[0]);
      let top = 0, bottom = Infinity, k = 0;
      for (; k < list.length; k++) {
        const [low, high, near] = list[k]!;
        if (near) continue;
        if (hung ? low > slot.footprint[1] : low > top + HEIGHT) break;
        top = Math.max(top, high);
        bottom = Math.min(bottom, low);
      }
      tops[cell] = top > DRESSING ? cm(top) : 0;
      let detail: Deck | undefined;
      for (const [low, high, near] of list) {
        if (!near || low <= top + DRESSING || low >= top + HEIGHT) continue;
        if (detail && low <= detail.top) detail.top = Math.max(detail.top, high);
        else details.push(detail = { cell, bottom: low, top: high });
      }
      if (hung && tops[cell]! > 0 && bottom > DRESSING && cm(bottom) < tops[cell]!) bottoms[cell] = cm(bottom);
      if (hung) continue;
      for (let deck: Deck | undefined; k < list.length; k++) {
        const [low, high, near] = list[k]!;
        if (near) continue;
        if (deck && low <= deck.top + HEIGHT) deck.top = Math.max(deck.top, high);
        else if (low < slot.footprint[1]) decks.push(deck = { cell, bottom: low, top: high });
        else break;
      }
    }
    // Own decks and nearby hardware each keep separate layers, so clearance never removes a real footing.
    const extra = [decks, details].flatMap((runs, kind) => {
      const layers: { tops: Int32Array; bottoms: Int32Array }[] = [], depth = new Map<number, number>();
      for (const { cell, bottom, top } of runs) {
        // Round clearance outward, including thin horizontal faces; own decks retain the usual top tolerance.
        const low = kind ? Math.floor((bottom - 0.005) * 100 / SOLID_RISE) * SOLID_RISE : cm(bottom);
        const high = kind ? Math.ceil((top + 0.005) * 100 / SOLID_RISE) * SOLID_RISE : cm(top);
        if (high <= low) continue;
        const layer = depth.get(cell) ?? 0;
        depth.set(cell, layer + 1);
        const cells = layers[layer] ??= { tops: new Int32Array(nx * nz), bottoms: new Int32Array(nx * nz) };
        cells.tops[cell] = high;
        cells.bottoms[cell] = low;
      }
      return layers.flatMap(layer => mergeCells(layer.tops, layer.bottoms, nx, nz, slot));
    });
    const boxes = [...mergeCells(tops, bottoms, nx, nz, slot), ...extra];
    return [slot.id, boxes] as const;
  }).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Greedy rectangles of equal top and bottom over the grid, as boxes in the slot's frame centred on its base;
 * a raised solid carries its bottom sixth.
 */
function mergeCells(tops: Int32Array, bottoms: Int32Array, nx: number, nz: number, slot: PropSlot): SolidBox[] {
  const used = new Uint8Array(nx * nz), boxes: SolidBox[] = [];
  const [w, , d] = slot.footprint, at = (cells: number, size: number) => Math.round((Math.min(size, cells * SOLID_CELL) - size / 2) * 1000) / 1000;
  const free = (row: number, from: number, to: number, top: number, bottom: number) => {
    for (let k = from; k <= to; k++) if (tops[row * nx + k] !== top || bottoms[row * nx + k] !== bottom || used[row * nx + k]) return false;
    return true;
  };
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const top = tops[j * nx + i]!, bottom = bottoms[j * nx + i]!;
      if (!top || used[j * nx + i]) continue;
      let i1 = i, j1 = j;
      while (i1 + 1 < nx && free(j, i1 + 1, i1 + 1, top, bottom)) i1++;
      while (j1 + 1 < nz && free(j1 + 1, i, i1, top, bottom)) j1++;
      for (let row = j; row <= j1; row++) used.fill(1, row * nx + i, row * nx + i1 + 1);
      const rect = [at(i, w), at(j, d), at(i1 + 1, w), at(j1 + 1, d)] as const;
      boxes.push(bottom ? [...rect, top / 100, bottom / 100] : [...rect, top / 100]);
    }
  return boxes;
}

/**
 * Where the triangle (in the slot's frame) crosses the upright through each cell's centre, as [piece, height, 1 where
 * it faces up] onto that cell's `crossings`. A centre on an edge two faces share is counted for one of them only, by a
 * fixed rule on the edge's direction, so an upright crosses a closed surface as often going in as coming out.
 */
function crossCells(tri: readonly Corner[], piece: number, nx: number, nz: number, crossings: Map<number, number[]>): void {
  const [a, b, c] = tri as [Corner, Corner, Corner];
  // Twice the area of the triangle's shadow, signed as its normal's y: zero for an upright face, which no upright crosses.
  const facing = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  if (facing === 0) return;
  const turn = facing > 0 ? -1 : 1;
  const span = (axis: 0 | 2, n: number) => [
    Math.max(0, Math.ceil(Math.min(a[axis], b[axis], c[axis]) / SOLID_CELL - 0.5)),
    Math.min(n - 1, Math.floor(Math.max(a[axis], b[axis], c[axis]) / SOLID_CELL - 0.5)),
  ] as const;
  const [i0, i1] = span(0, nx), [j0, j1] = span(2, nz);
  for (let i = i0; i <= i1; i++)
    for (let j = j0; j <= j1; j++) {
      const x = (i + 0.5) * SOLID_CELL, z = (j + 0.5) * SOLID_CELL;
      let inside = true;
      for (let k = 0; k < 3 && inside; k++) {
        const p = tri[k]!, q = tri[(k + 1) % 3]!, ex = (q[0] - p[0]) * turn, ez = (q[2] - p[2]) * turn;
        const side = ex * (z - p[2]) - ez * (x - p[0]);
        inside = side > 0 || (side === 0 && (ez < 0 || (ez === 0 && ex > 0)));
      }
      if (!inside) continue;
      const s = ((z - a[2]) * (c[0] - a[0]) - (x - a[0]) * (c[2] - a[2])) / facing;
      const u = ((x - a[0]) * (b[2] - a[2]) - (z - a[2]) * (b[0] - a[0])) / facing;
      const list = crossings.get(j * nx + i), entry = [piece, a[1] + s * (b[1] - a[1]) + u * (c[1] - a[1]), facing > 0 ? 1 : 0];
      if (list) list.push(...entry);
      else crossings.set(j * nx + i, entry);
    }
}

/**
 * The heights each closed piece is solid over along a cell's upright, from its `crossings`: going up, it enters at a
 * face turned down and leaves at one turned up. A piece the upright meets out of that order (a floor, a soil top, a
 * panel drawn one-sided) is a sheet, measured by its surfaces alone.
 */
function insides(crossings: readonly number[] = []): Span[] {
  const order = Array.from({ length: crossings.length / 3 }, (_, k) => k * 3);
  // By piece, then upward; where a piece's faces meet at one height (crates stacked), the one entering first.
  order.sort((p, q) => crossings[p]! - crossings[q]! || crossings[p + 1]! - crossings[q + 1]! || crossings[p + 2]! - crossings[q + 2]!);
  const runs: Span[] = [];
  for (let k = 0; k < order.length;) {
    const piece = crossings[order[k]!]!, own: Span[] = [];
    let depth = 0, enter = 0, closed = true;
    for (; k < order.length && crossings[order[k]!] === piece; k++) {
      const y = crossings[order[k]! + 1]!, up = crossings[order[k]! + 2] === 1;
      if (!up && depth++ === 0) enter = y;
      if (up && --depth === 0) own.push([enter, y, false]);
      if (depth < 0) closed = false;
    }
    if (closed && depth === 0) runs.push(...own);
  }
  return runs;
}

/** The heights a triangle (in the slot's frame) spans over the cell [x0, x1] × [z0, z1], or null where it misses it. */
function clipToCell(tri: readonly Corner[], x0: number, z0: number, x1: number, z1: number): [number, number] | null {
  let polygon: Corner[] = [...tri];
  for (const [axis, limit, sign] of [[0, x0, 1], [0, x1, -1], [2, z0, 1], [2, z1, -1]] as const) {
    const clipped: Corner[] = [];
    for (let k = 0; k < polygon.length; k++) {
      const p = polygon[k]!, q = polygon[(k + 1) % polygon.length]!;
      const dp = (p[axis] - limit) * sign, dq = (q[axis] - limit) * sign;
      if (dp >= 0) clipped.push(p);
      if (dp * dq < 0) {
        const f = dp / (dp - dq);
        clipped.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f]);
      }
    }
    polygon = clipped;
    if (!polygon.length) return null;
  }
  let low = Infinity, high = -Infinity;
  for (const p of polygon) [low, high] = [Math.min(low, p[1]), Math.max(high, p[1])];
  return [low, high];
}

/**
 * What the solids' measure (and the hull parts' check, build/ship/solids.ts, which reaches this module) reads of the data
 * modules: every zone's layouts and what is made of them. Each zone's room packs are keyed beside it, by their own keys.
 */
export function solidsReads(): PackReads {
  return {
    ...assetFileReads(), ZONE_LAYOUTS, ALL_LAYOUTS, ROOM_LOOKS, lookOf: String(lookOf), ZONE_PALETTES,
    // How each kind of prop blocks: world.ts `propSolid` reads it, and it is a data module, not world.ts's text.
    PROP_BOX_KIND,
    "CONTENT.zones": Object.fromEntries(Object.entries(CONTENT.zones).map(([id, zone]) => [id, zone.windows?.exterior.model])),
    roomSun: ALL_LAYOUTS.map(layout => roomSun(layout.id)),
    zoneGeometry: [String(zoneGeometry), ZONE_LAYOUTS], zoneOfLayout: String(zoneOfLayout), propSolid: String(propSolid), useSolids: String(useSolids),
  };
}

/**
 * Measure and validate each requested zone, cached independently by its room keys and this module's code and reads.
 * Compose validated results onto the latest combined source; a complete build replaces and checks every zone.
 * Throws where drawing and collision disagree, leaving the combined source unchanged.
 */
export async function writeSolids(dir: string, zones: readonly { zone: string; rooms: readonly { id: AssetId; hash: string }[] }[]): Promise<boolean> {
  const hash = await generatorKey({ id: "prop-solids", entry: "build/station/solids.ts", extra: [], reads: solidsReads });
  const file = join(ROOT, SOLIDS_FILE);
  const measured = await Promise.all(zones.map(async ({ zone, rooms }) => {
    const layouts = ZONE_LAYOUTS[zone];
    if (!layouts) throw new Error(`solids: no layouts for zone ${zone}`);
    const key = new Bun.CryptoHasher("sha256").update([hash, zone, ...rooms.map(room => `${room.id}:${room.hash}`)].join("\n")).digest("hex");
    const bytes = await cached(`prop-solids-${zone.toLowerCase().replaceAll("_", "-")}` as AssetId, key, async () => {
      const meshes = (await Promise.all(rooms.map(async room => {
        const path = join(dir, `${room.id}.pack`);
        return readPack(await Bun.file(path).arrayBuffer(), path);
      }))).flatMap(pack => packMeshes(pack));
      const solids = measureSolids(meshes, layouts);
      const previous = await Bun.file(file).json() as Record<string, SolidBox[]>;
      useSolids({ ...previous, ...solids });
      try {
        const violations = layouts.flatMap(layout =>
          [...worldAgreement(layout, meshes), ...topAgreement(layout, meshes)].map(line => `${layout.id} ${line}`));
        if (violations.length)
          throw new Error(`A zone's collision disagrees with its drawing:\n  ${violations.slice(0, 16).join("\n  ")}${violations.length > 16 ? `\n  … ${violations.length - 16} more` : ""}`);
      } finally {
        useSolids(previous);
      }
      return new TextEncoder().encode(solidsText(solids));
    }, undefined, "json");
    return { zone, solids: JSON.parse(new TextDecoder().decode(bytes)) as Record<string, SolidBox[]> };
  }));
  const complete = Object.keys(ZONE_LAYOUTS).every(zone => zones.some(each => each.zone === zone));
  const ownership = Object.fromEntries(Object.entries(ZONE_LAYOUTS).map(([zone, layouts]) =>
    [zone, layouts.flatMap(layout => layout.props.filter(propSolid).map(prop => prop.id))]));
  const result = writeZoneSolids(file, measured, ownership, complete);
  useSolids(result.solids);
  return result.changed;
}
