// The party (the gateway holds parties across shards): its
// members' frames on the left, each with level, shields from their shard's `party_vitals`, where they are, dimmed out of
// range, a click answering as its player does in the world (hud/interaction.ts frameClicks); the invitation prompt
// (party, friend and trade invitations: accept or decline); a player's menu (a right-click on a player or their frame, including the target frame: whisper, party,
// friend, trade and mute actions; on your own frame, leave and disband); and the chat's /invite, /leave, /disband,
// /kick, /promote.
import { copyTable, say, template, type Said } from "../../shared/copy";
import { PARTY } from "../../shared/refusals";
import type { Entity, FriendsState, MutedCaptain, PartyInvitation, PartyMember, PartyState, ShardAddress, Vec3 } from "../../shared/protocol";
import { CONTENT } from "../../shared/content";
import { percent as percentText } from "../../shared/format";
import { partyInviteRefusal, partyMemberRefusal } from "../../shared/party-rules";
import { shardKey } from "../../shared/protocol/entities";
import { SOL } from "../../shared/space";
import { captainNameArgument, captainNameKey } from "../../shared/captain-name";
import { cssZoom, screenRect, setStyle } from "../hud/dom";
import { frameClicks } from "../hud/interaction";
import { markElement } from "../hud/marks";

interface PartyHost {
  send(op: string, d: unknown): number;
  selfId(): string | null;
  /** A player in view aboard this captain's ship. */
  guest(id: string): boolean;
  /** The shard this client is in: a member elsewhere shows where. */
  shard(): ShardAddress | null;
  /** An entity in view in this shard. */
  entity(id: string): Entity | undefined;
  /** The local player's feet. */
  position(): Vec3;
  /** Server clock, ms. */
  now(): number;
  /** Target a member in view (a frame clicked). */
  target(id: string): boolean;
  /** A refusal, in the shared refusal words (hud warn). */
  refuse(reason: string): void;
  /** A line of usage or of what the client cannot find, in the warnings' one spot (hud warn). */
  warn(text: Said<"feedback">): void;
  /** A line in Comms: a request's confirmation. */
  say(text: Said<"chat">): void;
  /** What beams this captain straight aboard captain `id`'s ship (at the helm, a friend's or party member's in range), or null where it can't be done. */
  beam(id: string): (() => void) | null;
  /** Opens the chat's entry addressed to this captain (`/w Name `). */
  whisper(name: string): void;
}

export interface Party {
  readonly state: PartyState;
  /** The party frames (left of the screen). */
  readonly frames: HTMLElement;
  /** The invitation prompt and the player menu, laid over everything. */
  readonly overlay: HTMLElement;
  sync(state: PartyState): void;
  tradeInvite(invitation: PartyInvitation | null): void;
  mutes(muted: readonly MutedCaptain[]): void;
  vitals(id: string, vitals: Record<string, number | boolean>): void;
  /** Where this captain is changed (a scene or session): the frames' away and range follow. */
  refresh(): void;
  /** Accepted friends and the requests waiting on this captain: the player's menu offers to add or remove accordingly, and a request is a card. */
  friends(state: FriendsState): void;
  /** Range dims follow the player (each second or so). */
  tick(): void;
  /** Select a non-self member in the same order as the frames, zero first. */
  select(index: number): void;
  /** A player's menu at a screen point (CSS px of the viewport). */
  menu(id: string, name: string, at: { x: number; y: number }): void;
  /** The menu of a friend's row in the Friends window: whisper and party invite, for a friend who is online. */
  friendMenu(id: string, name: string, online: boolean, at: { x: number; y: number }): void;
  /** Why a captain may not invite `target` to their party now, by the gateway's own rule, or null (a stranger's availability is the gateway's to know). */
  inviteRefusal(target: string | null): string | null;
  /** Invites the player `targetId` (named `name`) to the party, unless the gateway's own rule would refuse it (said at once). */
  invite(targetId: string, name: string): void;
  /** Asks the captain `name` to be friends, unless they already are (said at once); Comms says the request was sent. */
  requestFriend(name: string): void;
  /** Removes the friend `id` (named `name`); Comms says it was done. */
  removeFriend(id: string, name: string): void;
  /** A chat slash command (`/invite Bo`): true when it is the party's. */
  command(verb: string, argument: string): boolean;
  /** A player's menu is open. */
  readonly menuOpen: boolean;
  closeMenu(): void;
  /**
   * A command's result (`refusal` null when applied): a refused answer to an invitation brings its card back, and a
   * request is answered with the captain it names, and an applied one says in Comms what was done. True when the refusal has been said here.
   */
  result(ack: number, refusal: string | null): boolean;
  /** The connection dropped: requests in flight will never be answered, and sequence numbers start again. */
  forgetRequests(): void;
  clear(): void;
}

