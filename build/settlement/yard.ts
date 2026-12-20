// A settlement's yard: what its kit's pieces (build/settlement/kit.ts) are built into. A yard stands on a zone's open
// ground; each piece is placed on it and adds its shapes by finish and the solids a body cannot pass. Its roots are the
// buildings, each written whole and again coarse for the far view (build/core/drawing-lod.ts), so a hub across the
// crater costs what its silhouette needs.
import type { Manifold } from "manifold-3d";
import { compose, concat, multiply, transform, withValueUvs, type AssetDocument, type MeshData, type Paint, type Part } from "../core/mesh";
import { drawingLodDocuments } from "../core/drawing-lod";
import { toMesh } from "../core/manifold";
import { AMBER_LIGHT, CYAN_LIGHT, flat, GLASS, glow, lamp, lampGlow, made, PAINTS, WARM_LIGHT } from "../core/paint";
import { yawQuat } from "../core/primitives";
import type { AssetId, Mat4, Vec3 } from "../core/types";
import { plate, type PlateMap, type PlatePeriods } from "../space/plating";
import { FOLIAGE, paintedFoliage } from "../station/foliage";
import { SOLID, terrainHeight, type Terrain } from "../../src/shared/terrain";

/**
 * The paints a faction builds in: its pressure shells and housings, the same shell as riveted plate where a face is
 * big enough to want seams (`Piece.plated`), its doors and trim, and its ironwork. `dark`: nobody is home. Its windows,
 * its door lamps and whatever else of it glows are unlit glass, and its lamps light nothing.
 */
export interface Dress { shell: Paint; plating: Paint; trim: Paint; frame: Paint; dark?: true }
/**
 * The families' co-op: cream enamel, ochre doors, blackened iron. Its plate is the stations' chalk wall panels: two
 * metres square, a seam and a lit lip between them, each its own tone. The stations' hull plate, tried first, is a
 * shade apart from plate to plate and vanished in the crater's hard sun.
 */
export const COOP: Dress = { shell: PAINTS.shell, plating: { family: "trim", recipe: "wall-field" }, trim: PAINTS.ochre, frame: PAINTS.iron };
/**
 * The old shipyard, sixty years shut: its chalk enamel gone grey, its doors and bands a faded cyan, its ironwork bare.
 * Its plate is the stations' own, as the yard built them. `GHOST_YARD` is the same with nobody home.
 */
export const SHIPYARD: Dress = { shell: made("enamel", "deck", 0.5), plating: COOP.plating, trim: made("enamel", "cyan", 0.36), frame: PAINTS.iron };
export const GHOST_YARD: Dress = { ...SHIPYARD, dark: true };
/** Brightline's: slate enamel, signal yellow doors and bands, the same blackened iron. */
export const BRIGHTLINE: Dress = { shell: made("enamel", "slate", 0.55), plating: COOP.plating, trim: made("enamel", "ochre", 0.82), frame: PAINTS.iron };
/** Red Shadow's: soot housings and oxblood doors and bands, on the families' own cream plate, which it took. */
export const SHADOW: Dress = { shell: made("enamel", "graphite", 0.36), plating: COOP.plating, trim: made("enamel", "crimson", 0.5), frame: PAINTS.iron };

