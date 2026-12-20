// The words static HTML shows: text nodes, and the values of attributes that are shown (`title`, `placeholder`,
// `data-hint`). The copy lint and the ratchet scan read them with this.
import { Glob } from "bun";
import { readFileSync } from "node:fs";

export interface HtmlText { file: string; text: string }

const SHOWN_ATTRIBUTES = /\s(?:title|placeholder|data-hint)="([^"]*)"/g;

export function htmlText(source: string): string[] {
  const bare = source.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1>/g, "");
  const found: string[] = [];
  for (const tag of bare.matchAll(/<[^>]*>/g)) for (const attribute of tag[0].matchAll(SHOWN_ATTRIBUTES)) found.push(attribute[1]!);
  for (const text of bare.replace(/<[^>]*>/g, "\u0000").split("\u0000")) {
    const trimmed = text.replace(/\s+/g, " ").trim();
    if (trimmed) found.push(trimmed);
  }
  return found.map(text => text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\""));
}

/** The words of every static HTML file under the client. */
export function clientHtmlText(root = "."): HtmlText[] {
  const found: HtmlText[] = [];
  for (const file of [...new Glob("src/client/**/*.html").scanSync(root)].sort()) {
    for (const text of htmlText(readFileSync(`${root}/${file}`, "utf8"))) found.push({ file, text });
  }
  return found;
}
