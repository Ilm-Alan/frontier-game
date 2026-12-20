import { MUSIC_TRACKS, PLAYLISTS, type MusicArea, type MusicTrack } from "../../shared/audio-content";
import type { Character } from "./character";

/** A world playback report grants only a track authored for the captain's current location. */
export function hearMusic(c: Character, trackId: string, area: MusicArea | null) {
  if (!Object.hasOwn(MUSIC_TRACKS, trackId) || !area || area === "MENU" ||
    !(PLAYLISTS[area] as readonly string[]).includes(trackId)) throw new Error("INVALID");
  const track = trackId as MusicTrack;
  if (c.music.unlocked.has(track)) return;
  c.music.unlocked.add(track);
  c.dirty.add("music");
}
