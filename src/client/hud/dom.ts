// Small DOM helpers for the HUD: build elements, and write text, visibility and attributes only when they change, so a
// per-frame update touches the DOM only for what moved.

type Child = Node | string | null | undefined | false;
type Props = Record<string, string | number | boolean | null | undefined | ((event: never) => void)>;
type TagOf<S extends string> = S extends `${infer T}.${string}` ? T : S;
type ElementOf<S extends string> = TagOf<S> extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[TagOf<S>] : HTMLElement;

/**
 * `h("div.panel.bags", { "data-window": "own", onclick }, child, …)`: a tag with classes, then attributes (an `on*` function
 * is a listener; `false`/`null`/`undefined` leave the attribute off), then children (strings become text).
 */
export function h<S extends string>(spec: S, props?: Props | null, ...children: Child[]): ElementOf<S> {
  const [tag, ...classes] = spec.split(".");
  const element = document.createElement(tag!);
  if (classes.length) element.className = classes.join(" ");
  for (const [key, value] of Object.entries(props ?? {})) {
    if (typeof value === "function") element.addEventListener(key.slice(2), value as EventListener);
    else if (value !== false && value !== null && value !== undefined) element.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) element.append(child);
  // The tag in `spec` is the element created.
  const typed = element as ElementOf<S>;
  return typed;
}

export function setText(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
}
export function setHidden(element: HTMLElement | SVGElement, value: boolean) {
  if (element.hasAttribute("hidden") !== value) element.toggleAttribute("hidden", value);
}
/** Sets `data-<key>`; null removes it. */
export function setData(element: HTMLElement, key: string, value: string | null) {
  if (value === null) {
    if (key in element.dataset) delete element.dataset[key];
  } else if (element.dataset[key] !== value) element.dataset[key] = value;
}
/** Sets attribute `name` to `value` only when it differs: even an unchanged write restyles the element. */
export function setAttr(element: Element, name: string, value: string) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}
export function setStyle(element: HTMLElement, property: string, value: string) {
  if (element.style.getPropertyValue(property) !== value) element.style.setProperty(property, value);
}
/** A 0..1 fraction as a CSS custom property, the way every bar and sweep in hud.css reads it. */
export function setFraction(element: HTMLElement, property: string, fraction: number) {
  setStyle(element, property, Math.max(0, Math.min(1, fraction)).toFixed(4));
}
const proseFits = new WeakMap<HTMLElement, { text: string; width: number; font: string; split: boolean; paragraphs: HTMLElement[] }>();
/**
 * Keep authored prose and its spaces intact. Only a short final line needs optical tracking: try the nearest
 * adjustments first, within ±3.5% of an em, never adding a line. Width/text/font caching keeps this off the live frame.
 */
export function fitProse(element: HTMLElement) {
  if (!element.checkVisibility() || !element.clientWidth) return;
  const text = element.textContent ?? "", width = element.clientWidth, style = getComputedStyle(element);
  const face = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const font = `${face}|${style.lineHeight}|${style.fontStretch}|${style.fontFeatureSettings}|${style.fontVariationSettings}|${document.fonts.check(face)}`;
  const previous = proseFits.get(element);
  const split = style.whiteSpace.startsWith("pre") && text.includes("\n");
  if (previous?.text === text && previous.width === width && previous.font === font && previous.split === split) return;
  element.style.removeProperty("letter-spacing");
  let paragraphs = previous?.text === text && previous.split === split ? previous.paragraphs : undefined;
  if (!paragraphs) {
    if (split) {
      // Inline spans retain every authored newline/space, without joining words or introducing line breaks.
      const parts: HTMLElement[] = [];
      element.replaceChildren(...text.split(/(\n+)/).map(part => {
        if (!part || part.startsWith("\n")) return document.createTextNode(part);
        const span = h("span", null, part);
        parts.push(span);
        return span;
      }));
      paragraphs = parts;
    } else {
      if (previous?.split) element.textContent = text;
      paragraphs = [element];
    }
  }
  proseFits.set(element, { text, width, font, split, paragraphs });
  const baseSpacing = parseFloat(style.letterSpacing) || 0, em = parseFloat(style.fontSize);
  for (const paragraph of paragraphs) fitParagraph(paragraph, em, baseSpacing);
}

