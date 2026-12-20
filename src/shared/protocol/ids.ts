// The numbers a shard names its own things by on the wire. Each counts up from 1 in one shard's life and never repeats
// in it, and none means anything past the session a client got it in: a client drops them with each snapshot or
// placement (packed.ts `Rows`), and a new shard numbers afresh. Lasting identities (characters, items, ships) are UUIDs.

/** An entity as one shard numbers it: `entity_enter`'s `ref`, each `entity_motion` record, an entity in a packed combat row. */
export type EntityRef = number & { readonly __brand: "EntityRef" };
/** A cast, channel, auto pulse or shot. A client's own guess at one it has asked for is negative (never the shard's). */
export type ActionId = number & { readonly __brand: "ActionId" };
/** A hit or heal landing. Counted with actions, so an event never shares a number with an action. */
export type EventId = number & { readonly __brand: "EventId" };

/** A shard's action or event number on the wire: a positive safe integer. */
export const serialNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
