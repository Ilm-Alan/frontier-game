// How a figure shows while the transporter takes or makes it (Actors.form): each part of the suit is drawn, or gone,
// by where the scan line stands against it, and gives off gold where the line crosses it and as it cools after. Pure
// numbers, so the dissolve is judged without a renderer.

/** The scan line's soft edge, and how far (shares of the figure's height) the gold carries beyond it each way. */
export const FORM = { soft: 0.12, trail: 0.45, ahead: 0.1 } as const;

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * How much (0–1) of a part spanning `lo`–`hi` (shares of the figure's height, feet 0) is drawn with the scan line at
 * `line` (a share, the same scale): what stands above the line is there, what lies below it is not, with the line's
 * soft edge dithering a part in or out as it crosses. Leaving, the line climbs and the figure goes from the feet up;
 * arriving it comes down and the figure forms from the crown.
 */
export function formCover(line: number, lo: number, hi: number): number {
  return 1 - smoothstep(lo - FORM.soft, hi + FORM.soft, line);
}

/**
 * The gold (0–1) that part gives off: full where the line crosses it, trailing off over `trail` of the figure's height
 * above the line (the part just formed, cooling) and over `ahead` below it (what is going), and never under `aura`.
 */
export function formGlow(line: number, lo: number, hi: number, aura: number): number {
  const above = lo - line, below = line - hi;
  const edge = above > 0 ? 1 - smoothstep(0, FORM.trail, above) : below > 0 ? 1 - smoothstep(0, FORM.ahead, below) : 1;
  return Math.max(aura, edge);
}
