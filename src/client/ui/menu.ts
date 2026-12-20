// The System window (Esc when nothing else is open, or its button at the bottom right): settings, feedback and log out,
// which starts the server's countdown and cancels it while it runs. Actions that have a key (Mouselook, Explore ship)
// stay on their keys.
import type { ConnectionStatus } from "../net/connection";
import { millis } from "../../shared/format";
import { h } from "../hud/dom";
import { windowFrame } from "../hud/window-frame";
import { copyTable, registerWords, say, template } from "../../shared/copy";
import { localLink } from "../net/local";
import { downloadCaptain } from "./play";

export interface MenuHost {
  settings(): void;
  /** Opens the feedback dialog (ui/feedback.ts). */
  feedback(): void;
  logout(): void;
}

export interface Menu {
  readonly element: HTMLElement;
  toggle(open?: boolean): void;
  /** The connection's state, and its round trip once measured, in the title bar. */
  status(status: ConnectionStatus, rttMs: number | null): void;
  visit(visit: { ownerName: string; shipName: string } | null): void;
  /** A log-out countdown runs: the menu closes to show it, and its button cancels it when reopened. */
  logoutRunning(running: boolean): void;
}

const STATUS_WORDS: Record<ConnectionStatus, string> = registerWords("connection status", "control", { CONNECTING: "Connecting…", CONNECTED: "Connected", DISCONNECTED: "Offline" }, Object.values);
const MENU_TEXT = copyTable("menu text", "control", {
  VISITING: template((owner: string, ship: string) => `Visiting ${owner} aboard ${ship}.`, ["Rosa Ellis", "Kingfisher"]),
  CANCEL_LOGOUT: "Cancel logout",
  LOG_OUT: "Log out",
});

/** The menu panel; `button` (its button in the row) shows it pressed while it's open. */
export function createMenu(host: MenuHost, button: HTMLElement): Menu {
  const frame = windowFrame({ tag: "div", id: "menu-panel", title: "System", place: "centre", close: () => menu.toggle(false),
    head: [h("div.menu-titles", null, h("h2", null, "System"))] });
  const element = frame.root;
  frame.head.querySelector(".menu-titles")!.insertAdjacentHTML("beforeend", `
        <span class="menu-status" data-status="CONNECTING"><span class="menu-status-label">Connecting…</span> <strong hidden></strong></span>`);
  element.insertAdjacentHTML("beforeend", `
    <div class="menu-actions">
      <p class="menu-visit" hidden></p>
      <button type="button" class="secondary menu-settings">Settings</button>
      <button type="button" class="secondary menu-feedback">Feedback</button>
      <button type="button" class="secondary menu-export">Export save</button>
      <button type="button" class="secondary menu-logout">Log out</button>
    </div>`);
  const line = element.querySelector<HTMLElement>(".menu-status")!;
  const statusLabel = line.querySelector<HTMLElement>(".menu-status-label")!;
  const statusValue = line.querySelector<HTMLElement>("strong")!;
  const visiting = element.querySelector<HTMLElement>(".menu-visit")!;
  const logout = element.querySelector<HTMLButtonElement>(".menu-logout")!;
  const exportButton = element.querySelector<HTMLButtonElement>(".menu-export")!;
  const feedback = element.querySelector<HTMLButtonElement>(".menu-feedback")!;
  exportButton.onclick = async () => {
    exportButton.disabled = true;
    try { await downloadCaptain(!!localLink); }
    catch { exportButton.textContent = "Couldn't export save"; }
    finally { exportButton.disabled = false; }
  };
  const menu: Menu = {
    element,
    toggle(open = element.hidden === true) {
      element.hidden = !open;
      button.setAttribute("aria-pressed", String(open));
      feedback.hidden = !!localLink;
      exportButton.textContent = "Export save";
    },
    status(status, rttMs) {
      line.dataset.status = status;
      if (localLink) {
        statusLabel.textContent = STATUS_WORDS.DISCONNECTED;
        statusValue.hidden = true;
        return;
      }
      const measured = status === "CONNECTED" && rttMs !== null;
      statusLabel.textContent = measured ? "Ping" : STATUS_WORDS[status];
      statusValue.hidden = !measured;
      statusValue.textContent = measured ? millis(rttMs) : "";
    },
    visit(visit) {
      visiting.hidden = !visit;
      visiting.textContent = visit ? say(MENU_TEXT, "VISITING", visit.ownerName, visit.shipName) : "";
    },
    logoutRunning(running) {
      logout.textContent = running ? MENU_TEXT.CANCEL_LOGOUT : MENU_TEXT.LOG_OUT;
      if (running) menu.toggle(false);
    },
  };
  // Settings and Feedback stand where this window does, so opening either closes it (hud/windows.ts).
  element.querySelector<HTMLButtonElement>(".menu-settings")!.onclick = () => host.settings();
  feedback.onclick = () => host.feedback();
  logout.onclick = () => host.logout();
  return menu;
}
