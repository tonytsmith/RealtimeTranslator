const sampleRate = 24000;
const frameMs = 40;

export function wav(frames) {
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
      view.setInt16(offset, Math.min(32767, Math.max(-32768, frame[i] * 32768)), true);
      offset += 2;
    }
  }
  return new Blob([bytes], { type: "audio/wav" });
}

function quiet(frame) {
  let power = 0;
  for (const sample of frame) power += sample * sample;
  return power / frame.length < 0.003 ** 2;
}

// Use a sample clock. Pauses near the end make better cuts than mid-word
// boundaries. Carry every remaining frame into the next block exactly once.
export class Blocks {
  frames = [];
  draft = "";
  constructor(seconds) {
    this.target = this.next = seconds;
  }
  get elapsed() { return this.frames.length * frameMs / 1000; }

  push(frame) {
    this.frames.push(frame);
    if (this.elapsed < this.target) return;
    const end = this.frames.length;
    let run = 0;
    for (let i = end - 1; i >= end - 30; i--) {
      run = quiet(this.frames[i]) ? run + 1 : 0;
      if (run >= 5) return this.take(i + 3);
    }
    return this.take(end);
  }

  take(count = this.frames.length) {
    const frames = this.frames.splice(0, count);
    const seconds = this.target;
    const draft = this.draft.trim();
    this.target = this.next;
    this.draft = "";
    if (!frames.length || (frames.every(quiet) && !draft)) return;
    return { file: wav(frames), seconds, duration: count * frameMs / 1000, draft };
  }
}