/** What every faction's yard is made of besides its dress: `occludes` false for what glows or is glass. */
const FINISHES = {
  steel: [PAINTS.steel, true], chrome: [PAINTS.chrome, true], brass: [PAINTS.brass, true], rubber: [PAINTS.rubber, true],

  valve: [made("enamel", "crimson", 0.6), true],
  /** A solar panel's cells. */
  cells: [made("polished", "slate", 0.3), true],
  /** A sandbag's cloth, filled with the ground's dust. */
  sack: [made("rough", "armour", 0.3), true],
  /** Poured footings and sleepers: regolith set hard. */
  footing: [flat("deck", 0.45), true],
  /** The ground's own dust, banked: one paint with the floor it lies on. */
  dust: [{ family: "tile", recipe: "regolith" }, true],
  /** A fresh-dug face: the ground's grey turned up, a shade darker than the dust lying on top. */
  spoil: [made("rough", "graphite", 0.42), true],
  /** A tent's canvas, faded to a dusty ochre. */
  canvas: [made("rough", "ochre", 0.42), true],
  /** Living rock, painted in space where it stands as the standing stones are (src/shared/recipes.ts `rock`). */
  rock: [{ family: "field", recipe: "rock" }, true],
  /** Bed soil, dark against the dust it lies on: from across the floor a field is its stripes. */
  // Plums darkest crimson, near the bloom of a ripe one: at 0.3 they read as cherries.
  soil: [flat("soil", 0.12), true], wood: [PAINTS.wood, true], bark: [PAINTS.bark, true], plum: [made("enamel", "crimson", 0.16), true],
  /** A kitchen garden's leaves, low-poly balls: the trees' painted foliage wants its own leaf-mass UVs. */
  greens: [made("rough", "sage", 0.45), true],
  /** A squash's rind, shaded round as the greens are. */
  squash: [made("rough", "ochre", 0.6), true],
  /** A dead tree's wood and a cut crop's stubble, bleached grey. */
  deadwood: [made("rough", "deck", 0.28), true],
  /** A lit port: amber as a lamp behind glass, where a lamp's own face glows near white. */
  window: [lampGlow("amber"), false],
  warm: [WARM_LIGHT, false], amber: [AMBER_LIGHT, false], readout: [CYAN_LIGHT, false], glass: [GLASS, false],
  /** A transporter pad's emitter glass, the pale cyan every pad aboard glows in. */
  padGlass: [glow("padGlass"), false],
  /** A pad's deck: the stations' deck plates with their rivets and inlays, laid by a map as a shell's plate is (`Piece.plated`). */
  deck: [{ family: "trim", recipe: "floor-deck" }, true],
  /** What runs down a shell from a port or a hoop and dries there. */
  grime: [made("matte", "deck", 0.36), true],
  /** A replaced plate, primed and never painted. */
  primer: [made("matte", "terracotta", 0.48), true],
  /** A marking's second colour beside the dress's trim: a stripe, a sign's chip, an extinguisher. */
  mark: [made("enamel", "crimson", 0.55), true],
  /** Plate a furnace's heat has darkened and scaled: a pot's wall, a pouring lip. */
  scorched: [made("metal", "graphite", 0.3), true],
  /** A pig of nickel-iron as it leaves the mould: grey, matte, a shade lighter than the ironwork. */
  pig: [made("metal", "slate", 0.5), true],
  /** Slag: black glass, set as it ran. */
  slag: [made("polished", "graphite", 0.12), true],
  /** Iron run molten and still bright in its mould, and the same cooling to a dull red. */
  molten: [glow("molten"), false], moltenDim: [glow("moltenDim"), false],
  /** A furnace's fire seen through a gap or a port. */
  furnace: [glow("furnaceWindow"), false],
  /** A radiator's hot channel showing down its panel. */
  heat: [glow("heatDim"), false],
  /** Water ice out of the crater's shadow: a core in its tray, frost on the ground about a hole. */
  ice: [{ family: "trim", recipe: "polished", tint: "colour", color: "#CFE8F4" }, true],
} as const satisfies Readonly<Record<string, readonly [Paint, boolean]>>;
/** `lamp`: a downlight's glowing face, which lights what is under it; each shape added is its own lamp. */
export type Finish = Exclude<keyof Dress, "dark"> | keyof typeof FINISHES | "canopy" | "lamp";

type Shape = Manifold | MeshData;
const isMesh = (shape: Shape): shape is MeshData => "positions" in shape;

/** A piece of a yard: a frame on its ground (metres, +y up, the piece's length along its own +x) and the root it is drawn in. */
export class Piece {
  constructor(private readonly yard: Yard, private readonly root: string, private readonly m: Mat4, readonly yaw: number) {}

  /** Adds what `make` builds, in this piece's frame; a yard measured only for its solids never calls it. */
  add(finish: Finish, make: () => Shape | readonly Shape[]): void {
    if (!this.yard.drawn) return;
    for (const shape of shapes(make())) this.yard.keep(this.root, finish, this.placed(finish, shape));
  }

