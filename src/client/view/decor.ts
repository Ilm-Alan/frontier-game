// The cabin's placed pieces (shared/interior.ts placements): each drawn from its item's own pack (`decorPackId`,
// build/decor) where `placementWorld` stands it, in rooms that are placed; a room kept in the library keeps its pieces
// undrawn. Pets are not drawn here, placed or held: a PET placement's animal is an entity the actors draw, and a held
// pet's ghost is its own figure (view/pet.ts).
// A piece's pack loads only once it is placed (`load`, which the veil waits on aboard), and the paintings of its screens
// with it, so a console never shows bare glass behind the lifted veil; the pieces a load brings are
// drawn whole once all its packs are in, never before, in the interior's placement order, so neither the frame nor the
// cabin's light depends on which pack arrived first. `changed` tells the cabin whenever the pieces drawn move; a piece
// is lit live, as what moves is (engine/cabin-light.ts), so it shows lit from the frame it is placed, and one taken
// away goes at once.
// Ghosts (hud/decorate.ts) are drawn here too: a held piece tinted by whether it may land. In build mode every piece
// carries a rim (engine/outline.ts), and what the pointer is on is found by the very triangles drawn (`pick`).
import { decorPackId } from "../../engine/assets";
import type { CabinPiece } from "../../engine/cabin-light";
import { mat4, type Mat4, type Vec3 } from "../../engine/math";
import { OUTLINE_GROUPS, OUTLINE_TIERS, outlineWord, type OutlineTier } from "../../engine/outline";
import type { PackAnchor } from "../../engine/pack-format";
import type { Instance, MeshHandle, Sphere } from "../../engine/world";
import type { SceneWorld } from "../../engine/scene";
import { CONTENT, type DecorItem } from "../../shared/content";
import { moodTint, placementWorld, type ShipInterior } from "../../shared/interior";
import type { DecorGhost } from "../hud/decorate";
import type { LoadedPack, ViewContext } from "./context";
import { loadScreenPictures } from "./screens";

interface CabinDecor {
  /** Loads what the interior's placed pieces draw; the cabin's veil waits on it. */
  load(interior: ShipInterior | null): Promise<void>;
  /** Whether every placed piece's model already has resident geometry and its screens' paintings. */
  ready(interior: ShipInterior | null): boolean;
  /** The pieces to draw: the interior's placements in placed rooms (null: none). */
  set(interior: ShipInterior | null): void;
  /** The ghosts to draw over them (none by default). */
  ghosts(ghosts: readonly DecorGhost[]): void;
  /**
   * Build mode's rims: off, or on every piece (each movable), stronger on `pointed` (by placement id: what a click
   * would pick up), the ghosts' strongest of all. `blocked`: the pieces that refuse the held one where it is aimed,
   * painted red as its ghost is.
   */
  outline(building: boolean, pointed: readonly string[], blocked: readonly string[]): void;
  /**
   * The first drawn surface along the segment `from`→`to`: the placed piece it belongs to (its placement id; null for
   * anything else drawn) and how far along (0–1). Null where it meets nothing drawn.
   */
  pick(from: Readonly<Vec3>, to: Readonly<Vec3>): { id: string | null; along: number } | null;
  /** Build mode's open shelf: those pieces' models fetched ahead, so a piece picked from it is on the pointer at once. */
  prefetch(items: readonly string[]): void;
  /** Shown only while the cabin is. */
  setVisible(on: boolean): void;
  /** The pieces placed, in the interior's placement order, as the cabin's light takes them. */
  pieces(): CabinPiece[];
  /** Resting height at an actually placed pet bed; zero on bare deck or another floor. */
  bedHeight(position: Readonly<Vec3>): number;
  /** The placed pieces' painted screens (their anchors in the cabin's frame) and the pictures loaded for them. */
  screens(): { anchors: PackAnchor[]; pictures: ReadonlyMap<string, ImageBitmap> };
}

