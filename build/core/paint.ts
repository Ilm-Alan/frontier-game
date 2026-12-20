// Shared palette paints and mesh parts; independent of station shell construction.
import type { MeshData, Paint, Part } from "./mesh";
import { FIXTURES, GLOW_COLORS, GLOW_LEVELS, LAMP_COLORS, LAMP_GLOW_LEVELS, type FixtureKind } from "../../src/shared/fixtures";
import { PALETTE, type PaletteClass } from "../../src/shared/look";
import { CLASS_RECIPE, type RecipeRef } from "../../src/shared/recipes";

/** The palette ramp at t (0 dark, 0.55 mid, 1 light), mixed in sRGB like the texture painter's ramps. */
export function tone(cls: PaletteClass, t: number): string {
  const hex = (value: string) => [1, 3, 5].map(i => Number.parseInt(value.slice(i, i + 2), 16));
  const [dark, mid, light] = PALETTE[cls].map(hex) as [number[], number[], number[]];
  const clamped = Math.min(1, Math.max(0, t));
  const [a, b, f] = clamped < 0.55 ? [dark, mid, clamped / 0.55] : [mid, light, (clamped - 0.55) / 0.45];
  return `#${a.map((value, c) => Math.round(value + (b[c]! - value) * f).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}
/**
 * A palette class's paint at t: its class's finish recipe (src/shared/recipes.ts CLASS_RECIPE) in its ramp, the shade
 * spanning ± 0.25 about t from a part's underside to its top.
 */
export const flat = (cls: PaletteClass, t = 0.55): Paint => ({
  family: "trim", recipe: CLASS_RECIPE[cls], ramp: cls, range: [Math.max(0, t - 0.25), Math.min(1, t + 0.25)],
});
/**
 * A class's colour in the finish recipe of what the part is made of (enamel sheet panels, riveted metal plate, rubber,
 * polished…): `flat`'s ramp and range.
 */
export const made = (recipe: RecipeRef, cls: PaletteClass, t = 0.55): Paint => ({ ...flat(cls, t), recipe });
/** The few paints every room's kit and props share: each is one material. */
export const PAINTS = {
  chalk: flat("chalk", 0.72),
  ceiling: flat("slate", 0.8),
  graphite: flat("graphite", 0.5),
  wood: flat("wood", 0.62),
  bark: made("rough", "wood", 0.22),
  terracotta: flat("terracotta", 0.6),
  ochre: flat("ochre", 0.62),
  /** Enamelled chalk: machine housings, tanks, cells and hulls (the kit's chalk walls stay matte plaster). */
  shell: made("enamel", "chalk", 0.72),
  /** Blackened ironwork: structural channels, stands, plinths, pipes and knuckles, a step darker than the graphite paint. */
  iron: made("metal", "graphite", 0.42),
  /** Bright bare steel, worn by hands and loads: bolts, hinges, pulls, rims, rollers, cables, tools and work tops. */
  steel: made("metal", "slate", 0.62),
  /** Black rubber: feet, tyres, belts, grips and cable sheaths. */
  rubber: made("rough", "graphite", 0.2),

  brass: made("polished", "ochre", 0.55),
  /** Polished chrome: ram rods, hubs and the hull's bands. */
  chrome: made("polished", "slate", 0.85),
} as const satisfies Readonly<Record<string, Paint>>;
export const GLASS: Paint = { family: "glass" };
/** A glow of catalogue colour `key` (src/shared/fixtures.ts GLOW_COLORS) at its catalogue level: lights nothing. */
export const glow = (key: keyof typeof GLOW_COLORS): Paint => ({ family: "emissive", color: GLOW_COLORS[key], level: GLOW_LEVELS[key] });
/** A lamp colour (LAMP_COLORS) as a glow that lights nothing (deco glass, a beacon, a strip's face), at its glow level. */
export const lampGlow = (key: keyof typeof LAMP_COLORS): Paint => ({ family: "emissive", color: LAMP_COLORS[key], level: LAMP_GLOW_LEVELS[key] });
/** Technology glow: cyan screens, gauges and readouts are emissive-only, never a room's light. */
export const CYAN_LIGHT: Paint = glow("readout");
export const DECO_LIGHT: Paint = lampGlow("amber");
export const WARM_LIGHT: Paint = lampGlow("warm");
export const COOL_LIGHT: Paint = lampGlow("cool");
export const AMBER_LIGHT: Paint = lampGlow("signal");

/** A part; glass, emissive strips and thin fittings pass `occludes: false` (they cast no shadow and block no light). */
export const meshPart = (name: string, mesh: MeshData, paint: Paint, occludes = true): Part => ({ name, mesh, paint, occludes });
/** A visible screen, gauge or readout without environmental illumination. */
export const readout = (name: string, mesh: MeshData): Part => meshPart(name, mesh, CYAN_LIGHT, false);
/** The glowing face of a lamp of catalogue `kind` (src/shared/fixtures.ts): its colour at its kind's face level. */
export const lampFace = (kind: FixtureKind): Paint => ({ family: "emissive", color: LAMP_COLORS[FIXTURES[kind].color], level: FIXTURES[kind].face });
/** A lamp of catalogue `kind` (src/shared/fixtures.ts): its glowing faces in its colour, casting its light. */
export const lamp = (name: string, mesh: MeshData, kind: FixtureKind): Part =>
  ({ ...meshPart(name, mesh, lampFace(kind), false), light: { kind } });
/** An existing part made a lamp of catalogue `kind`: its face and its light. */
export const lampOf = (part: Part, kind: FixtureKind): Part => Object.assign(part, { paint: lampFace(kind), light: { kind } });
