import "./dev.css";
import { mountCombat } from "./combat";
import { mountFlight } from "./flight";
import { installGroundHooks, type DevGame } from "./ground";
import { mountLook } from "./look";
import { button, el } from "./ui";
import { rectIn, setStyle } from "../hud/dom";
import { CONTENT } from "../../shared/content";
import { mainPad } from "../../shared/pads";

export type DevScene = "ZONE" | "INTERIOR" | "HELM";

export interface DevHost {
  /** Sends `dev { id, op, args }`; resolves dev_result.result, rejects with its error. */
  request(op: string, args?: Record<string, unknown>): Promise<unknown>;
  scene(): DevScene | null;
  onScene(listener: (scene: DevScene) => void): () => void;
  /** #dev-layer, the overlay above the HUD; the dev bar starts here and the HUD layout docks it beside Comms. */
  root: HTMLElement;
  /** The player's frame column: sandbox panels open under its current height. */
  frames: HTMLElement;
  /** What the shot tools' ground hooks read of the game. */
  game: DevGame;
}

interface FrontierDev {
  op(name: string, args?: Record<string, unknown>): Promise<unknown>;
  space?: unknown;
  ground?: unknown;
  /** Sends a game op as the client would (scenarios: `decor_place`, `pet_pet`); false when offline or transferring. */
  send?: (op: string, d: unknown) => boolean;
}

declare global {
  interface Window { frontierDev?: FrontierDev }
}

type PanelId = "combat" | "flight" | "look";
/** Each panel mounts itself into host.root and returns its dispose; `sandbox` when `?sandbox=` opened it. */
const PANELS: Record<PanelId, { label: string; mount: (host: DevHost, onClose: () => void, sandbox: boolean) => () => void }> = {
  combat: { label: "Combat", mount: mountCombat },
  flight: { label: "Flight", mount: mountFlight },
  look: { label: "Look", mount: mountLook },
};

/**
 * Installs window.frontierDev and the dev bar; `?sandbox=combat|flight` opens that panel (flight flies to
 * Sol first), `?look` the look lab (look.ts: its spot and finishes from the URL).
 */
export function mountDev(host: DevHost): () => void {
  // Space may have attached `space` already: keep the object, set `op`, then the ground hooks and `send`.
  window.frontierDev = Object.assign(window.frontierDev ?? {}, {
    op: (name: string, args?: Record<string, unknown>) => host.request(name, args),
  });
  const removeGround = installGroundHooks(host.game);

  const bar = el("div", "dev-bar");
  bar.append(el("span", "dev-bar-title", "DEV"));
  const buttons = {} as Record<PanelId, HTMLButtonElement>;
  let open: { id: PanelId; dispose: () => void } | null = null;
  const close = () => {
    if (!open) return;
    open.dispose();
    buttons[open.id].classList.remove("dev-on");
    open = null;
  };
  const show = (id: PanelId, sandbox = false) => {
    const same = open?.id === id;
    close();
    if (same) return;
    open = { id, dispose: PANELS[id].mount(host, close, sandbox) };
    buttons[id].classList.add("dev-on");
  };
  for (const id of Object.keys(PANELS) as PanelId[]) {
    buttons[id] = button(PANELS[id].label, () => show(id));
    bar.append(buttons[id]);
  }
  // Not a panel: grants every ship unlock the captain lacks (hulls, rooms, decor, moods, upgrade tiers in order), for
  // trying refits on a fresh captain; answered on the button itself.
  const unlock = button("Unlock all", () => {
    const scene = host.scene();
    if (!scene) return;
    unlock.disabled = true;
    host.request(`${scene === "ZONE" ? "zone" : "system"}.unlocks.all`, {})
      .then(result => `${typeof result === "object" && result && "granted" in result ? String(result.granted) : "all"} unlocked`,
        error => String(error instanceof Error ? error.message : error))
      .then(text => {
        unlock.textContent = text;
        setTimeout(() => { unlock.textContent = "Unlock all"; unlock.disabled = false; }, 2500);
      });
  });
  bar.append(unlock);
  // Nor this: beams you onto any zone's main pad, a zone no station reaches yet included.
  const beam = el("select");
  beam.append(new Option("Beam to…", ""), ...Object.values(CONTENT.zones).map(zone => new Option(zone.name, zone.id)));
  beam.addEventListener("change", () => {
    const zone = CONTENT.zones[beam.value];
    beam.value = "";
    beam.blur();
    if (zone) host.request("dev.goto", { address: { kind: "ZONE", id: zone.id }, arrival: { kind: "BEAM", padId: mainPad(zone).id } }).catch(console.error);
  });
  bar.append(beam);
  host.root.append(bar);
  const positionPanel = () => setStyle(host.root, "--dev-panel-top",
    `${rectIn(host.frames, host.root).bottom + 12}px`);
  const observer = new ResizeObserver(positionPanel);
  observer.observe(host.frames);
  positionPanel();

  const params = new URLSearchParams(location.search), sandbox = params.get("sandbox");
  if (sandbox === "combat" || sandbox === "flight") show(sandbox, true);
  else if (params.has("look")) show("look", true);
  return () => {
    close();
    removeGround();
    observer.disconnect();
    bar.remove();
    host.root.style.removeProperty("--dev-panel-top");
  };
}
