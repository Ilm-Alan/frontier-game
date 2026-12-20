import { Browser } from "../../tools/lib/cdp";

/**
 * The one Chrome of a test run, whichever files run: started once and proven with a real page, so no test pays for (or
 * is timed out on) a cold Chrome. Importing this starts nothing; tests/harness/dom.ts starts it for page-based files and
 * the test preload closes it once the run ends.
 */
let browser: Promise<Browser> | undefined;

async function launch(): Promise<Browser> {
  const chrome = await Browser.launch();
  try {
    const page = await chrome.newPage();
    try {
      await page.goto("data:text/html,<body></body>");
      await page.evaluate("document.fonts.ready.then(() => 1)");
    } finally { await page.close(); }
    return chrome;
  } catch (error) {
    await chrome.close();
    throw new Error(`The shared test Chrome started but could not load a page: ${error instanceof Error ? error.message : error}`);
  }
}

export function sharedChrome(): Promise<Browser> {
  if (!browser) {
    browser = launch();
    browser.catch(() => undefined); // the first test that takes a page reports it
  }
  return browser;
}

export async function closeDom() {
  const closing = browser;
  browser = undefined;
  if (closing) await (await closing.catch(() => undefined))?.close();
}
