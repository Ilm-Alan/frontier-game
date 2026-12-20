// Fetches the baked clip bank (anim/bank.ts) and installs it (anim/clip.ts installClips).
import { fetchAsset, loadManifest } from "../../engine/assets";
import { CLIP_BANK, decodeClips } from "./bank";
import { installClips } from "./clip";

/** Installs every clip the game plays. Nothing may author a clip first: the animation sets are authored as their modules load. */
export async function installClipBank(): Promise<void> {
  await loadManifest();
  installClips(decodeClips(new Uint8Array(await (await fetchAsset(CLIP_BANK)).arrayBuffer())));
}
