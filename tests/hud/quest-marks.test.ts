import { expect, test } from "bun:test";
import { PAGE_WAIT_MS, pageTimeouts, serveFixture, takeDom } from "../harness/dom";
import { CONTENT } from "../../src/shared/content";
import { SOL } from "../../src/shared/space";
import { itemKind } from "../../src/client/hud/tooltip";
import { progressOf, QUEST_SHAPES } from "./quest-shapes";
import { LOCAL_RANGE } from "../../src/shared/protocol/entities";

pageTimeouts();

type Marks = {
  questId: string;
  surfaces: Record<string, { glyph: string; color: string; opacity: string }>;
  ready: boolean;
  contactState: string;
  lines: { text: string; done: boolean }[];
  guide: { questId: string; marker: { position: number[]; label: string } | null } | null;
};
/** An `rgb(r, g, b)` colour's saturation (0 grey to 1 vivid). */
function tone(color: string): { saturation: number } {
  const [r, g, b] = color.match(/\d+(\.\d+)?/g)!.slice(0, 3).map((v) => Number(v) / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return { saturation: max === 0 ? 0 : (max - min) / max };
}

/** Each contract the page recorded: what it showed against what the contract expects. */
type Contracts = Record<string, { actual: unknown; expected: unknown }>;
function holds(contracts: Contracts) {
  for (const [contract, { actual, expected }] of Object.entries(contracts)) expect(actual, contract).toEqual(expected);
}

// Check the cascade, not just the INCOMPLETE class: a category colour can override the grey rule.
test("quest marks stay grey on every surface until every objective is complete", async () => {
  const server = await serveFixture("tests/hud/quest-marks.fixture.ts");
  const page = await takeDom();
  try {
    await page.setViewport({ width: 1920, height: 1080, dpr: 1 });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitFor("window.questMarkFixture", PAGE_WAIT_MS);
    const measure = (questId: string, done: Record<string, number>, offer = false) =>
      page.evaluate<Marks>(`window.questMarkFixture(${JSON.stringify(questId)}, ${JSON.stringify(done)}, ${offer})`);
    const assertMarks = (marks: Marks, state: "OFFER" | "INCOMPLETE" | "READY") => {
      expect(marks.contactState).toBe(state);
      expect(Object.keys(marks.surfaces)).toEqual(["world", "map", ...state === "READY" ? ["log"] : []]);
      for (const [surface, mark] of Object.entries(marks.surfaces)) {
        expect(mark.glyph, surface).toBe(state === "OFFER" ? "!" : "?");
        // Unfinished work is warm grey on every surface; an offer or turn-in is saturated amber.
        const { saturation } = tone(mark.color);
        if (state === "INCOMPLETE") expect(saturation, `${surface}: ${state} ${mark.color}`).toBeLessThan(0.25);
        else expect(saturation, `${surface}: ${state} ${mark.color}`).toBeGreaterThan(0.4);
        expect(mark.opacity, surface).toBe("1");
      }
      const questId = marks.questId;
      if (state === "READY") {
        const station = SOL.stations.find(({ zone }) => zone === CONTENT.npcs[CONTENT.quests[questId]!.turnIn]!.zone)!;
        expect(marks.guide).toMatchObject({ questId, marker: { label: station.name } });
        // The page resolves Sol in Chrome: its orbit trigonometry may differ from Bun's in the last place.
        for (const [k, c] of marks.guide!.marker!.position.entries()) expect(c).toBeCloseTo(station.position[k]!, 6);
        // The guide only marks the way; the tracker's lines name no travel.
        expect(marks.lines.some(({ text }) => /^(Fly|Beam down) to /.test(text))).toBe(false);
        expect(marks.lines).toHaveLength(1);
        expect(marks.lines[0]!.done).toBe(false);
      }
    };
    const { single, chain, counted, report } = QUEST_SHAPES;
    assertMarks(await measure(single.id, {}, true), "OFFER");
    assertMarks(await measure(single.id, {}), "INCOMPLETE");
    const signed = await measure(single.id, progressOf(single));
    expect(signed.ready).toBe(true);
    assertMarks(signed, "READY");
    // A multi-step quest stays grey until its last step; a ready mark still requires a face-to-face ground turn-in.
    const cut = await measure(chain.id, progressOf(chain, 1));
    expect(cut.ready, "every step but the last does not finish the quest").toBe(false);
    assertMarks(cut, "INCOMPLETE");
    // The tracker shows only the step under way, never the one behind it.
    expect(cut.lines).toEqual([{ text: chain.objectives.at(-1)!.label, done: false }]);
    const opened = await measure(chain.id, progressOf(chain));
    expect(opened.ready).toBe(true);
    assertMarks(opened, "READY");
    const flown = await measure(counted.id, progressOf(counted));
    expect(flown.ready).toBe(true);
    assertMarks(flown, "READY");
    const breadcrumb = await measure(report.id, {});
    expect(breadcrumb.ready, "the report has no step: it is ready for its face-to-face turn-in once taken").toBe(true);
    assertMarks(breadcrumb, "READY");
    expect(breadcrumb.lines).toEqual([{ text: `Report to ${CONTENT.npcs[report.turnIn]!.name}`, done: false }]);
    // The reading and reward fixtures below stay on the real reactor quest, Magpie and Clear the Garden Lines: they assert those quests' own rewards and wording.
    await page.evaluate("window.stepQuestContact = window.questContactFixture()");
    const step = (fixture: string) => (options: Record<string, unknown> = {}) => page.evaluate<{
      state: string; mark: { x: number; y: number; size: number } | null; anchored: boolean; glyph: string; width: number; opacity: number; gap: number | null;
      centreOffset: number | null; distance: string | null; navigation: boolean; edge: boolean;
    }>(`window.${fixture}(${JSON.stringify(options)})`);
    const contact = step("stepQuestContact");
    for (const options of [{ offer: true }, { ready: false }, {}]) {
      const near = await contact(options);
      expect(near).toMatchObject({ anchored: true, navigation: false, edge: false, glyph: "offer" in options ? "!" : "?" });
      expect(near.width).toBe(48);
      expect(near.gap).toBe(4);
      expect(near.centreOffset).toBeCloseTo(0, 1);
    }
    expect((await contact()).state).toBe("READY");
    expect(await contact({ selected: true })).toMatchObject({ anchored: true, navigation: false, edge: false });
    const plate = LOCAL_RANGE.ground;
    for (const hidden of [{ wall: true }, { range: plate + 5 }, { drawn: false }]) {
      const guided = await contact(hidden);
      expect(guided).toMatchObject({ anchored: false, navigation: true, edge: false });
      expect(guided.distance).toBe(`${"range" in hidden ? hidden.range : 3}m`);
      expect(await contact()).toMatchObject({ anchored: true, navigation: false, edge: false });
    }
    expect(await contact({ offscreen: true })).toMatchObject({ anchored: false, navigation: false, edge: true });
    expect(await contact({ visible: false })).toMatchObject({ anchored: false, navigation: false, edge: false });
    // The plate's presence-range hysteresis (enter at the range, leave 5 m beyond) owns the handoff, including after occlusion.
    expect(await contact({ range: plate + 4 })).toMatchObject({ anchored: true, navigation: false });
    expect(await contact({ range: plate + 5 })).toMatchObject({ anchored: false, navigation: true });
    expect(await contact({ range: plate + 4 })).toMatchObject({ anchored: false, navigation: true });
    expect(await contact({ range: plate, wall: true })).toMatchObject({ anchored: false, navigation: true });
    expect(await contact({ range: plate + 4 })).toMatchObject({ anchored: true, navigation: false });
    // Mostly behind a wall's edge, the point over the head covered and one edge of the chest showing, the contact keeps its plate.
    expect(await contact({ edge: -0.05 })).toMatchObject({ anchored: true, navigation: false });
    expect(await contact({ edge: -0.5 })).toMatchObject({ anchored: false, navigation: true });
    // Out of sight the plate stands whole for its hold, fades, then gives way to the distance marker; back in sight it
    // returns at once. The target's plate stands through walls.
    expect(await contact()).toMatchObject({ anchored: true, navigation: false, opacity: 1 });
    expect(await contact({ wall: true, after: 200 })).toMatchObject({ anchored: true, navigation: false, opacity: 1 });
    const fading = await contact({ wall: true, after: 550 });
    expect(fading).toMatchObject({ anchored: true, navigation: false });
    expect(fading.opacity).toBeCloseTo(0.5, 1);
    expect(await contact({ wall: true, after: 300 })).toMatchObject({ anchored: false, navigation: true });
    expect(await contact({ after: 16 })).toMatchObject({ anchored: true, navigation: false, opacity: 1 });
    // The target's plate stands through walls and at any distance.
    expect(await contact({ selected: true, wall: true })).toMatchObject({ anchored: true, navigation: false, opacity: 1 });
    expect(await contact({ selected: true, range: LOCAL_RANGE.ground * 3 })).toMatchObject({ anchored: true, navigation: false });
    // The mark keeps its place over the head as the plate gives way to the distance marker: it only shrinks.
    for (const view of [{}, { selected: true }]) {
      const plate = (await contact(view)).mark!, marker = (await contact({ ...view, drawn: false })).mark!;
      expect(marker.x).toBeCloseTo(plate.x, 0);
      expect(marker.y).toBeCloseTo(plate.y, 0);
      expect(marker.size).toBeLessThan(plate.size);
    }
    // Someone the work is done at wears its gem on their plate where a turn-in's mark stands, and keeps that place without it.
    await page.evaluate("window.stepWork = window.questContactFixture(true)");
    const work = step("stepWork");
    const workNear = await work();
    expect(workNear).toMatchObject({ anchored: true, navigation: false, edge: false, glyph: "◆", gap: 4 });
    expect(workNear.centreOffset).toBeCloseTo(0, 1);
    const workGuided = await work({ wall: true });
    expect(workGuided).toMatchObject({ anchored: false, navigation: true, distance: "3m" });
    expect(workGuided.mark!.x).toBeCloseTo(workNear.mark!.x, 0);
    expect(workGuided.mark!.y).toBeCloseTo(workNear.mark!.y, 0);
    const reading = await page.evaluate<{
      order: string[]; trackerOrder: string[]; rows: number; rowActions: number; footActions: string[];
      soloShare: boolean; partyCount: string | null; otherCounts: number; visibleQuests: number;
      cramped: { visibleQuests: number; exceedsHost: boolean; allWithinTracker: boolean };
      sharedOffer: { speaker: string | null; quest: string | null; buttons: string[] };
      accepted: number; completed: number; closed: number; refused: string[]; contracts: Contracts;
    }>("window.questReadingFixture()");
    // New pickups and updated overflow quests rise to the top; updates to the visible five keep their place. Track and a
    // shift-click keep the selection and focus; Share offers the selected quest; a missing choice refuses completion.
    holds(reading.contracts);
    // The log is alphabetical; the tracker is newest accepted first.
    expect(reading.order).toEqual(["First Flight", "Magpie", "Open the Housing", "Paperwork"]);
    expect(reading.trackerOrder).toEqual(["Open the Housing", "Magpie", "First Flight", "Paperwork"]);
    expect(reading.rows).toBe(4);
    // Rows hold no actions: Abandon, Share and Track sit at the foot.
    expect(reading).toMatchObject({ rowActions: 0, footActions: ["Abandon", "Share", "Untrack"] });
    // Alone, Share is greyed; a party member on the quest counts on its row only.
    expect(reading).toMatchObject({ soloShare: true, partyCount: "[1]", otherCounts: 1 });
    expect(reading.visibleQuests).toBe(4);
    expect(reading.cramped).toEqual({ visibleQuests: 4, exceedsHost: true, allWithinTracker: true });
    // An acknowledgment alone does not close; quest state must arrive too. Missing choice refuses completion.
    // A shared offer adds one accept (F) and one close (Decline).
    expect(reading).toMatchObject({ accepted: 2, completed: 1, closed: 2, refused: ["CHOICE_REQUIRED", "CHOICE_REQUIRED"] });
    // A party member's shared offer speaks as them and is answered like a found item's: Decline or Accept.
    expect(reading.sharedOffer).toEqual({ speaker: "Ember", quest: CONTENT.quests.STRAYS!.name, buttons: ["Decline", "Accept"] });

    type Rewards = { earnings: string[]; choose: string | null;
      rows: { name: string; tone: string | null; line: string | null; icon: boolean; coin: boolean; choice: boolean }[] };
    type Log = Rewards & { past: string[]; steps: { text: string; done: boolean }[]; pastSmaller: boolean };
    type Objectives = { lines: { text: string; done: boolean }[]; action: string | null };
    const rewards = await page.evaluate<{
      offer: Rewards; offerColumns: boolean; offerHover: string | null; turnIn: Rewards & { radios: number }; credits: Rewards;
      logged: Log; loggedColumns: boolean; loggedSteps: Log; loggedMany: Log;
      magpieOffer: Objectives; magpieActive: Objectives; reactorOffer: Objectives;
      abandon: { open: boolean; plain: boolean; danger: boolean; text: string; dx: number; dy: number };
    }>("window.questRewardFixture()");
    //XP and credits are two value tokens; every other reward is a row of an icon, its name in its
    // rarity's colour and one brief line of what kind of thing it is, the same on an offer, a turn-in and in the log.
    const choiceQuest = CONTENT.quests.CLEAR_THE_GARDEN_LINES!;
    expect(rewards.offer.earnings).toEqual([`${choiceQuest.rewards.xp!.toLocaleString("en-US")} XP`, `${choiceQuest.rewards.credits!.toLocaleString("en-US")} CREDITS`]);
    expect(rewards.offer.rows.map(({ name }) => name)).toEqual(choiceQuest.rewards.choice!.map((id) => CONTENT.items[id]!.name));
    for (const [index, row] of rewards.offer.rows.entries()) {
      const item = CONTENT.items[choiceQuest.rewards.choice![index]!]!;
      expect(row).toMatchObject({ icon: true, choice: true, tone: "rarity" in item ? item.rarity.toLowerCase() : "common" });
      expect(row.line).toBe(itemKind(item.id));
    }
    expect(rewards.offerHover).toBe(choiceQuest.rewards.choice![0]!);
    expect(rewards.turnIn.rows).toEqual(rewards.offer.rows);
    expect(rewards.turnIn.radios).toBe(choiceQuest.rewards.choice!.length);
    expect(rewards.logged.rows).toEqual(rewards.offer.rows);
    expect(rewards.logged.earnings).toEqual(rewards.offer.earnings);
    expect(rewards.offerColumns).toBe(true);
    expect(rewards.loggedColumns).toBe(true);
    // Unlock rewards are guaranteed: a fixed unlock is a plain row, never a choice.
    expect(rewards.credits.choose).toBeNull();
    expect(rewards.credits.rows).toMatchObject([{ name: CONTENT.ships.POSTMASTER!.name, line: CONTENT.ships.POSTMASTER!.modelName, choice: false, coin: false }]);
    // The log: finished steps as short ticked lines, then every objective of the current step; no later step.
    const reactor = CONTENT.quests.HEART_OF_THE_STATION!;
    const label = (id: string) => reactor.objectives.find((objective) => objective.id === id)!.label;
    const firstStep = ["HOIST_DOWN", "PUMP_NW", "PUMP_NE", "PUMP_SW", "PUMP_SE"].map(label);
    expect(rewards.logged.past).toEqual([]);
    expect(rewards.logged.steps).toEqual(choiceQuest.objectives.map(({ label: text, count }) => ({ text: count > 1 ? `${text}: 0/${count}` : text, done: false })));
    expect(rewards.loggedSteps.past).toEqual(firstStep);
    expect(rewards.loggedSteps.steps).toEqual([{ text: label("CORE"), done: false }]);
    expect(rewards.loggedSteps.pastSmaller).toBe(true);
    // Offers and active dialogs retain the named fight.
    const magpie = CONTENT.quests.MAGPIE!;
    expect(rewards.magpieOffer.lines).toEqual(magpie.objectives.map(objective => ({
      text: objective.count > 1 ? `${objective.label}: 0/${objective.count}` : objective.label, done: false,
    })));
    expect(rewards.magpieActive.lines).toEqual(rewards.magpieOffer.lines);
    expect(rewards.magpieActive.action).toBeNull();
    expect(rewards.loggedMany.past).toEqual([]);
    expect(rewards.reactorOffer.lines).toEqual(firstStep.map(text => ({ text, done: false })));
    // Abandoning asks at once, centred on the screen like destroying an item, even after the log rebuilds.
    expect(rewards.abandon.open).toBe(true);
    // Abandon is an ordinary foot button; only the confirm step wears the danger colour.
    expect(rewards.abandon).toMatchObject({ plain: true, danger: true });
    expect(rewards.abandon.text).toContain(CONTENT.quests.MAGPIE!.name);
    expect(rewards.abandon.dx).toBeLessThan(2);
    expect(rewards.abandon.dy).toBeLessThan(2);
    holds(await page.evaluate<Contracts>("window.questSelectionFixture()"));
    holds(await page.evaluate<Contracts>("window.questHudFixture()"));
    const roles = await page.evaluate<Record<"quest" | "worldPing" | "mapPing" | "elite",
      { drawing: string; paints: string[] }>>("window.guidanceRolesFixture()");
    expect(roles.mapPing).toEqual(roles.worldPing);
    // Identity must survive without colour: party signals and an elite enemy's star are not quest gems.
    expect(new Set([roles.quest, roles.worldPing, roles.elite].map(mark => mark.drawing)).size).toBe(3);
    expect(page.problems).toEqual([]);
  } finally {
    await page.close();
    server.stop(true);
  }
});
