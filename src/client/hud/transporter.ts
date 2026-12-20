import type { Said } from "../../shared/copy";
import type { CommandResult, Destination, NavigationBlock } from "../../shared/protocol";
import { isRecord } from "../../shared/protocol/envelope";
import { CONTENT } from "../../shared/content";
import { TRAVEL_TEXT } from "../../shared/refusals";
import { hullBanner, padBanner } from "../../shared/art";
import { artVersion, bannerArtHtml } from "./art";
import { h, setHidden, setText } from "./dom";
import { windowFrame, type WindowFrame } from "./window-frame";

/** Where a beam can go from here, as the server lists it. */
export interface DestinationList { destinations: readonly Destination[]; blocked: NavigationBlock | null }

export function nowhere(list: DestinationList): Said<"feedback"> | null {
  return list.destinations.length ? null : TRAVEL_TEXT[list.blocked ?? "NOT_DOCKED"];
}

/** Character-local destinations, newest first; zone is part of a pad's identity. */
const USED_MOST = 24;
interface TravelMemory { recent: string[]; pads: Map<string, string> }
const usedByCharacter = new Map<string, TravelMemory>();
const usedKey = (characterId: string) => `frontier.beamed.${characterId}`;
type DestinationIdentity = { kind: "SHIP"; id: string } | { kind: "PAD"; zoneId: string; id: string };
const destinationKey = (destination: DestinationIdentity) => destination.kind === "PAD"
  ? JSON.stringify(["PAD", destination.zoneId, destination.id]) : JSON.stringify(["SHIP", destination.id]);
function travelMemory(characterId: string): TravelMemory {
  const cached = usedByCharacter.get(characterId);
  if (cached) return cached;
  const memory: TravelMemory = { recent: [], pads: new Map() };
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(usedKey(characterId)) ?? "null");
    if (isRecord(stored)) {
      if (Array.isArray(stored.recent))
        memory.recent = [...new Set(stored.recent.filter((id): id is string => typeof id === "string"))].slice(0, USED_MOST);
      if (Array.isArray(stored.pads)) for (const pad of stored.pads)
        if (Array.isArray(pad) && pad.length === 2 && typeof pad[0] === "string" && typeof pad[1] === "string")
          memory.pads.set(pad[0], pad[1]);
    }
  } catch { /* Missing or unavailable storage leaves authority's first entry selected. */ }
  usedByCharacter.set(characterId, memory);
  return memory;
}
/** Remember an explicit choice or authoritative arrival, including guests carried down by their host. */
export function rememberDestination(characterId: string, destination: DestinationIdentity) {
  const id = destinationKey(destination), memory = travelMemory(characterId);
  if (memory.recent[0] === id && (destination.kind === "SHIP" || memory.pads.get(destination.zoneId) === destination.id)) return;
  memory.recent = [id, ...memory.recent.filter(other => other !== id)].slice(0, USED_MOST);
  if (destination.kind === "PAD") memory.pads.set(destination.zoneId, destination.id);
  try {
    localStorage.setItem(usedKey(characterId), JSON.stringify({ recent: memory.recent, pads: [...memory.pads] }));
  } catch { /* The pick still works this session. */ }
}
/** Recent offered places win; otherwise owners return to their zone's last pad, and guests to their own ship. */
export function preferredDestination(characterId: string | null, destinations: readonly Destination[]): Destination | null {
  const memory = characterId ? travelMemory(characterId) : null, ids = memory?.recent ?? [];
  let best: Destination | null = null, rank = Infinity;
  for (const destination of destinations) {
    const at = ids.indexOf(destinationKey(destination));
    if (at >= 0 && at < rank) { best = destination; rank = at; }
  }
  if (best) return best;
  const first = destinations[0] ?? null;
  if (first?.kind === "PAD") {
    const last = memory?.pads.get(first.zoneId);
    return destinations.find(destination => destination.kind === "PAD" && destination.zoneId === first.zoneId && destination.id === last) ?? first;
  }
  return first;
}

export class DestinationTiles {
  readonly root = h("div.destinations");
  private readonly reason = h("p.destination-reason", { hidden: true });
  readonly list = h("ul.destination-list", { "data-scroll": "" });
  private shown: DestinationList | null = null;
  /** What the tiles were last drawn from: the server lists them again every second or so, mostly unchanged. */
  private drawn = "";
  private pending: { seq: number; destination: Destination; characterId: string | null } | null = null;
  private readonly buttons = new Map<string, HTMLButtonElement>();

