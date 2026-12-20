// What build mode draws in the cabin beside its pieces (view/decor.ts draws their ghosts): every doorway marked on the
// deck, an open one with a faint glowing sheet over its sealed wall (a room may join there), and, while a library
// room's tile is pointed at, that room as its own model where a press would join it, the doorway's threshold lit
// brighter and its seal taken away so the room shows through. A transporter held wears an arrow on its pad, toward its
// front: the way whoever beams aboard will face, which the pad's own shape does not show.
import { mat4, quat } from "../../engine/math";
import { CONTENT } from "../../shared/content";
import { decorItem, interiorPackId, starterInterior, transformDeck, type Doorway, type ShipInterior } from "../../shared/interior";
import { CABIN_DOOR_HEIGHT, INTERIOR_FLOOR, OUTWARD } from "../../shared/room-kit";
import type { DecorGhost, RoomGhost } from "../hud/decorate";
import { loadCabinModel, type CabinModel } from "./cabin-model";
import type { ViewContext } from "./context";

/**
 * How the marks read: added light, display terms (linear). An open doorway is unmistakable: a bright warm threshold, a
 * lit frame round its sealed wall with a faint sheet inside and a plus at its middle (a room may be added here); a
 * joined one is only a quiet cool strip. The doorway a room is shown at burns brighter still, and the one clicked, where
 * the next room joins, wears a brighter frame, plus and sheet than the other open ones. The held transporter's
 * arrow is the one mark that is no light: its pad glows, so the arrow is painted dark over it, in its ghost's colour
 * (green where it may land, red where it may not).
 */
const MARKS = {
  open: { strip: [0.85, 0.55, 0.16, 1], sheet: [0.09, 0.06, 0.02, 1], frame: [1.1, 0.72, 0.22, 1], plus: [0.7, 0.46, 0.14, 1] },
  chosen: { strip: [1.3, 0.85, 0.26, 1], sheet: [0.2, 0.13, 0.045, 1], frame: [2, 1.3, 0.4, 1], plus: [1.6, 1.05, 0.32, 1] },
  shown: { strip: [1.3, 0.85, 0.26, 1] },
  joined: { strip: [0.05, 0.11, 0.15, 1] },
  /** The strip's depth across the doorway, m, how far the sheet and frame stand in from the doorway's plane (clear of the wall's own depth, so the deck's depth never hides them), the frame's bar width and the plus's half span, m. */
  depth: 0.35, inset: 0.25, bar: 0.035, plus: 0.22,
  /** The arrow, on the pad's lit disc (so no wall it faces hides it): its point ahead of the pad's middle, its head's arms' span to either side (and as far back: they stand square to each other), its tail behind the middle, its bars' width and its height over the pad's foot (clear of the pad's top), m. */
  arrival: { VALID: [0, 0.05, 0.02, 1], INVALID: [0.09, 0, 0, 1], tip: 0.46, half: 0.27, tail: 0.36, bar: 0.1, lift: 0.08 },
} as const;

export interface BuildMarks {
  /** The doorways to mark, the library room shown where it would join (null: none), the ghosts of what is held, and the open doorway chosen for the next room (null: none). */
  set(doorways: readonly Doorway[], room: RoomGhost | null, ghosts: readonly DecorGhost[], door: Doorway | null): void;
  /** The pack id of the seal the shown room's doorway hides (the cabin leaves it undrawn), or null. */
  hiddenSeal(): string | null;
  /** Queues this frame's marks. */
  frame(): void;
  setVisible(on: boolean): void;
}

/** A shown room's own cabin: that room alone at the origin, bare (the starter's pieces stand in rooms it lacks). */
export function soloInterior(design: string): ShipInterior {
  return { ...starterInterior(), rooms: [{ design, placement: { position: [0, 0], rotation: 0 } }], placements: [] };
}

