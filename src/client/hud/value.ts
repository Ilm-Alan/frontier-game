// Amounts use comma-separated integers followed by a coin icon or purple XP label.
// Sizes cover compact, body and header contexts. State controls colour and gain/loss signs.
// Use amountWords (shared/format.ts) for accessible labels and prose, where "credits" is written out.
import { abbreviate, amountDigits, type AmountUnit } from "../../shared/format";
import { h, setData, setText } from "./dom";
import { markSvg } from "./marks";

export type ValueSize = "small" | "body" | "purse";
/**
 * Colours: plain is cream (inside a primary button, the button's white); short, risk and loss are red; gain is green (XP stays purple).
 * Gain adds a plus sign; loss adds a minus sign.
 */
export type ValueState = "plain" | "short" | "risk" | "loss" | "gain";
/** Abbreviated shows the figure as `abbreviate` does, for a slot too narrow for every digit. */
export interface ValueLook { size?: ValueSize; state?: ValueState; abbreviated?: boolean }

/** Creates an amount with its unit mark. Use `setValue` to update it in place. */
export function value(amount: number, unit: AmountUnit, look: ValueLook = {}): HTMLSpanElement {
  const mark = h("span.value-mark");
  if (unit === "XP") mark.textContent = "XP";
  else mark.innerHTML = markSvg("credits");
  const token = h("span.value-token", { "data-unit": unit }, h("span.value-figure"), mark);
  setValue(token, amount, look);
  return token;
}

/** Updates the amount, size and state, writing only changed DOM values. */
export function setValue(token: HTMLElement, amount: number, { size = "body", state = "plain", abbreviated = false }: ValueLook = {}) {
  setText(token.firstElementChild!, `${state === "gain" ? "+" : state === "loss" ? "−" : ""}${abbreviated ? abbreviate(amount) : amountDigits(amount)}`);
  setData(token, "size", size);
  setData(token, "state", state === "plain" ? null : state);
}
