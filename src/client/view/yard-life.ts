// One of Ellis Yard's stray maintenance drones on its round through Mara's workshop and the Berth, a real maintenance
// drone in sight for good. The crew's server-clock path sampler keeps it in step for every captain; no entity, combat
// target or network traffic is needed.
import { machineScale } from "../../shared/machine-model";
import { Pose } from "../anim/pose";
import type { Actors } from "./actors";
import { sampleTrack, YARD_DRONE } from "../../shared/crew-stories";

export interface YardLife {
  setVisible(on: boolean): void;
  update(serverNow: number): void;
  /** The drone goes (its zone left). */
  dispose(): void;
}

/** Its head's sweep either side, radians: a glance as it rolls, a slow look round where it stops. */
const GLANCE = 0.12, LOOK = 0.6;

export async function createYardLife(actors: Pick<Actors, "rigged">, roamer: string): Promise<YardLife> {
  const drone = await actors.rigged("machines", `machine:${roamer}`);
  const pose = new Pose("CART");
  const s = machineScale({ id: roamer });
  const wheels = ["WheelFront.L", "WheelRear.L", "WheelFront.R", "WheelRear.R"].map(name => pose.slot(name) * 4);
  const head = pose.slot("BotHead") * 4;
  let visible = false, held: number | null = null;
  if ((typeof __FRONTIER_DEV__ === "undefined" || __FRONTIER_DEV__) && new URLSearchParams(location.search).has("dev")) {
    const host = window as unknown as { frontierDev?: { yard?: { hold(seconds: number | null): void } } };
    (host.frontierDev ??= {}).yard = { hold: seconds => { held = seconds; } };
  }
  drone.setVisible(false);
  return {
    setVisible(on) {
      visible = on;
      drone.setVisible(on);
    },
    update(serverNow) {
      if (!visible) return;
      const { period, track } = YARD_DRONE;
      const t = ((held ?? serverNow / 1000) % period + period) % period;
      const sample = sampleTrack(track, t, period);
      const spin = sample.travelled * Math.PI / (0.65 * s);
      for (const slot of wheels) { pose.rot[slot] = Math.sin(spin / 2); pose.rot[slot + 3] = Math.cos(spin / 2); }
      const still = 1 - Math.min(1, Math.hypot(sample.velocity[0], sample.velocity[1]) / 0.5);
      const look = (GLANCE + (LOOK - GLANCE) * still) * Math.sin(t * 1.1);
      pose.rot[head + 1] = Math.sin(look / 2);
      pose.rot[head + 3] = Math.cos(look / 2);
      drone.place(sample.at, sample.heading);
      drone.pose(pose);
      drone.update();
    },
    dispose: () => drone.dispose(),
  };
}
