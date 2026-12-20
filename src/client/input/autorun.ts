// Autorun is a latch, not a held movement key. Manual forward/back wins, and a blocked run never resumes itself.
export function autorunNext(running: boolean, toggle: boolean, cancel: boolean): boolean {
  return !cancel && (toggle ? !running : running);
}
