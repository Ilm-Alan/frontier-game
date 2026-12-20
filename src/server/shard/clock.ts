// Startup-only messages on the shard stream, never part of the gameplay protocol.
export interface ClockRequest { t: "clock_request"; sentAt: number }
export interface ClockReply { t: "clock_reply"; sentAt: number; gatewayNow: number }
export const SHARD_CLOCK_SAMPLES = 3;

/** The shortest round trip minimizes startup scheduling/transport noise. Never compare process time origins. */
export async function synchronizeShardClock(
  exchange: (sentAt: number) => Promise<{ gatewayNow: number; receivedAt: number }>,
  localNow: () => number = () => performance.now(),
): Promise<() => number> {
  let bestRoundTrip = Infinity, offset = 0;
  for (let sample = 0; sample < SHARD_CLOCK_SAMPLES; sample++) {
    const sentAt = localNow();
    const { gatewayNow, receivedAt } = await exchange(sentAt);
    const roundTrip = receivedAt - sentAt;
    if (!Number.isFinite(gatewayNow) || !Number.isFinite(roundTrip) || roundTrip < 0)
      throw new Error("Invalid shard clock sample");
    if (roundTrip < bestRoundTrip) {
      bestRoundTrip = roundTrip;
      offset = gatewayNow - (sentAt + roundTrip / 2);
    }
  }
  return () => localNow() + offset;
}
