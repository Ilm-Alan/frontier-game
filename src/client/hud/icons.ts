// Code-drawn content fallbacks when a painting is unavailable: one bold silhouette in a 24-unit box, two-tone (a chalk body
// and one accent), a 1.5 px ink outline with round joins, at most one flat light band, no gradients and no text. The
// tile behind an icon carries the colour of its family (hud.css), never the glyph. Pure strings, no DOM.

const INK = "var(--panel-solid)";
const CHALK = "var(--text)";
const ACCENTS = {
  ochre: "var(--ochre)",
  heat: "var(--surge)",
  sky: "var(--cyan)",
  gold: "var(--focus)",
  green: "var(--friendly)",
  violet: "var(--epic)",
  steel: "var(--muted)",
} as const;
type Accent = keyof typeof ACCENTS;

/** A glyph: chalk shapes, accent shapes over them, and ink lines over both (each list in paint order). */
interface Glyph {
  accent: Accent;
  body?: readonly string[];
  tint?: readonly string[];
  lines?: readonly string[];
  /** A flat light band clipped to the body: one rectangle, drawn translucent. */
  light?: string;
}

const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const star = (cx: number, cy: number, points: number, outer: number, inner: number, turn = 0) =>
  `M${Array.from({ length: points * 2 }, (_, i) => {
    const angle = turn + (i * Math.PI) / points, r = i % 2 ? inner : outer;
    return `${(cx + r * Math.sin(angle)).toFixed(2)} ${(cy - r * Math.cos(angle)).toFixed(2)}`;
  }).join("L")}Z`;
const gear = (cx: number, cy: number, teeth: number, outer: number, root: number) => {
  const step = (2 * Math.PI) / teeth, at = (a: number, r: number) => `${(cx + r * Math.sin(a)).toFixed(2)} ${(cy - r * Math.cos(a)).toFixed(2)}`;
  return `M${Array.from({ length: teeth }, (_, i) => {
    const a = i * step;
    return `${at(a - step * 0.28, root)}L${at(a - step * 0.16, outer)}L${at(a + step * 0.16, outer)}L${at(a + step * 0.28, root)}`;
  }).join("L")}Z`;
};
const BOLT = "M13.5 2 6 13h5l-1.5 9L18 10h-5.2Z";
const ROCKET = "M12 2 16 7v9H8V7Z";

