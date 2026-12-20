// Comms: local, party, global and private lines. No title, channel button or label: /s, /p and /g choose the channel the
// player's lines go to, and the line being typed takes that channel's colour. The gateway echoes each line to its
// sender. A line not yet acknowledged when the socket drops is reported as unconfirmed.
import { copyTable, say, template, type Said } from "../../shared/copy";
import { EMOTE_KINDS } from "../../shared/emotes";
import { CLIENT_REFUSALS } from "../../shared/refusals";
import type { Chat, ChatChannel, ClientCommands, CommandResult } from "../../shared/protocol";
import { captainNameArgument } from "../../shared/captain-name";
import { RANGES } from "../input/settings";
import { cssZoom } from "../hud/dom";

/** The commands that choose a channel: /s says it nearby, /p to the party, /g to everyone online. */
const CHANNEL_VERBS: Readonly<Record<string, ChatChannel>> = { s: "LOCAL", say: "LOCAL", p: "PARTY", g: "GLOBAL" };
const channelVerb = (verb: string): ChatChannel | undefined => Object.hasOwn(CHANNEL_VERBS, verb) ? CHANNEL_VERBS[verb] : undefined;
const CHAT_LINES = copyTable("chat panel lines", "chat", {
  WHISPER_USAGE: "Use /w name message to whisper.", REPLY_USAGE: "Use /r message to reply.", NOT_IN_PARTY: "Not in a party.",
  UNKNOWN_COMMAND: "Unrecognized command. Type /help for a list of commands.",
  TOO_LONG: "280 characters maximum.",
  WHISPER_UNAVAILABLE: "Whisper recipient unavailable.", TOO_FAST: "Sending messages too quickly.", TOO_MANY: "Too many messages sent recently.",
  INVALID: "Invalid message.", TRANSFERRING: "Changing areas.", AREA_UNAVAILABLE: "Area unavailable.", WRONG_SCENE: "Chat unavailable here.",
  REFUSED: "Message refused.", UNCONFIRMED: "Delivery unconfirmed after disconnect.",
});
/** What /help lists, one line each. */
const HELP_LINES = copyTable("chat help", "chat", {
  CHAT: "Chat: /s nearby, /p party, /g everyone, /w name message to whisper, /r message to reply.",
  PARTY: "Party: /invite name, /leave, /disband, /kick name, /promote name.",
  TARGET: "Target: /target name or /tar name picks the nearest by that name.",
  SOCIAL: "Others: /trade name, /mute name, /unmute name, /afk message.",
  EMOTES: `Emotes: ${EMOTE_KINDS.map(kind => `/${kind}`).join(", ")}.`,
});
const CHAT_LABELS = copyTable("chat panel labels", "control", {
  TO: template((name: string) => `To ${name}`, ["Ember"]), FROM: template((name: string) => `From ${name}`, ["Ember"]),
  NOT_SENT: "Not sent", UNCONFIRMED: "Unconfirmed",
});
/** Lines kept in the panel. */
const KEEP = 80;
/** How long new lines keep the Comms shade at full strength. */
const FRESH_MS = 4000;

interface ChatHost {
  /** Sends `chat_send`; its sequence number, 0 when offline. */
  send(data: ClientCommands["chat_send"]): number;
  /** In a party now: the PARTY channel is offered. */
  inParty(): boolean;
  /** The player's own id: whispers they sent read "To …". */
  selfId(): string | null;
  /** A refusal, in the warnings' one spot (hud warn). */
  warn(text: Said<"feedback">): void;
  /** Hand the keyboard back to the world. */
  release(): void;
  /** A slash command (`/invite Bo`: verb "invite", argument "Bo"); false when nobody knows it. */
  command(verb: string, argument: string): boolean;
  /** How many lines the history shows, and where a drag of the top edge stores a new count (settings.chatLines). */
  lines(): number;
  setLines(lines: number): void;
}

interface ChatPanel {
  readonly element: HTMLElement;
  /** Focus the input (the chat key). */
  focus(): void;
  /** Opens the entry with a slash command begun (the chat command key). */
  slash(): void;
  /** Opens the entry with a whisper to `name` begun (`/w Name `), where the message goes next. */
  whisper(name: string): void;
  /** A line from the gateway. */
  receive(chat: Chat): void;
  /** A system line (no author); rich content uses DOM text, never HTML strings. */
  system(text: Said<"chat"> | HTMLElement): void;
  /** A command result: a refused chat line says so. */
  result(result: CommandResult): void;
  /** The socket dropped: lines in flight may not have gone. */
  disconnected(): void;
  /** The party changed: off PARTY when there is none. */
  partyChanged(): void;
  /** A new character: the panel starts empty. */
  clear(): void;
}

