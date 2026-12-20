// Designer progression report: authored rewards, the every-quest route the level table is sized to with the story-only
// route beside it, and what fighting, mining and ship patrols pay an hour done straight.
import { CONTENT, UNARMED_WEAPON } from "../../src/shared/content";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { SOL_RACES } from "../../src/shared/race";
import { PROGRESSION, incomePerHour, levelAt, levelThreshold, xpToNext } from "../../src/shared/rules";
import { ordinaryKillXp } from "../../src/shared/power";
import { contentWarnings } from "../../src/shared/content/validate";
import { SOL, stationOfZone } from "../../src/shared/space";
import { BURST_FIGHT_SECONDS, combatReport, HEAL_BAND, OFF_ROLE_HEAL, SHORT_FIGHT_SECONDS, type CombatReport } from "./combat";
import { wearLevel } from "../../src/shared/loadout";
import { straightXpRates } from "./economy";
import { groundGrindXpPerHour, levelSpan, ROUTE_ASSUMPTIONS, secondsAt, walkRoute, type Route, type XpAward, type XpSource } from "./route";
import { buildWarnings, consumableWarnings, rateWarnings, survivalWarnings } from "./value";
import { killRewardsReport } from "./kill-rewards";

/**
 * A quest's credits in minutes of income at its level, before the report warns: half a minute for each ordinary kill
 * its size is worth, from a breadcrumb (about half a kill) to a zone finale (about seven).
 */
export const QUEST_CREDIT_MINUTES = [0.25, 4] as const;

export const ADVENTURE_PAY = 3;

/**
 * Bug checks only: invalid numbers, broken references, impossible states, unreachable required content and XP table
 * errors. Reward sizes, level bands, route order by level and XP/hour are designer choices: see `warnings`.
 */
export function failures(): string[] {
  const out: string[] = [];
  for (let level = 1; level < PROGRESSION.levelCap; level++) {
    const next = xpToNext(level);
    if (next === null || !Number.isFinite(next) || !Number.isInteger(next) || next <= 0) out.push(`L${level}: invalid XP threshold`);
    else if (level > 1 && next <= xpToNext(level - 1)!) out.push(`L${level}: ${next} XP to next, not more than L${level - 1}'s ${xpToNext(level - 1)}`);
    if (levelAt(levelThreshold(level + 1)) !== level + 1 || levelAt(levelThreshold(level + 1) - 1) !== level)
      out.push(`levelAt misplaces level ${level + 1}`);
  }
  if (xpToNext(PROGRESSION.levelCap) !== null || levelAt(Number.MAX_SAFE_INTEGER) !== PROGRESSION.levelCap)
    out.push("XP cap is incorrect");
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) { out.push(`${id}: cyclic quest prerequisites`); return; }
    if (visited.has(id)) return;
    const quest = CONTENT.quests[id];
    if (!quest) { out.push(`${id}: missing quest prerequisite`); return; }
    visiting.add(id);
    for (const prerequisite of quest.prerequisites) visit(prerequisite);
    visiting.delete(id);
    visited.add(id);
  };
  const completed = new Set<string>();
  for (const quest of CONTENT.questList) {
    visit(quest.id);
    for (const [name, value] of Object.entries({ xp: quest.rewards.xp, credits: quest.rewards.credits }))
      if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) out.push(`${quest.id}: invalid ${name}`);
    for (const objective of quest.objectives) {
      if (objective.place.kind === "GROUND") {
        const at = CONTENT.zones[objective.place.zone]!;
        if (objective.kind === "DEFEAT" || objective.source?.kind === "DROP") {
          const sources = objective.source?.kind === "DROP" ? objective.source.enemies : [objective.target];
          for (const source of sources)
            if (!at.spawns.some(({ enemy }) => enemy === source || CONTENT.enemies[enemy]!.family === source))
              out.push(`${quest.id}: ${source} has no reachable spawn in ${at.id}`);
        }
      } else if (objective.kind === "DEFEAT" && !SOL_SPAWNS.some(spawn => spawn.enemyId === objective.target &&
        SOL.waypoints.get(objective.place.target)?.activities.some(activity => activity.kind === "COMBAT" && activity.spawnId === spawn.id))) {
        out.push(`${quest.id}: ${objective.target} has no reachable ship patrol at ${objective.place.target}`);
      } else if (objective.kind === "GET" && CONTENT.items[objective.target]?.kind === "SALVAGE" &&
        ![...SOL_MINEABLES.values()].some(({ sourceId }) => SOL.waypoints.get(objective.place.target)?.activities.some(activity =>
          activity.kind === "GATHERING" && ("fieldId" in activity ? activity.fieldId : activity.cacheId) === sourceId))) {
        out.push(`${quest.id}: no reachable mining source at ${objective.place.target}`);
      }
    }
    // Travel or a plain handover to the turn-in is redundant; a named activity there is separate work, and so is a talk
    // with the turn-in that later steps wait on (an adventure's giver telling what to look for).
    const turnInZone = CONTENT.npcs[quest.turnIn]!.zone, turnInStation = stationOfZone(SOL, turnInZone)?.id;
    const waitedOn = new Set(quest.objectives.flatMap(({ after }) => after === undefined ? [] : typeof after === "string" ? [after] : after));
    for (const objective of quest.objectives) {
      const { place } = objective, target = place.target;
      const there = objective.kind === "GO" && !objective.activity && !objective.sequence && (place.kind === "GROUND"
        ? place.zone === turnInZone && target === turnInZone : target === turnInStation);
      const atPerson = place.kind === "GROUND" && place.target === quest.turnIn;
      const handover = !objective.activity && objective.kind === "TALK" && (objective.target === quest.turnIn || atPerson) && !waitedOn.has(objective.id);
      if (there || handover || objective.kind === "GO" && !objective.activity && !objective.sequence && atPerson)
        out.push(`${quest.id}.${objective.id}: goes where the turn-in to ${quest.turnIn} already takes the captain`);
    }
    if (!quest.optional) {
      for (const prerequisite of quest.prerequisites)
        if (!completed.has(prerequisite)) out.push(`${quest.id}: required route cannot reach prerequisite ${prerequisite}`);
      completed.add(quest.id);
    }
  }
  return out;
}

