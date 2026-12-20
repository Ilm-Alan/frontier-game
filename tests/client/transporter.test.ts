import { expect, test } from "bun:test";
import { RESPAWN } from "../../src/client/anim/person/defeat";
import { LEVEL_UP, SCAN, TRANSPORT, beamClock, beamCrest, beamGold, scanLine } from "../../src/client/beats";
import { FORM, formCover, formGlow } from "../../src/client/view/beam-form";
import type { Entity } from "../../src/shared/protocol";
import { effectsBrowser, loadedEffects } from "../harness/effects";

type Form = { line: number; aura: number; gain: number } | null;

/** A drawn captain "me" standing at the origin, the effects' calls recorded: the figure's form and the cues. */
async function stage() {
  const restore = await effectsBrowser();
  const forms: { id: string; state: Form }[] = [], cues: { cue: string; at?: unknown; when?: number; gainDb?: number; why?: string; key?: string }[] = [], stops: string[] = [];
  const me = { id: "me", kind: "PLAYER", motion: { position: [0, 0, 0], orientation: [0, 0, 0, 1] } } as Entity;
  const fx = await loadedEffects({
    audio: { cue: (cue: string, play: object) => { cues.push({ cue, ...play }); }, stop: (key: string) => { stops.push(key); } },
    actors: {
      anchor(id, _name, out) { if (id !== "me" && id !== "you") return false; out[0] = id === "me" ? 0 : 3; out[1] = 0; out[2] = 0; return true; },
      yaw: () => 0, size: () => false, entity: id => id === "me" || id === "you" ? { ...me, id } : undefined,
      form: (id, state) => forms.push({ id, state: state && { ...state } }),
    },
    feel: { localId: () => "me" },
  });
  return { fx, forms, cues, stops, done: restore };
}

/** Steps the effects `seconds` in `dt` frames. */
function run(fx: { update(dt: number): void }, seconds: number, dt = 1 / 60) {
  for (let age = 0; age < seconds; age += dt) fx.update(dt);
}

test("the beam is one sequence, and the arrival's figure is whole as the arriving clip settles", () => {
  const [from, to] = TRANSPORT.scan;
  expect(beamCrest(false)).toBe(RESPAWN.end);
  expect(TRANSPORT.drop).toBeLessThanOrEqual(from);
  expect(from).toBeLessThan(to);
  expect(to).toBeLessThan(TRANSPORT.seconds);
  // Leaving the figure is gone just as the shaft starts to lift, the sequence's `scan[0]` before its end.
  expect(beamCrest(true)).toBeCloseTo(TRANSPORT.seconds - from);
});

test("leaving is arriving run backwards: the clock, the scan line and the gold all mirror", () => {
  for (let age = 0; age <= TRANSPORT.seconds; age += 0.01) {
    const back = TRANSPORT.seconds - age;
    expect(beamClock(true, age)).toBeCloseTo(beamClock(false, back));
    expect(scanLine(true, age)).toBeCloseTo(scanLine(false, back));
    expect(beamGold(true, age).aura).toBeCloseTo(beamGold(false, back).aura);
    expect(beamGold(true, age).gain).toBeCloseTo(beamGold(false, back).gain);
  }
});

test("the scan line comes down from above the crown to below the feet arriving, rises leaving, easing at both ends", () => {
  const [from, to] = TRANSPORT.scan;
  expect(scanLine(false, 0)).toBe(SCAN.top);
  expect(scanLine(false, TRANSPORT.seconds)).toBeCloseTo(SCAN.bottom);
  expect(scanLine(true, 0)).toBeCloseTo(SCAN.bottom);
  expect(scanLine(true, TRANSPORT.seconds)).toBe(SCAN.top);
  let last = 9;
  for (let age = from; age <= to; age += 0.01) { expect(scanLine(false, age)).toBeLessThanOrEqual(last); last = scanLine(false, age); }
  // Eased: the first tenth of the scan crosses far less than a tenth of the way.
  expect(SCAN.top - scanLine(false, from + (to - from) * 0.1)).toBeLessThan((SCAN.top - SCAN.bottom) * 0.05);
});

test("every part of the suit, the helmet and boots included, is wholly gone before the scan and wholly there after", () => {
  // Boots (0–0.12 of the height), torso (0.45–0.8), helmet and crest (0.85–1), and a part spanning the lot.
  const parts = [[0, 0.12], [0.45, 0.8], [0.85, 1], [0, 1]] as const;
  for (const [lo, hi] of parts) {
    expect(formCover(scanLine(false, 0), lo, hi)).toBe(0);
    expect(formCover(scanLine(false, TRANSPORT.seconds), lo, hi)).toBe(1);
    expect(formCover(scanLine(true, 0), lo, hi)).toBe(1);
    expect(formCover(scanLine(true, TRANSPORT.seconds), lo, hi)).toBe(0);
  }
});

test("a figure goes from the feet up and forms from the crown down, each part dithered across the line's soft edge", () => {
  const parts = [[0, 0.12], [0.45, 0.8], [0.85, 1]] as const;
  const covers = (line: number) => parts.map(([lo, hi]) => formCover(line, lo, hi));
  expect(covers(-1)).toEqual([1, 1, 1]);
  expect(covers(2)).toEqual([0, 0, 0]);
  // The line at the waist: the boots below it are gone, the helmet above it whole, the torso going.
  const waist = covers(0.6);
  expect(waist[0]).toBe(0);
  expect(waist[2]).toBe(1);
  expect(waist[1]).toBeGreaterThan(0);
  expect(waist[1]).toBeLessThan(1);
  // Monotone: a rising line only ever takes more away.
  for (let k = 0; k < 3; k++) for (let line = -0.2; line < 1.2; line += 0.05)
    expect(formCover(line + 0.05, parts[k]![0], parts[k]![1])).toBeLessThanOrEqual(formCover(line, parts[k]![0], parts[k]![1]));
});

