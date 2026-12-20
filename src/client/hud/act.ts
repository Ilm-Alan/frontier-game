// What a prompt works, as a picture: played by touch a prompt is the action button in the right thumb's corner
// (input/touch.css), wearing the picture where a mouse's prompt shows its key. The world's acts wear the cursor the
// pointer takes over the same thing (ui/cursors.ts); the cabin's stations and the helm's acts their place marks.
import { cursorSvg } from "../ui/cursors";
import type { UseRole } from "./interaction";
import { markSvg } from "./marks";
import { h } from "./dom";

export type Act = Exclude<UseRole, "default" | "attack"> | "transporter" | "helm" | "pet" | "warp" | "race";

/** The act the interact key works on a world thing of `role`: a thing with no act of its own is used. */
export const actOf = (role: UseRole): Act => role === "default" || role === "attack" ? "use" : role;

const ART: Readonly<Record<Act, string>> = {
  talk: cursorSvg("talk"), vendor: cursorSvg("vendor"), loot: cursorSvg("loot"), use: cursorSvg("use"),
  transporter: markSvg("transporter"), helm: markSvg("ship"), pet: markSvg("pets"), warp: markSvg("warp"), race: markSvg("race"),
};

/** A prompt's picture, hidden but for a game played by touch; `showAct` sets what it shows. */
export const actPicture = () => h("span.act");
/** Shows `act` in `picture`, redrawn only when it changes. */
export function showAct(picture: HTMLElement, act: Act) {
  if (picture.dataset.act === act) return;
  picture.dataset.act = act;
  picture.innerHTML = ART[act];
}
