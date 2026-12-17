// Splits a participant's audio into speech turns, on silences.
const BEFORE = 0.3; // s kept before the first voice
const END_SILENCE = 0.7; // s of silence that end a chunk
const MIN_VOICE = 0.15; // s of voice: below that, it is noise
const MAX_DURATION = 28; // s
const CUT_SEARCH = 4; // s: area where to look for a dip when the maximum duration is reached
const MIN_LEVEL = 0.006;

export class Splitter {
  /** onChunk({ start, end, samples }); start and end in milliseconds */
  constructor(sampleRate, onChunk) {
    this.sampleRate = sampleRate;
    this.onChunk = onChunk;
    this.noise = 0.002;
    this.blocks = [];
    this.active = false;
    this.voice = 0;
    this.silence = 0;
  }

  /** block: Float32Array of about 20 ms; now: end time of the block, in ms */
  add(block, now) {
    let energy = 0;
    for (const x of block) energy += x * x;
    const level = Math.sqrt(energy / block.length);
    const duration = block.length / this.sampleRate;
    const voice = level > Math.max(MIN_LEVEL, this.noise * 3);
    if (!voice) this.noise = this.noise * 0.98 + level * 0.02;
    this.blocks.push({ block, level, duration, voice, end: now });

    if (!this.active) {
      if (voice) {
        this.active = true;
        this.voice = duration;
        this.silence = 0;
      } else {
        while (this.#duration() > BEFORE) this.blocks.shift();
      }
      return;
    }
    if (voice) {
      this.voice += duration;
      this.silence = 0;
    } else {
      this.silence += duration;
    }
    if (this.silence >= END_SILENCE) this.end();
    else if (this.#duration() >= MAX_DURATION) this.#cut();
  }

  /** Emits the chunk in progress, if it contains voice */
  end() {
    const { blocks, voice, active } = this;
    this.blocks = [];
    this.active = false;
    if (active && voice >= MIN_VOICE) this.#emit(blocks);
  }

  #duration() {
    return this.blocks.reduce((s, b) => s + b.duration, 0);
  }

  // Nobody pauses: cut at the quietest moment of the last seconds
  #cut() {
    let i = this.blocks.length - 1;
    let dip = i;
    for (let d = 0; i > 0 && d < CUT_SEARCH; i--) {
      d += this.blocks[i].duration;
      if (this.blocks[i].level < this.blocks[dip].level) dip = i;
    }
    const rest = this.blocks.slice(dip + 1);
    this.#emit(this.blocks.slice(0, dip + 1));
    this.blocks = rest;
    this.voice = rest.reduce((s, b) => s + (b.voice ? b.duration : 0), 0);
    this.silence = 0;
  }

  #emit(blocks) {
    const samples = new Float32Array(blocks.reduce((s, b) => s + b.block.length, 0));
    let position = 0;
    for (const { block } of blocks) {
      samples.set(block, position);
      position += block.length;
    }
    this.onChunk({
      start: blocks[0].end - blocks[0].duration * 1000,
      end: blocks.at(-1).end,
      samples,
    });
  }
}