/**
 * How a ghost reads: its albedo multiplier and its glow. It is the piece itself, drawn whole in its own colours under a
 * light cast (green where it may land, red where not), told from what is placed by its rim. Drawn three quarters
 * through a screen door under a strong glow, it trailed dots behind it as it moved, a dark bookcase read as a pale
 * green slab, and a climber's leaves as white cards.
 */
export const GHOST_LOOKS: Readonly<Record<DecorGhost["look"], { paint: readonly [number, number, number]; glow: readonly [number, number, number] }>> = {
  VALID: { paint: [0.9, 1.1, 0.92], glow: [0.004, 0.02, 0.008] },
  INVALID: { paint: [1.7, 0.45, 0.4], glow: [0.2, 0.02, 0.02] },
};
/**
 * Build mode's rim groups (engine/outline.ts OUTLINE_GROUPS of them): the pieces drawn take 1 up to `pieces`, each the
 * least that no piece within RIM_NEAR of it has, so pieces that touch or stand on one another never share one; the pets
 * take theirs from `pets` and the ghosts of what is held from `ghosts` on, which no piece takes.
 */
export const RIM_GROUPS = { pieces: OUTLINE_GROUPS - 9, pets: OUTLINE_GROUPS - 8, ghosts: OUTLINE_GROUPS - 3 } as const;
/** How far apart two pieces' bounds may be and still be told apart by their rims' groups, m. */
const RIM_NEAR = 0.25;
/** Sets `instances`' outline word, touching only those that change. */
export function setRim(world: SceneWorld, instances: Iterable<Instance>, group: number, tier: OutlineTier | 0) {
  const word = tier ? outlineWord(group, tier) : 0;
  for (const instance of instances) {
    if ((instance.outline ?? 0) === word) continue;
    instance.outline = word;
    world.touch(instance);
  }
}

const decorItem = (id: string): DecorItem | undefined => { const item = CONTENT.items[id]; return item?.kind === "DECOR" ? item : undefined; };
/** The build/decor model an item draws (pets, drawn elsewhere, have none here). */
const modelOf = (id: string): string | null => { const model = decorItem(id)?.model; return model?.startsWith("decor:") ? model : null; };

/** The build/decor models the interior's placed pieces draw. */
function modelsOf(interior: ShipInterior | null): string[] {
  if (!interior) return [];
  const placed = new Set(interior.rooms.flatMap(room => room.placement ? [room.design] : []));
  return [...new Set(interior.placements.flatMap(placement => {
    const model = placed.has(placement.room) ? modelOf(placement.item) : null;
    return model ? [model] : [];
  }))];
}

/** Geometry packs for the placed pieces only; pets keep their existing actor resources. */
export function decorPacks(interior: ShipInterior | null): string[] {
  return modelsOf(interior).map(decorPackId);
}

/** A piece's matrix: at `position`, its front (+z) turned `yaw`. */
function standing(position: Readonly<Vec3>, yaw: number): Mat4 {
  const c = Math.cos(yaw), s = Math.sin(yaw), at = mat4.create();
  at.set([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, position[0], position[1], position[2], 1]);
  return at;
}

interface BedSurface { position: Readonly<Vec3>; height: number }

