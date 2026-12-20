import { describe, expect, test } from "bun:test";
import { abbreviate, amountDigits, amountWords, count, counted, countdown, distanceText, hitNumber, millis, percent, raceClock, raceSplit, seconds, shipSpeed, xpFloat } from "../../src/shared/format";

// Each kind has one default reading; a site that has always read differently names its shape. These pin both, so a shape
// cannot drift and a default cannot change for every site at once.
describe("the one format module", () => {
  test("a percentage reads by its shape: trimmed, tenths, fixed, up or nearest", () => {
    expect([percent(0.1), percent(0.055), percent(0.123456)]).toEqual(["10%", "5.5%", "12.35%"]);
    expect([percent(0.1, "tenths"), percent(0.055, "tenths"), percent(0.1234, "tenths")]).toEqual(["10%", "5.5%", "12.3%"]);
    expect([percent(0.1, "fixed"), percent(0, "fixed"), percent(0.5, "fixed")]).toEqual(["10.0%", "0.0%", "50.0%"]);
    expect([percent(0.001, "up"), percent(0.4, "up"), percent(1, "up")]).toEqual(["1%", "40%", "100%"]);
    expect([percent(0.004, "nearest"), percent(0.405, "nearest"), percent(1, "nearest")]).toEqual(["0%", "41%", "100%"]);
  });

  test("a length reads by its shape: a ground range, a marker, the helm and the chart", () => {
    expect(distanceText(12.5)).toBe("12.5m");
    expect(distanceText(40)).toBe("40m");
    // The same 12 km reads three ways: a marker never reaches kilometres, the helm keeps a decimal, the chart rounds.
    expect([distanceText(12_000, "whole"), distanceText(12_000, "space"), distanceText(12_000, "chart")]).toEqual(["12000m", "12.0km", "12km"]);
    expect([distanceText(850, "space"), distanceText(9999, "space"), distanceText(1_234_567, "space"), distanceText(12_000_000, "space")]).toEqual(["850m", "9,999m", "1,235km", "12Mm"]);
    expect([distanceText(850, "chart"), distanceText(1_500_000, "chart")]).toEqual(["850m", "1,500km"]);
  });

  test("a span of time reads by its shape, and a countdown carries its unit only where it is read as a tip", () => {
    expect([seconds(5), seconds(2.26), seconds(30)]).toEqual(["5s", "2.3s", "30s"]);
    expect([seconds(0.25, "hundredths"), seconds(12.3, "fixed"), seconds(0.2, "up")]).toEqual(["0.25s", "12.30s", "1s"]);
    expect([countdown(5000), countdown(2000), countdown(90_000), countdown(25 * 60_000)]).toEqual(["5", "2.0", "2m", "25m"]);
    expect([countdown(5000, "tip"), countdown(2000, "tip"), countdown(90_000, "tip")]).toEqual(["5s", "2.0s", "2m"]);
    expect(millis(41.6)).toBe("42ms");
  });

  test("a race clock and a split read in hundredths, the finish report in thousandths", () => {
    expect([raceClock(45_210), raceClock(64_623, 3), raceClock(-5)]).toEqual(["0:45.21", "1:04.623", "0:00.00"]);
    expect(raceSplit(-420)).toEqual({ text: "−0.42", tone: "AHEAD" });
    expect(raceSplit(1070)).toEqual({ text: "+1.07", tone: "BEHIND" });
    expect(raceSplit(3)).toEqual({ text: "±0.00", tone: "LEVEL" });
  });

  test("counts round the way their reader needs: nearest, up (what is left) or down (what remains)", () => {
    expect([count(1284.4), count(1284.5), count(1284.2, "up"), count(1284.9, "down"), count(1_234_567)]).toEqual(["1,284", "1,285", "1,285", "1,284", "1,234,567"]);
    expect([amountDigits(-1284.4), amountWords(1, "CREDITS"), amountWords(1284, "CREDITS"), amountWords(40, "XP")]).toEqual(["1,284", "1 credit", "1,284 credits", "40 XP"]);
    expect([abbreviate(999), abbreviate(1_000), abbreviate(12_345), abbreviate(999_999), abbreviate(1_200_000), abbreviate(2_500_000_000), abbreviate(1_234_567_000_000)]).toEqual(["999", "1K", "12.3K", "999K", "1.2M", "2.5B", "1,234B"]);
    expect([counted("Fuse Clip", 1), counted("Fuse Clip", 4), counted("Scrap Ore", 3), counted("Pantry", 2), counted("Latch", 2)]).toEqual(["Fuse Clip", "4 Fuse Clips", "3 Scrap Ore", "2 Pantries", "2 Latches"]);
  });

  test("hit numbers and XP floats keep their own readings: whole with no separators", () => {
    expect([hitNumber(41.5), hitNumber(1284.4), hitNumber(0.4)]).toEqual(["42", "1284", "0"]);
    expect([xpFloat(40), xpFloat(1284)]).toEqual(["+40 XP", "+1284 XP"]);
  });

  test("a ship's speed reads whole metres a second, kilometres a second once the reading is two thousand", () => {
    expect([shipSpeed(94.5), shipSpeed(1999.4), shipSpeed(1999.6), shipSpeed(2500)]).toEqual([
      { value: "95", unit: "m/s" }, { value: "1999", unit: "m/s" }, { value: "2.0", unit: "km/s" }, { value: "2.5", unit: "km/s" }]);
  });
});
