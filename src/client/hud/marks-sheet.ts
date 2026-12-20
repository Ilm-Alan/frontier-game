import "./hud.css";
import { MARK_NAMES, markSvg } from "./marks";

const SIZES = [12, 14, 16, 20, 24];
const GROUNDS = ["var(--panel-solid)", "#c9bfa9", "#5d5a52"];

document.body.style.cssText = "margin:0;background:var(--disabled-fill);color:var(--muted);font:600 12px var(--font);padding:12px";
const cell = (name: (typeof MARK_NAMES)[number]) => `<span style="align-self:center;padding-left:16px">${name}</span>${GROUNDS.map(ground =>
  `<span style="display:flex;align-items:center;gap:8px;padding:4px 10px;background:${ground}">${
    SIZES.map(size => `<span style="font-size:${size}px;line-height:0">${markSvg(name)}</span>`).join("")
  }<span style="font-size:96px;line-height:0;margin-left:6px">${markSvg(name)}</span></span>`).join("")}`;
document.body.innerHTML = `<div style="display:grid;grid-template-columns:${`112px ${"auto ".repeat(GROUNDS.length)}`.repeat(2)};gap:4px 0;justify-content:start;align-items:stretch">${
  MARK_NAMES.map(name => cell(name)).join("")}</div>`;
await document.fonts.ready;
Object.assign(window, { frontierReady: true });