/** The shared ability library's glyphs, by ability icon id (`ability.<name>`). */
const ABILITY_GLYPHS: Readonly<Record<string, Glyph>> = {
  fire: {
    accent: "ochre",
    tint: ["M3 13.5 9 12v3L3 16.5Z"],
    body: ["M10 7.5h7l3.5 3.5v2L17 16.5h-7Z"],
    lines: ["M13 7.5v9"],
    light: "M10 7.5h10v2H10Z",
  },
  "charged-shot": {
    accent: "sky",
    tint: ["M4 12a8 8 0 0 1 16 0h-2.5a5.5 5.5 0 0 0-11 0Z", "M4 12a8 8 0 0 0 16 0h-2.5a5.5 5.5 0 0 1-11 0Z"],
    body: ["M10 8.5h3.5l2 2v3l-2 2H10Z"],
  },
  "disruptor-round": {
    accent: "sky",
    body: [`${circle(12, 12, 9)}${circle(12, 12, 6)}`],
    tint: ["M13 5 8.5 12.5h3.5l-1 6.5 4.5-8h-3.5Z"],
    lines: ["M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"],
  },
  "explosive-shot": {
    accent: "heat",
    tint: [star(12, 12, 8, 10.5, 5, Math.PI / 8)],
    body: [star(12, 12, 6, 5.5, 2.8)],
  },
  "incendiary-rounds": {
    accent: "heat",
    tint: ["M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 1.5-5 3-6 0 2 .8 3.2 2 3.5C10.5 8 11 5 12 2Z"],
    body: ["M12 12c.8 2 3 3 3 5a3 3 0 0 1-6 0c0-1.6 1-2.6 1.6-3 .2.9.6 1.4 1.1 1.5-.3-1.3 0-2.6.3-3.5Z"],
  },
  "pulse-rounds": {
    accent: "sky",
    body: ["M3 15.5 8 9l2 1.5L5 17Z", "M9 12.5 14 6l2 1.5L11 14Z", "M15 9.5 20 3l2 1.5L17 11Z"],
    tint: ["M2 21h4v-2H2Z", "M8 18h4v-2H8Z", "M14 15h4v-2h-4Z"],
  },
  "power-burst": {
    accent: "sky",
    tint: [star(12, 12, 10, 11, 6.5)],
    body: [circle(12, 12, 4.5)],
  },
  discharge: {
    accent: "gold",
    tint: ["M3 17a9 9 0 0 1 18 0h-2.5a6.5 6.5 0 0 0-13 0Z"],
    body: [BOLT],
  },
  overclock: {
    accent: "gold",
    body: [`${gear(12, 12, 9, 10.5, 8)}${circle(12, 12, 5)}`],
    tint: ["M13 7.5 9.5 12.5h2.5l-1 4 3.5-5H12Z"],
  },
  "raking-fire": {
    accent: "sky",
    tint: ["M4 4a16 16 0 0 1 0 16l-1.8-1.3a13.8 13.8 0 0 0 0-13.4Z"],
    body: ["M8 6.5 17 4.5l.4 2-9 2Z", "M9 11h11v2H9Z", "M8 17.5l9 2 .4-2-9-2Z"],
  },
  "blinding-burst": {
    accent: "gold",
    tint: [star(12, 12, 12, 11, 7.5)],
    body: ["M3.5 12C6 8 9 6.5 12 6.5S18 8 20.5 12C18 16 15 17.5 12 17.5S6 16 3.5 12Z"],
    lines: [circle(12, 12, 2.6)],
  },
  redline: {
    accent: "heat",
    body: ["M3 16a9 9 0 0 1 18 0Z"],
    tint: ["M15.5 8.2a9 9 0 0 1 5.5 7.8h-3a6 6 0 0 0-3.8-5.4Z"],
    lines: ["M12 16 17.5 9.5", "M6 13.5l1.4.8M12 9v1.6"],
  },
  punch: {
    accent: "ochre",
    body: ["M5 11V7a2 2 0 0 1 4 0V5a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v2a2 2 0 0 1 4 0v7l-4 6H8l-5-7a2 2 0 0 1 2-3Z"],
    tint: ["M8 17h10v4H8Z"],
    lines: ["M9 7v5M13 6v6M17 8v4"],
  },
  "firefly-burst": {
    accent: "heat",
    body: [circle(7, 8, 2.5), circle(17, 6, 2), circle(15, 16, 3)],
    tint: [star(7, 8, 4, 5.5, 2), star(17, 6, 4, 4.5, 1.5), star(15, 16, 4, 6, 2)],
    lines: ["M2 17l3-3M5 22l4-4M20 12l2-2"],
  },
  "explosive-rocket": {
    accent: "heat",
    body: [ROCKET],
    tint: ["M8 12 4 18h4M16 12l4 6h-4", star(12, 19, 5, 4, 1.8)],
    lines: ["M8 8h8"],
  },
  "cryo-rocket": {
    accent: "sky",
    body: [ROCKET],
    tint: ["M8 12 4 18h4M16 12l4 6h-4", circle(12, 11, 3)],
    lines: ["M12 8v6M9.4 9.5l5.2 3M9.4 12.5l5.2-3M10 19l2 3 2-3"],
  },
  "heavy-warhead": {
    accent: "heat",
    body: ["M12 2 18 9v10H6V9Z"],
    tint: ["M6 12h12v4H6Z", "M9 19h6v3H9Z"],
    lines: ["M6 9h12M9 5h6"],
  },
  "cryo-burst": {
    accent: "sky",
    body: [circle(12, 12, 3)],
    tint: ["M11 2h2v20h-2Z", "M3 6l1-2 17 14-1 2Z", "M3 18 20 4l1 2L4 20Z"],
    lines: ["M8 3l4 4 4-4M8 21l4-4 4 4M2 10l5 1-1 5M22 10l-5 1 1 5"],
  },
  "phase-shift": {
    accent: "violet",
    body: ["M3 5h5v14H3Z", "M16 5h5v14h-5Z"],
    tint: ["M7 10h7V7l6 5-6 5v-3H7Z"],
    lines: ["M1 8h2M1 16h2M21 8h2M21 16h2"],
  },
  stasis: {
    accent: "sky",
    body: ["M7 3h10l4 5v8l-4 5H7l-4-5V8Z"],
    tint: ["M8 7h3v10H8Z", "M13 7h3v10h-3Z"],
    lines: ["M3 8h3M18 16h3"],
  },
  "isolation-field": {
    accent: "violet",
    body: [`${circle(12, 12, 10)}${circle(12, 12, 7)}`],
    tint: ["M9 7h6l2 5-2 5H9l-2-5Z"],
    lines: ["M12 2v3M2 12h3M19 12h3M12 19v3"],
  },
  upkeep: {
    accent: "gold",
    body: ["M6 5h4V2h4v3h4v17H6Z"],
    tint: ["M12 7 8 14h4l-1 6 5-8h-4Z"],
  },
  "hot-launch": {
    accent: "heat",
    body: [ROCKET],
    tint: ["M8 14 4 19h4M16 14l4 5h-4", "M10 17v3l2 3 2-3v-3Z"],
    lines: ["M3 3v5M.5 5.5h5M19 2v5M16.5 4.5h5"],
  },
  overdrive: {
    accent: "heat",
    body: [`${gear(12, 12, 8, 10.5, 8)}${circle(12, 12, 6)}`],
    tint: ["M12 5 16 9v7H8V9Z"],
    lines: ["M5 19l2-2M17 7l2-2"],
  },
  "ship-guns": {
    accent: "ochre",
    body: ["M5 3h4v12H5Z", "M15 3h4v12h-4Z", "M3 15h18v6H3Z"],
    tint: ["M9 17h6v4H9Z"],
    lines: ["M5 6h4M15 6h4"],
  },
  "ship-volley": {
    accent: "heat",
    body: ["M5 7 8 11v8H2v-8Z", "M12 2 15 6v8H9V6Z", "M19 7 22 11v8h-6v-8Z"],
    tint: ["M3 19h4v3H3Z", "M10 14h4v3h-4Z", "M17 19h4v3h-4Z"],
  },
  "ship-shield-pulse": {
    accent: "sky",
    body: ["M12 2 20 5v7c0 5-5 9-8 10-3-1-8-5-8-10V5Z"],
    tint: ["M10 7h4v4h4v4h-4v4h-4v-4H6v-4h4Z"],
  },
};

