// Cache socket beacons: the same restrained warm pulse in flight and authored review shots.
// The halo holds its angular size at 1–2 km; depletion removes the invitation, not the permanent socket lamp.
import type { SceneRenderer } from "../../engine/scene";
import { distance, rightOf, scale, upOf, type Quat, type Vec3 } from "../../shared/flight";
import { glowLight } from "../../shared/look";
import { SOL } from "../../shared/space";

const LAMPS = SOL.sites.flatMap(site => site.cache ? [{ siteId: site.id, nodeId: site.cache.rock.id, position: site.cache.lamp }] : []);
const REACH = 3000;

export function drawCacheLights(renderer: SceneRenderer, eye: Readonly<Vec3>, view: Readonly<Quat>, seconds: number,
  broken?: ReadonlySet<string>, only?: readonly string[]): void {
  const right = rightOf(view), up = upOf(view), halo = glowLight("cacheHalo"), core = glowLight("cacheCore");
  // Six seconds per cycle, three seconds lit with a soft rise/fall; no hard flicker or strobe.
  const pulse = Math.max(0, Math.cos(seconds * Math.PI / 3)) ** 2;
  for (const lamp of LAMPS) {
    if (broken?.has(lamp.nodeId) || only && !only.includes(lamp.siteId)) continue;
    const gap = distance(eye, lamp.position);
    if (gap > REACH) continue;
    const level = (0.15 + 0.85 * pulse) * Math.min(1, (REACH - gap) / 500);
    const haloSize = Math.max(3, gap * 0.016) / 2, coreSize = Math.max(1, gap * 0.006) / 2;
    const center = renderer.space.local(lamp.position);
    renderer.forward.add({ center, right: scale(right, haloSize), up: scale(up, haloSize),
      color: [halo[0] * level, halo[1] * level, halo[2] * level, 1], shape: "disc", blend: "add", softness: 1 });
    renderer.forward.add({ center, right: scale(right, coreSize), up: scale(up, coreSize),
      color: [core[0] * level, core[1] * level, core[2] * level, 1], shape: "disc", blend: "add", softness: 1 });
  }
}
