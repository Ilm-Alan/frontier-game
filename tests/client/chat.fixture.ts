// Real Comms DOM, styles and default key binding, without a game renderer or connection.
import { actionFor } from "../../src/client/input/bindings";
import { layoutHudNow, mountHudLayout } from "../../src/client/hud/layout";
import { createChat } from "../../src/client/ui/chat";
import { createParty } from "../../src/client/ui/party";
import { createSocialPanel } from "../../src/client/ui/social";
import type { Said } from "../../src/shared/copy";
import type { ClientCommands } from "../../src/shared/protocol";
import shellSource from "../../src/client/index.html" with { type: "text" };
import "../../src/client/style.css";
import "../../src/client/hud/hud.css";

/** The fixture shows whatever its host is told in chat, as a real chat line. */
const inChat = (text: string) => chat.system(text as Said<"chat">);
const shellDocument = new DOMParser().parseFromString(shellSource as unknown as string, "text/html");
const shell = shellDocument.getElementById("shell")!;
shell.hidden = false;
shell.dataset.scene = "ZONE";
document.body.append(shell);
/** What the panel sent, in order, for the test to read. */
const sent: ClientCommands["chat_send"][] = [];
const socialSent: { op: string; d: unknown }[] = [];
/** Whom a clicked party frame selected, in order. */
const targeted: string[] = [];
const party = createParty({
  send: (op, d) => socialSent.push({ op, d }), selfId: () => "SELF", guest: () => false,
  shard: () => null, entity: () => undefined, position: () => [0, 0, 0], now: () => performance.now(),
  target: (id) => { targeted.push(id); return true; }, refuse: inChat, warn: inChat, say: inChat, beam: () => null, whisper: (name) => chat.whisper(name),
});
Object.assign(window, { chatSent: sent, socialSent, chatParty: party, partyTargeted: targeted });
const chat = createChat({
  send: (data) => sent.push(data), inParty: () => false, selfId: () => null,
  warn() {}, release() {}, command: (verb, argument) => party.command(verb, argument), lines: () => 4, setLines() {},
});
shell.querySelector("#chat-slot")!.append(chat.element);
shell.querySelector("#party-slot")!.append(party.frames);
shell.append(party.overlay);
const social = createSocialPanel(party, { changed: layoutHudNow }, shell.querySelector('[data-button="social"]')!);
shell.append(social.element, social.popup);
Object.assign(window, { chatSocial: social, chatLayout: layoutHudNow });
inChat("Comms ready.");

mountHudLayout(() => {}, () => false);
layoutHudNow();
// The gameplay shell resolves its bound action before calling the panel's entry points.
window.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement || event.repeat) return;
  const action = actionFor(event.code, "ZONE");
  if (action !== "chat" && action !== "chatCommand") return;
  event.preventDefault();
  if (action === "chat") chat.focus(); else chat.slash();
});
document.body.dataset.chatReady = "true";
