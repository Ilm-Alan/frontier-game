import { expect, test } from "bun:test";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";

pageTimeouts();

// Real fetches and the authored form: a taken name is reported before submission, and a superseded lookup cannot
// reject a newer name or advance the form while its current lookup is unresolved.
test("registration checks the entered username before creation and discards obsolete lookups", async () => {
  const built = await Bun.build({ entrypoints: ["src/client/ui/auth.ts"], target: "browser", format: "esm" });
  if (!built.success) throw new Error(built.logs.join("\n"));
  const script = await built.outputs.find(output => output.kind === "entry-point")!.text();
  const markup = await Bun.file(new URL("../../src/client/index.html", import.meta.url)).text();
  const stale = Promise.withResolvers<Response>(), current = Promise.withResolvers<Response>();
  const staleEntered = Promise.withResolvers<void>(), currentEntered = Promise.withResolvers<void>();
  const staleAborted = Promise.withResolvers<void>();
  const server = Bun.serve({ port: 0, async fetch(request) {
    if (new URL(request.url).pathname === "/api/username-availability") {
      const { username } = await request.json() as { username: string };
      if (username === "old_name") {
        request.signal.addEventListener("abort", () => staleAborted.resolve(), { once: true });
        staleEntered.resolve();
        return stale.promise;
      }
      if (username === "fresh_name") { currentEntered.resolve(); return current.promise; }
      return Response.json({ available: false });
    }
    return new Response("<!doctype html><title>Registration</title>", { headers: { "Content-Type": "text/html" } });
  } });
  const page = await takeDom();
  try {
    await page.goto(`http://localhost:${server.port}`);
    await page.evaluate(`(async () => {
      const template = document.createElement('template');
      template.innerHTML = ${JSON.stringify(markup)};
      const root = template.content.querySelector('#auth');
      document.body.append(root);
      const url = URL.createObjectURL(new Blob([${JSON.stringify(script)}], { type: 'text/javascript' }));
      try {
        // This runtime-built blob must load in the browser realm; a static runner import has no authored DOM.
        const { createAuth } = await import(url);
        // A page with no saved session opens on the two doors; New player is the way to the form.
        await createAuth(root, { preview: Promise.withResolvers().promise, signedIn() {}, async useAnotherAccount() { return null; } })
          .resume(Promise.resolve({ accountId: null, name: null, username: null, shard: null }), () => {});
      } finally { URL.revokeObjectURL(url); }
      document.querySelector('#auth-new').click();
      const username = document.querySelector('#username');
      username.value = 'taken_name';
      username.dispatchEvent(new Event('input', { bubbles: true }));
      username.dispatchEvent(new Event('blur'));
    })()`);
    await page.waitFor(`document.querySelector('#username').getAttribute('aria-invalid') === 'true'`, PAGE_WAIT_MS);
    expect(await page.evaluate<boolean>(`document.querySelector('#creation').hidden`)).toBe(true);
    await page.evaluate(`(() => {
      const username = document.querySelector('#username');
      username.value = 'old_name';
      username.dispatchEvent(new Event('input', { bubbles: true }));
      username.dispatchEvent(new Event('blur'));
    })()`);
    await staleEntered.promise;
    await page.evaluate(`(() => {
      const username = document.querySelector('#username');
      username.value = 'fresh_name';
      username.dispatchEvent(new Event('input', { bubbles: true }));
      username.dispatchEvent(new Event('blur'));
      document.querySelector('#password').value = document.querySelector('#confirm').value = 'password';
      document.querySelector('#auth-form').requestSubmit();
    })()`);
    await currentEntered.promise;
    expect(await page.evaluate<boolean>(`document.querySelector('#creation').hidden`)).toBe(true);
    current.resolve(Response.json({ available: true }));
    await page.waitFor(`!document.querySelector('#creation').hidden`, PAGE_WAIT_MS);
    await staleAborted.promise;
    stale.resolve(Response.json({ available: false }));
    expect(await page.evaluate<{ name: string; invalid: string; error: string; creation: boolean }>(`({
      name: document.querySelector('#username').value, invalid: document.querySelector('#username').getAttribute('aria-invalid'),
      error: document.querySelector('#auth-error').textContent, creation: !document.querySelector('#creation').hidden,
    })`)).toEqual({ name: "fresh_name", invalid: "false", error: "", creation: true });
  } finally {
    stale.resolve(Response.json({ available: false }));
    current.resolve(Response.json({ available: true }));
    await page.close();
    server.stop(true);
  }
});