  /** `waiting`: what shows until the server's list arrives. */
  constructor(private readonly go: (destination: Destination) => number, private readonly waiting: string,
    private readonly prepare: (destination: Destination) => void, private readonly characterId: () => string | null) {
    this.root.append(this.reason, this.list);
    this.update(null);
  }

  /** The list to draw, or none yet (each opening waits for the server's list for where you are now). */
  update(list: DestinationList | null) {
    const key = JSON.stringify([artVersion(), list]);
    if (key === this.drawn) return;
    const scrollTop = this.list.scrollTop;
    this.drawn = key;
    this.shown = list;
    const blocked = list?.blocked ?? null, destinations = list?.destinations ?? [];
    const why = list ? blocked ? TRAVEL_TEXT[blocked] : "" : this.waiting;
    setText(this.reason, why);
    setHidden(this.reason, !why);
    this.buttons.clear();
    this.list.replaceChildren(...destinations.map(destination => {
      const art = h("span.destination-art");
      art.innerHTML = bannerArtHtml(destination.kind === "SHIP" ? hullBanner(CONTENT.ships[destination.hull]!.model) : padBanner(destination.id));
      const name = h("span.destination-name", null, destination.name);
      const label = h("span.destination-label", null, name);
      const prepare = () => { if (!this.pending && !this.shown?.blocked) this.prepare(destination); };
      const tile = h("button.destination-tile", { type: "button",
        onclick: () => this.take(destination), onpointerenter: prepare, onfocus: prepare }, art, label);
      this.buttons.set(destinationKey(destination), tile);
      return h("li", null, tile);
    }));
    this.list.scrollTop = scrollTop;
    this.drawPending();
  }

  /** What the interact key on the open list beams to (the place listed that was used last, else the first), or null. */
  get preferred(): Destination | null {
    return this.shown && !this.shown.blocked ? preferredDestination(this.characterId(), this.shown.destinations) : null;
  }

  /**
 * The interact key on the open list: beams to `preferred`, or says why it can't (`warn`). Nothing while the list is
 * on its way or empty.
 */
  beam(warn: (text: Said<"feedback">) => void) {
    if (this.pending) return;
    if (this.shown?.blocked) return warn(TRAVEL_TEXT[this.shown.blocked]);
    const destination = this.preferred;
    if (destination) this.take(destination);
  }

  private take(destination: Destination) {
    if (this.pending || this.shown?.blocked) return;
    this.pending = { seq: 0, destination, characterId: this.characterId() };
    this.drawPending();
    try {
      this.prepare(destination);
      const seq = this.go(destination);
      if (seq) {
        this.pending.seq = seq;
        if (this.pending.characterId) rememberDestination(this.pending.characterId, destination);
      }
    } finally {
      if (!this.pending?.seq) this.reset();
    }
  }

  private drawPending() {
    this.root.setAttribute("aria-busy", String(!!this.pending));
    const pendingId = this.pending ? destinationKey(this.pending.destination) : null;
    for (const [id, button] of this.buttons) {
      const selected = pendingId === id;
      button.disabled = !!this.pending;
      button.setAttribute("aria-disabled", String(!!this.pending || !!this.shown?.blocked));
      button.setAttribute("aria-busy", String(selected));
    }
  }

  /** A successful acknowledgement is not arrival: keep the guard until authority places the player. */
  message(op: string, d: unknown) {
    if (op === "command_result") {
      const result = d as CommandResult;
      if (result.status === "REJECTED" && result.ack === this.pending?.seq) this.reset();
    } else if (op === "player_placed" || op === "shard_changed" || op === "session_ready" || op === "disconnect") this.reset();
  }

  private reset() {
    if (!this.pending) return;
    this.pending = null;
    this.drawPending();
  }
}

/** The same minimal transporter on a ground pad, aboard, or at the helm near a station. */
export class TransporterPanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  readonly tiles: DestinationTiles;

  constructor(go: (destination: Destination) => number, close: () => void, prepare: (destination: Destination) => void,
    characterId: () => string | null) {
    this.tiles = new DestinationTiles(go, "", prepare, characterId);
    this.frame = windowFrame({ name: "transporter-panel", title: "Transporter", place: "row", close, body: [this.tiles.root] });
    this.root = this.frame.root;
  }

  message(op: string, d: unknown) {
    this.tiles.message(op, d);
  }

  get open() { return !this.root.hidden; }
  setOpen(open: boolean) {
    if (open) this.tiles.update(null);
    setHidden(this.root, !open);
  }

  update(list: DestinationList) {
    if (this.open) this.tiles.update(list);
  }
}
