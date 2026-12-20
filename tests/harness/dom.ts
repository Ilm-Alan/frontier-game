import { beforeAll, setDefaultTimeout } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { bundleBrowser, type BrowserBundle } from "../../tools/lib/bundle";
import { sharedChrome } from "./chrome";

/**
 * How long a test waits for a page it loaded to become ready (its bundle parsed, fonts and fixture mounted). Cold, on a
 * machine other agents keep busy, this takes seconds, not the fraction of one it takes idle: the budget is sized for the
 * loaded case and stays below `PAGE_TEST_MS`, so a stuck page fails by naming what it waited for.
 */
export const PAGE_WAIT_MS = 30_000;

/** The cap on one page-based test or hook: for a stuck one, not an estimate of a healthy one (those take seconds, even starved). */
const PAGE_TEST_MS = 120_000;

/**
 * Every page-based test file calls this at its top. Bun's 5 s default is for an idle machine, and it applies to each
 * file afresh: a default set once in a preload or a shared module reaches only the first file that runs.
 */
export function pageTimeouts() {
  setDefaultTimeout(PAGE_TEST_MS);
}

// Chrome starts launching the moment the first page-based file is loaded, outside any test's budget, and that file's
// tests do not start before it has answered (a later file finds it running). Each owner gets its own page and context.
sharedChrome();
beforeAll(async () => { await sharedChrome(); }, PAGE_TEST_MS);

export async function takeDom(): Promise<Page> {
  return (await sharedChrome()).newPage();
}

/** A fixture entry's full bundle (build identity, fonts), built once per run for every file and test that serves it. */
const fixtureBundles = new Map<string, Promise<BrowserBundle>>();
export function fixtureBundle(entry: string) {
  let bundle = fixtureBundles.get(entry);
  if (!bundle) fixtureBundles.set(entry, bundle = bundleBrowser(process.cwd(), entry));
  return bundle;
}

/** A server whose every page is the bundled fixture `entry`: its stylesheet (fonts inlined) and its script. */
export async function serveFixture(entry: string): Promise<Bun.Server<undefined>> {
  const bundle = await fixtureBundle(entry);
  return Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/fixture.js") return new Response(bundle.js, { headers: { "Content-Type": "text/javascript" } });
    if (path === "/fixture.css") return new Response(bundle.css, { headers: { "Content-Type": "text/css" } });
    return new Response('<link rel="stylesheet" href="/fixture.css"><script type="module" src="/fixture.js"></script>', { headers: { "Content-Type": "text/html" } });
  } });
}
