import type { Enemy } from "../../src/shared/content/types";

// Dev enemies: the combat vocabulary's examples on an enemy's side, reachable only from the dev combat sandbox. Each wears a
// live enemy's model and plays its attack verbs' clips (an enemy's clips are authored in its model file), so each is limited to
// the verbs of the model it reuses. Between them every control lands on the captain from every shape: point-blank circle,
// cone, line, and a circle and a line laid on the captain's ground.
export const DEV_ENEMIES: readonly Enemy[] = [
  {
    id: "DEV_HOIST_TESTER", name: "Dev Hoist Tester", rig: "CRANE", faction: "STATION", model: "OLD_HOIST", levels: [1, 1], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, aggroRange: 14,
    stats: [{ level: 1, shields: 50000, xp: 0, damage: { attack: 5, auto: 1 } }],
    attacks: [
      // A line drags the captain in; a cone silences; a point-blank circle throws them back.
      { verb: "MAGNETIC_HOOK", shape: { kind: "LINE", length: 10, width: 1.8 }, interruptible: true,
        effects: [{ kind: "STATUS", status: { id: "PULLED", seconds: 0.6, distance: 8 } }] },
      { verb: "HOOK", shape: { kind: "CONE", radius: 7, arcDegrees: 120 }, interruptible: false,
        effects: [{ kind: "STATUS", status: { id: "SILENCED", seconds: 4 } }] },
      { verb: "QUAKE", shape: { kind: "CIRCLE", radius: 5 }, interruptible: false,
        effects: [{ kind: "STATUS", status: { id: "KNOCKED_BACK", seconds: 0.6, distance: 6 } }] },
    ],
    auto: { verb: "SWING", kind: "SWIPE" },
    sounds: { idleRate: 0.55, defeat: "hoist_defeat" },
    loot: "OLD_HOIST",
  },
  {
    id: "DEV_SPRAYER_TESTER", name: "Dev Sprayer Tester", rig: "HOVER", faction: "STATION", model: "IRRIGATION_SPRAYER", levels: [1, 1], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, aggroRange: 20,
    stats: [{ level: 1, shields: 50000, xp: 0, damage: { attack: 5, auto: 1 } }],
    attacks: [
      // Lobbed attacks, laid on the captain's ground: a circle that stuns and a line that slows and roots.
      { verb: "FLOOD", shape: { kind: "CIRCLE", radius: 3.5 }, placed: 14, interruptible: true,
        effects: [{ kind: "STATUS", status: { id: "STUNNED", seconds: 2 } }] },
      { verb: "SPRAY", shape: { kind: "LINE", length: 6, width: 1.8 }, placed: 10, interruptible: false,
        effects: [{ kind: "STATUS", status: { id: "SLOWED", seconds: 5, speedReduction: 0.6 } }, { kind: "STATUS", status: { id: "ROOTED", seconds: 2 } }] },
    ],
    auto: { verb: "SQUIRT", kind: "BOLT", reach: 20 },
    sounds: { idleRate: 0.95 },
    loot: "IRRIGATION_SPRAYER",
  },
  {
    // The supporter: heals its wounded ally, Barriers it, and Bolsters its Power; its ally carries an aura for it in turn.
    id: "DEV_MENDER_TESTER", name: "Dev Mender Tester", rig: "CRANE", faction: "STATION", model: "OLD_HOIST", levels: [1, 1], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, aggroRange: 14,
    stats: [{ level: 1, shields: 3000, xp: 0, damage: { attack: 20, auto: 5 } }],
    attacks: [{ verb: "HOOK", shape: { kind: "CONE", radius: 7, arcDegrees: 120 }, interruptible: true }],
    auto: { verb: "SWING", kind: "SWIPE" },
    support: [
      { effect: { kind: "HEAL_OTHER", coefficient: 25 }, range: 25, every: 3, wounded: 0.95 },
      { effect: { kind: "ABSORB", coefficient: 20, seconds: 6 }, range: 25, every: 8, wounded: 0.95 },
      { effect: { kind: "STATUS", status: { id: "BOLSTERED", seconds: 8, stat: "power", amount: 0.5 } }, range: 25, every: 10 },
    ],
    sounds: { idleRate: 0.7, defeat: "hoist_defeat" },
    loot: "OLD_HOIST",
  },
  {
    id: "DEV_WARDEN_TESTER", name: "Dev Warden Tester", rig: "CRANE", faction: "STATION", model: "OLD_HOIST", levels: [1, 1], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, aggroRange: 14,
    stats: [{ level: 1, shields: 3000, xp: 0, damage: { attack: 20, auto: 5 } }],
    attacks: [{ verb: "QUAKE", shape: { kind: "CIRCLE", radius: 5 }, interruptible: false }],
    auto: { verb: "SWING", kind: "SWIPE" },
    support: [{ effect: { kind: "STATUS", status: { id: "RADIANCE", seconds: 12, radius: 14, stat: "armor", amount: 0.4 } }, range: 14, every: 8 }],
    sounds: { idleRate: 0.55, defeat: "hoist_defeat" },
    loot: "OLD_HOIST",
  },
  // Enemy casting. Each reuses a live model and plays its verbs' clips, so each has only the verbs of the model it wears.
  {
    // The caster: a long cast that an interrupt breaks (FLOOD) and one it cannot (SPRAY); both burn the captain and FLOOD weakens their Power.
    id: "DEV_CASTER_TESTER", name: "Dev Caster Tester", rig: "HOVER", faction: "STATION", model: "IRRIGATION_SPRAYER", levels: [1, 1], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, aggroRange: 20,
    stats: [{ level: 1, shields: 50000, xp: 0, damage: { attack: 8, auto: 1 } }],
    attacks: [
      { verb: "FLOOD", shape: { kind: "LINE", length: 12, width: 2.4 }, interruptible: true, castSeconds: 3,
        effects: [{ kind: "DOT", ticks: 4, interval: 3, coefficient: 0.5 }, { kind: "STATUS", status: { id: "WEAKENED", seconds: 10, stat: "power", amount: 0.3 } }] },
      { verb: "SPRAY", shape: { kind: "LINE", length: 12, width: 1.6 }, interruptible: false, castSeconds: 3,
        effects: [{ kind: "DOT", ticks: 4, interval: 3, coefficient: 0.5 }] },
    ],
    auto: { verb: "SQUIRT", kind: "BOLT", reach: 20 },
    sounds: { idleRate: 0.95 },
    loot: "IRRIGATION_SPRAYER",
  },
  {
    // The interrupter: its burst ends a captain's charge and locks that ability for 6 s; its lunge pushes a charge back. Its autos do not.
    id: "DEV_INTERRUPTER_TESTER", name: "Dev Interrupter Tester", rig: "CART", faction: "STATION", model: "MAGPIE", levels: [1, 1], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, aggroRange: 14,
    stats: [{ level: 1, shields: 50000, xp: 0, damage: { attack: 5, auto: 1 } }],
    attacks: [
      { verb: "BURST", shape: { kind: "CIRCLE", radius: 9 }, interruptible: true, effects: [{ kind: "INTERRUPT", lockoutSeconds: 6 }] },
      { verb: "LUNGE", shape: { kind: "LINE", length: 9, width: 2.4 }, interruptible: false, pushback: true },
    ],
    auto: { verb: "JAB", kind: "SWIPE" },
    sounds: { idleRate: 1.2 },
    loot: "MAGPIE",
  },
  {
    // The mender and enrager: casts that lay no ground. One mends it (a share of what its attacks deal) and can be interrupted; one
    // enrages it, raising its Power, and cannot. Everything it deals pushes back a captain's charge.
    id: "DEV_ENRAGER_TESTER", name: "Dev Enrager Tester", rig: "HEAVY", faction: "STATION", model: "SHEARS", levels: [1, 1], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, aggroRange: 14,
    stats: [{ level: 1, shields: 50000, xp: 0, damage: { attack: 20, auto: 5 } }],
    pushback: true,
    attacks: [
      { verb: "CUTTER_LUNGE", shape: { kind: "CIRCLE", radius: 14 }, interruptible: true, castSeconds: 2.5, groundless: true,
        self: [{ kind: "HEAL_OTHER", coefficient: 100 }] },
      { verb: "SWEEP", shape: { kind: "CIRCLE", radius: 14 }, interruptible: false, castSeconds: 1.5, groundless: true,
        self: [{ kind: "STATUS", status: { id: "BOLSTERED", seconds: 12, stat: "power", amount: 0.5 } }] },
    ],
    auto: { verb: "SNIP", kind: "SWIPE" },
    sounds: { idleRate: 0.85 },
    loot: "SHEARS",
  },
  {
    // The summoner: its slam calls three adds round it for twenty seconds, and breaks if interrupted; its charge hits.
    id: "DEV_SUMMONER_TESTER", name: "Dev Summoner Tester", rig: "WALKER", faction: "STATION", model: "HEAVY_LOADER", levels: [1, 1], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, aggroRange: 14, front: 2.3,
    stats: [{ level: 1, shields: 50000, xp: 0, damage: { attack: 5, auto: 1 } }],
    attacks: [
      { verb: "SLAM", shape: { kind: "CIRCLE", radius: 14 }, interruptible: true, castSeconds: 2, groundless: true,
        summon: { enemy: "DEV_ADD", count: 3, placement: "AROUND_SELF", radius: 3, lifetime: 20 } },
      { verb: "CHARGE", shape: { kind: "LINE", length: 2.3, width: 2.4 }, interruptible: true, dash: 7.7 },
    ],
    auto: { verb: "SHOVE", kind: "SWIPE" },
    sounds: { idleRate: 0.7, defeat: "loader_defeat" },
    loot: "HEAVY_LOADER",
  },
  {
    // What the summoner calls: a drone that gives no loot or XP.
    id: "DEV_ADD", name: "Dev Add", rig: "CART", faction: "STATION", model: "MAINTENANCE_DRONE", levels: [1, 1], rank: "NORMAL", disposition: "HOSTILE", aggroRange: 14,
    stats: [{ level: 1, shields: 300, xp: 50, damage: { attack: 5, auto: 1 } }],
    attacks: [{ verb: "LUNGE", shape: { kind: "LINE", length: 3.2, width: 1.2 }, interruptible: false }],
    auto: { verb: "JAB", kind: "SWIPE" },
    sounds: { idleRate: 1.2 },
    loot: "MAINTENANCE_DRONE",
  },
  {
    // The phased boss: a hook at first; below two thirds of its Shields it opens with a magnetic pull and fights with its quake; below a
    // third it uses the quake and the hook both.
    id: "DEV_PHASED_BOSS", name: "Dev Phased Boss", rig: "CRANE", faction: "STATION", model: "OLD_HOIST", levels: [1, 1], rank: "PRIME", disposition: "HOSTILE", aggressive: true, aggroRange: 14,
    stats: [{ level: 1, shields: 50000, xp: 0, damage: { attack: 20, auto: 5 } }],
    attacks: [{ verb: "HOOK", shape: { kind: "CONE", radius: 7, arcDegrees: 120 }, interruptible: true }],
    phases: [
      { below: 0.66, attacks: [{ verb: "QUAKE", shape: { kind: "CIRCLE", radius: 5 }, interruptible: false }],
        transition: { verb: "MAGNETIC_HOOK", shape: { kind: "LINE", length: 10, width: 1.8 }, interruptible: false,
          effects: [{ kind: "STATUS", status: { id: "PULLED", seconds: 0.6, distance: 6 } }] } },
      { below: 0.33, attacks: [{ verb: "QUAKE", shape: { kind: "CIRCLE", radius: 5 }, interruptible: false },
          { verb: "HOOK", shape: { kind: "CONE", radius: 7, arcDegrees: 120 }, interruptible: true }] },
    ],
    auto: { verb: "SWING", kind: "SWIPE" },
    sounds: { idleRate: 0.55, defeat: "hoist_defeat" },
    loot: "OLD_HOIST",
  },
];

export default DEV_ENEMIES;
