// The combat sandbox (ZONE only): fixed authored weapons, any character level, spawned enemies and god mode.
// The equipped kit's ability numbers can be edited live through the zone's dev ops.
import { CONTENT, LEVEL_MAX, type WeaponItem } from "../../shared/content";
import type { DevHost } from "./index";
import { button, el, mountPanel, numberInput, row } from "./ui";

/** zone.state's answer. */
interface ZoneState {
  level: number;
  weaponItemId: string;
  god: boolean;
  speed: number;
  /** By ability id, by field (dotted for nested numbers: "dot.coefficient", "surgeCoefficients.0"). */
  overrides: Record<string, Record<string, number>>;
}

// The live weapons and enemies, then the dev ones (content/dev/, the one place they are enumerated), marked as such.
const WEAPONS = [...Object.values(CONTENT.items), ...CONTENT.dev.items.map(id => CONTENT.items[id]!)].filter((item): item is WeaponItem => item.kind === "WEAPON");
const ENEMIES = [...Object.values(CONTENT.enemies), ...CONTENT.dev.enemies.map(id => CONTENT.enemies[id]!)];
const DEBOUNCE_MS = 250;
const BACK_TO_STATION = { address: { kind: "ZONE", id: "FARADAY_STATION" } };

/** An ability's tunable numbers by dotted path, in authored order. */
function tunables(value: unknown, path: string, out: [string, number][]): [string, number][] {
  if (typeof value === "number") out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((item, i) => tunables(item, `${path}.${i}`, out));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) tunables(item, path ? `${path}.${key}` : key, out);
  }
  return out;
}

interface AbilityRow {
  id: string;
  base: Map<string, number>;
  inputs: Map<string, HTMLInputElement>;
  pending: Record<string, number>;
  timer: number | undefined;
}