export function createChat(host: ChatHost): ChatPanel {
  const element = document.createElement("section");
  element.id = "chat-panel";
  element.innerHTML = `
    <div class="chat-grip"></div>
    <ol id="chat-messages" data-scroll></ol>
    <div class="chat-entry">
      <form id="chat-form" hidden>
        <input id="chat-input" maxlength="307" autocomplete="off" spellcheck="false" />
      </form>
    </div>`;
  const list = element.querySelector<HTMLOListElement>("#chat-messages")!;
  const form = element.querySelector<HTMLFormElement>("#chat-form")!;
  const input = element.querySelector<HTMLInputElement>("#chat-input")!;
  const pending = new Map<number, { message: string; whisper: boolean }>();
  let channel: ChatChannel = "LOCAL";
  const grip = element.querySelector<HTMLElement>(".chat-grip")!;
  function resize(lines: number) {
    const next = Math.round(Math.min(RANGES.chatLines.max, Math.max(RANGES.chatLines.min, lines)));
    if (next === host.lines()) return;
    host.setLines(next);
  }
  // Screen-px deltas retain the exact grab offset; only the resulting line count is rounded.
  let drag: { pointer: number; y: number; lines: number; step: number } | null = null;
  grip.onpointerdown = (event) => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    // A line is a one-line message and the gap after it (style.css); the newest message has no gap below it.
    const style = getComputedStyle(list), zoom = cssZoom(list);
    const step = (parseFloat(style.lineHeight) + parseFloat(style.rowGap)) * zoom;
    drag = { pointer: event.pointerId, y: event.clientY, lines: host.lines(), step };
    grip.setPointerCapture(event.pointerId);
    grip.dataset.dragging = "";
    document.addEventListener("pointermove", moveDrag, true);
    document.addEventListener("pointerup", endDrag, true);
    document.addEventListener("pointercancel", endDrag, true);
  };
  function moveDrag(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    // Capture released before its first move need not emit lostpointercapture. Observe the next move even off the grip.
    if (!grip.hasPointerCapture(event.pointerId)) { endDrag(event); return; }
    resize(drag.lines + (drag.y - event.clientY) / drag.step);
  }
  function endDrag(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    drag = null;
    delete grip.dataset.dragging;
    document.removeEventListener("pointermove", moveDrag, true);
    document.removeEventListener("pointerup", endDrag, true);
    document.removeEventListener("pointercancel", endDrag, true);
    if (grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId);
  }
  grip.onlostpointercapture = endDrag;
  let freshTimer = 0;
  // The newest line stays in view while it was, through anything that reflows the lines without adding one: a resize,
  // an arcade game lettering chat in its own font, a font arriving late.
  let pinned = true;
  list.addEventListener("scroll", () => { pinned = list.scrollTop + list.clientHeight >= list.scrollHeight - 2; });
  const stick = new ResizeObserver(() => { if (pinned) list.scrollTop = list.scrollHeight; });
  stick.observe(list);

  function setChannel(next: ChatChannel) {
    channel = next;
    element.dataset.channel = next;
  }
  setChannel("LOCAL");

  function sync() {
    const open = document.activeElement === input || input.value !== "";
    form.hidden = !open;
    if (open) element.dataset.open = ""; else delete element.dataset.open;
    list.scrollTop = list.scrollHeight;
  }
  function focus() {
    form.hidden = false;
    element.dataset.open = "";
    input.focus();
    list.scrollTop = list.scrollHeight;
  }
  input.addEventListener("focus", sync);
  let pressedInside = false;
  document.addEventListener("pointerdown", (event) => {
    pressedInside = event.target instanceof Node && element.contains(event.target);
    if (!pressedInside && document.activeElement !== input && input.value) {
      input.value = "";
      sync();
    }
  }, true);
  input.addEventListener("blur", () => {
    if (document.hasFocus() && !pressedInside) input.value = "";
    sync();
  });
  // Clicking the panel opens the chat, unless the click selected text to copy or took the grip or the open row.
  element.addEventListener("click", (event) => {
    if ((event.target as Element).closest(".chat-grip, #chat-form")) return;
    if (!getSelection()?.toString()) focus();
  });
  // Typing a channel command and a space switches the channel at once, as the typed line's colour shows.
  input.addEventListener("input", () => {
    sync();
    const typed = /^\/(\w+)\s/.exec(input.value);
    const next = typed && channelVerb(typed[1]!.toLowerCase());
    if (!next || next === "PARTY" && !host.inParty()) return;
    setChannel(next);
    input.value = input.value.slice(typed[0].length);
  });

  function add(content: string | HTMLElement, author?: string, tag?: ChatChannel | "WHISPER" | "EMOTE") {
    let text = typeof content === "string" ? content : content.textContent ?? "";
    const line = document.createElement("li");
    if (tag) line.className = `chat-${tag.toLowerCase()}`;
    if (author) {
      const name = document.createElement("b");
      name.textContent = `${author}:`;
      line.append(name, " ");
    } else if (tag !== "EMOTE") {
      line.className = "system";
      // Every notification is a sentence: the one place that guarantees its full stop.
      if (!/[.!?]$/.test(text)) {
        text += ".";
        if (typeof content === "string") content = text; else content.append(".");
      }
    }
    line.append(content);
    list.append(line);
    stick.observe(line);
    while (list.children.length > KEEP) {
      stick.unobserve(list.firstElementChild!);
      list.firstElementChild!.remove();
    }
    list.scrollTop = list.scrollHeight;
    // New lines darken the Comms shade briefly so they read on bright floors, then it settles back.
    element.dataset.fresh = "";
    clearTimeout(freshTimer);
    freshTimer = window.setTimeout(() => delete element.dataset.fresh, FRESH_MS);
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message) {
      input.blur();
      host.release();
      return;
    }
    const slash = /^\/(\w+)\s*(.*)$/.exec(message);
    const verb = slash?.[1]?.toLowerCase();
    let data: ClientCommands["chat_send"];
    if (verb === "w" || verb === "whisper") {
      const whisper = captainNameArgument(slash![2]!);
      if (!whisper?.rest) {
        add(CHAT_LINES.WHISPER_USAGE);
        return;
      }
      data = { channel: "WHISPER", name: whisper.name, message: whisper.rest };
    } else if (verb === "r") {
      if (!slash![2]!.trim()) {
        add(CHAT_LINES.REPLY_USAGE);
        return;
      }
      data = { channel: "WHISPER", message: slash![2]!.trim() };
    } else if (verb && channelVerb(verb)) {
      // A channel command without a space before Enter: switch, then send whatever follows it there.
      const next = channelVerb(verb)!;
      if (next === "PARTY" && !host.inParty()) {
        add(CHAT_LINES.NOT_IN_PARTY);
        return;
      }
      setChannel(next);
      if (!slash![2]!.trim()) {
        input.value = "";
        return;
      }
      data = { channel: next, message: slash![2]!.trim() };
    } else if (verb === "help") {
      add(HELP_LINES.CHAT);
      add(HELP_LINES.PARTY);
      add(HELP_LINES.TARGET);
      add(HELP_LINES.SOCIAL);
      add(HELP_LINES.EMOTES);
      input.value = "";
      input.blur();
      host.release();
      return;
    } else if (slash) {
      if (!host.command(slash[1]!, slash[2]!)) add(CHAT_LINES.UNKNOWN_COMMAND);
      input.value = "";
      input.blur();
      host.release();
      return;
    } else {
      data = { channel: channel === "PARTY" && !host.inParty() ? "LOCAL" : channel, message };
    }
    if (data.message.length > 280) {
      add(CHAT_LINES.TOO_LONG);
      return;
    }
    const ack = host.send(data);
    if (!ack) {
      host.warn(CLIENT_REFUSALS.NOT_SENT);
      return;
    }
    pending.set(ack, { message: data.message, whisper: data.channel === "WHISPER" });
    input.value = "";
    input.blur();
    host.release();
  });

  input.addEventListener("keydown", (event) => {
    if (event.code !== "Escape") return;
    input.value = "";
    input.blur();
    host.release();
  });

  return {
    element,
    focus,
    slash() {
      input.value = "/";
      focus();
    },
    whisper(name) {
      input.value = `/w ${name} `;
      focus();
    },
    receive(chat) {
      const mine = chat.fromId === host.selfId();
      if (chat.emote) add(chat.message, undefined, "EMOTE");
      else if (chat.channel === "WHISPER")
        add(chat.message, mine ? say(CHAT_LABELS, "TO", chat.toName) : say(CHAT_LABELS, "FROM", chat.fromName), "WHISPER");
      else add(chat.message, chat.fromName, chat.channel);
    },
    system(text) {
      add(text);
    },
    result(result) {
      const draft = pending.get(result.ack);
      if (draft === undefined) return;
      pending.delete(result.ack);
      if (result.status === "REJECTED") {
        const reason = result.reason === "INVALID_TARGET" && draft.whisper ? CHAT_LINES.WHISPER_UNAVAILABLE
          : result.reason === "NOT_IN_PARTY" ? CHAT_LINES.NOT_IN_PARTY
          : result.reason === "RATE_LIMITED" ? CHAT_LINES.TOO_FAST
          : result.reason === "CHAT_TIMEOUT" ? CHAT_LINES.TOO_MANY
          : result.reason === "INVALID_INPUT" ? CHAT_LINES.INVALID
          : result.reason === "TRANSFERRING" ? CHAT_LINES.TRANSFERRING
          : result.reason === "SHARD_UNAVAILABLE" ? CHAT_LINES.AREA_UNAVAILABLE
          : result.reason === "WRONG_SCENE" ? CHAT_LINES.WRONG_SCENE
          : CHAT_LINES.REFUSED;
        add(reason);
        add(draft.message, CHAT_LABELS.NOT_SENT);
      }
    },
    disconnected() {
      for (const { message } of pending.values()) {
        add(CHAT_LINES.UNCONFIRMED);
        add(message, CHAT_LABELS.UNCONFIRMED);
      }
      pending.clear();
    },
    partyChanged() {
      setChannel(channel === "PARTY" && !host.inParty() ? "LOCAL" : channel);
    },
    clear() {
      pending.clear();
      input.value = "";
      sync();
      list.replaceChildren();
      stick.disconnect();
      stick.observe(list);
      setChannel("LOCAL");
    },
  };
}