const EMPTY: PartyState = { partyId: null, leaderId: null, members: [], invitations: [] };
const NO_FRIENDS: FriendsState = { friends: [], incoming: [] };
/** A member farther than this (m) on the same ground reads as out of range: the pistol's reach and a little more. */
const PARTY_RANGE = 40;

const PLACES = copyTable("party places", "name", { NEAR: template((world: string) => `Near ${world}`, ["Earth"]), SPACE: "In space" });
/** The party's menu entries (also the friends panel's buttons). */
export const PARTY_ACTIONS = copyTable("party actions", "control", {
  WHISPER: "Whisper", BEAM_SHIP: "Beam to Ship", INVITE: "Invite to Party", TRADE: "Trade", ADD_FRIEND: "Add Friend", REMOVE_FRIEND: "Remove Friend",
  MUTE: "Mute", UNMUTE: "Unmute", PROMOTE: "Promote to Leader", KICK: "Remove from Party", SEND_HOME: "Send Home", LEAVE: "Leave Party", DISBAND: "Disband Party",
});
const PARTY_LABELS = copyTable("party labels", "control", {
  LEADER: template((name: string) => `${name}, party leader`, ["Ember"]),
  PARTY_INVITE: "Party Invite", FRIEND_REQUEST: "Friend Request", TRADE_INVITE: "Trade Invite",
});
const PARTY_FEEDBACK = copyTable("party feedback", "feedback", {
  OUT_OF_SIGHT: template((name: string) => `${name} is out of sight`, ["Ember"]),
  USAGE: template((verb: string) => `Usage: /${verb} name`, ["invite"], ["trade"], ["mute"], ["kick"]),
  NOT_IN_PARTY: template((name: string) => `${name} isn't in your party`, ["Ember"]),
});
/** What Comms says of the social actions this captain took, once the gateway applied them. */
const PARTY_CHAT = copyTable("party chat", "chat", {
  PARTY_INVITE_SENT: template((name: string) => `Party invite sent to ${name}.`, ["Ember"]),
  TRADE_REQUEST_SENT: template((name: string) => `Trade request sent to ${name}.`, ["Ember"]),
  FRIEND_REQUEST_SENT: template((name: string) => `Friend request sent to ${name}.`, ["Ember"]),
  FRIEND_ADDED: template((name: string) => `${name} is now your friend.`, ["Ember"]),
  FRIEND_REMOVED: template((name: string) => `${name} removed from friends.`, ["Ember"]),
  MUTED: template((name: string) => `${name} muted.`, ["Ember"]),
  UNMUTED: template((name: string) => `${name} unmuted.`, ["Ember"]),
  PROMOTED: template((name: string) => `${name} promoted to party leader.`, ["Ember"]),
  REMOVED_FROM_PARTY: template((name: string) => `${name} removed from the party.`, ["Ember"]),
  SENT_HOME: template((name: string) => `${name} sent home.`, ["Ember"]),
});

/** Where a member is, as a place name: the zone's name, or, aboard or flying, the world their warp region is named for. */
export function placeName(shard: ShardAddress | null): string {
  if (!shard) return "Offline";
  if (shard.kind === "ZONE") return CONTENT.zones[shard.id]?.name ?? "Elsewhere";
  const world = shard.id === SOL.id ? SOL.bodies.find(body => body.id === shard.region) : undefined;
  return world ? say(PLACES, "NEAR", world.name) : PLACES.SPACE;
}

