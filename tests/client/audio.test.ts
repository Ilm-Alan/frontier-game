import { describe, expect, test } from "bun:test";
import { opusFile } from "../../build/audio/build";
import { arrivalOf } from "../../build/audio/cue-bank";
import { CUE_IDS, RECIPES } from "../../build/audio/recipes";
import { renderTargets } from "../../build/audio/render";
import { audioFile, AUDIO_FILES, landing, panOf, questCue, stealable, VOICES } from "../../src/client/audio";
import { MUSIC_TRACKS, streams, TIMING } from "../../src/shared/audio-content";
import type { QuestProgress } from "../../src/shared/protocol";

describe("audio", () => {
  test("the client asks for exactly the cue files the build writes: the music streamed from its files, every other from the bank", () => {
    const built = CUE_IDS.flatMap((cue) => renderTargets(RECIPES[cue]).map(({ name }) => name));
    expect(new Set(AUDIO_FILES).size).toBe(AUDIO_FILES.length);
    expect([...AUDIO_FILES].sort()).toEqual([...built].sort());
    // Only the music streams; a one-shot or loop left out of the bank would never load.
    expect(AUDIO_FILES.filter(streams).sort()).toEqual(Object.keys(MUSIC_TRACKS).sort());
    for (const name of AUDIO_FILES) expect(name).toMatch(/^[a-z][a-z0-9_]*(?:-(?:[2-9]|[1-9]\d+))?$/);
    for (const name of AUDIO_FILES.filter(streams)) expect(audioFile(name)).toBe(opusFile(name));
  });
  test("a full pool steals the lowest priority, then the oldest, and never a voice above the newcomer", () => {
    const voices = [
      { id: "windup", priority: 3, started: 1 },
      { id: "old impact", priority: 1, started: 2 },
      { id: "new impact", priority: 1, started: 5 },
      { id: "footstep", priority: 0, started: 9 },
      ...Array.from({ length: VOICES - 4 }, (_, i) => ({ id: `weapon ${i}`, priority: 4, started: i })),
    ];
    expect(stealable(voices, 2)?.id).toBe("footstep");
    expect(stealable(voices.filter(({ id }) => id !== "footstep"), 2)?.id).toBe("old impact");
    expect(stealable(voices.filter(({ priority }) => priority >= 3), 2)).toBeNull();
    expect(stealable(voices.filter(({ priority }) => priority >= 3), 4)?.id).toBe("windup");
    expect(stealable(voices.filter(({ priority }) => priority === 4), 4)?.id).toBe("weapon 0");
  });

  test("a quest log change chimes once: an accept over progress, and a turn-in is left to quest_completed", () => {
    const quest = (questId: string, current: number): QuestProgress =>
      ({ questId, objectives: [{ id: "PUMPS", current, required: 2 }], ready: current >= 2 });
    const pumps = [quest("AUDIO_FIXTURE", 0)];
    expect(questCue(pumps, [quest("AUDIO_FIXTURE", 1)])).toBe("quest_progress");
    expect(questCue(pumps, [quest("AUDIO_FIXTURE", 0)])).toBeNull();
    expect(questCue(pumps, [quest("AUDIO_FIXTURE", 1), quest("GARDEN_LINES", 0)])).toBe("quest_accept");
    expect(questCue([], [quest("GARDEN_LINES", 0)])).toBe("quest_accept");
    // A quest leaving the log in the same update as any other change: the turn-in's own chime (or an abandon's silence) wins.
    expect(questCue(pumps, [quest("GARDEN_LINES", 0)])).toBeNull();
    expect(questCue(pumps, [])).toBeNull();
    // A quest the player pressed Accept on was heard at the press; the server's confirmation is silent, other arrivals are not.
    const pressed = (questId: string) => questId === "GARDEN_LINES";
    expect(questCue([], [quest("GARDEN_LINES", 0)], pressed)).toBeNull();
    expect(questCue(pumps, [quest("AUDIO_FIXTURE", 0), quest("GARDEN_LINES", 0)], pressed)).toBeNull();
    expect(questCue(pumps, [quest("AUDIO_FIXTURE", 1), quest("GARDEN_LINES", 0)], pressed)).toBe("quest_progress");
    expect(questCue([], [quest("GARDEN_LINES", 0), quest("OTHER", 0)], pressed)).toBe("quest_accept");
  });

  test("a cue's noise lands on its moment: started ahead, or its lead-in cut down to its attack", () => {
    // 40 ms of silence, a 20 ms rise into a burst at full, then a fade: its noise arrives where it comes within 6 dB.
    const rate = 48_000, x = new Float32Array(rate / 2);
    for (let i = 0; i < x.length; i++) {
      const t = i / rate, level = t < 0.04 ? 0 : t < 0.06 ? (t - 0.04) / 0.02 : Math.exp(-(t - 0.06) * 8);
      x[i] = level * Math.sin(2 * Math.PI * 440 * t);
    }
    const arrival = arrivalOf([x], rate);
    expect(arrival).toBeGreaterThan(0.045);
    expect(arrival).toBeLessThan(0.06);
    // A moment far enough off: started early by its arrival, cut nowhere, on time.
    expect(landing(arrival, 1, 0.2)).toEqual({ delay: 0.2 - arrival, skip: 0, late: 0 });
    // At twice the rate its lead-in passes in half the time.
    expect(landing(arrival, 2, 0.2).delay).toBeCloseTo(0.2 - arrival / 2, 9);
    // A moment now: the lead-in is cut, never the last of its attack, which still sounds before the noise lands.
    const now = landing(arrival, 1, 0);
    expect(now.delay).toBe(0);
    expect(now.skip).toBeCloseTo(arrival - TIMING.attackS, 9);
    expect(now.late).toBeCloseTo(TIMING.attackS, 9);
    // A cue whose noise arrives within its attack is never cut.
    expect(landing(0.01, 1, 0)).toEqual({ delay: 0, skip: 0, late: 0.01 });
  });

  test("a two-player fight: the other player's shot is heard from their side, yours centred", () => {
    // A party fight: Ada at x −2 and Bo at x 0, both facing the drone down −z. From
    // Ada's ear, Bo's muzzle is on her right; were he on her left, it would be there.
    const ada = { position: [-2, 1.6, -25] as [number, number, number], forward: [0, 0, -1] as [number, number, number], up: [0, 1, 0] as [number, number, number] };
    expect(panOf(ada, [0.3, 1.4, -25.5])).toBeGreaterThan(0.6);
    expect(panOf(ada, [-4.3, 1.4, -25.5])).toBeLessThan(-0.6);
    // Straight ahead (the drone) sits in the middle.
    expect(Math.abs(panOf(ada, [-2, 1.6, -29]))).toBeLessThan(0.01);
  });

});
