import { expect, test } from "bun:test";
import { PAGE_WAIT_MS, pageTimeouts, serveFixture, takeDom } from "../harness/dom";

pageTimeouts();

type OfferState = {
  open: boolean; visible: boolean; sections: string[];
  itemIcon: boolean; npcPortrait: boolean; accept: string; disabled: boolean; logged: boolean; held: boolean;
  commands: { ack: number; op: string; d: unknown }[]; feedback: string[]; cues: string[];
};

test("found quest items offer, accept and refuse through the real HUD everywhere", async () => {
  const server = await serveFixture("tests/hud/quest-starter.fixture.ts");
  const page = await takeDom();
  try {
    await page.setViewport({ width: 1440, height: 900, dpr: 1 });
    const mounted = async (scene = "ZONE", state = "available") => {
      await page.goto(`http://127.0.0.1:${server.port}/`);
      await page.waitFor("window.mountStarter", PAGE_WAIT_MS);
      await page.evaluate(`window.starter = window.mountStarter(${JSON.stringify(scene)}, ${JSON.stringify(state)})`);
    };
    const read = () => page.evaluate<OfferState>("window.starter.read()");
    for (const scene of ["ZONE", "INTERIOR", "HELM"]) {
      await mounted(scene);
      await page.evaluate("window.starter.use(); window.starter.frame()");
      const offer = await read();
      expect(offer).toMatchObject({ open: true, visible: true, itemIcon: true, npcPortrait: false, disabled: false, held: true });
      expect(offer.sections).toEqual(["Briefing", "Objectives", "Rewards"]);
      expect(offer.commands).toEqual([]);
      // Accept answers at the press: the quest is in the log and the offer closed before the server has said anything.
      await page.evaluate("window.starter.accept(); window.starter.accept()");
      const pressed = await read();
      expect(pressed.commands).toHaveLength(1);
      expect(pressed.commands[0]).toMatchObject({ op: "quest_accept", d: { questId: "FIXTURE_FOUND_QUEST" } });
      expect(pressed).toMatchObject({ open: false, logged: true, held: false });
      expect(pressed.cues.filter(cue => cue === "quest_accept")).toHaveLength(1);
      // A refusal takes the guess back and puts the offer where it was, to read the refusal and try again.
      await page.evaluate("window.starter.ack(true)");
      const rejected = await read();
      expect(rejected).toMatchObject({ open: true, logged: false, held: true, disabled: false, accept: "Accept" });
      expect(rejected.feedback).toHaveLength(1);
      // The server sends the quest's state, then the result.
      await page.evaluate("window.starter.accept(); window.starter.active(); window.starter.ack()");
      const accepted = await read();
      expect(accepted).toMatchObject({ open: false, logged: true, held: false });
      expect(accepted.commands.map(command => command.op)).toEqual(["quest_accept", "quest_accept"]);
      expect(accepted.cues.filter(cue => cue === "quest_accept")).toHaveLength(2);
    }
    for (const state of ["active", "done", "prerequisite"]) {
      await mounted("HELM", state);
      await page.evaluate("window.starter.use()");
      const unavailable = await read();
      expect(unavailable.open).toBe(false);
      expect(unavailable.commands).toEqual([]);
      expect(unavailable.feedback).toHaveLength(1);
    }
    await mounted();
    const tips = await page.evaluate<string[][]>("window.starter.tips()");
    expect(tips[0]).toContain("Begins a quest");
    expect(tips[1]).not.toContain("Begins a quest");
    expect(tips[2]).not.toContain("Begins a quest");
    expect(await page.evaluate("window.starter.offers()")).toEqual({ entries: [], marks: [] });
    await page.evaluate("window.starter.bar(); window.starter.accept()");
    expect(await read()).toMatchObject({ open: false, logged: true });
    await page.evaluate("window.starter.active(); window.starter.ack()");
    expect(await read()).toMatchObject({ open: false, logged: true });
    await mounted();
    await page.evaluate("window.starter.use(); window.starter.close()");
    expect(await read()).toMatchObject({ open: false, commands: [] });
    await page.evaluate("window.starter.use(); window.starter.windows()");
    expect(await read()).toMatchObject({ open: false, commands: [] });
    await mounted();
    await page.evaluate("window.starter.use(); window.starter.escape()");
    expect(await read()).toMatchObject({ open: false, commands: [] });
    // A beam out of a zone keeps the ground HUD up until the scene itself changes behind the cover.
    for (const stage of ["shard", "session"]) {
      await mounted();
      const before = await page.evaluate<Record<string, boolean>>("window.starter.look()");
      expect(before).toMatchObject({ bar: true, xp: true, frame: true });
      await page.evaluate(`window.starter.leave(${JSON.stringify(stage)})`);
      expect(await page.evaluate("window.starter.look()")).toEqual(before);
    }
  } finally {
    await page.close();
    server.stop(true);
  }
});
