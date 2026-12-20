import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { CONTENT } from "../../src/shared/content";
import { registeredCopy } from "../../src/shared/copy";
import { helmBlockText, helmNotice, PARTY, raceRefusal, refusalText, REFUSALS, seatRefusal, SURFACE_DIFFERENCES, TRADE, TRAVEL_TEXT, travelRefusal, warpRefusal, type RefusalKey } from "../../src/shared/refusals";
import { scanLiterals } from "../harness/literals";

/** A surface's answer for a reason, or null where it does not answer that reason (it gives its own fallback). */
const SURFACES: Record<string, (reason: string) => string | null> = {
  helm: reason => helmNotice(reason) === helmNotice(undefined) ? null : helmNotice(reason),
  "helm seat": reason => Object.hasOwn(seatTable, reason) ? seatRefusal(reason) : null,
  race: reason => raceRefusal(reason, "start") === raceRefusal(undefined, "start") ? null : raceRefusal(reason, "start"),
  warp: reason => warpRefusal(reason) === warpRefusal("NO_SUCH_REASON") ? null : warpRefusal(reason),
  travel: reason => Object.hasOwn(TRAVEL_TEXT, reason) && reason !== "FALLBACK" ? travelRefusal(reason) : null,
  trade: reason => Object.hasOwn(TRADE, reason) ? TRADE[reason as keyof typeof TRADE] as string : null,
};
// The helm seat's reasons: the ones it words itself and the one it shares.
const seatTable: Record<string, true> = { HELM_TAKEN: true, OUT_OF_RANGE: true, NOT_AT_HELM: true };

describe("the one refusals table", () => {
  test("a surface words a reason as the ground does unless SURFACE_DIFFERENCES lists it", () => {
    const listed = new Set(SURFACE_DIFFERENCES.map(([surface, reason]) => `${surface}|${reason}`));
    const unlisted: string[] = [];
    for (const [surface, answer] of Object.entries(SURFACES)) for (const reason of Object.keys(REFUSALS) as RefusalKey[]) {
      const words = answer(reason);
      if (words !== null && words !== REFUSALS[reason] && !listed.has(`${surface}|${reason}`)) unlisted.push(`${surface} ${reason}: "${words}" for "${REFUSALS[reason]}"`);
    }
    // The helm tip words a fire block, not a reason: its keys are the ground's.
    const blocks = { OUT_OF_RANGE: "OUT_OF_RANGE", OFF_CONE: "NOT_FACING", NO_LINE_OF_SIGHT: "NO_LINE_OF_SIGHT" } as const;
    for (const [block, reason] of Object.entries(blocks) as [keyof typeof blocks, RefusalKey][]) {
      if (helmBlockText(block) !== REFUSALS[reason] && !listed.has(`helm tip|${reason}`)) unlisted.push(`helm tip ${reason}: "${helmBlockText(block)}"`);
    }
    for (const [reason, words] of Object.entries(PARTY)) {
      const said = words.text("Ember");
      if (said !== REFUSALS[reason as RefusalKey] && !listed.has(`party|${reason}`)) unlisted.push(`party ${reason}: "${said}"`);
    }
    expect(unlisted).toEqual([]);
  });

  test("every listed difference really differs from the ground's words", () => {
    for (const [surface, reason, words, ground] of SURFACE_DIFFERENCES) expect(words, `${surface} ${reason}`).not.toBe(ground);
  });

  test("the transporter answers a busy captain in the ground's words", () => {
    expect(travelRefusal("BUSY")).toBe(refusalText("BUSY"));
  });

  test("a reason a surface does not answer reads as that surface's own fallback, never as another reason", () => {
    const [helm, start, leave, travel, warp] = [helmNotice(undefined), raceRefusal(undefined, "start"), raceRefusal(undefined, "leave"), travelRefusal(undefined), warpRefusal("NO_SUCH_REASON")];
    expect(new Set([helm, start, leave, travel, warp]).size).toBe(5);
    expect([helmNotice("NO_SUCH_REASON"), raceRefusal("NO_SUCH_REASON", "start"), travelRefusal("NO_SUCH_REASON")]).toEqual([helm, start, travel]);
    expect(refusalText("NO_SUCH_REASON")).toBe(REFUSALS.INVALID);
  });

  test("the ground refines a reason by the act, and names the resource it lacks", () => {
    expect(refusalText("IN_COMBAT", "EQUIP")).not.toBe(refusalText("IN_COMBAT"));
    expect(refusalText("IN_COMBAT", "CAST")).toBe(REFUSALS.IN_COMBAT);
    for (const resource of Object.values(CONTENT.resources)) expect(refusalText(`NOT_ENOUGH_${resource.id}`)).toContain(resource.name);
  });

  test("no source file writes a refusal's words as a literal outside the tables, with or without a closing stop", async () => {
    const plain = (text: string) => text.replace(/[.…!]+$/, "");
    const words = new Set(registeredCopy().filter(line => line.source.endsWith("refusals") || line.source === "refusals by act").map(line => plain(line.text)).filter(text => text.includes(" ")));
    const found: string[] = [];
    for (const file of new Glob("src/**/*.ts").scanSync(".")) {
      if (file === "src/shared/refusals.ts") continue;
      for (const literal of scanLiterals(await Bun.file(file).text())) if (!literal.template && words.has(plain(literal.text))) found.push(`${file}:${literal.line} ${literal.text}`);
    }
    expect(found).toEqual([]);
  });
});
