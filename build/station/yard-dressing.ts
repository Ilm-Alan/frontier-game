// Ellis Yard's domestic layer: shipwright's tea, soft seats and task-lit shelves, kept on the layout's furniture.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, transform, type Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { lathe, metalPart, woodPart } from "../decor/surface";
import { catBox } from "../decor/cat-box";
import { lamp, made, meshPart, PAINTS, tone } from "../core/paint";
import { block, slab, yawQuat } from "../core/primitives";
import { boardLight, boardParts, boardRect, laylights, pictureLights, toolBoard, workLamps } from "./industry";
import type { RoomContext } from "./room";

const placed = (name: string, parts: Part[], at: Vec3, yaw = 0): Part[] => parts.map(part => ({
  ...part, name: `${name}-${part.name}`, mesh: transform(part.mesh, compose(at, yawQuat(yaw))),
}));

/** A real enamel teapot, two open mugs and a wood tray, not bottle-shaped shelf filler. */
function tea(): Part[] {
  const { Manifold } = manifold();
  const body = lathe([[0, 0.015], [0.14, 0.015], [0.2, 0.09], [0.2, 0.2], [0.13, 0.27], [0, 0.27]], 24);
  const lid = lathe([[0, 0.27], [0.14, 0.27], [0.12, 0.3], [0.04, 0.3], [0.03, 0.34], [0, 0.34]], 24);
  const spout = Manifold.hull([[0.13, 0.07, -0.04], [0.13, 0.07, 0.04], [0.14, 0.16, -0.05], [0.14, 0.16, 0.05],
    [0.32, 0.26, -0.025], [0.32, 0.26, 0.025], [0.31, 0.3, -0.025], [0.31, 0.3, 0.025]]);
  const handle = lathe([[0.085, -0.025], [0.12, -0.025], [0.12, 0.025], [0.085, 0.025]], 24)
    .rotate(90, 0, 0).translate(-0.2, 0.16, 0);
  const mugs: Manifold[] = [], loops: Manifold[] = [];
  for (const [x, z] of [[0.42, 0.23], [-0.38, 0.18]]) {
    mugs.push(lathe([[0, 0], [0.08, 0], [0.09, 0.15], [0.072, 0.15], [0.062, 0.025], [0, 0.025]], 20).translate(x!, 0, z!));
    loops.push(lathe([[0.034, -0.013], [0.05, -0.013], [0.05, 0.013], [0.034, 0.013]], 16).rotate(90, 0, 0).translate(x! + 0.1, 0.085, z!));
  }
  return [
    meshPart("enamel", toMesh(Manifold.union([body, lid, spout, handle, ...mugs, ...loops])), PAINTS.shell),
    woodPart("tray", toMesh(block([-0.6, -0.045, -0.32], [0.6, -0.003, 0.4], 0.02)), tone("wood", 0.62)),
  ];
}

// Keep each 0.28 m shade inside its 1.8 m table: an overhang becomes a wall in the footprint measure.
const READING_LAMP_SETBACK = 0.6;

/** A shaded reading lamp on a furniture top; the opal face shines down, never washes the whole room. */
function readingLamp(name: string, at: Vec3): Part[] {
  const { Manifold } = manifold();
  const base = lathe([[0, 0], [0.17, 0], [0.18, 0.04], [0.13, 0.07], [0, 0.07]], 24);
  const stem = block([-0.018, 0.06, -0.018], [0.018, 0.62, 0.018], 0.008);
  const shade = lathe([[0.13, 0.78], [0.28, 0.5], [0.26, 0.5], [0.11, 0.78]], 32);
  const face = toMesh(lathe([[0, 0.505], [0.24, 0.505], [0.24, 0.515], [0, 0.515]], 24));
  return placed(name, [
    metalPart("brass", toMesh(Manifold.union([base, stem]))),
    meshPart("shade", toMesh(shade), PAINTS.terracotta),
    lamp("opal", face, "READING_LAMP"),
  ], at);
}

/**
 * A hull-maker's wall of recognisable tools, a half-finished empty engine mounting ring at the welding bench and, in the
 * south-west corner, the yard's cat bed beside Mara's tea.
 * Its light: a row of laylights along the window wall is the cool side, falling away across
 * the room; the sun through the north window is the key; warm lamps mark what the room is for: low pendants over
 * Mara's bench and the welding bench, a picture light on her tools, her reading lamp by the tea.
 */
