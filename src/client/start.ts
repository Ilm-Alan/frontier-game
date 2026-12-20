// The page's start, for both entries (main.ts, runtime.ts): the baked clips are installed before the game's modules load,
// because loading them authors the animation sets (anim/clip.ts installClips), then the game boots.
import { installClipBank } from "./anim/bank-load";
import { BOOT_FAILURES } from "./boot-copy";
import type { RendererFallback } from "./view/index";
import { showLoadingCover } from "./ui/loading";

export async function start(fallback?: RendererFallback): Promise<void> {
  try {
    await installClipBank();
  } catch (error) {
    console.error("The clip bank did not load", error);
    const loading = document.querySelector<HTMLElement>("#loading")!, message = document.createElement("p");
    message.textContent = BOOT_FAILURES.FILES;
    loading.replaceChildren(message);
    showLoadingCover(loading, true);
    return;
  }
  // Dynamic, so nothing that authors a clip is evaluated before the bank is in.
  const { boot } = await import("./boot");
  await boot(fallback);
}
