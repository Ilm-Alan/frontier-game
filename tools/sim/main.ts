// `bun run sim <name> [flags]`: the informational design reports (never part of `bun test`), each tools/sim/<name>.ts.
import { runSubcommand, type Subcommand } from "../lib/subcommands";

const COMMANDS: Record<string, Subcommand> = {
  combat: {
    entry: "tools/sim/combat.ts",
    summary: "weapon DPS, kill time against the level's target, opening burst and incoming damage from real shards on a seeded clock",
    usage: "[--weapon ID|fists] [--level N] [--equipment ID,…] [--bare] [--still] [--target ENEMY [--target-level N]] [--duration SECONDS] [--runs N] [--seed N] [--json]",
  },
  progression: {
    entry: "tools/sim/progression.ts",
    summary: "the every-quest route the level table is sized to and the story-only route beside it, minutes per level, XP per hour of fighting, mining and patrols, XP thresholds; fails on content bugs",
    usage: "",
  },
  economy: {
    entry: "tools/sim/economy.ts",
    summary: "pay, prices against the play-time rules (a quester's pay beside training, supplies, ladders, wants), patrol cycles, mining and race income, and acquisition; fails on data or arbitrage bugs",
    usage: "",
  },
  value: {
    entry: "tools/sim/value.ts",
    summary: "stat exchange rates, attrition cuts, reference captain and survival; --fit prints enemy whole-hit damage fitted to survival targets as JSON",
    usage: "[--fit]",
  },
};

await runSubcommand("sim", COMMANDS, process.argv.slice(2));
