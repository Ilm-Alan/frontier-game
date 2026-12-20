import { loadManifest, persistStore } from "../../engine/assets";
import { localSave, type StartLocal } from "../../offline/storage";
import { startLocal } from "../net/local";

/** Save copies contain game data alone. They can only be loaded in the local world. */
export async function downloadCaptain(local: boolean) {
  let data: unknown;
  if (local) data = await localSave();
  else {
    const response = await fetch("/api/export", { method: "POST" });
    if (!response.ok) throw new Error("Export unavailable");
    data = await response.json();
  }
  if (!data) throw new Error("No save");
  const link = document.createElement("a");
  link.download = "frontier.json";
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

// Ordinary play fetches just the places visited. Only an explicit request fetches the whole world.
async function install(button: HTMLButtonElement) {
  const manifest = await loadManifest();
  if (manifest.identity || manifest.assetBase) return;
  const files = Object.values(manifest.files);
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  const label = `Keep offline (${Math.ceil(total / 1048576)} MB)`;
  button.textContent = label;
  const installed = await caches.match("/assets/manifest.json", { cacheName: "frontier-shell" });
  if (installed && (await installed.json()).build === manifest.build && await navigator.serviceWorker.getRegistration()) {
    const cached = new Set((await (await caches.open("frontier-assets")).keys()).map(key => key.url));
    if (files.every(file => cached.has(new URL(file.url, location.href).href))) {
      button.disabled = true;
      button.hidden = false;
      button.textContent = "Available offline";
      return;
    }
  }
  button.hidden = false;
  button.onclick = async () => {
    button.disabled = true;
    let done = 0, next = 0;
    try {
      await navigator.serviceWorker.register("/offline.js");
      await navigator.serviceWorker.ready;
      const store = await caches.open("frontier-assets");
      const present = new Set((await store.keys()).map(key => key.url));
      const estimate = await navigator.storage.estimate();
      const missing = files.reduce((sum, f) => present.has(new URL(f.url, location.href).href) ? sum : sum + f.bytes, 0);
      if (estimate.quota !== undefined && estimate.usage !== undefined && missing > estimate.quota - estimate.usage)
        throw new DOMException("Not enough storage", "QuotaExceededError");
      async function queue() {
        while (next < files.length) {
          const { url, bytes } = files[next++]!;
          if (!present.has(new URL(url, location.href).href)) {
            const response = await fetch(url, { cache: "no-store" });
            if (!response.ok) throw new Error(url);
            await store.put(url, response);
          }
          done += bytes;
          if (button.disabled && next <= files.length) button.textContent = `Saving ${Math.floor(done * 100 / total)}%`;
        }
      }
      await Promise.all(Array.from({ length: 4 }, queue));
      const shell = await caches.open("frontier-shell");
      const page = await fetch("/", { cache: "reload" });
      const html = await page.clone().text();
      const current = await fetch("/assets/manifest.json", { cache: "reload" });
      const main = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src][type="module"],link[rel="stylesheet"]')]
        .map(node => new URL("src" in node ? node.src : node.href).pathname);
      if (!page.ok || (await current.clone().json()).build !== manifest.build || main.some(url => !html.includes(url)))
        throw new Error("Build changed during installation");
      await shell.addAll(main);
      await shell.put("/assets/manifest.json", current);
      await shell.put("/", page);
      for (const key of await shell.keys()) {
        const path = new URL(key.url).pathname;
        if (path.startsWith("/main.") && !main.includes(path)) await shell.delete(key);
      }
      persistStore();
      button.textContent = "Available offline";
    } catch (error) {
      next = files.length;
      console.error("Offline download:", error);
      button.disabled = false;
      button.textContent = error instanceof DOMException && error.name === "QuotaExceededError"
        ? "Not enough browser storage. Retry" : "Download interrupted. Resume";
    }
  };
}

export function playChoices(root: HTMLElement, create: () => void, enter: (id: string) => void, online: () => void) {
  const play = root.querySelector<HTMLButtonElement>("#play-local")!;
  const server = root.querySelector<HTMLButtonElement>("#play-server")!;
  const info = root.querySelector<HTMLElement>("#play-info")!;
  const status = root.querySelector<HTMLElement>("#play-status")!;
  const download = root.querySelector<HTMLButtonElement>("#save-export")!;
  const file = root.querySelector<HTMLInputElement>("#save-file")!;
  const browse = root.querySelector<HTMLButtonElement>("#save-import")!;
  const keep = root.querySelector<HTMLButtonElement>("#keep-offline")!;
  const repo = root.querySelector<HTMLAnchorElement>("#source-link")!;
  if (typeof __FRONTIER_REPO__ === "string" && __FRONTIER_REPO__) {
    repo.href = __FRONTIER_REPO__;
    repo.hidden = false;
  }
  if (navigator.serviceWorker && globalThis.caches)
    void install(keep).catch(error => console.error("Offline storage unavailable:", error));
  server.onclick = online;
  function busy(value: boolean) {
    play.disabled = browse.disabled = download.disabled = value;
    server.disabled = value || server.dataset.full === "true";
  }
  async function launch(start: StartLocal) {
    busy(true);
    status.textContent = "Opening offline game…";
    try {
      const id = await startLocal(start);
      if (!id) status.textContent = "Your offline game is open in another tab.";
      else {
        status.textContent = "";
        enter(id);
        return;
      }
    } catch (error) {
      if (start.kind !== "import") console.error("Opening offline game:", error);
      status.textContent = start.kind === "import" ? "Couldn’t open that save." : "Couldn’t open the offline game. Check your browser storage.";
    }
    busy(false);
  }
  play.onclick = async () => {
    busy(true);
    try {
      if (await localSave()) return void launch({ kind: "resume" });
      create();
    } catch { status.textContent = "Browser storage is unavailable."; }
    busy(false);
  };
  download.onclick = () => void downloadCaptain(true).catch(() => { status.textContent = "Couldn’t export your save."; });
  browse.onclick = () => file.click();
  file.onchange = async () => {
    const selected = file.files?.[0];
    file.value = "";
    if (!selected) return;
    try {
      if (selected.size > 8 * 1024 * 1024) throw new Error("Save too large");
      const save: unknown = JSON.parse(await selected.text());
      if (await localSave() && !confirm("Replace your offline captain with this save?")) return;
      await launch({ kind: "import", save });
    } catch { status.textContent = "Couldn’t read that save."; }
  };
  return {
    launch,
    show(message = "") {
      busy(false);
      status.textContent = message;
      void localSave().then(save => { download.hidden = !save; }, () => { download.hidden = true; });
      void fetch("/api/play", { cache: "no-store" }).then(async response => {
        const state = response.ok && await response.json();
        server.hidden = !state.online;
        server.dataset.full = String(!!state.full);
        server.disabled = !!state.full || play.disabled;
        info.textContent = state.full ? "Server full" : state.online && state.closesAt ?
          `Multiplayer ends ${new Date(state.closesAt).toLocaleString()}` : "";
      }).catch(() => { server.hidden = true; info.textContent = ""; });
    },
  };
}

declare const __FRONTIER_REPO__: string;
