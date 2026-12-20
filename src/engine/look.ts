// A room's look (look.ts `RoomLook`) as the renderer takes it (lighting.ts `Look`): linear colours, the sun at the
// look's key (a station room's: STATION_SUN_KEY). Apart from lighting.ts so the baker (build/bake) reads the looks
// without the lighting pass.
import type { Look } from "./lighting";
import { BLOOM_SHARE, linearColor, SPACE_LOOK, STATION_EXPOSURE, STATION_SUN_KEY, SUN_COLOR, type RoomLook } from "../shared/look";

/** A grade's tint as what the frame is multiplied by: its linear colour at luminance 1, so a tint moves hue and never value. */
function tint(hex: string): [number, number, number] {
  const [r, g, b] = linearColor(hex), luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r / luma, g / luma, b / luma];
}

/** A look as the renderer takes it: linear colours, the sun at the look's key. Where the sun stands is the sky's. */
export function lightingOf(look: RoomLook): Look {
  const sun = linearColor(SUN_COLOR), key = look.key ?? STATION_SUN_KEY;
  const exposure = look.exposure ?? STATION_EXPOSURE;
  // The room's key balances its surfaces, not the sun on a planet outside its windows. Keep the authored orbital
  // body light at the eye's exposure; an explicit bodyKey still balances a local environment's reflections/previews.
  const bodyKey = look.bodyKey ?? SPACE_LOOK.bodyKey! * SPACE_LOOK.exposure! / exposure;
  return {
    sunColor: [sun[0] * key * 2.2, sun[1] * key * 2.2, sun[2] * key * 2.2],
    skyFill: look.skyFill ?? 1, exposure, bodyLight: bodyKey / key,
    accent: linearColor(look.accent),
    bloom: look.bloom ?? BLOOM_SHARE,
    ...(look.grade && { grade: { contrast: look.grade.contrast, saturation: look.grade.saturation, shadows: tint(look.grade.shadows), highlights: tint(look.grade.highlights) } }),
  };
}