/** Over the 30 s fight each weapon's kill time at its budget level may stray this far from its target before the report warns. */
export const PULL_BAND = 0.2;
/** Over the 10 s burst each weapon may stray this far: charged openers start slowly, burst kits fast. */
export const BURST_BAND = 0.3;

export const CHAIN_BAND = 0.1;
/** Runs of the 10 s fight: crits swing a fight that short, so it averages more of them. */
export const BURST_RUNS = 8;
/** Gear a shop sells may need up to this many levels past its zone's top before the report warns. */
export const SHOP_LEVEL_SLACK = 2;
/**
 * Design notes a designer may want to see, never failures: a good design may break any of them on purpose. With combat
 * reports, each weapon is checked over the 30 s and 10 s fights, a healing weapon's healing over the 30 s fight as its
 * kill time is, and its damage and healing through a chain of kills against its pull's.
 */
export function warnings(short?: CombatReport, burst?: CombatReport): string[] {
  const out = [...contentWarnings(CONTENT), ...rateWarnings(), ...buildWarnings(), ...survivalWarnings(), ...consumableWarnings()];
  for (const quest of CONTENT.questList) {

    const zones = [CONTENT.npcs[quest.giver ?? quest.turnIn]!.zone];
    for (const id of zones) {
      const zone = CONTENT.zones[id]!;
      if (quest.level < zone.levels[0] || quest.level > zone.levels[1]) out.push(`${quest.id}: L${quest.level} outside ${id}'s levels ${zone.levels.join("-")}`);
    }
    const minutes = quest.rewards.credits / incomePerHour(quest.level) * 60;
    const band = QUEST_CREDIT_MINUTES.map(bound => bound * (quest.tag === "ADVENTURE" ? ADVENTURE_PAY : 1));
    if (quest.rewards.credits && (minutes < band[0]! || minutes > band[1]!))
      out.push(`${quest.id}: pays ${quest.rewards.credits} cr, ${minutes.toFixed(2)} min of L${quest.level} income, outside ${band.join("-")} min`);
  }
  // The level table is sized to the every-quest route: on it no quest is offered far above the captain, and gear a
  // quest gives can be worn when it is given. The story-only route falls behind by design (the report says how far).
  for (const step of walkRoute().steps) {
    const quest = CONTENT.quests[step.quest]!, held = levelAt(step.totalXp);
    if (step.level > step.acceptLevel + 1) out.push(`${step.quest}: L${step.level} accepted at L${step.acceptLevel} on the every-quest route`);
    for (const id of [...(quest.rewards.items ?? []).map(({ item }) => item), ...quest.rewards.choice ?? []]) {
      const needs = CONTENT.items[id] ? wearLevel(CONTENT.items[id]!) : null;
      if (needs !== null && needs > held) out.push(`${step.quest}: gives ${id} (wearable at ${needs}) to a level ${held} captain on the every-quest route`);
    }
  }
  // Gear sold where no captain can wear it for long: past the selling zone's top level by more than `SHOP_LEVEL_SLACK`
  // (Faraday's Servos at 6 fit soon after the station's 1-5).
  for (const vendor of Object.values(CONTENT.vendors)) {
    const zoneId = Object.values(CONTENT.npcs).find(npc => npc.vendor === vendor.id)?.zone;
    const zone = zoneId ? CONTENT.zones[zoneId] : undefined;
    if (!zone) continue;
    for (const id of vendor.stock) {
      const needs = CONTENT.items[id] ? wearLevel(CONTENT.items[id]!) : null;
      if (needs !== null && needs > zone.levels[1] + SHOP_LEVEL_SLACK)
        out.push(`${vendor.id}: sells ${id} (wearable at ${needs}) in ${zone.id} (levels ${zone.levels.join("-")}), unequippable long after`);
    }
  }

  for (const [name, report, band] of [["30 s", short, PULL_BAND], ["10 s", burst, BURST_BAND]] as const) for (const row of report?.rows ?? []) {
    const budget = row.budget, healer = !!row.healing?.healer && !!row.healing.budget;
    if (!budget) continue;
    const share = budget.targetSeconds / budget.ttkSeconds, id = row.weaponId ?? UNARMED_WEAPON.id;
    if (healer ? share > 1 + band : Math.abs(1 / share - 1) > band)
      out.push(`${id}: Power ${budget.power} at budget level ${budget.level} kills the L${budget.captainLevel} baseline in ${budget.ttkSeconds.toFixed(1)} s over a ${name} fight, ${healer ? "faster than" : "not within"} ${band * 100}% of ${budget.targetSeconds.toFixed(1)} s`);
  }
  for (const row of short?.rows ?? []) {
    const heal = row.healing?.budget, budget = row.budget;
    if (!heal) continue;
    const share = heal.targetSeconds / heal.seconds;
    if (row.healing!.healer) {
      const damage = budget ? budget.targetSeconds / budget.ttkSeconds : 0, best = Math.max(share, damage);
      if (best < 1 - HEAL_BAND || share > 1 + HEAL_BAND)
        out.push(`${row.weaponId}: heals ${(100 * share).toFixed(0)}% of a healer's rate and kills at ${(100 * damage).toFixed(0)}% of a dps's over a 30 s fight; the larger must be within ${HEAL_BAND * 100}% of 100% and neither above`);
    } else if (share < OFF_ROLE_HEAL.min || share > OFF_ROLE_HEAL.max)
      out.push(`${row.weaponId}: at budget level ${heal.level} heals the L${heal.captainLevel} baseline's worth in ${heal.seconds.toFixed(1)} s over a 30 s fight, ${(100 * share).toFixed(0)}% of a healer's rate, not within ${OFF_ROLE_HEAL.min * 100}% to ${OFF_ROLE_HEAL.max * 100}%`);
  }
  for (const row of short?.rows ?? []) {
    const chain = row.chain;
    if (!chain) continue;
    if (Math.abs(chain.ratio - 1) > CHAIN_BAND)
      out.push(`${row.weaponId}: ${(chain.ratio * 100).toFixed(0)}% of its pull damage through ${chain.kills} kills in a row (${chain.seconds.toFixed(0)} s), not within ${CHAIN_BAND * 100}%`);
    const heal = chain.healing;
    if (heal && heal.ratio < 1 - CHAIN_BAND)
      out.push(`${row.weaponId}: ${(heal.ratio * 100).toFixed(0)}% of its healing rate through ${heal.kills} kills in a row (${heal.seconds.toFixed(0)} s), below ${(1 - CHAIN_BAND) * 100}%`);
    if (heal && heal.lastingRatio > 1 - CHAIN_BAND)
      out.push(`${row.weaponId}: ${(heal.lastingRatio * 100).toFixed(0)}% of its healing rate still through ${heal.lastingKills} kills in a row (${heal.lastingSeconds.toFixed(0)} s), above ${(1 - CHAIN_BAND) * 100}%`);
  }
  return out;
}

