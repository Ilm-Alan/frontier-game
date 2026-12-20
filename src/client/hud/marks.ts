// The interface's emblems, drawn in code in the star map's language.
// One 24-unit box about the origin; a 2-unit ink edge outside every silhouette (one screen px at 12 px); a body tone, its
// deep tone below and right, one light edge or facet upper left; round joins; no text, gradients or filters. Colours come
// from hud.css tokens, so a mark sits in the palette it is drawn beside: a tinted mark's body is `--mark-body` where its
// place sets one, else its own tone (`.emblem-<name>` in hud.css), its deep and light tones mixed from that body. Inline
// SVG is self-contained; planetary clipping receives a fresh id for each drawing.

import { copyTable } from "../../shared/copy";

const INK = "var(--mark-ink)";
/**
 * Struck gold (the credit): its body, polished band, field, recessed field, shadowed bevel, deep, darkest, lit bevel and
 * worn high points (hud.css).
 */
const GOLD = "var(--mark-gold)", GOLD_BAND = "var(--mark-gold-band)", GOLD_RECESS = "var(--mark-gold-recess)";
const GOLD_SHADE = "var(--mark-gold-shade)", GOLD_DEEP = "var(--mark-gold-deep)", GOLD_DARKEST = "var(--mark-gold-darkest)";
const GOLD_LIGHT = "var(--mark-gold-light)", GOLD_SPEC = "var(--mark-gold-spec)";
const XP = "var(--mark-xp)", XP_DEEP = "var(--mark-xp-deep)", XP_LIGHT = "var(--mark-xp-light)";
/** A tinted mark's three tones (hud.css `.emblem`). */
const BODY = "var(--mark-body, var(--tone))", DEEP = "var(--mark-deep)", LIGHT = "var(--mark-light)";
/** Fixed materials: chalk enamel and steel for places; ochre only for the beacon emblem, never a place (hud.css `--mark-*`). */
const CHALK = "var(--mark-chalk)", CHALK_DEEP = "var(--mark-chalk-deep)", CHALK_LIGHT = "var(--mark-chalk-light)";
const OCHRE = "var(--mark-ochre)", OCHRE_DEEP = "var(--mark-ochre-deep)", OCHRE_LIGHT = "var(--mark-ochre-light)";
/** The transporter's own pale gold light, never a quest's gold. */
const BEAM = "var(--mark-beam)", BEAM_DEEP = "var(--mark-beam-deep)", BEAM_LIGHT = "var(--mark-beam-light)";
const STEEL = "var(--mark-steel)", STEEL_DEEP = "var(--mark-steel-deep)", STEEL_LIGHT = "var(--mark-steel-light)";
/** A lens's tinted glass and the light it catches. */
const GLASS = "var(--mark-glass)", GLASS_LIGHT = "var(--mark-glass-light)";

