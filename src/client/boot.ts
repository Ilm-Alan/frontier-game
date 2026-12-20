// Boot: settings, the renderer and the menu's orbit, the front door, the feedback dialog and the
// frame loop. A session (scenes/game.ts) takes over the frame once its first scene has loaded; until then, and after it
// ends, the menu's orbit over Earth is drawn behind the front door.
import { loadManifest } from "../engine/assets";
import { GpuUnavailable } from "../engine/gpu";
import { showUnsupported } from "./unsupported";
import "./style.css";
import { refreshKeyHints, setBindings } from "./input/bindings";
import { createSettingsPanel } from "./input/settings-panel";
import { applyHudLayout, applyUiScale, loadSettings, saveSettings, type Settings } from "./input/settings";
import { currentDisplay } from "./input/display";
import { holdTouchMode, onTouchMode, watchTouchMode } from "./input/touch-mode";
import { watchTouchGestures } from "./input/touch";
import { createGame, type Game } from "./scenes/game";
import { helmTrace } from "./space/helm-trace";
import { adapterName, ClientLog, diagnostics, FrameMeter } from "./diagnostics";
import { AUTH_FAILURES, createAuth, probeSession } from "./ui/auth";
import { BOOT_FAILURES } from "./boot-copy";

import { sessionName } from "./net/connection";
import { createFeedback } from "./ui/feedback";
import { createNotices } from "./ui/notices";
import { createView, type RendererFallback, type View } from "./view/index";
import { cpuTimer } from "./cpu-timing";
import { webgl2ContextLost } from "./view/recovery";
import { preventMenuKeyboard, typingInto } from "./input/keys";
import { fillMarks } from "./hud/marks";
import { wearGameCursor } from "./ui/cursors";
import { createLoadingProgress, showLoadingCover } from "./ui/loading";
import { FADE } from "./scenes/transition";

// A feedback report carries the last log lines: kept from the first moment.
const log = new ClientLog();
log.capture();
const frameMeter = new FrameMeter();

// The shell's static marks (index.html's menu buttons, map controls, the creation card's Back), before the first paint.
fillMarks(document);
wearGameCursor(document.documentElement);

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
let canvas = $<HTMLCanvasElement>("#world");
const shell = $("#shell"), loading = $("#loading");
const params = new URLSearchParams(location.search);
const dev = params.has("dev");
let accountId: string | null = null;
const settings: Settings = loadSettings(accountId);
setBindings(settings.bindings);
const notices = createNotices($("#notice"));

applyUiScale();
addEventListener("resize", applyUiScale);
// Played by touch (input/touch-mode.ts): the pointer in use decides, and Comms and every key hint follow it. A dev page
// opened with ?touch draws the touch layout under a mouse.
watchTouchMode();
watchTouchGestures();
if (dev && params.has("touch")) holdTouchMode();
onTouchMode(() => {
  applyHudLayout(settings);
  refreshKeyHints();
});
// A game, not a page: the browser's context menu stays off everything but a text field (its paste); a trackpad pinch or
// Ctrl-wheel never zooms the page (the canvas's own wheel zooms the camera, scenes/ground.ts);
// and a file dropped on the window is refused rather than opened in place of the game.
document.addEventListener("contextmenu", (event) => {
  if (!typingInto(event.target)) event.preventDefault();
});
window.addEventListener("wheel", (event) => {
  if (event.ctrlKey) event.preventDefault();
}, { passive: false });
window.addEventListener("dragover", (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
});
window.addEventListener("drop", (event) => event.preventDefault());

/**
 * Startup's share of a signed-in start's loading orbit; the first world load takes the rest. Sized for a cold shader
 * cache (after a browser update, a cache eviction or changed shaders), where compiling outlasts the world's load; a warm
 * startup sweeps it in about half a second.
 */
const BOOT_SHARE = 0.5;
/** Signing in and connecting, which count no tasks: the orbit creeps into this share above startup's while they run. */
const SIGN_IN_SHARE = 0.05;
/**
 * Startup's tasks in loading units: the manifest and each font face are near instant; the renderer is most of the
 * wait, and on a cold shader cache nearly all of it, counted as its pipelines compile.
 */
const BOOT_WORK = { file: 1, renderer: 36 } as const;

