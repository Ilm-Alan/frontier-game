import { createParty } from "../ui/party";
import { createSocialPanel } from "../ui/social";
import { createMenu, type MenuHost } from "../ui/menu";
import { PARTY_CAP, type Entity, type FriendsState } from "../../shared/protocol";
import type { Hud } from "./index";
import { layoutHudNow } from "./layout";

export function galleryShell(shell: HTMLElement, hud: Hud, host: Pick<MenuHost, "settings" | "feedback">) {
  const party = createParty({ send: () => 1, selfId: () => "player-1", guest: () => false,
    shard: () => ({ kind: "ZONE", id: "FARADAY_STATION" }), entity: (id) => id.startsWith("guest") ? { kind: "PLAYER" } as Entity : undefined, position: () => [0, 0, 0], now: () => 1_000_000,
    target: () => false, refuse() {}, warn() {}, say() {}, whisper() {}, beam: () => null });
  shell.querySelector("#party-slot")!.append(party.frames);
  shell.append(party.overlay);
  const names = ["Adelinde", "Bartholomeus", "Coravel", "Devereaux", "Emberly"];
  const members = Array.from({ length: PARTY_CAP }, (_, i) => ({
    id: i === 0 ? "player-1" : `member-${i}`, name: names[i] ?? `Wingmate${i}`, level: 4, online: true, shard: { kind: "ZONE" as const, id: "FARADAY_STATION" }, quests: [],
  }));
  party.sync({ partyId: "gallery-party", leaderId: "player-1", members, invitations: [] });
  for (const [index, member] of members.entries()) party.vitals(member.id, { shields: 100 - index * 13, maxShields: 100, defeated: false });
  const social = createSocialPanel(party, { changed: () => socialDock.fit() }, document.querySelector('[data-button="social"]')!);
  /** The friends the Friends window and the player's menu both read, with the requests waiting. */
  const friends = (incoming: FriendsState["incoming"], count = 30) => {
    const state: FriendsState = { incoming, friends: Array.from({ length: count }, (_, i) => ({
      id: `friend-${i}`, name: `${names[i % names.length]} ${i + 1}`, level: i % 10 + 1, online: i % 4 !== 3,
      shard: { kind: "ZONE" as const, id: "FARADAY_STATION" },
    })) };
    social.sync(state);
    party.friends(state);
  };
  friends([]);
  const menu = createMenu({ settings: host.settings, feedback: host.feedback, logout() {} },
    document.querySelector('[data-button="menu"]')!);
  document.querySelector<HTMLButtonElement>('[data-button="menu"]')!.onclick = () => menu.toggle();
  menu.status("CONNECTED", 24);
  shell.append(social.element, social.popup, menu.element);
  layoutHudNow();
  const socialDock = hud.dockPanel(social.element);
  return { party, social, menu, invitation(on: boolean) {
    party.tradeInvite(null);
    party.sync({ partyId: "gallery-party", leaderId: "player-1", members, invitations: on
      ? [{ inviteId: "gallery-invite", fromId: "guest-1", fromName: "Finnegan", expiresAt: 2_000_000 }] : [] });
  }, tradeInvitation(on: boolean) {
    party.tradeInvite(on ? { inviteId: "gallery-trade-invite", fromId: "guest-2", fromName: "Coravel", expiresAt: 2_000_000 } : null);
  }, friendRequest(on: boolean) {
    friends(on ? [{ id: "guest-3", name: "Finnegan", expiresAt: 2_000_000 }] : []);
  }, empty() {
    // A captain alone: no party, no friends (Friends shows only its two buttons).
    party.sync({ partyId: null, leaderId: null, members: [], invitations: [] });
    friends([], 0);
  } };
}