export function button(label: string, onClick: () => void, className = "secondary") {
  const element = document.createElement("button");
  element.type = "button";
  element.className = `btn ${className}`;
  element.textContent = label;
  element.onclick = onClick;
  return element;
}

export function createParty(host: PartyHost): Party {
  let state = EMPTY;
  const vitals = new Map<string, Record<string, number | boolean>>();
  const muted = new Set<string>();
  let tradeInvitation: PartyInvitation | null = null;
  let promptKey = "";
  /** Invitations answered and not yet dropped by the server: `kind:inviteId` → the answer's command sequence number. */
  const answered = new Map<string, number>();
  let friendships: FriendsState = NO_FRIENDS;

  const frames = document.createElement("section");
  frames.id = "party-frames";
  const overlay = document.createElement("div");
  overlay.id = "party-overlay";
  const prompt = document.createElement("section");
  prompt.className = "party-prompt";
  prompt.hidden = true;
  const menuElement = document.createElement("menu");
  menuElement.className = "party-menu";
  menuElement.hidden = true;
  overlay.append(prompt, menuElement);
  document.addEventListener("pointerdown", (event) => {
    if (!menuElement.hidden && !menuElement.contains(event.target as Node)) closeMenu();
  }, true);

  const self = () => host.selfId();
  /** The ids of the party this captain is in, the leader first; none when solo (the order the gateway holds, shared/party-rules.ts). */
  const partyIds = () => state.members.map((member) => member.id);
  const memberNamed = (name: string) => state.members.find((member) => captainNameKey(member.name) === captainNameKey(name));
  /** Requests in flight, by sequence number: the captain a refusal names, and the line Comms says once the gateway applies it. */
  const sent = new Map<number, { name: string | null; line: (() => Said<"chat">) | null }>();
  function request(op: string, d: unknown, name: string | null, line: (() => Said<"chat">) | null) {
    const seq = host.send(op, d);
    if (seq) sent.set(seq, { name, line });
  }
  const told = (key: keyof typeof PARTY_CHAT, name: string) => () => say(PARTY_CHAT, key, name);
  const sameName = (name: string) => (other: { name: string }) => captainNameKey(other.name) === captainNameKey(name);
  /** A refusal of a request sent to `name`, in words that name them, or null for the shared words. */
  function namedRefusal(reason: string, name: string): Said<"feedback"> | null {
    switch (reason) {
      case "NO_SUCH_CAPTAIN": case "ALREADY_FRIENDS": case "FRIEND_ALREADY_REQUESTED": return say(PARTY, reason, name);
      default: return null;
    }
  }
  function requestFriend(name: string) {
    const friend = friendships.friends.find(sameName(name));
    if (friend) return host.warn(namedRefusal("ALREADY_FRIENDS", friend.name)!);
    // Two captains asking each other become friends at once: the gateway syncs the list before it answers.
    request("friend_request", { name }, name, () => {
      const added = friendships.friends.find(sameName(name));
      return added ? say(PARTY_CHAT, "FRIEND_ADDED", added.name) : say(PARTY_CHAT, "FRIEND_REQUEST_SENT", name);
    });
  }
  function removeFriend(id: string, name: string) {
    request("friend_remove", { targetId: id }, name, told("FRIEND_REMOVED", name));
  }

  /** Why this captain may not invite `target` (null: a stranger not yet resolved to an id), or null, by the gateway's own rule. */
  function inviteRefusal(target: string | null): string | null {
    const me = self(), members = partyIds();
    return me === null ? "INVALID_TARGET" : partyInviteRefusal(members, me, target, target === null || !members.includes(target));
  }
  /** Why this captain may not do `op` (to `target`) in their party, or null, by the gateway's own rule. */
  function memberRefusal(op: Parameters<typeof partyMemberRefusal>[0], target: string | null): string | null {
    const me = self();
    return me === null ? "NOT_IN_PARTY" : partyMemberRefusal(op, partyIds(), me, target);
  }
  /** Sends a party invitation the shared rules allow (to `id`, or to the member `name` when there is no id), else says why not at once. */
  function inviteTo(target: { id: string | null; name: string }) {
    const resolved = target.id ?? memberNamed(target.name)?.id ?? null, refusal = inviteRefusal(resolved);
    if (refusal) host.refuse(refusal);
    else request("party_invite", target.id === null ? { name: target.name } : { targetId: target.id }, target.name, told("PARTY_INVITE_SENT", target.name));
  }
  /** Sends a leave, disband, kick or promote the shared rules allow, else says why not at once. */
  function memberAct(op: Parameters<typeof partyMemberRefusal>[0], target: string | null, line: (() => Said<"chat">) | null = null) {
    const refusal = memberRefusal(op, target);
    if (refusal) host.refuse(refusal);
    else request(op, target === null ? {} : { targetId: target }, null, line);
  }

  /** Same ground as this player and within PARTY_RANGE; null when the range doesn't apply (away, or in space). */
  function inRange(member: PartyMember): boolean | null {
    const here = host.shard();
    if (!here || here.kind !== "ZONE" || member.shard?.kind !== "ZONE" || member.shard.id !== here.id) return null;
    const entity = host.entity(member.id);
    if (!entity) return false;
    const at = entity.motion.position, me = host.position();
    return Math.hypot(at[0] - me[0], at[1] - me[1], at[2] - me[2]) <= PARTY_RANGE;
  }

  function selectMember(member: PartyMember) {
    if (!host.target(member.id)) host.warn(say(PARTY_FEEDBACK, "OUT_OF_SIGHT", member.name));
  }

  const frameViews = new Map<string, {
    row: HTMLElement; level: HTMLElement; name: Text; track: HTMLElement; fill: HTMLElement;
    percent: HTMLElement; place: HTMLElement;
  }>();

  function frame(member: PartyMember): HTMLElement {
    let view = frameViews.get(member.id);
    if (!view) {
      const row = document.createElement("div");
      row.className = "party-member";
      row.dataset.id = member.id;
      const level = document.createElement("span");
      level.className = "party-level";
      const name = document.createTextNode(""), title = document.createElement("strong");
      const afk = document.createElement("span");
      afk.className = "party-afk";
      afk.textContent = "<AFK>";
      // The leader's star and an away member's tag, shown by the row's data-leader and data-afk (style.css).
      title.append(name, afk, markElement("leader", "party-leader"));
      const track = document.createElement("div");
      track.className = "party-shields";
      const fill = document.createElement("i");
      const percent = document.createElement("span");
      percent.className = "party-percent";
      const place = document.createElement("small");
      place.className = "party-place";
      track.append(fill);
      row.append(track, level, title, percent, place);
      frameClicks(row, (act, at) => {
        const current = state.members.find(({ id }) => id === member.id);
        if (!current) return;
        if (act === "MENU") openMenu(current.name, actionsFor(current.id, current.name), at);
        else selectMember(current);
      });
      view = { row, level, name, track, fill, percent, place };
      frameViews.set(member.id, view);
    }
    const { row, level, name, track, percent, place } = view;
    row.toggleAttribute("data-offline", !member.online);
    row.toggleAttribute("data-afk", !!member.afk);
    row.toggleAttribute("data-leader", member.id === state.leaderId);
    const here = host.shard();
    const away = !!member.shard && !!here && shardKey(member.shard) !== shardKey(here);
    level.textContent = String(member.level);
    name.data = member.name;
    row.dataset.hint = member.id === state.leaderId ? say(PARTY_LABELS, "LEADER", member.name) : member.name;
    const v = vitals.get(member.id);
    const shields = typeof v?.shields === "number" && typeof v.maxShields === "number" && v.maxShields > 0 ? v.shields / v.maxShields : null;
    const available = shields !== null && !away && member.online;
    track.hidden = !available;
    percent.hidden = !available;
    if (available) {
      const share = Math.max(0, Math.min(1, shields));
      setStyle(row, "--fill", String(share));
      percent.textContent = percentText(share, "up");
    }
    row.toggleAttribute("data-defeated", v?.defeated === true);
    // Out of range dims the frame (style.css) instead of a line under it: the place line is only for Offline or elsewhere.
    row.toggleAttribute("data-far", member.online && inRange(member) === false);
    place.hidden = !away && member.online;
    place.textContent = !member.online ? "Offline" : away ? placeName(member.shard) : "";
    return row;
  }

  function renderFrames() {
    const members = state.members.filter((member) => member.id !== self());
    const rows = members.map(frame);
    for (const [id] of frameViews) if (!members.some((member) => member.id === id)) frameViews.delete(id);
    for (const row of Array.from(frames.children)) if (!rows.includes(row as HTMLElement)) row.remove();
    rows.forEach((row, index) => { if (frames.children[index] !== row) frames.insertBefore(row, frames.children[index] ?? null); });
    frames.hidden = !state.partyId;
  }

  /**
   * Closes the card on the click: an answered invitation stays hidden until the server's lists drop it or it refuses the
   * answer (`result`). Party membership itself is the server's to decide, so nothing else is shown before its state.
   */
  function answer(kind: "party" | "friend" | "trade", inviteId: string, accept: boolean) {
    const op = accept ? (kind === "trade" ? "trade_join" : `${kind}_accept`) : `${kind}_decline`;
    const seq = host.send(op, kind === "friend" ? { targetId: inviteId } : { inviteId });
    if (!seq) return;
    answered.set(`${kind}:${inviteId}`, seq);
    renderPrompt();
  }
  function renderPrompt() {
    // A friend request is a card like an invitation, keyed by the captain who asks.
    const requests = friendships.incoming.map(({ id, name, expiresAt }) => ({ inviteId: id, fromName: name, expiresAt }));
    const live = new Set([...state.invitations.map(({ inviteId }) => `party:${inviteId}`), ...requests.map(({ inviteId }) => `friend:${inviteId}`),
      ...tradeInvitation ? [`trade:${tradeInvitation.inviteId}`] : []]);
    for (const key of answered.keys()) if (!live.has(key)) answered.delete(key);
    const open = (kind: string, { inviteId, expiresAt }: { inviteId: string; expiresAt: number }) => expiresAt > host.now() && !answered.has(`${kind}:${inviteId}`);
    const partyInvite = state.invitations.find(invite => open("party", invite));
    const friendRequest = requests.find(request => open("friend", request));
    const tradeInvite = tradeInvitation && open("trade", tradeInvitation) ? tradeInvitation : null;
    const invite = partyInvite ?? friendRequest ?? tradeInvite;
    const kind = partyInvite ? "party" : friendRequest ? "friend" : "trade";
    const key = invite ? `${kind}:${invite.inviteId}` : "";
    if (key === promptKey) return;
    promptKey = key;
    prompt.hidden = !invite;
    if (!invite) return prompt.replaceChildren();
    // What is offered as a kicker, then who offers it as a name.
    const kicker = document.createElement("p");
    kicker.className = "party-prompt-kicker";
    kicker.textContent = partyInvite ? PARTY_LABELS.PARTY_INVITE : friendRequest ? PARTY_LABELS.FRIEND_REQUEST : PARTY_LABELS.TRADE_INVITE;
    const name = document.createElement("p");
    name.className = "party-prompt-name";
    name.textContent = invite.fromName;
    const buttons = document.createElement("div");
    buttons.className = "party-prompt-buttons";
    buttons.append(
      button("Decline", () => answer(kind, invite.inviteId, false)),
      button("Accept", () => answer(kind, invite.inviteId, true), "primary"));
    prompt.replaceChildren(kicker, name, buttons);
  }

  function closeMenu() {
    menuElement.hidden = true;
    menuElement.replaceChildren();
  }

  /** What can be done to the player `id` (named `name`), as their menu lists it, in the menu's one order. */
  function actionsFor(id: string, name: string): [string, () => void][] {
    const me = self();
    const member = state.members.find((m) => m.id === id);
    const friend = friendships.friends.some((other) => other.id === id);
    const entries: [string, () => void][] = [];
    if (id === me) {
      if (!memberRefusal("party_leave", null)) entries.push([PARTY_ACTIONS.LEAVE, () => memberAct("party_leave", null)]);
      if (!memberRefusal("party_disband", null)) entries.push([PARTY_ACTIONS.DISBAND, () => memberAct("party_disband", null)]);
      return entries;
    }
    if (!member || member.online) entries.push([PARTY_ACTIONS.WHISPER, () => host.whisper(name)]);
    const beam = member || friend ? host.beam(id) : null;
    if (beam) entries.push([PARTY_ACTIONS.BEAM_SHIP, beam]);
    if (!member && !inviteRefusal(id)) entries.push([PARTY_ACTIONS.INVITE, () => inviteTo({ id, name })]);
    if (host.entity(id)?.kind === "PLAYER")
      entries.push([PARTY_ACTIONS.TRADE, () => request("trade_invite", { targetId: id }, name, told("TRADE_REQUEST_SENT", name))]);
    if (friend) entries.push([PARTY_ACTIONS.REMOVE_FRIEND, () => removeFriend(id, name)]);
    else entries.push([PARTY_ACTIONS.ADD_FRIEND, () => requestFriend(name)]);
    const mute = !muted.has(id);
    entries.push([mute ? PARTY_ACTIONS.MUTE : PARTY_ACTIONS.UNMUTE,
      () => request(mute ? "mute_add" : "mute_remove", { targetId: id }, name, told(mute ? "MUTED" : "UNMUTED", name))]);
    if (member && !memberRefusal("party_promote", id)) entries.push([PARTY_ACTIONS.PROMOTE, () => memberAct("party_promote", id, told("PROMOTED", name))]);
    if (member && !memberRefusal("party_kick", id)) entries.push([PARTY_ACTIONS.KICK, () => memberAct("party_kick", id, told("REMOVED_FROM_PARTY", name))]);
    if (host.guest(id)) entries.push([PARTY_ACTIONS.SEND_HOME, () => request("ship_send_home", { targetId: id }, name, told("SENT_HOME", name))]);
    return entries;
  }

  function openMenu(name: string, entries: [string, () => void][], at: { x: number; y: number }) {
    if (!entries.length) return closeMenu();
    const title = document.createElement("li");
    title.className = "party-menu-title";
    title.textContent = name;
    menuElement.replaceChildren(title, ...entries.map(([label, act]) => {
      const item = document.createElement("li");
      item.append(button(label, () => {
        closeMenu();
        act();
      }, "party-menu-item"));
      return item;
    }));
    menuElement.hidden = false;
    placeMenu(at);
    placed = () => placeMenu(at);
  }
  /** At the pointer (screen px), kept on screen whole, in the menu's own px: the interface scale's (its zoom). */
  function placeMenu(at: { x: number; y: number }) {
    // Measured at the corner, where no edge narrows it.
    menuElement.style.left = menuElement.style.top = "0";
    const zoom = cssZoom(menuElement), { width, height } = screenRect(menuElement);
    menuElement.style.left = `${Math.max(0, Math.min(at.x, innerWidth - width)) / zoom}px`;
    menuElement.style.top = `${Math.max(0, Math.min(at.y, innerHeight - height)) / zoom}px`;
  }
  // An open menu stays on a window that changes size under it (a phone turned): placed again once the new scale is set.
  let placed: (() => void) | null = null;
  window.addEventListener("resize", () => requestAnimationFrame(() => { if (!menuElement.hidden) placed?.(); }));
  return {
    get state() {
      return state;
    },
    frames,
    overlay,
    mutes(captains) {
      muted.clear();
      for (const captain of captains) muted.add(captain.id);
      closeMenu();
    },
    select(index) {
      const member = state.members.filter((member) => member.id !== self())[index];
      if (member) selectMember(member);
    },
    sync(next) {
      state = next;
      closeMenu();
      for (const id of [...vitals.keys()]) if (!next.members.some((member) => member.id === id)) vitals.delete(id);
      renderFrames();
      renderPrompt();
    },
    result(ack, refusal) {
      const pending = sent.get(ack);
      sent.delete(ack);
      if (refusal === null) {
        const line = pending?.line?.();
        if (line) host.say(line);
        return false;
      }
      for (const [key, seq] of answered) if (seq === ack) answered.delete(key);
      renderPrompt();
      const text = pending?.name ? namedRefusal(refusal, pending.name) : null;
      if (text) host.warn(text);
      return text !== null;
    },
    forgetRequests: () => sent.clear(),
    tradeInvite(invitation) {
      tradeInvitation = invitation;
      renderPrompt();
    },
    vitals(id, next) {
      vitals.set(id, { ...vitals.get(id), ...next });
      renderFrames();
    },
    refresh: renderFrames,
    friends(next) {
      friendships = next;
      closeMenu();
      renderPrompt();
    },
    tick() {
      for (const row of frames.children as HTMLCollectionOf<HTMLElement>) {
        const member = state.members.find(({ id }) => id === row.dataset.id);
        if (member) row.toggleAttribute("data-far", member.online && inRange(member) === false);
      }
      renderPrompt();
    },
    menu: (id, name, at) => openMenu(name, actionsFor(id, name), at),
    inviteRefusal,
    invite: (id, name) => inviteTo({ id, name }),
    requestFriend,
    removeFriend,
    friendMenu(id, name, online, at) {
      const entries: [string, () => void][] = [];
      if (online) entries.push([PARTY_ACTIONS.WHISPER, () => host.whisper(name)]);
      if (online && !inviteRefusal(id)) entries.push([PARTY_ACTIONS.INVITE, () => inviteTo({ id, name })]);
      openMenu(name, entries, at);
    },
    command(verb, argument) {
      const parsed = captainNameArgument(argument);
      const name = parsed && !parsed.rest ? parsed.name : null;
      switch (verb.toLowerCase()) {
        case "invite": case "inv":
          if (name === null) host.warn(say(PARTY_FEEDBACK, "USAGE", "invite"));
          else inviteTo({ id: null, name });
          return true;
        case "trade":
          if (name === null) host.warn(say(PARTY_FEEDBACK, "USAGE", "trade"));
          else request("trade_invite", { name }, name, told("TRADE_REQUEST_SENT", name));
          return true;
        case "mute": case "unmute": {
          const mute = verb.toLowerCase() === "mute";
          if (name === null) host.warn(say(PARTY_FEEDBACK, "USAGE", verb.toLowerCase()));
          else request(mute ? "mute_add" : "mute_remove", { name }, name, told(mute ? "MUTED" : "UNMUTED", name));
          return true;
        }
        case "leave": case "disband":
          memberAct(verb.toLowerCase() === "leave" ? "party_leave" : "party_disband", null);
          return true;
        case "kick": case "promote": {
          const member = name === null ? undefined : memberNamed(name);
          const kick = verb.toLowerCase() === "kick";
          if (name === null) host.warn(say(PARTY_FEEDBACK, "USAGE", verb.toLowerCase()));
          else if (!member) host.warn(say(PARTY_FEEDBACK, "NOT_IN_PARTY", name));
          else memberAct(kick ? "party_kick" : "party_promote", member.id, told(kick ? "REMOVED_FROM_PARTY" : "PROMOTED", member.name));
          return true;
        }
        default:
          return false;
      }
    },
    get menuOpen() {
      return !menuElement.hidden;
    },
    closeMenu,
    clear() {
      answered.clear();
      sent.clear();
      state = EMPTY;
      friendships = NO_FRIENDS;
      tradeInvitation = null;
      vitals.clear();
      muted.clear();
      closeMenu();
      renderFrames();
      renderPrompt();
    },
  };
}