/** `changed`: the pieces drawn moved (the cabin's light takes them); `screensChanged`: their painted screens did. */
export function createDecor(ctx: ViewContext, changed?: () => void, screensChanged?: () => void): CabinDecor {
  const world = ctx.renderer.world;
  /** Each loaded model's pack and meshes, by model. */
  const loaded = new Map<string, { pack: LoadedPack; meshes: readonly MeshHandle[] }>();
  const loading = new Map<string, Promise<void>>();
  /** What each placement draws now: its key (item, where it stands, the cabin's light), its instances, its bounds (x, y, z, radius) and rim's group, the piece lit by the cabin, bed and screens. */
  const placed = new Map<string, { key: string; instances: Instance[]; sphere: Sphere; group: number; piece: CabinPiece | null; bed: BedSurface | null; screens: PackAnchor[] }>();
  /** The placement each drawn instance belongs to. */
  const owners = new Map<Instance, string>();
  /** Build mode's rims (`outline`): null off, else the pieces pointed at. */
  let rims: ReadonlySet<string> | null = null;
  /** The pieces that refuse the held one (`outline`), and those painted red for it now. */
  let refusing: ReadonlySet<string> = new Set();
  const painted = new Set<string>();
  /** The painted screens' pictures, each loaded with the first model that shows it. */
  const pictures = new Map<string, ImageBitmap>();
  const beds: BedSurface[] = [];
  /** The ghosts drawn now, and those asked for. */
  let ghostInstances: Instance[] = [], ghostsWanted: readonly DecorGhost[] = [], ghostsDrawn = "", ghostShape = "";
  let visible = false;
  /** The interior last asked for, drawn again as packs come in, and the models the last `load` asked for. */
  let wanted: ShipInterior | null = null;
  let asked: readonly string[] = [], prefetched: readonly string[] = [];

  function request(models: readonly string[]): Promise<unknown> {
    return Promise.all(models.map(model => {
      let known = loading.get(model);
      if (!known) {
        const id = decorPackId(model);
        known = ctx.pack(id).then(async pack => {
          // Its screens' paintings come in with it: a model counts as loaded only once its screens can show them.
          const anchors = pack.pack.json.roots.find(each => each.name === model)?.anchors ?? [];
          for (const [picture, bitmap] of await loadScreenPictures(anchors.flatMap(({ extras }) => typeof extras.picture === "string" ? [extras.picture] : [])))
            pictures.set(picture, bitmap);
          loaded.set(model, { pack, meshes: pack.handle.roots.get(model) ?? [] });
        });
        loading.set(model, known);
      }
      return known;
    }));
  }

  function draw() {
    const interior = wanted, order: string[] = [];
    let moved = false;
    const want = new Map<string, { key: string; item: DecorItem; position: Vec3; yaw: number }>();
    for (const placement of interior?.placements ?? []) {
      const item = decorItem(placement.item), at = item && interior ? placementWorld(interior, placement) : null;
      if (!item || !at) continue;
      want.set(placement.id, { key: JSON.stringify([placement.item, at.position, at.yaw, interior!.lighting]), item, position: [...at.position] as Vec3, yaw: at.yaw });
      order.push(placement.id);
    }
    for (const [id, was] of placed) {
      if (want.get(id)?.key === was.key) continue;
      for (const instance of was.instances) { world.removeInstance(instance); owners.delete(instance); }
      painted.delete(id);
      placed.delete(id);
      moved = true;
    }
    for (const id of order) {
      const piece = want.get(id)!, model = piece.item.model.startsWith("decor:") ? loaded.get(piece.item.model) : undefined;
      if (placed.has(id)) continue;
      const bed = piece.item.role === "PET_BED" && piece.item.sleepHeight !== undefined ? { position: piece.position, height: piece.item.sleepHeight } : null;
      // A pet stands for itself (view/pet.ts); its bed and every other piece wait for their model.
      if (!model) {
        if (!piece.item.model.startsWith("decor:")) placed.set(id, { key: piece.key, instances: [], piece: null, bed, screens: [], sphere: [0, 0, 0, 0], group: 0 });
        continue;
      }
      const at = standing(piece.position, piece.yaw);
      // Its lamps and glows answer the cabin's mood and accent, as the rooms' own do.
      const instances = model.meshes.map(mesh => {
        const tint = mesh.paint.color && interior ? moodTint(mesh.name, mesh.paint.color, interior.lighting) : null;
        return world.addInstance(mesh, at, { castsShadow: true, cameraCollision: true, ...(tint ? { tint: [...tint, 1] } : {}) });
      });
      for (const instance of instances) world.setVisible(instance, visible);
      // Its painted screens (a console's, a viewscreen's) stand where the piece does.
      const root = model.pack.pack.json.roots.find(each => each.name === piece.item.model);
      const screens = (root?.anchors ?? []).filter(anchor => anchor.extras.anchor === "screen")
        .map(anchor => ({ ...anchor, name: `${id}:${anchor.name}`, matrix: [...mat4.multiply(mat4.create(), at, new Float32Array(anchor.matrix))] }));
      for (const instance of instances) owners.set(instance, id);
      const { footprint: [w, d], height: h, mount } = piece.item, rise = mount === "WALL" ? 0 : mount === "CEILING" ? -h / 2 : h / 2;
      const sphere: Sphere = [piece.position[0], piece.position[1] + rise, piece.position[2], Math.hypot(w, d, h) / 2];
      placed.set(id, { key: piece.key, instances, bed, screens, sphere, group: 0, piece: { pack: model.pack.pack, instances } });
      moved = true;
    }
    if (moved) {
      colourPieces();
      beds.length = 0;
      for (const entry of placed.values()) if (entry.bed) beds.push(entry.bed);
      changed?.();
      screensChanged?.();
    }
    rimPieces();
    paintRefusing();
    drawGhosts();
    // A model neither drawn, asked for nor ghosted goes, its pack given back.
    const kept = new Set([...modelsOf(interior), ...asked, ...prefetched, ...ghostsWanted.flatMap(ghost => modelOf(ghost.item) ?? [])]);
    for (const model of loaded.keys()) {
      if (kept.has(model)) continue;
      loaded.delete(model);
      loading.delete(model);
      ctx.release(decorPackId(model));
    }
  }

  /** Each piece drawn takes the least rim group no piece near it has taken (RIM_GROUPS). */
  function colourPieces() {
    const coloured: { sphere: Sphere; group: number }[] = [];
    for (const entry of placed.values()) {
      if (!entry.instances.length) continue;
      const [x, y, z, r] = entry.sphere, taken = new Set<number>();
      for (const other of coloured) {
        const [ox, oy, oz, or] = other.sphere;
        if (Math.hypot(ox - x, oy - y, oz - z) < r + or + RIM_NEAR) taken.add(other.group);
      }
      let group = 1;
      while (taken.has(group) && group < RIM_GROUPS.pieces) group++;
      entry.group = group;
      coloured.push(entry);
    }
  }

  /** Each piece's rim as build mode asks: its tier, on all its meshes; only what changed is touched. */
  function rimPieces() {
    for (const [id, entry] of placed) setRim(world, entry.instances, entry.group, !rims ? 0 : rims.has(id) ? OUTLINE_TIERS.pointed : OUTLINE_TIERS.movable);
  }

  /** The pieces that refuse the held one wear its refused ghost's paint and glow; the rest their own again. */
  function paintRefusing() {
    for (const [id, entry] of placed) {
      const on = refusing.has(id);
      if (on === painted.has(id)) continue;
      const paint = on ? GHOST_LOOKS.INVALID.paint : [1, 1, 1], glow = on ? GHOST_LOOKS.INVALID.glow : [0, 0, 0];
      for (const instance of entry.instances) {
        for (let k = 0; k < 3; k++) { instance.paint[k] = paint[k]!; instance.glow[k] = glow[k]!; }
        world.touch(instance);
      }
      if (on) painted.add(id); else painted.delete(id);
    }
  }

  /**
   * The ghosts as asked, once their models are in: tinted, never baked, casting no shadow. The same pieces moved are
   * the same instances moved, so the temporal pass sees their motion.
   */
  function drawGhosts() {
    const key = JSON.stringify([ghostsWanted, ghostsWanted.map(ghost => loaded.has(modelOf(ghost.item) ?? ""))]);
    if (key === ghostsDrawn) return;
    ghostsDrawn = key;
    const shape = JSON.stringify(ghostsWanted.map(ghost => [ghost.item, loaded.has(modelOf(ghost.item) ?? "")]));
    if (shape === ghostShape) {
      let next = 0;
      for (const ghost of ghostsWanted) {
        const model = loaded.get(modelOf(ghost.item) ?? "");
        if (!model) continue;
        const look = GHOST_LOOKS[ghost.look], at = standing(ghost.position, ghost.yaw);
        for (let m = 0; m < model.meshes.length; m++) {
          const instance = ghostInstances[next++]!;
          instance.world.set(at);
          for (let k = 0; k < 3; k++) { instance.paint[k] = look.paint[k]!; instance.glow[k] = look.glow[k]!; }
          world.touch(instance);
        }
      }
      return;
    }
    ghostShape = shape;
    for (const instance of ghostInstances) world.removeInstance(instance);
    ghostInstances = [];
    ghostsWanted.forEach((ghost, k) => {
      const model = loaded.get(modelOf(ghost.item) ?? "");
      if (!model) return;
      // Each ghost its own rim, the strongest: a held piece and what stands on it are told apart.
      const look = GHOST_LOOKS[ghost.look], at = standing(ghost.position, ghost.yaw);
      const rim = outlineWord(Math.min(RIM_GROUPS.ghosts + k, OUTLINE_GROUPS), OUTLINE_TIERS.held);
      for (const mesh of model.meshes) {
        const instance = world.addInstance(mesh, at, { castsShadow: false, cameraCollision: false });
        for (let c = 0; c < 3; c++) { instance.paint[c] = look.paint[c]!; instance.glow[c] = look.glow[c]!; }
        instance.outline = rim;
        world.touch(instance);
        world.setVisible(instance, visible);
        ghostInstances.push(instance);
      }
    });
  }

  const decor: CabinDecor = {
    ready: interior => modelsOf(interior).every(model => loaded.has(model)),
    async load(interior) {
      // Drawn once every model is in, each piece in the interior's order: the world's instances, and so the frame, never
      // depend on which pack arrived first.
      try {
        asked = modelsOf(interior);
        await request(asked);
      } finally {
        draw();
      }
    },
    set(interior) {
      wanted = interior;
      draw();
      void decor.load(interior);
    },
    ghosts(ghosts) {
      ghostsWanted = ghosts;
      drawGhosts();
      const models = [...new Set(ghosts.flatMap(ghost => modelOf(ghost.item) ?? []))];
      if (models.some(model => !loaded.has(model))) void request(models).then(draw);
    },
    prefetch(items) {
      const models = [...new Set(items.flatMap(id => modelOf(id) ?? []))];
      if (models.join() === prefetched.join()) return;
      prefetched = models;
      void request(prefetched).then(draw);
    },
    outline(building, pointed, blocked) {
      rims = building ? new Set(pointed) : null;
      refusing = new Set(building ? blocked : []);
      rimPieces();
      paintRefusing();
    },
    pick(from, to) {
      const hit = world.cameraObstruction.first(from, to);
      return hit && { id: owners.get(hit.instance) ?? null, along: hit.along };
    },
    setVisible(on) {
      visible = on;
      for (const entry of placed.values()) for (const instance of entry.instances) world.setVisible(instance, on);
      for (const instance of ghostInstances) world.setVisible(instance, on);
    },
    pieces() {
      return (wanted?.placements ?? []).flatMap(({ id }) => { const entry = placed.get(id); return entry?.piece ? [entry.piece] : []; });
    },
    screens: () => ({ anchors: [...placed.values()].flatMap(entry => entry.screens), pictures }),
    bedHeight(position) {
      for (let i = 0; i < beds.length; i++) {
        const bed = beds[i]!, at = bed.position;
        if (Math.hypot(at[0] - position[0], at[1] - position[1], at[2] - position[2]) < 0.3) return bed.height;
      }
      return 0;
    },
  };
  return decor;
}
