import type { MapPing } from "../../shared/protocol";

/** Pings are ephemeral: no replay on entering a zone, and one current mark per sender. */
export function createMapPings() {
  let current: readonly MapPing[] = [];
  return {
    receive(ping: MapPing, now: number) {
      current = [...current.filter(item => item.fromId !== ping.fromId && item.expiresAt > now),
        { ...ping, expiresAt: now + ping.durationMs }];
    },
    read(now: number): readonly MapPing[] {
      if (current.some(ping => ping.expiresAt <= now)) current = current.filter(ping => ping.expiresAt > now);
      return current;
    },
    clear() { current = []; },
  };
}