const ellipse = (rx: number, ry: number, x = 0, y = 0) => `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
const circle = (r: number, x = 0, y = 0) => ellipse(r, r, x, y);
/** The ink edge every silhouette wears: 2 units outside the shape (under it), round joins, so the body keeps its width. */
const edge = (d: string) => `<path d="${d}" fill="${INK}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`;
const fill = (d: string, colour: string) => `<path d="${d}" fill="${colour}"/>`;
/** A stroked silhouette (a control's glyph, a hook): its ink edge, then the body line `width` wide, round ends. */
const line = (d: string, width: number, colour = BODY) =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${width + 4}" stroke-linecap="round" stroke-linejoin="round"/>`
  + `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** A point on a circle of radius `r` at `degrees` clockwise from straight up. */
const at = (r: number, degrees: number, x = 0, y = 0) =>
  `${(x + r * Math.sin((degrees * Math.PI) / 180)).toFixed(2)} ${(y - r * Math.cos((degrees * Math.PI) / 180)).toFixed(2)}`;

/** A point on a circle of radius `r` at `degrees` clockwise from straight up, as numbers. */
const point = (r: number, degrees: number, x = 0, y = 0) =>
  [x + r * Math.sin((degrees * Math.PI) / 180), y - r * Math.cos((degrees * Math.PI) / 180)] as const;
const polygon = (points: readonly (readonly [number, number])[]) => `M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}Z`;
/** An arc of radius `r` about (x, y) from `from` to `to` degrees, clockwise from up. */
const arcPath = (r: number, from: number, to: number, x = 0, y = 0) =>
  `M${at(r, from, x, y)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${at(r, to, x, y)}`;
const stroke = (d: string, colour: string, width: number | string) =>
  `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
/**
 * A body with strokes grown out of it (pins, terminals, a loop, a mast): the strokes' ink goes under the body's edge and
 * their tone over it, so they join the body. A `line()` drawn before `edge()` had the edge's ink cut it off at the join,
 * and the part read as floating beside the body. Fill the body after it.
 */
const joined = (strokes: string, width: number, body: string, colour = BODY) =>
  stroke(strokes, INK, width + 4) + edge(body) + stroke(strokes, colour, width);

/**
 * The credit: an octagonal gold coin struck with an orrery, the sun at the focus of a tilted orbit and Earth with the
 * Moon travelling it (Kepler's law as a mint's emblem). All metal, lit from the upper left, never white.
 * One stamp at every size: a raised polished band between a faceted outer bevel and inner wall, four mint diamonds
 * straddling its inner edge, and a recessed field holding the orrery over faint beams reaching the wall. Value tokens
 * omit the beams and stud facets and strengthen the orbit, without changing the planchet, band or celestial layout.
 */
const OCTAGON = (scale: number, dx: number, dy: number) => polygon(Array.from({ length: 8 }, (_, k) => point(10.2 * scale, k * 45 + 22.5, dx, dy)));
/** The octagon's corner `k` (clockwise from the upper right) at `scale`. */
const octVertex = (k: number, scale: number) => point(10.2 * scale, k * 45 + 22.5);
/** `outer` with `inner` cut out of it. */
const cut = (outer: string, inner: string, colour: string) => `<path d="${outer}${inner}" fill="${colour}" fill-rule="evenodd"/>`;
const ORBIT = { x: -1.3, y: .9, rx: 6.4, ry: 2.3, turn: -22 };
const ORBIT_TURN = (ORBIT.turn * Math.PI) / 180;
/** The far or near half of the orbit, pushed by (dx, dy). Tokens strengthen the same strokes through CSS. */
const ORBIT_RING = (colour: string, width: number | string, half: "far" | "near", dx = 0, dy = 0) =>
  `<g transform="translate(${ORBIT.x + dx} ${ORBIT.y + dy}) rotate(${ORBIT.turn})">${stroke(
    half === "far" ? `M${-ORBIT.rx} 0A${ORBIT.rx} ${ORBIT.ry} 0 0 0 ${ORBIT.rx} 0` : `M${ORBIT.rx} 0A${ORBIT.rx} ${ORBIT.ry} 0 0 0 ${-ORBIT.rx} 0`, colour, width)}</g>`;
/** The orbit's point at parameter `t` degrees. */
function onOrbit(t: number) {
  const a = (t * Math.PI) / 180, x = ORBIT.rx * Math.cos(a), y = ORBIT.ry * Math.sin(a);
  return [ORBIT.x + x * Math.cos(ORBIT_TURN) - y * Math.sin(ORBIT_TURN), ORBIT.y + x * Math.sin(ORBIT_TURN) + y * Math.cos(ORBIT_TURN)] as const;
}
/** The sun, at the orbit's focus. */
const FOCUS = Math.sqrt(ORBIT.rx ** 2 - ORBIT.ry ** 2);
const SUN = [ORBIT.x + FOCUS * Math.cos(ORBIT_TURN), ORBIT.y + FOCUS * Math.sin(ORBIT_TURN)] as const;
/** The sun struck in polished gold: its shadow, its body and a bright core; a coin is all metal, never white. */
const sun = (r: number) => fill(circle(r, SUN[0] + .3, SUN[1] + .3), GOLD_DEEP) + fill(circle(r, ...SUN), GOLD_LIGHT)
  + fill(circle(r * .55, SUN[0] - r * .2, SUN[1] - r * .2), GOLD_SPEC);
function coin() {
  // E7: the narrower band gives the orrery more room; the studs straddle the inner edge.
  const OUTER = .935, BAND = .8, WALL = .755, SCALE = 1.08, field = OCTAGON(WALL, 0, 0);
  const facet = (k: number, from: number, to: number) => polygon([octVertex(k, from), octVertex(k + 1, from), octVertex(k + 1, to), octVertex(k, to)]);
  // A facet's tone from how squarely it faces the upper-left light: 1 full on, -1 full away.
  const facing = (lit: number) => lit > .9 ? GOLD_SPEC : lit > .5 ? GOLD_LIGHT : lit > -.5 ? GOLD_SHADE : lit > -.9 ? GOLD_DEEP : GOLD_DARKEST;
  const facets = (from: number, to: number, away: number) =>
    Array.from({ length: 8 }, (_, k) => fill(facet(k, from, to), facing(Math.cos(((k * 45 + 45 - away) * Math.PI) / 180)))).join("");
  // The band's shadow falling on the field below and right of the wall.
  const shadow = `<g opacity=".28">${cut(field, OCTAGON(WALL, .6, .6), GOLD_DEEP)}</g><g opacity=".35">${cut(field, OCTAGON(WALL, .28, .28), GOLD_DEEP)}</g>`;
  // The orrery sits centred in the field.
  const shift = [1.05, -1.25] as const, sunAt = [(SUN[0] + shift[0]) * SCALE, (SUN[1] + shift[1]) * SCALE] as const;
  // The sunburst: twenty faint tapered rays, broad and fine by turns, from the sun out to the wall's foot.
  const apothem = 10.2 * WALL * Math.cos(Math.PI / 8);
  const burst = `<g opacity=".22" style="display:var(--coin-detail, inline)">${Array.from({ length: 20 }, (_, k) => {
    const ray = (degrees: number) => {
      const u = point(1, degrees), t = Math.min(...Array.from({ length: 8 }, (_, j) => {
        const n = point(1, j * 45 + 45), un = u[0] * n[0] + u[1] * n[1];
        return un > 1e-6 ? (apothem + .05 - (sunAt[0] * n[0] + sunAt[1] * n[1])) / un : Infinity;
      }));
      return [sunAt[0] + u[0] * t, sunAt[1] + u[1] * t, t] as const;
    };
    const degrees = k * 18 + 9, half = k % 2 ? 1.6 : 3.2, a = ray(degrees - half), b = ray(degrees + half);
    return Math.min(a[2], b[2]) <= 1.8 ? "" : fill(polygon([point(1.4, degrees, ...sunAt), [a[0], a[1]], [b[0], b[1]]]), GOLD_LIGHT);
  }).join("")}</g>`;
  // Earth travels the orbit, a landmass shaded on it and the Moon beside it; the near half is lit along its upper left.
  const [ex, ey] = onOrbit(118), moon = [ex + 2.2, ey + .9] as const;
  const lit = (a: number) => `${(ORBIT.rx * Math.cos(a)).toFixed(2)} ${(ORBIT.ry * Math.sin(a)).toFixed(2)}`;
  const orrery = `<g transform="scale(${SCALE}) translate(${shift[0]} ${shift[1]})">`
    + ORBIT_RING(GOLD_DARKEST, "var(--coin-orbit-far, .75)", "far") + ORBIT_RING(GOLD_DEEP, 1.3, "near", .45, .45)
    + ORBIT_RING(GOLD_LIGHT, "var(--coin-orbit-near, 1.2)", "near")
    + `<g transform="translate(${ORBIT.x} ${ORBIT.y}) rotate(${ORBIT.turn})">${stroke(`M${lit(3.49)}A${ORBIT.rx} ${ORBIT.ry} 0 0 1 ${lit(4.28)}`, GOLD_SPEC, .5)}</g>`
    + sun(1.05)
    + fill(circle(1.85, ex + .45, ey + .45), GOLD_DEEP) + fill(circle(1.85, ex, ey), GOLD) + stroke(arcPath(1.85, 250, 345, ex, ey), GOLD_SPEC, .45)
    + fill(`M${(ex - .9).toFixed(2)} ${(ey - 1.2).toFixed(2)}c.9.1 1.3.7 1 1.3s-1 .5-.8 1.3c-.6-.2-1-.8-.9-1.4s.1-.8.7-1.2Z`, GOLD_SHADE)
    + fill(circle(.7, moon[0] + .3, moon[1] + .3), GOLD_DEEP) + fill(circle(.7, ...moon), GOLD_LIGHT)
    + `</g>`;
  // The outer point stays inside the band; the inner point reaches into the field.
  const outer = 10.2 * OUTER * Math.cos(Math.PI / 8), r = .9;
  const diamond = (k: number) => {
    const [x, y] = point(outer - .08 - (k % 4 === 1 ? r : r * .8), k * 45 + 45);
    const top = [x, y - r * .8] as const, right = [x + r, y] as const, bottom = [x, y + r * .8] as const, left = [x - r, y] as const;
    return fill(polygon([top, right, bottom, left].map(([px, py]) => [px + .2, py + .2] as const)), GOLD_DEEP)
      + fill(polygon([left, top, [x, y]]), GOLD_SPEC) + fill(polygon([top, right, [x, y]]), GOLD) + fill(polygon([left, [x, y], bottom]), GOLD_LIGHT)
      + fill(polygon([[x, y], right, bottom]), GOLD_SHADE);
  };
  return edge(OCTAGON(1, 0, 0)) + fill(OCTAGON(1, 0, 0), GOLD_RECESS) + burst + orrery + shadow
    + facets(1, OUTER, 315) + cut(OCTAGON(OUTER, 0, 0), OCTAGON(BAND, 0, 0), GOLD_BAND) + facets(BAND, WALL, 135)
    + `<g style="display:var(--coin-detail, inline)">${[7, 1, 3, 5].map(diamond).join("")}</g>`;
}

/** A rank chevron with its apex at (0, y): its upper-left arm lit, its underside deep. */
function chevron(y: number, light: boolean) {
  const d = `M-8.6 ${y + 8}L0 ${y}L8.6 ${y + 8}V${y + 12.4}L0 ${y + 4.4}L-8.6 ${y + 12.4}Z`;
  return edge(d) + fill(d, XP)
    + fill(`M-8.6 ${y + 12.4}L0 ${y + 4.4}L8.6 ${y + 12.4}V${y + 11}L0 ${y + 3}L-8.6 ${y + 11}Z`, XP_DEEP)
    + (light ? fill(`M-8.6 ${y + 8}L0 ${y}V${y + 1.4}L-8.6 ${y + 9.4}Z`, XP_LIGHT) : "");
}

/** A star of `points` points about (x, y) as a path. */
const starPath = (points: number, outer: number, inner: number, x = 0, y = 0) =>
  `M${Array.from({ length: points }, (_, k) => `${at(outer, (k * 360) / points, x, y)}L${at(inner, ((k + .5) * 360) / points, x, y)}`).join("L")}Z`;

/** A star of `points` points about (x, y), its points' right halves deep (a struck, bevelled star). */
function star(points: number, outer: number, inner: number, x = 0, y = 0) {
  const step = 360 / points, d = starPath(points, outer, inner, x, y);
  const bevel = Array.from({ length: points }, (_, k) => `M${x} ${y}L${at(outer, k * step, x, y)}L${at(inner, k * step + step / 2, x, y)}Z`).join("");
  return edge(d) + fill(d, BODY) + fill(bevel, DEEP);
}

/**
 * Struck metal (the coin's and the medals' language): the planchet's bevel lit upper left and shadowed lower right
 * (the shape drawn again, shrunk and pushed down right), the raised field inside it with its inner wall shadowed upper
 * left and lit lower right, and a specular tick on the rim.
 */
function struckDisc(r: number, x: number, y: number, field: number) {
  return edge(circle(r, x, y)) + fill(circle(r, x, y), LIGHT) + fill(circle(r * .93, x + .55, y + .55), DEEP)
    + fill(circle(r * .86, x + .2, y + .2), "var(--mark-shade)") + fill(circle(field, x, y), BODY)
    + `<path d="M${at(field, 225, x, y)}A${field} ${field} 0 0 1 ${at(field, 45, x, y)}" fill="none" stroke="${DEEP}" stroke-width=".8"/>`
    + `<path d="M${at(field, 45, x, y)}A${field} ${field} 0 0 1 ${at(field, 225, x, y)}" fill="none" stroke="${LIGHT}" stroke-width=".8"/>`
    + fill(`M${x - r * .62} ${y - r * .84}l.42 1.2 1.2.42-1.2.42-.42 1.2-.42-1.2-1.2-.42 1.2-.42Z`, "var(--mark-spec)");
}

/** A medal on its ribbon: the ribbon's two tails crossed above, the struck disc, a relief star at its heart. */
function medal() {
  const left = "M-7.2-10.6H-2.6L1.8-2.4H-2.8Z", right = "M7.2-10.6H2.6L-1.8-2.4H2.8Z", relief = starPath(5, 3.3, 1.35, 0, 3.4);
  return edge(left) + edge(right)
    + fill(left, "var(--mark-ribbon)") + fill("M-4.9-10.6H-3.7L.6-2.4H-.6Z", "var(--mark-ribbon-deep)")
    + fill(right, "var(--mark-ribbon)") + fill("M4.9-10.6H3.7L-.6-2.4H.6Z", "var(--mark-ribbon-deep)")
    + struckDisc(7.4, 0, 3.4, 5.3)
    + `<path d="${relief}" fill="${DEEP}" transform="translate(.45 .45)"/>` + fill(relief, LIGHT);
}

function rankStar(points: readonly (readonly [number, number])[], body: string, deep: string, lit: string) {
  const outline = polygon(points), tips = points.length / 2;
  return `<path d="${outline}" fill="var(--outline)" stroke="var(--outline)" stroke-width="3" stroke-linejoin="round"/>` + fill(outline, body)
    + Array.from({ length: tips }, (_, k) => {
      const facing = (k * 360) / tips;
      return fill(polygon([[0, 0], points[(2 * k + points.length - 1) % points.length]!, points[2 * k]!]), facing === 0 || facing >= 270 ? lit : body)
        + fill(polygon([[0, 0], points[2 * k]!, points[2 * k + 1]!]), deep);
    }).join("");
}
/** The elite star: four long points about a full waist, so it holds its weight beside the Boss's eight. */
const ELITE_ART = rankStar([0, 90, 180, 270].flatMap(a => [point(11.4, a), point(4.6, a + 45)]),
  "var(--mark-elite)", "var(--mark-elite-deep)", "var(--mark-elite-light)");
/** The boss star: the elite's long points, and a short one between each, about a waist as full, so it reads as bold. */
const BOSS_ART = rankStar(Array.from({ length: 8 }, (_, k) => [point(k % 2 ? 8.2 : 11.4, k * 45), point(4.9, k * 45 + 22.5)]).flat(),
  "var(--mark-boss)", "var(--mark-boss-deep)", "var(--mark-boss-light)");

/** The ↺ of a reset: three quarters of a ring running anticlockwise, a solid arrowhead at its end. */
function resetArrow() {
  // The ring runs from the upper left down, round and up to the upper right; the arrowhead's base straddles the ring
  // there and its tip lies on the ring further on, over the top heading left, so the head follows the curve.
  const r = 6.2, from = 285, to = 20, tip = 325;
  const head = `M${at(r, tip)}L${at(r + 3, to)}L${at(r - 3, to)}Z`;
  return joined(`M${at(r, from)}A${r} ${r} 0 1 0 ${at(r, to)}`, 2.8, head) + fill(head, BODY);
}

/** A gear of `teeth` teeth about the origin: its body, a deep inner ring and an ink bore. */
function gear(teeth: number) {
  const step = 360 / teeth;
  const d = `M${Array.from({ length: teeth }, (_, k) => {
    const c = k * step;
    return `${at(7.2, c - step * 0.32)}L${at(10, c - step * 0.2)}L${at(10, c + step * 0.2)}L${at(7.2, c + step * 0.32)}`;
  }).join("L")}Z`;
  return edge(d) + fill(d, BODY) + `<path d="${circle(4.9)}" fill="none" stroke="${DEEP}" stroke-width="1.6"/>` + fill(circle(2.6), INK);
}

/** The matrix socket's nine cells: centres on a 6.2 pitch, each a 5.4 square. */
const MATRIX_CELLS = [-6.2, 0, 6.2].flatMap(y => [-6.2, 0, 6.2].map(x => [x, y] as const));
const cell = (x: number, y: number) => `M${x - 2.7} ${y - 2.7}h5.4v5.4h-5.4Z`;
const QUEST_BAR = "M-2.9-8.4Q-2.9-10.2-1.1-10.2H1.1Q2.9-10.2 2.9-8.4L1.7 3H-1.7Z";
const QUEST_HOOK = "M-4.6-4.4C-4.6-9.6 4.8-10 4.8-4.1 4.8-.3.3-.4.3 3.1";
const DIAMOND = "M0-10.6 7.6 0 0 10.6-7.6 0Z";
const HOSTILE_CRAFT = "M0-10.5 2.2-4 3-1 10 4.5 10 7 3.2 5.6 2.6 9-2.6 9-3.2 5.6-10 7-10 4.5-3-1-2.2-4Z";
const ARROWHEAD = "M-5.6-9.4 7.6 0-5.6 9.4-1.6 0Z";
const SHIP = "M0-10.6C2.4-9.6 3.6-6.4 3.6-2.4V.4L9 5.4V9L3.4 7.2 2.4 9.4H-2.4L-3.4 7.2-9 9V5.4L-3.6.4V-2.4C-3.6-6.4-2.4-9.6 0-10.6Z";
/** The ship's deep right half and its canopy. */
const SHIP_DEEP = "M0-10.6C2.4-9.6 3.6-6.4 3.6-2.4V.4L9 5.4V9L3.4 7.2 2.4 9.4H0Z";
const SHIP_CANOPY = "M0-7.4C1.3-7.4 1.9-5.6 1.9-4.2S1-2.4 0-2.4-1.9-2.8-1.9-4.2-1.3-7.4 0-7.4Z";
/** Your arrow: broad, its back notched, turning about its middle. */
const YOU = "M0-10.8 8.4 9.4 0 5-8.4 9.4Z";
/**
 * The adventure's magnifying glass: a chalk rim round tinted glass, lit upper left and catching light lower right, and a
 * short neck, a chalk collar and a long deep grip with a lit edge, running down and right. The lens sits at (-3, -3), so
 * the drawing with its ink edge spans -11.6 to 11.6 on both axes, centred in its box.
 */
function magnifier() {
  const c = -3, rim = 6.6, hole = 4.7, end = 17, shine = hole - .8;
  // In the handle's frame the lens is at the origin and the handle runs down +y.
  const neck = `M-.9 ${rim - 1}H.9V${rim + 1.2}H-.9Z`, collar = `M-2.2 ${rim + 1}H2.2V${rim + 3}H-2.2Z`;
  const grip = `M-1.8 ${rim + 2.8}H1.8L2.1 ${end - 2.1}A2.1 2.1 0 0 1-2.1 ${end - 2.1}Z`;
  return `<g transform="translate(${c} ${c}) rotate(-45)">${edge(neck)}${edge(grip)}${edge(collar)}${fill(neck, BODY)}${fill(grip, DEEP)}`
    + `${stroke(`M1.05 ${rim + 3.6}L1.25 ${end - 2.4}`, LIGHT, .8)}${fill(collar, BODY)}${stroke(`M-2.2 ${rim + 2.4}H2.2`, DEEP, .6)}</g>`
    + edge(circle(rim, c, c)) + `<path d="${circle(rim, c, c)}${circle(hole, c, c)}" fill="${BODY}" fill-rule="evenodd"/>`
    + fill(circle(hole, c, c), GLASS)
    + fill(`M${at(hole, 95, c, c)}A${hole} ${hole} 0 0 1 ${at(hole, 175, c, c)}A${hole * 1.25} ${hole * 1.25} 0 0 0 ${at(hole, 95, c, c)}Z`, GLASS_LIGHT)
    + stroke(circle(hole + .15, c, c), INK, .5)
    + fill(`M${at(shine, 255, c, c)}A${shine} ${shine} 0 0 1 ${at(shine, 15, c, c)}A${hole * 1.05} ${hole * 1.05} 0 0 0 ${at(shine, 255, c, c)}Z`, LIGHT)
    + stroke(arcPath(rim - .5, 285, 345, c, c), LIGHT, .7);
}
/** The suit's squared shoulders and its helmet's wraparound visor. */
const SUIT = "M-10 10.4V7.6Q-10 3.8-6 3.4H6Q10 3.8 10 7.6V10.4Z";
const VISOR = "M-4.8-6.4Q0-7.8 4.8-6.4Q5.6-3.4 4.2-1.6Q0-.4-4.2-1.6Q-5.6-3.4-4.8-6.4Z";
/** A dot with a deep crescent lower right and a light glint upper left. */
const dot = (r: number, x: number, y: number) => edge(circle(r, x, y)) + fill(circle(r, x, y), DEEP)
  + fill(circle(r - .5, x - .4, y - .4), BODY) + fill(circle(r * .28, x - r * .36, y - r * .36), LIGHT);
/** The greenhouse's drum on its side, domed both ends (`greenhouse`). */
const GREENHOUSE_DRUM = "M-7.6-7.6H3.6A3.6 5.4 0 0 1 3.6 3.2H-7.6A3.6 5.4 0 0 1-7.6-7.6Z";
/** The empty weapon socket's ray pistol: receiver, barrel, emitter and grip as one body, and its two barrel rings. */
const PISTOL_BODY = "M-9.6-4Q-9.6-8-5.6-8H1V0H-5.6Q-9.6 0-9.6-4Z M1-5.6H6.6V-2.4H1Z"
  + "M6.2-5.4 9.8-8.4Q10.4-8.8 10.4-8V-.6Q10.4.2 9.8-.2L6.2-2.6Z M-8-.4H-3.2L-4 7.2Q-4.2 8.8-5.8 8.8H-7.8Q-9.4 8.8-9.2 7.2Z";
const PISTOL_RINGS = "M1.4-7.2Q1.4-7.8 2-7.8H2.6Q3.2-7.8 3.2-7.2V-.2Q3.2.4 2.6.4H2Q1.4.4 1.4-.2Z"
  + "M4.2-6.8Q4.2-7.3 4.7-7.3H5.1Q5.6-7.3 5.6-6.8V-.8Q5.6-.3 5.1-.3H4.7Q4.2-.3 4.2-.8Z";

// The derelict landmarks' silhouettes. They were once flat chalk cut-outs with a thin outline and no shading, each a
// few loose pieces; at chart size they broke up into specks and read as nothing.
const BOOSTER_STAGE = "M-4.8 5.4V-.4L-3-2-1.4-.8.4-2.6 2.2-1.2 4.8-2V5.4Z", BOOSTER_BELL = "M-3 5.4H3L5 10H-5Z";
const BOOSTER_CAPSULE = "M-4.4-4.6H4.4L1.8-10.8H-1.8Z";
const SPOIL_HEAPS = "M-10.2 5C-10.2-.4-8-3.6-5-3.6C-3-3.6-2-2-.6-2C.8-2 2-6.4 5.2-6.4C8.6-6.4 10.2-1.6 10.2 5Z";
const SPOIL_SKID = "M-10.6 5H10.6V7.8H-10.6Z";
const HOPPER_RIM = "M-10-9.6H10V-7H-10Z", HOPPER_FUNNEL = "M-9-7H9L2.6 3H-2.6Z", HOPPER_SPOUT = "M-2.4 3H2.4V5.6H-2.4Z";
const HOPPER_CHUNK = "M7.4-.6 9.6-1 10 1 8.2 1.4Z";
const TELESCOPE_TUBE = "M-9-3.4H3.4V3.4H-9Z", TELESCOPE_LIP = "M-10.2-4.4H-7.6V4.4H-10.2Z";
const TELESCOPE_MIRROR = ellipse(1.3, 3.8, 7.4, 0);
const MOUNT_BULKHEAD = "M-10.4-9.6H-5.6L-4.4-8.4V8.4L-5.6 9.6H-10.4Z";
/** The engine mounts' three open collars, by centre height. */
const MOUNT_COLLARS = [-5.8, 0, 5.8];
const SNARE_SPHERE = circle(4.4, 2.6, -3.6), SNARE_WING = "M6 .6 8.6-1.2 11.4 4.4 8.8 6.2Z";
const BERTH_SADDLE = "M-10-3H-6Q-6 4 0 4T6-3H10V3Q10 8.4 0 8.4T-10 3Z";
const WATER_TANK = "M-10.4-2.6Q-10.4-5.6-7.4-5.6H1.4V3.6H-7.4Q-10.4 3.6-10.4.6Z";
const WATER_PETALS = "M1.2-5.6 5.4-8.6 4.6-3.4ZM1.2 3.6 5.6 6 4.4 1.4Z";
const MARKER_WINGS = "M-10-8.6H-1V-3.2H-10ZM1-1.6H10V3.8H1Z", MARKER_FOOT = "M-3.6 8.4H3.6V10.6H-3.6Z";

/** The Lifeboat Ring: its broken ring with three lifeboats docked round it and one slip empty in the break. */
function lifeboatRing() {
  const boat = "M-1.7-5.4H1.7V-8.8Q1.7-11.2 0-11.2T-1.7-8.8Z", ring = arcPath(4.6, 55, 385);
  const boats = (art: string) => [125, 215, 305].map(degrees => `<g transform="rotate(${degrees})">${art}</g>`).join("");
  return stroke(ring, INK, 7.4) + boats(edge(boat)) + stroke(ring, CHALK, 3.4) + stroke(arcPath(3.5, 55, 385), CHALK_DEEP, 1)
    + boats(fill(boat, CHALK) + fill("M.4-5.4H1.7V-8.8Q1.7-11.2.4-11.1Z", CHALK_DEEP) + fill(circle(.75, -.2, -8.6), INK)
      + fill("M-1.7-6.6H1.7V-5.6H-1.7Z", STEEL_DEEP))
    + `<g transform="rotate(35)">${stroke("M-1.4-5.6V-8.6M1.4-5.6V-8.6", STEEL, 1)}</g>`;
}

/** One planetary illustration, used unchanged in every navigation surface. */
function worldSymbol(material: string, surface: string) {
  return edge(circle(10)) + fill(circle(10), `var(--mark-${material})`)
    + `<defs><clipPath id="WORLD_LIMB"><circle r="10"/></clipPath></defs><g clip-path="url(#WORLD_LIMB)">${surface}`
    + `<path d="M0-10A10 10 0 0 1 0 10C5.5 5.5 5.5-5.5 0-10Z" fill="var(--mark-world-night)" opacity=".28"/></g>`;
}
const EARTH_SURFACE = `<g transform="scale(.1)">`
  + fill("M-102-41-88-62-68-70-51-62-39-43-48-28-35-17-40-4-52-9-62-26-77-27-86-39Z M-42-3-25 1-16 17-24 34-24 48-34 69-43 82-48 63-47 42-57 24-56 7Z M-38-87-19-88-10-76-21-62-35-65Z", "var(--mark-land)")
  + fill("M-1-51 10-65 25-61 35-76 67-76 94-59 111-28 88-15 78-26 67-18 60-3 47-8 37-27 27-25 21-35 9-28-4-34Z M5-27 24-23 35-10 40 10 29 35 14 57 4 45-1 21-15 8-16-12Z M38 36 43 42 36 56 32 49Z M72 43 91 42 108 55 91 76 69 70 62 57Z", "var(--mark-land)")
  + fill("M-70-84Q0-112 64-84L43-77 20-83-3-75-26-81-46-76Z M-65 89Q0 106 64 90L37 84 12 89-15 82-38 87Z", "var(--mark-ice)")
  + stroke("M-89-40Q-60-52-39-39T2-35 M18-57Q45-44 73-48 M-20 45Q9 36 38 47T77 49", "var(--mark-cloud)", 3) + `</g>`;
const LUNA_SURFACE = `<g transform="scale(.1)">`
  + fill("M-60-64Q-37-81-18-65L-11-44-24-29-50-31-67-46Z M-9-38Q14-60 38-41L49-19 33-5 10-13Z M-62-13Q-42-31-21-12L-15 10-34 27-59 14Z M-7 4Q15-9 33 8L27 32 8 40-7 24Z M42-62Q62-73 74-55L71-32 57-27 43-40Z", "var(--mark-mare)")
  + [[-43, 53, 11], [49, 48, 15], [66, 8, 7], [-76, 18, 8]].map(([x, y, r]) =>
    fill(circle(r!, x!, y!), "var(--mark-crater)") + stroke(circle(r!, x!, y!), "var(--mark-ice)", 1.8)).join("")
  + stroke("M-43 36V70M-60 53H-26M-55 41-31 65M-55 65-31 41", "var(--mark-ice)", 1.2) + `</g>`;

/**
 * The transporter: its pad seen a little from above, the far half of the disc deep, and a shaft of its pale gold light
 * standing on it, brightest down the middle and fading out as it rises, glints drifting off beside it; the near rim is
 * lit in front of the shaft's foot. Upright and open-topped, where the race's spindle is tilted and pointed. The fading
 * shaft wears no ink edge above its foot: it is light, not a solid.
 */
function beamColumn() {
  const pad = ellipse(8.8, 2.4, 0, 7.8), half = 3.4, core = 1.1, solid = 0;
  /** The shaft's fade: steps of one height up to the top, each fainter than the last. */
  const fade = (x: number, colour: string, strength: number) => [.72, .5, .32, .18, .08].map((opacity, k) => {
    const bottom = solid - k * 2.2, top = bottom - 2.2;
    return `<path d="M${-x} ${bottom}V${top}H${x}V${bottom}Z" fill="${colour}" opacity="${Math.min(1, opacity * strength)}"/>`;
  }).join("");
  const glint = (x: number, y: number, r: number) => {
    const k = r * .3;
    return `<path d="M${x} ${y - r}L${x + k} ${y - k}L${x + r} ${y}L${x + k} ${y + k}L${x} ${y + r}L${x - k} ${y + k}L${x - r} ${y}L${x - k} ${y - k}Z" `
      + `fill="${BEAM_LIGHT}" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round" paint-order="stroke"/>`;
  };
  return edge(pad) + fill(pad, BEAM) + fill("M-8.8 7.8A8.8 2.4 0 0 1 8.8 7.8Z", BEAM_DEEP)
    + stroke(`M${-half} 7.8V${solid}M${half} 7.8V${solid}`, INK, 4)
    + fill(`M${-half} ${solid}V7.8A${half} 1 0 0 0 ${half} 7.8V${solid}Z`, BEAM) + fade(half, BEAM, 1)
    + fill(`M${-core} ${solid}V8.7A${core} .3 0 0 0 ${core} 8.7V${solid}Z`, BEAM_LIGHT) + fade(core, BEAM_LIGHT, 1.3)
    + stroke("M-7.6 8.4Q0 10.9 7.6 8.4", BEAM_LIGHT, 1.3)
    + glint(-6.6, -4.4, 1.8) + glint(6.4, -7.6, 1.5) + glint(6.8, 1.4, 1.2);
}

/** The empty pack socket's rucksack: its top loop (ends sunk in the body), its body and its two side pockets. */
const PACK_LOOP = "M-2.8-7.6V-9Q-2.8-11.4 0-11.4T2.8-9V-7.6";
const PACK_BODY = "M-7.2-3.6Q-7.2-8.4-2.4-8.4H2.4Q7.2-8.4 7.2-3.6V8.2Q7.2 10.4 5 10.4H-5Q-7.2 10.4-7.2 8.2Z";
const PACK_SIDES = "M-7.2 2H-9.2Q-9.8 2-9.8 2.6V8.2Q-9.8 9.4-8.6 9.4H-7.2ZM7.2 2H9.2Q9.8 2 9.8 2.6V8.2Q9.8 9.4 8.6 9.4H7.2Z";

const BODIES = {
  /** One struck orrery coin, from value tokens to reward tiles and the vendor cursor. */
  credits: coin(),
  /** Experience: two rank chevrons climbing, in XP's periwinkle. */
  xp: chevron(-1.6, false) + chevron(-10.4, true),

  /** A quest to take: a tapered bar and its dot, lit down the left. */
  offer: edge(QUEST_BAR) + fill(QUEST_BAR, BODY)
    + fill("M1.1-10.2Q2.9-10.2 2.9-8.4L1.7 3H.6L1.6-8.4Q1.6-10.2.2-10.2Z", DEEP)
    + fill("M-2.9-8.4Q-2.9-10.2-1.1-10.2H-.4Q-1.7-10-1.7-8.4L-2.1-2.4H-2.4Z", LIGHT)
    + dot(2.6, 0, 7.6),
  /** A quest to report: a hook and its dot, grey while under way (hud.css), the quest's colour once ready. */
  report: line(QUEST_HOOK, 3.6)
    + `<path d="M-5.5-4.6C-5.4-8.2-2.4-9.8.6-9.9" fill="none" stroke="${LIGHT}" stroke-width="1.1" stroke-linecap="round"/>`
    + dot(2.4, .3, 7.9),
  /** Where an objective is: a gem cut in four facets, the upper left lit and the lower right deep. */
  objective: edge(DIAMOND) + fill(DIAMOND, BODY) + fill("M0-10.6-7.6 0H0Z", LIGHT) + fill("M7.6 0 0 10.6V0Z", DEEP),
  /** An adventure, worked out rather than followed: a magnifying glass. */
  adventure: magnifier(),
  /** Undiscovered geography: a quiet open circle, never a quest gem. */
  unknown: stroke(circle(5), BODY, 1.5),
  /** A control laid on you (status chips without an ability's art): a stun's struck star, a silence's barred ring, a knockback's and a pull's arrows. */
  stun: star(4, 9.4, 3.2, 0, 1),
  silence: line(circle(6.6), 1.8) + line("M-4.6 4.6 4.6-4.6", 1.8),
  knockback: line("M-8 0H7M2-5 7 0 2 5", 2),
  pull: line("M8 0H-7M-2-5-7 0-2 5", 2),
  /** A debuff on a captain's stats, a stat raised (an enemy's rage or its aura), a Barrier an enemy lays and a burn on a captain (chips without an ability's art): chevrons down, chevrons up, a shield, a flame. */
  weakened: line("M-7-4 0 3 7-4M-7 2 0 9 7 2", 2),
  enraged: line("M-7 4 0-3 7 4M-7-2 0-9 7-2", 2),
  barrier: line("M0-9.5 7.5-6.5V1C7.5 6 4 8.5 0 10-4 8.5-7.5 6-7.5 1V-6.5Z", 1.8),
  burn: line("M0 9.6C-4.6 9.6-7 6.6-7 3.2-7-.6-4.2-2.4-3.6-6.4-1.4-4.8-.8-2.6-.8-1.4.8-3.2 2.4-6.6 1.6-10.2 5.2-7.8 7-4.2 7 .4 7 6.2 4 9.6 0 9.6Z", 1.8)
    + line("M0 6.6C-2 6.6-2.8 5.2-2.8 3.8-2.8 2.2-1.6 1.2-1-.4.4.8 2.8 2.4 2.8 4 2.8 5.6 1.8 6.6 0 6.6Z", 1.6),
  /** Another player's signal: a locator ring with four separated range ticks. */
  ping: line(circle(4.2), 1.6) + line("M0-8V-6M0 6V8M-8 0H-6M6 0H8", 1.6),
  /** An elite enemy and a boss (the rank stars above), worn left of the name on its plate and its target frame. */
  elite: ELITE_ART,
  boss: BOSS_ART,
  /** The way to something off the screen: an arrowhead pointing right (its place turns it), its lower facet deep. */
  pointer: edge(ARROWHEAD) + fill(ARROWHEAD, BODY) + fill("M-1.6 0H7.6L-5.6 9.4Z", DEEP) + fill("M-5.6-9.4 7.6 0H5.5L-4.4-7.3Z", LIGHT),
  /** A craft not of yours: a fighter nose up, swept wings and twin engines, its starboard half deep and a lit canopy. */
  hostile: edge(HOSTILE_CRAFT) + fill(HOSTILE_CRAFT, BODY)
    + fill("M0-10.5 2.2-4 3-1 10 4.5 10 7 3.2 5.6 2.6 9 0 9Z", DEEP) + fill("M0-7.4 1.3-3.6 0-2.2-1.3-3.6Z", LIGHT),
  /** Gathering: a metal extraction pick, not the material or place being worked. */
  gathering: line("M-6 8.2 4-6", 2.6, STEEL)
    + edge("M-10-3Q-1-12 9-6L6-2Q-1-7-8 0Z")
    + fill("M-10-3Q-1-12 9-6L6-2Q-1-7-8 0Z", CHALK)
    + fill("M-10-3Q-1-12 9-6L7-4Q-1-9-9-1Z", CHALK_LIGHT),
  /** Combat activity: an aiming reticle, distinct from an actual hostile craft. */
  combat: line("M-7-3V-7H-3M3-7H7V-3M7 3V7H3M-3 7H-7V3M0-9V-5M0 5V9M-9 0H-5M5 0H9", 1.7)
    + fill(circle(1.7), BODY),
  /** A single mineral node: an irregular rock with broad cut faces. */
  mineral: edge("M-9 3-7-5-1-9 7-5 10 2 4 9-5 8Z") + fill("M-9 3-7-5-1-9 7-5 10 2 4 9-5 8Z", BODY)
    + fill("M-7-5-1-9 7-5 0-1-9 3Z", LIGHT) + fill("M0-1 7-5 10 2 4 9Z", DEEP),
  /** A ship: a little rocket nose up (its place turns it), swept tail fins, its right half deep, a lit canopy and a cyan engine glow. */
  ship: edge(SHIP) + fill(SHIP, BODY) + fill(SHIP_DEEP, DEEP)
    + fill(SHIP_CANOPY, "var(--cyan)") + fill("M-.7-6.4Q-.2-7.2.6-6.9L-.9-4.6Z", "var(--mark-spec)")
    + fill("M-1.6 9.4H1.6L.9 11.2H-.9Z", "var(--cyan)"),
  /** You, on every map: an arrow nose up (its place turns it to your facing or heading), its right half deep, its left edge lit. */
  you: edge(YOU) + fill(YOU, BODY) + fill("M0-10.8 8.4 9.4 0 5Z", DEEP) + fill("M0-10.8-8.4 9.4-6.6 8.4 0-7.2Z", LIGHT),
  /** A party's leader: a struck five-point star. */
  leader: star(5, 10.8, 4.4, 0, 1),
  medalGold: medal(),
  medalSilver: medal(),
  medalBronze: medal(),
  /** No medal yet: the empty disc where one would hang. */
  medalNone: `<path d="${circle(7, 0, 3.2)}${circle(3.9, 0, 3.2)}" fill="${INK}" stroke="${INK}" stroke-width="4" fill-rule="evenodd"/>`
    + `<path d="${circle(7, 0, 3.2)}${circle(3.9, 0, 3.2)}" fill="${BODY}" fill-rule="evenodd"/>`,
  /** A gain or a loss beside a number: a triangle up or down in its place's colour. */
  up: edge("M0-7.4 8.2 6H-8.2Z") + fill("M0-7.4 8.2 6H-8.2Z", BODY) + fill("M8.2 6H-8.2L-7 4.3H7Z", DEEP),
  down: edge("M0 7.4 8.2-6H-8.2Z") + fill("M0 7.4 8.2-6H-8.2Z", BODY) + fill("M-8.2-6H8.2L7-4.3H-7Z", LIGHT),

  // Controls' glyphs: one chalk line with its ink edge, thick enough to hold at 12 px.
  close: line("M-6.2-6.2 6.2 6.2M6.2-6.2-6.2 6.2", 3.2),
  plus: line("M0-7.4V7.4M-7.4 0H7.4", 3.2),
  minus: line("M-7.4 0H7.4", 3.2),
  check: line("M-7.4.4-2.6 5.2 7.4-5.2", 3.2),
  back: line("M3.6-7.4-3.8 0 3.6 7.4", 3.2),
  /** Send: the return key's bent arrow. */
  send: line("M7.2-7.4V.8H-5.6M-2-3-5.6.8-2 4.6", 2.8),
  reset: resetArrow(),

  // The menu buttons' pictures: chalk silhouettes with deep detail, no accent (gold is for selection).
  /** The character: the helmeted captain over suit shoulders, a deep neck seal between, the wraparound visor deep with a glint. */
  character: edge(SUIT) + fill(SUIT, BODY) + edge(ellipse(4.4, 1.6, 0, 3.2)) + fill(ellipse(4.4, 1.6, 0, 3.2), DEEP)
    + edge(circle(6.4, 0, -4.2)) + fill(circle(6.4, 0, -4.2), BODY) + fill(VISOR, DEEP)
    + stroke("M-3.2-5.6Q-1.6-6.3 0-6.3", LIGHT, .9),
  /** The inventory: a carry case with its handle, a deep band and two latches. */
  bags: joined("M-4-4.2V-8.6H4V-4.2", 2, "M-9.6-4.2H9.6V9.4H-9.6Z") + fill("M-9.6-4.2H9.6V9.4H-9.6Z", BODY)
    + fill("M-9.6.6H9.6V3H-9.6Z", DEEP) + fill("M-6.4-.6H-3.8V4.2H-6.4ZM3.8-.6H6.4V4.2H3.8Z", INK)
    + fill("M-9.6-4.2H9.6V-2.8H-9.6Z", LIGHT),
  /** The quest log: a clipboard, its clip deep, two diamond-bulleted lines. */
  log: edge("M-7.6-8.4H7.6V10.4H-7.6Z") + fill("M-7.6-8.4H7.6V10.4H-7.6Z", BODY)
    + edge("M-3.6-10.6H3.6V-6.2H-3.6Z") + fill("M-3.6-10.6H3.6V-6.2H-3.6Z", DEEP)
    + fill("M-3.6-1.8-1.6.2-3.6 2.2-5.6.2ZM-3.6 4.2-1.6 6.2-3.6 8.2-5.6 6.2Z", DEEP)
    + `<path d="M.2.2H4.8M.2 6.2H4.8" stroke="${DEEP}" stroke-width="1.8" stroke-linecap="round"/>`,
  /** Progress: a struck star over two rank chevrons. */
  progress: star(5, 5.6, 2.3, 0, -6.2)
    + edge("M-8.6 3.6 0-1.4 8.6 3.6V7.2L0 2.2-8.6 7.2Z") + fill("M-8.6 3.6 0-1.4 8.6 3.6V7.2L0 2.2-8.6 7.2Z", BODY)
    + edge("M-8.6 9 0 4 8.6 9V12L0 7-8.6 12Z") + fill("M-8.6 9 0 4 8.6 9V12L0 7-8.6 12Z", DEEP),
  /** Interiors: an open cabin doorway with a deep inset. */
  interiors: edge("M-8.6 10V-10H8.6V10Z") + fill("M-8.6 10V-10H8.6V10Z", BODY)
    + fill("M-5.6-7H5.6V10H-5.6Z", DEEP) + edge("M-5.6-7 2-4.6V10H-5.6Z")
    + fill("M-5.6-7 2-4.6V10H-5.6Z", BODY) + fill(circle(.9, -.3, 2.4), INK),
  /** Pets: four toes above a broad paw pad. */
  pets: edge("M-6.5 5Q-6.5 1-3.6-.5Q0-3.5 3.6-.5Q6.5 1 6.5 5Q6.5 9 3 8L0 7-3 8Q-6.5 9-6.5 5Z")
    + fill("M-6.5 5Q-6.5 1-3.6-.5Q0-3.5 3.6-.5Q6.5 1 6.5 5Q6.5 9 3 8L0 7-3 8Q-6.5 9-6.5 5Z", BODY)
    + dot(2.1, -7.5, -3.7) + dot(2.3, -2.8, -7.3) + dot(2.3, 2.8, -7.3) + dot(2.1, 7.5, -3.7),
  /** The map: three folded panels, the middle one deep, a route to a marked spot. */
  map: edge("M-9.6-6.6-3.2-9.4 3.2-6.6 9.6-9.4V6.6L3.2 9.4-3.2 6.6-9.6 9.4Z")
    + fill("M-9.6-6.6-3.2-9.4 3.2-6.6 9.6-9.4V6.6L3.2 9.4-3.2 6.6-9.6 9.4Z", BODY) + fill("M-3.2-9.4 3.2-6.6V9.4L-3.2 6.6Z", DEEP)
    + `<path d="M-6.6 5.4C-5 1.4-1.4-.6 3.2-1.6" fill="none" stroke="${INK}" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="1.6 1.8"/>`
    + fill("M5.6-6.2 7.6-3.4 5.6-.6 3.6-3.4Z", INK),
  /** Party and friends: two people, the one behind deep. */
  social: edge(circle(3.4, 4.6, -5)) + fill(circle(3.4, 4.6, -5), DEEP)
    + edge("M-.4 2.6C.6-.6 2.4-1.8 4.6-1.8 8-1.8 10.2.6 10.2 5.4H2.4Z") + fill("M-.4 2.6C.6-.6 2.4-1.8 4.6-1.8 8-1.8 10.2.6 10.2 5.4H2.4Z", DEEP)
    + edge(circle(4.2, -3, -2.6)) + fill(circle(4.2, -3, -2.6), BODY)
    + edge("M-10.4 10.4C-10.4 5.4-7.4 2.6-3 2.6S4.4 5.4 4.4 10.4Z") + fill("M-10.4 10.4C-10.4 5.4-7.4 2.6-3 2.6S4.4 5.4 4.4 10.4Z", BODY),
  /** The menu: a gear. */
  menu: gear(8),
  // A game played by touch (input/touch.ts): the button that opens the menu buttons, and the pad's glyphs, drawn as
  // the controls' are.
  /** The touch menu: four tiles, the last deep. */
  drawer: ([[-9.6, -9.6], [1.6, -9.6], [-9.6, 1.6], [1.6, 1.6]] as const).map(([x, y], k) =>
    edge(`M${x} ${y}h8v8h-8Z`) + fill(`M${x} ${y}h8v8h-8Z`, k === 3 ? DEEP : BODY)).join(""),
  /** Jump: a delta rising, its right facet deep, lift streaming off under it. */
  jump: edge("M0-10 7 2.6 0-.8-7 2.6Z") + fill("M0-10 7 2.6 0-.8-7 2.6Z", BODY) + fill("M0-10 7 2.6 0-.8Z", DEEP)
    + line("M-4.6 6.2H4.6", 2) + line("M-2.4 9.2H2.4", 1.8, DEEP),
  /** Speed up and slow down: two chevrons, forward and back. */
  speed: line("M-6.6-.6 0-7.6 6.6-.6M-6.6 7.4 0 .4 6.6 7.4", 3.2),
  brake: line("M-6.6.6 0 7.6 6.6.6M-6.6-7.4 0-.4 6.6-7.4", 3.2),
  /** Warp: three streaks behind an arrowhead, its lower facet deep. */
  warp: line("M-8.8-5.4H-3M-8.8 0H-1M-8.8 5.4H-3", 2.4)
    + edge("M1.4-7.4 9.8 0 1.4 7.4Z") + fill("M1.4-7.4 9.8 0 1.4 7.4Z", BODY) + fill("M1.4 0H9.8L1.4 7.4Z", DEEP),
  /** Roll left and right: the ring's arrow running anticlockwise, and its mirror. */
  rollLeft: resetArrow(),
  rollRight: `<g transform="scale(-1 1)">${resetArrow()}</g>`,
  /** The ability arc's next page (bar-slot.ts ArcPages): two arrows passing, one set of abilities giving way to the next. */
  pages: line("M-7.4-3.8H6M2.2-7.6 6-3.8 2.2 0M7.4 3.8H-6M-2.2 0-6 3.8-2.2 7.6", 2.6),

  // The star map's stops (space/starmap.ts), each its place's kind in chalk enamel and steel. Gold (ochre) is the
  // quest's and the course's on the chart and red the hostile's, so no place wears either.
  /** The Split Booster: a stage broken at its interstage, nozzle down, its crew capsule drifting off the break. */
  booster: edge(BOOSTER_BELL) + fill(BOOSTER_BELL, STEEL) + fill("M0 5.4H3L5 10H0Z", STEEL_DEEP)
    + edge(BOOSTER_STAGE) + fill(BOOSTER_STAGE, CHALK) + fill("M1.8-1.4 2.2-1.2 4.8-2V5.4H1.8Z", CHALK_DEEP) + stroke("M-4.8 2.2H4.8", STEEL_DEEP, 1)
    + `<g transform="rotate(-16 0 -7)">${edge(BOOSTER_CAPSULE)}${fill(BOOSTER_CAPSULE, CHALK)}${fill("M1.4-4.6H4.4L1.8-10.8H.4Z", CHALK_DEEP)}`
    + `${fill(circle(1, -.8, -7.6), INK)}${stroke("M-4.4-4.6H4.4", STEEL_DEEP, 1)}</g>`,
  /** Abandoned Spoil: two iron heaps on a pallet skid, each held down by its restraint band. */
  spoil: joined("M-8 7.8V10M8 7.8V10", 1.6, SPOIL_HEAPS + SPOIL_SKID, STEEL) + fill(SPOIL_HEAPS, STEEL)
    + fill("M-10.2 5C-10.2 4-10.1 3.2-9.9 2.4C-4 4 4 3.4 9.9 1.6C10.1 2.6 10.2 3.8 10.2 5Z", STEEL_DEEP)
    + fill("M-9-.8C-8-2.6-6.6-3.6-5-3.6C-4.2-3.6-3.6-3.3-3-2.8C-5.2-2.8-7.2-2-9-.8Z"
      + "M1.2-3.6C2.2-5.4 3.6-6.4 5.2-6.4C6-6.4 6.8-6.1 7.4-5.6C5.2-5.6 3-4.8 1.2-3.6Z", STEEL_LIGHT)
    + stroke("M-5-3.6V5M5.2-6.4V5", STEEL_DEEP, 1.2) + fill(SPOIL_SKID, CHALK) + fill("M-10.6 6.4H10.6V7.8H-10.6Z", CHALK_DEEP),
  /** The Cracked Hopper: a freight funnel in its cradle, torn down one side, its load spilling out of the tear. */
  hopper: line("M-6.4-7V10M6.4-7V10M-6.4 7H6.4", 1.6, STEEL) + edge(HOPPER_RIM + HOPPER_FUNNEL + HOPPER_SPOUT)
    + fill(HOPPER_FUNNEL, CHALK) + fill("M0-7H9L2.6 3H0Z", CHALK_DEEP) + fill(HOPPER_RIM, CHALK) + fill("M-10-8.2H10V-7H-10Z", CHALK_DEEP)
    + fill(HOPPER_SPOUT, STEEL) + fill("M0 3H2.4V5.6H0Z", STEEL_DEEP) + fill("M3-9.6H6.2L4.6-4 5.2-1.6 3.4-4.4Z", INK)
    + edge(HOPPER_CHUNK) + fill(HOPPER_CHUNK, STEEL)
    + edge(circle(1, 9.6, 4.6)) + fill(circle(1, 9.6, 4.6), STEEL) + edge(circle(.8, 7.8, 8)) + fill(circle(.8, 7.8, 8), STEEL),
  /** The Silent Telescope: its banded barrel aslant, the primary mirror drifting loose off the open rear. */
  telescope: `<g transform="rotate(-24)">${edge(TELESCOPE_TUBE + TELESCOPE_LIP)}${fill(TELESCOPE_TUBE, CHALK)}`
    + fill("M-9 1.2H3.4V3.4H-9Z", CHALK_DEEP) + stroke("M-3.4-3.4V3.4M.8-3.4V3.4", STEEL_DEEP, 1)
    + fill(TELESCOPE_LIP, STEEL) + fill("M-10.2 1.6H-7.6V4.4H-10.2Z", STEEL_DEEP) + fill(ellipse(.9, 3, 3.4, 0), INK)
    + edge(TELESCOPE_MIRROR) + fill(TELESCOPE_MIRROR, STEEL_LIGHT) + fill("M7.4-3.8A1.3 3.8 0 0 1 7.4 3.8A.6 3.8 0 0 0 7.4-3.8Z", STEEL) + `</g>`,
  /** Empty Engine Mounts: the stripped stern's bulkhead, its open engine collars standing out empty. */
  engineMounts: edge(MOUNT_BULKHEAD + MOUNT_COLLARS.map(y => `M-5 ${y - 2.4}H3.6V${y + 2.4}H-5Z${ellipse(1.5, 2.6, 3.6, y)}`).join(""))
    + fill(MOUNT_BULKHEAD, CHALK) + fill("M-7-9.6H-5.6L-4.4-8.4V8.4L-5.6 9.6H-7Z", CHALK_DEEP)
    + MOUNT_COLLARS.map(y => fill(`M-4.4 ${y - 2.4}H3.6V${y + 2.4}H-4.4Z`, STEEL) + fill(`M-4.4 ${y + .6}H3.6V${y + 2.4}H-4.4Z`, STEEL_DEEP)
      + fill(ellipse(1.5, 2.6, 3.6, y), STEEL_LIGHT) + fill(ellipse(.9, 1.8, 3.8, y), INK)).join("")
    + stroke("M-9.6-4H-7.6M-9.6 4H-7.6", CHALK_DEEP, 1),
  /** Tangled Satellites: an early polished sphere, its four whip aerials swept back (one bent) and a cell wing. */
  snare: joined("M1-2-9.6 4.4M2 0-6.6 9.4M.4-4-10.6-1.8M3.6 0 1.6 5.6-2 9.4", 1.2, SNARE_SPHERE + SNARE_WING, STEEL)
    + fill(SNARE_WING, STEEL_DEEP) + stroke("M7.3-.3 10.1 5.3", STEEL, .8) + fill(SNARE_SPHERE, CHALK)
    + fill("M2.6-8A4.4 4.4 0 0 1 2.6.8A2.4 4.4 0 0 0 2.6-8Z", CHALK_DEEP),
  /** The Giant's Berth: a padded saddle on its pylon, conspicuously empty, the missing sphere's place dashed above. */
  berth: joined("M0 8V10.8", 3, BERTH_SADDLE, STEEL)
    + `<path d="${circle(5.6, 0, -3.4)}" fill="none" stroke="${STEEL}" stroke-width="1.4" stroke-dasharray="2.2 1.6"/>`
    + fill(BERTH_SADDLE, CHALK) + fill("M-6-3Q-6 4 0 4T6-3H7.6Q7.6 5.8 0 5.8T-7.6-3Z", CHALK_DEEP)
    + fill("M10-3V3Q10 8.4 0 8.4V6.8Q8.4 6.8 8.4-3Z", CHALK_DEEP),
  lifeboats: lifeboatRing(),
  /** The Frozen Water Trail: a banded water tank split open at one end, its petals peeled back, ice beads streaming out. */
  waterTrail: edge(WATER_TANK + WATER_PETALS) + fill(WATER_PETALS, STEEL) + fill(WATER_TANK, CHALK)
    + fill("M-10.4 1Q-10.4 3.6-7.4 3.6H1.4V1.4H-10.2Z", CHALK_DEEP) + stroke("M-6.4-5.6V3.6M-2.4-5.6V3.6", STEEL_DEEP, 1.1)
    + fill(ellipse(1.2, 3.4, 1.6, -1), INK)
    + ([[1.5, 6.4, -1.2], [1.1, 9.2, 1.4], [.9, 7.2, 4.4], [.7, 10.4, 5]] as const).map(([r, x, y]) => edge(circle(r, x, y)) + fill(circle(r, x, y), "var(--mark-ice)")).join(""),
  /** The Outer Marker: a mast with its lamp, two staggered enamel wings in dark frames, on its foot. */
  rangefinder: joined("M0-11V9", 1.8, MARKER_WINGS + MARKER_FOOT + circle(1.4, 0, -10.6), STEEL)
    + fill(MARKER_WINGS, STEEL_DEEP) + fill("M-9-7.6H-2V-4.2H-9ZM2-.6H9V2.8H2Z", CHALK) + fill("M-9-5.4H-2V-4.2H-9ZM2 1.6H9V2.8H2Z", CHALK_DEEP)
    + fill(MARKER_FOOT, STEEL) + fill(circle(1.4, 0, -10.6), CHALK),
  lantern: line("M0-1V7M-3 8.5H3", 2.3, CHALK)
    + line(circle(6.7, 0, -2), 2.2, CHALK)
    + edge(ellipse(1.8, 2.5, 0, -2)) + fill(ellipse(1.8, 2.5, 0, -2), CHALK_LIGHT),
  /** A station: a wheel on its hub drum, two spokes; the wheel's near half passes in front. */
  station: edge(`${ellipse(10.6, 4.8, 0, 2)}`) + edge(ellipse(10.6, 4.8, 0, 3.4)) + edge("M-2.6-4.4H2.6V2H-2.6Z")
    + `<path d="${ellipse(10.6, 4.8, 0, 2)}${ellipse(6.2, 2.3, 0, 2)}" fill="${CHALK}" fill-rule="evenodd"/>`
    + fill("M-6.2 2A6.2 2.3 0 0 1 6.2 2A6.2 1.2 0 0 0-6.2 2Z", CHALK_DEEP)
    + `<path d="M-6.2 2.6H-2.6M2.6 2.6H6.2" stroke="${CHALK_DEEP}" stroke-width="1.3"/>`
    + fill("M-2.6-4.4H2.6V2H-2.6Z", CHALK) + fill("M.9-4.4H2.6V2H.9Z", CHALK_DEEP) + fill(ellipse(2.6, 1, 0, -4.4), CHALK_DEEP) + fill(ellipse(2.1, .6, -.3, -4.5), CHALK)
    + fill("M-2.6-1.6H2.6V-.4H-2.6Z", STEEL_DEEP)
    + fill("M-10.6 2A10.6 4.8 0 0 0 10.6 2H6.2A6.2 2.3 0 0 1-6.2 2Z", CHALK)
    + fill("M-10.6 2A10.6 4.8 0 0 0 10.6 2V3.4A10.6 4.8 0 0 1-10.6 3.4Z", CHALK_DEEP),
  /**
   * The Tethered Greenhouse: a ribbed drum on its side, domed at both ends, its dark glazed band round the middle and
   * its one green-lit window forward; the cold tug hangs below on a slack steel tether.
   */
  greenhouse: line("M-2 3.4Q-.4 11 5.6 9.2", 1.2, STEEL)
    + edge("M5.6 7.4H9.4Q11.4 7.4 11.4 9.3T9.4 11.2H5.6Z") + fill("M5.6 7.4H9.4Q11.4 7.4 11.4 9.3T9.4 11.2H5.6Z", STEEL_DEEP)
    + fill("M5.6 7.4H9.4Q11.2 7.4 11.4 8.7H5.6Z", STEEL_LIGHT) + fill("M5.6 7.4H6.8V11.2H5.6Z", STEEL)
    + edge(GREENHOUSE_DRUM) + fill(GREENHOUSE_DRUM, CHALK)
    + fill("M-11.1-.6H7.1A3.6 5.4 0 0 1 3.6 3.2H-7.6A3.6 5.4 0 0 1-11.1-.6Z", CHALK_DEEP)
    + stroke("M-10.2-4.4Q-9.6-6.8-7.6-6.8H2.4", CHALK_LIGHT, 1)
    + fill("M-3.6-7.6H.4V3.2H-3.6Z", "var(--mark-world-night)")
    + `<path d="M-3.6-4H.4M-3.6-.4H.4M-1.6-7.6V3.2" stroke="${CHALK_DEEP}" stroke-width=".7"/>`
    + `<path d="M-7.6-7.6V3.2M3.6-7.6V3.2" stroke="${INK}" stroke-width="1" opacity=".55"/>`
    + `<circle cx="4.7" cy="-2.2" r="1.9" fill="${CHALK}" stroke="${INK}" stroke-width=".7"/>` + fill(circle(1.25, 4.7, -2.2), "var(--mark-land)")
    + fill(circle(.45, 4.3, -2.6), CHALK_LIGHT),
  /** A shipyard: an open slipway cradling a streamlined hull. */
  yard: line("M-9-8V8H9V-8M-9-1H-5M5-1H9", 2.6, STEEL)
    + edge("M0-10C4-7 5-1 3 5H-3C-5-1-4-7 0-10Z") + fill("M0-10C4-7 5-1 3 5H-3C-5-1-4-7 0-10Z", CHALK)
    + fill("M0-10C4-7 5-1 3 5H0Z", CHALK_DEEP) + fill("M-1.8-4H1.8V0H-1.8Z", INK),
  /** Solar works: a pressure vessel between two broad dark collector wings. */
  works: line("M-9 1H9", 2, CHALK)
    + edge("M-11-8H-5V6H-11ZM5-8H11V6H5Z") + fill("M-11-8H-5V6H-11ZM5-8H11V6H5Z", STEEL_DEEP)
    + fill("M-11-8H-5V-5H-11ZM5-8H11V-5H5Z", STEEL)
    + edge("M-3-5Q0-8 3-5V8Q0 11-3 8Z") + fill("M-3-5Q0-8 3-5V8Q0 11-3 8Z", CHALK)
    + fill("M0-6Q3-6 3-5V8Q1 10 0 9Z", CHALK_DEEP),
  /** A freeport: two retired liners joined by a transverse pier. */
  freeport: line("M-8 2H8", 3, STEEL)
    + edge("M-9 8V-5Q-6-12-3-5V8ZM3 8V-5Q6-12 9-5V8Z")
    + fill("M-9 8V-5Q-6-12-3-5V8ZM3 8V-5Q6-12 9-5V8Z", CHALK)
    + fill("M-6-9Q-3-7-3-5V8H-6ZM6-9Q9-7 9-5V8H6Z", CHALK_DEEP)
    + fill("M-8-3H-4V-1H-8ZM4-3H8V-1H4Z", INK),
  /** A depot: a steel crate in three lit faces, strapped. */
  depot: edge("M-8.6-4.6 0-8.9 8.6-4.6V4.6L0 8.9-8.6 4.6Z") + fill("M-8.6-4.6 0-8.9 8.6-4.6 0-.3Z", STEEL_LIGHT)
    + fill("M-8.6-4.6 0-.3V8.9L-8.6 4.6Z", STEEL_DEEP) + fill("M8.6-4.6 0-.3V8.9L8.6 4.6Z", STEEL)
    + `<path d="M-8.6.1 0 4.4l8.6-4.3M-4.3-6.7l8.6 4.3" fill="none" stroke="${CHALK}" stroke-width="1.1"/>`,
  /** A field: a cut rock, lit upper left, with two steel-grey fragments beside it. */
  field: edge("M-10 3.5-8-2.8-2.6-6.2 3-4.4 5.2 1 2.4 7-5.2 7.6Z") + fill("M-10 3.5-8-2.8-2.6-6.2 3-4.4 5.2 1 2.4 7-5.2 7.6Z", STEEL)
    + fill("M-8-2.8-2.6-6.2 3-4.4-1.4-1.6Z", STEEL_LIGHT) + fill("M5.2 1 2.4 7-5.2 7.6-1.4-1.6 3-4.4Z", STEEL_DEEP)
    + fill("M-1.4-1.6 5.2 1 2.4 7Z", STEEL)
    + edge("M4.6-10.2 9-9.4l1.4 4.2L7.6-2.6 4-4.6Z") + fill("M4.6-10.2 9-9.4l1.4 4.2L7.6-2.6 4-4.6Z", STEEL) + fill("M4.6-10.2 9-9.4 7.4-6.6 4-4.6Z", STEEL_LIGHT)
    + edge("M7 4.2l3.8 1-.6 4-4.2.4Z") + fill("M7 4.2l3.8 1-.6 4-4.2.4Z", STEEL) + fill("M10.2 9.2 6 9.6 8.4 6.8 10.8 5.2Z", STEEL_DEEP),
  /** A wreck: a hull broken across, its nose section adrift (canopy, steel stripe), the finned tail beyond, a chip. */
  wreck: `<g transform="rotate(-18)">${edge("M-10.6 1C-10.6-2.6-7-4.2-3-4.2H1.6L-.2-1.2 2 1.4.2 4.8H-3C-7 4.8-10.6 3.6-10.6 1Z")}`
    + fill("M-10.6 1C-10.6-2.6-7-4.2-3-4.2H1.6L-.2-1.2 2 1.4.2 4.8H-3C-7 4.8-10.6 3.6-10.6 1Z", CHALK)
    + fill("M-10.4 2.4C-9.4 4-7 4.8-3 4.8H.2L.9 3.3H-3C-6.6 3.3-8.8 3-10.4 2.4Z", CHALK_DEEP)
    + `<path d="M-8.8 1.4H.6" stroke="${STEEL_DEEP}" stroke-width="1.5"/>` + fill(ellipse(1.7, 1.1, -6.4, -1.4), INK) + fill(ellipse(.6, .35, -6.9, -1.8), CHALK)
    + edge("M8.4-3.4 10-7.6 11-7.2 10.8.6Z") + fill("M8.4-3.4 10-7.6 11-7.2 10.8.6Z", STEEL)
    + edge("M4.4-2.8 8.4-3.4 10.8.6 9 5.4 4.2 4.6 5.8 1.4Z") + fill("M4.4-2.8 8.4-3.4 10.8.6 9 5.4 4.2 4.6 5.8 1.4Z", CHALK)
    + fill("M10.8.6 9 5.4 4.2 4.6 4.8 3.4 8.6 3.8Z", CHALK_DEEP) + `</g>`
    + `<g transform="rotate(24 2 -7.4)">${edge("M1-8.4H3V-6.4H1Z")}${fill("M1-8.4H3V-6.4H1Z", CHALK)}</g>`,
  /** A beam point: a small drum on a boom between two dark solar wings, its mast up and its emitter's cone down. */
  beam: line("M-10-3H10", 1.6, STEEL) + line("M0-7V-10.6", 1.2, CHALK)
    + edge("M-11.4-6.4H-6.2V.4H-11.4ZM6.2-6.4H11.4V.4H6.2Z") + fill("M-11.4-6.4H-6.2V.4H-11.4ZM6.2-6.4H11.4V.4H6.2Z", STEEL_DEEP)
    + fill("M-11.4-6.4H-6.2V-4.6H-11.4ZM6.2-6.4H11.4V-4.6H6.2Z", STEEL)
    + edge("M-2.8 2.4H2.8L4.6 8.4H-4.6Z") + fill("M-2.8 2.4H2.8L4.6 8.4H-4.6Z", STEEL) + fill("M0 2.4H2.8L4.6 8.4H0Z", STEEL_DEEP)
    + edge(circle(4.4, 0, -2.4)) + fill(circle(4.4, 0, -2.4), CHALK) + fill("M0-6.8A4.4 4.4 0 0 1 0 2V-6.8Z", CHALK_DEEP)
    + fill(circle(1.1, -1.6, -3.2), INK),
  /** Sundown: a long low hall on a deck, the sun half set behind it. */
  sundown: line("M0-7.4V-10.4M-5.4-5.2L-7.4-7.2M5.4-5.2L7.4-7.2", 1.4, CHALK)
    + edge("M-6.4 3A6.4 6.4 0 0 1 6.4 3Z") + fill("M-6.4 3A6.4 6.4 0 0 1 6.4 3Z", STEEL_LIGHT) + fill("M0-3.4A6.4 6.4 0 0 1 6.4 3H0Z", STEEL)
    + edge("M-9.6-.6H2.4V3.4H-9.6Z") + fill("M-9.6-.6H2.4V3.4H-9.6Z", CHALK) + fill("M-3.6-.6H2.4V3.4H-3.6Z", CHALK_DEEP)
    + fill("M-8 .6H-6.4V2.4H-8ZM-5 .6H-3.4V2.4H-5ZM-.8 .6H.8V3.4H-.8Z", INK)
    + line("M-11.2 4.4H11.2", 2.4, STEEL_LIGHT) + line("M-7 6.4V9.6M7 6.4V9.6M0 6.4V8.4", 1.4, STEEL),
  /** A beacon: a mast on its tripod foot, the lamp lit, radio arcs either side. */
  beacon: line("M-8.2-9.4A9.6 9.6 0 0 0-8.2-.4M8.2-9.4A9.6 9.6 0 0 1 8.2-.4", 1.8, CHALK)
    + edge("M-5.8 10H5.8L2.6 5.2H-2.6Z") + fill("M-5.8 10H5.8L2.6 5.2H-2.6Z", OCHRE) + fill("M0 10H5.8L2.6 5.2H0Z", OCHRE_DEEP)
    + edge("M-1.3-3.6H1.3V5.4H-1.3Z") + fill("M-1.3-3.6H1.3V5.4H-1.3Z", CHALK) + fill("M.2-3.6H1.3V5.4H.2Z", CHALK_DEEP)
    + edge(circle(3, 0, -5.4)) + fill(circle(3, 0, -5.4), OCHRE_DEEP) + fill(circle(2.5, -.4, -5.8), OCHRE) + fill(circle(.9, -1.2, -6.6), OCHRE_LIGHT),
  earth: worldSymbol("earth", EARTH_SURFACE),
  luna: worldSymbol("luna", LUNA_SURFACE),
  mars: worldSymbol("mars", fill("M-9-2-4-5 0-3 2 1 7 2 8 6 1 8-4 5-8 5Z", "var(--mark-mare)")
    + fill("M-5-9Q0-11 5-9L3-7H-3Z", "var(--mark-ice)") + stroke("M-6 0-1 2 4 1", STEEL_DEEP, .65)),
  venus: worldSymbol("venus", stroke("M-11-5Q-3-9 6-5T12-4M-12 0Q-3-4 5 0T12 1M-10 5Q-2 2 7 5", "var(--mark-ice)", 1.7)),
  ceres: worldSymbol("ceres", fill("M-9-4-5-8 0-6 3-2 1 2-5 3-9 0Z", "var(--mark-mare)")
    + fill(circle(2.4, 4.5, 4), "var(--mark-crater)") + stroke(circle(2.4, 4.5, 4), STEEL_LIGHT, .5)
    + fill(circle(1.4, -3, 5), "var(--mark-crater)")),
  /** The sun: twelve short rays round a glowing disc, lit like the worlds from the upper left but with no night side. */
  sun: (rays => edge(rays) + fill(rays, "var(--mark-sun)") + fill(circle(7.4), "var(--mark-sun-glow)") + fill(circle(3.6, -1.6, -1.6), "var(--mark-sun-heart)"))(
    polygon(Array.from({ length: 24 }, (_, k) => point(k % 2 ? 7.6 : 10.8, k * 15)))),
  /** A transporter: a column of its light standing on its pad. */
  transporter: beamColumn(),
  /**
   * A race: a little ship flying into one of the course's gates, the hoop's far half behind it and its near half in
   * front, two streaks behind. Tried before: a spindle through a ring (read as a sailboat), a chequered flag (a pattern
   * no other mark wears), three receding rings alone (read as cereal hoops), and an arrowhead through the ring (a UI
   * symbol mixed into a world object).
   */
  race: `<g transform="rotate(-14)">${line("M-11.2-2.4H-8.4M-11.6 2.4H-8.8", 1.3, STEEL)}${line("M4.4-8.8A3.2 8.8 0 0 0 4.4 8.8", 2.6, CHALK_DEEP)}`
    + `<g transform="translate(-.6 0) rotate(90) scale(.66)">${edge(SHIP)}${fill(SHIP, CHALK)}${fill(SHIP_DEEP, CHALK_DEEP)}${fill(SHIP_CANOPY, "var(--cyan)")}</g>`
    + `${line("M4.4-8.8A3.2 8.8 0 0 1 4.4 8.8", 2.6, CHALK)}</g>`,

  // Empty-slot silhouettes: what belongs in a gear or pack socket, one plain shape per kind. Body, one deep detail, no
  // light facet, so set in the dim tone (`.empty-mark`) they stay quiet beside a filled tile's painting.
  /**
   * The weapon socket: a ray pistol in profile, barrel right, as the sidearms are built: a domed receiver with its charge
   * cell, two cooling rings on the barrel, a flared emitter, a raked grip and trigger guard. It was a blocky drill shape
   * with a slab grip, which read as a power tool, not a ray gun.
   */
  slotWeapon: joined("M-3.2.2Q-2.8 3.6.2 3L.8-.2", 1.4, PISTOL_BODY + PISTOL_RINGS)
    + fill(PISTOL_BODY, BODY) + fill(PISTOL_RINGS, DEEP) + fill(circle(1.8, -5.6, -4), DEEP)
    + fill("M-6.6 1.8H-4.6L-5.1 6.6H-7.1Z", DEEP) + fill("M8.4-6 9.4-6.8V-1.2L8.4-2Z", DEEP),
  /** A mod socket: a chip, its pins out of every side and a deep die. */
  slotMod: joined("M-3-6V-9.4M3-6V-9.4M-3 6V9.4M3 6V9.4M-6-3H-9.4M-6 3H-9.4M6-3H9.4M6 3H9.4", 2, "M-6.4-6.4H6.4V6.4H-6.4Z")
    + fill("M-6.4-6.4H6.4V6.4H-6.4Z", BODY) + fill("M-3.2-3.2H3.2V3.2H-3.2Z", DEEP),
  /** The reactor: a hexagonal housing with a bolt cut in it. */
  slotReactor: edge(polygon(Array.from({ length: 6 }, (_, k) => point(10, k * 60))))
    + fill(polygon(Array.from({ length: 6 }, (_, k) => point(10, k * 60))), BODY) + fill("M1.8-6.4-3.6 1.2H-.2L-1.8 6.6 3.8-1.2H.4Z", DEEP),
  /** The matrix: a three by three lattice of cells, the middle one deep. */
  slotMatrix: edge(MATRIX_CELLS.map(([x, y]) => cell(x, y)).join(""))
    + MATRIX_CELLS.map(([x, y]) => fill(cell(x, y), x === 0 && y === 0 ? DEEP : BODY)).join(""),
  /** The capacitor: a can with two terminals up and a deep band. */
  slotCapacitor: joined("M-2.6-7V-10.2M2.6-7V-10.2", 2.2, "M-5.4-6.4H5.4V9.2H-5.4Z")
    + fill("M-5.4-6.4H5.4V9.2H-5.4Z", BODY) + fill("M-5.4 .4H5.4V3.6H-5.4Z", DEEP),
  /** The conduit: a pipe elbow between two flanges, a deep coupling on its run. */
  slotConduit: joined("M-7.6-3.4H1.6Q4.6-3.4 4.6-.4V6.4", 6.2, "M-10.6-8H-7.6V1.2H-10.6ZM-.4 6.4H9.6V9.6H-.4Z")
    + fill("M-10.6-8H-7.6V1.2H-10.6ZM-.4 6.4H9.6V9.6H-.4Z", BODY)
    + fill("M-4.4-6.4H-1.6V-.4H-4.4Z", DEEP),
  /** The plating: a heater shield with its deep right half. */
  slotPlating: edge("M-8.4-8.6H8.4V1Q8.4 6.8 0 10.6Q-8.4 6.8-8.4 1Z") + fill("M-8.4-8.6H8.4V1Q8.4 6.8 0 10.6Q-8.4 6.8-8.4 1Z", BODY)
    + fill("M0-8.6H8.4V1Q8.4 6.8 0 10.6Z", DEEP),
  /** The dampener: a spring between two plates. */
  slotDampener: joined("M0-6.4L-4.4-5 4.4-2.6-4.4-.2 4.4 2.2-4.4 4.6 0 6.4", 1.8, "M-7.4-10.2H7.4V-7.2H-7.4ZM-7.4 7.2H7.4V10.2H-7.4Z")
    + fill("M-7.4-10.2H7.4V-7.2H-7.4ZM-7.4 7.2H7.4V10.2H-7.4Z", BODY),
  /** The coolant: a drop, its far side deep. */
  slotCoolant: edge("M0-10.2C3-5.4 7.4-1.8 7.4 3A7.4 7.4 0 0 1-7.4 3C-7.4-1.8-3-5.4 0-10.2Z")
    + fill("M0-10.2C3-5.4 7.4-1.8 7.4 3A7.4 7.4 0 0 1-7.4 3C-7.4-1.8-3-5.4 0-10.2Z", BODY)
    + fill("M3.4 1.6A4.2 4.2 0 0 1-3.4 5.2 4.2 4.2 0 0 0 3.4 1.6Z", DEEP),
  /** The relay: a mast with its head and two signal arcs either side. */
  slotRelay: line(`${arcPath(5, 232, 308, 0, -2.4)}${arcPath(5, 52, 128, 0, -2.4)}${arcPath(8.6, 238, 302, 0, -2.4)}${arcPath(8.6, 58, 122, 0, -2.4)}`, 1.8)
    + joined("M0 0V9.4", 2.8, circle(2.4, 0, -2.4)) + fill(circle(2.4, 0, -2.4), BODY),
  /** The servos: a six-toothed cog. */
  slotServos: gear(6),
  /** The optics: an eye of glass, iris deep, pupil dark. */
  slotOptics: edge("M-10.4 0Q0-9.6 10.4 0Q0 9.6-10.4 0Z") + fill("M-10.4 0Q0-9.6 10.4 0Q0 9.6-10.4 0Z", BODY)
    + fill(circle(4.2), DEEP) + fill(circle(1.8), INK),
  /** The gyro: a gimbal, ring in ring about a hub. */
  slotGyro: line(circle(8.4), 2.2) + line(ellipse(8.4, 3.2), 1.8) + edge(circle(2.8)) + fill(circle(2.8), BODY),
  /** The stabiliser: a spirit level, its bubble in the window. */
  slotStabiliser: edge("M-10-3.8H10V3.8H-10Z") + fill("M-10-3.8H10V3.8H-10Z", BODY)
    + fill("M-3.6-2.2H3.6V2.2H-3.6Z", DEEP) + fill("M-8 -1.6V1.6H-7V-1.6ZM7-1.6V1.6H8V-1.6Z", DEEP),
  /** A pack socket: a rucksack, its top loop, flap, buckle tab, front pocket and side pockets. */
  slotPack: joined(PACK_LOOP, 1.8, PACK_BODY + PACK_SIDES)
    + fill(PACK_SIDES, DEEP) + fill(PACK_BODY, BODY)
    + fill("M-7.2-3.6Q-7.2-8.4-2.4-8.4H2.4Q7.2-8.4 7.2-3.6V-1.2Q0 1.8-7.2-1.2Z", DEEP)
    + fill("M-1.1-.4H1.1V3H-1.1Z", DEEP) + fill("M-4.4 4.4H4.4V8.2H-4.4Z", DEEP),
} as const;

export type MarkName = keyof typeof BODIES;
export const MARK_NAMES = Object.keys(BODIES) as MarkName[];

const ENEMY_MARK_WORDS = copyTable("enemy marks", "tooltip", { ELITE: "Elite", BOSS: "Boss" });
/** An enemy's rank star: an elite's or a boss's. */
export type RankStar = "elite" | "boss";
/** The star an enemy of `rank` wears (none for a Normal or a Prime). */
export const rankMark = (rank: string | undefined): RankStar | null => rank === "ELITE" ? "elite" : rank === "BOSS" ? "boss" : null;
/** What its tooltip's level line says of its rank, if anything. */
export const rankWord = (rank: string | undefined): string | undefined => rank === "ELITE" ? ENEMY_MARK_WORDS.ELITE : rank === "BOSS" ? ENEMY_MARK_WORDS.BOSS : undefined;

const WORLD_MARKS: Partial<Record<MarkName, true>> = { earth: true, luna: true, mars: true, venus: true, ceres: true };
let nextMarkClip = 0;
/** Clipping is local to the drawing, independent of the host SVG's viewport and scale. */
function drawing(name: MarkName): string {
  const body = BODIES[name];
  return WORLD_MARKS[name] ? body.replaceAll("WORLD_LIMB", `mark-limb-${nextMarkClip++}`) : body;
}

/** A mark as an inline `<svg>` string, sized by CSS (`.emblem`: 1em square by default). */
export function markSvg(name: MarkName, className = ""): string {
  return `<svg class="emblem emblem-${name}${className ? ` ${className}` : ""}" viewBox="-12 -12 24 24" focusable="false">${drawing(name)}</svg>`;
}

/** A mark's drawing as an SVG group (its tone classes on it), for a host SVG's `<symbol viewBox="-12 -12 24 24">`. */
export function markBody(name: MarkName): string {
  return `<g class="emblem emblem-${name}">${drawing(name)}</g>`;
}

const isMark = (name: string): name is MarkName => name in BODIES;

/** A mark as an element, for a DOM child list (`h(…, markElement("close"))`): markSvg's `<svg>` built as a node, its drawing parsed into it. */
export function markElement(name: MarkName, className = ""): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", `emblem emblem-${name}${className ? ` ${className}` : ""}`);
  svg.setAttribute("viewBox", "-12 -12 24 24");
  svg.setAttribute("focusable", "false");
  svg.innerHTML = drawing(name);
  return svg;
}

