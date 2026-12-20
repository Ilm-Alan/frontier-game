/** Display densities: a Mac's, and Windows' and Linux's display scalings. */
const MAC_DENSITIES = [1, 2];
const DENSITIES = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 3.5, 4];

export interface Display {
  /** The window's inner size in device pixels. */
  width: number;
  height: number;
  /** Device px per CSS px at 100% zoom: what the interface and the world's resolution are sized against. */
  density: number;
}

export function currentDisplay(): Display {
  const dpr = devicePixelRatio || 1, view = visualViewport!;
  // The visual viewport's size is fractional CSS px, which innerWidth rounds; times its pinch scale it is the window's.
  const width = view.width * view.scale * dpr, height = view.height * view.scale * dpr;
  const reach = Math.max(width / outerWidth, height / outerHeight) * 0.99;
  const densities = /Mac/.test(navigator.platform) ? MAC_DENSITIES : DENSITIES;
  return { width, height, density: densities.find(density => density >= reach) ?? densities.at(-1)! };
}
