// Ships as drawn anywhere: each hull's parts from the `ship` pack (`ship-part:<slot>:<variant>`
// roots, authored in the ship's frame), its paint-scheme meshes in the ship's own paint. The space view places them in
// system coordinates (`renderer.space`, float64), both at the helm and behind cabin windows; zone dressing uses its room frame.
// Civilian freight hangs its SPACE_MODELS.cargo look under the keel amidships.
import { mat4, type Mat4 } from "../../engine/math";
import type { SpaceInstance } from "../../engine/space";
import type { Instance, MeshHandle } from "../../engine/world";
import { linearColor } from "../../shared/look";
import { CONTENT, STARTER_HULL, type ShipModel } from "../../shared/content";
import { add, rotate, type Quat, type Vec3 } from "../../shared/flight";
import HULL_CHASE from "../../shared/hull-chase.json";
import type { CargoLook } from "../../shared/haul";
import { SPACE_MODELS } from "../../shared/space";
/** Civilian freight hangs beneath the keel amidships. */
export const CARGO_HANG: readonly [number, number, number] = [0, -1.58, 0];
import type { SceneContext } from "../scenes/context";

/**
 * One ship to draw: its id, hull (a painted ship's id), civilian freight under it, and pose; `outside` for the dressing
 * outside a station's windows, too far off to shadow anything seen, and taking no live shadow (InstanceOptions.outside).
 */
export interface ShipPose {
  id: string; hull: string; cargo: CargoLook | null; position: readonly number[]; orientation: readonly number[];
  outside?: boolean;
  /** Destroyed and frozen: drawn dark (DERELICT_PAINT), its lights out. */
  derelict?: boolean;
}
/** A derelict's paint over its own: scorched and unlit (shared/remains.ts). */
export const DERELICT_PAINT = [0.15, 0.14, 0.13] as const;
export interface ShipModels {
  /** Holds the hull and, when needed by this scene, cargo models before its first visible ship. */
  prepare(cargo?: boolean): Promise<void>;
  /** The ships to draw now: new ones appear, missing ones go, the rest move. */
  set(ships: readonly ShipPose[]): void;
  /** Every placed ship's meshes (to show or hide them all). */
  visible(on: boolean): void;
  dispose(): void;
}

/** A painted ship's three colours as instance tints: primary, secondary, accent, linear RGBA. */
export function paintTint(hullId: string): number[] {
  const hull = CONTENT.ships[hullId] ?? CONTENT.ships[STARTER_HULL]!;
  return [hull.primary, hull.secondary, hull.accent].flatMap(hex => [...linearColor(hex), 1]);
}
/** The part roots a hull is built from (each with its own anchors: the engines' bells). */
export function partRoots(hull: Pick<ShipModel, "parts"> | string): string[] {
  const parts = typeof hull === "string" ? (CONTENT.ships[hull] ?? CONTENT.ships[STARTER_HULL]!).parts : hull.parts;
  return Object.entries(parts).map(([slot, variant]) => `ship-part:${slot}:${variant}`);
}
/**
 * The Wayfarer's chase boom at rest, metres behind and above her origin in her own axes (space/index.ts CHASE); every hull's
 * is this times `chaseScale`, so the boom keeps its angle and the camera sits on every ship alike.
 */
export const CHASE_BOOM = { back: 33.6, up: 7 } as const;

/**
 * How far the chase camera stands off a hull against the Wayfarer: so far that the drawn hull covers as much of the view as
 * hers, seen along the boom (build/ship/solids.ts measures it into hull-chase.json). A long tail running down under the
 * HUD is fine; what reads is how big the ship sits behind the heading, and a new hull needs nothing authored.
 */
export function chaseScale(hullId: string): number {
  const model = (CONTENT.ships[hullId] ?? CONTENT.ships[STARTER_HULL]!).model;
  return (HULL_CHASE as Record<string, number>)[model]!;
}

/** A placed mesh; `hung` for the cargo's, placed at the keel instead of the ship's origin. */
interface DrawnMesh { mesh: MeshHandle; instance: Instance; item: SpaceInstance | null; hung: boolean }
interface Drawn { hull: string; cargo: CargoLook | null; derelict: boolean; items: DrawnMesh[] }

