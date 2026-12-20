// The suit's surfaces by paint channel (src/shared/suit.ts SUIT_CHANNELS): each channel follows one colour slot or a
// shade derived from it, and each surface picks its material family, so a part takes its slot's colour in its own
// finish (cloth, enamel, leather, rubber, brass).
import { surface } from "../kit";

export const HELMET = {
  shell: surface("helmet", "enamel"), crest: surface("crest", "enamel"), visor: surface("visor", "glass"),
  /** The mask's lips, the jaw's rim, the ear discs and the hoses' sockets: the helmet accent as metal. */
  metal: surface("helmet_metal", "metal"),
};
export const BODY = {
  /** The jacket, its sleeves and the gauntlets' cuffs. */
  cloth: surface("body", "cloth"),
  /** The collar and every liner (pad backings, the pack's saddle, the helmet's jaw): the body darkened. */
  liner: surface("body_liner", "cloth"), linerRubber: surface("body_liner", "rubber"),
  /** The piping and the cuffs' bands. */
  accent: surface("body_accent", "cloth"),
  /** Straps: the body accent as webbing; as rubber, the pack's straps, the breathing hoses, the cells' vents and the elbows' gussets. */
  strap: surface("body_strap", "cloth"), strapRubber: surface("body_strap", "rubber"),
  /**
   * Fittings: the zip, the neck's and wrists' seal rings, the buckles, the cells' caps, bands and vent louvres, the
   * pack's ports; the body accent as metal.
   */
  metal: surface("body_metal", "metal"),
};
export const PACK = surface("pack", "enamel");
export const SHOULDERS = surface("shoulders", "enamel");
export const LEGS = {
  /** The trousers and the gaiters. */
  cloth: surface("legs", "cloth"),
  /** The pouches' bodies: the legs lightened. */
  pouch: surface("legs_pouch", "cloth"),
  /** The side seams, the belt and the pouches' flaps. */
  accent: surface("legs_accent", "cloth"),
  /** Leg straps: the legs accent as webbing; as rubber, the gussets behind the knees. */
  strap: surface("legs_strap", "cloth"), strapRubber: surface("legs_strap", "rubber"),
  /** The belt's and straps' buckles: the legs accent as metal. */
  metal: surface("legs_metal", "metal"),
};
/** The knee pads; their lower lip, where a kneeling worker meets the floor, a touch darker. */
export const KNEES = { cap: surface("knees", "enamel"), lip: surface("knees", "enamel", [0, 0.75]) };
export const GLOVES = surface("gloves", "leather");
/** The gloves' rubber: the ridge over the knuckles, and the palm's grip pad a shade darker where hands work. */
export const GRIP = { knuckle: surface("gloves", "rubber"), palm: surface("gloves", "rubber", [0, 0.7]) };
export const BOOTS = { leather: surface("boots", "leather"), toe: surface("boots_toe", "enamel"), sole: surface("boots_sole", "rubber") };
export const LIGHTS = surface("lights", "glow");
