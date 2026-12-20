import type { CrewMember } from "../src/shared/content/types";
import { FARADAY } from "./uniforms";

// The station's crew (src/shared/crew-stories.ts, by member id): each wears the one suit (
// "Suit colours") in a full authored set, Faraday's hands in its department uniforms (content/uniforms.ts) with their
// own helmet, crest, accents, pads and gloves, the visitors and the off-duty runner in their own colours; the comment
// over each set names its idea.
export const CREW: readonly CrewMember[] = [
  {
    id: "arrivals-lead",
    // The steady old dock hand in command gold: a station-navy hard hat with a gold crest, brown leather pads and
    // straps giving bronze fittings, worn tan rigger gloves and scuffed brown boots.
    loadout: { colours: {
      helmet: "#1C2D4A", helmetAccent: "#6B4E32", crest: "#D29E35", visor: "#0C1218", ...FARADAY.COMMAND, bodyAccent: "#6B4E32",
      pack: "#9C7428", shoulders: "#6B4E32", knees: "#6B4E32", gloves: "#B89B6E", boots: "#4A3526", lights: "#FFB444",
    }, held: [] },
  },
  {
    id: "arrivals-tail",
    // The new hand in command gold who stumbles under the crate: a too-bright safety-orange helmet and pads, a cream
    // crest, charcoal straps with steel fittings, still-clean canvas gloves.
    loadout: { colours: {
      helmet: "#D2742C", helmetAccent: "#B9C0C6", crest: "#E6D8BC", visor: "#0C1218", ...FARADAY.COMMAND, bodyAccent: "#41464E",
      pack: "#41464E", shoulders: "#D2742C", knees: "#D2742C", gloves: "#E6DDC8", boots: "#2C221A", lights: "#FFE066",
    }, held: [] },
  },
  {
    id: "mechanic",
    // The drone doctor in engineering red: a gunmetal helmet and pads with a spark-amber crest, silver bands giving
    // chrome fittings, oil-grey gloves, amber work lamps.
    loadout: { colours: {
      helmet: "#6E767E", helmetAccent: "#6E767E", crest: "#E0A63A", visor: "#0C1218", ...FARADAY.ENGINEERING, bodyAccent: "#B9C0C6",
      pack: "#6E767E", shoulders: "#6E767E", knees: "#6E767E", gloves: "#4A4744", boots: "#2C221A", lights: "#FFB444",
    }, held: [] },
  },
  {
    id: "gardener",
    // The terrace hand in garden green who chases the irrigation bot: a straw-hat helmet and pads with a leaf crest,
    // a forest pack, yellow rubber gloves and green wellingtons from the wet beds.
    loadout: { colours: {
      helmet: "#D8C48A", helmetAccent: "#6B4E32", crest: "#2A4A2E", visor: "#0C1218", ...FARADAY.GARDEN, bodyAccent: "#D8C48A",
      pack: "#2A4A2E", shoulders: "#D8C48A", knees: "#D8C48A", gloves: "#D9B23A", boots: "#2E5A34", lights: "#7CF08A",
    }, held: [] },
  },
  {
    id: "pointer",
    // A visitor showing off Earth: a teal travelling suit over holiday-white trousers, a white helmet with an
    // Earth-blue crest, tan walking gloves and boots, sunny lights.
    loadout: { colours: {
      helmet: "#EEEAE2", helmetAccent: "#B9C0C6", crest: "#6E9FCB", visor: "#0E1A2A", body: "#245E58", bodyAccent: "#EEEAE2",
      pack: "#245E58", shoulders: "#EEEAE2", legs: "#E6D8BC", legsAccent: "#245E58", knees: "#EEEAE2", gloves: "#B89B6E",
      boots: "#8A6A44", lights: "#FFE066",
    }, held: [] },
  },
  {
    id: "watcher",
    // A visiting stargazer framing the view: a purple coat over charcoal, a spyglass-brass helmet, pads and bands,
    // violet-tinted glass, cream gloves and starlight-white lights.
    loadout: { colours: {
      helmet: "#C9A35A", helmetAccent: "#C9A35A", crest: "#2E2E38", visor: "#170F22", body: "#4A3670", bodyAccent: "#C9A35A",
      pack: "#2E2E38", shoulders: "#C9A35A", legs: "#2E2E38", legsAccent: "#C9A35A", knees: "#2E2E38", gloves: "#E6D8BC",
      boots: "#2E2E38", lights: "#FFF2D6",
    }, held: [] },
  },
  {
    id: "sprinter",
    // An off-duty sprinter: a rose tracksuit with white stripes, a white helmet and pads, amber sport glass, charcoal
    // running gloves and pack, white trainers and lime pace lights.
    loadout: { colours: {
      helmet: "#EEEAE2", helmetAccent: "#B9C0C6", crest: "#C8607E", visor: "#1E140A", body: "#C8607E", bodyAccent: "#EEEAE2",
      pack: "#41464E", shoulders: "#EEEAE2", legs: "#C8607E", legsAccent: "#EEEAE2", knees: "#EEEAE2", gloves: "#41464E",
      boots: "#EEEAE2", lights: "#7CF08A",
    }, held: [] },
  },
];

export default CREW;
