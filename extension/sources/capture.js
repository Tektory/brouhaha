// Audio processor: sends the sound in blocks of about 20 ms
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.blocks = [];
    this.size = 0;
  }
  process([input]) {
    // Track with no sound received (Jitsi sends nothing when one is silent): it is silence, to be sent
    // as such so that the splitter sees the pauses
    const sound = input[0] ?? new Float32Array(128);
    this.blocks.push(input[0] ? sound.slice() : sound);
    this.size += sound.length;
    if (this.size >= sampleRate / 50) {
      const block = new Float32Array(this.size);
      let position = 0;
      for (const b of this.blocks) {
        block.set(b, position);
        position += b.length;
      }
      this.port.postMessage(block, [block.buffer]);
      this.blocks = [];
      this.size = 0;
    }
    return true;
  }
}
registerProcessor("capture", Capture);
