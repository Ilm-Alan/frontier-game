// Every new captain starts with empty equipment sockets and fights unarmed.
// The suit wears the colours chosen at creation. Invalid colours are refused without creating a character.
import { afterEach, expect, test } from "bun:test";
import { AuthError } from "../../src/server/gateway/accounts";
import { PASSWORD, USERNAME } from "../../src/shared/auth";
import { EQUIPMENT_SLOTS } from "../../src/shared/gear";
import { DEFAULT_COLOURS, hexOf, SUIT_SLOTS, type SuitColours } from "../../src/shared/suit";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";

let h: Harness;
afterEach(() => h?.stop());

/** A free RGB colour per slot, different for each captain: a set no default could produce. */
const chosen = (i: number): SuitColours =>
  Object.fromEntries(SUIT_SLOTS.map((slot, k) => [slot, hexOf([(i * 40 + k * 17) % 256, (k * 53 + 90) % 256, (i * 71 + k * 29) % 256])])) as SuitColours;

test("new captains arrive with no gear, chosen suit colours, and the fists kit", async () => {
  h = await startGame();
  for (const [i, name] of ["Ada", "Bo"].entries()) {
    const { identity } = await h.register(name, { colours: chosen(i) });
    const ready = h.connect(identity).take("session_ready");
    const arrived = ready.zone!;
    expect(ready.player.colours).toEqual(chosen(i));
    const view = arrived.character;
    expect(view.weapon).toBeNull();
    expect(ready.player.weapon).toBeNull();
    expect(arrived.combat.bar).toEqual(["PUNCH"]);
    expect(arrived.combat.meters.SURGE).toBeUndefined();
    expect(Object.keys(view.equipment).sort()).toEqual([...EQUIPMENT_SLOTS].sort());
    for (const socket of EQUIPMENT_SLOTS) expect(view.equipment[socket]).toBeNull();
  }
});

test("colours that are not a full set of RGB colours are refused, and no character is made", async () => {
  h = await startGame();
  const { helmet: _, ...helmetless } = DEFAULT_COLOURS;
  for (const colours of [null, "#41464E", helmetless, { ...DEFAULT_COLOURS, crest: "#B8412" }, { ...DEFAULT_COLOURS, crest: "#b8412e" },
    { ...DEFAULT_COLOURS, body: "VERMILION" }, { ...DEFAULT_COLOURS, body: 0x41464e }, { ...DEFAULT_COLOURS, tail: "#41464E" }]) {
    const refused = h.register("Ada", { colours }).then(() => null, (error: unknown) => error);
    expect(await refused).toEqual(new AuthError("INVALID_COLOURS"));
  }
  expect(h.db.query("SELECT COUNT(*) AS n FROM characters").get()).toEqual({ n: 0 });
});

test("registration counts characters and accepts only the shared set-password bounds", async () => {
  h = await startGame();
  for (const password of ["x".repeat(PASSWORD.min - 1), "x".repeat(PASSWORD.max + 1), "🚀".repeat(PASSWORD.min - 1), "🚀".repeat(PASSWORD.max + 1)])
    expect(await h.register("Ada", { password }).then(() => null, (error: unknown) => error)).toEqual(new AuthError("INVALID_INPUT"));
  expect(h.db.query("SELECT COUNT(*) AS n FROM accounts").get()).toEqual({ n: 0 });
  await h.register("Ada", { password: "🚀".repeat(PASSWORD.min) });
  await h.register("Bo", { password: "x".repeat(PASSWORD.max) });
});

test("registration accepts only the shared username bounds; sign-in finds an older username outside them", async () => {
  h = await startGame();
  for (const username of ["abc", "x".repeat(USERNAME.max + 1), "has space", "dash-name"])
    expect(await h.register("Ada", { username }).then(() => null, (error: unknown) => error)).toEqual(new AuthError("INVALID_INPUT"));
  await h.register("Bo", { username: "abcd" });
  const { identity } = await h.register("Ada", { username: "a".repeat(USERNAME.max) });
  for (const older of ["older_captain_name_of_32_letters", "abc"]) {
    h.db.query("UPDATE accounts SET username_key = ? WHERE id = ?").run(older, identity.accountId);
    expect((await h.login(older, "password")).identity.characterId).toBe(identity.characterId);
  }
});
