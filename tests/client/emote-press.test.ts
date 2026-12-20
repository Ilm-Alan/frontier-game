import { expect, test } from "bun:test";
import { createEmotes } from "../../src/client/ui/emotes";
import { EMOTE_COOLDOWN_MS } from "../../src/shared/emote-rules";
import type { Emote } from "../../src/shared/emotes";

type Motion = { locomotion: "GROUNDED" | "AIRBORNE"; velocity: [number, number, number] };

function stage() {
  const state = { now: 10_000, seq: 0, sent: [] as [string, string | null][], shown: null as Emote | null, refused: [] as string[],
    refusal: null as string | null, emote: null as Emote | null, motion: { locomotion: "GROUNDED", velocity: [0, 0, 0] } as Motion };
  const emotes = createEmotes({
    send: (kind, targetId) => { state.sent.push([kind, targetId]); return ++state.seq; },
    target: () => null, helm: () => false, now: () => state.now,
    stand: () => ({ refusal: state.refusal, motion: state.motion, emote: state.emote }),
    show: emote => { state.shown = emote; },
    refuse: reason => state.refused.push(reason),
  });
  return { state, emotes };
}

test("a press shows its pose at once and gives it up at the command's result", () => {
  const { state, emotes } = stage();
  expect(emotes.command("wave")).toBe(true);
  expect(state.shown).toMatchObject({ kind: "wave", startAt: 10_000 });
  emotes.result(1, false);
  expect(state.shown).toBeNull();
});

test("a refused emote ends its pose and its cooldown goes with it", () => {
  const { state, emotes } = stage();
  emotes.command("dance");
  state.now += 100;
  emotes.result(1, true);
  expect(state.shown).toBeNull();
  emotes.command("sit");
  expect(state.sent).toEqual([["dance", null], ["sit", null]]);
  expect(state.refused).toEqual([]);
});

test("the server's own rules turn a press away before anything is sent or shown", () => {
  const { state, emotes } = stage();
  state.refusal = "IN_COMBAT";
  emotes.command("wave");
  state.refusal = null;
  state.motion = { locomotion: "GROUNDED", velocity: [3, 0, 0] };
  emotes.command("wave");
  state.motion = { locomotion: "AIRBORNE", velocity: [0, 4, 0] };
  emotes.command("wave");
  state.motion = { locomotion: "GROUNDED", velocity: [0, 0, 0] };
  emotes.command("wave");
  state.now += 10;
  emotes.command("wave");
  expect(state.refused).toEqual(["IN_COMBAT", "NOT_STILL", "NOT_STILL", "RATE_LIMITED"]);
  expect(state.sent).toEqual([["wave", null]]);
  state.now += EMOTE_COOLDOWN_MS;
  emotes.command("bow");
  expect(state.sent).toHaveLength(2);
});

test("a held pose already running is not started again", () => {
  const { state, emotes } = stage();
  state.emote = { kind: "sit", startAt: 9_000 };
  emotes.command("sit");
  expect(state.shown).toBeNull();
  emotes.result(1, false);
  emotes.command("wave");
  expect(state.shown).toMatchObject({ kind: "wave" });
});

test("a session change drops the pose and the cooldown", () => {
  const { state, emotes } = stage();
  emotes.command("wave");
  emotes.reset();
  expect(state.shown).toBeNull();
  emotes.command("wave");
  expect(state.refused).toEqual([]);
});