export async function boot(fallback?: RendererFallback) {
  let view: View;
  loading.setAttribute("popover", "manual");
  showLoadingCover(loading, true);
  loading.showPopover();
  const progress = createLoadingProgress(loading.querySelector<HTMLElement>(".loading-orbit")!);
  progress.start();
  const staged = dev ? params.get("login") : null;
  // The saved session is asked beside startup, so the orbit knows early where it ends: on the front door startup fills
  // all of it; into the world, only startup's share before the world's load counts on (game.start).
  const session = !dev || staged ? null : probeSession();
  const heading = session ? session.then(body => sessionName(body) !== null, () => false) : Promise.resolve(!!staged);
  const startup = heading.then(entering => progress.tasks(3 * BOOT_WORK.file + BOOT_WORK.renderer, entering ? BOOT_SHARE : 1));
  /** Counts startup's work on its run, once the session has said how much of the orbit that is. */
  const completed = (weight: number) => void startup.then(done => done(weight));
  const anotherAccount = loading.querySelector<HTMLButtonElement>("#loading-another-account")!;
  let bootCovered = true;
  let slowTimer: number | undefined;
  /** Lifts the boot cover: at once on an error or a switch of account; with `fadeMs`, once the orbit has closed, fading out over what it loaded (the world or the front door). */
  function uncoverBoot(fadeMs = 0) {
    if (!bootCovered) return;
    bootCovered = false;
    clearTimeout(slowTimer);
    anotherAccount.hidden = true;
    const lift = () => {
      progress.stop();
      showLoadingCover(loading, false);
      loading.hidePopover();
      loading.style.removeProperty("pointer-events");
    };
    if (!fadeMs) return lift();
    loading.style.pointerEvents = "none";
    void progress.finish().then(() => loading.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fadeMs, easing: "ease-out" }).finished)
      .then(lift, lift);
  }
  try {
    await Promise.all([loadManifest(), document.fonts.load("400 14px \"Sofia Sans\""), document.fonts.load("600 16px Oxanium")]
      .map(task => task.then(() => completed(BOOT_WORK.file))));
  } catch (error) {
    console.error("The build's asset manifest did not load", error);
    progress.stop();
    loading.replaceChildren();
    const message = document.createElement("p");
    message.textContent = BOOT_FAILURES.FILES;
    loading.append(message);
    showLoadingCover(loading, true);
    return;
  }
  try {
    let built = 0;
    view = await createView(canvas, dev, fallback, share => {
      built += share;
      completed(BOOT_WORK.renderer * share);
    });
    // WebGL2 counts no stages, and WebGPU's may have been cut short by falling back to it: the rest lands now.
    completed(BOOT_WORK.renderer * Math.max(0, 1 - built));
    if (dev) window.frontierCpu = cpuTimer;
    canvas = view.canvas;
  } catch (error) {
    progress.stop();
    if (error instanceof GpuUnavailable) {
      console.warn("[engine] Graphics unavailable:", error);
      showUnsupported(!!fallback);
      return;
    }
    console.error("Renderer initialization failed", error);
    loading.replaceChildren();
    const message = document.createElement("p");
    message.textContent = BOOT_FAILURES.RENDERER;
    loading.append(message);
    showLoadingCover(loading, true);
    return;
  }

  /** Applies what a settings change touches, live; the panel has already written it into `settings`. */
  function apply(field: keyof Settings | "all") {
    const all = field === "all";
    if (all || field === "bindings") setBindings(settings.bindings);
    if (all || field === "muted") view.audio.setMuted(settings.muted);
    if (all || field === "errorSound") view.audio.setErrorSound(settings.errorSound);
    if (all || field === "volumes") view.audio.setVolumes(settings.volumes);
    if (all || field === "hideButtons" || field === "chatLines" || field === "clearChat" || field === "xpColour") applyHudLayout(settings);
    if (all || field === "worldResolutionScale" || field === "shadowDetail" || field === "antialiasing" || field === "bloom") view.setGraphics(settings);
  }
  const settingsPanel = createSettingsPanel(shell, settings, (field) => {
    apply(field);
    saveSettings(settings, accountId);
  }, () => canvas.focus());
  const feedback = createFeedback(shell, {
    canvas: () => canvas,
    closed: () => settingsPanel.open || canvas.focus(),
    diagnostics: async () => diagnostics({
      now: new Date(),
      bundle: document.querySelector<HTMLScriptElement>("script[type=module][src]")?.src ?? "",
      userAgent: navigator.userAgent,
      renderer: view.renderer,
      adapter: await adapterName(),
      window: [innerWidth, innerHeight],
      canvas: [canvas.width, canvas.height],
      devicePixelRatio,
      density: currentDisplay().density,
      uiScale: Number(document.documentElement.style.getPropertyValue("--ui-scale")),
      settings,
      frames: frameMeter.summary(),
      ...game.report(),
      log: log.recent(),
      helm: helmTrace.recent(),
    }),
  });
  refreshKeyHints();
  apply("all");

  const game: Game = createGame({
    canvas, view, settings, notices,
    persistSettings: () => saveSettings(settings, accountId),
    signedOut: (message, reloadRequired) => {
      accountId = null;
      Object.assign(settings, loadSettings(null));
      apply("all");
      auth.show(message, reloadRequired);
      uncoverBoot();
    },
    failed: (message) => { auth.failed(message); uncoverBoot(); },
    entered: () => { auth.hide(); uncoverBoot(FADE.inMs); },
    openSettings: () => settingsPanel.show(),
    settingsOpen: () => settingsPanel.open || feedback.open,
    closeSettings: () => {
      feedback.close();
      settingsPanel.close();
    },
    openFeedback: () => feedback.show(),
  });
  // Gameplay and binding capture get first refusal; the browser never keyboard-operates menu controls afterward.
  window.addEventListener("keydown", preventMenuKeyboard);
  const auth = createAuth($("#auth"), {
    prefetchOnline: dev ? undefined : shard => game.prefetch(shard),
    preview: view.menu.creation,
    signedIn: (id) => {
      accountId = id;
      Object.assign(settings, loadSettings(accountId));
      apply("all");
      refreshKeyHints();
      // Signed in straight from the boot cover: it stays up and its orbit runs on through the first entry, one load.
      // The account is settled, so the cover no longer offers another.
      clearTimeout(slowTimer);
      anotherAccount.hidden = true;
      game.start(bootCovered ? progress : undefined);
    },
    useAnotherAccount: () => game.useAnotherAccount(),
  });

  // A slow sign-in keeps this cover and its orbit; after a second still checking the saved session, it offers the
  // account switch the front door's card would. The cover lifts once the world is in (entered), entry fails, or the
  // session ends.
  slowTimer = window.setTimeout(() => { if (bootCovered && auth.restoring) anotherAccount.hidden = false; }, 1000);
  anotherAccount.onclick = async () => {
    anotherAccount.disabled = true;
    await auth.switchAccount();
    anotherAccount.disabled = false;
    uncoverBoot();
  };
  // Startup's completions were queued on its run first, so they land before the sign-in's run takes the orbit over.
  await startup;
  // Never completed: the world's own count (game.start) takes over from where startup's left off.
  if (await heading) progress.tasks(1, BOOT_SHARE + SIGN_IN_SHARE);
  const restoration = staged ? auth.devLogin(staged) : session ? auth.resume(session, (shard) => game.prefetch(shard)) : Promise.resolve(false);
  if (!dev) auth.show();
  // The front door: the orbit closes before the cover fades from it.
  void restoration.then(entering => { if (!entering) uncoverBoot(FADE.inMs); }, error => {
    auth.failed(AUTH_FAILURES.UNREACHABLE);
    uncoverBoot();
    console.error("Automatic sign-in failed", error);
  });

  // The menu's anthem starts with the page's first click or key (a browser plays nothing before one).
  for (const type of ["pointerdown", "keydown"] as const) addEventListener(type, () => view.audio.unlock(), { capture: true });
  let frames = 0;
  function frame(time: number) {
    cpuTimer.begin();
    frameMeter.tick(time);
    try {
      if (!game.frame(time)) {
        view.menu.render(time);
        view.audio.menu();
        // Without a staged login, the menu's second frame is ready for captures; with one, the session's is (game.ts).
        if (++frames === 2) document.body.toggleAttribute("data-orbit", true);
        if (frames >= 2 && !staged && !bootCovered) window.frontierReady = true;
      }
    } catch (error) {
      // Context loss can interrupt shader creation before the browser dispatches its loss event.
      if (!webgl2ContextLost(view.canvas)) throw error;
    }
    requestAnimationFrame(frame);
    cpuTimer.end();
  }
  requestAnimationFrame(frame);
}