function fitParagraph(element: HTMLElement, em: number, baseSpacing: number) {
  element.style.removeProperty("letter-spacing");
  const words: { node: Text; start: number; end: number }[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    for (const word of node.data.matchAll(/\S+/gu)) words.push({ node, start: word.index, end: word.index + word[0].length });
  }
  if (words.length < 3) return;
  const range = document.createRange();
  function measure() {
    let lines = 0, lastWords = 0, top = NaN;
    for (const word of words) {
      range.setStart(word.node, word.start);
      range.setEnd(word.node, word.end);
      const rects = range.getClientRects(), rect = rects[rects.length - 1];
      if (!rect) continue;
      if (!Number.isFinite(top) || Math.abs(rect.top - top) > 1) {
        lines++;
        lastWords = 0;
        top = rect.top;
      }
      lastWords++;
    }
    return { lines, penalty: lines > 1 ? Math.max(0, 3 - lastWords) : 0 };
  }
  const baseline = measure();
  if (!baseline.penalty) return;
  let best = baseSpacing, penalty = baseline.penalty;
  for (let step = 1; step <= 7 && penalty; step++) {
    for (let direction = -1; direction <= 1; direction += 2) {
      const spacing = baseSpacing + direction * step * em * 0.005;
      element.style.letterSpacing = `${spacing}px`;
      const candidate = measure();
      if (candidate.lines <= baseline.lines && candidate.penalty < penalty) {
        best = spacing;
        penalty = candidate.penalty;
        if (!penalty) break;
      }
    }
  }
  if (best === baseSpacing) element.style.removeProperty("letter-spacing");
  else element.style.letterSpacing = `${best}px`;
}

let standardRects: boolean | undefined;
/** Whether client rects under zoom are in screen px (the standard): probed once on a zoomed box, and only on an engine without `currentCSSZoom`, as every engine with it measures the standard way. */
function rectsInScreenPx() {
  if (standardRects === undefined) {
    const probe = h("div", { style: "position: fixed; left: 0; top: 0; width: 100px; height: 1px; zoom: 2; visibility: hidden; pointer-events: none" });
    document.body.append(probe);
    standardRects = probe.getBoundingClientRect().width > 150;
    probe.remove();
  }
  return standardRects;
}
/** An element's effective CSS zoom (the interface scale where it is zoomed): screen px per px of its own. */
export function cssZoom(element: Element): number {
  const standard: number | undefined = element.currentCSSZoom;
  if (standard !== undefined) return standard;
  let zoom = 1;
  for (let at: Element | null = element; at; at = at.parentElement) zoom *= parseFloat(getComputedStyle(at).zoom) || 1;
  return zoom;
}
/** An element's client rect in screen px, the px of the pointer, the canvas and projected points. */
export function screenRect(element: Element): DOMRect {
  const rect = element.getBoundingClientRect();
  if (element.currentCSSZoom !== undefined || rectsInScreenPx()) return rect;
  const zoom = cssZoom(element);
  return new DOMRect(rect.x * zoom, rect.y * zoom, rect.width * zoom, rect.height * zoom);
}
/**
 * An element's client rect in the px of `space` (by default its own): the units `space`'s `left`, `top` and
 * `offsetWidth` are in under the interface scale.
 */
export function rectIn(element: Element, space: Element = element): DOMRect {
  const rect = screenRect(element), zoom = cssZoom(space);
  return new DOMRect(rect.x / zoom, rect.y / zoom, rect.width / zoom, rect.height / zoom);
}
/**
 * Zooms `element`, laid out at its fixed design size, down to fit `width` × `height` (its parent's px), never up: a
 * fixed arrangement its room cannot hold shrinks whole rather than reflowing.
 */
export function zoomToFit(element: HTMLElement, width: number, height = Infinity) {
  const natural = rectIn(element);
  const zoom = Math.min(1, width / natural.width, height / natural.height);
  const value = zoom < 1 ? String(+zoom.toFixed(4)) : "";
  if (element.style.zoom !== value) element.style.zoom = value;
}