export function createShipModels(ctx: SceneContext, mode: "WORLD" | "SPACE"): ShipModels {
  const world = ctx.renderer.world, space = ctx.renderer.space;
  const drawn = new Map<string, Drawn>();
  let roots: ReadonlyMap<string, readonly MeshHandle[]> | null = null;
  /** The cargo pack's roots; ships draw without their loads until it is in (or when it is not built). */
  let cargoRoots: ReadonlyMap<string, readonly MeshHandle[]> | null = null;
  let pending: readonly ShipPose[] = [];
  let shown = true;
  let disposed = false;
  let hullLoading: Promise<void> | null = null, cargoLoading: Promise<void> | null = null;
  function requestModels(cargo: boolean) {
    if (disposed) return;
    if (!hullLoading) {
      hullLoading = ctx.pack("ship").then(loaded => {
        if (disposed) return;
        roots = loaded.handle.roots;
        models.set(pending);
      });
      void hullLoading.catch(error => console.warn("ships: hull loading failed", error));
    }
    if (!cargoLoading && cargo) {
      cargoLoading = ctx.pack(SPACE_MODELS.cargo.pack).then(loaded => {
        if (disposed) return;
        cargoRoots = loaded.handle.roots;
        for (const id of [...drawn.keys()]) if (drawn.get(id)!.cargo) remove(id);
        models.set(pending);
      });
      void cargoLoading.catch(error => console.warn("ships: cargo loading failed", error));
    }
  }
  const scratch: Mat4 = mat4.create();

  function remove(id: string) {
    for (const { instance, item } of drawn.get(id)?.items ?? []) item ? space.remove(item) : world.removeInstance(instance);
    drawn.delete(id);
  }
  /** Where a ship's meshes go: the hull at its origin, the cargo at its keel. */
  function poseOf(ship: ShipPose, hung: boolean) {
    const rotation = ship.orientation as Quat;
    return { position: hung ? add(ship.position as Vec3, rotate(rotation, CARGO_HANG as Vec3)) : ship.position as Vec3, rotation };
  }
  function build(ship: ShipPose): Drawn {
    const tint = paintTint(ship.hull);
    const meshes = partRoots(ship.hull).flatMap(root => roots!.get(root) ?? []).map(mesh => ({ mesh, hung: false }));
    if (ship.cargo && cargoRoots) for (const mesh of cargoRoots.get(SPACE_MODELS.cargo.roots[ship.cargo]) ?? []) meshes.push({ mesh, hung: true });
    const items = meshes.map(({ mesh, hung }): DrawnMesh => {
      const at = poseOf(ship, hung);
      const options = { castsShadow: !ship.outside, ...(mesh.paint.tint?.startsWith("scheme") ? { tint } : {}) };
      if (mode === "SPACE") {
        const item = space.place(mesh, at, options);
        return { mesh, instance: item.instance, item, hung };
      }
      const instance = world.addInstance(mesh, mat4.compose(scratch, at.position, at.rotation, [1, 1, 1]), { ...options, dynamic: true, outside: ship.outside === true });
      return { mesh, instance, item: null, hung };
    });
    for (const { instance, mesh } of items) {
      world.setVisible(instance, shown);
      if (ship.derelict) {
        if (mesh.paint.family === "emissive") instance.paint.fill(0, 0, 3);
        else instance.paint.set(DERELICT_PAINT);
        instance.glow.fill(0);
        world.touch(instance);
      }
    }
    return { hull: ship.hull, cargo: ship.cargo, derelict: !!ship.derelict, items };
  }

  const models: ShipModels = {
    async prepare(cargo = false) {
      requestModels(cargo);
      await Promise.all([hullLoading, cargo ? cargoLoading : null]);
    },
    set(ships) {
      pending = ships;
      if (ships.length) requestModels(ships.some(ship => ship.cargo));
      if (!roots) return;
      const seen = new Set<string>();
      for (const ship of ships) {
        seen.add(ship.id);
        let d = drawn.get(ship.id);
        if (d && (d.hull !== ship.hull || d.cargo !== ship.cargo || d.derelict !== !!ship.derelict)) { remove(ship.id); d = undefined; }
        if (!d) { drawn.set(ship.id, build(ship)); continue; }
        const hull = poseOf(ship, false), keel = d.cargo ? poseOf(ship, true) : hull;
        for (const { item, instance, hung } of d.items) {
          const at = hung ? keel : hull;
          if (item) space.move(item, at);
          else {
            instance.world.set(mat4.compose(scratch, at.position, at.rotation, [1, 1, 1]));
            world.touch(instance);
          }
        }
      }
      for (const id of [...drawn.keys()]) if (!seen.has(id)) remove(id);
    },
    visible(on) {
      shown = on;
      for (const d of drawn.values()) for (const { instance } of d.items) world.setVisible(instance, on);
    },
    dispose() {
      disposed = true;
      for (const id of [...drawn.keys()]) remove(id);
    },
  };
  return models;
}
