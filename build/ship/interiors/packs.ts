// Mask-independent authored room cores, with framed openings, and small independent closures: for unused sockets, and for windows a neighbouring room covers.
import type { Manifold } from "manifold-3d";
import type { AssetDocument } from "../../core/mesh";
import { toMesh, withManifoldScope } from "../../core/manifold";
import { CONTENT, type CabinDoor, type CabinLayout } from "../../../src/shared/content";
import { interiorPackId, interiorPartLayout, interiorRoot, type InteriorPart } from "../../../src/shared/interior";
import { CABIN_DOOR_HEIGHT, OUTWARD, type InteriorSpace, type RoomDesign, type Side } from "../../../src/shared/room-kit";
import { authoredCabin, type HomeDressing } from "../interior";
import { AUTHORED } from "./designs";
import { canopyAperture, interiorSpace } from "./build";
import { shipPart, type ShipPaint } from "../parts";
import { box, prism } from "./solids";
import { onWall, opening, outline, WALL } from "./structure";
import { finishOf } from "./styles";
import { defaultFurnishing } from "./defaults";

/** The authored set's shell dressing for this design's room, translated into the design's frame. */
function dressing(definition: RoomDesign, source: HomeDressing): HomeDressing {
  const { source: origin, sourceRoom } = definition;
  if (!origin || !sourceRoom) throw new Error("Authored module has no source room");
  const { room, offset: [dx, dz] } = origin, id = definition.cabin.rooms[0]!.id;
  const mounts = <T extends { room: string; side: string; at: number }>(items: readonly T[] | undefined): T[] =>
    (items ?? []).filter(item => item.room === room).map(item => ({ ...item, room: id, at: item.at + (item.side === "PORT" || item.side === "STARBOARD" ? dz : dx) }));
  return {
    coves: source.coves?.filter(cove => cove === room).map(() => id), sconces: mounts(source.sconces), curtains: mounts(source.curtains),
    panels: source.panels?.filter(item => item.room === room).map(item => ({ ...item, room: id })), pilasters: source.pilasters?.filter(pilaster => pilaster === room).map(() => id),
  };
}

function moduleCabin(definition: RoomDesign): CabinLayout {
  const doors: CabinDoor[] = definition.ports.map(port => ({
    at: [...port.at], normal: port.side === "PORT" || port.side === "STARBOARD" ? "X" : "Z", width: port.width, arch: true,
  }));
  return { ...definition.cabin, doors: [...definition.cabin.doors, ...doors] };
}

/** An inset pressure door under the core's permanent frame. No furnishing or room shell is repeated. */
function closure(part: InteriorPart & { component: "SEAL" }, definition: RoomDesign): AssetDocument {
  const port = definition.ports.find(port => port.id === part.port);
  if (!port) throw new Error(`Unknown closure ${interiorPackId(part)}`);
  return withManifoldScope(() => {
    const F = definition.cabin.floor, head = F + CABIN_DOOR_HEIGHT, half = port.width / 2;
    const style = finishOf(definition.look, definition.role === "HELM"), finish = definition.source && AUTHORED[definition.source.hull]?.finish;
    const panel = finish?.wood ?? style.body, metal = finish?.metal ?? style.metal;
    const [nx, nz] = OUTWARD[port.side], [x, z] = port.at;
    // u runs across the opening; w is inward from its connection plane. Bury the edges inside the lining
    // and threshold, rather than leaving hairline cracks. The inset face stays clear of the frame's face.
    const solid = (u0: number, u1: number, y0: number, y1: number, w0: number, w1: number, bevel: number) => {
      const across = nx ? [0, 1] : [1, 0], corners = [u0, u1].flatMap(u => [w0, w1].map(w => [x + across[0]! * u - nx * w, z + across[1]! * u - nz * w]));
      return box([Math.min(...corners.map(p => p[0]!)), y0, Math.min(...corners.map(p => p[1]!))],
        [Math.max(...corners.map(p => p[0]!)), y1, Math.max(...corners.map(p => p[1]!))], bevel);
    };
    const face = WALL - 0.035;
    const parts = shipPart("interior-closure", [
      [toMesh(solid(-half - 0.025, half + 0.025, F - 0.02, head + 0.025, 0.015, face, 0.006)), panel],
      // A shallow central seam and two recessed-door grips; the backing remains watertight.
      [toMesh(solid(-0.006, 0.006, F + 0.025, head - 0.025, face + 0.002, face + 0.008, 0.002)), metal],
      ...[-1, 1].map(sign => [toMesh(solid(sign * 0.11 - 0.015, sign * 0.11 + 0.015, F + 0.9, F + 1.2, face + 0.012, face + 0.045, 0.008)), metal] as const),
    ]);
    return { id: interiorPackId(part), root: interiorRoot(part), parts, anchors: [] };
  });
}