test("gold is on what the line crosses, trails off above it and is never under the aura", () => {
  expect(formGlow(0.5, 0.4, 0.6, 0)).toBe(1);
  expect(formGlow(0.5, 0.95, 1, 0)).toBeLessThan(formGlow(0.5, 0.6, 0.7, 0));
  expect(formGlow(0.5, 0.5 + FORM.trail + 0.1, 1, 0)).toBe(0);
  expect(formGlow(0.5, 0.5 + FORM.trail + 0.1, 1, 0.3)).toBe(0.3);
  // What is well below the line has gone: no gold on it either.
  expect(formGlow(0.9, 0, 0.1, 0)).toBe(0);
});

test("the suit is gold through the scan and cools after it, arriving; leaving it warms before the scan", () => {
  expect(beamGold(false, 0)).toEqual({ aura: TRANSPORT.aura, gain: 1 });
  expect(beamGold(false, TRANSPORT.scan[1])).toEqual({ aura: TRANSPORT.aura, gain: 1 });
  expect(beamGold(false, TRANSPORT.seconds)).toEqual({ aura: 0, gain: 0 });
  expect(beamGold(true, 0)).toEqual({ aura: 0, gain: 0 });
  expect(beamGold(true, TRANSPORT.seconds - TRANSPORT.scan[1])).toEqual({ aura: TRANSPORT.aura, gain: 1 });
});

test("a captain's own arrival is unformed from the first frame, forms on the scan line and is given back whole; the cue lands on the crest", async () => {
  const { fx, forms, cues, done } = await stage();
  try {
    fx.beamed("me", false);
    expect(cues).toEqual([{ cue: "warp_bloom", when: beamCrest(false), why: "BEAM_IN me" }]);
    // Played with the actor held at once: the first frame already has the figure wholly unformed.
    expect(forms[0]).toEqual({ id: "me", state: expect.objectContaining({ line: SCAN.top }) });
    run(fx, TRANSPORT.seconds + 0.6);
    const lines = forms.filter(entry => entry.state).map(entry => entry.state!.line);
    expect(Math.min(...lines)).toBeCloseTo(SCAN.bottom);
    for (let k = 1; k < lines.length; k++) expect(lines[k]!).toBeLessThanOrEqual(lines[k - 1]!);
    // Gone from the effect, the figure is put back as it was.
    expect(forms.at(-1)).toEqual({ id: "me", state: null });
  } finally {
    done();
  }
});

test("a captain's own going takes the figure from the feet up, wholly gone before the sequence ends and the black", async () => {
  const { fx, forms, cues, done } = await stage();
  try {
    fx.beamed("me", true);
    expect(cues[0]).toEqual({ cue: "warp_bloom", when: beamCrest(true), why: "BEAM_OUT me", key: "beam:me" });
    run(fx, TRANSPORT.seconds);
    const states = forms.filter(entry => entry.state).map(entry => entry.state!);
    expect(states[0]!.line).toBeCloseTo(SCAN.bottom);
    expect(states.at(-1)!.line).toBeGreaterThan(SCAN.top - 0.01);
    expect(forms.some(entry => entry.state === null)).toBe(false);
  } finally {
    done();
  }
});

test("a refused beam out puts the figure back whole at once and drops its flash", async () => {
  const { fx, forms, stops, done } = await stage();
  try {
    fx.beamed("me", true);
    run(fx, TRANSPORT.seconds / 3);
    forms.length = 0;
    fx.beamUndone("me");
    expect(forms).toEqual([{ id: "me", state: null }]);
    expect(stops).toEqual(["beam:me"]);
    // Nothing of the beam is left to hold the figure again.
    run(fx, TRANSPORT.seconds);
    expect(forms).toEqual([{ id: "me", state: null }]);
  } finally {
    done();
  }
});

test("another captain's going is the effect where they stood, heard from there and quieter, without holding their figure", async () => {
  const { fx, forms, cues, done } = await stage();
  try {
    fx.beamed("you", true);
    expect(cues).toEqual([{ cue: "warp_bloom", at: [3, 0, 0], gainDb: -4, when: beamCrest(true), why: "BEAM_OUT you" }]);
    run(fx, TRANSPORT.seconds + 0.5);
    expect(forms).toEqual([]);
  } finally {
    done();
  }
});

test("a level's light gathers until its peak, warms the suit toward gold, bursts on the peak and cools after", async () => {
  const { fx, forms, done } = await stage();
  try {
    fx.levelUp("me");
    run(fx, 3);
    const auras = forms.filter(entry => entry.state).map(entry => entry.state!.aura);
    // Warming to the gathered gold at the peak, never past full, and cooled to none before the end.
    expect(Math.max(...auras)).toBeGreaterThan(0.99);
    expect(Math.max(...auras)).toBeLessThanOrEqual(1);
    expect(auras.slice(0, 5).every(aura => aura < 0.1)).toBe(true);
    const peakFrame = Math.round(LEVEL_UP.peak * 60);
    expect(auras[peakFrame - 2]!).toBeLessThan(1);
    expect(auras[peakFrame + 1]!).toBeGreaterThan(0.9);
    expect(auras.at(-1)).toBe(0);
    expect(forms.at(-1)).toEqual({ id: "me", state: null });
  } finally {
    done();
  }
});