const minutes = (seconds: number) => (seconds / 60).toFixed(1);

/** XP by source while at each level, then the whole route: quests / kills / mining and races. */
function sourceMix(awards: readonly XpAward[]): string[] {
  const lines: string[] = [];
  const row = (label: string, rows: readonly XpAward[]) => {
    const total = rows.reduce((sum, { xp }) => sum + xp, 0);
    const share = (source: XpSource) => `${Math.round(100 * rows.filter(award => award.source === source).reduce((sum, { xp }) => sum + xp, 0) / total)}%`.padStart(4);
    lines.push(`  ${label.padEnd(5)} ${String(Math.round(total)).padStart(6)} XP  quests ${share("quest")}  kills ${share("kill")}  work ${share("work")}`);
  };
  for (const level of new Set(awards.map(({ level }) => level))) row(`L${level}`, awards.filter(award => award.level === level));
  row("all", awards);
  return lines;
}

/** One route's ledger: each quest as it is handed in, where the route ends, when each level lands and where its XP comes from. */
function routeLines(name: string, route: Route): string[] {
  const lines = ["", `${name}: each quest as handed in (minute; level when accepted -> when handed in; XP held after)`];
  for (const step of route.steps)
    lines.push(`${step.quest.padEnd(24)} L${step.level}  ${minutes(step.turnedInAt).padStart(5)} min  L${step.acceptLevel} -> L${step.turnInLevel}  total ${Math.round(step.totalXp)}`);
  const end = levelAt(route.xp), { walk, fly, fight, other } = route.time;
  lines.push(`Ends at ${Math.round(route.xp)} XP, L${end}${end < PROGRESSION.levelCap ? `, ${Math.round(levelThreshold(end + 1) - route.xp)} XP below L${end + 1}` : ""}, after ${minutes(route.seconds)} min: ` +
    `walk ${minutes(walk)}, fly ${minutes(fly)}, fight ${minutes(fight)}, interact/dock/mine/race ${minutes(other)}; ${route.kills.ground} ground and ${route.kills.space} ship kills.`);
  for (let level = 2; level <= end; level++) {
    const at = secondsAt(route, levelThreshold(level))!;
    lines.push(`  L${level} at ${minutes(at)} min, before handing in ${route.steps.find(step => step.turnedInAt >= at)!.quest}`);
  }
  return [...lines, "  XP by source while at each level (work = mining and races):", ...sourceMix(route.awards)];
}

