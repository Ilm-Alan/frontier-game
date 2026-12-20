import { copyTable, say, type Said } from "../../shared/copy";
import { createFlightHud, HELM_PROMPTS } from "../space/hud";
import { symbolFor } from "./symbols";
import { levelTone } from "./units";
import { createTargetHud } from "../space/target-hud";
import type { Tip } from "./tooltip";
import { createFightHud } from "../space/fight-hud";
import { createRaceHud } from "../space/race-hud";
import { finishText } from "../space/race";
import type { DockedPanel, Hud } from "./index";
import { layoutHudNow } from "./layout";
import { TransporterPanel } from "./transporter";
import { createStarMap } from "../space/starmap";
import { add } from "../../shared/flight";
import { SOL } from "../../shared/space";
import { SOL_RACES } from "../../shared/race";
import { CONTENT } from "../../shared/content";
import type { Notices } from "../ui/notices";

/** Chat lines the gallery's fixtures say. */
export const GALLERY_LINES = copyTable("gallery chat lines", "chat", {
  UPGRADES: "Ship upgrades are available from Rosa Ellis.",
  UNLOCKED: "Unlocked Pioneer.",
});

/** A long dropped salvage: more kinds than a loss recap names, so it ends "+N more". */
export const LOST_SALVAGE = { IRON_ORE: 38, WELD_TIP: 22, FUSE_CLIP: 14, ARC_CELL: 12, CUTTER_CONTACTS: 9, BRAKE_SHOE: 6, COBALT_ORE: 4, DRONE_CORE: 2, CLOCKWORK_MUSIC_BOX: 1 };
/** The helm's rank fixture, its captain level 4: an unmarked enemy, an elite and the two bosses (name, level, the level's colour against 4, star). */
const RANKED = ([["Shadow Raider", 4, null], ["Blockade Warden", 7, "elite"], ["Pirate Marauder", 6, "boss"], ["Colossus", 9, "boss"]] as const)
  .map(([name, level, star]) => [name, level, levelTone(4, level), star] as const);
// Re-fixturing keeps one real dock registration per HUD, as a live helm scene does.
let refreshHelm: (() => void) | undefined;
/** Refresh projected markers after any later gallery dock changes, as the live frame does. */
export function galleryHelmFrame() { refreshHelm?.(); }
const transporters = new WeakMap<Hud, { panel: TransporterPanel; dock: DockedPanel }>();

