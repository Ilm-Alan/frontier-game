import { describe, expect, test } from "bun:test";
import { actWeight, sampleTrack, STORIES } from "../../src/shared/crew-stories";

describe("the gardener's route", () => {
  test("the gardener walks around the parked irrigator between planters", () => {
    const story = STORIES.find(({ id }) => id === "garden")!, member = story.members[0]!, bot = story.props[0]!;
    const [start, end] = bot.acts.find(([, , act]) => act === "cheer")!;
    for (let frame = 0; frame < start * 60; frame++) {
      const t = frame / 60, person = sampleTrack(member.track, t, story.period), machine = sampleTrack(bot.track, t, story.period);
      expect(Math.hypot(person.at[0] - machine.at[0], person.at[2] - machine.at[2]), `parked bot at ${t}s`).toBeGreaterThan(0.7);
    }
    // Picking up and carrying intentionally close the gap; after it is parked again, the return walk must clear it.
    for (let frame = Math.ceil(end * 60); frame < story.period * 60; frame++) {
      const t = frame / 60, person = sampleTrack(member.track, t, story.period), machine = sampleTrack(bot.track, t, story.period);
      if (machine.lift > 0 || actWeight(member.acts, "hold", t, story.period) > 0 || Math.hypot(...person.velocity) < 0.05) continue;
      expect(Math.hypot(person.at[0] - machine.at[0], person.at[2] - machine.at[2]), `return walk at ${t}s`).toBeGreaterThan(0.7);
    }
  });
});
