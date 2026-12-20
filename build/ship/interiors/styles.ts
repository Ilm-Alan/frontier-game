// The build kits (shared FAMILIES): a design with no authored source takes the kit of its `look`. A kit
// is the recipes its big surfaces carry, the ship finishes of everything else, the
// colours of its screens and aisle lights and the kinds of its practical lamps, and how its walls, ceilings and decks are built (`build`:
//./structure.ts builds each its own way). The helm is a starship deck in every kit: a
// kit whose rooms are homely gives its helm a deck's finish in its own colours (`bridge`; `finishOf`). No kit
// moves a wall, a door, a window or a piece: those are the shell's and the room's.
import { SURFACES, type ShipPaint, type SurfacePaint } from "../parts";
import type { Family } from "../../../src/shared/content";
import type { FixtureKind, GLOW_COLORS } from "../../../src/shared/fixtures";
import type { ScreenRole } from "../../../src/shared/room-kit";
import type { Painting } from "../decor";

const FLEET_WHITE: ShipPaint = { swatch: "arctic", value: [0.75, 1] };

export interface InteriorFinish {
  /** The deck's paint (`tile`), the walls' and the ceilings' (`field`). */
  floor: SurfacePaint;
  wall: SurfacePaint;
  ceiling: SurfacePaint;
  /** Skirting, cornice, door portals, window frames and mullions, the coffers' frames. */
  trim: ShipPaint;
  /** Wall ribs and the panels between them. */
  panel: ShipPaint;
  /** A painted line or band: console edges, hazard bands and bins. */
  accent: ShipPaint;
  /** Kick plates, seams, plinths, grating, the dark of a console. */
  dark: ShipPaint;
  /** Furniture carcasses and consoles' bodies; their tops. */
  body: ShipPaint;
  top: ShipPaint;
  /** Seats and beds; their cushions and bedding. */
  upholstery: ShipPaint;
  cushion: ShipPaint;
  /** Handles, rails, posts, rims, the pad's ring, pipes. */
  metal: ShipPaint;
  /**
   * The kit's lamps and glows, all of the catalogue (src/shared/fixtures.ts): the practical lamps' kind (sconces, work
   * lamps, shelf lights), the screens, the readouts on them and the aisle's guide lights, a hologram's glow, and the
   * kind of a reactor's core. The overhead lamps, coves, strips and guide lights are every kit's (./build.ts).
   */
  practical: FixtureKind;
  screen: keyof typeof GLOW_COLORS;
  glyph: keyof typeof GLOW_COLORS;
  aisle: keyof typeof GLOW_COLORS;
  holo: keyof typeof GLOW_COLORS;
  core: FixtureKind;
  /**
 * The painted picture each screen role shows (a `SCREEN_PICTURES` id in
 * src/shared/screens.ts), drawn over its glass by the client; a role without one keeps its modelled readouts.
   */
  pictures: Partial<Record<ScreenRole, string>>;
  /**
 * The dressing (shared/interior.ts KitDress) in the style: its soft accent (throws), the paintings' scene, the rug
 * (a braided rag rug's bands, or a decor preset stretched to the rug's size), the plant on the deck and the small one
 * on a counter (decor presets).
   */
  dress: {
    soft: ShipPaint; scene: Painting; rug: "SUNSET" | "ROSE" | "CLARET" | `decor:${string}`; plant: string; small: string;
    /** The crew's things: their mugs' glaze, the jacket left over a chair. */
    mug: ShipPaint; jacket: ShipPaint;
  };
  /**
 * How it is built (./structure.ts): FLEET rounded frames, panels with a lit reveal, recessed light lines, grating
 * with a guide light; FRONTIER timber posts, wainscot, wood-framed coffers, brass downlights and sconces.
   */
  build: Family;

  bridge?: Partial<Omit<InteriorFinish, "bridge" | "dress" | "pictures">>;
}

/** The finish `style` gives a space: the bridge's own where it has one, else the rooms'. */
export function finishOf(style: Family, bridge: boolean): InteriorFinish {
  const f = FINISHES[style];
  return bridge && f.bridge ? { ...f, ...f.bridge } : f;
}

