// The front door's failure screen, shown only after every backend included in this build failed to initialize.

import { copyTable } from "../shared/copy";
import { windowFrame } from "./hud/window-frame";

const UNSUPPORTED_HEADING = copyTable("unsupported heading", "control", { HEADING: "Graphics unavailable" });
const UNSUPPORTED = copyTable("unsupported screen", "chat", {
  WITH_FALLBACK: "Your browser couldn't start WebGPU or WebGL2. Check your browser's graphics settings.",
  WEBGPU_ONLY: "This page requires WebGPU, which your browser couldn't start.",
});

/** Replaces the page's contents with the screen (`#unsupported`), without prescribing a browser brand. */
export function showUnsupported(hasFallback: boolean): void {
  const screen = document.createElement("main");
  screen.id = "unsupported";
  const mark = document.querySelector<HTMLElement>(".auth-mark")!;
  const line = document.createElement("p");
  line.textContent = hasFallback ? UNSUPPORTED.WITH_FALLBACK : UNSUPPORTED.WEBGPU_ONLY;
  const card = windowFrame({ name: "auth-card", title: UNSUPPORTED_HEADING.HEADING, place: "own", hidden: false, body: [line] });
  screen.append(mark, card.root);
  document.body.replaceChildren(screen);
}
