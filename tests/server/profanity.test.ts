import { expect, test } from "bun:test";
import { captainName } from "../../src/shared/captain-name";
import { PROFANITY_WORDS } from "../../src/shared/profanity-data";
import { hasProfanity, maskProfanity } from "../../src/shared/profanity";
import { cleanChat } from "../../src/shared/protocol/entities";

test("all moderation vocabulary masks and common evasions cannot bypass it", () => {
  for (const word of PROFANITY_WORDS) expect(maskProfanity(word), word).toContain("*");
  for (const word of ["FUCK", "f.u.c.k", "f u c k", "f_u_c_k", "f---u---c---k", "fuuuuccckkkk", "s h i t", "sh1t", "5h!t", "b!tch", "b1tch", "b1tch3s", "a55h0le", "n1gg3r", "g0dd@mn", "god damn", "gοddаmn", "аѕѕhоlе", "ѕhіt", "𝖋𝖚𝖈𝖐", "fúçk", "f\u200bu\u200bc\u200bk", "f f u u c c k k"])
    expect(hasProfanity(word), word).toBe(true);
  expect(maskProfanity("Hello, f.u.c.k! Meet tomorrow.")).toBe("Hello, *******! Meet tomorrow.");
  expect(maskProfanity("Before 💫 shit after")).toBe("Before 💫 **** after");
  expect(cleanChat("\u0000  SHIT  \n")).toBe("****");
});

test("ordinary words and Christian language remain untouched, while damn compounds are blocked", () => {
  const innocent = ["class", "assassin", "Scunthorpe", "cocktail", "therapist", "grapes", "assessment", "assistance", "bass", "passion", "passage", "classic", "assemble", "grass", "glass", "assets", "Dickinson", "Penistone", "Sussex", "Essex", "Middlesex", "shiitake", "God", "Jesus", "Christ", "Lord", "Christian", "holy", "heaven", "hell"];
  for (const word of innocent) {
    expect(hasProfanity(word), word).toBe(false);
    expect(maskProfanity(word), word).toBe(word);
    if ([...word].length <= 12) expect(captainName(word), word).not.toBeNull();
  }
  for (const word of ["damn", "goddamn", "goddammit", "damned", "dammit"]) {
    expect(hasProfanity(word)).toBe(true);
    expect(captainName(word)).toBeNull();
  }
  for (const name of ["Shit", "Fucker", "Bitch", "ѕhіt", "Fúçk", "GodDamn", "BadShit"]) expect(captainName(name)).toBeNull();
});

test("the game's own words are never masked", () => {
  // Each is ordinary in the game's own text, which chat must be able to repeat.
  for (const word of ["escort", "gash", "shim", "slag"]) {
    expect(hasProfanity(word), word).toBe(false);
    expect(maskProfanity(word), word).toBe(word);
  }
  expect(cleanChat("The slag goes out on the north boom in bales.")).toBe("The slag goes out on the north boom in bales.");
  expect(cleanChat("Slag, escort and gash are the game's own words.")).toBe("Slag, escort and gash are the game's own words.");
  // The plural is still the slur it was: only the singular left.
  expect(hasProfanity("slags")).toBe(true);
});
