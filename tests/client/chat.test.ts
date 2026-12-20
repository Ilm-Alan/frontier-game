import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Server } from "bun";
import { keyFor, type Page } from "../../tools/lib/cdp";
import { PAGE_WAIT_MS, pageTimeouts, serveFixture, takeDom } from "../harness/dom";

pageTimeouts();

let page: Page;
let server: Server<undefined> | undefined;

beforeAll(async () => {
  server = await serveFixture("tests/client/chat.fixture.ts");
  page = await takeDom();
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.waitFor('document.body.dataset.chatReady === "true"', PAGE_WAIT_MS);
});

afterAll(async () => {
  try { await page?.close(); }
  finally { server?.stop(true); }
});

const key = async (code: string) => {
  const { key, keyCode, text } = keyFor(code);
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", code, key, windowsVirtualKeyCode: keyCode, text });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", code, key, windowsVirtualKeyCode: keyCode });
};
const state = () => page.evaluate<{ focused: boolean; visible: boolean; value: string; channel: string; hint: string }>(`(() => {
  const input = document.querySelector("#chat-input");
  const form = document.querySelector("#chat-form");
  const rect = input.getBoundingClientRect();
  const style = getComputedStyle(input);
  return {
    focused: document.activeElement === input,
    visible: rect.width > 0 && rect.height > 0 && form.getBoundingClientRect().height > 0
      && style.visibility === "visible" && style.display !== "none",
    value: input.value,
    channel: document.querySelector("#chat-panel").dataset.channel,
    hint: input.placeholder + (document.querySelector("#chat-form").textContent ?? "").trim(),
  };
})()`);

