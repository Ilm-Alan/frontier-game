// Only local presentation choices live here; server-owned progress and transient UI state never do. Each preference is
// its own key, read through its validator, so a changed shape falls back alone; the key's `v1` never changes, since a
// new key would orphan every stored choice.
type Preference = "camera-zoom" | "camera-pitch" | "progress-tab" | "progress-missing" | "star-map-zoom" | "build-tab";
const prefix = (characterId: string) => `frontier.character-ui.v1:${encodeURIComponent(characterId)}:`;
const key = (characterId: string, preference: Preference) => `${prefix(characterId)}${preference}`;

/** Drops every remembered choice of one character, so the next read falls back to defaults. */
export function forgetCharacterUi(characterId: string): void {
  try {
    for (const name of Object.keys(localStorage)) if (name.startsWith(prefix(characterId))) localStorage.removeItem(name);
  } catch {
    // A blocked storage API has nothing to forget.
  }
}

export function readCharacterUi<T>(characterId: string | null, preference: Preference, valid: (value: unknown) => value is T, fallback: T): T {
  if (!characterId) return fallback;
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(characterId, preference)) ?? "null");
    return valid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function writeCharacterUi(characterId: string | null, preference: Preference, value: string | number): void {
  if (!characterId) return;
  try {
    localStorage.setItem(key(characterId, preference), JSON.stringify(value));
  } catch {
    // A blocked storage API only costs persistence, never gameplay.
  }
}

export const finiteRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