/** The real helm instruments, populated without a renderer or server; `hover` shows the ship bar's tooltips. */
export function galleryHelm(hud: Hud, state: string, centred: () => boolean, hover: (element: HTMLElement | null, tip: Tip | null) => void,
  notices: Notices, system: (text: Said<"chat">) => void, showTransporter: boolean) {
  const fit = state === "helm-fit" || state === "helm-fit-race" || state.startsWith("helm-transporter");
  const racing = state === "helm-race" || state === "helm-fit-race";
  const briefing = state === "helm-race-briefing";
  /** The rank family at the helm: an unmarked enemy, an elite and the two bosses on plates, the Colossus targeted. */
  const ranks = state === "helm-ranks";
  hud.show("HELM");
  const layer = document.createElement("div");
  layer.id = "scene-layer";
  document.body.append(layer);
  const map = state.startsWith("starmap-") ? createStarMap(layer, { select() {} }) : undefined;
  if (map) {
    const region = SOL.exploration.find(region => region.id === "YARD_LIGHTS")!;
    const ship = add(SOL.structures[0]!.position, [0, 200, -600]);
    map.toggle(true);
    map.update({
      ship, hull: null, forward: [0, 0, -1],
      // Charted: every place found, at its actual world position.
      discovered: new Set(state === "starmap-empty" ? [] : state === "starmap-charted" ? SOL.waypoints.keys() : region.places),
      course: state === "starmap-course" ? { kind: "WAYPOINT", waypointId: "LUNAR_HIGHPORT" }
        : state === "starmap-body-course" ? { kind: "BODY", bodyId: "LUNA" } : null,
      quests: state === "starmap-course" ? [{ id: "LUNAR_HIGHPORT", label: "Beyond the Bow", waypointId: "LUNAR_HIGHPORT", position: SOL.waypoints.get("LUNAR_HIGHPORT")!.position }] : [],
    });
  }
  const flight = createFlightHud(layer, { interact() {} });
  const target = createTargetHud(layer, { ability() {}, hover });
  const fight = createFightHud(layer, () => {});
  fight.identity("Wayfarer", 4);
  const race = createRaceHud(layer);
  // Set the reserved heading width before the fixture's single instrument update draws its canvas.
  layoutHudNow();
  const referenceUp: [number, number, number] = [0, Math.cos(12 * Math.PI / 180), Math.sin(12 * Math.PI / 180)];
  const drawFlight = () => {
    const world: [number, number, number] = [0, 0, 0];
    fight.centred(centred());
    // A collision has cut the throttle with the ship still moving, the ladder red over the setting; otherwise cruising
    // steady at the throttle's speed.
    const cut = state === "helm-throttle-cut";
    const transportPriority = state === "helm-transport-priority", warpPriority = state === "helm-flight-priority";
    const warp = state === "helm-warp-unready" || state === "helm-warp-ready" || warpPriority;
    const warpReady = state === "helm-warp-ready" || warpPriority;
    const stopped = cut || transportPriority;
    flight.update({ speed: cut ? 38 : transportPriority ? 0 : warpReady ? 150 : 105, topSpeed: 150,
      throttle: stopped ? 0 : warpReady ? 1 : .7,
      travel: null, heading: 82, pitch: 12, referenceUp,
      markers: ranks ? RANKED.map(([name, level, difficulty, star], i) => ({ id: `ranked-${i}`, name, kind: "HOSTILE" as const,
        disposition: "hostile" as const, level, difficulty, star, vital: { kind: "shields" as const, share: 1 - i * .15 }, extent: 18 + i * 4,
        distance: 700 + i * 150, angleFromCentre: 0, selected: i === 3, targeted: i === 3, x: innerWidth * (.26 + i * .13), y: innerHeight * .46,
        onScreen: true, angle: 0, known: true, position: world }))
      : fit ? [
        { id: "gathering-field", name: "Iron field", kind: "WAYPOINT", icon: "field",
          distance: 100, angleFromCentre: 0, navigation: true, x: innerWidth * .42, y: innerHeight * .48,
          onScreen: true, angle: 0, known: true, position: world },
        { id: "shared-anchor", name: "Gantry Works", kind: "WAYPOINT", icon: "works",
          distance: 1200, angleFromCentre: 0,
          navigation: true, x: innerWidth * .62, y: innerHeight * .4, onScreen: true, angle: 0, known: true, position: world },
        { id: "rock", name: "Iron", kind: "RESOURCE", icon: "mineral", extent: 6,
          distance: 90, angleFromCentre: 0, x: innerWidth * .5, y: innerHeight * .6, onScreen: true, angle: 0, known: true, position: world },
        { id: "cutter", name: "Pirate Cutter", kind: "HOSTILE", vital: { kind: "shields", share: .6 }, extent: 30,
          distance: 900, angleFromCentre: 0, selected: true, targeted: true, x: innerWidth * .6, y: innerHeight * .55, onScreen: true, angle: 0, known: true, position: world },
        { id: "captain", name: "Wayfarer", kind: "SHIP", extent: 14,
          distance: 1100, angleFromCentre: 0, x: innerWidth * .72, y: innerHeight * .64, onScreen: true, angle: 0, known: true, position: world },
        ...(["GUIDE", "WAYPOINT", "SHIP", "HOSTILE"] as const).map((kind, i) => ({
          id: `edge-${kind}`, name: ["Trade rendezvous", "Race start", "Wayfarer", "Pirate cutter"][i]!,
          kind, icon: kind === "WAYPOINT" ? symbolFor("race", "START").mark : undefined, role: kind === "WAYPOINT" ? symbolFor("race", "START").role : undefined, fighting: kind === "HOSTILE",
          distance: 4200 + i * 100, angleFromCentre: 1, navigation: kind === "WAYPOINT",
          destination: kind === "GUIDE", x: innerWidth - 46, y: innerHeight * .6, onScreen: false, angle: 2,
          edgeAim: { x: innerWidth * 2, y: innerHeight * .6 }, known: true, position: world,
        })),
        // Enemies fighting you off the right edge, low, and a target off the left: its plate slid to the edge.
        ...[1.3, 1.5].map((reach, i) => ({ id: `fighting-${i}`, name: "Scout Drone", kind: "HOSTILE" as const, disposition: "hostile" as const,
          fighting: true, selected: false, distance: 410 + i * 110, angleFromCentre: 2, x: innerWidth - 46, y: innerHeight - 46, onScreen: false, angle: 2.4,
          edgeAim: { x: innerWidth * reach, y: innerHeight * 1.6 }, known: true, position: world })),
        { id: "edge-target", name: "Cobalt", kind: "RESOURCE", icon: "mineral", vital: { kind: "health", share: .7 }, selected: true, targeted: true,
          distance: 640, angleFromCentre: 2, x: 46, y: innerHeight * .3, onScreen: false, angle: -Math.PI / 2,
          edgeAim: { x: -innerWidth, y: innerHeight * .3 }, known: true, position: world },
      ] : [],
      impact: 0,
      // The stable transporter action remains available to attempt while the ship still moves.
      warp: warp ? { text: say(HELM_PROMPTS, "WARP", "Mars"), ready: warpReady } : null,
      dock: state === "helm-no-action" || state.startsWith("helm-warp-") ? null
        : { name: "Faraday Station", stopped: !cut && !warpPriority, beam: null } });
  };
  refreshHelm = drawFlight;
  drawFlight();
  const [rankedName, rankedLevel, , rankedStar] = RANKED[3]!;
  target.update(ranks ? { name: rankedName, level: rankedLevel, star: rankedStar, disposition: "hostile", tapped: false,
    bars: [{ label: "SHIELDS", share: .55, kind: "shields" }], gap: 0, bounds: null, turn: null }
    : { name: "Pirate Cutter", level: 4, star: null, disposition: "hostile", tapped: false,
    bars: [{ label: "SHIELDS", share: .6, kind: "shields" }],
    gap: 0, bounds: null, turn: null },
    [{ slot: 1, abilityId: null, name: "Guns", kind: "GUNS" as const, target: "HOSTILE" as const, cooldownMs: 0, readyAt: 0, range: 1000, damage: 12, interval: 0.16 },
      { slot: 2, abilityId: "MISSILE_VOLLEY", name: "Missile Volley", kind: "VOLLEY" as const, target: "HOSTILE" as const, cooldownMs: 12_000, readyAt: 1_004_000, range: 1000, damage: 45, missiles: 4, speed: 420 },
      { slot: 3, abilityId: "FIELD_REPAIR", name: "Field Repair", kind: "FIELD_REPAIR" as const, target: "FRIENDLY" as const, cooldownMs: 8_000, readyAt: 0, range: 1000, restore: 120 },
      { slot: 4, abilityId: "BULKHEAD", name: "Bulkhead", kind: "BULKHEAD" as const, target: "SELF" as const, cooldownMs: 30_000, readyAt: 1_012_000, range: 0, kept: 0.6, seconds: 8 },
      { slot: 5, abilityId: "EMP", name: "EMP", kind: "EMP" as const, target: "HOSTILE" as const, cooldownMs: 20_000, readyAt: 0, range: 1000, lockout: 6 }],
    true, 1_000_000, 4);
  fight.update({ share: .8, points: { value: 968, max: 1210 } }, false);
  race.show(racing || briefing);
  race.update({ run: state === "helm-fit-race" ? { clock: "1:24.27", armed: false } : null });
  let transporterFixture = showTransporter ? transporters.get(hud) : undefined;
  if (!showTransporter) transporters.get(hud)?.panel.setOpen(false);
  if (showTransporter && !transporterFixture) {
    const panel = new TransporterPanel(() => 0, () => { panel.setOpen(false); dock.fit(); }, () => {}, () => "gallery-captain");
    const dock = hud.dockPanel(panel.root);
    transporterFixture = { panel, dock };
    transporters.set(hud, transporterFixture);
  }
  const transporter = transporterFixture?.panel;
  if (transporter) {
    transporter.setOpen(true);
    const places = Object.values(CONTENT.zones)
      .flatMap(zone => zone.pads.map(pad => ({ kind: "PAD" as const, id: pad.id, zoneId: zone.id, name: pad.name })));
    const count = Number(/pads-(\d+)/.exec(state)?.[1] ?? 1);
    transporter.update({ destinations: Array.from({ length: count }, (_, i) => places[i % places.length]!), blocked: null });
    transporterFixture!.dock.fit();
  }
  if (fit) hud.message("salvage_scooped", { itemId: "IRON_ORE", count: 3, fragmentId: "gallery-fit-ore", position: [0, 0, 0] });
  if (state === "helm-notices") {
    hud.message("item_received", { itemId: "CLOCKWORK_MUSIC_BOX", count: 1, source: "LOOT" });
    system(GALLERY_LINES.UPGRADES);
    hud.message("salvage_scooped", { itemId: "IRON_ORE", count: 3, fragmentId: "gallery-ore", position: [0, 0, 0] });
    hud.message("xp_gain", { amount: 311, source: "PICKUP", sourceId: "gallery-ore" });
    notices.discovery("Faraday Loop");
  }
  if (state === "helm-race") {
    // A first gold finish as the server pays it: the course's own purse and XP, and all three medal milestones.
    const loop = SOL_RACES.get("FARADAY_LOOP")!, { gold, silver, bronze } = loop.bonuses;
    system(finishText({ raceId: loop.id, ms: 39_512, medal: "GOLD", credits: loop.credits, xp: loop.xp,
      bonusCredits: gold.credits + silver.credits + bronze.credits, bonusXp: gold.xp + silver.xp + bronze.xp }, 44_100));
  }
  if (briefing) race.browse(SOL_RACES.get("FARADAY_LOOP")!, 44_100);
  if (state === "helm-destroyed") {
    hud.message("ship_destroyed", { items: LOST_SALVAGE });
    hud.message("ship_state", { derelict: 1_300_000 });
  }
  layoutHudNow();
  layoutHudNow();
  drawFlight();
  // The ship bar's tooltip, as the pointer over the volley tile shows it (the layout has moved the bar into its slot).
  if (state === "helm-ability-tip") document.querySelectorAll(".space-tile")[1]?.dispatchEvent(new PointerEvent("pointerenter"));
  // Like the game loop, refresh projected positions after layout/scroll sizes settle.
  let settleFrame = 0;
  function markerFrame() {
    drawFlight();
    settleFrame = requestAnimationFrame(markerFrame);
  }
  settleFrame = requestAnimationFrame(markerFrame);
  return () => { refreshHelm = undefined; cancelAnimationFrame(settleFrame); hover(null, null); transporter?.setOpen(false); transporterFixture?.dock.fit(); map?.dispose(); flight.dispose(); fight.dispose(); race.dispose(); layer.remove(); };
}

/** The ship's frame aboard, as the cabin shows it over the captain's buffs. */
export function galleryAboard(centred: boolean) {
  const layer = document.createElement("div");
  layer.id = "scene-layer";
  document.body.append(layer);
  const fight = createFightHud(layer, () => {});
  fight.identity("Adelinde", 4);
  fight.show("ABOARD");
  fight.centred(centred);
  fight.update({ share: .8, points: { value: 968, max: 1210 } }, false);
  layoutHudNow();
  return () => { fight.dispose(); layer.remove(); };
}
