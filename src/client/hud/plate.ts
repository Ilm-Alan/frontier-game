import "./plate.css";
import { h } from "./dom";
import { markElement, type RankStar } from "./marks";

/**
 * The bar under a plate's name and its fill, which draws the share held in the bar's `--fill`: one build for the ground's
 * nameplates and the helm's markers. `spec` and `fill` are each surface's own element and class (`div.sh-marker-vital`).
 */
export function plateBar(spec: string, fill: string): { bar: HTMLElement; fill: HTMLElement } {
  const share = h(`i.plate-fill.${fill}`);
  return { bar: h(`${spec}.plate-bar`, null, share), fill: share };
}

/** What a ground nameplate's name shows: the plate's tone and look, before the contact mark and bar. */
export interface NameplateLook { tone: string; star: RankStar | null; selected: boolean; name: string; level?: number; difficulty?: string; tag?: string }

/** The ground nameplate's class for its look: view/labels.ts and the parity test both draw the plate from this. */
export const nameplateClass = (look: Pick<NameplateLook, "tone" | "selected">) =>
  `nameplate plate-text nameplate-${look.tone}${look.selected ? " selected" : ""}`;

/** The ground nameplate's children in order: the contact's mark (if any), the name with its level and rank star, the job tag. */
export function nameplateChildren(look: NameplateLook, contactMark: HTMLElement | null): HTMLElement[] {
  const name = h("span.nameplate-name", null, look.name);
  if (look.level !== undefined) {
    const level = h("span.plate-level", look.difficulty ? { "data-tone": look.difficulty } : null, String(look.level));
    name.prepend(level);
  }
  if (look.star) name.append(h("span.plate-rank", null, markElement(look.star)));
  return [...contactMark ? [contactMark] : [], name, ...look.tag ? [h("small.nameplate-title", null, look.tag)] : []];
}

export const PLATE_SELECTED_SCALE = 1.15;

/**
 * A contact's quest mark over its name, in layer px before the plate's own scale; plate.css draws the plate from the
 * same numbers. `size` at scale 1, `gap` to the name under it, over a name and a job line of `line` each. It grows with
 * nearness: scale 1 where `rise` metres of the world over the plate's foot covers `risePx`, between `least` and `most`.
 */
export const CONTACT_MARK = { size: 32, gap: 4, line: 18, rise: 0.75, risePx: 36, least: 0.55, most: 1.6 } as const;

/** The mark's scale where `CONTACT_MARK.rise` metres of the world covers `px` layer px. */
export function contactMarkScale(px: number): number {
  return Math.min(CONTACT_MARK.most, Math.max(CONTACT_MARK.least, px / CONTACT_MARK.risePx));
}

/**
 * How far over its plate's foot the mark's centre stands, layer px: the name, and the job under it when the contact
 * has one (`tagged`), the gap and half the mark. The distance marker that stands in for a hidden plate puts its own
 * mark there (view/markers.ts).
 */
export function contactMarkCentre(scale: number, selected: boolean, tagged: boolean): number {
  return (CONTACT_MARK.line * (tagged ? 2 : 1) + CONTACT_MARK.gap + CONTACT_MARK.size * scale / 2) * (selected ? PLATE_SELECTED_SCALE : 1);
}
