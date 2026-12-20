import { CONTENT } from "../../shared/content";
import { itemArtHtml, portraitHtml, thingArtHtml } from "./art";
import { h, setText } from "./dom";
import { windowFrame, type WindowFrame, type WindowParts, type WindowStanding } from "./window-frame";
import { copyTable } from "../../shared/copy";

const SPEAKER_TEXT = copyTable("conversation speaker", "control", { SHARED: "Shared quest" });

export class Speaker {
  readonly portrait = h("div.portrait-column");
  readonly name = h("h2");
  readonly said = h("p.said-line");
  readonly speech = h("p.speech.npc-greeting");
  readonly intro = h("div.npc-intro", null, this.said, this.speech);
  /** The column beside the portrait: the exchange, the window's body and its foot (conversationFrame). */
  readonly main = h("div.conversation-main", null, this.intro);

  update(npcId: string, fallback = "") {
    this.person(npcId, fallback);
    this.show(CONTENT.npcs[npcId]?.greeting ?? "");
  }

  /** A page under a person's menu (a quest, their shop): their portrait and name, with nothing said beside it. */
  page(npcId: string, fallback = "") {
    this.person(npcId, fallback);
    this.show("");
  }

  /** An item offering its own quest, in the speaker's place: its picture and name, and what it says of itself. */
  item(itemId: string) {
    const item = CONTENT.items[itemId];
    this.pictured(item ? itemArtHtml(item) : "", "item-offer-icon");
    setText(this.name, item?.name ?? "");
    this.show(item?.flavor ?? "");
  }

  /** A party member sharing a quest, in the speaker's place: their name over the line that says so. */
  captain(name: string) {
    this.unpictured(name);
    this.show(SPEAKER_TEXT.SHARED);
  }

  /** A thing the captain worked: its painting and name, with no greeting; the window's body is what they see there. */
  thing(objectId: string, name: string) {
    this.pictured(thingArtHtml(objectId), "thing-picture");
    setText(this.name, name);
    this.show("");
  }

  /** The speaker's answer to what the captain just said (`said`), in place of their greeting, the line said over it. */
  speak(line: string, said = "") {
    setText(this.said, said);
    this.said.hidden = !said;
    setText(this.speech, line);
    this.speech.hidden = !line;
    this.intro.hidden = !line && !said;
  }

  private person(npcId: string, fallback = "") {
    const npc = CONTENT.npcs[npcId];
    this.pictured(npc ? portraitHtml(npcId) : "");
    setText(this.name, npc?.name ?? fallback);
  }

  private unpictured(name: string) {
    this.pictured("");
    setText(this.name, name);
  }

  /** The column's picture, framed as `frame` says (an item's icon, a thing's square), or no column without one. */
  private pictured(html: string, frame?: "item-offer-icon" | "thing-picture") {
    this.portrait.classList.toggle("item-offer-icon", frame === "item-offer-icon");
    this.portrait.classList.toggle("thing-picture", frame === "thing-picture");
    this.portrait.hidden = !html;
    this.portrait.innerHTML = html;
  }

  /** Its greeting alone, nothing said yet; with none, the space under the head is gone, not left as a gap. */
  private show(speech: string) {
    this.speak(speech);
  }
}

/** A conversation window: a window (one head, one close) whose body answers someone, with an optional speaker under the head. */
export type ConversationSpec = Omit<WindowParts, "head" | "speaker"> & WindowStanding & {
  /** The window speaks as a person (dialogue, shops): a `Speaker` heads and introduces it. */
  speaks?: boolean;
};

/** A window speaking as a person: the head across the top, the portrait column and, beside it, the exchange, body and foot. */
export function conversationFrame(spec: ConversationSpec): { frame: WindowFrame; speaker: Speaker | null } {
  const speaker = spec.speaks ? new Speaker() : null;
  if (!speaker) return { frame: windowFrame(spec), speaker };
  const frame = windowFrame({ ...spec, head: [speaker.name], speaker: h("div.conversation-split", null, speaker.portrait, speaker.main), body: [], foot: undefined });
  speaker.main.append(...spec.body ?? [], ...spec.foot instanceof HTMLElement ? [spec.foot] : []);
  return { frame, speaker };
}
