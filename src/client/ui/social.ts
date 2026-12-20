// Friends: the captains who are mutually friends. A request to be friends is a card (ui/party.ts), never listed here.
import type { FriendsState } from "../../shared/protocol";
import { captainName } from "../../shared/captain-name";
import { copyTable, say, template } from "../../shared/copy";
import { button, PARTY_ACTIONS, placeName, type Party } from "./party";
import { h } from "../hud/dom";
import { windowFrame } from "../hud/window-frame";

const SOCIAL = copyTable("friends panel", "control", {
  WHERE: template((place: string, level: number) => `${place}, level ${level}`, ["Earth", 3]),
  NAME: "Name", SEND: "Send", CANCEL: "Cancel",
});

interface SocialHost {
  /** Visibility changed, including the close button and session clear. */
  changed(): void;
}

interface SocialPanel {
  readonly element: HTMLElement;
  /** The Add Friend popup, a window of its own over the game: the shell holds it beside the panel. */
  readonly popup: HTMLElement;
  readonly popupOpen: boolean;
  toggle(open?: boolean): void;
  /** Accepted friends as the gateway last sent them. */
  sync(state: FriendsState): void;
  /** The party changed: the friends' invites follow. */
  refresh(): void;
  clear(): void;
  setCharacter(characterId: string | null): void;
}

/** A selectable plate in the list: a click, Enter or Space selects it (`select`). */
function plate(item: HTMLElement, selected: boolean, select: () => void) {
  item.tabIndex = 0;
  item.classList.add("social-plate");
  item.setAttribute("aria-selected", String(selected));
  item.onclick = (event) => {
    if (!(event.target as Element).closest("button, input")) select();
  };
  item.onkeydown = (event) => {
    if (event.target !== item || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    select();
  };
}

/** The Friends panel; `toggleButton` (its button in the row) shows it pressed while it's open. */
export function createSocialPanel(party: Party, host: SocialHost, toggleButton: HTMLElement): SocialPanel {
  let friendships: FriendsState = { friends: [], incoming: [] };
  let characterId: string | null = null;
  const frame = windowFrame({ tag: "div", id: "social-panel", title: "Friends", place: "row", close: () => panel.toggle(false),
    head: [h("h2", { id: "social-title" }, "Friends ", h("small.social-count"))] });
  const element = frame.root;
  element.insertAdjacentHTML("beforeend", `
    <div class="friends-section"><ul class="social-list friends-list" data-scroll></ul></div>`);
  const friendsCount = element.querySelector(".social-count")!;
  const list = element.querySelector("ul")!;
  const friendSection = element.querySelector<HTMLElement>(".friends-section")!;

  // Add Friend: a small window of its own with the captain's name; only its buttons and Esc close it.
  const field = document.createElement("input");
  field.placeholder = SOCIAL.NAME;
  field.spellcheck = false;
  field.autocomplete = "off";
  const form = h("form.friend-add-form", null, field,
    h("div.friend-add-actions", null, button(SOCIAL.CANCEL, () => closePopup()), button(SOCIAL.SEND, () => form.requestSubmit(), "primary")));
  const popupFrame = windowFrame({ tag: "dialog", id: "friend-add-panel", title: PARTY_ACTIONS.ADD_FRIEND, place: "own", hidden: false,
    close: () => closePopup(), attrs: { closedby: "none" }, body: [form] });
  const popup = popupFrame.root as HTMLDialogElement;
  form.onsubmit = (event) => {
    event.preventDefault();
    const name = captainName(field.value);
    if (name === null) return field.focus();
    party.requestFriend(name);
    closePopup();
  };
  popup.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closePopup();
  });
  function openPopup() {
    field.value = "";
    popup.show();
    field.focus();
  }
  function closePopup() {
    if (!popup.open) return;
    popup.close();
    field.value = "";
    actions.querySelector<HTMLElement>(".social-add")?.focus();
  }
  // One bar under the list: Add Friend, and Remove Friend for the friend selected.
  const actions = document.createElement("div");
  actions.className = "social-actions";
  friendSection.append(actions);
  let selectedId: string | null = null;

  function render() {
    const { friends } = friendships;
    const online = friends.filter((friend) => friend.online).length;
    friendsCount.textContent = friends.length ? `${online}/${friends.length}` : "";
    if (selectedId !== null && !friends.some(({ id }) => id === selectedId)) selectedId = null;
    const active = document.activeElement as HTMLElement | null;
    const refocus = active && element.contains(active) ? active.dataset.id ?? null : null;
    list.replaceChildren(...friends.map((friend) => {
      const item = document.createElement("li");
      item.dataset.id = friend.id;
      item.toggleAttribute("data-online", friend.online);
      const name = document.createElement("span");
      name.textContent = friend.afk ? `${friend.name} <AFK>` : friend.name;
      const where = document.createElement("small");
      where.textContent = friend.online ? say(SOCIAL, "WHERE", placeName(friend.shard), friend.level) : "Offline";
      item.append(name, where);
      plate(item, selectedId === friend.id, () => {
        selectedId = selectedId === friend.id ? null : friend.id;
        render();
        list.querySelector<HTMLElement>(`[data-id="${CSS.escape(friend.id)}"]`)?.focus();
      });
      item.oncontextmenu = (event) => {
        event.preventDefault();
        party.friendMenu(friend.id, friend.name, friend.online, { x: event.clientX, y: event.clientY });
      };
      return item;
    }));
    list.hidden = !friends.length;
    const chosen = friends.find(({ id }) => id === selectedId);
    const remove = button(PARTY_ACTIONS.REMOVE_FRIEND, () => chosen && party.removeFriend(chosen.id, chosen.name));
    remove.disabled = !chosen;
    actions.replaceChildren(button(PARTY_ACTIONS.ADD_FRIEND, openPopup, "secondary social-add"), remove);
    if (refocus) list.querySelector<HTMLElement>(`[data-id="${CSS.escape(refocus)}"]`)?.focus();
  }

  const panel: SocialPanel = {
    element,
    popup,
    get popupOpen() {
      return popup.open;
    },
    toggle(open = element.hidden === true) {
      if (!open) closePopup();
      element.hidden = !open;
      toggleButton.setAttribute("aria-pressed", String(open));
      host.changed();
    },
    sync(next) {
      friendships = next;
      render();
    },
    refresh: render,
    setCharacter(id) {
      if (id === characterId) return;
      panel.clear();
      characterId = id;
    },
    clear() {
      friendships = { friends: [], incoming: [] };
      selectedId = null;
      panel.toggle(false);
      render();
    },
  };
  render();
  return panel;
}