/** Item glyphs by item icon id (`item.<name>`), then by kind and slot. */
const ITEM_GLYPHS: Readonly<Record<string, Glyph>> = {
  // Weapons by type.
  pistol: {
    accent: "ochre",
    body: ["M3 7h15l1.5 1.5V11H11l-1 1v1.5l-2 6H4.5l1.5-6V11H3Z"],
    tint: ["M17 5h2v2h-2Z", "M10.5 11h2.5v2.5h-2.5Z"],
    light: "M3 7h16v1.5H3Z",
  },
  smg: {
    accent: "sky",
    body: ["M2 8h17l2 2v2h-8l-1 1.5V20H9.5v-6L8 12H5v3H2Z"],
    tint: ["M13 13.5h3V18h-3Z", "M21 9h2v2h-2Z"],
    light: "M2 8h18v1.5H2Z",
  },
  rocket_launcher: {
    accent: "heat",
    body: ["M2 6h18l2 2v5H10v3l-2 5H5l1-8H2Z"],
    tint: ["M2 5h4v9H2Z", "M18 5h3v9h-3Z", "M11 3h4v3h-4Z"],
    lines: ["M8 8h8"],
  },
  wrench: {
    accent: "steel",
    body: ["M15 2.5a5 5 0 0 0-4.6 6.9L3 16.8a2.1 2.1 0 0 0 3 3l7.4-7.4A5 5 0 0 0 20.4 8l-3 3-3.3-.8-.8-3.3 3-3A5 5 0 0 0 15 2.5Z"],
  },
  // Machine parts by socket, never wearable armour.
  matrix: {
    accent: "sky",
    body: ["M5 5h14v14H5Z"],
    tint: ["M9 9h6v6H9Z"],
    lines: ["M8 2v3M12 2v3M16 2v3M8 19v3M12 19v3M16 19v3M2 8h3M2 12h3M2 16h3M19 8h3M19 12h3M19 16h3"],
  },
  plating: {
    accent: "ochre",
    body: ["M5 3h14l3 4-3 14H5L2 7Z"],
    tint: ["M7 7h10v10H7Z"],
    lines: ["M5 6h.1M19 6h.1M6 18h.1M18 18h.1"],
  },
  dampener: {
    accent: "steel",
    body: ["M9 2h6v4H9Z", "M10 6h4v12h-4Z", "M7 18h10v4H7Z"],
    tint: ["M6 7h12v2H6Z", "M6 11h12v2H6Z", "M6 15h12v2H6Z"],
    lines: ["M6 9l12 2M6 13l12 2"],
  },
  conduit: {
    accent: "sky",
    body: ["M3 4h7v9h11v7H8l-5-5Z"],
    tint: ["M2 3h9v3H2Z", "M18 12h4v9h-4Z"],
    lines: ["M6.5 6v7.5l3 3H18"],
  },
  stabiliser: {
    accent: "ochre",
    body: ["M2 8h5v8H2Z", "M17 8h5v8h-5Z", "M7 10h10v4H7Z"],
    tint: ["M9 6h6v12H9Z"],
    lines: ["M2 5v3M22 5v3M2 16v3M22 16v3"],
  },
  relay: {
    accent: "gold",
    body: ["M3 14h18v7H3Z", "M5 4h4v10H5Z", "M15 9h4v5h-4Z"],
    tint: ["M7 3 19 6l-.8 3L6 6Z"],
    lines: ["M7 17h3M14 17h3M6 21v2M18 21v2"],
  },
  optics: {
    accent: "sky",
    body: ["M2 6h20v12H2Z"],
    tint: [circle(8, 12, 4), circle(18, 12, 2.5)],
    lines: ["M6 10l2-1M5 18v3M19 18v3"],
  },
  coolant: {
    accent: "sky",
    body: ["M5 4h14v17H5Z", "M2 6h3v3H2Z", "M19 16h3v3h-3Z"],
    tint: ["M8 7h8v2h-5v3h5v5H8v-2h5v-1H8Z"],
    lines: ["M8 1v3M16 21v2"],
  },
  capacitor: {
    accent: "gold",
    body: ["M3 6h7v14H3Z", "M14 6h7v14h-7Z"],
    tint: ["M3 7h7v3H3Z", "M14 7h7v3h-7Z"],
    lines: ["M5 3v3M8 3v3M16 3v3M19 3v3M6.5 20v2M17.5 20v2"],
  },
  reactor: {
    accent: "gold",
    body: ["M7 2h10l4 6v8l-4 6H7l-4-6V8Z"],
    tint: [circle(12, 12, 5)],
    lines: ["M7 2l2 5M17 2l-2 5M7 22l2-5M17 22l-2-5", circle(12, 12, 1.5)],
  },
  servos: {
    accent: "ochre",
    body: ["M5 6h11v12H5Z", "M16 10h6v4h-6Z", "M2 8h3v8H2Z"],
    tint: [circle(10.5, 12, 3.5)],
    lines: ["M7 3v3M14 3v3M7 18v3M14 18v3"],
  },
  gyro: {
    accent: "sky",
    body: [`${circle(12, 12, 9)}${circle(12, 12, 6)}`],
    tint: ["M11 2h2v20h-2Z"],
    lines: ["M3 12h18", "M7 6c8 0 8 12 0 12M17 6c-8 0-8 12 0 12"],
  },
  mod: {
    accent: "green",
    body: ["M4 3h16v16h-4v3H8v-3H4Z"],
    tint: ["M8 7h8v7H8Z"],
    lines: ["M6 6v10h4M18 6v10h-4M10 19v3M14 19v3"],
  },
  hull: {
    accent: "sky",
    body: ["M2 13 8 8h10l4 4-5 5H7Z"],
    tint: ["M8 8 10 4h5l2 4Z", "M8 17l3 4h5l-1-4Z"],
    lines: ["M18 10l2 2-3 3M4 12v3"],
  },
  engine: {
    accent: "heat",
    body: ["M4 5h10l4 4v6l-4 4H4Z", "M18 9h4v6h-4Z"],
    tint: ["M4 8h9v8H4Z"],
    lines: ["M7 5v3M11 5v3M7 16v3M11 16v3M19 11h3M19 13h3"],
  },
  thrusters: {
    accent: "heat",
    body: ["M3 4h7v10l2 4H1l2-4Z", "M14 4h7v10l2 4H12l2-4Z"],
    tint: ["M4 18h4l-2 5Z", "M15 18h4l-2 5Z"],
    lines: ["M3 8h7M14 8h7"],
  },
  shield_emitter: {
    accent: "sky",
    body: ["M9 14h6v5h4v3H5v-3h4Z", "M3 6a9 9 0 0 0 18 0l-4 2a5 5 0 0 1-10 0Z"],
    tint: [circle(12, 6, 2.5)],
    lines: ["M5 2 3 6M19 2l2 4"],
  },
  launcher: {
    accent: "heat",
    body: ["M3 3h18v15H3Z", "M6 18h12v4H6Z"],
    tint: [circle(7.5, 7.5, 2), circle(16.5, 7.5, 2), circle(7.5, 13.5, 2), circle(16.5, 13.5, 2)],
    lines: ["M12 3v15"],
  },
  // Salvage.
  scrap: {
    accent: "ochre",
    body: [`${gear(12, 12, 8, 9.5, 7)}${circle(12, 12, 3.5)}`],
    tint: ["M14 2.5 18 7l-3 1Z"],
  },
  "power-cell": {
    accent: "gold",
    body: ["M8 4h3V2.5h2V4h3v17H8Z"],
    tint: ["M10 8h4v3h-4Z", "M10 13h4v3h-4Z"],
  },
  hide: {
    accent: "green",
    body: ["M5 5c3 1 4-1 7-1s4 2 7 1c-1 3 1 5 0 8s1 5-1 7c-2-1-3 0-6 0s-4-1-6 0c-2-2 0-4-1-7s1-5 0-8Z"],
    tint: ["M9 9l2 1-2 1Z", "M13 13l2 1-2 1Z"],
  },
  curio: {
    accent: "violet",
    tint: ["M12 2 20 9 12 22 4 9Z"],
    body: ["M12 2 15 9 12 22 9 9Z"],
    lines: ["M4 9h16"],
  },
  // A named enemy's nameplate: a plate with its engraved line.
  trophy: {
    accent: "gold",
    body: ["M3 7h18v10H3Z"],
    tint: ["M6 10h12v4H6Z"],
    lines: ["M8 12h8"],
  },
  ore: {
    accent: "steel",
    body: ["M4 15 7 7l6-3 6 4 1 8-6 4-8-1Z"],
    tint: ["M7 7l6-3 1 6-5 2Z"],
  },
  // Ore and delivery crates in the captain inventory.
  crate: {
    accent: "ochre",
    body: ["M3 6h18v14H3Z"],
    tint: ["M3 6h18v3H3Z", "M3 17h18v3H3Z"],
    lines: ["M5.5 9.5 18.5 16.5"],
  },
  // Consumables.
  consumable: {
    accent: "sky",
    body: ["M9 2h6v3l2 3v13H7V8l2-3Z"],
    tint: ["M7 12h10v5H7Z"],
  },
  bag: {
    accent: "ochre",
    body: ["M5 8h14l1 13H4Z"],
    tint: ["M9 8V6a3 3 0 0 1 6 0v2h-1.8V6a1.2 1.2 0 0 0-2.4 0v2Z", "M9 12h6v3H9Z"],
  },
  blueprint: {
    accent: "sky",
    tint: ["M3 4h18v16H3Z"],
    body: ["M6 15h12v2H6Z", "M6 7h5v6H6Z", "M13 7h5v2h-5Z", "M13 11h5v2h-5Z"],
  },
  upgrade: {
    accent: "sky",
    body: [`${gear(12, 12, 10, 10, 8)}`],
    tint: [circle(12, 12, 4.5)],
  },
  cosmetic: {
    accent: "violet",
    body: ["M4 18c4-1 6-5 8-9s5-7 8-6c-1 3-4 6-8 8s-7 4-8 7Z"],
    tint: ["M3 21c1-2 1-4 3-4s3 2 1 3-3 1-4 1Z"],
  },
  mood: {
    accent: "gold",
    body: ["M12 3.5a6.5 6.5 0 0 0-4 11.6V18h8v-2.9A6.5 6.5 0 0 0 12 3.5Z"],
    tint: ["M9 18h6v3H9Z"],
    lines: ["M12 0.8v1.2", "M3 10h1.4", "M19.6 10H21", "M5.4 3.4l1 1", "M18.6 3.4l-1 1"],
  },
  quest: {
    accent: "gold",
    body: ["M5 4h11l3 3v13H5Z"],
    tint: ["M8 9h8v2H8Z", "M8 13h8v2H8Z"],
  },
  credits: {
    accent: "gold",
    tint: [circle(12, 12, 9.5)],
    body: [circle(12, 12, 6)],
    lines: ["M12 8.5v7"],
  },
};

