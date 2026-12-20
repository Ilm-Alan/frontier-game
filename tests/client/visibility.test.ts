import { expect, test } from "bun:test";
import { conversationHidesPrompt, helmHudShown, helmTargetShown, tutorialCover } from "../../src/client/visibility";

test("the tutorial holds its cues between places, hides them under the black or off the game, and a region's own handover keeps the view", () => {
  const game = { inSession: true, shellHidden: false, dark: false, faded: false, beaming: false, applying: false, transferring: false, continuingRegion: false };
  expect(tutorialCover(game)).toBe(null);
  for (const between of [{ faded: true }, { beaming: true }, { applying: true }, { transferring: true }])
    expect(tutorialCover({ ...game, ...between })).toBe("HOLD");
  for (const gone of [{ inSession: false }, { shellHidden: true }, { dark: true, faded: true }, { dark: true, beaming: true }])
    expect(tutorialCover({ ...game, ...gone })).toBe("HIDE");
  expect(tutorialCover({ ...game, transferring: true, continuingRegion: true })).toBe(null);
});

test("the helm's HUD shows at the helm, its target frame not on a disabled ship, and a conversation hides the prompt for the one it is with", () => {
  expect([helmHudShown(true, true), helmHudShown(false, true), helmHudShown(true, false)]).toEqual([true, false, false]);
  expect([helmTargetShown(true, true, false), helmTargetShown(true, true, true)]).toEqual([true, false]);
  expect([conversationHidesPrompt(false, undefined, "A"), conversationHidesPrompt(false, "A", "A"), conversationHidesPrompt(false, "A", "B"), conversationHidesPrompt(true, undefined, undefined)]).toEqual([false, true, false, true]);
});
