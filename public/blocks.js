const sampleRate = 24000;
const frameMs = 40;

export function wav(frames, gain = 1) {
  const size = frames.length * 960 * 2;
  const bytes = new ArrayBuffer(size + 44);
  const view = new DataView(bytes);
  const write = (at, word) => [...word].forEach((c, n) => view.setUint8(at + n, c.charCodeAt(0)));
  write(0, "RIFF");
  view.setUint32(4, size + 36, true);
  write(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, size, true);
  let offset = 44;
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i++) {
      view.setInt16(offset, Math.min(32767, Math.max(-32768, frame[i] * gain * 32768)), true);
      offset += 2;
    }
  }
  return new Blob([bytes], { type: "audio/wav" });
}

function level(frame) {
  let power = 0;
  for (const sample of frame) power += sample * sample;
  return Math.sqrt(power / frame.length);
}

// Use a sample clock. Pauses near the end make better cuts than mid-word
// boundaries. Carry every remaining frame into the next block exactly once.
export class Blocks {
  frames = [];
  levels = [];
  get currentLevel() { return this.levels.at(-1) || 0; }
  draft = "";
  constructor(seconds) {
    this.target = this.next = seconds;
  }
  get elapsed() { return this.frames.length * frameMs / 1000; }

  push(frame) {
    this.frames.push(frame);
    this.levels.push(level(frame));
    if (this.elapsed < this.target) return;
    const end = this.frames.length;
    const threshold = Math.min(0.003, Math.max(...this.levels) * 0.1);
    let run = 0;
    for (let i = end - 1; i >= end - 30; i--) {
      run = this.levels[i] <= threshold ? run + 1 : 0;
      if (run >= 5) return this.take(i + 3);
    }
    return this.take(end);
  }

  take(count = this.frames.length) {
    const frames = this.frames.splice(0, count);
    const strongest = Math.max(...this.levels.splice(0, count));
    const seconds = this.target;
    const draft = this.draft.trim();
    this.target = this.next;
    this.draft = "";
    if (!frames.length) return;
    const block = { seconds, duration: count * frameMs / 1000, draft };
    // A quiet conference room is still valid audio. Only suppress a completely
    // silent input. Bring up weak speech without clipping peaks or boosting loud audio.
    if (!strongest && !draft) return { ...block, silent: true };
    let gain = 1;
    if (strongest > 0 && strongest < 0.02) {
      let peak = 0;
      for (const frame of frames) for (const sample of frame) peak = Math.max(peak, Math.abs(sample));
      gain = Math.max(1, Math.min(48, 0.04 / strongest, 0.9 / peak));
    }
    return { ...block, file: wav(frames, gain) };
  }
}