/** Pacing table: minutes for each level the built zones cover (Tycho ends at 9), `PROGRESSION.minutesPerLevel` × the level. */
export const PACING_BUDGET: readonly { level: number; minutes: number }[] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(level =>
  ({ level, minutes: PROGRESSION.minutesPerLevel * level }));

export function report(): string {
  const every = walkRoute(), story = walkRoute({ optional: false });
  const lines = ["Progression designer report", "Authored rewards; the level table is sized to the every-quest route (rules.ts PROGRESSION).", "",
    "Level table (XP to next / reached at / on-level ground kills to next)"];
  for (let level = 1; level <= PROGRESSION.levelCap; level++) {
    const next = xpToNext(level);
    lines.push(`L${String(level).padStart(2)}  ${String(next ?? "cap").padStart(6)} / ${String(levelThreshold(level)).padStart(6)}${next === null ? "" : ` / ${Math.round(next / ordinaryKillXp(level))}`}`);
  }
  lines.push("", "Route assumptions:", ...ROUTE_ASSUMPTIONS.map(line => `  ${line}`),
    ...routeLines("Every quest (what the level table is sized to)", every), ...routeLines("Story only (optional quests skipped)", story));
  // What skipping the optional quests costs, in the fighting that makes it up.
  const behind = every.xp - story.xp, at = levelAt(story.xp);
  lines.push("", `Skipping every optional quest leaves the story-only captain ${Math.round(behind)} XP behind: ${Math.round(behind / ordinaryKillXp(at))} ordinary L${at} kills, ` +
    `${(behind / groundGrindXpPerHour(at) * 60).toFixed(1)} min of fighting them straight; the optional quests take ${minutes(every.seconds - story.seconds)} min.`);
  const under = story.steps.filter(step => step.level > step.acceptLevel);
  lines.push(`Story-only quests accepted below their level: ${under.map(step => `${step.quest} (L${step.level} at L${step.acceptLevel})`).join(", ") || "none"}.`);
  lines.push("", "Minutes at each level (minute it is reached): design pace / every quest / story only");
  const cell = (route: Route, level: number) => {
    const span = levelSpan(route, level);
    return (span ? `${span.minutes.toFixed(1)}${span.partial ? "+" : ""} (at ${span.at.toFixed(1)})` : "not reached").padEnd(18);
  };
  for (const { level, minutes: budget } of PACING_BUDGET) lines.push(`  L${level}  ~${String(budget).padEnd(5)} ${cell(every, level)} ${cell(story, level)}`);
  lines.push("  + = the route ends inside the level.");
  // Everything a captain levels by, done straight: no selling, no trips home.
  lines.push("", "XP an hour by what the captain does, each done straight (its own handling and solo supply; no selling, no trips home)");
  for (const { level } of PACING_BUDGET) {
    const span = levelSpan(every, level), questing = span && !span.partial ? xpToNext(level)! / span.minutes * 60 : null;
    lines.push(`  L${level}  ground fighting ${Math.round(groundGrindXpPerHour(level))}${questing === null ? "" : `  questing (every quest) ${Math.round(questing)}, fighting is ${Math.round(100 * groundGrindXpPerHour(level) / questing)}% of it`}`);
  }
  for (const rate of straightXpRates()) {
    const level = Math.round(rate.level);
    lines.push(`  ${rate.kind === "Mine" ? "mining" : "ships "} ${rate.id.padEnd(22)} L${String(level).padEnd(2)} ${String(Math.round(rate.xpPerHour)).padStart(6)}, ${Math.round(100 * rate.xpPerHour / groundGrindXpPerHour(level))}% of ground fighting at its level`);
  }
  lines.push("", `All quest turn-ins (authored XP / credits; credits run ${QUEST_CREDIT_MINUTES.join("-")} minutes of income at the quest's level, ${ADVENTURE_PAY}× for an adventure)`);
  for (let level = 1; level <= Math.max(...CONTENT.questList.map(quest => quest.level)); level++)
    lines.push(`  L${level} a minute of income ${(incomePerHour(level) / 60).toFixed(1)} cr`);
  for (const quest of CONTENT.questList) lines.push(`${quest.id.padEnd(24)} ${String(quest.rewards.xp).padStart(4)} XP / ${quest.rewards.credits} cr${quest.optional ? " (optional)" : ""}`);
  lines.push("", "Repeatable race rewards (flat XP / purse; medal XP and credits pay once separately)");
  for (const race of SOL_RACES.values()) lines.push(`${race.id}: ${race.xp} XP / ${race.credits} cr`);
  return lines.join("\n");
}

if (import.meta.main) {
  console.log(report());
  const short = await combatReport({ durationSeconds: SHORT_FIGHT_SECONDS, chain: true });
  const burst = await combatReport({ durationSeconds: BURST_FIGHT_SECONDS, runs: BURST_RUNS });
  console.log("\n" + killRewardsReport().join("\n"));
  const noted = warnings(short, burst);
  console.log("\nDesign warnings (informational, never failures)" + (noted.length ? "" : ": none"));
  for (const message of noted) console.log(`WARN ${message}`);
  const failed = failures();
  for (const message of failed) console.error(`FAIL ${message}`);
  if (failed.length) process.exit(1);
  console.log("\nprogression: no content bugs");
}
