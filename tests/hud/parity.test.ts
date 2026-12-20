// Ground and helm wear the same widgets: paired roles read the same computed type, size, weight, colour and height.
// The gallery draws each pair in a ground state and a helm state; a difference passes only where it is declared here.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { launchFit, type Fit } from "./fit";
import { pageTimeouts } from "../harness/dom";

pageTimeouts();

let fit: Fit, page: Page;
beforeAll(async () => { fit = await launchFit(); page = fit.page; });
afterAll(async () => { await page?.close(); fit?.server.stop(true); });

const GROUND = "overview", HELM = "helm-transporter";
const TEXT = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "fontStyle", "textTransform", "letterSpacing", "color"] as const;
const BOX = ["width", "height", "boxSizing", "borderTopWidth", "borderTopColor", "backgroundColor", "backgroundImage", "boxShadow", "borderRadius"] as const;
const STROKE = ["webkitTextStrokeWidth", "webkitTextStrokeColor", "paintOrder", "textShadow"] as const;

/** One role: where it stands in the ground state and in the helm state, and what must agree. */
interface Pair { role: string; ground: string; helm: string; props: readonly string[] }
const PAIRS: readonly Pair[] = [
  { role: "action bar tile", ground: ".bottom-centre .tile[data-state=ready]", helm: ".space-bar .tile:not([data-state])", props: [...BOX, ...TEXT, "borderTopStyle"] },
  { role: "action bar key", ground: ".bottom-centre .tile[data-state=ready] kbd", helm: ".space-bar .tile:not([data-state]) kbd", props: [...TEXT, "minWidth", "padding"] },
  { role: "xp bar", ground: ".xp-bar", helm: ".xp-bar", props: ["height", "fontSize", "fontWeight", "fontFamily", "color", "backgroundColor"] },
  { role: "plate name", ground: ".nameplate-neutral", helm: ".sh-marker[data-kind=HOSTILE][data-plate] .sh-marker-name", props: [...TEXT, ...STROKE] },
  { role: "plate bar", ground: ".nameplate-neutral .plate-bar", helm: ".sh-marker[data-kind=HOSTILE][data-plate] .sh-marker-vital", props: BOX },
  { role: "plate bar fill", ground: ".nameplate-neutral .plate-fill", helm: ".sh-marker[data-kind=HOSTILE][data-plate] .sh-marker-vital .plate-fill", props: ["backgroundImage", "transformOrigin", "height"] },
];

/** What is allowed to differ, and why. */
const EXCEPTIONS: Record<string, string> = {
  // The ground's name carries the interface's name tracking (.01em); the helm's reads untracked.
  "plate name.letterSpacing": "pending owner approval",
};

/** Runs in the page: the first visible element of each selector, reduced to the named computed properties. */
const READ = (selectors: readonly string[], props: readonly string[], extra: boolean) => `(() => {
  const out = {};
  ${extra ? "window.frontierGallery.plate();" : ""}
  for (const selector of ${JSON.stringify(selectors)}) {
    const el = [...document.querySelectorAll(selector)].find(e => e.checkVisibility());
    if (!el) { out[selector] = null; continue; }
    const style = getComputedStyle(el), read = {};
    for (const prop of ${JSON.stringify(props)}) read[prop] = style[prop];
    out[selector] = read;
  }
  ${extra ? "document.querySelectorAll('[data-gallery-plate]').forEach(e => e.remove());" : ""}
  return out;
})()`;

async function readState(state: string, selectors: readonly string[], props: readonly string[]) {
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render(${JSON.stringify(state)}, "ZONE"); window.frontierGallery.settle(); for (const a of document.getAnimations()) a.finish(); window.frontierGallery.settle();`);
  return page.evaluate<Record<string, Record<string, string> | null>>(READ(selectors, props, state === GROUND));
}

test("paired ground and helm roles read the same computed type, size, weight, colour and height", async () => {
  await page.setViewport({ width: 1728, height: 1117, dpr: 1 });
  const allProps = [...new Set(PAIRS.flatMap(pair => pair.props))];
  const ground = await readState(GROUND, PAIRS.map(pair => pair.ground), allProps);
  const helm = await readState(HELM, PAIRS.map(pair => pair.helm), allProps);
  const differences: string[] = [];
  for (const pair of PAIRS) {
    const a = ground[pair.ground], b = helm[pair.helm];
    if (!a || !b) { differences.push(`${pair.role}: not drawn (${a ? "helm" : "ground"})`); continue; }
    for (const prop of pair.props) {
      if (a[prop] !== b[prop] && !(`${pair.role}.${prop}` in EXCEPTIONS)) differences.push(`${pair.role}.${prop}: ground ${a[prop]} / helm ${b[prop]}`);
    }
  }
  expect(differences).toEqual([]);
});