  /**
   * Adds a coarse stand-in for this piece's `finish`, drawn instead of it from afar: `error` metres, the most its
   * outline strays from the near one's, from which the engine swaps it in only where that is under a quarter pixel
   * (src/engine/drawing-lod.ts). The far drawing never thins the closed, small shapes of a crown or a crop of fruit, so
   * without one they are drawn whole at any range.
   */
  addFar(finish: Finish, make: () => Shape | readonly Shape[], error: number): void {
    if (!this.yard.drawn) return;
    for (const shape of shapes(make())) this.yard.keepFar(this.root, finish, this.placed(finish, shape), error);
  }

  /** `shape` as a mesh in the zone's frame. */
  private placed(finish: Finish, shape: Shape): MeshData {
    // Banked dust is one rounded heap, and leaves and fruit are low-poly balls: their faces never crease. Creased,
    // a garden's 32-face leaves and squashes read as cut gems; a 20-face berry's edges turn 42°.
    return transform(isMesh(shape) ? shape : toMesh(shape, finish === "dust" ? 80 : finish === "greens" || finish === "plum" || finish === "squash" ? 120 : 30), this.m);
  }

  /**
   * Adds a big face as riveted plate: what `make` builds in this piece's frame, each vertex placed on the plating in
   * metres by `map` (build/space/plating.ts), which wraps where `periods` say; in the dress's shell colour, or as a
   * `deck`. A can's shell in one flat enamel read as a toy from ten metres; seams, rivets and plates a shade apart
   * give it a scale.
   */
  plated(make: () => Shape, map: PlateMap, periods: PlatePeriods = {}, finish: "plating" | "deck" = "plating"): void {
    if (!this.yard.drawn) return;
    const shape = make();
    this.yard.keep(this.root, finish, transform(plate(isMesh(shape) ? shape : toMesh(shape, 30), map, periods), this.m));
  }

  /** A frame within this one, at `at` and turned `yaw` about +y. */
  sub(at: Vec3, yaw = 0): Piece { return new Piece(this.yard, this.root, multiply(this.m, compose(at, yawQuat(yaw))), this.yaw + yaw); }

  /** A frame standing on the ground under this one's (x, z), turned `yaw` more: for what is set down beside a building. */
  onGround(x: number, z: number, yaw = 0): Piece {
    const [wx, , wz] = this.world([x, 0, z]);
    return new Piece(this.yard, this.root, compose([wx, this.yard.ground(wx, wz), wz], yawQuat(this.yaw + yaw)), this.yaw + yaw);
  }

  /** The ground's height under this frame's (x, z), in this frame: every frame of a yard is only turned about +y. */
  ground(x: number, z: number): number {
    const [wx, , wz] = this.world([x, 0, z]);
    return this.yard.ground(wx, wz) - this.m[13]!;
  }

  /** A point of this frame in the zone's. */
  world([x, y, z]: Vec3): Vec3 {
    const m = this.m;
    return [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!];
  }