export function createBuildMarks(ctx: ViewContext): BuildMarks {
  const { renderer } = ctx, world = renderer.world;
  let doorways: readonly Doorway[] = [], room: RoomGhost | null = null, pad: DecorGhost | null = null, door: Doorway | null = null, visible = false;
  /** Each shown room's own model, alone at the origin with every doorway closed (loaded on first use); the one it joins by opens. */
  const models = new Map<string, CabinModel>(), loads = new Set<string>();

  function load(design: string) {
    if (loads.has(design)) return;
    loads.add(design);
    loadCabinModel(ctx, soloInterior(design), false).then(model => {
      models.set(design, model);
      place();
    }).catch((error: unknown) => { loads.delete(design); console.error(error); });
  }
  function place() {
    const joined = joining(), open = joined && room ? interiorPackId({ design: room.design, component: "SEAL", port: joined.port }) : null;
    for (const [design, model] of models) for (const { id, world: local, instances } of model.spaces) for (const instance of instances) {
      const here = visible && room?.design === design;
      if (here) {
        const [x, z] = room!.placement.position;
        world.setDynamic(instance);
        mat4.multiply(instance.world, mat4.compose(mat4.create(), [x, 0, z], quat.yaw(room!.placement.rotation * Math.PI / 2), [1, 1, 1]), local);
        for (let k = 0; k < 3; k++) instance.paint[k] = 1;
        world.touch(instance);
      }
      world.setVisible(instance, here && id !== open);
    }
  }
  /** The open doorway of the cabin the shown room joins by, and the room's own doorway that meets it; null when none. */
  function joining(): { doorway: Doorway; port: string } | null {
    const held = room;
    if (!held) return null;
    for (const port of CONTENT.rooms[held.design]?.ports ?? []) {
      const [x, z] = transformDeck(port.at, held.placement);
      const doorway = doorways.find(doorway => !doorway.joined && Math.hypot(doorway.at[0] - x, doorway.at[1] - z) < 0.01);
      if (doorway) return { doorway, port: port.id };
    }
    return null;
  }
  return {
    set(nextDoorways, nextRoom, ghosts, nextDoor) {
      pad = ghosts.find(ghost => decorItem(ghost.item)?.role === "TRANSPORTER") ?? null;
      door = nextDoor;
      doorways = nextDoorways;
      room = nextRoom;
      if (room) load(room.design);
      place();
    },
    hiddenSeal() {
      const doorway = visible ? joining()?.doorway : null;
      return doorway ? interiorPackId({ design: doorway.room, component: "SEAL", port: doorway.port }) : null;
    },
    frame() {
      if (!visible) return;
      const shown = joining()?.doorway;
      for (const doorway of doorways) {
        const [nx, nz] = OUTWARD[doorway.side], half = doorway.width / 2;
        const lit = door && doorway.room === door.room && doorway.port === door.port ? MARKS.chosen : MARKS.open;
        const look = doorway.joined ? MARKS.joined : doorway === shown ? MARKS.shown : lit;
        const along: [number, number, number] = [-nz * half, 0, nx * half];
        // The strip lies on the deck just inside the doorway (a joined one straddles it).
        const back = doorway.joined ? 0 : MARKS.depth / 2;
        renderer.forward.add({
          center: [doorway.at[0] - nx * back, INTERIOR_FLOOR + 0.01, doorway.at[1] - nz * back], right: along, up: [nx * MARKS.depth / 2, 0, nz * MARKS.depth / 2],
          color: look.strip, shape: "rect", blend: "add", softness: 0.6,
        });
        if (doorway.joined || doorway === shown) continue;
        const h = CABIN_DOOR_HEIGHT / 2, x = doorway.at[0] - nx * MARKS.inset, z = doorway.at[1] - nz * MARKS.inset, bar = MARKS.bar / 2;
        const unit: [number, number, number] = [-nz, 0, nx];
        const quad = (u: number, y: number, halfU: number, halfY: number, color: readonly number[], softness: number) => renderer.forward.add({
          center: [x + unit[0] * u, INTERIOR_FLOOR + y, z + unit[2] * u], right: [unit[0] * halfU, 0, unit[2] * halfU], up: [0, halfY, 0],
          color: color as [number, number, number, number], shape: "rect", blend: "add", softness,
        });
        quad(0, h, half, h, lit.sheet, 0.5);
        // The frame: both jambs and the lintel.
        for (const side of [-1, 1]) quad(side * (half - bar), h, bar, h, lit.frame, 0.4);
        quad(0, 2 * h - bar, half, bar, lit.frame, 0.4);
        // The plus at the doorway's middle, at eye height.
        quad(0, h, MARKS.plus, bar, lit.plus, 0.4);
        quad(0, h, bar, MARKS.plus, lit.plus, 0.4);
      }
      if (pad) {
        // In the pad's own frame (u to its right, v to its front): the shaft, and the head's two arms. The arms meet square,
        // so each run half a bar past where they meet fills the other's corner: one sharp point, no notch between their ends.
        const { tip, half, tail, bar, lift } = MARKS.arrival, [x, y, z] = pad.position, s = Math.sin(pad.yaw), c = Math.cos(pad.yaw);
        const turned = (u: number, v: number): [number, number, number] => [u * c + v * s, 0, v * c - u * s];
        const meet = tip - bar * Math.SQRT1_2, over = bar / 2 * Math.SQRT1_2;
        for (const [u0, v0, u1, v1] of [[0, -tail, 0, meet], [-half, meet - half, over, meet + over], [half, meet - half, -over, meet + over]] as const) {
          const du = (u1 - u0) / 2, dv = (v1 - v0) / 2, thin = bar / 2 / Math.hypot(du, dv), middle = turned((u0 + u1) / 2, (v0 + v1) / 2);
          renderer.forward.add({
            center: [x + middle[0], y + lift, z + middle[2]], right: turned(du, dv), up: turned(-dv * thin, du * thin),
            color: MARKS.arrival[pad.look], shape: "rect", blend: "alpha", softness: 0.1,
          });
        }
      }
    },
    setVisible(on) {
      visible = on;
      place();
    },
  };
}
