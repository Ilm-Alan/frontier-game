import { expect, test } from "bun:test";
import { pageTimeouts, takeDom } from "../harness/dom";

pageTimeouts();

test("saved-session identity, expiry, and account switching never expose credentials or accept late restoration", async () => {
  const built = await Bun.build({ entrypoints: ["src/client/ui/auth.ts"], target: "browser", format: "esm" });
  if (!built.success) throw new Error(built.logs.join("\n"));
  const script = await built.outputs.find(output => output.kind === "entry-point")!.text();
  const markup = await Bun.file(new URL("../../src/client/index.html", import.meta.url)).text();
  const server = Bun.serve({ port: 0, fetch: () => new Response("<!doctype html><title>Restoration</title>", {
    headers: { "Content-Type": "text/html" },
  }) });
  const page = await takeDom();
  try {
    await page.goto(`http://localhost:${server.port}`);
    await page.evaluate(`(async () => {
      const template = document.createElement('template');
      template.innerHTML = ${JSON.stringify(markup)};
      const root = template.content.querySelector('#auth');
      document.body.append(root);
      window.probes = [];
      window.logouts = [];
      window.entered = 0;
      window.accounts = [];
      window.stopped = 0;
      window.prefetched = [];
      window.fetch = (path, options) => {
        const pending = Promise.withResolvers();
        (path === '/api/session' ? window.probes : window.logouts).push(pending);
        // An already completed response must still lose to account switching.
        return pending.promise;
      };
      const url = URL.createObjectURL(new Blob([${JSON.stringify(script)}], { type: 'text/javascript' }));
      try {
        // This runtime-built blob must load against the authored DOM in the browser, not the test runner.
        const { createAuth, probeSession } = await import(url);
        window.auth = createAuth(root, {
          preview: Promise.withResolvers().promise,
          signedIn(accountId) { window.entered++; window.accounts.push(accountId); },
          async useAnotherAccount() {
            window.stopped++;
            window.auth.show(''); // The game's synchronous end() callback must not reopen login during logout.
            try {
              const response = await fetch('/api/logout', { method: 'POST' });
              return response.ok ? null : "Couldn't log out.";
            } catch { return "Couldn't reach the server to log out."; }
          },
        });
        const another = document.querySelector('#auth-another-account');
        const switchAccount = another.onclick;
        another.onclick = event => { window.pendingSwitch = switchAccount(event); };
        window.restore = () => window.auth.resume(probeSession(), shard => window.prefetched.push(shard));
        window.pendingRestore = window.restore();
      } finally { URL.revokeObjectURL(url); }
    })()`);
    expect(await page.evaluate<boolean>(`document.querySelector('#auth-form').hidden`)).toBe(true);
    expect(await page.evaluate<boolean>(`(async () => {
      window.probes[0].resolve(Response.json({ accountId: 'account-a', name: 'Captain', username: 'account_name', shard: 'FARADAY_STATION' }));
      return await window.pendingRestore;
    })()`)).toBe(true);
    const restored = await page.evaluate<{ status: string; formHidden: boolean; password: string; entered: number }>(`({
      status: document.querySelector('#restoration-status').textContent,
      formHidden: document.querySelector('#auth-form').hidden, password: document.querySelector('#password').value,
      entered: window.entered })`);
    expect(restored.status).toContain("account_name");
    expect(restored.status).not.toContain("Captain");
    expect(restored).toMatchObject({ formHidden: true, password: "", entered: 1 });
    expect(await page.evaluate<string[]>(`window.accounts`)).toEqual(["account-a"]);

    await page.evaluate(`window.auth.show('Your session has expired.')`);
    expect(await page.evaluate<{ hidden: boolean; username: string; password: string }>(`({ hidden: document.querySelector('#auth-form').hidden,
      username: document.querySelector('#username').value, password: document.querySelector('#password').value })`)).toEqual({
      hidden: false, username: "account_name", password: "",
    });

    // An authenticated restore can fail to connect without revoking its still-valid cookie.
    await page.evaluate(`(async () => {
      window.pendingRestore = window.restore();
      window.probes[1].resolve(Response.json({ accountId: 'account-a', name: 'Captain', username: 'account_name', shard: null }));
      await window.pendingRestore;
      window.auth.failed("Couldn't connect to the server.");
    })()`);
    expect(await page.evaluate<{ username: string; hidden: boolean; logouts: number }>(`({ username: document.querySelector('#username').value,
      hidden: document.querySelector('#auth-form').hidden, logouts: window.logouts.length })`)).toEqual({
      username: "account_name", hidden: false, logouts: 0,
    });

    // Cancel while the identity request is pending. Neither a late reply nor end() can restore the account.
    await page.evaluate(`(() => {
      window.pendingRestore = window.restore();
      document.querySelector('#auth-another-account').click();
    })()`);
    expect(await page.evaluate<{ stopped: number; formHidden: boolean; disabled: boolean }>(`({ stopped: window.stopped,
      formHidden: document.querySelector('#auth-form').hidden, disabled: document.querySelector('#auth-another-account').disabled })`)).toEqual({
      stopped: 1, formHidden: true, disabled: true,
    });
    expect(await page.evaluate<boolean>(`(async () => {
      window.probes[2].resolve(Response.json({ accountId: 'account-b', name: 'Late', username: 'late_account', shard: 'LATE' }));
      return await window.pendingRestore;
    })()`)).toBe(false);
    expect(await page.evaluate<number>(`window.entered`)).toBe(2);
    expect(await page.evaluate<string[]>(`window.accounts`)).toEqual(["account-a", "account-a"]);
    expect(await page.evaluate<(string | null)[]>(`window.prefetched`)).toEqual(["FARADAY_STATION", null]);

    // A failed revocation keeps login blocked, but the same action can be retried.
    await page.evaluate(`(async () => {
      window.logouts[0].resolve(new Response(null, { status: 503 }));
      await window.pendingSwitch;
    })()`);
    expect(await page.evaluate<{ formHidden: boolean; disabled: boolean }>(`({ formHidden: document.querySelector('#auth-form').hidden,
      disabled: document.querySelector('#auth-another-account').disabled })`)).toEqual({
      formHidden: true, disabled: false,
    });
    await page.evaluate(`(async () => {
      document.querySelector('#auth-another-account').click();
      window.logouts[1].resolve(new Response(null, { status: 204 }));
      await window.pendingSwitch;
    })()`);
    expect(await page.evaluate<{ choiceHidden: boolean; username: string; password: string; restorationHidden: boolean }>(`({ choiceHidden: document.querySelector('#auth-choice').hidden,
      username: document.querySelector('#username').value, password: document.querySelector('#password').value,
      restorationHidden: document.querySelector('#auth-restoration').hidden })`)).toEqual({
      choiceHidden: false, username: "", password: "", restorationHidden: true,
    });

    // A session already expired at the probe opens on the two doors, as a first visit does; it never opens a socket.
    expect(await page.evaluate<boolean>(`(async () => {
      window.pendingRestore = window.restore();
      window.probes[3].resolve(Response.json({ accountId: null, name: null, username: null, shard: null }));
      return await window.pendingRestore;
    })()`)).toBe(false);
    expect(await page.evaluate<{ choiceHidden: boolean; entered: number; logouts: number }>(`({ choiceHidden: document.querySelector('#auth-choice').hidden,
      entered: window.entered, logouts: window.logouts.length })`)).toEqual({ choiceHidden: false, entered: 2, logouts: 2 });

    // Losing HTTP connectivity is not authentication expiry and does not send logout.
    expect(await page.evaluate<boolean>(`(async () => {
      window.pendingRestore = window.restore();
      window.probes[4].reject(new Error('offline'));
      return await window.pendingRestore;
    })()`)).toBe(false);
    expect(await page.evaluate<{ formHidden: boolean; logouts: number }>(`({ formHidden: document.querySelector('#auth-form').hidden,
      logouts: window.logouts.length })`)).toEqual({ formHidden: false, logouts: 2 });

    // Switching after credentials were accepted must cancel the in-progress game entry too.
    await page.evaluate(`(async () => {
      window.pendingRestore = window.restore();
      window.probes[5].resolve(Response.json({ accountId: 'account-a', name: 'Captain', username: 'account_name', shard: null }));
      await window.pendingRestore;
      document.querySelector('#auth-another-account').click();
      window.auth.hide(); // A late first-frame callback cannot take over during revocation.
    })()`);
    expect(await page.evaluate<{ stopped: number; rootHidden: boolean; formHidden: boolean; entered: number }>(`({ stopped: window.stopped, rootHidden: document.querySelector('#auth').hidden,
      formHidden: document.querySelector('#auth-form').hidden, entered: window.entered })`)).toEqual({
      stopped: 3, rootHidden: false, formHidden: true, entered: 3,
    });
    await page.evaluate(`(async () => {
      window.logouts[2].resolve(new Response(null, { status: 204 }));
      await window.pendingSwitch;
    })()`);
    expect(await page.evaluate<boolean>(`document.querySelector('#auth-choice').hidden`)).toBe(false);
  } finally {
    await page.close();
    server.stop(true);
  }
});