  /**
   * A solid (src/shared/terrain.ts SOLID) filling the box from `min` to `max` in this frame. A zone's solids are boxes
   * square to its axes: a frame turned off the quarter fills its box with half-metre cells instead, since the one box
   * about a turned row of panels walled off two empty corners beside it.
   */
  solid(min: Vec3, max: Vec3, kind: (typeof SOLID)[keyof typeof SOLID]): void {
    const cm = (value: number) => Math.round(value * 100) / 100;
    const about = (x0: number, z0: number, x1: number, z1: number) => {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const x of [x0, x1]) for (const y of [min[1], max[1]]) for (const z of [z0, z1]) {
        const w = this.world([x, y, z]);
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, w[k]!); hi[k] = Math.max(hi[k]!, w[k]!); }
      }
      this.yard.solids.push(cm(lo[0]!), cm(lo[2]!), cm(hi[0]!), cm(hi[2]!), cm(lo[1]!), cm(hi[1]!), kind);
    };
    if (Math.abs(Math.sin(2 * this.yaw)) < 0.02) return about(min[0], min[2], max[0], max[2]);
    const CELL = 0.5, across = Math.max(1, Math.ceil((max[0] - min[0]) / CELL)), deep = Math.max(1, Math.ceil((max[2] - min[2]) / CELL));
    for (let i = 0; i < across; i++) for (let j = 0; j < deep; j++)
      about(min[0] + (max[0] - min[0]) * i / across, min[2] + (max[2] - min[2]) * j / deep, min[0] + (max[0] - min[0]) * (i + 1) / across, min[2] + (max[2] - min[2]) * (j + 1) / deep);
  }

  /**
   * Solids shaped to what is drawn in this frame, in squares `cell` metres across over (x0, z0) to (x1, z1): each a box
   * as tall as the highest `top` gives over its corners, edges and middle (null where nothing stands), run together
   * along x while those tops keep within `level`. A box runs down under the ground, or with `thick` is a shell that deep
   * under its lowest point, which a body walks beneath. A body stands on what it is drawn standing on and jumps onto a
   * roof: one box about a can as high as its crest stood a wall in the air beside its flanks, never stood on.
   */
  relief(x0: number, z0: number, x1: number, z1: number, top: (x: number, z: number) => number | null,
    { kind = SOLID.top, cell = 0.25, level = 0.05, thick }: { kind?: (typeof SOLID)[keyof typeof SOLID]; cell?: number; level?: number; thick?: number } = {}): void {
    const across = Math.max(1, Math.round((x1 - x0) / cell)), deep = Math.max(1, Math.round((z1 - z0) / cell));
    const dx = (x1 - x0) / across, dz = (z1 - z0) / deep;
    for (let j = 0; j < deep; j++) {
      const za = z0 + j * dz, zb = za + dz;
      // The run's highest and lowest tops, its lowest point drawn, and the ground's lowest under it.
      let run: { from: number; to: number; high: number; least: number; low: number; under: number } | null = null;
      const flush = () => {
        if (run) this.solid([run.from, thick === undefined ? run.under : run.low - thick, za], [run.to, run.high, zb], kind);
        run = null;
      };
      for (let i = 0; i < across; i++) {
        const xa = x0 + i * dx, xb = xa + dx;
        let high = -Infinity, low = Infinity;
        for (const u of [0, 0.5, 1]) for (const v of [0, 0.5, 1]) {
          const y = top(xa + u * dx, za + v * dz);
          if (y !== null) { high = Math.max(high, y); low = Math.min(low, y); }
        }
        if (high === -Infinity) { flush(); continue; }
        const under = thick === undefined ? Math.min(-1, Math.min(this.ground(xa, za), this.ground(xb, za), this.ground(xa, zb), this.ground(xb, zb)) - 0.5) : 0;
        if (run && Math.max(high, run.high) - Math.min(high, run.least) <= level) {
          run.to = xb; run.high = Math.max(run.high, high); run.least = Math.min(run.least, high); run.low = Math.min(run.low, low); run.under = Math.min(run.under, under);
          continue;
        }
        flush();
        run = { from: xa, to: xb, high, least: high, low, under };
      }
      flush();
    }
  }
}

/** A settlement on `terrain` in a faction's `dress`. `drawn` false measures its solids alone and builds no shape. */
export class Yard {
  /** SOLID_NUMBERS each (src/shared/terrain.ts `Terrain.solids`). */
  readonly solids: number[] = [];
  private readonly roots = new Map<string, Map<Finish, MeshData[]>>();
  private readonly whole = new Set<string>();
  /** Each root's far stand-ins by finish (`Piece.addFar`) and the most each strays, metres. */
  private readonly far = new Map<string, Map<Finish, { meshes: MeshData[]; error: number }>>();
  constructor(private readonly terrain: Terrain, private readonly dress: Dress, readonly drawn: boolean) {}

  ground(x: number, z: number): number { return terrainHeight(this.terrain, x, z); }

  /** A piece drawn in `root`, standing on the ground at (x, z), its length turned `yaw` about +y from east. */
  piece(root: string, x: number, z: number, yaw = 0): Piece { return new Piece(this, root, compose([x, this.ground(x, z), z], yawQuat(yaw)), yaw); }

  /** A piece in the zone's own frame: what runs across the ground from place to place (a pipe run). */
  across(root: string): Piece { return new Piece(this, root, compose([0, 0, 0]), 0); }