export const FINISHES: Readonly<Record<Family, InteriorFinish>> = {
  /** Clean fleet white, bright and calm: white panels under warm-white light, slate frames, teal seats, cyan screens. */
  FLEET: {
    floor: { recipe: "floor-fleet" }, wall: SURFACES.fleetWhite, ceiling: SURFACES.fleetWhite,
    trim: { swatch: "slate", value: [0.45, 0.9] },
    panel: FLEET_WHITE,
    accent: { swatch: "cyan", value: [0.35, 0.75] },
    dark: { swatch: "slate", value: [0.1, 0.4] },
    body: FLEET_WHITE,
    top: { swatch: "slate", value: [0.55, 0.85] },
    upholstery: { swatch: "cyan", value: [0.12, 0.42] },
    cushion: FLEET_WHITE,
    metal: { swatch: "chrome" },
    practical: "WORK_LAMP",
    dress: {
      soft: { swatch: "terracotta", value: [0.35, 0.7] }, scene: "SPIRES", rug: "decor:knit-rug", plant: "decor:fern", small: "decor:succulents",
      mug: { swatch: "cyan", value: [0.35, 0.7] }, jacket: { swatch: "crimson", value: [0.3, 0.6] },
    },
    screen: "screenCool",
    glyph: "glyphAmber",
    aisle: "aisleTeal",
    holo: "holoCyan",
    core: "CORE_CYAN",
    pictures: { VIEW: "FLEET_VIEW_A" },
    build: "FLEET",
  },
  /**
 * Frontier wood and brass: cream walls (lighter and cooler than the boards) over a walnut wainscot and walnut frames,
 * honey boards, red upholstery the one saturated accent, brass fittings, chrome tools, sage in the soft things.
   */
  FRONTIER: {
    floor: SURFACES.oak, wall: SURFACES.cream, ceiling: SURFACES.cream,
    trim: { swatch: "wood", value: [0.04, 0.3] },
    panel: { swatch: "wood", value: [0.12, 0.42] },
    accent: { swatch: "brass" },
    dark: { swatch: "wood", value: [0, 0.16] },
    body: { swatch: "wood", value: [0.15, 0.45] },
    top: { swatch: "cream", value: [0.55, 0.85] },
    upholstery: { swatch: "crimson", value: [0.2, 0.55] },
    cushion: { swatch: "cream", value: [0.8, 1] },
    metal: { swatch: "brass" },
    practical: "BRASS_SCONCE",
    dress: {
      soft: { swatch: "sage", value: [0.35, 0.75] }, scene: "CANYON", rug: "SUNSET", plant: "decor:fern", small: "decor:herb-box",
      mug: { swatch: "cream", value: [0.75, 1] }, jacket: { swatch: "slate", value: [0.1, 0.35] },
    },
    screen: "screenWarm",
    glyph: "glyphTeal",
    aisle: "aisleAmber",
    holo: "holoMint",
    core: "CORE_MINT",

    pictures: { SENSORS: "FRONTIER_SENSORS_A", SENSORS_DESK: "FRONTIER_SENSORS_DESK_A", REACTOR: "FRONTIER_REACTOR_A", REACTOR_DESK: "FRONTIER_REACTOR_DESK_A", NAV: "FRONTIER_NAV_C", HELM_DESK: "FRONTIER_HELM_DESK_A", CHART: "FRONTIER_CHART_A", VIEW: "FRONTIER_VIEW_A" },
    build: "FRONTIER",
    // The bridge a deck: plated deck, cream enamel bulkhead panels on rounded frames with lit reveals (FLEET's build),
    // graphite frames and consoles' darks, slate consoles banded in brass, chrome fittings; the red seats stay.
    bridge: {
      floor: { recipe: "floor-deck" },
      trim: { swatch: "graphite", value: [0.2, 0.5] },
      panel: { swatch: "cream", value: [0.6, 0.9] },
      dark: { swatch: "graphite", value: [0.05, 0.3] },
      body: { swatch: "slate", value: [0.3, 0.65] },
      top: { swatch: "graphite", value: [0.25, 0.55] },
      metal: { swatch: "chrome" },
      build: "FLEET",
    },
  },
};
