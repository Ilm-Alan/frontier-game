import type { Zone } from "../../src/shared/content/types";
import type { Vec3 } from "../../src/shared/protocol";

/**
 * Tycho crater on the Moon's near side, its floor shaped for play (build/terrain/tycho.ts): the floor about y 0, one
 * thin cliff round it as the zone's edge with its crest near y 165, the origin at the floor's middle. Open ground, no
 * rooms yet. The sky is the one seen from the real crater's centre.
 */
const CENTRE = { latitude: -43.31, longitude: 348.64 };

/** The main pad on the Landing, toward the north edge of the low rise the terrain keeps for it at the south wall's foot (its LANDING). */
const LANDING_PAD: Vec3 = [0, 20, 693];

export const TYCHO: Zone = {

  id: "TYCHO", name: "Tycho", levels: [5, 9], gravity: 0.4,
  surface: { body: "LUNA", ...CENTRE },

  areas: [
    // On the rise and its apron under the south wall, out past the shelf's scrappers to the feet of its flanks.
    {
      id: "TYCHO_LANDING", name: "The Landing", anchor: LANDING_PAD, levels: [5, 6],
      outline: [[-215, 700], [-130, 672], [-60, 662], [20, 640], [90, 600], [140, 560], [220, 650], [240, 1000], [-215, 1000]],
    },
    {
      id: "TYCHO_PUMP_STATION", name: "Pump Station", anchor: [-40, -0.7, 590], levels: [5, 6],
      outline: [[-92, 542], [-15, 538], [10, 565], [5, 620], [-50, 635], [-92, 610]],
    },
    // Under the Landing's bluff, from the Thicket's edge east to the glass pond.
    {
      id: "TYCHO_SOUTH_SLOPES", name: "The South Slopes", anchor: [-50, -5.51, 520], levels: [5, 6],
      outline: [[-170, 470], [-60, 472], [45, 470], [65, 530], [90, 600], [20, 640], [-60, 662], [-130, 672], [-215, 700], [-215, 600]],
    },
    {
      id: "TYCHO_CROSSROADS", name: "The Crossroads", anchor: [0, -6.9, 430], levels: [5, 6],
      outline: [[-130, 345], [-40, 300], [60, 300], [50, 415], [45, 470], [-60, 472], [-170, 470]],
    },
    {
      id: "TYCHO_GLASS_POND", name: "The Glass Pond", anchor: [95, -4.23, 455], levels: [6, 7],
      outline: [[50, 415], [150, 412], [170, 480], [140, 560], [90, 600], [65, 530], [45, 470]],
    },
    // From the mountain's foot to the farm's fields, the south-east ridge its southern side.
    {
      id: "TYCHO_EAST_ROAD", name: "The East Road", anchor: [210, -9.43, 330], levels: [6, 7],
      outline: [[60, 300], [120, 250], [220, 200], [286, 110], [340, 200], [350, 300], [380, 410], [310, 480], [230, 500], [140, 560], [170, 480], [150, 412], [50, 415]],
    },
    // The fields and the yard, out over the trench round the lava tube to the fall that chokes it.
    {
      id: "TYCHO_FARM", name: "The Farm", anchor: [400, -1.8, 230], levels: [6, 7],
      outline: [[286, 110], [450, 100], [470, 200], [525, 235], [530, 345], [510, 420], [450, 440], [380, 410], [350, 300], [340, 200]],
    },
    // The run from its mouth to the bores' far junction with the east bore and the den, with the side bores off them;
    // the squeeze west leaves it for the shearing pen's half, with the store at its end, the deep run past the junction
    // and the side bores off the loop's way back, the run and the pen.
    {
      id: "TYCHO_LAVA_TUBE", name: "The Lava Tube", anchor: [481, -7.93, 303], levels: [6, 7],
      outline: [[462, 244], [492, 244], [510, 250], [510, 266], [494, 274], [494, 292], [516, 306], [528, 330], [528, 346], [512, 352], [494, 357],
        [476, 357], [474.5, 346], [474.5, 330], [470, 322], [450, 320], [450, 302], [466, 295], [466, 288], [450, 284], [450, 268], [466, 266]],
    },
    {
      id: "TYCHO_SHEARING_PEN", name: "The Shearing Pen", anchor: [466.5, -6.4, 377], levels: [6, 7],
      outline: [[470, 322], [474.5, 330], [474.5, 346], [476, 357], [494, 357], [512, 352], [514, 376], [496, 380], [492, 406], [475, 412], [462, 418],
        [448, 410], [438, 378], [438, 360], [446, 350], [450, 332]],
    },
    {
      id: "TYCHO_EAST_WELL", name: "The East Well", anchor: [550, -2.83, 160], levels: [6, 7],
      outline: [[573, 170], [560, 183], [540, 183], [527, 170], [527, 150], [540, 137], [560, 137], [573, 150]],
    },
    // East of the trench under the Steps from the farm's latitude south, and the south-east's wood behind its ridge.
    {
      id: "TYCHO_FAR_STAND", name: "The Far Stand", anchor: [560, 0.16, 330],
      outline: [[450, 100], [530, 80], [660, 40], [1000, 20], [1000, 1000], [240, 1000], [220, 650], [140, 560], [230, 500], [310, 480], [380, 410], [450, 440], [510, 420], [530, 345], [525, 235], [470, 200]],
    },
    // East of the trench, under the slumped terraces of the east wall.
    {
      id: "TYCHO_STEPS", name: "The Steps", anchor: [680, 0.03, -60],
      outline: [[470, -265], [580, -480], [800, -1000], [1000, -1000], [1000, 20], [660, 40], [530, 80], [450, 100], [500, -100]],
    },
    // Between the port road and the trench, round the widest glass.
    {
      id: "TYCHO_MIRROR", name: "The Mirror", anchor: [300, -4.66, -110],
      outline: [[286, 110], [250, -120], [194, -250], [330, -240], [470, -265], [500, -100], [450, 100]],
    },
    // The craters run together in the north-east, from the port road to the wall.
    {
      id: "TYCHO_CHAIN", name: "The Chain", anchor: [365, -13.73, -365],
      outline: [[194, -250], [160, -330], [145, -462], [230, -500], [280, -650], [300, -1000], [800, -1000], [580, -480], [470, -265], [330, -240]],
    },
    // The massif and its foothills, from the haul trail to the port road and the north ridge to the crossroads.
    {
      id: "TYCHO_CENTRAL_PEAK", name: "The Central Peak", anchor: [-60, -10.31, 260], levels: [8, 9],
      outline: [[-250, 0], [-190, -200], [-110, -350], [-60, -470], [50, -435], [145, -462], [160, -330], [194, -250], [250, -120], [286, 110], [220, 200], [120, 250], [60, 300], [-40, 300], [-130, 345], [-200, 260], [-240, 140]],
    },
    {
      id: "TYCHO_PEAK_POST", name: "Peak Post", anchor: [-45, 92, 25], levels: [8, 9],
      outline: [[-17, 36], [-34, 53], [-56, 53], [-73, 36], [-73, 14], [-56, -3], [-34, -3], [-17, 14]],
    },
    {
      id: "TYCHO_RELAY_MAST", name: "The Relay Mast", anchor: [60, 140, -40], levels: [8, 9],
      outline: [[90, -28], [72, -10], [48, -10], [30, -28], [30, -52], [48, -70], [72, -70], [90, -52]],
    },
    // The west floor from the claims' hills to the Thicket's ridge, the wall to the mountain's south-west spur.
    {
      id: "TYCHO_BOULDER_FIELD", name: "The Boulder Field", anchor: [-330, -4.9, 150], levels: [6, 8],
      outline: [[-1000, 10], [-720, 0], [-610, 20], [-500, 5], [-400, 0], [-250, 0], [-240, 140], [-200, 260], [-130, 345], [-200, 340], [-300, 385], [-420, 395], [-520, 450], [-640, 500], [-1000, 520]],
    },
    // The south-west's needle wood, south of its ridge.
    {
      id: "TYCHO_THICKET", name: "The Thicket", anchor: [-330, 8.34, 560],
      outline: [[-1000, 520], [-640, 500], [-520, 450], [-420, 395], [-300, 385], [-200, 340], [-130, 345], [-170, 470], [-215, 600], [-215, 700], [-215, 1000], [-1000, 1000]],
    },
    {
      id: "TYCHO_CLAIMS_CAMP", name: "Brightline Claims", anchor: [-560, 10, -250], levels: [6, 8],
      outline: [[-1000, -290], [-800, -290], [-761, -336], [-690, -420], [-560, -380], [-440, -330], [-330, -330], [-380, -150], [-400, 0], [-500, 5], [-610, 20], [-720, 0], [-1000, 10]],
    },
    // Along the haul trail between the claims and the mountain, up to the north ridge.
    {
      id: "TYCHO_HAUL_TRAIL", name: "The Haul Trail", anchor: [-300, -7.89, -150], levels: [7, 8],
      outline: [[-400, 0], [-380, -150], [-330, -330], [-280, -400], [-180, -455], [-60, -470], [-110, -350], [-190, -200], [-250, 0]],
    },
    // Behind the gate's two ridges, the bay cut into the sunward wall.
    {
      id: "TYCHO_THE_DARK", name: "The Dark", anchor: [-738, 6, -665], levels: [6, 8],
      outline: [[-1000, -1000], [-330, -1000], [-380, -770], [-413, -722], [-470, -650], [-540, -581], [-634, -477], [-690, -420], [-761, -336], [-800, -290], [-1000, -290]],
    },
    // Between the claims and the old port, before the Dark's gate.
    {
      id: "TYCHO_SENTINELS", name: "The Sentinels", anchor: [-300, -1.99, -520],
      outline: [[-330, -1000], [-200, -1000], [-215, -720], [-205, -560], [-180, -455], [-280, -400], [-330, -330], [-440, -330], [-560, -380], [-690, -420], [-634, -477], [-540, -581], [-470, -650], [-413, -722], [-380, -770]],
    },
    // North of the north ridge, the terraces and the ghost town under the north wall.
    {
      id: "TYCHO_OLD_PORT", name: "The Old Port", anchor: [0, 18, -693], levels: [7, 9],
      outline: [[-200, -1000], [-215, -720], [-205, -560], [-180, -455], [-60, -470], [50, -435], [145, -462], [230, -500], [280, -650], [300, -1000]],
    },
    // The old mine under the shelf behind the port's hill, from its portal in. The cut up to the portal and the survey
    // hand's camp west of it are the port's ground, so her quests follow on from the keeper's.
    {
      id: "TYCHO_OLD_MINE", name: "The Old Mine", anchor: [-70, -9.8, -759], levels: [8, 9],
      outline: [[-190, -797], [22, -797], [22, -742], [-40, -729.5], [-186, -729.5]],
    },
  ],
  // A captain arrives at the Landing facing north, out over the bowl, turned 10° to the left (toward the west) so a run
  // straight off the pad passes between two of its rim lamps (posts every 30°, one dead north) and clear of its junction
  // boxes. Brightline's pad in the middle of its yard (build/terrain/claims.ts PAD) opens to a captain who has walked
  // onto it: they arrive facing west-south-west, the office and the road before them, between two lamps as well.
  pads: [
    { id: "TYCHO_LANDING_PAD", name: "The Landing", area: "TYCHO_LANDING", position: LANDING_PAD, yaw: Math.PI + Math.PI / 18, main: true },
    { id: "TYCHO_CLAIMS_PAD", name: "Brightline Claims", area: "TYCHO_CLAIMS_CAMP", position: [-547, 10, -252], yaw: -Math.PI / 2 + Math.PI / 12 },
  ],
  // A captain defeated out at the farm comes round in its yard beside the keeper, not back at the Landing.
  returns: [{ id: "TYCHO_FARM_YARD", area: "TYCHO_FARM", position: [414, -2.09, 221], yaw: -2.36 }],

  npcs: [
    { npc: "TYCHO_CHAIR", position: [-7, 20, 686], yaw: 0.79 },
    {
      npc: "TYCHO_LINESMAN", position: [17, 20, 697], yaw: -1.8,
      walk: { pause: 12, stops: [{ position: [13, 20, 691.5], yaw: -2.47, pause: 6 }, { position: [26, 20, 695], yaw: 2.29, pause: 7 }] },
    },
    {
      npc: "TYCHO_COOK", position: [24, 20, 712], yaw: -2.24,
      walk: { pause: 14, stops: [{ position: [22.5, 20, 716.5], yaw: 1.57, pause: 8 }, { position: [24, 20, 735], yaw: 0, pause: 6 }] },
    },
    { npc: "TYCHO_STOREKEEPER", position: [-36, 20, 700], yaw: 1.76 },
    {
      npc: "TYCHO_PUMP_KEEPER", position: [-45, -0.87, 606], yaw: 0.79,
      walk: { pause: 12, stops: [{ position: [-45.5, -1.84, 617], yaw: 1.57, pause: 6 }, { position: [-49, -0.79, 611], yaw: -2.97, pause: 6 }] },
    },
    {
      npc: "TYCHO_FARM_KEEPER", position: [409.5, -2.17, 216.5], yaw: 0,
      walk: { pause: 12, stops: [{ position: [405.5, -2.28, 214], yaw: -1.57, pause: 6 }, { position: [411, -2.26, 211], yaw: 2.82, pause: 6 }] },
    },
    { npc: "TYCHO_FARMHAND", position: [546, -3.24, 166], yaw: -0.58 },
    // Brightline's camp (build/terrain/claims.ts), each by their own work: the foreman by the pallet of tagged sacks at
    // the way in, facing the road a captain comes up; the dig boss before his roster board at the machine shed's
    // corner; the electrician by her lamp stores at the way out to the Dark; the smelter keeper at her scale's ramp,
    // turned to the pad; the surveyor behind his chart table on the south-east edge.
    { npc: "TYCHO_FOREMAN", position: [-546, 10, -234], yaw: 0.67 },
    { npc: "TYCHO_DIG_BOSS", position: [-547.6, 10, -273.9], yaw: -0.25 },
    { npc: "TYCHO_ELECTRICIAN", position: [-569, 10, -279.6], yaw: 1.07 },
    { npc: "TYCHO_SMELTER_KEEPER", position: [-541.3, 10, -256.6], yaw: -1.3 },
    { npc: "TYCHO_SURVEYOR", position: [-534.23, 10, -244.07], yaw: -2.15 },
    // The old port's keeper by his lamp on the knoll south of the apron (build/terrain/port.ts KEEPER_CAMP), facing the
    // trail, and the survey hand at her camp by the old mine's cut (build/terrain/mine.ts MINE_CAMP), facing it.
    { npc: "TYCHO_PORT_KEEPER", position: [-25.5, 1.79, -546.5], yaw: -1.57 },
    { npc: "TYCHO_SURVEY_HAND", position: [-135.6, -8.31, -710.2], yaw: 1.2 },
    // The watchkeeper at Brightline's post on the mountain's west shoulder (build/terrain/peak.ts), by her lamp, facing the mast.
    { npc: "TYCHO_WATCHKEEPER", position: [-41.5, 92, 24.2], yaw: 2.13 },
  ],

  spawns: [
    // Eighteen for the linesman's twelve, each on its own patch about 50 m apart over the rise's flanks, the ground
    // round its foot and the bluff, clear of the yard on its top.
    {
      id: "TYCHO_SHELF_SCRAPPERS", enemy: "CABLE_SCRAPPER", area: "TYCHO_LANDING",
      points: [
        { id: "shelf-scrapper-1", position: [99, -2.13, 738], approach: [94.08, -0.18, 734.57], yaw: -2.18, level: 5 },
        { id: "shelf-scrapper-2", position: [36, 9.05, 656], approach: [32.95, 9.52, 661.17], yaw: -0.53, level: 5 },
        { id: "shelf-scrapper-3", position: [-131, -8.42, 676], approach: [-125.27, -8.49, 677.79], yaw: 1.27, level: 5 },
        { id: "shelf-scrapper-4", position: [-88, 1.06, 759], approach: [-82.59, 3.08, 756.42], yaw: 2.02, level: 5 },
        { id: "shelf-scrapper-5", position: [219, -5.45, 649], approach: [213.27, -5.28, 650.78], yaw: -1.27, level: 5 },
        { id: "shelf-scrapper-6", position: [59, 3.89, 779], approach: [54.86, 5.64, 774.65], yaw: -2.38, level: 5 },
        { id: "shelf-scrapper-7", position: [210, 0, 762], approach: [204.13, 0, 760.74], yaw: -1.78, level: 5 },
        { id: "shelf-scrapper-8", position: [-215, 2.29, 743], approach: [-209.04, 1.43, 742.28], yaw: 1.69, level: 5 },
        { id: "shelf-scrapper-9", position: [127, 0.25, 640], approach: [123.49, -0.12, 644.86], yaw: -0.63, level: 5 },
        { id: "shelf-scrapper-10", position: [-48, -6.09, 659], approach: [-44.17, -4.14, 663.62], yaw: 0.69, level: 5 },
        { id: "shelf-scrapper-11", position: [167, -4.88, 702], approach: [161.02, -3.97, 702.54], yaw: -1.48, level: 5 },
        { id: "shelf-scrapper-12", position: [-109, -8.62, 688], approach: [-103.2, -8.62, 689.54], yaw: 1.31, level: 5 },
        { id: "shelf-scrapper-13", position: [78, 15.77, 708], approach: [72.04, 17.37, 708.69], yaw: -1.46, level: 5 },
        { id: "shelf-scrapper-14", position: [-150, -0.2, 739], approach: [-144.06, -0.39, 738.13], yaw: 1.72, level: 5 },
        { id: "shelf-scrapper-15", position: [150, 0, 770], approach: [144.34, 0, 768], yaw: -1.91, level: 5 },
        { id: "shelf-scrapper-16", position: [-187, -3.35, 692], approach: [-181.05, -3.71, 692.8], yaw: 1.44, level: 5 },
        { id: "shelf-scrapper-17", position: [223, -6.76, 707], approach: [217.01, -7.19, 707.27], yaw: -1.53, level: 5 },
        { id: "shelf-scrapper-18", position: [-37, 7.37, 781], approach: [-38.63, 9.49, 775.23], yaw: 3.42, level: 5 },
      ],
    },

    {
      id: "TYCHO_PUMP_SCRAPPERS", enemy: "STRAY_SCRAPPER", area: "TYCHO_PUMP_STATION",
      points: [
        { id: "pump-scrapper-1", position: [-44, 0.31, 569], approach: [-44.19, 0.83, 575], yaw: -0.03, level: 5 },
        { id: "pump-scrapper-2", position: [7, -5.12, 584], approach: [1.27, -4.9, 585.76], yaw: -1.27, level: 5 },
      ],
    },
    {
      id: "TYCHO_SLOPE_SCRAPPERS", enemy: "STRAY_SCRAPPER", area: "TYCHO_SOUTH_SLOPES",
      points: [
        { id: "slope-scrapper-1", position: [40, -4.46, 626], approach: [34.26, -6.21, 624.24], yaw: -1.87, level: 5 },
        { id: "slope-scrapper-2", position: [-122, -1.57, 614], approach: [-116.1, -1.37, 612.93], yaw: 1.75, level: 5 },
        { id: "slope-scrapper-3", position: [40, -4.88, 530], approach: [35.37, -4.98, 533.81], yaw: -0.88, level: 5 },
        { id: "slope-scrapper-4", position: [-20, -6.4, 638], approach: [-23.3, -5.5, 632.99], yaw: -2.56, level: 5 },
        { id: "slope-scrapper-5", position: [-14, -6.75, 524], approach: [-16.27, -6.76, 529.56], yaw: -0.39, level: 5 },
        { id: "slope-scrapper-6", position: [-74, -3.63, 638], approach: [-70.36, -3.3, 633.23], yaw: 2.49, level: 5 },
        { id: "slope-scrapper-7", position: [-122, 11.54, 527], approach: [-117.65, 11.21, 531.13], yaw: 0.81, level: 6 },
        { id: "slope-scrapper-8", position: [-92, -3.3, 482], approach: [-89.78, -2.93, 487.57], yaw: 0.38, level: 6 },
      ],
    },
    {
      id: "TYCHO_MULE_HERDS", enemy: "ORE_MULE", area: "TYCHO_SOUTH_SLOPES",
      points: [
        { id: "west-mule-1", position: [-98, 6.24, 582], approach: [-102.82, 7.79, 578.42], yaw: -2.21, level: 6, patrol: { pause: 6, stops: [{ position: [-118, 12.85, 567] }, { position: [-106, 11.74, 557] }] } },
        { id: "west-mule-2", position: [-94, 4.95, 585], approach: [-98.82, 6.5, 581.42], yaw: -2.21, level: 5, patrol: { pause: 6, stops: [{ position: [-114, 11.42, 570] }, { position: [-102, 10.59, 560] }] } },
        { id: "west-mule-3", position: [-101, 5.68, 586], approach: [-105.82, 7.25, 582.42], yaw: -2.21, level: 5, patrol: { pause: 6, stops: [{ position: [-121, 11.81, 571] }, { position: [-109, 12.13, 561] }] } },
        { id: "south-mule-1", position: [-62, -2.19, 532], approach: [-56.62, -3.22, 529.34], yaw: 2.03, level: 6, patrol: { pause: 6, stops: [{ position: [-42, -5.49, 522] }, { position: [-77, -2.95, 517] }] } },
        { id: "south-mule-2", position: [-58, -2.38, 535], approach: [-52.62, -3.12, 532.34], yaw: 2.03, level: 5, patrol: { pause: 6, stops: [{ position: [-38, -5.09, 525] }, { position: [-73, -2.48, 520] }] } },
        { id: "south-mule-3", position: [-65, -1.4, 536], approach: [-59.62, -2.4, 533.34], yaw: 2.03, level: 5, patrol: { pause: 6, stops: [{ position: [-45, -4.78, 526] }, { position: [-80, -2.25, 521] }] } },
        { id: "east-mule-1", position: [20, -5.41, 555], approach: [24.61, -5.5, 551.16], yaw: 2.27, level: 6, patrol: { pause: 6, stops: [{ position: [38, -5.29, 540] }, { position: [5, -4.97, 540] }] } },
        { id: "east-mule-2", position: [24, -5.35, 558], approach: [28.61, -5.65, 554.16], yaw: 2.27, level: 5, patrol: { pause: 6, stops: [{ position: [42, -5.43, 543] }, { position: [9, -4.33, 543] }] } },
        { id: "east-mule-3", position: [17, -5.07, 559], approach: [21.61, -5.46, 555.16], yaw: 2.27, level: 5, patrol: { pause: 6, stops: [{ position: [35, -5.64, 544] }, { position: [2, -4.71, 544] }] } },
        // A fourth herd north of the slopes, toward the crossroads, and the west and south herds grazing in by the
        // pump station's strays: twelve on the slopes and three by the road for the keeper's nine.
        { id: "north-mule-1", position: [-20, -6.93, 495], approach: [-14.54, -5.75, 492.5], yaw: 2, level: 6, patrol: { pause: 6, stops: [{ position: [0, -4.68, 485] }, { position: [-35, -7.87, 480] }] } },
        { id: "north-mule-2", position: [-16, -5.82, 498], approach: [-10.54, -5.37, 495.5], yaw: 2, level: 5, patrol: { pause: 6, stops: [{ position: [4, -4.27, 488] }, { position: [-31, -6.79, 483] }] } },
        { id: "north-mule-3", position: [-23, -7.2, 499], approach: [-17.54, -6.16, 496.5], yaw: 2, level: 5, patrol: { pause: 6, stops: [{ position: [-3, -4.77, 489] }, { position: [-38, -7.81, 484] }] } },
      ],
    },

    {
      id: "TYCHO_RATTLECAN", enemy: "RATTLECAN", area: "TYCHO_SOUTH_SLOPES",
      points: [{ id: "rattlecan", position: [-121, -5.1, 643], approach: [-115.41, -5.18, 645.17], yaw: 1.2, level: 6 }],
    },
    {
      id: "TYCHO_RATTLECAN_GANG", enemy: "STRAY_SCRAPPER", area: "TYCHO_SOUTH_SLOPES",
      points: [
        { id: "nest-guard", position: [-116, -5.57, 648], approach: [-111.2, -6.01, 651.6], yaw: 0.93, level: 6 },
        { id: "nest-walker", position: [-98, -6.39, 656], approach: [-103.22, -6.39, 653.05], yaw: -2.09, level: 6, patrol: { pause: 6, stops: [{ position: [-112, -5.82, 650] }] } },
      ],
    },
    // The road east is not safe. Strays roam beside the road down to the crossroads; a neutral herd grazes across the
    // road past the pond; scrappers pick over a wrecked hauler at the road's edge short of the farm, one at the wreck and
    // the rest spread round it. Between them strays wander over the road from the pond's flats, the east road's floor
    // and the farm's west field.
    {
      id: "TYCHO_CROSSROADS_SCRAPPERS", enemy: "STRAY_SCRAPPER", area: "TYCHO_CROSSROADS",
      points: [
        { id: "cross-scrapper-1", position: [40, -4.77, 440], approach: [37.19, -4.21, 445.3], yaw: -0.49, level: 6 },
        { id: "cross-scrapper-2", position: [-122, -5.95, 440], approach: [-119.4, -5.44, 445.41], yaw: 0.45, level: 6 },
        { id: "cross-scrapper-3", position: [-41, -6.72, 470], approach: [-41.18, -7.62, 476], yaw: -0.03, level: 6 },
        { id: "cross-scrapper-4", position: [-5, -6.57, 440], approach: [-6.46, -6.35, 445.82], yaw: -0.24, level: 6 },
      ],
    },
    {
      id: "TYCHO_ROAD_HERD", enemy: "ORE_MULE", area: "TYCHO_EAST_ROAD",
      points: [
        { id: "road-mule-1", position: [138, -0.62, 370], approach: [142.05, -1.55, 365.58], yaw: 2.4, level: 6, patrol: { pause: 6, stops: [{ position: [150, -6.8, 350] }, { position: [120, -0.96, 370] }] } },
        { id: "road-mule-2", position: [142, -0.54, 373], approach: [146.05, -1.66, 368.58], yaw: 2.4, level: 5, patrol: { pause: 6, stops: [{ position: [154, -6.51, 353] }, { position: [124, -0.21, 373] }] } },
        { id: "road-mule-3", position: [134, -0.09, 374], approach: [138.05, -0.63, 369.58], yaw: 2.4, level: 5, patrol: { pause: 6, stops: [{ position: [146, -5.36, 354] }, { position: [116, -1.34, 374] }] } },
      ],
    },
    {
      id: "TYCHO_WRECK_SCRAPPERS", enemy: "STRAY_SCRAPPER", area: "TYCHO_EAST_ROAD",
      points: [
        { id: "wreck-scrapper-1", position: [285, -5.9, 305], approach: [286.22, -5.2, 310.87], yaw: 0.2, level: 6 },
        { id: "wreck-scrapper-2", position: [318, -2.5, 344], approach: [313.9, -2.57, 339.62], yaw: -2.39, level: 6 },
        { id: "wreck-scrapper-3", position: [261, -5.8, 344], approach: [264.87, -5.62, 339.41], yaw: 2.44, level: 6 },
        { id: "wreck-scrapper-4", position: [318, -5.05, 278], approach: [314.03, -5.12, 282.5], yaw: -0.72, level: 6 },
        { id: "wreck-scrapper-5", position: [255, -10.01, 275], approach: [258.99, -9.81, 279.48], yaw: 0.73, level: 6 },
      ],
    },
    {
      id: "TYCHO_ROAD_WANDERERS", enemy: "STRAY_SCRAPPER", area: "TYCHO_EAST_ROAD",
      points: [
        { id: "cross-wanderer", position: [20, -2.65, 488], approach: [17.52, -3.39, 482.54], yaw: -2.71, level: 5, patrol: { pause: 6, stops: [{ position: [52, -3.28, 474] }] } },
        { id: "pond-wanderer", position: [108, -1.35, 405], approach: [112.92, -0.76, 401.57], yaw: 2.18, level: 5, patrol: { pause: 6, stops: [{ position: [132, -7.78, 345] }] } },
        { id: "road-wanderer", position: [230, -7.91, 330], approach: [234.46, -7.95, 325.99], yaw: 2.3, level: 6, patrol: { pause: 6, stops: [{ position: [215, -10.06, 300] }] } },
        { id: "farm-wanderer", position: [330, -6.15, 240], approach: [325.54, -6.33, 244.01], yaw: -0.84, level: 6, patrol: { pause: 6, stops: [{ position: [345, -2.26, 275] }] } },
      ],
    },
    // Dustback, the old lead mule alone on the pond's west shore: Arlo's Prime (content/quests.ts DUSTBACK).
    {
      id: "TYCHO_DUSTBACK", enemy: "DUSTBACK", area: "TYCHO_GLASS_POND",
      points: [{ id: "dustback", position: [58, -3.67, 458], approach: [63.91, -3.82, 459.02], yaw: 1.4, level: 7 }],
    },
    // The farm's reapers, levels 6–7: green harvesters still working the dead beds under the two glasshouses
    // (build/terrain/farm.ts FARM_GLASSHOUSES), eight in the south house and four in the west for the keeper's seven,
    // spread through each house so a pull brings one. The heavy rig carries a body half through the glass at the
    // breach. The glass walls hide them from the road and the yard. One more walks round the holed plum dome.
    {
      id: "TYCHO_FARM_REAPERS", enemy: "FERAL_HARVESTER", area: "TYCHO_FARM",
      points: [
        { id: "south-reaper-1", position: [366, -2.34, 261], approach: [371.72, -2.18, 259.2], yaw: 1.88, level: 6 },
        { id: "south-reaper-2", position: [391, -1.24, 270], approach: [393.68, -1.33, 264.63], yaw: 2.68, level: 6 },
        { id: "south-reaper-3", position: [364, -1.51, 291], approach: [368.02, -1.64, 286.55], yaw: 2.41, level: 6 },
        { id: "south-reaper-4", position: [393, -0.51, 297], approach: [394.01, -0.59, 291.09], yaw: 2.97, level: 6 },
        { id: "south-reaper-5", position: [414, -1.49, 257], approach: [408.03, -1.33, 256.44], yaw: -1.66, level: 6 },
        { id: "south-reaper-6", position: [418, -0.59, 285], approach: [415.38, -0.85, 279.6], yaw: -2.69, level: 6 },
        { id: "south-reaper-7", position: [444, -2.08, 264], approach: [438.29, -1.96, 262.14], yaw: -1.89, level: 7 },
        { id: "south-reaper-8", position: [444, -0.58, 295], approach: [438.49, -0.56, 292.62], yaw: -1.98, level: 7 },
        { id: "west-reaper-1", position: [334, -7.91, 170], approach: [337.98, -8.12, 174.49], yaw: 0.72, level: 7 },
        { id: "west-reaper-2", position: [366, -6.33, 166], approach: [365.85, -5.9, 172], yaw: -0.03, level: 7 },
        { id: "west-reaper-3", position: [347, -6.5, 198], approach: [353, -5.79, 197.83], yaw: 1.6, level: 7 },
        { id: "west-reaper-4", position: [378, -4.26, 196], approach: [372.13, -4.67, 197.22], yaw: -1.37, level: 7 },
        { id: "dome-walker", position: [440, -2.03, 182], approach: [441.19, -2.01, 187.88], yaw: 0.2, level: 7, patrol: { pause: 8, stops: [{ position: [446, -1.98, 186] }] } },
      ],
    },
    // One more sits on the tube's roof by the skylight, where it chased the farmhand off; the roof hides whoever
    // walks the tube below from it.
    {
      id: "TYCHO_SKYLIGHT_REAPER", enemy: "FERAL_HARVESTER", area: "TYCHO_LAVA_TUBE",
      points: [{ id: "skylight-reaper", position: [476.5, -2.33, 262.5], approach: [476.5, -2.52, 256.5], yaw: 3.14, level: 7 }],
    },

    {
      id: "TYCHO_TUBE_SCRAPPERS", enemy: "STRAY_SCRAPPER", area: "TYCHO_LAVA_TUBE",
      points: [
        { id: "tube-scrapper-1", position: [475, -10.12, 247], approach: [475.54, -9.88, 252.98], yaw: 0.09, level: 6 },
        { id: "tube-scrapper-2", position: [479, -8.45, 289], approach: [479, -8.73, 283], yaw: 3.14, level: 6 },
        { id: "tube-scrapper-3", position: [480, -7.32, 314], approach: [480, -7.6, 308], yaw: 3.14, level: 6 },
        { id: "tube-scrapper-4", position: [492, -7.63, 307], approach: [487.33, -7.8, 303.24], yaw: -2.25, level: 6 },
        { id: "tube-scrapper-5", position: [505, -7.46, 321], approach: [501.46, -7.49, 316.15], yaw: -2.51, level: 6 },
        { id: "tube-scrapper-9", position: [503, -9.47, 258], approach: [497.79, -9.29, 260.98], yaw: -1.05, level: 6 },
        { id: "tube-scrapper-10", position: [458, -8.71, 276], approach: [462.24, -8.6, 280.24], yaw: 0.79, level: 6 },
        { id: "tube-scrapper-11", position: [457, -8.22, 311], approach: [461.56, -7.9, 307.1], yaw: 2.28, level: 6 },
        { id: "tube-scrapper-12", position: [522, -7.28, 339], approach: [520.82, -7.35, 333.12], yaw: -2.94, level: 6 },
      ],
    },
    {
      id: "TYCHO_PEN_SCRAPPERS", enemy: "STRAY_SCRAPPER", area: "TYCHO_SHEARING_PEN",
      points: [
        { id: "tube-scrapper-6", position: [471, -5.79, 337], approach: [475.9, -6.47, 333.54], yaw: 2.18, level: 6 },
        { id: "tube-scrapper-7", position: [470, -6.31, 366], approach: [470, -6.28, 360], yaw: 3.14, level: 6 },
        { id: "tube-scrapper-8", position: [462, -6.28, 393], approach: [464.11, -6.43, 387.38], yaw: 2.78, level: 6 },
        { id: "tube-scrapper-13", position: [505, -6.93, 368], approach: [505, -6.83, 362], yaw: 3.14, level: 6 },
        { id: "tube-scrapper-14", position: [446, -6.36, 368], approach: [451.94, -6.38, 368.85], yaw: 1.43, level: 6 },
        { id: "tube-scrapper-15", position: [485, -6.54, 397], approach: [480.76, -6.5, 401.24], yaw: -0.79, level: 6 },
      ],
    },
    {
      id: "TYCHO_THRESHING_JACK", enemy: "THRESHING_JACK", area: "TYCHO_SHEARING_PEN",
      points: [{ id: "threshing-jack", position: [461.5, -6.57, 401.5], approach: [462.68, -6.59, 395.62], yaw: 2.94, level: 7 }],
    },
    // The Dark (build/terrain/dark.ts), Act 2's first leg. Brightline's borers still work the benches the road ends on,
    // sixteen for Keith's ten and the dig boss's heads, the first three out in the sun on the way in; five more work the
    // east face under the wall. Each is its own pull.
    {
      id: "TYCHO_BENCH_BORERS", enemy: "ROCK_BORER", area: "TYCHO_THE_DARK",
      points: [
        { id: "bench-borer-1", position: [-618, -9.89, -602], approach: [-623.42, -9.54, -604.57], yaw: -2.01, level: 6 },
        { id: "bench-borer-2", position: [-640, -7.96, -615], approach: [-645.49, -8.02, -617.42], yaw: -1.99, level: 6 },
        { id: "bench-borer-3", position: [-672, -5.39, -622], approach: [-677.13, -5.13, -625.1], yaw: -2.11, level: 6 },
        { id: "bench-borer-4", position: [-690, 5.13, -660], approach: [-695.41, 6, -657.4], yaw: -1.12, level: 6 },
        { id: "bench-borer-5", position: [-722, 6, -678], approach: [-720.64, 6, -672.16], yaw: 0.23, level: 6 },
        { id: "bench-borer-6", position: [-748, 6, -642], approach: [-742.1, 6, -643.07], yaw: 1.75, level: 6 },
        { id: "bench-borer-7", position: [-774, 6, -650], approach: [-768, 6, -649.8], yaw: 1.54, level: 6 },
        { id: "bench-borer-8", position: [-733, 6, -705], approach: [-731.19, 6, -699.28], yaw: 0.31, level: 6 },
        { id: "bench-borer-9", position: [-672, -9.33, -690], approach: [-676.29, -8.14, -685.81], yaw: -0.8, level: 6 },
        { id: "bench-borer-10", position: [-803, 1.05, -672], approach: [-797.21, 1.28, -670.42], yaw: 1.3, level: 6 },
        { id: "bench-borer-11", position: [-768, 12, -692], approach: [-763.38, 12, -688.17], yaw: 0.88, level: 7 },
        { id: "bench-borer-12", position: [-680, -3.13, -725], approach: [-682.48, -4.32, -719.54], yaw: -0.43, level: 7 },
        { id: "bench-borer-13", position: [-712, 0, -735], approach: [-712.21, -0.31, -729], yaw: -0.03, level: 7 },
        { id: "bench-borer-14", position: [-752, 1.56, -722], approach: [-749.32, 3.85, -716.63], yaw: 0.46, level: 7 },
        { id: "bench-borer-15", position: [-650, -8.79, -712], approach: [-654.28, -9.41, -707.79], yaw: -0.79, level: 7 },
        { id: "bench-borer-16", position: [-790, 0.82, -630], approach: [-784.2, 2.66, -631.4], yaw: 1.81, level: 7 },
      ],
    },
    {
      id: "TYCHO_EAST_FACE_BORERS", enemy: "ROCK_BORER", area: "TYCHO_THE_DARK",
      points: [
        { id: "east-borer-1", position: [-624, -4.62, -726], approach: [-627.14, -6.21, -720.89], yaw: -0.55, level: 7 },
        { id: "east-borer-2", position: [-652, -0.59, -742], approach: [-650.35, -1.89, -736.23], yaw: 0.28, level: 7 },
        { id: "east-borer-3", position: [-600, -0.1, -748], approach: [-603.84, -0.68, -743.39], yaw: -0.69, level: 7 },
        { id: "east-borer-4", position: [-572, -0.17, -744], approach: [-577.04, -0.52, -740.74], yaw: -1, level: 7 },
        { id: "east-borer-5", position: [-545, 0.12, -748], approach: [-550.36, 0, -745.29], yaw: -1.1, level: 7 },
      ],
    },
    // The company's guards down the west arm, past the last dead lamp: thirteen between the dig path and the old claim
    // line, among the stopped rigs, for the dig boss's eight, the level 8s at its far end, and five at the east face.
    // They fight from range, so each stands farther from the next than a borer does.
    {
      id: "TYCHO_CLAIM_LINE_GUARDS", enemy: "CLAIM_GUARD", area: "TYCHO_THE_DARK",
      points: [
        { id: "line-guard-1", position: [-790, -5.65, -575], approach: [-793.51, -3.67, -579.87], yaw: -2.52, level: 7 },
        { id: "line-guard-2", position: [-806, -3.09, -550], approach: [-806.24, -2.93, -556], yaw: -3.1, level: 7 },
        { id: "line-guard-3", position: [-772, -11.11, -550], approach: [-775.51, -11.17, -554.87], yaw: -2.52, level: 7 },
        { id: "line-guard-4", position: [-789, -8.44, -525], approach: [-790.47, -8.26, -530.82], yaw: -2.89, level: 7 },
        { id: "line-guard-5", position: [-806, -2.15, -500], approach: [-806.12, -2.21, -506], yaw: -3.12, level: 7 },
        { id: "line-guard-6", position: [-772, -10.94, -500], approach: [-774.03, -10.3, -505.65], yaw: -2.8, level: 7 },
        { id: "line-guard-7", position: [-789, -6.67, -475], approach: [-789.9, -6.77, -480.93], yaw: -2.99, level: 7 },
        { id: "line-guard-8", position: [-806, -0.32, -450], approach: [-806.08, -0.49, -456], yaw: -3.13, level: 8 },
        { id: "line-guard-9", position: [-772, -8.84, -450], approach: [-773.4, -9.11, -455.83], yaw: -2.91, level: 8 },
        { id: "line-guard-10", position: [-789, -3.05, -425], approach: [-789.65, -3.17, -430.96], yaw: -3.03, level: 8 },
        { id: "line-guard-11", position: [-801, 0.19, -402], approach: [-801.21, 0, -408], yaw: -3.11, level: 8 },
        { id: "line-guard-12", position: [-775, -5.8, -402], approach: [-775.99, -6.45, -407.92], yaw: -2.98, level: 8 },
        { id: "line-guard-13", position: [-788, -0.03, -376], approach: [-788.53, -0.12, -381.98], yaw: -3.05, level: 8 },
      ],
    },
    {
      id: "TYCHO_EAST_FACE_GUARDS", enemy: "CLAIM_GUARD", area: "TYCHO_THE_DARK",
      points: [
        { id: "east-guard-1", position: [-585, -3.77, -716], approach: [-590.76, -4.13, -714.32], yaw: -1.29, level: 8 },
        { id: "east-guard-2", position: [-556, -3.87, -719], approach: [-561.85, -4.63, -717.68], yaw: -1.35, level: 8 },
        { id: "east-guard-3", position: [-518, -0.01, -738], approach: [-523.73, -0.04, -736.22], yaw: -1.27, level: 8 },
        { id: "east-guard-4", position: [-490, -0.08, -730], approach: [-495.88, -0.14, -728.82], yaw: -1.37, level: 8 },
        { id: "east-guard-5", position: [-465, -0.64, -712], approach: [-470.99, -1.83, -711.59], yaw: -1.5, level: 8 },
      ],
    },
    // The haul trail (build/terrain/tycho.ts TRAIL), Act 2's second leg, from the boulder field's north edge to the
    // scarp before the old port. The company's haulers still walk it, twelve for the smelter keeper's eight tags, each
    // on its own 150 m stretch: north up the trail's east side with its load, a rest, and back down the west side, so
    // they pass one by one and never bunch where they sleep. Leadfoot walks the stretch at the head of the line.
    {
      id: "TYCHO_TRAIL_HAULERS", enemy: "ORE_HAULER", area: "TYCHO_HAUL_TRAIL",
      points: [
        { id: "trail-hauler-1", position: [-327.25, -5.61, -1.47], approach: [-321.29, -5.14, -0.79], yaw: 3.03, level: 7,
          patrol: { pause: 0, stops: [{ position: [-323.78, -4.21, -32.1] }, { position: [-317.43, -2.82, -72.01] }, { position: [-309.17, -5.46, -111.45] }, { position: [-299.27, -7.8, -148.45], pause: 10 }, { position: [-301.4, -7.79, -149.02] }, { position: [-311.32, -5.4, -111.91] }, { position: [-319.6, -2.45, -72.36] }, { position: [-325.97, -4.04, -32.35] }, { position: [-329.44, -5.43, -1.72], pause: 10 }] } },
        { id: "trail-hauler-2", position: [-324.21, -4.33, -28.3], approach: [-318.25, -3.72, -27.62], yaw: 3.03, level: 7,
          patrol: { pause: 0, stops: [{ position: [-317.43, -2.82, -72.01] }, { position: [-309.17, -5.46, -111.45] }, { position: [-298.94, -7.88, -149.72] }, { position: [-290.59, -7.92, -173.93], pause: 10 }, { position: [-292.67, -8.07, -174.65] }, { position: [-301.06, -7.81, -150.28] }, { position: [-311.32, -5.4, -111.91] }, { position: [-319.6, -2.45, -72.36] }, { position: [-326.4, -4.22, -28.55], pause: 10 }] } },
        { id: "trail-hauler-3", position: [-320.15, -3.18, -54.94], approach: [-314.22, -2.9, -54], yaw: 2.98, level: 7,
          patrol: { pause: 0, stops: [{ position: [-317.43, -2.82, -72.01] }, { position: [-309.17, -5.46, -111.45] }, { position: [-298.94, -7.88, -149.72] }, { position: [-285.68, -8.35, -188.17] }, { position: [-281.1, -7.83, -199.12], pause: 10 }, { position: [-283.13, -8.06, -199.97] }, { position: [-287.76, -8.4, -188.88] }, { position: [-301.06, -7.81, -150.28] }, { position: [-311.32, -5.4, -111.91] }, { position: [-319.6, -2.45, -72.36] }, { position: [-322.32, -2.75, -55.28], pause: 10 }] } },
        { id: "trail-hauler-4", position: [-315.45, -3.17, -81.47], approach: [-309.58, -2.95, -80.24], yaw: 2.94, level: 7,
          patrol: { pause: 0, stops: [{ position: [-309.17, -5.46, -111.45] }, { position: [-298.94, -7.88, -149.72] }, { position: [-285.68, -8.35, -188.17] }, { position: [-270.68, -8.3, -224.03], pause: 10 }, { position: [-272.71, -8.37, -224.88] }, { position: [-287.76, -8.4, -188.88] }, { position: [-301.06, -7.81, -150.28] }, { position: [-311.32, -5.4, -111.91] }, { position: [-317.6, -2.36, -81.92], pause: 10 }] } },
        { id: "trail-hauler-5", position: [-309.91, -5.31, -107.89], approach: [-304.04, -4.3, -106.66], yaw: 2.94, level: 7,
          patrol: { pause: 0, stops: [{ position: [-298.94, -7.88, -149.72] }, { position: [-285.68, -8.35, -188.17] }, { position: [-268.99, -8.28, -228.09] }, { position: [-259.33, -6.88, -248.47], pause: 10 }, { position: [-261.32, -7, -249.41] }, { position: [-271.01, -8.29, -228.94] }, { position: [-287.76, -8.4, -188.88] }, { position: [-301.06, -7.81, -150.28] }, { position: [-312.07, -5.12, -108.34], pause: 10 }] } },
        { id: "trail-hauler-6", position: [-303.15, -7.04, -133.96], approach: [-297.35, -5.9, -132.41], yaw: 2.88, level: 7,
          patrol: { pause: 0, stops: [{ position: [-298.94, -7.88, -149.72] }, { position: [-285.68, -8.35, -188.17] }, { position: [-268.99, -8.28, -228.09] }, { position: [-249.79, -4.54, -268.62] }, { position: [-247.65, -4.06, -272.77], pause: 10 }, { position: [-249.6, -4.08, -273.78] }, { position: [-251.78, -4.57, -269.56] }, { position: [-271.01, -8.29, -228.94] }, { position: [-287.76, -8.4, -188.88] }, { position: [-301.06, -7.81, -150.28] }, { position: [-305.27, -7.03, -134.53], pause: 10 }] } },
        { id: "trail-hauler-7", position: [-295.47, -8.47, -159.75], approach: [-289.8, -7.09, -157.79], yaw: 2.81, level: 8,
          patrol: { pause: 0, stops: [{ position: [-285.68, -8.35, -188.17] }, { position: [-268.99, -8.28, -228.09] }, { position: [-249.79, -4.54, -268.62] }, { position: [-235.27, -0.8, -296.76], pause: 10 }, { position: [-237.22, -0.81, -297.77] }, { position: [-251.78, -4.57, -269.56] }, { position: [-271.01, -8.29, -228.94] }, { position: [-287.76, -8.4, -188.88] }, { position: [-297.55, -8.32, -160.47], pause: 10 }] } },
        { id: "trail-hauler-8", position: [-286.67, -8.3, -185.28], approach: [-281, -7.04, -183.32], yaw: 2.81, level: 8,
          patrol: { pause: 0, stops: [{ position: [-268.99, -8.28, -228.09] }, { position: [-249.79, -4.54, -268.62] }, { position: [-229.02, -0.02, -308.87] }, { position: [-222.61, 0.31, -320.58], pause: 10 }, { position: [-224.54, -0.07, -321.64] }, { position: [-230.98, -0.27, -309.88] }, { position: [-251.78, -4.57, -269.56] }, { position: [-271.01, -8.29, -228.94] }, { position: [-288.75, -8.35, -185.99], pause: 10 }] } },
        { id: "trail-hauler-9", position: [-276.47, -7.86, -210.19], approach: [-270.93, -5.97, -207.88], yaw: 2.75, level: 8,
          patrol: { pause: 0, stops: [{ position: [-268.99, -8.28, -228.09] }, { position: [-249.79, -4.54, -268.62] }, { position: [-229.02, -0.02, -308.87] }, { position: [-209.65, 0.33, -344.26], pause: 10 }, { position: [-211.58, -0.19, -345.32] }, { position: [-230.98, -0.27, -309.88] }, { position: [-251.78, -4.57, -269.56] }, { position: [-271.01, -8.29, -228.94] }, { position: [-278.5, -7.97, -211.04], pause: 10 }] } },
        { id: "trail-hauler-10", position: [-265.75, -8.01, -234.91], approach: [-260.33, -6.57, -232.34], yaw: 2.7, level: 8,
          patrol: { pause: 0, stops: [{ position: [-249.79, -4.54, -268.62] }, { position: [-229.02, -0.02, -308.87] }, { position: [-207.63, 0.04, -347.96] }, { position: [-196.37, -1.21, -367.75], pause: 10 }, { position: [-198.28, -1.5, -368.84] }, { position: [-209.56, -0.43, -349.01] }, { position: [-230.98, -0.27, -309.88] }, { position: [-251.78, -4.57, -269.56] }, { position: [-267.74, -7.97, -235.85], pause: 10 }] } },
        { id: "trail-hauler-11", position: [-254.2, -5.7, -259.31], approach: [-248.78, -5.95, -256.74], yaw: 2.7, level: 8,
          patrol: { pause: 0, stops: [{ position: [-249.79, -4.54, -268.62] }, { position: [-229.02, -0.02, -308.87] }, { position: [-207.63, 0.04, -347.96] }, { position: [-186.54, -1.34, -385] }, { position: [-182.96, -1.75, -391.17], pause: 10 }, { position: [-184.86, -1.86, -392.28] }, { position: [-188.46, -1.3, -386.09] }, { position: [-209.56, -0.43, -349.01] }, { position: [-230.98, -0.27, -309.88] }, { position: [-251.78, -4.57, -269.56] }, { position: [-256.18, -5.73, -260.26], pause: 10 }] } },
        { id: "trail-hauler-12", position: [-242.15, -1.97, -283.43], approach: [-236.82, -0.96, -280.68], yaw: 2.67, level: 8,
          patrol: { pause: 0, stops: [{ position: [-229.02, -0.02, -308.87] }, { position: [-207.63, 0.04, -347.96] }, { position: [-186.54, -1.34, -385] }, { position: [-169.39, -2.54, -414.51], pause: 10 }, { position: [-171.29, -3.03, -415.62] }, { position: [-188.46, -1.3, -386.09] }, { position: [-209.56, -0.43, -349.01] }, { position: [-230.98, -0.27, -309.88] }, { position: [-244.1, -2.21, -284.44], pause: 10 }] } },
      ],
    },
    {
      id: "TYCHO_LEADFOOT", enemy: "LEADFOOT", area: "TYCHO_HAUL_TRAIL",
      points: [
        { id: "leadfoot", position: [-227.9, -0.05, -310.93], approach: [-222.64, 1.92, -308.05], yaw: 2.64, level: 8,
          patrol: { pause: 0, stops: [{ position: [-207.63, 0.04, -347.96] }, { position: [-186.54, -1.34, -385] }, { position: [-168.88, -2.71, -415.38], pause: 10 }, { position: [-170.79, -3.07, -416.48] }, { position: [-188.46, -1.3, -386.09] }, { position: [-209.56, -0.43, -349.01] }, { position: [-229.82, -0.25, -311.99], pause: 10 }] } },
      ],
    },
    // The old yard's cranes that hunt along it, eleven for Keith's eight, alternately west and east of the trail. Each
    // walks its own round of three corners: from its place 30 m off, in to the trail's edge, where it waits for a
    // hauler to pass, and back by a third corner.
    {
      id: "TYCHO_TRAIL_PICKERS", enemy: "TRAIL_PICKER", area: "TYCHO_HAUL_TRAIL",
      points: [
        { id: "trail-picker-1", position: [-356.8, -1.13, -16.9], approach: [-350.87, -1.66, -17.82], yaw: 1.72, level: 7,
          patrol: { pause: 6, stops: [{ position: [-334.27, -3.27, -20.38], pause: 14 }, { position: [-349.42, 1.16, -43.4] }] } },
        { id: "trail-picker-2", position: [-290.19, -4.3, -59.29], approach: [-295.66, -4.21, -61.76], yaw: -1.99, level: 7,
          patrol: { pause: 6, stops: [{ position: [-310.97, -2.36, -68.67], pause: 14 }, { position: [-289.44, -4.22, -84.19] }] } },
        { id: "trail-picker-3", position: [-342.4, 6.23, -104.48], approach: [-336.41, 3.57, -104.84], yaw: 1.63, level: 7,
          patrol: { pause: 6, stops: [{ position: [-319.64, -2.41, -105.84], pause: 14 }, { position: [-332.17, -3.51, -130.34] }] } },
        { id: "trail-picker-4", position: [-273.68, -7.06, -132.3], approach: [-278.87, -6.78, -135.32], yaw: -2.1, level: 7,
          patrol: { pause: 6, stops: [{ position: [-293.38, -6.65, -143.77], pause: 14 }, { position: [-270.3, -7.42, -156.36] }] } },
        { id: "trail-picker-5", position: [-317.71, -8.28, -190.69], approach: [-311.72, -8.05, -190.3], yaw: 1.5, level: 8,
          patrol: { pause: 6, stops: [{ position: [-294.95, -7.34, -189.19], pause: 14 }, { position: [-303.79, -8.53, -215.11] }] } },
        { id: "trail-picker-6", position: [-245.56, -5.9, -209.19], approach: [-250.29, -6.11, -212.88], yaw: -2.23, level: 8,
          patrol: { pause: 6, stops: [{ position: [-263.54, -6.72, -223.22], pause: 14 }, { position: [-238.97, -5.56, -233.29] }] } },
        { id: "trail-picker-7", position: [-282.3, -3.71, -272.63], approach: [-276.39, -3.77, -271.58], yaw: 1.39, level: 8,
          patrol: { pause: 6, stops: [{ position: [-259.85, -4.02, -268.63], pause: 14 }, { position: [-266.69, -1.3, -294.97] }] } },
        { id: "trail-picker-8", position: [-209.13, 1.63, -284.4], approach: [-213.55, 1.75, -288.46], yaw: -2.31, level: 8,
          patrol: { pause: 6, stops: [{ position: [-225.93, 1.09, -299.82], pause: 14 }, { position: [-200.77, 7.63, -308.62] }] } },
        { id: "trail-picker-9", position: [-241.73, -1.99, -350.42], approach: [-235.89, -1.44, -349.03], yaw: 1.34, level: 8,
          patrol: { pause: 6, stops: [{ position: [-219.55, 0.21, -345.12], pause: 14 }, { position: [-225.36, -2.49, -371.59] }] } },
        { id: "trail-picker-10", position: [-168.28, 9.05, -358.67], approach: [-172.53, 6.48, -362.9], yaw: -2.35, level: 8,
          patrol: { pause: 6, stops: [{ position: [-184.43, 1.13, -374.76], pause: 14 }, { position: [-158.92, 2.56, -382.98] }] } },
        { id: "trail-picker-11", position: [-198.79, -3.07, -425.82], approach: [-192.99, -4.7, -424.28], yaw: 1.31, level: 8,
          patrol: { pause: 6, stops: [{ position: [-176.75, -3.25, -419.95], pause: 14 }, { position: [-182.24, 7.84, -446.3] }] } },
      ],
    },

    {
      id: "TYCHO_FIELD_BRUISERS", enemy: "SHADOW_BRUISER", area: "TYCHO_BOULDER_FIELD",
      points: [
        { id: "bruiser-1", position: [-431.5, -2.92, 178.5], approach: [-436.55, -3.21, 181.74], yaw: -1, level: 8 },
        { id: "bruiser-2", position: [-411, -2.56, 190.5], approach: [-409.17, -1.52, 196.21], yaw: 0.31, level: 8 },
        { id: "bruiser-3", position: [-406.15, -2.71, 145.23], approach: [-410.54, -2.88, 141.14], yaw: -2.32, level: 8 },
        { id: "bruiser-4", position: [-465.07, -1.56, 125.08], approach: [-470.97, -1.08, 124.01], yaw: -1.75, level: 8 },
        { id: "bruiser-5", position: [-416.9, -3.76, 259.53], approach: [-420.63, -3.94, 264.23], yaw: -0.67, level: 6 },
        { id: "bruiser-6", position: [-464.73, -4.14, 207.48], approach: [-470.25, -3.32, 209.82], yaw: -1.17, level: 8 },
        { id: "bruiser-7", position: [-387.07, -2.61, 265.66], approach: [-389.73, -2.56, 271.04], yaw: -0.46, level: 6 },
        { id: "bruiser-8", position: [-353.93, -4.26, 82.11], approach: [-348.04, -4.65, 83.25], yaw: 1.38, level: 7 },
        { id: "bruiser-9", position: [-307.42, -6.09, 128.47], approach: [-304.44, -5.75, 133.68], yaw: 0.52, level: 7 },
        { id: "bruiser-10", position: [-232.95, -9.95, 68.23], approach: [-230.29, -9.93, 73.61], yaw: 0.46, level: 6 },
        { id: "bruiser-11", position: [-235.97, -9.71, 177.68], approach: [-240.44, -9.2, 181.68], yaw: -0.84, level: 6 },
        { id: "bruiser-12", position: [-245.46, -9.89, 115.86], approach: [-244.8, -9.88, 121.82], yaw: 0.11, level: 6 },
        { id: "bruiser-13", position: [-270.08, -6.65, 179.46], approach: [-275.31, -5.91, 182.39], yaw: -1.06, level: 6 },
        { id: "bruiser-14", position: [-402.35, -2.93, 223.97], approach: [-405.49, -2.26, 218.86], yaw: -2.59, level: 8 },
        { id: "bruiser-15", position: [-446.93, -0.52, 88.32], approach: [-441.61, 2.59, 85.55], yaw: 2.05, level: 7 },
        { id: "bruiser-16", position: [-237.37, -7.41, 211.66], approach: [-242.96, -3.98, 213.83], yaw: -1.2, level: 6 },
      ],
    },
    {
      id: "TYCHO_FIELD_TAGGERS", enemy: "SHADOW_TAGGER", area: "TYCHO_BOULDER_FIELD",
      points: [
        { id: "tagger-1", position: [-394.5, -2.84, 167.5], approach: [-388.58, -2.75, 166.55], yaw: 1.73, level: 8 },
        { id: "tagger-2", position: [-441, -3.94, 196], approach: [-444.58, -4.42, 200.81], yaw: -0.64, level: 8 },
        { id: "tagger-3", position: [-323.34, -6.17, 91.16], approach: [-322.67, -5.79, 85.2], yaw: 3.03, level: 7 },
        { id: "tagger-4", position: [-372.65, -2.66, 235.27], approach: [-375.31, -2.63, 240.65], yaw: -0.46, level: 6 },
        { id: "tagger-5", position: [-425.12, -2.78, 128.43], approach: [-430.98, -3, 127.13], yaw: -1.79, level: 8 },
        { id: "tagger-6", position: [-314.53, -6.63, 58.45], approach: [-313.51, -6.56, 52.54], yaw: 2.97, level: 7 },
        { id: "tagger-7", position: [-375.5, -2.45, 198.17], approach: [-379.63, -2.46, 202.52], yaw: -0.76, level: 8 },
        { id: "tagger-8", position: [-362.94, -3.23, 52.91], approach: [-357.06, -3.37, 54.11], yaw: 1.37, level: 7 },
        { id: "tagger-9", position: [-263.06, -1.87, 62.12], approach: [-259.38, -5.22, 66.86], yaw: 0.66, level: 6 },
        { id: "tagger-10", position: [-488.36, 6.49, 174.99], approach: [-487.16, 7.78, 169.11], yaw: 2.94, level: 7 },
        { id: "tagger-11", position: [-269.03, -8.02, 143.32], approach: [-270.63, -7.73, 149.1], yaw: -0.27, level: 6 },
        { id: "tagger-12", position: [-205.87, -9.91, 210.69], approach: [-211.07, -9.39, 213.68], yaw: -1.05, level: 6 },
        { id: "tagger-13", position: [-337.6, 0.49, 253.66], approach: [-342.92, -0.21, 250.89], yaw: -2.05, level: 6 },
        { id: "tagger-14", position: [-351.07, -2.64, 214.25], approach: [-355.85, -2.71, 210.62], yaw: -2.22, level: 7 },
        { id: "tagger-15", position: [-290.69, -8.33, 81.01], approach: [-286.51, -8.98, 85.32], yaw: 0.77, level: 6 },
        { id: "tagger-16", position: [-273.33, -0.03, 105.76], approach: [-270.83, -3.43, 111.21], yaw: 0.43, level: 6 },
      ],
    },
    {
      id: "TYCHO_THE_FENCE", enemy: "THE_FENCE", area: "TYCHO_BOULDER_FIELD",
      points: [{ id: "the-fence", position: [-413.2, -2.59, 170.6], approach: [-412.07, -2.51, 176.49], yaw: 0.19, level: 8 }],
    },
    // Millstone, the zone's world boss, on its loop round the mountain (2.3 km, a quarter of an hour at its walk): out
    // from under the Chain along the mountain's north foot, west across the haul trail and back, down through the gap
    // at the boulder field's east edge and over the peak's road at the spur's toe, along the south foot and up the
    // east side past the Mirror. Every leg keeps 7 m clear of standing rock on ground it can climb. It never rests,
    // and is seen from anywhere on the floor (Enemy `landmark`).
    {
      id: "TYCHO_MILLSTONE", enemy: "MILLSTONE", area: "TYCHO_CHAIN",
      points: [
        { id: "millstone", position: [192, 4.18, -286], approach: [184.01, 4.51, -285.67], yaw: -1.53, level: 8,
          patrol: { pause: 0, stops: [{ position: [100, -7.52, -282] }, { position: [40, -10, -258] }, { position: [-30, -10.59, -226] }, { position: [-96, -8.75, -226] }, { position: [-259, -5.98, -218] }, { position: [-285, -7.57, -230] }, { position: [-322, -8.29, -232] }, { position: [-336, -8.08, -192] }, { position: [-334, -7.68, -172] }, { position: [-314, -6.37, -152] }, { position: [-286, -6.81, -144] }, { position: [-234, -6.12, -124] }, { position: [-276, -4.82, -48] }, { position: [-254, -7.61, -22] }, { position: [-222, -10.02, 58] }, { position: [-232, -9.99, 84] }, { position: [-190, -10.95, 138] }, { position: [-170, -11.2, 144] }, { position: [-152, -6.85, 162] }, { position: [-144, -9.6, 212] }, { position: [-140, -10.4, 212] }, { position: [-130, -10.86, 222] }, { position: [-138, -10.08, 300] }, { position: [-74, -10.69, 320] }, { position: [-8, -10.35, 292] }, { position: [0, -9.94, 300] }, { position: [232, -10.33, 242] }, { position: [316, -9.05, 80] }, { position: [302, -8.93, 72] }, { position: [300, -9.16, 70] }, { position: [290, -10.86, 20] }, { position: [320, -10.55, -12] }, { position: [314, -11.12, -48] }, { position: [350, -6.07, -108] }, { position: [396, 0.56, -150] }, { position: [338, -6.13, -226] }, { position: [300, -6.2, -260] }, { position: [222, 1.67, -264] }] } },
      ],
    },
    // The surveyor's two bounties, each alone on open ground: Longarm at the boulder field's south end, and Lantern
    // on the west end of the north ridge, over the haul trail where it climbs the scarp.
    {
      id: "TYCHO_LONGARM", enemy: "LONGARM", area: "TYCHO_BOULDER_FIELD",
      points: [{ id: "longarm", position: [-282, -1.36, 262], approach: [-276, -1.6, 266], yaw: 0.98, level: 7 }],
    },
    {
      id: "TYCHO_LANTERN", enemy: "LANTERN", area: "TYCHO_SENTINELS",
      points: [{ id: "lantern", position: [-230, 5.27, -428], approach: [-225, 3.12, -424], yaw: 0.9, level: 8 }],
    },
    // The old port (Act 3, build/terrain/port.ts). The yard's housekeeping machines still sweep the apron's east half,
    // where the road comes up, and the quarters on the middle terrace: fifteen for the keeper's ten, the first met
    // level 7.
    {
      id: "TYCHO_PORT_HOUSEKEEPERS", enemy: "PORT_HOUSEKEEPER", area: "TYCHO_OLD_PORT",
      points: [
        { id: "housekeeper-1", position: [16, 6, -597], approach: [21.05, 6, -600.23], yaw: 2.14, level: 7 },
        { id: "housekeeper-2", position: [50, 6, -607], approach: [54.81, 6, -603.41], yaw: 0.93, level: 7 },
        { id: "housekeeper-3", position: [97, 4.05, -606], approach: [91.89, 4.13, -602.86], yaw: -1.02, level: 7 },
        { id: "housekeeper-4", position: [76, 6, -626], approach: [70.38, 6.15, -628.11], yaw: -1.93, level: 7 },
        { id: "housekeeper-5", position: [106, 6, -648], approach: [103.77, 6, -642.43], yaw: -0.38, level: 8 },
        { id: "housekeeper-6", position: [110, 6, -672], approach: [105.33, 6.7, -675.77], yaw: -2.25, level: 8 },
        { id: "housekeeper-7", position: [-25, 12.1, -652], approach: [-25, 12, -646], yaw: 0, level: 8 },
        { id: "housekeeper-8", position: [5, 12, -639], approach: [6.08, 12, -644.9], yaw: 2.96, level: 8 },
        { id: "housekeeper-9", position: [42, 12.64, -661], approach: [37.19, 12.24, -657.41], yaw: -0.93, level: 8 },
        { id: "housekeeper-10", position: [-47, 12, -652], approach: [-49.5, 12, -646.55], yaw: -0.43, level: 8 },
        { id: "housekeeper-11", position: [-83, 12, -668], approach: [-78.15, 12, -671.53], yaw: 2.2, level: 8 },
        { id: "housekeeper-12", position: [-67, 13.94, -700], approach: [-69.66, 13.4, -694.62], yaw: -0.46, level: 8 },
        { id: "housekeeper-13", position: [61, 12, -662], approach: [64.69, 12, -666.73], yaw: 2.48, level: 8 },
        { id: "housekeeper-14", position: [70, 11.94, -706], approach: [70.72, 12.65, -700.04], yaw: 0.12, level: 8 },
        { id: "housekeeper-15", position: [-92, 6, -640], approach: [-87.41, 6.97, -643.86], yaw: 2.27, level: 8 },
      ],
    },
    // Its wardens hold the top terrace round the harbour office, one square before the door: eight for his six.
    {
      id: "TYCHO_PORT_WARDENS", enemy: "HARBOUR_WARDEN", area: "TYCHO_OLD_PORT",
      points: [
        { id: "warden-1", position: [11.5, 18, -702.5], approach: [17.02, 18, -700.16], yaw: 1.17, level: 9 },
        { id: "warden-2", position: [-27, 18, -687], approach: [-23.76, 18, -681.95], yaw: 0.57, level: 8 },
        { id: "warden-3", position: [29, 18, -684], approach: [25.97, 18, -678.82], yaw: -0.53, level: 8 },
        { id: "warden-4", position: [-43, 18, -703], approach: [-48.69, 18, -701.11], yaw: -1.25, level: 9 },
        { id: "warden-5", position: [46, 18, -698], approach: [51.88, 18, -696.8], yaw: 1.37, level: 9 },
        { id: "warden-6", position: [-3, 18, -677], approach: [0.68, 18, -672.26], yaw: 0.66, level: 8 },
        { id: "warden-7", position: [22, 18, -713], approach: [18.09, 18, -708.45], yaw: -0.71, level: 9 },
        { id: "warden-8", position: [-30, 18, -713], approach: [-26.09, 18, -708.45], yaw: 0.71, level: 9 },
      ],
    },
    // Red Shadow's loading crew along the apron's west half, from the trail's end round the pad to the apron's
    // north-west corner: seven loaders for his five and five lookouts for his three, each beyond the next one's call
    // but the pair where the trail comes onto the apron. Their loadmaster stands at the pad's north side.
    {
      id: "TYCHO_PORT_LOADERS", enemy: "SHADOW_LOADER", area: "TYCHO_OLD_PORT",
      points: [
        { id: "loader-1", position: [-113, 6, -663.5], approach: [-118.37, 5.99, -660.83], yaw: -1.11, level: 9 },
        { id: "loader-2", position: [-91, 6, -631], approach: [-86.74, 6, -626.78], yaw: 0.79, level: 9 },
        { id: "loader-3", position: [-75, 6, -620], approach: [-70.02, 6, -616.66], yaw: 0.98, level: 8 },
        { id: "loader-4", position: [-84, 5.39, -602], approach: [-78.12, 6, -603.19], yaw: 1.77, level: 8 },
        { id: "loader-5", position: [-65, 5.92, -596], approach: [-60.45, 6, -599.91], yaw: 2.28, level: 8 },
        { id: "loader-6", position: [-35, 6.21, -615], approach: [-39.88, 6, -611.51], yaw: -0.95, level: 8 },
        { id: "loader-7", position: [-12, 6.66, -613], approach: [-7.49, 6.07, -609.04], yaw: 0.85, level: 8 },
      ],
    },
    {
      id: "TYCHO_PORT_LOOKOUTS", enemy: "SHADOW_LOOKOUT", area: "TYCHO_OLD_PORT",
      points: [
        { id: "lookout-1", position: [-110, 5.99, -683], approach: [-114.51, 3.8, -686.95], yaw: -2.29, level: 9 },
        { id: "lookout-2", position: [-104, 6, -646], approach: [-108.81, 6, -642.41], yaw: -0.93, level: 9 },
        { id: "lookout-3", position: [-28, 6, -597], approach: [-31.91, 6, -592.45], yaw: -0.71, level: 8 },
        { id: "lookout-4", position: [-7, 6, -594], approach: [-3.04, 6, -589.49], yaw: 0.72, level: 8 },
        { id: "lookout-5", position: [-46, 5.96, -591.5], approach: [-49.73, 5.45, -586.8], yaw: -0.67, level: 8 },
      ],
    },
    {
      id: "TYCHO_LOADMASTER", enemy: "LOADMASTER", area: "TYCHO_OLD_PORT",
      points: [
        { id: "loadmaster", position: [-55, 6.17, -621], approach: [-53.75, 6, -615.13], yaw: 0.21, level: 9 },
      ],
    },
    // The old mine (build/terrain/mine.ts): its machines still work it. Runners stand on the gallery's rails between
    // the drifts and in two of the south rooms, and one walks the decline and one the west gallery on rounds. A borer
    // cuts in each of the other rooms, out of sight of the gallery round two turns of its drift. Seven of each, for
    // the survey hand's five and five. The Shift Boss keeps the hall at the gallery's east end.
    {
      id: "TYCHO_MINE_RUNNERS", enemy: "TUB_RUNNER", area: "TYCHO_OLD_MINE",
      points: [
        { id: "runner-1", position: [-97, -9.66, -758], approach: [-102.98, -9.65, -757.52], yaw: -1.49, level: 8 },
        { id: "runner-2", position: [-61, -9.83, -759], approach: [-66.98, -9.83, -759.53], yaw: -1.66, level: 9 },
        { id: "runner-3", position: [-28, -9.96, -760.5], approach: [-34, -9.97, -760.26], yaw: -1.53, level: 9 },
        { id: "runner-4", position: [-87.5, -9.55, -735], approach: [-84.25, -9.57, -740.05], yaw: 2.57, level: 8 },
        { id: "runner-5", position: [-155.5, -9.52, -735], approach: [-152.8, -9.32, -739.21], yaw: 2.57, level: 8 },
        { id: "runner-6", position: [-124.2, -9.24, -742], approach: [-123.77, -9.41, -747.98], yaw: 3.07, level: 8, patrol: { pause: 6, stops: [{ position: [-123.2, -9.45, -753.5] }] } },
        { id: "runner-7", position: [-131, -9.52, -757.4], approach: [-136.92, -9.53, -758.35], yaw: -1.73, level: 8, patrol: { pause: 6, stops: [{ position: [-140, -9.47, -758.8] }, { position: [-151, -9.49, -757.6] }] } },
      ],
    },
    {
      id: "TYCHO_MINE_BORERS", enemy: "TUNNEL_BORER", area: "TYCHO_OLD_MINE",
      points: [
        { id: "borer-1", position: [-106.5, -9.69, -774.5], approach: [-110.76, -9.64, -770.28], yaw: -0.79, level: 8 },
        { id: "borer-2", position: [-70.5, -9.93, -775.5], approach: [-73.34, -9.93, -772.68], yaw: -0.79, level: 9 },
        { id: "borer-3", position: [-34.5, -10.03, -774.5], approach: [-38.76, -10.01, -770.28], yaw: -0.79, level: 9 },
        { id: "borer-4", position: [-140.5, -9.56, -774.5], approach: [-144.76, -9.54, -770.28], yaw: -0.79, level: 8 },
        { id: "borer-5", position: [-51.5, -9.84, -736], approach: [-48.25, -9.47, -741.05], yaw: 2.57, level: 9 },
        { id: "borer-6", position: [-163.5, -9.62, -757], approach: [-157.5, -9.52, -757], yaw: 1.57, level: 8 },
        { id: "borer-7", position: [-105.5, -9.28, -742], approach: [-110.24, -9.28, -745.67], yaw: -2.23, level: 8 },
      ],
    },
    {
      id: "TYCHO_SHIFT_BOSS", enemy: "SHIFT_BOSS", area: "TYCHO_OLD_MINE",
      points: [
        { id: "shift-boss", position: [-6, -10.14, -760.5], approach: [-11.99, -10.1, -760.8], yaw: -1.62, level: 9 },
      ],
    },
    // The peak (build/terrain/peak.ts): the relay mast's sentries hang over every way up. Three on the north spur's
    // crest, three on the cut path round the crag to the saddle, one on the crest toward the post, five down the road
    // on the south-west spur and three on the crag's own path: fifteen for the watchkeeper's ten, with the two on the
    // crag's top by the breaker.
    {
      id: "TYCHO_PEAK_SENTRIES", enemy: "MAST_SENTRY", area: "TYCHO_CENTRAL_PEAK",
      points: [
        { id: "sentry-1", position: [25.16, 9.04, -175.28], approach: [23.44, 5.44, -181.03], yaw: -2.85, level: 8 },
        { id: "sentry-2", position: [33.22, 25.68, -148.76], approach: [31.5, 22.08, -154.51], yaw: -2.85, level: 8 },
        { id: "sentry-3", position: [40.66, 41.04, -124.28], approach: [38.94, 37.44, -130.03], yaw: -2.85, level: 8 },
        { id: "sentry-4", position: [15.51, 57.59, -92.87], approach: [20.1, 56.27, -96.73], yaw: 2.27, level: 8 },
        { id: "sentry-5", position: [-1.83, 65.06, -64.78], approach: [0.4, 63.69, -70.35], yaw: 2.76, level: 9 },
        { id: "sentry-6", position: [-3.73, 72.53, -33.03], approach: [-4.4, 71.11, -38.99], yaw: -3.03, level: 9 },
        { id: "sentry-7", position: [-13, 82.4, 3.5], approach: [-8.05, 79.93, 0.12], yaw: 2.17, level: 9 },
        { id: "sentry-8", position: [-86.14, 72.26, 51.9], approach: [-91.12, 68.77, 55.24], yaw: -0.98, level: 9 },
        { id: "sentry-9", position: [-110.26, 55.34, 68.1], approach: [-115.24, 51.85, 71.44], yaw: -0.98, level: 9 },
        { id: "sentry-10", position: [-140, 33.2, 88.6], approach: [-144.92, 29.34, 92.04], yaw: -0.96, level: 8 },
        { id: "sentry-11", position: [-162.5, 15.5, 104.5], approach: [-167.42, 11.64, 107.94], yaw: -0.96, level: 8 },
        { id: "sentry-12", position: [-185, -2.2, 120.4], approach: [-189.92, -6.06, 123.84], yaw: -0.96, level: 8 },
        { id: "sentry-13", position: [14.11, 92.5, -48.09], approach: [12.39, 90.38, -42.34], yaw: -0.29, level: 9 },
        { id: "sentry-14", position: [34.8, 104.37, -70.03], approach: [29.69, 101.9, -66.89], yaw: -1.02, level: 9 },
        { id: "sentry-15", position: [60, 116.25, -71.8], approach: [54.13, 113.28, -73.05], yaw: -1.78, level: 9 },
      ],
    },
    {
      id: "TYCHO_MAST_SENTRIES", enemy: "MAST_SENTRY", area: "TYCHO_RELAY_MAST",
      points: [
        { id: "sentry-16", position: [76.44, 129.28, -57.02], approach: [73.56, 125.51, -62.28], yaw: -2.64, level: 9 },
        { id: "sentry-17", position: [52, 140, -47], approach: [56.98, 140, -43.66], yaw: 0.98, level: 9 },
      ],
    },
  ],
  // The company's five dead lamp posts in the Dark, in from the shadow's edge and down onto the dig path
  // (build/terrain/dark.ts DARK_LAMPS): each is charged at the port in its foot.
  interactables: [
    { id: "TYCHO_DARK_LAMP_1", name: "Lamp Post", verb: "Charging", area: "TYCHO_THE_DARK", prop: "dark-road-lamps", position: [-682.21, -6.05, -622.32], height: 0.8 },
    { id: "TYCHO_DARK_LAMP_2", name: "Lamp Post", verb: "Charging", area: "TYCHO_THE_DARK", prop: "dark-road-lamps", position: [-713.12, 6, -643.32], height: 0.8 },
    { id: "TYCHO_DARK_LAMP_3", name: "Lamp Post", verb: "Charging", area: "TYCHO_THE_DARK", prop: "dark-digs", position: [-759.85, 6, -655.03], height: 0.8 },
    { id: "TYCHO_DARK_LAMP_4", name: "Lamp Post", verb: "Charging", area: "TYCHO_THE_DARK", prop: "dark-path-lamps", position: [-802.89, -0.01, -645.89], height: 0.8 },
    { id: "TYCHO_DARK_LAMP_5", name: "Lamp Post", verb: "Charging", area: "TYCHO_THE_DARK", prop: "dark-path-lamps", position: [-812.85, -0.07, -598], height: 0.8 },
    // The old yard's buried main from the camp's reactor to the mountain's foot (build/terrain/cable.ts CABLE_METERS):
    // each of its three meters is read at the dial on its door.
    { id: "TYCHO_CABLE_METER_1", name: "Cable Meter", verb: "Reading", area: "TYCHO_CLAIMS_CAMP", prop: "cable-meters", position: [-520.2, -4.28, -186.22], height: 0.86 },
    { id: "TYCHO_CABLE_METER_2", name: "Cable Meter", verb: "Reading", area: "TYCHO_BOULDER_FIELD", prop: "cable-meters", position: [-410.15, -1.74, 5.74], height: 0.86 },
    { id: "TYCHO_CABLE_METER_3", name: "Cable Meter", verb: "Reading", area: "TYCHO_CENTRAL_PEAK", prop: "cable-meters", position: [-205.27, -10.15, 95.88], height: 0.86 },
    // The relay mast's three repeaters on the ridges and the breaker at its foot (build/terrain/peak.ts REPEATERS,
    // MAST_BREAKER): each is worked at the lever on its cabinet's door.
    { id: "TYCHO_REPEATER_1", name: "Repeater", verb: "Switching off", area: "TYCHO_CENTRAL_PEAK", prop: "peak-repeaters", position: [45.29, 42.56, -122.91], height: 0.92 },
    { id: "TYCHO_REPEATER_2", name: "Repeater", verb: "Switching off", area: "TYCHO_CENTRAL_PEAK", prop: "peak-repeaters", position: [0.7, 76.55, -1.6], height: 1.13 },
    { id: "TYCHO_REPEATER_3", name: "Repeater", verb: "Switching off", area: "TYCHO_CENTRAL_PEAK", prop: "peak-repeaters", position: [-121.8, 45.25, 81.34], height: 0.95 },
    { id: "TYCHO_MAST_BREAKER", name: "Mast Breaker", verb: "Pulling", area: "TYCHO_RELAY_MAST", prop: "peak-breaker", position: [64.65, 140, -38.77], height: 1.25 },
  ],
  // Treasure off the beaten way, each in one of its spots at a time: under the Landing's bluff to the east, along the
  // east road (by the wreck, or up on a rock beside the herd), and at the farm (a guarded field corner, or the lava
  // tube's store past its squeeze).
  chests: [
    { id: "TYCHO_APRON_CACHE", name: "Lost Tool Roll", model: "tool-roll", level: 5, loot: "TREASURE", respawn: 900, spots: [
      { area: "TYCHO_LANDING", position: [90.3, 0.56, 611.8], yaw: 0.6 }, { area: "TYCHO_LANDING", position: [125.5, 4.84, 624], yaw: 2.1 },
    ] },
    { id: "TYCHO_ROAD_CACHE", name: "Hauler's Parts Case", model: "parts-case", level: 6, loot: "TREASURE", respawn: 900, spots: [
      { area: "TYCHO_EAST_ROAD", position: [284, -5.91, 318], yaw: 1.2 }, { area: "TYCHO_EAST_ROAD", position: [150.5, 2.71, 407.3], yaw: -0.8 },
    ] },
    { id: "TYCHO_FARM_CACHE", name: "Shearers' Tuck Box", model: "tuck-box", level: 7, loot: "TREASURE", respawn: 900, spots: [
      { area: "TYCHO_FARM", position: [432, 0.44, 304], yaw: 0.3 }, { area: "TYCHO_SHEARING_PEN", position: [455, -6.1, 339.6], yaw: 0.2 },
    ] },
  ],
  // The plum crate that went over the bluff, on the floor at its foot; the farm's lockbox on the tube's roof behind the
  // skylight's lid; the scrappers' big nest in the tube's den; and the satchel Osamu kept his lamp in, on the Glass
  // Pond's east shore where he sat at night.
  containers: [
    // Teo's recorder, clamped in the pried cabinet at the foot of the east line (build/terrain/landing.ts LINES).
    { id: "TYCHO_LINE_RECORDER", name: "Line Recorder", area: "TYCHO_LANDING", position: [115.5, -0.57, 713.6], yaw: 1.57, model: "parts-case", items: [{ item: "LINE_RECORDING", quantity: 1 }] },
    { id: "TYCHO_PLUM_CRATE", name: "Fallen Plum Crate", area: "TYCHO_LANDING", position: [15, -2.56, 655], yaw: 0.4, model: "seed-box", items: [{ item: "PLUM_CRATE", quantity: 1 }] },
    { id: "TYCHO_SKYLIGHT_LOCKBOX", name: "Skylight Lockbox", area: "TYCHO_LAVA_TUBE", position: [484, -2.16, 266], yaw: -1.57, model: "seed-box", items: [{ item: "TUBE_LOG", quantity: 1 }] },
    { id: "TYCHO_SCRAPPER_NEST", name: "Scrapper Nest", area: "TYCHO_LAVA_TUBE", position: [507.2, -7.45, 324.2], yaw: 0.6, model: "sack", items: [{ item: "HERD_COLLARS", quantity: 1 }] },
    { id: "TYCHO_LAMP_SATCHEL", name: "Old Satchel", area: "TYCHO_GLASS_POND", position: [123, -4.11, 462], yaw: 1.57, model: "satchel", items: [{ item: "GIDEONS_LAMP", quantity: 1 }] },
    // The core cases on the stopped rigs' decks down the Dark's west arm (build/terrain/dark.ts DARK_RIGS): eight for the
    // dig boss's six.
    { id: "TYCHO_ICE_CORES", name: "Core Case", area: "TYCHO_THE_DARK", position: [-797.7, -5.11, -562.25], yaw: -2.74, model: "rod-tin",
      others: [
        { position: [-779.79, -10.26, -537.29], yaw: -0.54 },
        { position: [-798.24, -4.53, -512.7], yaw: 2.64 },
        { position: [-779.34, -9.6, -486.66], yaw: 0.26 },
        { position: [-797.73, -2.61, -461.88], yaw: -2.24 },
        { position: [-781.08, -6.37, -436.26], yaw: -0.94 },
        { position: [-797.44, 0.13, -412.6], yaw: 2.94 },
        { position: [-779.53, -2.12, -387.43], yaw: -0.14 },
      ],
      items: [{ item: "ICE_CORE", quantity: 6 }] },
    // The crates the haulers have shed along the trail's lips, north of the boulder field: seven for the smelter
    // keeper's five.
    { id: "TYCHO_SHED_CRATES", name: "Shed Crate", area: "TYCHO_HAUL_TRAIL", position: [-320.4, -3.7, -22.84], yaw: -3.14, model: "seed-box",
      others: [
        { position: [-320.24, -0.19, -93.71], yaw: -0.84 },
        { position: [-290.18, -7.15, -157.93], yaw: 1.46 },
        { position: [-275.61, -7.37, -229.35], yaw: -2.52 },
        { position: [-235.41, -0.44, -285.58], yaw: -0.22 },
        { position: [-213.53, -0.08, -353.35], yaw: 2.08 },
        { position: [-171.11, -0.45, -402.79], yaw: -1.9 },
      ],
      items: [{ item: "CRATE_SAMPLE", quantity: 5 }] },
    // The crew's cases of tagging irons, up on the block tops round the yard where no machine reaches: seven for the
    // smelter keeper's five. A captain jumps up to each.
    { id: "TYCHO_IRON_CASES", name: "Iron Case", area: "TYCHO_BOULDER_FIELD", position: [-397.02, 1.72, 152.82], yaw: -1.44, model: "parts-case",
      others: [
        { position: [-410.22, 1.35, 131.27], yaw: 2.48 },
        { position: [-422.64, 2.4, 187.56], yaw: 1.82 },
        { position: [-453.07, -1.56, 202.36], yaw: 1.3 },
        { position: [-366.55, 2.01, 223.86], yaw: 0.26 },
        { position: [-408.9, 0.17, 249.81], yaw: -2.1 },
        { position: [-381.28, 1.66, 254.74], yaw: -2.76 },
      ],
      items: [{ item: "TAGGING_IRON", quantity: 5 }] },
    // The surveyor's markers on the block tops east and south of the yard, and one west of it: eight for his six.
    { id: "TYCHO_SURVEY_MARKS", name: "Survey Marker", area: "TYCHO_BOULDER_FIELD", position: [-323.99, -0.89, 101.81], yaw: -3.14, model: "survey-stake",
      others: [
        { position: [-315.49, -1.43, 67.29], yaw: -0.4 },
        { position: [-218.63, -6.06, 127.05], yaw: -2.62 },
        { position: [-229.78, -3.56, 238.53], yaw: -0.92 },
        { position: [-286.63, -1.24, 201.77], yaw: 0.78 },
        { position: [-309.44, 1.07, 205.32], yaw: 3 },
        { position: [-297.49, 2.49, 236.26], yaw: -1.58 },
        { position: [-450.8, 0.42, 127.2], yaw: 1.96 },
      ],
      items: [{ item: "SURVEY_MARKER", quantity: 6 }] },
    // The surveyor's stakes in the ground Millstone walks (its loop, TYCHO_MILLSTONE above), six round the mountain for
    // his four: north of it, west of the haul trail, above the boulder field, at the spur's toe, south and east.
    { id: "TYCHO_SURVEY_STAKES", name: "Survey Stake", area: "TYCHO_CENTRAL_PEAK", position: [-265, -5.97, -35], yaw: 0.7, model: "survey-stake",
      others: [
        { position: [-329, -8.58, -212], yaw: -1.2 },
        { position: [5, -9.98, -242], yaw: 2.1 },
        { position: [-211, -10.04, 111], yaw: -2.4 },
        { position: [-41, -11.34, 306], yaw: 0.2 },
        { position: [305, -10.97, 4], yaw: 1.6 },
      ],
      items: [{ item: "SURVEY_STAKE", quantity: 4 }] },
    // The families' lockers by the doors of the old quarters (build/terrain/port.ts), on the middle terrace among the
    // housekeepers: eight for the keeper's six.
    { id: "TYCHO_PORT_LOCKERS", name: "Family Locker", area: "TYCHO_OLD_PORT", position: [-31.2, 12, -644.6], yaw: 1.57, model: "family-locker",
      others: [
        { position: [-17.8, 12.31, -651.4], yaw: -1.57 },
        { position: [28.9, 12.01, -650.4], yaw: 1.57 },
        { position: [-68.4, 12, -672.6], yaw: 0 },
        { position: [75.6, 12, -674.6], yaw: 0 },
        { position: [-75.6, 12, -687.4], yaw: 3.14 },
        { position: [14.6, 12, -643.2], yaw: -1.2 },
        { position: [-57, 12, -653.5], yaw: 0.6 },
      ],
      items: [{ item: "FAMILY_TIN", quantity: 6 }] },
    // The harbour office's log cabinet beside its door on the top terrace, a warden standing before it.
    { id: "TYCHO_PORT_LOG", name: "Log Cabinet", area: "TYCHO_OLD_PORT", position: [6.6, 18, -705.8], yaw: 1.57, model: "parts-case", items: [{ item: "PORT_LOG_REEL", quantity: 1 }] },
  ],
  // Each lamp a captain charges for the electrician stays lit for them (Lamps in the Dark): the lit glass and dial, set
  // on the dead post.
  worldChanges: [
    { id: "TYCHO_DARK_LAMP_1_LIT", quest: "LAMPS_IN_THE_DARK", after: "LAMP_1", model: "decor:lit-post-lamp", position: [-682.3, -6.05, -622.2], yaw: 2.53 },
    { id: "TYCHO_DARK_LAMP_2_LIT", quest: "LAMPS_IN_THE_DARK", after: "LAMP_2", model: "decor:lit-post-lamp", position: [-713.2, 6, -643.2], yaw: 2.55 },
    { id: "TYCHO_DARK_LAMP_3_LIT", quest: "LAMPS_IN_THE_DARK", after: "LAMP_3", model: "decor:lit-post-lamp", position: [-760, 6, -655], yaw: 1.77 },
    { id: "TYCHO_DARK_LAMP_4_LIT", quest: "LAMPS_IN_THE_DARK", after: "LAMP_4", model: "decor:lit-post-lamp", position: [-803, -0.01, -646], yaw: 0.79 },
    { id: "TYCHO_DARK_LAMP_5_LIT", quest: "LAMPS_IN_THE_DARK", after: "LAMP_5", model: "decor:lit-post-lamp", position: [-813, -0.07, -598], yaw: 1.57 },
  ],
  layout: [],
  // A white sun and cool shade: the sky's light fills the shadows enough to read the ground in them, and the grade
  // parts the two, so the Dark is a deep blue and never a black. The sunlit dust stays an ash grey, never a desert's sand.
  // The floor's own light comes back up at what stands on it, so a spire's side turned from the sun is never dead.
  presentation: {
    rooms: [], music: "MOON", looks: {}, acoustics: {},
    ground: { key: 0.08, skyFill: 0.6, bounce: 0.2, exposure: 7 },
    grade: { contrast: 0.2, saturation: 0.92, shadows: "#BCD0FF", highlights: "#FFFBF5" },
    light: { palette: [], bands: ["NORMAL"], band: "NORMAL" },
  },
};

export default TYCHO;
