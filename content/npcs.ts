import type { Npc } from "../src/shared/content/types";
import { FARADAY, GANTRY, HIGHPORT, SUNDOWN } from "./uniforms";

// The NPCs. Each wears the one suit in a full authored set: station staff in their
// station's uniform (content/uniforms.ts) with their own helmet, crest, accents, pads and gloves, independents in
// their own colours; the comment over each set names its idea. Most stand empty-handed; only a few at their work hold
// a tool: Mara Ellis, whose family built your ship (a giant wrench); on Faraday Tobias Reyes, the quartermaster (his
// clipboard), Juno Park of the garden (her watering lance), Adam Sol of the benches (his torch) and Iko Brandt of the
// gantry (the crane's pendant remote).

export const NPCS: readonly Npc[] = [
  {
    id: "MARA_ELLIS",
    name: "Mara Ellis",
    zone: "ELLIS_YARD",
    portrait: "mara-ellis",
    greeting: "Watch your step round the cradle. There's a hull on it.",
    // The shipwright: workshop-orange coveralls and leather-brown trousers, the Wayfarer's cream enamel on helmet, pads and
    // pack, the yard's ochre stripe for a crest and down her seams, a brown leather bandolier and gloves.
    loadout: { colours: {
      helmet: "#EDE3CC", helmetAccent: "#B8412E", crest: "#C08A2E", visor: "#1E140A", body: "#C0622A", bodyAccent: "#5F3E2A",
      pack: "#EDE3CC", shoulders: "#EDE3CC", legs: "#4E3626", legsAccent: "#C08A2E", knees: "#EDE3CC", gloves: "#6B4A30",
      boots: "#3A281C", lights: "#FFB444",
    }, held: ["WRENCH"] },
  },
  {
    id: "ROSA_ELLIS",
    name: "Rosa Ellis",
    zone: "FARADAY_STATION",
    portrait: "rosa-ellis",
    greeting: "I've three ships waiting on parts the robots took.",
    // The yard's counter: the family's cream helmet and ochre stripe over a sober black suit, silver shoulder plates
    // and knees, ochre fittings and seams, the bookkeeper's tan kid gloves and lamplight-white lights; the dispatcher's
    // handset in her left hand.
    loadout: { colours: {
      helmet: "#EDE3CC", helmetAccent: "#B9C0C6", crest: "#C08A2E", visor: "#0C1218", body: "#1E1F22", bodyAccent: "#C08A2E",
      pack: "#1E1F22", shoulders: "#B9C0C6", legs: "#1E1F22", legsAccent: "#C08A2E", knees: "#B9C0C6", gloves: "#A07A52",
      boots: "#121214", lights: "#FFF2D6",
    }, held: ["REMOTE"] },
  },
  {
    id: "QUARTERMASTER",
    name: "Tobias Reyes",
    zone: "FARADAY_STATION",
    portrait: "quartermaster",
    greeting: "If you see a robot carrying a crate, the crate is probably mine.",
    // The old quartermaster in command gold: a graphite peaked-cap helmet with a white-beard crest down its keel, clean
    // cream epaulettes, brass fittings on dark leather straps, white gloves and polished black boots.
    loadout: { colours: {
      helmet: "#34383F", helmetAccent: "#B8412E", crest: "#ECE6D8", visor: "#0C1218", ...FARADAY.COMMAND, bodyAccent: "#9C5A28",
      pack: "#34383F", shoulders: "#E6D8BC", knees: "#34383F", gloves: "#ECE6D8", boots: "#141416", lights: "#FFB444",
    }, held: ["CLIPBOARD"] },
  },
  {
    id: "DOT_CALLOWAY",
    name: "Dot Calloway",
    job: "Outfitter",
    zone: "FARADAY_STATION",
    portrait: "dot-calloway",
    vendor: "OUTFITTER",
    greeting: "Come in and have a look. I sell rocket launchers and the plating to go with them.",
    // The outfitter dressed to sell: a wine-plum showroom coat over Black Watch green with a mustard over-check, her
    // cream cap for a helmet with a tartan-red crest, silver fittings where the robots took her brass buttons, khaki
    // canvas gloves and oxblood brogues.
    loadout: { colours: {
      helmet: "#E6D8BC", helmetAccent: "#B9C0C6", crest: "#A3352A", visor: "#0C1218", body: "#4E2238", bodyAccent: "#B9C0C6",
      pack: "#24402E", shoulders: "#4E2238", legs: "#24402E", legsAccent: "#C8A040", knees: "#24402E", gloves: "#A89A70",
      boots: "#5A2420", lights: "#FF7A4D",
    }, held: [] },
  },
  {
    id: "JUNO_PARK",
    name: "Juno Park",
    zone: "FARADAY_STATION",
    portrait: "juno-park",
    greeting: "Keep off the beds, please.",
    // The horticulturist in garden green: her cream sun hat for a helmet with its sky-blue band, marmalade-orange
    // fittings, a terracotta flowerpot pack, tomato-red gardening gloves, knees and boots brown from the beds, grow-lamp lights.
    loadout: { colours: {
      helmet: "#E6D8BC", helmetAccent: "#B8412E", crest: "#6E9FCB", visor: "#0C1218", ...FARADAY.GARDEN, bodyAccent: "#D2742C",
      pack: "#A4532F", shoulders: "#E6D8BC", knees: "#5A4330", gloves: "#C2402E", boots: "#5A4330", lights: "#C69BFF",
    }, held: ["LANCE"] },
  },
  {
    id: "ADAM_SOL",
    name: "Adam Sol",
    zone: "FARADAY_STATION",
    portrait: "adam-sol",
    greeting: "Hold on, let me finish this seam.",
    // The welder in engineering red: a smoke-black hood and pads with a teal goggle crest, green welding glass,
    // leather apron straps and tan gauntlets, his torch's blue in the lights.
    loadout: { colours: {
      helmet: "#26292E", helmetAccent: "#41464E", crest: "#2F8A82", visor: "#0C1A14", ...FARADAY.ENGINEERING, bodyAccent: "#7A5636",
      pack: "#26292E", shoulders: "#26292E", knees: "#26292E", gloves: "#9A7650", boots: "#2C221A", lights: "#7FB8FF",
    }, held: ["TORCH"] },
  },
  {
    id: "IKO_BRANDT",
    name: "Iko Brandt",
    zone: "FARADAY_STATION",
    portrait: "iko-brandt",
    greeting: "Stay out from under my crane.",
    // The foreman in engineering red under hi-vis: a mustard hard hat with a black hazard crest, mustard pads and bands,
    // a blue beacon in the lights, and gloves and boots black with crane grease.
    loadout: { colours: {
      helmet: "#D6A02A", helmetAccent: "#B8412E", crest: "#1A1A1C", visor: "#0C1218", ...FARADAY.ENGINEERING, bodyAccent: "#D6A02A",
      pack: "#3A3F47", shoulders: "#D6A02A", knees: "#D6A02A", gloves: "#2A2420", boots: "#1C1714", lights: "#5FA8FF",
    }, held: ["REMOTE"] },
  },
  {
    id: "HEDDA_LARK",
    name: "Hedda Lark",
    zone: "FARADAY_STATION",
    portrait: "hedda-lark",
    greeting: "Reactor's running steady.",
    // The reactor chief in science blue, clean and exact: a chrome fishbowl over a cream collar ring, cream pads and
    // bands giving pale brass, blue-tinted glass, black gloves and boots, the core's cyan in her lights.
    loadout: { colours: {
      helmet: "#CDD0D4", helmetAccent: "#B9C0C6", crest: "#E6D8BC", visor: "#0E1A2A", ...FARADAY.SCIENCE, bodyAccent: "#E6D8BC",
      pack: "#CDD0D4", shoulders: "#E6D8BC", knees: "#E6D8BC", gloves: "#16181B", boots: "#16181B", lights: "#5FE0E8",
    }, held: [] },
  },
  {
    id: "DRONE_TECH",
    name: "Nikos Mavros",
    zone: "FARADAY_STATION",
    portrait: "drone-tech",
    greeting: "Mind yourself on the deck.",
    // The apprentice drone tech, not yet in the station's red: his uncle's old coverall in faded Aegean blue, a
    // whitewashed helmet with a terracotta crest, terracotta pads, brass fittings, worn brown gloves and boots, the
    // charging bays' cyan in his lights.
    loadout: { colours: {
      helmet: "#ECE8DE", helmetAccent: "#B8862E", crest: "#B5573A", visor: "#0C1218", body: "#4F7F96", bodyAccent: "#B8862E",
      pack: "#E6E1D3", shoulders: "#B5573A", legs: "#3A6378", legsAccent: "#E6E1D3", knees: "#B5573A", gloves: "#5A4330",
      boots: "#2C221A", lights: "#4FD1C5",
    }, held: [] },
  },
  {
    id: "GANTRY_CLERK",
    name: "Kenji Mori",
    zone: "GANTRY_WORKS",
    portrait: "gantry-clerk",
    greeting: "Got a delivery for me?",
    // The receiving clerk in Gantry's canvas: an ink-graphite helmet with a ledger-cream crest, brass spectacle-rim
    // fittings, terracotta shoulder boards and copper buckles, clean cotton ledger gloves and black safety boots.
    loadout: { colours: {
      helmet: "#23262A", helmetAccent: "#9C7C42", crest: "#E6D8BC", visor: "#0C1218", ...GANTRY, bodyAccent: "#A4532F",
      pack: "#2E3034", shoulders: "#A4532F", knees: "#2E3034", gloves: "#E2DBC8", boots: "#1A1A1C", lights: "#FFB444",
    }, held: [] },
  },
  {
    id: "HIGHPORT_ARCHIVIST",
    name: "Sima Vale",
    zone: "LUNAR_HIGHPORT",
    portrait: "highport-archivist",
    greeting: "Keep your voice down, please. I'm listening to the lane.",
    // The listener in Highport's frost and sage: a night-indigo helmet and pads with a pale violet crest for the far
    // signal, a brass harness, brown leather gloves and boots, phosphor-green lights like her receivers.
    loadout: { colours: {
      helmet: "#221E36", helmetAccent: "#9C7C42", crest: "#B9A2E0", visor: "#0E1A2A", ...HIGHPORT, bodyAccent: "#B8862E",
      pack: "#2E4636", shoulders: "#221E36", knees: "#221E36", gloves: "#6B4E32", boots: "#4A3526", lights: "#7CF08A",
    }, held: [] },
  },
  {
    id: "HIGHPORT_LAMP_KEEPER",
    name: "Hester Lund",
    zone: "LUNAR_HIGHPORT",
    portrait: "highport-lamp-keeper",
    greeting: "You can see Tycho crater from this window.",
    // An old hand at Highport's window: the station's frost and sage gone soft with wear, a cream helmet with brass
    // bands and an amber crest for the lamp, a lamp keeper's warm amber lights.
    loadout: { colours: {
      helmet: "#E8E2D0", helmetAccent: "#B8862E", crest: "#E8A23A", visor: "#0E1A2A", ...HIGHPORT, bodyAccent: "#B8862E",
      pack: "#3C4A3E", shoulders: "#E8E2D0", knees: "#3C4A3E", gloves: "#6B4E32", boots: "#3A2A1E", lights: "#FFC864",
    }, held: [] },
  },
  {
    id: "FARADAY_STORES_KEEPER",
    name: "Nell Mercer",
    job: "Storekeeper",
    zone: "FARADAY_STATION",
    portrait: "faraday-stores-keeper",
    vendor: "QUARTERMASTER",
    greeting: "What are you short of?",
    loadout: { colours: {
      helmet: "#E6D8BC", helmetAccent: "#B8412E", crest: "#2F8A82", visor: "#0C1218", ...FARADAY.COMMAND, bodyAccent: "#9C5A28",
      body: "#44535B", legs: "#30383E", pack: "#34383F", shoulders: "#E6D8BC", knees: "#34383F", gloves: "#A89A70", boots: "#141416", lights: "#FFB444",
    }, held: [] },
  },
  {
    id: "FARADAY_SHIPWRIGHT",
    name: "Owen Pike",
    job: "Shipwright",
    zone: "FARADAY_STATION",
    portrait: "faraday-shipwright",
    vendor: "FARADAY_SHIPWRIGHTS",
    greeting: "Let's see what your ship needs.",
    loadout: { colours: {
      helmet: "#EDE3CC", helmetAccent: "#B9C0C6", crest: "#C08A2E", visor: "#0C1218", body: "#46515A", bodyAccent: "#C08A2E",
      pack: "#46515A", shoulders: "#B9C0C6", legs: "#30383E", legsAccent: "#C08A2E", knees: "#B9C0C6", gloves: "#A07A52",
      boots: "#121214", lights: "#FFF2D6",
    }, held: [] },
  },
  {
    id: "ELLIS_YARD_SHIPWRIGHT",
    name: "Kit Rowan",
    job: "Shipwright",
    zone: "ELLIS_YARD",
    portrait: "ellis-yard-shipwright",
    vendor: "ELLIS_SHIPWRIGHTS",
    greeting: "What can I build for you?",
    loadout: { colours: {
      helmet: "#EDE3CC", helmetAccent: "#B8412E", crest: "#C08A2E", visor: "#1E140A", body: "#966342", bodyAccent: "#5F3E2A",
      pack: "#EDE3CC", shoulders: "#EDE3CC", legs: "#4E3626", legsAccent: "#C08A2E", knees: "#EDE3CC", gloves: "#6B4A30",
      boots: "#3A281C", lights: "#FFB444",
    }, held: [] },
  },
  {
    id: "GANTRY_SHIPWRIGHT",
    name: "Ada Voss",
    job: "Shipwright",
    zone: "GANTRY_WORKS",
    portrait: "gantry-shipwright",
    vendor: "GANTRY_SHIPWRIGHTS",
    greeting: "After a faster engine?",
    loadout: { colours: {
      helmet: "#6B4A30", helmetAccent: "#9C7C42", crest: "#D6A02A", visor: "#0C1218", ...GANTRY, bodyAccent: "#A4532F",
      pack: "#2E3034", shoulders: "#D6A02A", knees: "#2E3034", gloves: "#E2DBC8", boots: "#1A1A1C", lights: "#FFB444",
    }, held: [] },
  },
  {
    id: "HIGHPORT_SHIPWRIGHT",
    name: "Leon Rook",
    job: "Shipwright",
    zone: "LUNAR_HIGHPORT",
    portrait: "highport-shipwright",
    vendor: "HIGHPORT_SHIPWRIGHTS",
    greeting: "Thinking of a bigger ship?",
    loadout: { colours: {
      helmet: "#CDD0D4", helmetAccent: "#9C7C42", crest: "#2E4636", visor: "#0E1A2A", ...HIGHPORT, bodyAccent: "#B8862E",
      pack: "#2E4636", shoulders: "#CDD0D4", knees: "#221E36", gloves: "#6B4E32", boots: "#4A3526", lights: "#7CF08A",
    }, held: [] },
  },
  // Tycho's co-op at the Landing: farming families in their own suits, regolith-grey and patched, each with one
  // colour of their own and the co-op's sage band on the helmet.
  {
    id: "TYCHO_CHAIR",
    name: "Marion Fletcher",
    job: "Mayor",
    zone: "TYCHO",
    portrait: "tycho-chair",
    greeting: "Everyone who came in off the floor is sleeping in the long house now.",
    // The one everyone answers to: a cream helmet with the co-op's sage band, a deep green suit worn grey at the knees,
    // a terracotta crest and ochre seams, sturdy brown gloves and boots, warm amber lights.
    loadout: { colours: {
      helmet: "#E6DDC8", helmetAccent: "#7E9A6E", crest: "#B8562E", visor: "#1A1610", body: "#3E5240", bodyAccent: "#C08A2E",
      pack: "#8A8378", shoulders: "#E6DDC8", legs: "#4A4A42", legsAccent: "#C08A2E", knees: "#8A8378", gloves: "#6B4A30",
      boots: "#3A2C20", lights: "#FFB444",
    }, held: [] },
  },
  {
    id: "TYCHO_LINESMAN",
    name: "Teo Brannigan",
    zone: "TYCHO",
    portrait: "tycho-linesman",
    greeting: "If a light's out on the Landing, tell me.",
    // The man who keeps the pylons lit: hazard ochre on a dust-grey suit, a graphite helmet with the sage band and an
    // amber crest like his lamps, rubber-black gloves, the wrench he never puts down.
    loadout: { colours: {
      helmet: "#3A3A3C", helmetAccent: "#7E9A6E", crest: "#F0A830", visor: "#0E1012", body: "#9A938A", bodyAccent: "#E0A030",
      pack: "#E0A030", shoulders: "#3A3A3C", legs: "#6E6A64", legsAccent: "#E0A030", knees: "#3A3A3C", gloves: "#1E1E20",
      boots: "#2A2622", lights: "#FFB444",
    }, held: ["WRENCH"] },
  },
  {
    id: "TYCHO_COOK",
    name: "Nan Pettibone",
    zone: "TYCHO",
    portrait: "tycho-cook",
    greeting: "There's soup on in the kitchen if you want some.",
    // The kitchen by the greenhouse: plum-purple suit and crest, a cream helmet and pads with the sage band, an apron-white
    // pack, ochre fittings, soft tan gloves.
    loadout: { colours: {
      helmet: "#EDE3CC", helmetAccent: "#7E9A6E", crest: "#6E3A5E", visor: "#1A1214", body: "#5E3452", bodyAccent: "#C08A2E",
      pack: "#EDE3CC", shoulders: "#EDE3CC", legs: "#4A2E42", legsAccent: "#C08A2E", knees: "#EDE3CC", gloves: "#B08A64",
      boots: "#3A2C20", lights: "#FFC870",
    }, held: [] },
  },
  {
    id: "TYCHO_STOREKEEPER",
    name: "Dell Harrow",
    job: "Storekeeper",
    zone: "TYCHO",
    portrait: "tycho-storekeeper",
    vendor: "TYCHO_STORES",
    greeting: "My prices are low for the families, so please don't tell the miners.",
    // The co-op's stores: a terracotta suit and helmet, cream pads, the sage band, a brown leather pack for the ledger.
    loadout: { colours: {
      helmet: "#B8562E", helmetAccent: "#7E9A6E", crest: "#EDE3CC", visor: "#1A1210", body: "#A04A2A", bodyAccent: "#EDE3CC",
      pack: "#6B4A30", shoulders: "#EDE3CC", legs: "#5A3A2A", legsAccent: "#EDE3CC", knees: "#EDE3CC", gloves: "#6B4A30",
      boots: "#3A2C20", lights: "#FFB444",
    }, held: [] },
  },
  {
    id: "TYCHO_PUMP_KEEPER",
    name: "Arlo Kettering",
    zone: "TYCHO",
    portrait: "tycho-pump-keeper",
    greeting: "Every drop of water on the Landing comes up through this station.",
    // The ice line's keeper down on the floor: Highport-ice blue suit gone grey with dust, a white helmet with the
    // sage band, a brass crest, black rubber gloves and boots, cool white lights.
    loadout: { colours: {
      helmet: "#E8ECEE", helmetAccent: "#7E9A6E", crest: "#B8862E", visor: "#0E1A2A", body: "#4E6A80", bodyAccent: "#B8862E",
      pack: "#8A8378", shoulders: "#E8ECEE", legs: "#3E4E5C", legsAccent: "#B8862E", knees: "#8A8378", gloves: "#1E1E20",
      boots: "#22262A", lights: "#D8F0FF",
    }, held: [] },
  },
  // The out-farm on the east floor: the one family that stayed when the harvesters turned.
  {
    id: "TYCHO_FARM_KEEPER",
    name: "Oda Pettibone",
    zone: "TYCHO",
    portrait: "tycho-farm-keeper",
    greeting: "Keep away from the harvesters. They'll go for anyone now.",
    // Nan's sister, who would not come in: a field-green suit faded at the knees, straw-yellow seams and crest, a cream
    // helmet with the sage band, a canvas-brown pack, work gloves.
    loadout: { colours: {
      helmet: "#E3DCC4", helmetAccent: "#7E9A6E", crest: "#C9A63A", visor: "#14160F", body: "#5E7350", bodyAccent: "#C9A63A",
      pack: "#8A7A5A", shoulders: "#E3DCC4", legs: "#4A5540", legsAccent: "#C9A63A", knees: "#8A8378", gloves: "#6B4A30",
      boots: "#3A2C20", lights: "#FFB444",
    }, held: [] },
  },
  {
    id: "TYCHO_FARMHAND",
    name: "Pim Achterberg",
    zone: "TYCHO",
    portrait: "tycho-farmhand",
    greeting: "Don't ask me to jump that trench again.",
    // Oda's farmhand, stuck across the trench: washed-out blue overalls of a suit, a pale grey helmet with the sage
    // band and a blue crest, bone-white seams, dark gloves and boots.
    loadout: { colours: {
      helmet: "#C8CED2", helmetAccent: "#7E9A6E", crest: "#5F7FA0", visor: "#101820", body: "#5A6E86", bodyAccent: "#D8D2C0",
      pack: "#7A6A50", shoulders: "#C8CED2", legs: "#44546A", legsAccent: "#D8D2C0", knees: "#8A8378", gloves: "#3A3A3C",
      boots: "#2A2622", lights: "#FFC870",
    }, held: [] },
  },
  // Brightline's claims camp on its rise before the Dark: the salvage company's foreman, in the company's colours.
  {
    id: "TYCHO_FOREMAN",
    name: "Keith Byrne",
    zone: "TYCHO",
    portrait: "tycho-foreman",
    greeting: "I'm the foreman of this camp. What's left of my machines is locked in the shed, and the rest are out on the floor carrying my ore north.",
    // The company man: a white helmet with a signal yellow band and crest, a slate suit with yellow seams and pads,
    // graphite gloves and boots, cool white lights, nothing patched.
    loadout: { colours: {
      helmet: "#ECEEF0", helmetAccent: "#E8B820", crest: "#E8B820", visor: "#0E1418", body: "#4A5866", bodyAccent: "#E8B820",
      pack: "#3A3E44", shoulders: "#E8B820", legs: "#3E4A56", legsAccent: "#E8B820", knees: "#3A3E44", gloves: "#2A2C30",
      boots: "#22252A", lights: "#E8F4FF",
    }, held: [] },
  },
  // His camp's four, each in the company's slate and yellow with one thing of their own: the dig boss's yellow helmet,
  // the electrician's yellow tool pack, the smelter keeper's heat-darkened suit and leather gauntlets, the surveyor's
  // chart case.
  {
    id: "TYCHO_DIG_BOSS",
    name: "Kemal Klotz",
    zone: "TYCHO",
    portrait: "tycho-dig-boss",
    greeting: "The empty hooks on that board are the machines that walked off my dig. The ones with tags are what I have left.",
    loadout: { colours: {
      helmet: "#E8B820", helmetAccent: "#3A3E44", crest: "#3A3E44", visor: "#0E1418", body: "#4A5866", bodyAccent: "#E8B820",
      pack: "#3A3E44", shoulders: "#3A3E44", legs: "#3E4A56", legsAccent: "#E8B820", knees: "#3A3E44", gloves: "#1E1E20",
      boots: "#22252A", lights: "#FFB444",
    }, held: ["REMOTE"] },
  },
  {
    id: "TYCHO_ELECTRICIAN",
    name: "Veda Sankaran",
    zone: "TYCHO",
    portrait: "tycho-electrician",
    greeting: "Mind the cables. Half of them are live.",
    loadout: { colours: {
      helmet: "#ECEEF0", helmetAccent: "#E8B820", crest: "#65C3D0", visor: "#0E1418", body: "#4A5866", bodyAccent: "#E8B820",
      pack: "#E8B820", shoulders: "#E8B820", legs: "#3E4A56", legsAccent: "#E8B820", knees: "#3A3E44", gloves: "#1E1E20",
      boots: "#22252A", lights: "#D8F0FF",
    }, held: [] },
  },
  {
    id: "TYCHO_SMELTER_KEEPER",
    name: "Larissa Porto",
    job: "Smelter Keeper",
    zone: "TYCHO",
    portrait: "tycho-smelter-keeper",
    vendor: "TYCHO_SMELTER",
    greeting: "Sacks go on the scale. I pay by weight for anything with our tag on it.",
    loadout: { colours: {
      helmet: "#ECEEF0", helmetAccent: "#E8B820", crest: "#C0643F", visor: "#1A1210", body: "#4F4948", bodyAccent: "#E8B820",
      pack: "#3A3E44", shoulders: "#4F4948", legs: "#3A3838", legsAccent: "#E8B820", knees: "#2A292A", gloves: "#6B4A30",
      boots: "#2A2622", lights: "#FFC870",
    }, held: [] },
  },
  {
    id: "TYCHO_SURVEYOR",
    name: "Roy Pettersen",
    zone: "TYCHO",
    portrait: "tycho-surveyor",
    greeting: "Hands off the chart, please. The pins are where the claims are.",
    loadout: { colours: {
      helmet: "#ECEEF0", helmetAccent: "#E8B820", crest: "#ECEEF0", visor: "#0E1418", body: "#5A6876", bodyAccent: "#E8B820",
      pack: "#8A7A5A", shoulders: "#ECEEF0", legs: "#3E4A56", legsAccent: "#E8B820", knees: "#3A3E44", gloves: "#6E7074",
      boots: "#22252A", lights: "#E8F4FF",
    }, held: ["CLIPBOARD"] },
  },
  // Act 3's people at the old port: its keeper on the knoll south of the apron, in the old yard's grey and cyan, and
  // Roy's survey hand at the old mine's mouth, in his white and yellow.
  {
    id: "TYCHO_PORT_KEEPER",
    name: "Lisandro Esteves",
    job: "Port Keeper",
    zone: "TYCHO",
    portrait: "tycho-port-keeper",
    vendor: "TYCHO_PORT_SHELF",
    greeting: "That's the old yard's town on the hill. I'm keeping it shut until its families send for their things.",
    loadout: { colours: {
      helmet: "#C8CCCE", helmetAccent: "#3F8FA0", crest: "#C8CCCE", visor: "#10181C", body: "#7A8288", bodyAccent: "#3F8FA0",
      pack: "#5A6068", shoulders: "#C8CCCE", legs: "#4A5058", legsAccent: "#3F8FA0", knees: "#3A3E44", gloves: "#6E7074",
      boots: "#22252A", lights: "#BFEFFF",
    }, held: ["TORCH"] },
  },
  {
    id: "TYCHO_SURVEY_HAND",
    name: "Maarit Blomqvist",
    job: "Survey Hand",
    zone: "TYCHO",
    portrait: "tycho-survey-hand",
    greeting: "The old mine is down that cut. The carts in it still run, so I do my charting from out here.",
    loadout: { colours: {
      helmet: "#ECEEF0", helmetAccent: "#E8B820", crest: "#E8B820", visor: "#0E1418", body: "#6A5E4A", bodyAccent: "#E8B820",
      pack: "#8A7A5A", shoulders: "#ECEEF0", legs: "#4A4438", legsAccent: "#E8B820", knees: "#3A3E44", gloves: "#6E7074",
      boots: "#22252A", lights: "#E8F4FF",
    }, held: ["CLIPBOARD"] },
  },
  // Keith's watchkeeper at the peak post, in the company's slate and yellow with a copper crest, her hands free.
  {
    id: "TYCHO_WATCHKEEPER",
    name: "Ragna Klausen",
    job: "Watchkeeper",
    zone: "TYCHO",
    portrait: "tycho-watchkeeper",
    greeting: "Keith put me up here to watch the mast. The sentries on the crest leave this door alone, so say what you came to say here.",
    loadout: { colours: {
      helmet: "#E8B820", helmetAccent: "#3A3E44", crest: "#B5532A", visor: "#0E1418", body: "#4A5866", bodyAccent: "#E8B820",
      pack: "#6A5E4A", shoulders: "#ECEEF0", legs: "#3E4A56", legsAccent: "#E8B820", knees: "#3A3E44", gloves: "#6B4A30",
      boots: "#22252A", lights: "#FFD98A",
    }, held: [] },
  },
  // Sundown, low over the sun: the house, its regulars, and the high room.
  {
    id: "SUNDOWN_HOST",
    name: "Anselme Gagnon",
    zone: "SUNDOWN",
    portrait: "sundown-host",
    greeting: "Come in. If the sun gets in your eyes, take a seat at the bar with your back to the windows.",
    // The house's cream and terracotta under a peaked brass-banded helmet, white gloves for the door, amber lights like the deck's lamps.
    loadout: { colours: {
      helmet: "#EFE4CC", helmetAccent: "#B8862E", crest: "#A4532F", visor: "#2A1E12", ...SUNDOWN, bodyAccent: "#B8862E",
      pack: "#7A3E24", shoulders: "#A4532F", knees: "#7A3E24", gloves: "#F4EEE0", boots: "#3A2A1E", lights: "#FFC870",
    }, held: ["CLIPBOARD"] },
  },
  {
    id: "SUNDOWN_BARKEEP",
    name: "Odessa Marsh",
    job: "Barkeep",
    zone: "SUNDOWN",
    portrait: "sundown-barkeep",
    vendor: "SUNDOWN_BAR",
    greeting: "The cold tea is my own, with orange peel in it. Everything else comes out here in a crate.",
    // Behind the bar in a bottle-green front with brass trim over the house's terracotta, dark gloves to hide the spills.
    loadout: { colours: {
      helmet: "#EFE4CC", helmetAccent: "#2E5A48", crest: "#B8862E", visor: "#1E2A24", ...SUNDOWN, body: "#2E5A48", bodyAccent: "#B8862E",
      pack: "#3A2A1E", shoulders: "#EFE4CC", knees: "#3A2A1E", gloves: "#3A2A1E", boots: "#2A1E16", lights: "#FFC870",
    }, held: ["FLASK"] },
  },
  {
    id: "SUNDOWN_DOORMAN",
    name: "Tiny Bello",
    zone: "SUNDOWN",
    portrait: "sundown-doorman",
    greeting: "Mr Ives is playing cards through there. Go on in if you've business with him.",
    // The biggest suit in the house, all black iron and oxblood, one brass band on the helmet, red lights that mean no.
    loadout: { colours: {
      helmet: "#26221F", helmetAccent: "#B8862E", crest: "#6E1F1A", visor: "#0E0C0B", body: "#2E2A27", bodyAccent: "#6E1F1A",
      pack: "#1A1716", shoulders: "#6E1F1A", legs: "#26221F", legsAccent: "#6E1F1A", knees: "#3E3833", gloves: "#1A1716", boots: "#1A1716", lights: "#FF5A3C",
    }, held: [] },
  },
  {
    id: "SUNDOWN_RIGGER",
    name: "Tam Reyes",
    zone: "SUNDOWN",
    portrait: "sundown-rigger",
    greeting: "I helped build this place, and the frame around the big window is my welding.",
    // A yard suit forty years faded: rust orange gone to salmon, patched grey knees, a welder's dark visor, a tired amber light.
    loadout: { colours: {
      helmet: "#C98A68", helmetAccent: "#6E6A64", crest: "#6E6A64", visor: "#1A1410", body: "#B8765A", bodyAccent: "#8E8880",
      pack: "#5A544E", shoulders: "#8E8880", legs: "#7A5A4A", legsAccent: "#8E8880", knees: "#6E6A64", gloves: "#4A3A30", boots: "#3A2E26", lights: "#E0A050",
    }, held: ["FLASK"] },
  },
  {
    id: "SUNDOWN_DEALER",
    name: "Marisol Vega",
    zone: "SUNDOWN",
    portrait: "sundown-dealer",
    greeting: "Hands on the table while I deal, please.",
    // The table's own colours: felt green with black sleeves and a gold edge, a green eyeshade of a visor, white gloves so everyone sees her hands.
    loadout: { colours: {
      helmet: "#1E1C1A", helmetAccent: "#C9A441", crest: "#2F7A52", visor: "#3FA36C", body: "#2F7A52", bodyAccent: "#C9A441",
      pack: "#1E1C1A", shoulders: "#1E1C1A", legs: "#1E1C1A", legsAccent: "#C9A441", knees: "#2A2826", gloves: "#F4EEE0", boots: "#1A1716", lights: "#8FE0B0",
    }, held: [] },
  },
  {
    id: "SUNDOWN_PIANIST",
    name: "Osamu Hasegawa",
    zone: "SUNDOWN",
    portrait: "sundown-pianist",
    greeting: "Three of these keys stick, so I play around them.",
    // Evening dress for a suit: midnight blue with ivory shoulders and a wine bow of a crest, soft lamp-white lights.
    loadout: { colours: {
      helmet: "#1F2740", helmetAccent: "#EDE6D6", crest: "#7A2438", visor: "#0E1220", body: "#1F2740", bodyAccent: "#EDE6D6",
      pack: "#151A2C", shoulders: "#EDE6D6", legs: "#151A2C", legsAccent: "#7A2438", knees: "#1F2740", gloves: "#EDE6D6", boots: "#0E1220", lights: "#FFE8C0",
    }, held: [] },
  },
  {
    id: "SUNDOWN_ARCADE_KEEPER",
    name: "Pearl Broussard",
    zone: "SUNDOWN",
    portrait: "sundown-arcade-keeper",
    greeting: "Go easy on the joystick. Parts for these machines are hard to find.",
    // Pay Dirt's own colours: the prospector's orange with a cream helmet, a cyan visor and lights, tool-black gloves.
    loadout: { colours: {
      helmet: "#F2E8D5", helmetAccent: "#E07A2C", crest: "#E07A2C", visor: "#3E9FB4", body: "#E07A2C", bodyAccent: "#F2E8D5",
      pack: "#5D5868", shoulders: "#F2E8D5", legs: "#B85A14", legsAccent: "#F2E8D5", knees: "#5D5868", gloves: "#2A2622", boots: "#3A2A1E", lights: "#86DCF0",
    }, held: ["REMOTE"] },
  },
  {
    id: "SUNDOWN_COMMODORE",
    name: "Walter Ives",
    zone: "SUNDOWN",
    portrait: "sundown-commodore",
    greeting: "Sit down if you're playing, and keep your voice low.",
    // A liner captain's dress whites gone ivory, heavy gold on the shoulders and helmet, a navy pack, a claret visor.
    loadout: { colours: {
      helmet: "#F0EADC", helmetAccent: "#C9A441", crest: "#C9A441", visor: "#4A1420", body: "#F0EADC", bodyAccent: "#C9A441",
      pack: "#1F2A44", shoulders: "#C9A441", legs: "#1F2A44", legsAccent: "#C9A441", knees: "#F0EADC", gloves: "#F0EADC", boots: "#141A2A", lights: "#FFD890",
    }, held: [] },
  },
  {
    id: "SUNDOWN_CASHIER",
    name: "Henrietta Luo",
    job: "Cashier",
    zone: "SUNDOWN",
    portrait: "sundown-cashier",
    vendor: "SUNDOWN_KEEPSAKES",
    greeting: "I sell signs, chairs and card tables like the ones around Sundown.",
    // At her desk in a counting-house grey with plum sleeves, a brass helmet band, and a small green lamp of a light.
    loadout: { colours: {
      helmet: "#8A8680", helmetAccent: "#B8862E", crest: "#5A2E4A", visor: "#1A1620", body: "#6E6A66", bodyAccent: "#5A2E4A",
      pack: "#3A363A", shoulders: "#5A2E4A", legs: "#4A4648", legsAccent: "#B8862E", knees: "#5A2E4A", gloves: "#EDE6D6", boots: "#2A2628", lights: "#9FE0A0",
    }, held: ["CLIPBOARD"] },
  },
  {
    id: "SUNDOWN_WATCHER",
    name: "Ruth Calloway",
    zone: "SUNDOWN",
    portrait: "sundown-watcher",
    greeting: "This telescope has a dark filter on it, so it's safe to look through. Watch the edge of the sun, where the flames lift off. I've asked Anselme for a bigger one.",
    // An old hand at the glass: a smoked-gold visor for the glare, a sun-faded ochre suit, brown leather, warm lights.
    loadout: { colours: {
      helmet: "#D8C9A0", helmetAccent: "#8A5A3C", crest: "#D9A441", visor: "#6A4A12", body: "#C9A45A", bodyAccent: "#8A5A3C",
      pack: "#6B4E32", shoulders: "#D8C9A0", legs: "#8A6A3A", legsAccent: "#6B4E32", knees: "#6B4E32", gloves: "#6B4E32", boots: "#4A3526", lights: "#FFD9A0",
    }, held: [] },
  },
];

export default NPCS;
