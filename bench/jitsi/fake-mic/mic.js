// Bench: replaces a simulated participant's microphone with their lines, played at the planned time.
// Active only if the URL carries ?bench=<voice>&server=<bench address>.
(() => {
  const params = new URLSearchParams(location.search);
  const voice = params.get("bench");
  const server = params.get("server");
  if (!voice || !server) return;

  const ctx = new AudioContext();
  const output = ctx.createMediaStreamDestination();
  const load = async (url) => (await fetch(url)).json();
  const ready = load(`${server}/plan.json`).then(async (plan) => {
    const mine = plan.filter((l) => l.voice === voice);
    for (const l of mine) {
      const bytes = await (await fetch(`${server}/wav/${l.i}.wav`)).arrayBuffer();
      l.buffer = await ctx.decodeAudioData(bytes);
    }
    return mine;
  });

  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const stream = await original(constraints);
    if (!constraints?.audio) return stream;
    for (const track of stream.getAudioTracks()) {
      stream.removeTrack(track);
      track.stop();
    }
    stream.addTrack(output.stream.getAudioTracks()[0].clone());
    return stream;
  };

  /** Number of lines loaded */
  window.__benchReady = () => ready.then((l) => l.length);
  /** Schedules the lines; start: zero time of the plan, in ms since 1970 */
  window.__benchStart = async (start) => {
    const lines = await ready;
    await ctx.resume();
    const zero = ctx.currentTime + (start - Date.now()) / 1000;
    for (const l of lines) {
      const source = ctx.createBufferSource();
      source.buffer = l.buffer;
      source.connect(output);
      source.start(zero + l.start);
    }
    return lines.length;
  };
})();
