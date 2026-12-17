// Conversion to 16 kHz mono 16-bit WAV, with a low-pass filter (windowed sinc)
export const SAMPLE_RATE = 16000;
const HALF_WIDTH = 16; // zero crossings kept on each side

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

export function resample(input, sampleRate) {
  if (sampleRate === SAMPLE_RATE) return input;
  const d = gcd(sampleRate, SAMPLE_RATE);
  const step = sampleRate / d;
  const phases = SAMPLE_RATE / d;
  const cutoff = Math.min(1, SAMPLE_RATE / sampleRate) * 0.95;
  const radius = Math.ceil(HALF_WIDTH / cutoff);
  const kernels = [];
  const kernel = (phase) => {
    if (kernels[phase]) return kernels[phase];
    const k = new Float32Array(2 * radius + 1);
    let sum = 0;
    for (let j = -radius; j <= radius; j++) {
      const x = j - phase / phases;
      const window = Math.abs(x) < radius ? 0.5 + 0.5 * Math.cos((Math.PI * x) / radius) : 0;
      const v = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x);
      sum += k[j + radius] = v * window;
    }
    for (let j = 0; j < k.length; j++) k[j] /= sum;
    return (kernels[phase] = k);
  };
  const output = new Float32Array(Math.floor((input.length * phases) / step));
  for (let i = 0; i < output.length; i++) {
    const position = i * step;
    const center = Math.floor(position / phases);
    const k = kernel(position % phases);
    let s = 0;
    for (let j = 0; j < k.length; j++) s += k[j] * (input[center + j - radius] ?? 0);
    output[i] = s;
  }
  return output;
}

export function toWav(samples, sampleRate) {
  const sound = resample(samples, sampleRate);
  const view = new DataView(new ArrayBuffer(44 + sound.length * 2));
  const text = (p, s) => [...s].forEach((c, i) => view.setUint8(p + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + sound.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, sound.length * 2, true);
  for (let i = 0; i < sound.length; i++) {
    view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sound[i])) * 32767), true);
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}
