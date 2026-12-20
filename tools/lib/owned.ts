/**
 * A watchdog that outlives this process if it is killed outright (SIGKILL, an OOM kill, a test runner's timeout): within a
 * second of this process's death it kills `pid`, or with `group` the whole process group `pid` leads (a child spawned
 * `detached`, with every process it started), then removes `remove`. It ends by itself when its target ends first.
 * It kills until the target is gone: a member forking as the first kill lands can leave a child that kill misses.
 */
export function dieWithThisProcess(pid: number, { group = false, remove = "" }: { group?: boolean; remove?: string } = {}): void {
  const script = 'while kill -0 "$1" 2>/dev/null && kill -0 -- "$2" 2>/dev/null; do sleep 1; done; if kill -0 -- "$2" 2>/dev/null; then while kill -9 -- "$2" 2>/dev/null; do sleep 0.1; done; [ -n "$3" ] && rm -rf "$3"; fi';
  Bun.spawn(["sh", "-c", script, "watch", String(process.pid), group ? `-${pid}` : String(pid), remove], { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).unref();
}
