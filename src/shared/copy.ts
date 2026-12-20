// Player-facing strings, registered by the surface that shows them. A surface fixes which house rules apply;
// tests/content/copy.test.ts applies them to every registered line. A table of player-facing words
// registers itself where it is defined, so a new one has to say what it is.

/**
 * - `feedback`: HUD Feedback and objective lines, shown as written: one short line, no final period;
 * - `chat`: dialogue and chat: full sentences (quest dialogue also uses no dashes, though a hyphenated word keeps its hyphen);
 * - `tooltip`: tip lines and descriptions: sentences, or short fragments;
 * - `control`: buttons, tabs, labels and category names: sentence case, game terms and names keep their capitals;
 * - `name`: items, abilities, enemies, ships, places and people: Title Case.
 */
export const COPY_SURFACES = ["feedback", "chat", "tooltip", "control", "name"] as const;
export type CopySurface = (typeof COPY_SURFACES)[number];
export interface CopyLine { surface: CopySurface; source: string; text: string }

const sources: { source: string; surface: CopySurface; lines: () => Iterable<string> }[] = [];
/** Registers a table of player-facing words under `source`, shown on `surface`; `lines` is read when the lint runs. */
export function registerCopy(source: string, surface: CopySurface, lines: () => Iterable<string>) {
  sources.push({ source, surface, lines });
}
/** Every registered source name, once per registration: the copy lint asserts none repeats. */
export function registeredSources(): string[] {
  return sources.map(({ source }) => source);
}
/** Every registered line, with its source and surface. */
export function registeredCopy(): CopyLine[] {
  return sources.flatMap(({ source, surface, lines }) => [...lines()].map(text => ({ surface, source, text })));
}
/**
 * Registers the words inside `data` (a record the code also reads for other fields) under `source`, and returns `data`.
 * `lines` picks the words out when the lint runs, which treats literals written inside the call as registered.
 */
export function registerWords<T>(source: string, surface: CopySurface, data: T, lines: (data: T) => Iterable<string>): T {
  registerCopy(source, surface, () => lines(data));
  return data;
}

declare const said: unique symbol;
/**
 * Text a sink for `surface` accepts: Feedback lines (`hud.warn`, `notices.feedback`), chat lines (`chat.system`), and so on.
 * Only a registered table makes one (`copyTable`, then `say`), so what a sink shows has been through the copy lint.
 */
export type Said<S extends CopySurface = CopySurface> = string & { readonly [said]: S };

/** Words with a gap in them: `text` builds the line from `args`, and `samples` are the argument lists the lint builds it from. */
export interface Template<A extends readonly unknown[]> { readonly text: (...args: A) => string; readonly samples: readonly (readonly [...A])[] }
/** A template entry for a `copyTable`: `template((n: number) => `Wait ${n}s`, [1], [30])`. Give a sample for each branch of the wording. */
export function template<A extends readonly unknown[]>(text: (...args: A) => string, ...samples: [[...A], ...[...A][]]): Template<A> {
  return { text, samples };
}

type Entry = string | Template<any>;
declare const voice: unique symbol;
/** A template inside a registered table: it says its surface, so `say` can brand what it builds. */
export type Voiced<A extends readonly unknown[], S extends CopySurface> = Template<A> & { readonly [voice]: S };
/** A registered table: its plain words are `Said`; a template is read with `say`. */
export type CopyTable<S extends CopySurface, T extends Readonly<Record<string, Entry>>> =
  { readonly [K in keyof T]: T[K] extends string ? Said<S> : T[K] extends Template<infer A> ? Voiced<A, S> : never };
type ArgsOf<E> = E extends Template<infer A extends readonly unknown[]> ? A : [];
type SurfaceOf<E> = E extends Said<infer S> ? S : E extends { readonly [voice]: infer S extends CopySurface } ? S : never;

/**
 * A table of player-facing words for `surface`, registered under `source` so the lint reads every line, and the only
 * thing that makes `Said` text. A plain entry is read as a property; a `template` entry through `say`.
 */
export function copyTable<S extends CopySurface, const T extends Readonly<Record<string, Entry>>>(source: string, surface: S, entries: T): CopyTable<S, T> {
  registerCopy(source, surface, () => Object.values(entries).flatMap(entry => typeof entry === "string" ? [entry]
    : (entry as Template<readonly unknown[]>).samples.map(sample => (entry as Template<readonly unknown[]>).text(...sample))));
  return entries as unknown as CopyTable<S, T>;
}

/** `table[key]` built from `args`: a template's text, or a plain entry's words. */
export function say<T extends Readonly<Record<string, Said | Voiced<any, CopySurface>>>, K extends keyof T & string>(table: T, key: K, ...args: ArgsOf<T[K]>): Said<SurfaceOf<T[K]>> {
  const entry = table[key] as unknown as string | Template<readonly unknown[]>;
  return (typeof entry === "string" ? entry : entry.text(...(args as readonly unknown[]))) as Said<SurfaceOf<T[K]>>;
}