export function workshopHome(ctx: RoomContext): Part[] {
  const { Manifold } = manifold();
  const south = ctx.plans.find(plan => plan.frame.side === "south")!;
  const boardBay = south.bays.find(bay => !bay.window && bay.arch.from < 14.5 && bay.arch.to > 14.5)!;
  const boards = [toolBoard(south.frame.matrix, boardRect(boardBay), ctx.spec.recess, "tools", ctx.rng(`board-${boardBay.arch.from}`))];
  const slot = (id: string) => ctx.layout.props.find(candidate => candidate.id === id)!;
  const teaSlot = slot("yard-workshop-tea"), partsTray = slot("yard-workshop-parts-tray"), welder = slot("yard-workshop-welder");
  const catBed = slot("yard-workshop-cat-bed");
  const [x, , z] = teaSlot.at;
  const [wx, , wz] = welder.at;
  const mount = lathe([[0.48, -0.09], [0.66, -0.09], [0.7, -0.05], [0.7, 0.05], [0.66, 0.09], [0.48, 0.09]], 24)
    .rotate(0, 0, 90);
  const jig = block([wx - 0.05, 1, wz - 0.2], [wx + 0.85, 1.21, wz + 0.2], 0.03)
    .subtract(Manifold.cylinder(0.6, 0.7, 0.7, 24, true).translate(wx + 0.4, 1.75, wz));
  const bolts = [[-0.9, -0.2], [-0.4, 0], [0.2, 0.3], [0.9, 0.1]].map(([bx, bz]) =>
    lathe([[0, 0], [0.065, 0], [0.065, 0.045], [0.025, 0.045], [0.025, 0.12], [0, 0.12]], 6).rotate(0, 0, 78)
      .translate(partsTray.at[0] + bx!, partsTray.at[1] + partsTray.footprint[1] + 0.07, partsTray.at[2] + bz!));
  return [
    ...boardParts("mara-tools", boards, PAINTS.wood),
    ...placed("mara-tea", tea(), [x, teaSlot.footprint[1] + 0.05, z]),
    ...readingLamp("mara-reading", [x, teaSlot.footprint[1], z - READING_LAMP_SETBACK]),
    ...placed("yard-cat", catBox().filter(part => part.name !== "box-tape"), [catBed.at[0], catBed.at[1] + catBed.footprint[1] + 0.003, catBed.at[2]]),
    meshPart("engine-mount-jig", toMesh(jig), PAINTS.iron),
    metalPart("engine-mount", transform(toMesh(mount), compose([wx + 0.4, 1.75, wz], yawQuat(Math.PI / 2))), "chrome"),
    metalPart("nicked-bolts", toMesh(Manifold.union(bolts)), "chrome"),
    ...laylights("laylights", [[10.67, -20.5], [16, -20.5], [21.33, -20.5]], ctx.layout.ceiling, true),
    // Each hangs a body's height clear of what stands under it, so no lamp becomes part of a bench's collision, and
    // over nothing a captain walks under lower than the chase camera flies.
    ...workLamps("bench-pendants", [[13.9, -19.6], [16.1, -19.6]], 0, ctx.layout.ceiling, 3.4, "BENCH_PENDANT", 0.6),
    ...workLamps("high-pendants", [[wx + 0.4, wz], [21.3, -8.4]], 0, ctx.layout.ceiling, 4.5, "BENCH_PENDANT", 0.6),
    ...pictureLights("mara-tools-light", [boardLight(south, boardBay, boards[0]!, ctx.spec.recess)]),
  ];
}

/** Quiet inset runners are furniture islands, not obstacles or noisy industrial floor markings: woven cloth, a terracotta border round a warm field. */
export function homeRunner(name: string, rect: readonly [number, number, number, number]): Part[] {
  const [x0, z0, x1, z1] = rect;
  return [meshPart(`${name}-border`, slab(x0, z0, x1, z1, 0.007), made("cloth", "terracotta", 0.4), false),
    meshPart(`${name}-field`, slab(x0 + 0.1, z0 + 0.1, x1 - 0.1, z1 - 0.1, 0.009), made("cloth", "wood", 0.62), false)];
}
