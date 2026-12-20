import type { Page } from "../../tools/lib/cdp";
import { fixtureBundle, PAGE_WAIT_MS, takeDom } from "../harness/dom";
import { inlineBundledFonts } from "../../tools/lib/bundle";
/** The gallery's bundle, built once for the whole test run: the sources do not change under it, and Bun runs every file in one process. */
let gallery: Promise<{ js: string; css: string }> | undefined;

/**
 * A server whose `/` is an empty HUD root over the bundled `entry`: run as written, or with `expose` imported and its
 * `mountHud` kept as `window[expose]`.
 */
export async function serveHud(entry: string, expose?: string): Promise<Bun.Server<undefined>> {
  const bundle = await fixtureBundle(entry);
  const script = expose ? `<script type="module">import { mountHud } from '/fixture.js'; window.${expose} = { mountHud };</script>` : '<script type="module" src="/fixture.js"></script>';
  return Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/fixture.js") return new Response(bundle.js, { headers: { "Content-Type": "text/javascript" } });
    if (path === "/fixture.css") return new Response(bundle.css, { headers: { "Content-Type": "text/css" } });
    if (path === "/assets/manifest.json") return Response.json({ build: "hud-test", identity: true });
    if (path === "/assets/art.json") return Response.json({});
    if (path === "/") return new Response(`<!doctype html><link rel="stylesheet" href="/fixture.css"><div id="hud" style="position:fixed;inset:0"></div>${script}`, { headers: { "Content-Type": "text/html" } });
    return new Response(null, { status: path === "/favicon.ico" ? 204 : 404 });
  } });
}

function bundledGallery() {
  return gallery ??= (async () => {
    const built = await Bun.build({ entrypoints: ["src/client/hud/gallery.ts"], target: "browser", loader: { ".html": "text" }, external: ["/assets/*"] });
    let js = "", css = "";
    for (const output of built.outputs) {
      if (output.path.endsWith(".css")) css += await output.text();
      else if (output.kind === "entry-point") js = await output.text();
    }
    return { js, css: await inlineBundledFonts(css, built.outputs) };
  })();
}

/** The gallery page and its server; `reload` starts the next test from a fresh document. */
export interface Fit { page: Page; server: Bun.Server<undefined>; reload(): Promise<void> }

/** The HUD gallery served to an isolated DOM page, without a game or renderer; `query` adds to its address (`&touch`). */
export async function launchFit(query = ""): Promise<Fit> {
  const { js, css } = await bundledGallery();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/fixture.js") return new Response(js, { headers: { "Content-Type": "text/javascript" } });
    if (path === "/fixture.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
    if (path === "/assets/manifest.json") return Response.json({ build: "hud-test", identity: true });
    // Painting pixels do not affect HUD layout. Exercise the gallery's supported SVG stand-ins
    // without requiring generated assets or a running renderer.
    if (path === "/assets/art.json") return Response.json({});
    // The shared page shell still requests its title while the gallery hides auth; serve the source pixels.
    if (path === "/assets/wordmark-frontier.webp") return new Response(Bun.file("assets/paintings/wordmark-frontier.png"));
    if (path === "/") return new Response('<link rel="stylesheet" href="/fixture.css"><script type="module" src="/fixture.js"></script>', { headers: { "Content-Type": "text/html" } });
    return new Response(null, { status: path === "/favicon.ico" ? 204 : 404 });
  } });
  const page = await takeDom();
  /** A freshly loaded gallery in the same page: no window listeners, storage-free state or fixture left from a previous test. */
  const load = async () => {
    await page.goto(`http://127.0.0.1:${server.port}/?panel=fit-stress${query}`);
    await page.waitFor("window.frontierReady === true && !!window.frontierGallery", PAGE_WAIT_MS);
    await page.evaluate(`{ const style = document.createElement('style'); style.textContent = '*, *::before, *::after { animation-duration: 0s !important; transition: none !important; caret-color: transparent !important; }'; document.head.append(style); }`);
  };
  try {
    await load();
    return { page, server, reload: async () => { await page.evaluate("localStorage.clear()"); page.problems.length = 0; await load(); } };
  } catch (error) {
    await page.close();
    server.stop(true);
    throw error;
  }
}

