import { add, axisAngle, lookRotation, multiply, rotate, type Collider, type Quat, type Vec3 } from "./flight";

/** The modeller applies Euler degrees about X, then Y, then Z. */
export function modelRotation(degrees: Vec3): Quat {
  const radians = Math.PI / 180;
  return multiply(axisAngle([0, 0, 1], degrees[2] * radians), multiply(axisAngle([0, 1, 0], degrees[1] * radians), axisAngle([1, 0, 0], degrees[0] * radians)));
}

/** Coarse tangent walls around an open cylinder/frustum, never a filled bore. Angles are radians about local +Z. */
export function shellPanels(shape: {
  center: Vec3; height: number; bottom: number; top: number; thickness: number;
  sides?: number; orientation?: Quat; startAngle?: number; endAngle?: number;
}): Extract<Collider, { kind: "BOX" }>[] {
  const { center, height, bottom, top, thickness } = shape;
  const orientation = shape.orientation ?? [0, 0, 0, 1];
  const start = shape.startAngle ?? 0, end = shape.endAngle ?? Math.PI * 2;
  const count = Math.ceil((end - start) / (Math.PI * 2) * (shape.sides ?? 12));
  const step = (end - start) / count, slope = top - bottom, span = Math.hypot(height, slope);
  const radius = (bottom + top - thickness) / 2;
  const panels: Extract<Collider, { kind: "BOX" }>[] = [];
  for (let i = 0; i < count; i++) {
    const angle = start + (i + 0.5) * step, x = Math.cos(angle), y = Math.sin(angle);
    panels.push({
      kind: "BOX", center: add(center, rotate(orientation, [radius * x, radius * y, 0])),
      half: [Math.max(bottom, top) * Math.tan(step / 2), thickness * height / span / 2, span / 2],
      orientation: multiply(orientation, lookRotation([slope * x, slope * y, height], [x, y, 0])),
    });
  }
  return panels;
}