/** The glyph an icon id names: `ability.fire`, `item.pistol`; unknown ids fall back to their family's. */
function glyphOf(icon: string): Glyph {
  const dot = icon.indexOf("."), family = icon.slice(0, dot), name = icon.slice(dot + 1);
  if (family === "ability") return ABILITY_GLYPHS[name] ?? ABILITY_GLYPHS.fire!;
  return ITEM_GLYPHS[name] ?? ITEM_GLYPHS.scrap!;
}

/** Whether a glyph exists for the id itself (not a fallback): the content check in tests/hud. */
export const hasGlyph = (icon: string) => {
  const dot = icon.indexOf("."), family = icon.slice(0, dot), name = icon.slice(dot + 1);
  return family === "ability" ? Object.hasOwn(ABILITY_GLYPHS, name) : Object.hasOwn(ITEM_GLYPHS, name);
};

let clipSeed = 0;
/** The icon as an inline `<svg>` string, sized by CSS (`.glyph`). */
export function iconSvg(icon: string): string {
  const glyph = glyphOf(icon), accent = ACCENTS[glyph.accent];
  const stroke = `stroke="${INK}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"`;
  const paths = (list: readonly string[] | undefined, fill: string) =>
    (list ?? []).map((d) => `<path d="${d}" fill="${fill}" fill-rule="evenodd" ${stroke}/>`).join("");
  let light = "";
  if (glyph.light && glyph.body?.length) {
    const id = `g${(clipSeed = (clipSeed + 1) % 1e6)}`;
    light = `<clipPath id="${id}">${glyph.body.map((d) => `<path d="${d}" fill-rule="evenodd"/>`).join("")}</clipPath>`
      + `<path d="${glyph.light}" fill="var(--text)" opacity=".35" clip-path="url(#${id})"/>`;
  }
  const lines = (glyph.lines ?? []).map((d) => `<path d="${d}" fill="none" ${stroke}/>`).join("");
  return `<svg class="glyph" viewBox="0 0 24 24" focusable="false">`
    + paths(glyph.body, CHALK) + light + paths(glyph.tint, accent) + lines + `</svg>`;
}