export function mountCombat(host: DevHost, onClose: () => void, sandbox: boolean): () => void {
  let state: ZoneState | null = null;
  const rows = new Map<string, AbilityRow>();

  const panel = mountPanel(host, {
    title: "Combat sandbox",
    scene: "ZONE",
    notice: "The combat sandbox works on foot in a zone.",
    actions: panel => [button("Back to the station", () => void panel.run(() => host.request("dev.goto", BACK_TO_STATION)))],
    onClose,
  });

  // Weapon: search and equip the fixed authored piece.
  const search = el("input");
  search.type = "search";
  search.placeholder = "Search weapons";
  const weapons = el("select", "dev-list");
  weapons.size = 7;
  const listWeapons = () => {
    const query = search.value.trim().toLowerCase();
    const chosen = weapons.value;
    weapons.replaceChildren(...WEAPONS
      .filter(w => `${w.name} ${w.id} ${w.type} ${w.rarity}`.toLowerCase().includes(query))
      .map(w => new Option(`${w.name}, ${w.type} L${w.level} ${w.rarity.toLowerCase()}`, w.id)));
    weapons.value = chosen;
  };
  search.addEventListener("input", listWeapons);
  listWeapons();
  const equip = button("Equip", () => {
    if (!weapons.value) return;
    const itemId = weapons.value;
    void panel.run(() => host.request("zone.equip", { itemId }), () => `equipped ${itemId}`).then(refresh);
  });
  weapons.addEventListener("dblclick", () => equip.click());

  // Character level.
  const level = numberInput(1, 1, LEVEL_MAX);
  const setLevel = button("Set", () => {
    const value = Number(level.value);
    void panel.run(() => host.request("zone.level", { level: value }), () => `level ${value}`).then(refresh);
  });

  // Enemies.
  const enemy = el("select");
  enemy.append(...ENEMIES.map(e => new Option(`${e.name} (${e.levels[0]}–${e.levels[1]}${e.rank === "PRIME" ? ", named" : ""})`, e.id)));
  const enemyLevel = numberInput(ENEMIES[0]?.levels[0] ?? 1, ENEMIES[0]?.levels[0] ?? 1, ENEMIES[0]?.levels[1] ?? 1);
  enemy.addEventListener("change", () => {
    const [min, max] = CONTENT.enemies[enemy.value]!.levels;
    enemyLevel.min = String(min);
    enemyLevel.max = String(max);
    enemyLevel.value = String(min);
  });
  const count = numberInput(1, 1, 20);
  const spawn = button("Spawn", () => {
    const args = { enemyId: enemy.value, level: Number(enemyLevel.value), count: Number(count.value) };
    void panel.run(() => host.request("zone.spawn", args), result => {
      const ids = result && typeof result === "object" && "ids" in result && Array.isArray(result.ids) ? result.ids : null;
      return `spawned ${ids?.length ?? args.count} ${args.enemyId}`;
    });
  });

  // World.
  const god = button("God mode", () => {
    const on = !state?.god;
    void panel.run(() => host.request("zone.god", { on }), () => `god ${on ? "on" : "off"}`).then(refresh);
  });
  // Run speed cycles 1x → 2x → 5x for crossing open ground while testing (zone.speed).
  const SPEEDS = [1, 2, 5];
  const speed = button("Speed: 1x", () => {
    const multiplier = SPEEDS[(SPEEDS.indexOf(state?.speed ?? 1) + 1) % SPEEDS.length]!;
    void panel.run(() => host.request("zone.speed", { multiplier }), () => `speed ${multiplier}x`).then(refresh);
  });
  const reset = button("Reset", () => void panel.run(() => host.request("zone.reset", {}), () => "reset").then(refresh));
  const clear = button("Clear enemies", () => void panel.run(() => host.request("zone.clear", {}), () => "cleared"));

  // Abilities of the weapon in hand.
  const kitTitle = el("h3", "dev-kit");
  const kit = el("div", "dev-abilities");

  const weaponRow = el("div", "dev-stack");
  weaponRow.append(search, weapons, equip);
  const buttons = el("div", "dev-row dev-buttons");
  buttons.append(reset, clear, god, speed);
  panel.body.append(
    weaponRow,
    row("Level", [level], setLevel),
    row("Enemy", [enemy]),
    row("", [el("span", "dev-small", "Level"), enemyLevel, el("span", "dev-small", "Count"), count], spawn),
    buttons,
    kitTitle,
    kit,
  );
  let armed = !sandbox;
  panel.start(active => {
    if (!active) return;
    void refresh().then(() => {
      if (armed || !state) return;
      armed = true;
      const first = WEAPONS.find(({ id }) => id === "BAYWARD_PULSE_GUN"), args = { itemId: first?.id };
      if (state.weaponItemId || !first) return;
      void panel.run(() => host.request("zone.equip", args), () => `equipped ${first.name}`).then(refresh);
    });
  });

  async function refresh() {
    // The server's zone.state shape (ServerGame's dev contract); a dev-only, trusted peer.
    const next = await panel.run(() => host.request("zone.state", {}) as Promise<ZoneState>);
    if (!next) return;
    state = next;
    if (document.activeElement !== level) level.value = String(next.level);
    god.classList.toggle("dev-on", next.god);
    god.textContent = next.god ? "God mode: on" : "God mode: off";
    speed.classList.toggle("dev-on", next.speed !== 1);
    speed.textContent = `Speed: ${next.speed}x`;
    const weapon = CONTENT.items[next.weaponItemId];
    const ids = weapon?.kind === "WEAPON" ? weapon.abilities : [];
    kitTitle.textContent = `Abilities for ${weapon?.name ?? next.weaponItemId}`;
    if (ids.join() !== [...rows.keys()].join()) buildKit(ids);
    for (const ability of rows.values()) showValues(ability);
  }

  function buildKit(ids: readonly string[]) {
    for (const ability of rows.values()) clearTimeout(ability.timer);
    rows.clear();
    kit.replaceChildren();
    for (const id of ids) {
      const def = CONTENT.abilities[id];
      if (!def) continue;
      const ability: AbilityRow = { id, base: new Map(tunables(def, "", [])), inputs: new Map(), pending: {}, timer: undefined };
      const head = el("div", "dev-ability-head");
      head.append(el("span", "", def.name), el("span", "dev-small", `${def.kind.toLowerCase()}, ${id}`), button("Restore", () => restore(ability)));
      const fields = el("div", "dev-fields");
      for (const field of ability.base.keys()) {
        const input = numberInput(0);
        input.addEventListener("input", () => edit(ability, field, input));
        const label = el("label", "dev-field");
        label.dataset.hint = field;
        label.append(el("span", "", field), input);
        fields.append(label);
        ability.inputs.set(field, input);
      }
      const block = el("div", "dev-ability");
      block.append(head, fields);
      kit.append(block);
      rows.set(id, ability);
    }
  }

  function showValues(ability: AbilityRow) {
    const overrides = state?.overrides[ability.id] ?? {};
    for (const [field, input] of ability.inputs) {
      const override = overrides[field];
      input.classList.toggle("dev-over", override !== undefined);
      if (document.activeElement !== input && !(field in ability.pending)) input.value = String(override ?? ability.base.get(field));
    }
  }

  function edit(ability: AbilityRow, field: string, input: HTMLInputElement) {
    const value = input.valueAsNumber;
    if (!Number.isFinite(value)) return;
    ability.pending[field] = value;
    clearTimeout(ability.timer);
    ability.timer = window.setTimeout(() => {
      const patch = ability.pending;
      ability.pending = {};
      void panel.run(() => host.request("zone.ability", { abilityId: ability.id, patch }), () => `${ability.id} ${Object.entries(patch).map(([k, v]) => `${k}=${v}`).join(" ")}`)
        .then(refresh);
    }, DEBOUNCE_MS);
  }

  function restore(ability: AbilityRow) {
    clearTimeout(ability.timer);
    ability.pending = {};
    void panel.run(() => host.request("zone.ability", { abilityId: ability.id, patch: null }), () => `${ability.id} restored`).then(refresh);
  }

  return () => {
    for (const ability of rows.values()) clearTimeout(ability.timer);
    panel.dispose();
  };
}
