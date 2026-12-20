// Camera parsing shared by the CLI and browser, with no platform dependencies.
/** Degrees: yaw 0 faces +Z, positive toward +X; positive pitch raises the eye. */
export function parseCamera(value: string): { yaw: number; pitch: number; fov?: number; distance?: number } {
  const parts = value.split(",").map(Number);
  const [yaw, pitch, fov, distance] = parts;
  if (parts.length < 2 || parts.length > 4 || parts.some(n => !Number.isFinite(n)) ||
    value.split(",").some(part => !part.trim()) || Math.abs(pitch!) >= 89.9 ||
    fov !== undefined && !(fov > 0 && fov < 150) || distance !== undefined && distance <= 0)
    throw new Error("--camera: expected yaw,pitch[,fovDeg][,distance], degrees, pitch between -89.9 and 89.9, positive distance");
  return { yaw: yaw!, pitch: pitch!, fov, distance };
}

/** Exact model-frame viewport pose; no fitting or movement away from the supplied eye. */
export function parseViewportCamera(options: Readonly<Record<string, string | undefined>>): {
  eye: [number, number, number]; target: [number, number, number]; fov?: number;
} | null {
  const { eye, target, fov } = options;
  if (eye === undefined && target === undefined && fov === undefined) return null;
  if (eye === undefined || target === undefined) throw new Error("--eye and --target must be supplied together; --fov requires both");
  const vector = (value: string, name: string): [number, number, number] => {
    const parts = value.split(",");
    const numbers = parts.map(Number);
    if (parts.length !== 3 || parts.some(part => !part.trim()) || numbers.some(n => !Number.isFinite(n)))
      throw new Error(`--${name}: expected three finite coordinates x,y,z in model-frame metres`);
    return numbers as [number, number, number];
  };
  const from = vector(eye, "eye"), to = vector(target, "target");
  const distance = Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
  if (!(distance > 0 && Number.isFinite(distance))) throw new Error("--eye and --target must be distinct, with a finite distance");
  const degrees = fov === undefined ? undefined : Number(fov);
  if (degrees !== undefined && !(degrees > 0 && degrees < 150))
    throw new Error("--fov: expected vertical field of view in degrees, greater than 0 and less than 150");
  return { eye: from, target: to, fov: degrees };
}

/** One studio orbit/framing calculation for engine captures and CPU surface projection. */
export function matchedCamera(value: string, bounds: { min: readonly number[]; max: readonly number[] }, aspect: number, defaultFovY: number, near: number) {
  const explicit = parseCamera(value), radians = Math.PI / 180;
  const target: [number, number, number] = [0, 1, 2].map(k => (bounds.min[k]! + bounds.max[k]!) / 2) as [number, number, number];
  const radius = Math.hypot(...[0, 1, 2].map(k => (bounds.max[k]! - bounds.min[k]!) / 2));
  const fovY = explicit.fov === undefined ? defaultFovY : explicit.fov * radians;
  const halfAngle = Math.min(fovY / 2, Math.atan(Math.tan(fovY / 2) * aspect));
  const distance = explicit.distance ?? Math.max(near * 3, radius * 1.15 / Math.sin(halfAngle));
  const yaw = explicit.yaw * radians, pitch = explicit.pitch * radians;
  const eye: [number, number, number] = [
    target[0] + Math.sin(yaw) * Math.cos(pitch) * distance,
    target[1] + Math.sin(pitch) * distance,
    target[2] + Math.cos(yaw) * Math.cos(pitch) * distance,
  ];
  return { eye, target, fovY };
}