/**
 * What closes a window a neighbouring room stands in front of, inside the core's permanent frame and room-side of its
 * glass, so it reads as a window shut rather than an empty frame: a porthole a hinged metal deadlight bolted over it; a
 * rectangular window a shutter of the room's own, wooden louvres in leaves in a wooden room, a raised painted panel in a
 * Fleet one; a bridge's canopy panelled span by span, its bow divided at the corners' diagonals.
 */
function deadlight(part: InteriorPart & { component: "DEADLIGHT" }, definition: RoomDesign): AssetDocument {
  const v = definition.windows[part.window];
  if (!v) throw new Error(`Unknown deadlight ${interiorPackId(part)}`);
  if (definition.source && definition.bowRadius) throw new Error(`${interiorPackId(part)}: an authored canopy has no deadlight`);
  return withManifoldScope(() => {
    const F = definition.cabin.floor, kit = finishOf(definition.look, definition.role === "HELM"), home = definition.source && AUTHORED[definition.source.hull]?.finish;
    const wood = home ? home.wood : kit.panel, back = home ? home.trim : kit.dark, metal = home ? home.metal : kit.metal;
    const wooden = home !== undefined || definition.look !== "FLEET" && definition.role !== "HELM";
    const pieces: [Manifold, ShipPaint][] = [];
    if (definition.role === "HELM" && definition.bowRadius) pieces.push([canopySpan(definition, v.side, F), kit.panel]);
    else if (v.round) {
      const r = (v.to - v.from) / 2, u = (v.from + v.to) / 2, y = (v.sill + v.head) / 2;
      // A disc `radius` round (`du`, `dy`) off the porthole's middle, from `w0` to `w1` off the wall's face.
      const disc = (radius: number, w0: number, w1: number, du = 0, dy = 0) =>
        opening(definition, { ...v, from: u + du - radius, to: u + du + radius, sill: y + dy - radius, head: y + dy + radius }, F, 0, w0, w1);
      pieces.push(
        [disc(r + 0.005, -0.035, 0.006), metal],
        [disc(r - 0.045, 0.004, 0.014).subtract(disc(r - 0.075, 0, 0.02)), metal],
        [disc(0.045, 0.004, 0.024), back],
        // The hinge's knuckle along its head and the dog that clamps its foot.
        [onWall(definition, v.side, [u - 0.08, u + 0.08], [F + y + r - 0.035, F + y + r - 0.002], [0.004, 0.032], 0.014), back],
        [onWall(definition, v.side, [u - 0.022, u + 0.022], [F + y - r + 0.012, F + y - r + 0.07], [0.004, 0.03], 0.006), back],
        ...Array.from({ length: 8 }, (_, k): [Manifold, ShipPaint] => {
          const angle = (k + 0.5) * Math.PI / 4;
          return [disc(0.011, 0.004, 0.017, Math.cos(angle) * (r - 0.022), Math.sin(angle) * (r - 0.022)), back];
        }),
      );
    } else {
      const span: [number, number] = [v.from - 0.005, v.to + 0.005], height: [number, number] = [F + v.sill - 0.005, F + v.head + 0.005];
      pieces.push([opening(definition, v, F, 0.005, -0.035, -0.014), back]);
      if (wooden) {
        // Louvres across a pair (or more) of leaves, their stiles at the leaves' edges.
        const pitch = (v.head - v.sill) / Math.max(1, Math.round((v.head - v.sill) / 0.085)), leaves = Math.max(2, Math.round((v.to - v.from) / 0.6));
        for (let y0 = v.sill; y0 < v.head - 1e-6; y0 += pitch)
          pieces.push([onWall(definition, v.side, span, [F + y0 + 0.008, F + y0 + pitch - 0.008], [-0.012, 0.012], 0.006), wood]);
        for (let k = 0; k <= leaves; k++) {
          const at = v.from + (k * (v.to - v.from)) / leaves, half = k === 0 || k === leaves ? 0.04 : 0.025;
          pieces.push([onWall(definition, v.side, [Math.max(span[0], at - half), Math.min(span[1], at + half)], height, [-0.012, 0.022], 0.006), wood]);
        }
      } else {
        // A raised panel in a dark reveal, a pull bar across its foot.
        const reveal = (inset: number, w0: number, w1: number) => onWall(definition, v.side, [v.from + inset, v.to - inset], [F + v.sill + inset, F + v.head - inset], [w0, w1], 0.004);
        pieces.push([onWall(definition, v.side, span, height, [-0.012, 0.006], 0.004), kit.panel]);
        pieces.push([reveal(0.05, 0.004, 0.01).subtract(reveal(0.075, -1, 1)), kit.dark]);
        pieces.push([reveal(0.075, 0.004, 0.02), kit.panel]);
        pieces.push([onWall(definition, v.side, [(v.from + v.to) / 2 - 0.15, (v.from + v.to) / 2 + 0.15], [F + v.sill + 0.16, F + v.sill + 0.2], [0.018, 0.045], 0.012), metal]);
      }
    }
    return { id: interiorPackId(part), root: interiorRoot(part), parts: shipPart("interior-deadlight", pieces.map(([solid, paint]) => [toMesh(solid), paint] as const)), anchors: [] };
  });
}
/** The canopy's span on `side` between the wall's face and its glass: the bow's corners divide the sides from the fore. */
function canopySpan(space: InteriorSpace, side: Side, F: number) {
  const [x0, , x1, z1] = space.box, mid = (x0 + x1) / 2, big = 50;
  // Each corner's diagonal through its centre: z = starboard − x on the starboard (−x) side, z = x + port on the port side.
  const starboard = x0 + z1, port = z1 - x1;
  const region: [number, number][] = side === "STARBOARD" ? [[-big, -big], [mid, -big], [mid, starboard - mid], [-big, starboard + big]]
    : side === "PORT" ? [[mid, -big], [big, -big], [big, big + port], [mid, mid + port]]
    : [[mid, starboard - mid], [big, big + port], [-big, starboard + big]];
  const top = F + space.ceiling + 1, ring = prism(outline(space, 0.035), F - 1, top).subtract(prism(outline(space, 0), F - 2, top + 1));
  return ring.intersect(canopyAperture(space, F, 0.005)).intersect(prism(region, F - 1, top));
}
export function generateInteriorPack(part: InteriorPart): AssetDocument {
  const definition = CONTENT.rooms[part.design];
  if (!definition) throw new Error(`No modular interior definition for ${interiorPackId(part)}`);
  if (part.component === "SEAL") return closure(part, definition);
  if (part.component === "DEADLIGHT") return deadlight(part, definition);
  const openPorts = definition.ports.map(port => port.id), cabin = moduleCabin(definition);
  if (definition.source) {
    const original = AUTHORED[definition.source.hull];
    if (!original) throw new Error(`No authored finish for ${definition.source.hull}`);
    // The authored kit's historical Facing labels named port/starboard oppositely; public definitions use flight Side.
    const authored: CabinLayout = {
      ...cabin,
      viewports: cabin.viewports.map(view => ({ ...view, side: view.side === "PORT" ? "STARBOARD" : view.side === "STARBOARD" ? "PORT" : view.side })),
      furniture: cabin.furniture.map(item => ({ ...item, face: item.face === "PORT" ? "STARBOARD" : item.face === "STARBOARD" ? "PORT" : item.face })),
    };
    const built = authoredCabin(interiorRoot(part), authored, original.finish, dressing(definition, original.dress), defaultFurnishing(definition));
    return { id: interiorPackId(part), root: interiorRoot(part), parts: built.parts, anchors: built.anchors };
  }
  const layout = interiorPartLayout({ ...part, openPorts });
  const spaces = layout.cabin.rooms.map(room => ({
    ...room, id: definition.id,
    windows: layout.cabin.viewports.filter(view => {
      const plane = view.side === "PORT" ? room.box[2] : view.side === "STARBOARD" ? room.box[0] : view.side === "FORE" ? room.box[3] : room.box[1];
      return Math.abs(view.at - plane) < 0.01;
    }),
  }));
  const modules = spaces.map(space => interiorSpace({ ...layout, spaces }, space.id, definition.look, definition));
  return {
    id: interiorPackId(part), root: interiorRoot(part),
    parts: modules.flatMap((module, index) => module.parts.map(piece => ({ ...piece, name: `${piece.name}-${spaces[index]!.id.toLowerCase()}` }))),
    anchors: modules.flatMap(module => module.anchors),
  };
}
