import { expect, test } from "bun:test";
import {
  encodeRecipes, isRun, MAX_STOPS, MAX_TONES, PAINT_TILE, RECIPE_REFS, RECIPE_SLOTS, RECIPE_VEC4S, recipeOf,
  type Recipe, type RecipeRef,
} from "../../src/shared/recipes";

const whole = (x: number) => Math.abs(x - Math.round(x)) < 1e-6 && Math.round(x) >= 1;

/** What is wrong with a recipe as the renderer encodes and the tile baker wraps it; the game trusts what passes. */
function recipeProblems(ref: RecipeRef, recipe: Recipe): string[] {
  const problems: string[] = [];
  const tones = (what: string, count: number, most: number) => {
    if (count < 2 || count > most) problems.push(`${ref}: ${count} ${what} tones (2–${most})`);
  };
  if (recipe.kind === "panels" || recipe.kind === "boards" || recipe.kind === "ground") {
    const [pu, pv] = recipe.tile ?? PAINT_TILE.field;
    const fail = (why: string) => problems.push(`${ref}: its ${pu} × ${pv} m tile ${why}`);
    if (recipe.kind === "panels") {
      const columns = pu / recipe.cell[0], rows = recipe.seams === "u" ? 1 : pv / recipe.cell[1];
      if (!whole(columns) || !whole(rows)) fail(`holds no whole number of ${recipe.cell.join(" × ")} m panels`);
      const nc = Math.round(columns), nr = Math.round(rows);
      if ((recipe.inlays || recipe.alternate) && (nc % 2 || nr % 2)) fail("holds an odd number of alternating panels");
      if (recipe.frameEvery && nr % recipe.frameEvery) fail(`holds no whole number of every-${recipe.frameEvery} frames`);
      if (recipe.bond && (!whole(nr * recipe.bond) || Math.round(nr * recipe.bond) % nc)) fail("does not repeat its running bond");
    } else if (recipe.kind === "boards" && recipe.seams) {
      const columns = pu / recipe.width;
      if (!whole(columns) || Math.round(columns) % 2) fail(`holds no whole, even number of ${recipe.width} m boards`);
    }
  }
  if (recipe.kind === "panels" || recipe.kind === "boards") {
    if (recipe.colouring === "owned" && !recipe.targets) problems.push(`${ref}: owned ${recipe.kind} need targets`);
    if (recipe.colouring === "paint" && !recipe.gain) problems.push(`${ref}: paint-coloured ${recipe.kind} need a gain`);
  }
  if (recipe.kind === "panels" || recipe.kind === "boards" || recipe.kind === "strip") tones("paint", recipe.paint.tones.length, MAX_TONES);
  if (recipe.kind === "panels") {
    if (recipe.alternate && recipe.inlays) problems.push(`${ref}: an alternate tone set shares the inlays' slots`);
    if (recipe.alternate) tones("alternate", recipe.alternate.tones.length, 4);
    if (recipe.shift.length < 1 || recipe.shift.length > 4) problems.push(`${ref}: ${recipe.shift.length} shifts (1–4)`);
  }
  if (recipe.kind === "ground") {
    tones("soil", recipe.soil.tones.length, MAX_TONES);
    tones("moss", recipe.moss.tones.length, 5);
    tones("pebble", recipe.pebbles.tones.length, 5);
  }
  if (recipe.kind === "foliage") tones("foliage", recipe.tones.length, MAX_TONES);
  if (recipe.kind === "strip") {
    const { size, along, bandLevels } = PAINT_TILE, rows = (recipe.height * size) / along;
    if (!whole(rows / 2 ** bandLevels)) problems.push(`${ref}: its band's ${rows} rows are no whole number of ${2 ** bandLevels}`);
    if (recipe.rivets && !whole(along / recipe.rivets.every)) problems.push(`${ref}: rivets every ${recipe.rivets.every} m do not repeat over ${along} m`);
  }
  if (isRun(recipe)) {
    const own = recipe.tones;
    if (own && (own.tones.length < 2 || own.tones.length > 8 || own.positions.length !== own.tones.length))
      problems.push(`${ref}: ${own.tones.length} tones at ${own.positions.length} positions (2–8, one each)`);
    if (recipe.plates) {
      const { tile, plate } = recipe.plates;
      if (!whole(tile / plate[0]) || !whole(tile / plate[1]) || Math.round(tile / plate[1]) % 2) problems.push(`${ref}: its plates do not repeat over its ${tile} m tile`);
    }
    if ("stops" in recipe.gain && recipe.gain.stops.length > MAX_STOPS) problems.push(`${ref}: ${recipe.gain.stops.length} gain stops (at most ${MAX_STOPS})`);
  }
  return problems;
}

test("every recipe encodes and wraps its tile without a seam", () => {
  expect(RECIPE_REFS.flatMap(ref => recipeProblems(ref, recipeOf(ref)))).toEqual([]);
});

test("every recipe slot, with its widest tone list, fits the table's row", () => {
  const widest: Partial<Record<keyof typeof RECIPE_SLOTS, number>> = {
    tones: MAX_TONES, altTones: 4, mossTones: 5, pebbleTones: 5, runTones: 8, gainStops: MAX_STOPS / 2, inlayTones: 3,
  };
  const past = Object.entries(RECIPE_SLOTS).filter(([name, slot]) => slot + (widest[name as keyof typeof RECIPE_SLOTS] ?? 1) > RECIPE_VEC4S);
  expect(past.map(([name]) => name)).toEqual([]);
  expect(() => encodeRecipes()).not.toThrow();
});
