// Cuts the microphone into phrases. Each phrase leaves as 16 kHz mono PCM.
class Phrases extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = []; this.before = []; this.phrase = null;
    this.floor = 0.004; this.loud = 0; this.quiet = 0; this.pos = 0;
  }
  process([input]) {
    const samples = input[0];
    if (!samples) return true;
    const ratio = sampleRate / 16000;
    for (; this.pos < samples.length; this.pos += ratio) {
      const i = Math.floor(this.pos), next = samples[Math.min(i + 1, samples.length - 1)];
      this.block.push(samples[i] + (next - samples[i]) * (this.pos - i));
    }
    this.pos -= samples.length;
    while (this.block.length >= 320) this.frame(this.block.splice(0, 320));
    return true;
  }
  frame(f) {
    const rms = Math.sqrt(f.reduce((a, v) => a + v * v, 0) / f.length);
    const speech = rms > Math.max(0.01, this.floor * 3);
    if (!speech) this.floor = this.floor * 0.98 + rms * 0.02;
    this.loud = speech ? this.loud + 1 : 0;
    this.quiet = speech ? 0 : this.quiet + 1;
    if (!this.phrase) {
      this.before.push(f);
      if (this.before.length > 20) this.before.shift();
      if (this.loud < 4) return;
      this.phrase = this.before; this.before = [];
      this.port.postMessage({ speaking: true });
    } else this.phrase.push(f);
    if (this.quiet < 35 && this.phrase.length < 1250) return;
    const flat = this.phrase.flat();
    this.phrase = null; this.loud = 0;
    const pcm = Int16Array.from(flat, (v) => Math.max(-1, Math.min(1, v)) * 32767);
    this.port.postMessage({ speaking: false, pcm }, [pcm.buffer]);
  }
}
registerProcessor("phrases", Phrases);
