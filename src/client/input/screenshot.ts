import { copyTable, say, template, type Said } from "../../shared/copy";

const SCREENSHOT = copyTable("screenshot notices", "chat", {
  FAILED: "Couldn't save the screenshot.",
  SAVED: template((name: string) => `Screenshot saved as ${name}`, ["Frontier-2026.png"]),
});
/** UTC keeps names sortable and avoids filename punctuation the browser's downloads cannot use. */
function screenshotName(time: Date): string {
  return `Frontier-${time.toISOString().replace(/[:.]/g, "-")}.png`;
}

/** Called immediately after the game has drawn, while the canvas still holds the frame. */
export function saveScreenshot(canvas: HTMLCanvasElement, notice: (text: Said<"chat">) => void) {
  const name = screenshotName(new Date());
  try {
    canvas.toBlob(blob => {
      if (!blob) return notice(SCREENSHOT.FAILED);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      // Let the browser consume the object URL before releasing its backing PNG.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      notice(say(SCREENSHOT, "SAVED", name));
    }, "image/png");
  } catch (error) {
    console.warn("The screenshot could not be saved", error);
    notice(SCREENSHOT.FAILED);
  }
}