  /** A piece standing at `at`, wherever the ground is: what is set on a roof. */
  pieceAt(root: string, at: Vec3, yaw = 0): Piece { return new Piece(this, root, compose(at, yawQuat(yaw)), yaw); }

  /**
   * `root` is drawn whole from any distance. What lies flat on the ground (a field's beds) is a few centimetres proud
   * and thinned away to nothing, while its dark stripes still read from across the floor.
   */
  keepWhole(root: string): void { this.whole.add(root); }

  keep(root: string, finish: Finish, mesh: MeshData): void {
    let finishes = this.roots.get(root);
    if (!finishes) this.roots.set(root, finishes = new Map());
    const meshes = finishes.get(finish);
    if (meshes) meshes.push(mesh); else finishes.set(finish, [mesh]);
  }

  keepFar(root: string, finish: Finish, mesh: MeshData, error: number): void {
    let finishes = this.far.get(root);
    if (!finishes) this.far.set(root, finishes = new Map());
    const far = finishes.get(finish);
    if (far) { far.meshes.push(mesh); far.error = Math.max(far.error, error); } else finishes.set(finish, { meshes: [mesh], error });
  }

  /** `root`'s part of `finish` (a lamp's are their own). */
  private part(root: string, finish: Exclude<Finish, "lamp"> | "dead-lamp", meshes: readonly MeshData[]): Part {
    const mesh = concat(meshes, `${root} ${finish}`), name = `${root}-${finish}`;
    if (finish === "canopy") return { name, mesh: paintedFoliage(mesh), paint: FOLIAGE, occludes: true };
    if (finish === "shell" || finish === "plating" || finish === "trim" || finish === "frame") return { name, mesh, paint: this.dress[finish], occludes: true };
    if (finish === "dead-lamp" || (this.dress.dark && (finish === "window" || finish === "warm" || finish === "amber" || finish === "readout"))) return { name, mesh, paint: GLASS, occludes: false };
    const [paint, occludes] = FINISHES[finish];
    // A part not marked smooth has its normals creased again when packed (build/core/pack.ts): the garden's balls,
    // shaded round in `add`, came out faceted until they were.
    return finish === "dust" || finish === "greens" || finish === "plum" || finish === "squash" ? { name, mesh, paint, occludes, smooth: true } : { name, mesh, paint, occludes };
  }

  /** Each root's document and its coarse far one. */
  documents(id: AssetId): AssetDocument[] {
    return [...this.roots].flatMap(([root, finishes]) => {
      const parts: Part[] = [...finishes].flatMap(([finish, meshes]): Part[] =>
        finish !== "lamp" ? [this.part(root, finish, meshes)] : this.dress.dark ? [this.part(root, "dead-lamp", meshes)] : meshes.map((mesh, n) => lamp(`${root}-lamp-${n}`, mesh, "DOWNLIGHT")));
      const document: AssetDocument = { id, root, anchors: [], rays: false, parts };
      if (this.whole.has(root)) return [document];
      const documents = drawingLodDocuments(document), stands = this.far.get(root);
      if (!stands) return documents;
      // The stand-ins take the place of a generated reduction of their part, as one would (src/engine/drawing-lod.ts).
      const ins: Part[] = [...stands].map(([finish, { meshes, error }]) =>
        withValueUvs({ ...this.part(root, finish as Exclude<Finish, "lamp">, meshes), smooth: true, apart: true, extras: { drawingLodError: error } }));
      const names = new Set(ins.map(part => part.name)), far = documents.find(d => d.root === `${root}:far`);
      if (far) return [document, { ...far, parts: [...far.parts.filter(part => !names.has(part.name)), ...ins] }];
      return [document, { ...document, root: `${root}:far`, parts: ins, anchors: [], dark: true, rays: false, extras: { ...document.extras, drawingLodOf: root } }];
    });
  }
}

/** What a piece's `make` built, one shape or many, as a list. */
function shapes(made: Shape | readonly Shape[]): readonly Shape[] {
  return isMesh(made as Shape) || !Array.isArray(made) ? [made as Shape] : made as readonly Shape[];
}