/** Each mark as an image for a canvas (`markImage`), its colours resolved once; null until it has loaded. */
const images = new Map<MarkName, HTMLImageElement | null>();
/**
 * A mark as an image a canvas draws (a station screen): its drawing with hud.css's tokens resolved to colours where
 * an `.emblem` of its name stands in this document, so it shows as it does in the interface. Null until it has
 * loaded: a screen repainting on its clock draws it from then on.
 */
export function markImage(name: MarkName): HTMLImageElement | null {
  if (images.has(name)) return images.get(name)!;
  images.set(name, null);
  const host = document.createElement("span"), probe = document.createElement("span");
  host.className = `emblem emblem-${name}`;
  host.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
  host.append(probe);
  document.body.append(host);
  const colours = new Map<string, string>();
  const resolved = drawing(name).replace(/(fill|stroke)="([^"]*var\([^"]*)"/g, (_, attribute: string, value: string) => {
    let colour = colours.get(value);
    if (colour === undefined) {
      probe.style.color = value;
      colours.set(value, colour = getComputedStyle(probe).color);
    }
    return `${attribute}="${colour}"`;
  });
  host.remove();
  const image = new Image();
  image.onload = () => images.set(name, image);
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="-12 -12 24 24">${resolved}</svg>`)}`;
  return null;
}

/** Draws every `[data-mark="<name>"]` placeholder under `root` (static markup: index.html's buttons). */
export function fillMarks(root: ParentNode) {
  for (const slot of root.querySelectorAll<HTMLElement>("[data-mark]")) {
    const name = slot.dataset.mark!;
    if (isMark(name) && !slot.firstElementChild) slot.innerHTML = markSvg(name);
  }
}
