// Pay Dirt's sound: the cabinet's own chip, square waves and noise made as they are needed, never recorded cues, since a
// 1982 board had three voices and nothing else. It plays into the game's effects bus, so the player's volume and mute
// hold. The tune only moves while the prospector does, a note for every few steps, as the old digging games' did.
import { HAP, type PayDirt } from "../../shared/paydirt";

export interface ChipOut { context: AudioContext; out: AudioNode }

/** The walking tune, as semitones from A4: a jaunty sixteen-step loop of our own. */
const TUNE = [0, 4, 7, 12, 7, 4, 5, 9, 12, 9, 5, 2, 7, 11, 14, 11] as const;
const LEVEL = 0.07;

export function createPayDirtSound(chip: () => ChipOut | null) {
  let steps = 0, note = 0, lastX = 0, lastY = 0;
  const hz = (semitones: number) => 440 * 2 ** (semitones / 12);

  /** One voice: `wave` from `from` Hz gliding to `to` over `seconds`, starting `after` seconds from now. */
  function tone(wave: OscillatorType, from: number, to: number, seconds: number, level = LEVEL, after = 0) {
    const c = chip();
    if (!c) return;
    const at = c.context.currentTime + after, voice = new OscillatorNode(c.context, { type: wave, frequency: from });
    const gain = new GainNode(c.context, { gain: 0 });
    voice.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + seconds);
    gain.gain.setValueAtTime(level, at);
    gain.gain.setValueAtTime(level, at + seconds * 0.7);
    gain.gain.linearRampToValueAtTime(0, at + seconds);
    voice.connect(gain).connect(c.out);
    voice.start(at);
    voice.stop(at + seconds + 0.02);
  }
  /** A burst of noise falling away over `seconds`: a boulder landing, a digger bursting. */
  function noise(seconds: number, level = LEVEL * 1.6, low = 900) {
    const c = chip();
    if (!c) return;
    const length = Math.ceil(c.context.sampleRate * seconds), buffer = c.context.createBuffer(1, length, c.context.sampleRate), data = buffer.getChannelData(0);
    // A coarse stepped hiss, held every few samples, as a chip's noise voice sounds.
    // The crunch's noise, from a shift register as a sound chip's is (never Math.random, the server's live dice alone).
    for (let i = 0, held = 0, bits = 0x4a3f; i < length; i++) {
      if (i % 6 === 0) { bits = (bits >>> 1) ^ (-(bits & 1) & 0xb400); held = bits / 0x7fff - 1; }
      data[i] = held * (1 - i / length);
    }
    const source = new AudioBufferSourceNode(c.context, { buffer }), filter = new BiquadFilterNode(c.context, { type: "lowpass", frequency: low });
    const gain = new GainNode(c.context, { gain: level });
    source.connect(filter).connect(gain).connect(c.out);
    source.start();
  }
  const run = (notes: readonly number[], each: number, wave: OscillatorType = "square") =>
    notes.forEach((semitones, i) => tone(wave, hz(semitones), hz(semitones), each * 0.9, LEVEL, i * each));

  return {
    /** After each tick: the tick's happenings as sounds, and the tune's next note once he has walked far enough. */
    stepped(game: PayDirt) {
      const p = game.prospector, moved = Math.abs(p.x - lastX) + Math.abs(p.y - lastY);
      lastX = p.x; lastY = p.y;
      if (game.phase === "PLAY" && moved > 0 && moved < 8 && (steps += moved) >= 8) {
        steps = 0;
        tone("square", hz(TUNE[note % TUNE.length]! - 12), hz(TUNE[note % TUNE.length]! - 12), 0.09, LEVEL * (p.digging ? 0.8 : 0.55));
        note++;
      }
      const happened = game.happened;
      if (!happened) return;
      if (happened & HAP.ore) run([12, 19], 0.05);
      if (happened & HAP.cable) tone("square", 900, 300, 0.08);
      if (happened & HAP.pump) tone("square", 220 * 2 ** ((game.enemies.find(enemy => enemy.state === "CHARGED" && enemy.ticks === 0)?.charge ?? 1) / 4), 660, 0.09);
      if (happened & HAP.pop) { noise(0.18, LEVEL * 1.4, 2400); tone("square", 880, 110, 0.2); }
      if (happened & HAP.wobble) tone("triangle", 110, 90, 0.4, LEVEL * 1.5);
      if (happened & HAP.crush) tone("square", 300, 60, 0.25);
      if (happened & HAP.shatter) noise(0.35);
      if (happened & HAP.lift) run([7, 12, 16, 19], 0.06);
      if (happened & HAP.deliver) run([12, 16, 19, 24, 19, 24, 28], 0.09);
      if (happened & HAP.lost) { tone("square", 600, 80, 0.7); noise(0.3, LEVEL, 600); }
      if (happened & HAP.flame) noise(0.5, LEVEL * 1.2, 1800);
      if (happened & HAP.ghost) tone("triangle", 200, 500, 0.3);
      if (happened & HAP.flee) run([14, 11, 7, 4], 0.07, "triangle");
      if (happened & HAP.ready) run([0, 4, 7, 12], 0.1);
      if (happened & HAP.over) run([7, 4, 0, -5, -12], 0.16, "triangle");
    },
    /** A coin dropped: a run begins. */
    coin: () => run([24, 31], 0.07),
    /** The prize named: a rising run for credits, a longer one for a keepsake, and a fanfare for the ship paint. */
    prize: (kind: "CREDITS" | "ITEM" | "RARE") => run(kind === "CREDITS" ? [12, 19, 24] : kind === "ITEM" ? [12, 16, 19, 24, 28] : [12, 16, 19, 24, 19, 24, 28, 31, 36], 0.08),
  };
}
