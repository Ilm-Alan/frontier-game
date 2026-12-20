// Refresh the lighting map against its last rendered sky, not float-coordinate churn. The visible sky stays exact.
// The packed vectors are Sky's uniform layout (sky.ts); the last five values hold sun RGB, body light and exposure.
const relativeChange = (a: number, b: number) => Math.abs(a - b) > Math.max(1e-4, Math.abs(a) * 0.01);

function directionChanged(a: Float32Array, b: Float32Array, at: number, angle: number): boolean {
  const al = Math.hypot(a[at]!, a[at + 1]!, a[at + 2]!), bl = Math.hypot(b[at]!, b[at + 1]!, b[at + 2]!);
  if (!al || !bl) return al !== bl;
  const x = a[at]! / al - b[at]! / bl, y = a[at + 1]! / al - b[at + 1]! / bl, z = a[at + 2]! / al - b[at + 2]! / bl;
  return x * x + y * y + z * z > angle * angle;
}

function sunSeparation(data: Float32Array, at: number, distance: number): number {
  return Math.acos(Math.max(-1, Math.min(1, (data[at]! * data[0]! + data[at + 1]! * data[1]! + data[at + 2]! * data[2]!) / distance)));
}

/** A quarter-map-texel angular error or 1% radius/illumination change warrants new irradiance and reflections. */
export function skyMapChanged(before: Float32Array, now: Float32Array, mapSize: number): boolean {
  if (before[4] !== now[4] || before[6] !== now[6]) return true;
  const angle = Math.PI / (2 * mapSize), sunAngle = Math.min(angle, Math.max(1e-5, now[3]! * 0.25));
  if (directionChanged(before, now, 0, sunAngle) || relativeChange(before[3]!, now[3]!)) return true;
  if (directionChanged(before, now, 8, angle) || directionChanged(before, now, 12, angle)) return true;
  for (let body = 0; body < now[4]!; body++) {
    const at = 16 + body * 16;
    if (before[at + 7] !== now[at + 7] || before[at + 15] !== now[at + 15]) return true;
    const ad = Math.hypot(before[at]!, before[at + 1]!, before[at + 2]!);
    const bd = Math.hypot(now[at]!, now[at + 1]!, now[at + 2]!);
    // At/below a body's surface the atmosphere can change faster than its apparent outline.
    if (ad <= before[at + 3]! || bd <= now[at + 3]!)
      for (let k = 0; k < 16; k++) if (k !== 11 && before[at + k] !== now[at + k]) return true;
    if (!ad || !bd) continue;
    const ar = Math.asin(Math.min(1, before[at + 3]! / ad)), br = Math.asin(Math.min(1, now[at + 3]! / bd));
    // Small changes at a solar occultation can remove a bright disc; retain sub-sun-disc accuracy there.
    const nearSun = Math.min(Math.abs(sunSeparation(before, at, ad) - ar), Math.abs(sunSeparation(now, at, bd) - br)) < now[3]! + 2 * angle;
    const limit = nearSun ? sunAngle : angle;
    if (Math.abs(ar - br) > limit || relativeChange(ar, br) || directionChanged(before, now, at, limit)) return true;
    if (directionChanged(before, now, at + 4, angle) || directionChanged(before, now, at + 8, angle)
      || directionChanged(before, now, at + 12, sunAngle)) return true;
  }
  for (let at = now.length - 5; at < now.length; at++) if (relativeChange(before[at]!, now[at]!)) return true;
  return false;
}
