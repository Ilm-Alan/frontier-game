// The flight sandbox panel (HELM only): live hull tuning, stop and waypoint teleport.
// "Fly your ship" gets any character flying in
// one step: its ship (granted as quest 1 grants it, if it has none), aboard in Sol, at the helm.
import { SOL } from "../../shared/space";
import { mountFlightTuning } from "./tuning";
import type { SpaceDevHooks } from "../space";
import type { DevHost, DevScene } from "./index";
import { button, el, mountPanel, row } from "./ui";

const BACK_TO_STATION = { address: { kind: "ZONE", id: "FARADAY_STATION" } };
/** A transfer or a placement ends with the next scene mounted; past this it has failed. */
const SCENE_TIMEOUT_MS = 30_000;

/** Resolves once the client shows one of `scenes` (at once if it already does), with the scene it shows. */
export function sceneReached(host: DevHost, ...scenes: DevScene[]): Promise<DevScene> {
  const now = host.scene();
  if (now && scenes.includes(now)) return Promise.resolve(now);
  const { promise, resolve, reject } = Promise.withResolvers<DevScene>();
  const timer = setTimeout(() => {
    stop();
    reject(new Error(`still not in ${scenes.join(" or ")} after ${SCENE_TIMEOUT_MS / 1000} s`));
  }, SCENE_TIMEOUT_MS);
  const stop = host.onScene(next => {
    if (!scenes.includes(next)) return;
    clearTimeout(timer);
    stop();
    resolve(next);
  });
  return promise;
}

/**
 * Aboard the captain's ship in Sol from anywhere: on foot elsewhere, its ship (zone.ship is idempotent) recalled, which
 * puts the captain aboard or at its helm. Resolves with the scene it is in.
 */
async function toShip(host: DevHost): Promise<DevScene> {
  const now = host.scene();
  if (now === "INTERIOR" || now === "HELM") return now;
  if (now !== "ZONE") await sceneReached(host, "ZONE");
  const { shipId, address } = await host.request("zone.ship", {}) as { shipId: string; address: unknown };
  const arrived = sceneReached(host, "INTERIOR", "HELM");
  await host.request("dev.goto", { address, arrival: { kind: "RECALL", shipId, zoneId: null } });
  return arrived;
}

/** On foot aboard the captain's ship from anywhere: toShip, then up from the helm if it put the captain there. */
export async function goAboard(host: DevHost): Promise<void> {
  if (await toShip(host) === "INTERIOR") return;
  const aboard = sceneReached(host, "INTERIOR");
  if (!window.frontierDev?.send?.("helm_leave", {})) {
    aboard.catch(() => {});
    throw new Error("could not leave the helm");
  }
  await aboard;
}

/** From on foot anywhere to flying: toShip, then the helm if it put the captain aboard. */
export async function takeHelm(host: DevHost): Promise<void> {
  if (await toShip(host) === "HELM") return;
  const flying = sceneReached(host, "HELM");
  await host.request("system.helm", {});
  await flying;
}

/** `sandbox`: opened by `?sandbox=flight`, so it takes the helm at once. */
export function mountFlight(host: DevHost, onClose: () => void, sandbox: boolean): () => void {
  const tuning = el("div", "dev-tuning");
  let disposeTuning: (() => void) | null = null;
  const panel = mountPanel(host, {
    title: "Flight sandbox",
    scene: "HELM",
    notice: "The flight sandbox works at the helm: Fly your ship flies it in Sol (granting one if you have none).",
    actions: panel => [
      button("Fly your ship", () => void panel.run(() => takeHelm(host), () => "at the helm")),
      button("Back to the station", () => void panel.run(() => host.request("dev.goto", BACK_TO_STATION))),
    ],
    onClose,
  });

  const target = el("select");
  for (const waypoint of SOL.waypoints.values()) {
    const [low, high] = waypoint.levels;
    target.append(new Option(`${waypoint.name} (${low === high ? `Level ${low}` : `Levels ${low}–${high}`})`, waypoint.id));
  }
  const teleport = button("Teleport", () => {
    const waypointId = target.value;
    void panel.run(() => host.request("system.teleport", { waypointId }), () => `at ${waypointId}`);
  });
  const stop = button("Stop", () => void panel.run(() => host.request("system.stop", {}), () => "stopped"));
  const travel = row("Go to", [target, teleport]);
  const buttons = el("div", "dev-row dev-buttons");
  buttons.append(stop);
  panel.body.append(buttons, travel, tuning);
  // Space's tuning panel lives while at the helm; its ops' errors also show in this panel's status line.
  panel.start(active => {
    disposeTuning?.();
    disposeTuning = active
      ? mountFlightTuning(tuning, (op, args) => {
        const request = host.request(op, args as Record<string, unknown>);
        void panel.run(() => request);
        return request;
      }, options => (window.frontierDev?.space as SpaceDevHooks | undefined)?.collisions(options))
      : null;
  });

  if (sandbox) void panel.run(() => takeHelm(host), () => "at the helm");

  return panel.dispose;
}
