// Advisory only: fixed generation concurrency caps own admission, never historical swap or RSS guesses.
import { totalmem } from "node:os";

/** A current macOS memory-pressure warning. Failure to inspect memory never blocks tooling. */
export function pressureLine(): string | null {
  if (process.platform !== "darwin") return null;
  try {
    const result = Bun.spawnSync(["sysctl", "-n", "kern.memorystatus_level", "kern.memorystatus_vm_pressure_level"], {
      stdout: "pipe", stderr: "ignore", timeout: 2000,
    });
    if (result.exitCode !== 0) return null;
    const [available, pressure] = result.stdout.toString().trim().split("\n").map(Number);
    if (!Number.isFinite(available) || !Number.isFinite(pressure) || pressure! < 2 && available! >= 15) return null;
    const total = totalmem() / 2 ** 30, free = total * available! / 100;
    return `[memory] ${free.toFixed(1)} GiB available of ${total.toFixed(1)} GiB, pressure ${pressure! >= 4 ? "critical" : pressure! >= 2 ? "warn" : "normal"}; tooling continues`;
  } catch {
    return null;
  }
}
