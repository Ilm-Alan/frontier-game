// Which area of open ground a point stands in. Rooms answer it by their floors (discovery.ts placeAt, the server's sight
// spaces); open ground has no floors, so each of its areas is the ground inside its outline. The outlines tile the floor
// as a station's rooms do: every part of it lies in one place, and none overlap, except that an outline lying wholly
// inside another is cut out of it as a place of its own. Discovery on entering and the map's tooltips ask here. No
// content import: content validation asks it too.
import type { ZoneArea } from "./content/types";

/** An outline on open ground: its corners (x, z) in order, the last joined back to the first. */
export type Outline = ZoneArea["outline"] & {};
type Corner = Outline[number];

/** Whether `outline` holds (x, z): a ray east from the point crosses its edges an odd number of times. */
export function holds(outline: Outline, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [ax, az] = outline[i]!, [bx, bz] = outline[j]!;
    if ((az > z) !== (bz > z) && x < ax + (z - az) * (bx - ax) / (bz - az)) inside = !inside;
  }
  return inside;
}

const SIZE = new WeakMap<Outline, number>();
/** The ground `outline` holds, square metres. */
function size(outline: Outline): number {
  let known = SIZE.get(outline);
  if (known === undefined) {
    known = 0;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) known += outline[j]![0] * outline[i]![1] - outline[i]![0] * outline[j]![1];
    SIZE.set(outline, known = Math.abs(known) / 2);
  }
  return known;
}

/**
 * The area of `areas` holding (x, z) on open ground: the one whose outline holds it, the innermost (smallest) where a
 * place lies cut out of another; null where none does. An area without an outline is never stood in.
 */
export function groundAreaAt(areas: readonly ZoneArea[], x: number, z: number): ZoneArea | null {
  let best: ZoneArea | null = null;
  for (const area of areas) {
    if (!area.outline || !holds(area.outline, x, z)) continue;
    if (!best || size(area.outline) < size(best.outline!)) best = area;
  }
  return best;
}

const cross = (o: Corner, a: Corner, b: Corner) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Whether `p` lies on segment a–b. */
function onSegment(p: Corner, a: Corner, b: Corner): boolean {
  const scale = Math.max(1, Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]));
  return Math.abs(cross(a, b, p)) <= 1e-9 * scale * scale && Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0])
    && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
}
/** Whether segments a–b and c–d cross at one point inside both, neither touching nor running along the other. */
function crossesProperly(a: Corner, b: Corner, c: Corner, d: Corner): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return (d1 > 0 && d2 < 0 || d1 < 0 && d2 > 0) && (d3 > 0 && d4 < 0 || d3 < 0 && d4 > 0);
}
const edges = (outline: Outline) => outline.map((corner, i) => [corner, outline[(i + 1) % outline.length]!] as const);

/** Whether `outline` is one simple loop: no edge touches another but its neighbours, at their shared corner. */
export function simpleOutline(outline: Outline): boolean {
  const sides = edges(outline), n = sides.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const [a, b] = sides[i]!, [c, d] = sides[j]!;
    if (j === i + 1 || (i === 0 && j === n - 1)) {
      // Neighbours meet at one corner; one folding back along the other is not a loop.
      const [shared, mine, theirs] = j === i + 1 ? [b, a, d] : [a, b, c];
      if (cross(shared, mine, theirs) === 0 && (mine[0] - shared[0]) * (theirs[0] - shared[0]) + (mine[1] - shared[1]) * (theirs[1] - shared[1]) > 0) return false;
      continue;
    }
    if (crossesProperly(a, b, c, d) || onSegment(a, c, d) || onSegment(b, c, d) || onSegment(c, a, b) || onSegment(d, a, b)) return false;
  }
  return true;
}

/** Where each stretch of `outline`'s edge lies against `other`: some strictly inside it, some strictly outside. */
function sides(outline: Outline, other: Outline): { inside: boolean; outside: boolean } {
  const found = { inside: false, outside: false }, theirs = edges(other);
  for (const [a, b] of edges(outline)) {
    // Split the edge wherever the other's corners touch it: between those points it lies wholly on one side.
    const cuts = [0, 1];
    for (const corner of other) if (onSegment(corner, a, b)) {
      const t = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? (corner[0] - a[0]) / (b[0] - a[0]) : (corner[1] - a[1]) / (b[1] - a[1]);
      if (t > 0 && t < 1) cuts.push(t);
    }
    cuts.sort((p, q) => p - q);
    for (let k = 1; k < cuts.length; k++) {
      const t = (cuts[k - 1]! + cuts[k]!) / 2, middle: Corner = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (theirs.some(([c, d]) => onSegment(middle, c, d))) continue;
      if (holds(other, middle[0], middle[1])) found.inside = true;
      else found.outside = true;
    }
  }
  return found;
}

/**
 * How two simple outlines lie: APART (they share at most edges and corners), INSIDE (`a` lies within `b`, perhaps
 * touching its edge), AROUND (`b` within `a`), or OVERLAP (their grounds partly cover each other, or are the same).
 */
export function outlinesMeet(a: Outline, b: Outline): "APART" | "INSIDE" | "AROUND" | "OVERLAP" {
  for (const [p, q] of edges(a)) for (const [r, s] of edges(b)) if (crossesProperly(p, q, r, s)) return "OVERLAP";
  const ofA = sides(a, b), ofB = sides(b, a);
  if (!ofA.inside && !ofB.inside && (ofA.outside || ofB.outside)) return "APART";
  if (ofA.inside && !ofA.outside && !ofB.inside) return "INSIDE";
  if (ofB.inside && !ofB.outside && !ofA.inside) return "AROUND";
  return "OVERLAP";
}