test("The entry row is hidden at rest and opens on Enter or a click in the panel; Enter sends and closes, Escape closes", async () => {
  expect(await state()).toEqual({ focused: false, visible: false, value: "", channel: "LOCAL", hint: "" });
  expect(await page.evaluate<number>(`document.querySelectorAll("#chat-form button").length`)).toBe(0);
  const geometry = () => page.evaluate(`(() => {
    const bounds = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
    return { panel: bounds('#chat-panel'), history: bounds('#chat-messages'), entry: bounds('.chat-entry') };
  })()`);
  const idle = await geometry();
  await key("Enter");
  expect(await state()).toEqual({ focused: true, visible: true, value: "", channel: "LOCAL", hint: "" });
  expect(await geometry()).toEqual(idle);
  await page.send("Input.insertText", { text: "Keyboard draft" });
  expect((await state()).value).toBe("Keyboard draft");

  // Escape drops the draft and closes the row before exercising the independent pointer route.
  await key("Escape");
  expect(await state()).toEqual({ focused: false, visible: false, value: "", channel: "LOCAL", hint: "" });
  expect(await geometry()).toEqual(idle);
  const point = await page.evaluate<{ x: number; y: number }>(`(() => {
    const rect = document.querySelector("#chat-messages li").getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);
  // Real pointer events matter: focus lets long history lines wrap, which can move the line between down and up.
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  expect(await state()).toEqual({ focused: true, visible: true, value: "", channel: "LOCAL", hint: "" });
  await page.send("Input.insertText", { text: "Pointer draft" });
  expect((await state()).value).toBe("Pointer draft");
  await key("Escape");
  expect((await state()).visible).toBe(false);
  expect(page.problems).toEqual([]);
});

test("/ opens the line with a slash begun; a click away from Comms drops the unsent line, a click inside keeps it", async () => {
  const click = async (point: { x: number; y: number }) => {
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  };
  await key("Slash");
  expect(await state()).toEqual({ focused: true, visible: true, value: "/", channel: "LOCAL", hint: "" });
  await page.send("Input.insertText", { text: "help" });
  await click(await page.evaluate<{ x: number; y: number }>(`(() => {
    const rect = document.querySelector("#chat-messages li").getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`));
  expect(await state()).toMatchObject({ focused: true, value: "/help" });
  await click(await page.evaluate<{ x: number; y: number }>(`({ x: innerWidth / 2, y: innerHeight / 2 })`));
  expect(await state()).toEqual({ focused: false, visible: false, value: "", channel: "LOCAL", hint: "" });
  expect(page.problems).toEqual([]);
});

test("/s and /g choose the channel the next lines go to; /p needs a party", async () => {
  await key("Enter");
  // A channel command and a space switch at once, leaving the input empty for the line.
  await page.send("Input.insertText", { text: "/g " });
  expect(await state()).toEqual({ focused: true, visible: true, value: "", channel: "GLOBAL", hint: "" });
  await page.send("Input.insertText", { text: "anyone flying tonight" });
  await key("Enter");
  // The channel stays chosen for the next line.
  await key("Enter");
  expect((await state()).channel).toBe("GLOBAL");
  await page.send("Input.insertText", { text: "still out here" });
  await key("Enter");
  await key("Enter");
  await page.send("Input.insertText", { text: "/s " });
  await page.send("Input.insertText", { text: "over here" });
  await key("Enter");
  // Without a party, /p switches nothing and says so.
  await key("Enter");
  await page.send("Input.insertText", { text: "/p" });
  await key("Enter");
  expect((await state()).channel).toBe("LOCAL");
  await key("Escape");
  expect(await page.evaluate<unknown[]>("window.chatSent.splice(0)")).toEqual([
    { channel: "GLOBAL", message: "anyone flying tonight" },
    { channel: "GLOBAL", message: "still out here" },
    { channel: "LOCAL", message: "over here" },
  ]);
  expect(page.problems).toEqual([]);
});

test("Friends lists friends only: Add Friend opens its own popup, Remove Friend needs a selection, a row's menu is Whisper and Invite to Party", async () => {
  await page.evaluate(`window.chatSocial.sync({friends:[{id:"BO",name:"Bo",level:1,online:true,shard:{kind:"SYSTEM",id:"SOL",region:"EARTH"}}], incoming:[{id:"CY",name:"Cy",expiresAt:Date.now()+60000}]}); window.chatSocial.toggle(true);`);
  expect(await page.evaluate<{ name: string; online: boolean; location: string; rows: number }>(`(() => { const row = document.querySelector(".friends-list li"); return { name: row.querySelector("span").textContent, online: row.hasAttribute("data-online"), location: row.querySelector("small").textContent, rows: document.querySelectorAll(".friends-list li").length }; })()`))
    .toMatchObject({ name: "Bo", online: true, location: expect.stringContaining("Earth"), rows: 1 });
  // The bar holds the two actions; Remove Friend waits for a selected friend.
  const bar = `Array.from(document.querySelectorAll("#social-panel .social-actions > button"), b => b.textContent + (b.disabled ? " (off)" : ""))`;
  expect(await page.evaluate<string[]>(bar)).toEqual(["Add Friend", "Remove Friend (off)"]);
  // Add Friend: a popup window with a name field; Escape closes it and Enter sends.
  expect(await page.evaluate<boolean>(`!window.chatSocial.popupOpen`)).toBe(true);
  await page.evaluate(`document.querySelector("#social-panel .social-add").click();`);
  expect(await page.evaluate<boolean>(`window.chatSocial.popupOpen && document.activeElement === document.querySelector("#friend-add-panel input")`)).toBe(true);
  await key("Escape");
  expect(await page.evaluate<boolean>(`!window.chatSocial.popupOpen`)).toBe(true);
  await page.evaluate(`document.querySelector("#social-panel .social-add").click();`);
  await page.send("Input.insertText", { text: "Dee" });
  await key("Enter");
  expect(await page.evaluate<boolean>(`!window.chatSocial.popupOpen`)).toBe(true);
  expect(await page.evaluate<unknown[]>("window.socialSent.splice(0)")).toEqual([{ op: "friend_request", d: { name: "Dee" } }]);
  // Selecting the friend enables Remove Friend.
  await page.evaluate(`document.querySelector('.friends-list [data-id="BO"]').click();`);
  expect(await page.evaluate<string[]>(bar)).toEqual(["Add Friend", "Remove Friend"]);
  await page.evaluate(`Array.from(document.querySelectorAll("#social-panel .social-actions button")).find(b => b.textContent === "Remove Friend").click();`);
  expect(await page.evaluate<unknown[]>("window.socialSent.splice(0)")).toEqual([{ op: "friend_remove", d: { targetId: "BO" } }]);
  // A right click on the row opens the shared menu with only those two entries.
  await page.evaluate(`document.querySelector('.friends-list [data-id="BO"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 30 }));`);
  expect(await page.evaluate<string[]>(`Array.from(document.querySelectorAll(".party-menu:not([hidden]) .party-menu-item"), b => b.textContent)`)).toEqual(["Whisper", "Invite to Party"]);
  await page.evaluate(`Array.from(document.querySelectorAll(".party-menu-item")).find(b => b.textContent === "Invite to Party").click(); window.chatSocial.toggle(false);`);
  expect(await page.evaluate<unknown[]>("window.socialSent.splice(0)")).toEqual([{ op: "party_invite", d: { targetId: "BO" } }]);
  expect(page.problems).toEqual([]);
});

test("A friend request is a card that can be accepted or declined, and goes when it lapses", async () => {
  const card = `(() => { const prompt = document.querySelector(".party-prompt"); return prompt.hidden ? null : { kicker: prompt.querySelector(".party-prompt-kicker").textContent, from: prompt.querySelector(".party-prompt-name").textContent, buttons: Array.from(prompt.querySelectorAll("button"), b => b.textContent) }; })()`;
  await page.evaluate(`window.socialSent.splice(0); window.chatParty.friends({ friends: [], incoming: [{ id: "CY", name: "Cy", expiresAt: performance.now() + 60000 }, { id: "DEE", name: "Dee", expiresAt: performance.now() + 60000 }] });`);
  expect(await page.evaluate(card)).toEqual({ kicker: "Friend Request", from: "Cy", buttons: ["Decline", "Accept"] });
  await page.evaluate(`Array.from(document.querySelectorAll(".party-prompt button")).find(b => b.textContent === "Accept").click();`);
  // One card at a time: the next request follows the answered one.
  expect(await page.evaluate(card)).toMatchObject({ from: "Dee" });
  await page.evaluate(`Array.from(document.querySelectorAll(".party-prompt button")).find(b => b.textContent === "Decline").click();`);
  expect(await page.evaluate(card)).toBeNull();
  expect(await page.evaluate<unknown[]>("window.socialSent.splice(0)")).toEqual([
    { op: "friend_accept", d: { targetId: "CY" } }, { op: "friend_decline", d: { targetId: "DEE" } },
  ]);
  // A request past its time shows no card.
  await page.evaluate(`window.chatParty.friends({ friends: [], incoming: [{ id: "EVE", name: "Eve", expiresAt: performance.now() - 1 }] });`);
  expect(await page.evaluate(card)).toBeNull();
  await page.evaluate("window.chatParty.clear()");
  expect(page.problems).toEqual([]);
});

test("A player's menu lists its entries in one order, and a leader's own menu disbands", async () => {
  await page.evaluate(`window.socialSent.splice(0);
    window.chatParty.sync({ partyId: "P", leaderId: "SELF", invitations: [], members: [
      { id: "SELF", name: "Me", level: 1, online: true, shard: null }, { id: "BO", name: "Bo", level: 1, online: true, shard: null }] });
    window.chatParty.friends({ friends: [{ id: "BO", name: "Bo", level: 1, online: true, shard: null }], incoming: [] });`);
  const items = (id: string, name: string) => page.evaluate<string[]>(`window.chatParty.menu(${JSON.stringify(id)}, ${JSON.stringify(name)}, { x: 10, y: 10 });
    Array.from(document.querySelectorAll(".party-menu:not([hidden]) .party-menu-item"), b => b.textContent)`);
  expect(await items("SELF", "Me")).toEqual(["Leave Party", "Disband Party"]);
  expect(await items("BO", "Bo")).toEqual(["Whisper", "Remove Friend", "Mute", "Promote to Leader", "Remove from Party"]);
  expect(await items("EVE", "Eve")).toEqual(["Whisper", "Invite to Party", "Add Friend", "Mute"]);
  await page.evaluate(`window.chatParty.mutes([{ id: "EVE", name: "Eve" }]);`);
  expect(await items("EVE", "Eve")).toEqual(["Whisper", "Invite to Party", "Add Friend", "Unmute"]);
  await page.evaluate(`Array.from(document.querySelectorAll(".party-menu .party-menu-item")).find(b => b.textContent === "Add Friend").click();
    window.chatParty.command("disband", "");`);
  expect(await page.evaluate<unknown[]>("window.socialSent.splice(0)")).toEqual([
    { op: "friend_request", d: { name: "Eve" } }, { op: "party_disband", d: {} },
  ]);
  // A member who doesn't lead may leave but not disband.
  await page.evaluate(`window.chatParty.sync({ partyId: "P", leaderId: "BO", invitations: [], members: [
    { id: "BO", name: "Bo", level: 1, online: true, shard: null }, { id: "SELF", name: "Me", level: 1, online: true, shard: null }] });`);
  expect(await items("SELF", "Me")).toEqual(["Leave Party"]);
  await page.evaluate("window.chatParty.clear()");
  expect(page.problems).toEqual([]);
});

test("Whisper in a player's menu opens the chat addressed to them", async () => {
  await page.evaluate(`window.chatParty.menu("EVE", "Eve", { x: 10, y: 10 });
    Array.from(document.querySelectorAll(".party-menu .party-menu-item")).find(b => b.textContent === "Whisper").click();`);
  expect(await page.evaluate<{ value: string; focused: boolean }>(`(() => { const input = document.querySelector("#chat-input"); return { value: input.value, focused: document.activeElement === input }; })()`))
    .toEqual({ value: "/w Eve ", focused: true });
  await key("Escape");
  expect(page.problems).toEqual([]);
});

test("Every social action is said in Comms once the gateway applies it, and a refusal is said in its own words", async () => {
  const last = () => page.evaluate<string>(`Array.from(document.querySelectorAll("#chat-panel li.system")).at(-1).textContent`);
  const lines = () => page.evaluate<number>(`document.querySelectorAll("#chat-panel li.system").length`);
  const sent = () => page.evaluate<number>("window.socialSent.length");
  const answer = (seq: number, refusal: string | null) => page.evaluate<boolean>(`window.chatParty.result(${seq}, ${JSON.stringify(refusal)})`);
  const pick = (label: string) => page.evaluate<number>(`Array.from(document.querySelectorAll(".party-menu .party-menu-item")).find(b => b.textContent === ${JSON.stringify(label)}).click(); window.socialSent.length`);
  const menu = (id: string, name: string) => page.evaluate(`window.chatParty.menu(${JSON.stringify(id)}, ${JSON.stringify(name)}, { x: 10, y: 10 })`);
  await page.evaluate(`window.socialSent.splice(0);
    window.chatParty.sync({ partyId: "P", leaderId: "SELF", invitations: [], members: [
      { id: "SELF", name: "Me", level: 1, online: true, shard: null }, { id: "BO", name: "Bo", level: 1, online: true, shard: null }] });
    window.chatParty.friends({ friends: [{ id: "BO", name: "Bo", level: 1, online: true, shard: null }], incoming: [] });`);
  // What the list already shows is said at once and never sent.
  await page.evaluate(`window.chatParty.requestFriend("BO")`);
  expect(await last()).toBe("Bo is already your friend.");
  expect(await sent()).toBe(0);
  // Nothing is said on the press; the line follows the applied result.
  const before = await lines();
  const asked = await page.evaluate<number>(`window.chatParty.requestFriend("Eve"); window.socialSent.length`);
  expect(await lines()).toBe(before);
  expect(await answer(asked, null)).toBe(false);
  expect(await last()).toBe("Friend request sent to Eve.");
  // Captains asking each other are friends when the answer arrives.
  const crossed = await page.evaluate<number>(`window.chatParty.requestFriend("Cy"); window.socialSent.length`);
  await page.evaluate(`window.chatParty.friends({ friends: [{ id: "CY", name: "Cy", level: 1, online: true, shard: null }], incoming: [] });`);
  await answer(crossed, null);
  expect(await last()).toBe("Cy is now your friend.");
  await page.evaluate(`window.chatParty.friends({ friends: [{ id: "BO", name: "Bo", level: 1, online: true, shard: null }], incoming: [] });`);
  // The menu's actions, each said once applied.
  await menu("BO", "Bo");
  await answer(await pick("Remove Friend"), null);
  expect(await last()).toBe("Bo removed from friends.");
  await menu("BO", "Bo");
  await answer(await pick("Mute"), null);
  expect(await last()).toBe("Bo muted.");
  await page.evaluate(`window.chatParty.mutes([{ id: "BO", name: "Bo" }]);`);
  await menu("BO", "Bo");
  await answer(await pick("Unmute"), null);
  expect(await last()).toBe("Bo unmuted.");
  await menu("BO", "Bo");
  await answer(await pick("Promote to Leader"), null);
  expect(await last()).toBe("Bo promoted to party leader.");
  await menu("BO", "Bo");
  await answer(await pick("Remove from Party"), null);
  expect(await last()).toBe("Bo removed from the party.");
  await page.evaluate("window.chatParty.sync({ partyId: null, leaderId: null, invitations: [], members: [] })");
  await menu("FAY", "Fay");
  await answer(await pick("Invite to Party"), null);
  expect(await last()).toBe("Party invite sent to Fay.");
  // A refused press says nothing of success: the shell's shared words are the shell's to say.
  await menu("GUS", "Gus");
  const refused = await lines();
  expect(await answer(await pick("Add Friend"), "FRIENDS_FULL")).toBe(false);
  expect(await lines()).toBe(refused);
  const named = await page.evaluate<number>(`window.chatParty.requestFriend("Zed"); window.socialSent.length`);
  expect(await answer(named, "NO_SUCH_CAPTAIN")).toBe(true);
  expect(await last()).toBe("No captain named Zed.");
  // An answer to anything not sent here is the shell's to say.
  expect(await answer(99, "NO_SUCH_CAPTAIN")).toBe(false);
  await page.evaluate("window.chatParty.clear()");
  expect(page.problems).toEqual([]);
});

test("a left click on a party frame selects that captain as a friendly target; a right click opens their menu instead", async () => {
  await page.evaluate(`(() => {
    window.chatParty.sync({ partyId: "p", leaderId: "SELF", invitations: [], members: [
      { id: "SELF", name: "Ada", level: 3, online: true, shard: null },
      { id: "BO", name: "Bo", level: 3, online: true, shard: null }] });
    window.chatLayout();
  })()`);
  const at = await page.evaluate<{ x: number; y: number }>(`(() => {
    const r = document.querySelector('.party-member[data-id="BO"] strong').getBoundingClientRect();
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
  })()`);
  const press = async (button: "left" | "right") => {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y, button: "none", buttons: 0 });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button, buttons: button === "left" ? 1 : 2, clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button, buttons: 0, clickCount: 1 });
  };
  await press("left");
  expect(await page.evaluate<string[]>(`window.partyTargeted`)).toEqual(["BO"]);
  await press("right");
  expect(await page.evaluate<string[]>(`window.partyTargeted`)).toEqual(["BO"]);
  expect(await page.evaluate<boolean>(`!document.querySelector(".party-menu").hidden`)).toBe(true);
});
