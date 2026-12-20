// Anchors: named points whose extras are exactly one AnchorExtras row (types.ts). The client reads nothing else from them.
import type { AnchorSpec } from "./mesh";

const positive = (value: number) => Number.isFinite(value) && value > 0;

/** Throws when an anchor's extras break the AnchorExtras contract. */
export function assertAnchor(spec: AnchorSpec): void {
  const { extras } = spec;
  const fail = (why: string) => { throw new Error(`Anchor ${spec.name}: ${why}`); };
  if (!spec.position.every(Number.isFinite)) fail("position is not finite");
  switch (extras.anchor) {
    case "screen":
      if (!positive(extras.width) || !positive(extras.height)) fail("a screen needs a positive width and height");
      break;
    case "door":
      if (!positive(extras.seconds) || !extras.open.every(Number.isFinite)) fail("a door needs a finite open offset and positive seconds");
      if (!spec.children?.length) fail("a door carries its leaf meshes as children");
      break;
    case "lid":
    case "latch":
      if (!Number.isFinite(extras.swing) || extras.swing === 0) fail("a chest's lid or latch needs a finite, non-zero swing");
      if (extras.axis !== "x" && extras.axis !== "y") fail("a chest's lid or latch turns about x or y");
      if (!spec.children?.length) fail("a chest's lid or latch carries its meshes as children");
      break;
    case "weighDial":
      if (!spec.children?.length) fail("a weigh dial carries its needle mesh as children");
      break;
    case "work": {
      const motions = [extras.move, extras.turn, extras.spin].filter(motion => motion !== undefined);
      if (!motions.every(motion => motion.every(Number.isFinite)) || !motions.some(motion => motion.some(v => v !== 0))) fail("a work part needs a finite motion that moves it");
      if (!spec.children?.length) fail("a work part carries its meshes as children");
      break;
    }
    default:
      if (extras.index !== undefined && !(Number.isInteger(extras.index) && extras.index >= 0)) fail("index must be a non-negative integer");
  }
}
