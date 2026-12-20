// A tool grouped under one package script (`bun run sim <name> …`, `bun run gfx <name> …`): runs the named
// subcommand's entry with the rest of the arguments, or prints what each one is and the flags it takes.
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");

export interface Subcommand {
  /** The entry file, relative to the repository root. */
  entry: string;
  summary: string;
  /** The flags it takes, as they read after its name; empty when none. */
  usage: string;
}

function list(script: string, commands: Record<string, Subcommand>): string {
  const width = Math.max(...Object.keys(commands).map(name => name.length));
  return [
    `Usage: bun run ${script} <name> [flags]`,
    `       bun run ${script} <name> --help`,
    "",
    ...Object.entries(commands).map(([name, { summary }]) => `  ${name.padEnd(width)}  ${summary}`),
  ].join("\n");
}

/** Runs the subcommand `argv[0]` names and exits with its code; `--help`, `-h` or `--list` print the names. */
export async function runSubcommand(script: string, commands: Record<string, Subcommand>, argv: string[]): Promise<never> {
  const [name, ...rest] = argv;
  if (name === "--help" || name === "-h" || name === "--list") {
    console.log(list(script, commands));
    process.exit(0);
  }
  if (!name || !Object.hasOwn(commands, name)) {
    console.error(`${name ? `Unknown ${script} command: ${name}\n` : ""}${list(script, commands)}`);
    process.exit(2);
  }
  const command = commands[name]!;
  if (rest.includes("--help") || rest.includes("-h")) {
    console.log(`bun run ${script} ${name}${command.usage ? ` ${command.usage}` : ""}\n${command.summary}`);
    process.exit(0);
  }
  const child = Bun.spawn([process.execPath, command.entry, ...rest], { cwd: ROOT, env: process.env, stdio: ["inherit", "inherit", "inherit"] });
  const interrupted = () => { if (child.exitCode === null) child.kill("SIGTERM"); };
  process.on("SIGINT", interrupted);
  process.on("SIGTERM", interrupted);
  const code = await child.exited;
  process.off("SIGINT", interrupted);
  process.off("SIGTERM", interrupted);
  process.exit(code);
}
