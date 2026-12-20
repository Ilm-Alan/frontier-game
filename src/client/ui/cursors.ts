// The game's cursors: six roles, each with a dim twin for something beyond its reach. One optical
// size, 400-460 px² of ink inside a 25-29 px extent, 1 px clear of the 32 px box so the dim twin's halo is never cut.
// Every cursor anchors at its top-left, a pointing feature on the hotspot; the reticle alone stays centred, homing in.
import type { UseRole, WorldUse } from "../hud/interaction";
import { markBody } from "../hud/marks";
import { token } from "../hud/tokens";

export type CursorRole = UseRole;
/** A role, or its dim twin (`-far`) for something beyond the role's reach. */
export type GameCursor = CursorRole | `${Exclude<CursorRole, "default">}-far`;

/** The credit coin's gold tokens (--mark-gold + suffix), body first. */
const GOLD_PARTS = ["", "-band", "-recess", "-shade", "-deep", "-darkest", "-light", "-spec"] as const;

interface Palette { ink: string; cream: string; creamD: string; brass: string; brassD: string; red: string; redD: string }
const LIVE: Palette = { ink: token("--cursor-ink"), cream: "#F3E7C9", creamD: "#D9C8A2", brass: "#D29E35", brassD: "#9A6E22", red: "#F0624E", redD: "#A8392A" };
const FAR: Palette = { ink: token("--cursor-ink"), cream: "#BDBAB2", creamD: "#8E8B84", brass: "#77736B", brassD: "#4B4843", red: "#9C8F8B", redD: "#5C5351" };

/** Drawing helpers for one SVG in palette `p`. */
interface Pen {
  p: Palette;
  outlined(d: string, fill: string, width?: number): string;
  /** `inside` clipped to `d`; clip ids need only be unique within one SVG. */
  clip(d: string, inside: string): string;
  /** `d` filled, a `rim` band 1.5 px inside its edge, then the 2 px outline. */
  rimmed(d: string, fill: string, rim: string): string;
  /** A line outlined at both ends: an ink stroke 3 px wider under the colour. */
  bar(d: string, colour: string, width: number): string;
  /** A four-point glint at (x, y) pointing along the diagonals. */
  glint(x: number, y: number, r: number): string;
}
function pen(p: Palette): Pen {
  let clips = 0;
  const outlined = (d: string, fill: string, width = 2) =>
    `<path d="${d}" fill="${fill}" stroke="${p.ink}" stroke-width="${width}" stroke-linejoin="round"/>`;
  const clip = (d: string, inside: string) => {
    const id = `k${clips++}`;
    return `<clipPath id="${id}"><path d="${d}"/></clipPath><g clip-path="url(#${id})">${inside}</g>`;
  };
  return {
    p, outlined, clip,
    rimmed: (d: string, fill: string, rim: string) => `<path d="${d}" fill="${fill}"/>`
      + clip(d, `<path d="${d}" fill="none" stroke="${rim}" stroke-width="5"/>`) + outlined(d, "none"),
    bar: (d: string, colour: string, width: number) => `<path d="${d}" fill="none" stroke="${p.ink}" stroke-width="${width + 3}" stroke-linecap="square"/>`
      + `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}"/>`,
    glint: (x: number, y: number, r: number) => {
      const k = r * 0.28;
      return `<g transform="translate(${x} ${y}) rotate(45)">${outlined(`M0 ${-r}L${k} ${-k}L${r} 0L${k} ${k}L0 ${r}L${-k} ${k}L${-r} 0L${-k} ${-k}Z`, p.cream, 1.4)}</g>`;
    },
  };
}

