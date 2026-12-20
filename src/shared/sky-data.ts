export const SKY_FIELDS = {
  name: "sky-fields",
  /** The cube's side (texels) and the coarse suffix the arrival set loads before the rest (as Earth's). */
  size: 1024,
  coarse: 256,
  range: {
    glow: [-3.8, 0.3] as const,
    colour: [0, 3] as const,
    dust: [-2.5, 1.5] as const,
    hydrogen: [-0.5, 3.2] as const,
  },
} as const;

export const STARS = {
  name: "sky-stars",
  /** The faintest catalogue star drawn (V); fainter ones are the painter's, at Gaia's measured density. */
  faintest: 8.5,
  /** Cells a cube face's side, in galactic axes. */
  cells: 128,
  /**
   * How far from a star (radians) its cells reach: its widest drawn light at the coarsest view. `faint` for a star of
   * V `from` and fainter, widening to `bright` over `span` magnitudes brighter, so the brightest draw broad soft discs
   * and glows while the many faint ones keep the lists short.
   */
  reach: { faint: 0.004, bright: 0.014, from: 5.5, span: 4.5 },
} as const;

export const FAINT_STARS = {
  name: "sky-stars-faint",
  /** The faintest star drawn from the catalogue (V); fainter ones are the painter's, at Gaia's measured density. */
  faintest: 11,
  /** Cells a cube face's side, in galactic axes. */
  cells: 256,
} as const;

/** The faint catalogue's cell count: a cube's six faces of `cells` a side. */
export const FAINT_CELLS = 6 * FAINT_STARS.cells * FAINT_STARS.cells;

/**
 * The faint catalogue as the sky reads it from its file's `bytes`: its stars (two u32 each, in cell order) and the index
 * of every cell's first star (one more closing the last), the counts' running sum.
 */
export function readFaintStars(bytes: ArrayBuffer): { stars: Uint32Array; offsets: Uint32Array } {
  const [count, cells] = new Uint32Array(bytes, 0, 2) as unknown as [number, number];
  if (cells !== FAINT_STARS.cells) throw new Error(`${FAINT_STARS.name}: ${cells} cells a side, not sky-data.ts's ${FAINT_STARS.cells}`);
  const counts = new Uint8Array(bytes, 16, FAINT_CELLS), offsets = new Uint32Array(FAINT_CELLS + 1);
  for (let cell = 0; cell < FAINT_CELLS; cell++) offsets[cell + 1] = offsets[cell]! + counts[cell]!;
  const first = 16 + Math.ceil(FAINT_CELLS / 4) * 4;
  if (offsets[FAINT_CELLS] !== count || bytes.byteLength !== first + count * 8)
    throw new Error(`${FAINT_STARS.name}: its counts and its ${count} stars do not fill ${bytes.byteLength} bytes`);
  return { stars: new Uint32Array(bytes, first, count * 2), offsets };
}
