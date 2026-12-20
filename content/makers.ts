import type { Maker } from "../src/shared/content/types";

// Gear makers: a maker's trade colours what it builds. `lean` lists the stats its trade tends toward,
// most first: flavour guidance, not a rule. An item's stats come from what it is; a generalist's even split is fine.
export const MAKERS: readonly Maker[] = [
  { id: "BRASS_BELL", name: "Brass Bell", lean: ["armor", "shields"], note: "Sealed deepwater work: hulls that keep the sea out first, a field to catch what gets through." },
  { id: "NOMAD_RIDER", name: "Nomad Rider", lean: ["impact", "armor"], note: "Hard canyon shifts: everything hits hard and takes a beating back." },
  { id: "EXPLORER", name: "Explorer", lean: ["crit", "shields"], note: "Far from any bench: sharp eyes for the weak spot, and a spare field for the long way home." },
  { id: "ROCKETEER", name: "Rocketeer", lean: ["haste", "crit"], note: "Quick, precise responses: speed first, a fine edge after." },
  { id: "SURVEYOR", name: "Surveyor", lean: ["armor", "crit", "shields"], note: "Field instruments packed to survive rough landings, ground true enough to read a hairline." },
  { id: "VANGUARD", name: "Vanguard", lean: ["armor", "impact", "haste"], note: "The heaviest yard work: oversized bearings that take blows and land them." },
  { id: "FIELD", name: "Field", lean: ["armor", "shields", "haste"], note: "Dependable and unhurried: built to last the shift, quick only where it costs nothing." },
  { id: "YARD", name: "Yard", lean: ["shields", "armor", "haste"], note: "Crane-yard kit shielded against a hundred machines' chatter and the odd falling load." },
  { id: "HOIST", name: "Hoist", lean: ["impact", "armor"], note: "Crane hardware: massive jaws, and steel to spare around them." },
  { id: "LANTERN", name: "Lantern", lean: ["crit", "haste"], note: "The racing circuit's flare: a sharp eye at speed." },
  { id: "COMET", name: "Comet", lean: ["haste", "impact"], note: "Racing cassettes on hollow ribs: light, fast, and hard where they hit." },
  { id: "COMMAND", name: "Command", lean: ["crit", "shields"], note: "A clean signal held while the alarms howl." },
  { id: "SURVEY", name: "Survey", lean: ["crit"], note: "Broad lenses for picking detail out of clutter, and nothing else." },
  { id: "SAMPLE", name: "Sample", lean: ["crit", "armor"], note: "Assay lenses in barrels built for crowded tables." },
  { id: "SEALED", name: "Sealed", lean: ["shields", "armor"], note: "Every joint pressure-tested in the leakiest bay: it holds." },
  { id: "PULSE", name: "Pulse", lean: ["impact", "haste"], note: "Heavy brass bridges for a brisk, hard discharge." },
  { id: "SHIELDED", name: "Shielded", lean: ["armor", "shields"], note: "Thick steel bands that shrug off a loader's knocks." },
  { id: "LIFTER", name: "Lifter", lean: ["haste", "armor"], note: "Quick, exact movement under load." },
  { id: "DEEP_SURVEY", name: "Deep Survey", lean: ["crit", "impact"], note: "Heavy lenses that find the fault in stubborn rock, and the blow that splits it." },
  { id: "CORE", name: "Core", lean: ["shields", "armor"], note: "Work beside hot machinery: a field first, plate behind it." },
  { id: "OVERCLOCK", name: "Overclock", lean: ["haste", "impact"], note: "Discharges that rattle the test bench." },
];

export default MAKERS;
