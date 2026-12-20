import "../style.css";
import "./hud.css";
import { h } from "./dom";
import { value, type ValueSize, type ValueState } from "./value";

const SIZES: readonly ValueSize[] = ["small", "body", "purse"];
const STATES: readonly ValueState[] = ["plain", "short", "risk", "loss", "gain"];
const label = (text: string) => h("span", { style: "color:var(--muted);font:700 11px var(--font);letter-spacing:.1em;text-transform:uppercase" }, text);
const cell = (...children: Node[]) => h("div", { style: "display:flex;align-items:baseline;gap:8px;padding:6px 10px;white-space:nowrap;font:400 14px var(--font)" }, ...children);

const grid = h("div", { style: `display:grid;grid-template-columns:auto repeat(${STATES.length}, auto);gap:2px 12px;align-items:center` },
  h("span"), ...STATES.map(state => label(state)),
  ...SIZES.flatMap(size => (["CREDITS", "XP"] as const).flatMap(unit => [label(`${size} ${unit === "XP" ? "xp" : ""}`),
    ...STATES.map(state => cell(value(unit === "XP" ? 1240 : 190000, unit, { size, state })))])));

// The token among words, as the surfaces set it.
const samples = h("div", { style: "display:grid;gap:4px;margin-top:20px;width:320px" },
  ...[["Sells for", value(1764, "CREDITS")], ["Each", value(126, "CREDITS")], ["Unlock for good", value(600, "CREDITS", { state: "short" })]]
    .map(([text, token]) => h("div.tip-line", null, h("span", null, text as string), token as HTMLElement)),
  h("div", { style: "display:flex;gap:16px;margin-top:8px" }, value(97, "XP"), value(6, "CREDITS")),
  h("div", { style: "display:flex;gap:16px;align-items:baseline;font:400 14px var(--font);color:var(--text)" }, "Salvage dropped", value(1891, "CREDITS", { state: "loss" })),
  h("button.btn.primary", { type: "button", style: "justify-self:start;margin-top:8px" }, "Sell 7 salvage for ", value(87, "CREDITS")));

document.body.style.cssText = "margin:0;background:var(--disabled-fill);color:var(--text);padding:16px";
document.body.append(h("section.ground-hud", { style: "display:block;background:var(--panel-solid);padding:12px 16px;box-shadow:var(--frame-edge);width:max-content" }, grid, samples));
await document.fonts.ready;
Object.assign(window, { frontierReady: true });
