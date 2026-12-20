/**
 * What a ground view gives back when the scene it serves changes: every resident zone but the one `shown` (none: the
 * helm and the cabin draw no zone), and whether the renderer's bake goes with them. The bake in the renderer is the
 * last drawn zone's, so it stays only when the zone shown is itself resident and will light it again.
 */
export function zoneRelease(resident: Iterable<string>, shown: string | null): { leave: string[]; bake: boolean } {
  const held = [...resident], leave = held.filter(id => id !== shown);
  return { leave, bake: leave.length > 0 && (shown === null || !held.includes(shown)) };
}
