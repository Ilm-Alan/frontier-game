import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { buildIdentity } from "../../build/core/identity";

export interface BrowserBundle { js: string; css: string }

/** Keep complete OFL fonts local to the stylesheet, including fonts above Bun's automatic inline threshold. */
export async function inlineBundledFonts(css: string, outputs: readonly Bun.BuildArtifact[]): Promise<string> {
  for (const output of outputs) {
    if (!output.path.endsWith(".woff2")) continue;
    const filename = output.path.split("/").at(-1)!;
    const source = `data:font/woff2;base64,${Buffer.from(await output.arrayBuffer()).toString("base64")}`;
    css = css.replace(/url\((["']?)([^"')]+)\1\)/g, (url, _quote: string, path: string) =>
      path.replace(/^\.\//, "") === filename ? `url("${source}")` : url);
  }
  return css;
}

export async function bundleBrowser(root: string, entry: string): Promise<BrowserBundle> {
  const built = await Bun.build({ entrypoints: [join(root, entry)], target: "browser", sourcemap: "inline",
    define: { __FRONTIER_BUILD__: JSON.stringify(await buildIdentity(root)) }, external: ["/assets/*"], throw: false });
  if (!built.success) {
    const lines = built.logs.map(message => {
      const at = message.position ? `${relative(root, message.position.file)}:${message.position.line}:${message.position.column}: ` : "";
      return `${at}${message.message}`;
    });
    throw new Error(`Bundling ${entry} failed (its sources do not build):\n${lines.join("\n")}`);
  }
  let js = "", css = "";
  for (const output of built.outputs) {
    if (output.path.endsWith(".css")) css += await output.text();
    else if (output.kind === "entry-point") js = await output.text();
  }
  return { js, css: await inlineBundledFonts(css, built.outputs) };
}

/** `path` as a repo-relative script inside the repo (pages bundle only the repo's own code), or an error. */
export function repoEntry(root: string, path: string): string {
  const absolute = resolve(root, path), rel = relative(root, absolute);
  if (rel.startsWith("..") || isAbsolute(rel) || !/\.[cm]?[jt]sx?$/.test(rel)) throw new Error(`${path} is not a script inside the repo`);
  if (!existsSync(absolute)) throw new Error(`${path} does not exist`);
  return rel;
}