import "../../src/client/hud/hud.css";
import "../../src/client/style.css";
import { createMap } from "../../src/client/ui/map";
import { CONTENT } from "../../src/shared/content";
import { zonePlaces } from "../../src/shared/discovery";
import { createStarMap } from "../../src/client/space/starmap";
import { SOL } from "../../src/shared/space";
import type { NavigationTarget } from "../../src/shared/waypoint";

const controls = document.createElement("div");
controls.style.cssText = "width:900px;height:600px";
const zoom = document.createElement("button");
zoom.className = "map-zoom-in";
zoom.textContent = "+";
controls.append(zoom);
const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
svg.classList.add("map-view");
controls.append(svg);
document.body.append(controls);
const map = createMap(svg, controls);
map.setZone("ELLIS_YARD");
map.discoveries(zonePlaces("ELLIS_YARD").map(place => place.key));
const yard = CONTENT.zones.ELLIS_YARD!, registry = yard.interactables.find(({ id }) => id === "HULL_REGISTRY")!;
const shipwright = yard.npcs.find(({ npc }) => npc === "ELLIS_YARD_SHIPWRIGHT")!, mara = yard.npcs.find(({ npc }) => npc === "MARA_ELLIS")!;
map.update([...mara.position], 0, [
  { id: "PAPERWORK:SIGN", label: "Sign the registry", position: [...registry.position], kind: "OBJECTIVE", targetIds: [], tracked: true },
  { id: "ELLIS_YARD_SHIPWRIGHT", label: "Shipwright", position: [...shipwright.position], kind: "CONTACT", contactState: "OFFER", targetIds: ["ELLIS_YARD_SHIPWRIGHT"], tracked: false },
]);
map.fit();
function mountStarMapFixture() {
  controls.hidden = true;
  const layer = document.createElement("div");
  document.body.append(layer);
  const selected: (NavigationTarget | null)[] = [];
  const starMap = createStarMap(layer, { select: target => selected.push(target) });
  return {
    selected,
    show(id: string, known: boolean) {
      selected.length = 0;
      starMap.reset();
      starMap.update({ ship: SOL.structures[0]!.position, hull: null, forward: [0, 0, -1],
        discovered: new Set(known ? SOL.waypoints.keys() : []), course: null,
        quests: [{ id, waypointId: id, label: "Quest destination", position: SOL.waypoints.get(id)!.position }] });
      starMap.toggle(true);
    },
  };
}
Object.assign(window, { frontierReady: true, mountStarMapFixture });