const ROCKET = "M0 0C4.6 3.4 6.2 8.4 6.2 13V25H-6.2V13C-6.2 8.4-4.6 3.4 0 0Z";
// The rocket and the button point down a local +y axis turned -45° onto the box's diagonal.
const drawings: Record<CursorRole, (pen: Pen) => string> = {
  // The nose tip is the hotspot: brass nose cone and fins, one porthole.
  default: ({ p, outlined, clip }) => `<g transform="translate(3 3) rotate(-45)">`
    + outlined("M-6.2 15L-11 22V25.6L-6.2 25.4ZM6.2 15L11 22V25.6L6.2 25.4Z", p.brass)
    + outlined("M-3.6 25L-4.3 28.6H4.3L3.6 25Z", p.brassD)
    + `<path d="${ROCKET}" fill="${p.cream}"/>`
    + clip(ROCKET, `<path d="M-8-1H8V8.4H-8Z" fill="${p.brass}"/><path d="M-7 8.4H7" stroke="${p.ink}" stroke-width="1.6"/>`)
    + outlined(ROCKET, "none")
    + `<circle cx="0" cy="16.4" r="2.7" fill="${p.brassD}" stroke="${p.ink}" stroke-width="1.6"/></g>`,
  // A bubble hanging down-right, its tail pointing up-left to the hotspot.
  talk: ({ p, rimmed }) => rimmed("M3 3L12.5 7.5H28V24.2H7.5V12.5Z", p.cream, p.brass)
    + `<path d="M11.5 13H24M11.5 18.8H20" stroke="${p.ink}" stroke-width="2.2" fill="none"/>`,
  // The HUD's struck orrery coin, with a rim glint pointing to the hotspot. Data-URL SVGs cannot inherit HUD tokens, so they read them from tokens.ts.
  vendor: ({ p, glint }) => {
    const gold = p === FAR
      ? ["#77736b", "#aaa69c", "#625e56", "#726e65", "#4b4843", "#35332f", "#bdbab2", "#d7d3c9"]
      : GOLD_PARTS.map(suffix => token(`--mark-gold${suffix}`));
    const tokens = GOLD_PARTS;
    const style = `--mark-ink:${p.ink};${tokens.map((suffix, i) => `--mark-gold${suffix}:${gold[i]}`).join(";")}`;
    return `<g transform="translate(16 16) scale(1.05)" style="${style}">${markBody("credits")}</g>` + glint(6.3, 6.3, 4.8);
  },
  attack: ({ p, bar }) => `<circle cx="16" cy="16" r="9" fill="none" stroke="${p.ink}" stroke-width="5.2"/><circle cx="16" cy="16" r="9" fill="none" stroke="${p.red}" stroke-width="2.2"/>`
    + bar("M16 4.6V10M16 22V27.4M4.6 16H10M22 16H27.4", p.red, 2.2)
    + `<circle cx="16" cy="16" r="2.2" fill="${p.red}" stroke="${p.ink}" stroke-width="1.5"/>`,
  // The robot hand turned so its open pincers face the pointer: the hotspot is the middle of their mouth, where they close.
  loot: ({ p, outlined, rimmed }) => `<g transform="translate(7 7) rotate(135) translate(-16 -27.5)">`
    + rimmed("M10 4H22V11H10Z", p.cream, p.brass)
    + `<path d="M10.8 7.5H21.2" stroke="${p.brassD}" stroke-width="1.5"/>`
    + outlined("M11 11L6.2 15.5C4.1 19.6 5.2 24.6 10.4 28.7L13.4 26.2C10.9 23.4 10.6 20.2 12 17.5L14.6 14.4Z", p.brass)
    + outlined("M21 11L25.8 15.5C27.9 19.6 26.8 24.6 21.6 28.7L18.6 26.2C21.1 23.4 21.4 20.2 20 17.5L17.4 14.4Z", p.brass)
    + `<circle cx="16" cy="13" r="2.4" fill="${p.brassD}" stroke="${p.ink}" stroke-width="1.5"/></g>`,
  // A red push-button on a brass mount, facing the target: the cap's leading edge is the hotspot.
  use: ({ p, outlined }) => `<g transform="translate(4 4) rotate(-45)">`
    + outlined("M-11 12.4V15A11 8 0 0 0 11 15V12.4Z", p.brassD)
    + `<ellipse cx="0" cy="12.4" rx="11" ry="8" fill="${p.brass}" stroke="${p.ink}" stroke-width="2"/>`
    + `<circle cx="-8.4" cy="12.4" r="1" fill="${p.ink}"/><circle cx="8.4" cy="12.4" r="1" fill="${p.ink}"/><circle cx="0" cy="18.6" r="1" fill="${p.ink}"/>`
    + outlined("M-7.4 9V10.8A7.4 5.4 0 0 0 7.4 10.8V9Z", p.creamD)
    + `<ellipse cx="0" cy="9" rx="7.4" ry="5.4" fill="${p.cream}" stroke="${p.ink}" stroke-width="2"/>`
    + outlined("M-5.3 4V7.6A5.3 4 0 0 0 5.3 7.6V4Z", p.redD)
    + `<ellipse cx="0" cy="4" rx="5.3" ry="4" fill="${p.red}" stroke="${p.ink}" stroke-width="2"/>`
    + `<path d="M-3.2 3Q-1.8 1.2 0.7 1.2" stroke="${p.cream}" stroke-width="1.3" fill="none" stroke-linecap="round"/></g>`,
};
const hotspots: Record<CursorRole, readonly [number, number]> = {
  default: [3, 3], talk: [3, 3], vendor: [3, 3], attack: [16, 16], loot: [7, 7], use: [4, 4],
};
/** The dim twin's 1 px dark halo outside the outline. */
const HALO = '<filter id="h" filterUnits="userSpaceOnUse" x="0" y="0" width="32" height="32"><feMorphology in="SourceAlpha" operator="dilate" radius="1"/>'
  + '<feComponentTransfer><feFuncA type="linear" slope=".7"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>';

/** Explicit pixel dimensions preserve the 32 CSS-pixel silhouette in image-set's 2x source. */
export function cursorSvg(kind: GameCursor, density = 1): string {
  const far = kind.endsWith("-far"), art = drawings[kind.replace("-far", "") as CursorRole](pen(far ? FAR : LIVE));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${32 * density}" height="${32 * density}" viewBox="0 0 32 32">${far ? `${HALO}<g filter="url(#h)">${art}</g>` : art}</svg>`;
}

const KINDS = (Object.keys(drawings) as CursorRole[]).flatMap((role): GameCursor[] => role === "default" ? [role] : [role, `${role}-far`]);
export const GAME_CURSORS = Object.fromEntries(KINDS.map(kind => {
  const url = (density: number) => `url("data:image/svg+xml,${encodeURIComponent(cursorSvg(kind, density))}")`;
  const [x, y] = hotspots[kind.replace("-far", "") as CursorRole];
  return [kind, `image-set(${url(1)} 1x, ${url(2)} 2x) ${x} ${y}, default`];
})) as Record<GameCursor, string>;

export function wearGameCursor(root: HTMLElement) {
  root.style.setProperty("--ui-cursor", GAME_CURSORS.default);
  root.style.setProperty("--resize-cursor", GAME_CURSORS.loot);
}

/** The cursor over a world thing (hud/interaction.ts worldUse; null over nothing): its role, the dim twin beyond its reach. */
export function cursorFor(use: WorldUse | null): GameCursor {
  if (!use || use.role === "default") return "default";
  return use.near ? use.role : `${use.role}-far`;
}
