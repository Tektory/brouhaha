// Google Meet mixes the voices on a few tracks. Two clues tell who is speaking: an audio
// identifier, often absent, and the tile that moves. The former is matched to a tile over time.
const LEARNING = 5; // snapshots before trusting an audio identifier
const MEMORY = 60 * 1000; // ms, more than the maximum duration of a chunk

/** Key that gathers more than half of the votes, otherwise null */
function majority(votes) {
  let total = 0;
  let best = null;
  for (const [key, n] of votes) {
    total += n;
    if (!best || n > best[1]) best = [key, n];
  }
  return best && best[1] > total / 2 ? best[0] : null;
}
const add = (votes, key, n) => votes.set(key, (votes.get(key) ?? 0) + n);

export class Speakers {
  constructor() {
    this.snapshots = [];
    this.sources = new Map(); // audio identifier -> { n, votes }
  }

  /**
   * Snapshot of a track where someone is speaking.
   * tiles: participants whose tile moves; leave empty if several tracks are active
   */
  record({ track, instant, source, tiles }) {
    this.snapshots = this.snapshots.filter((r) => instant - r.instant < MEMORY);
    this.snapshots.push({ track, instant, source, tiles });
    if (source == null || !tiles.length) return;
    if (!this.sources.has(source)) this.sources.set(source, { n: 0, votes: new Map() });
    const s = this.sources.get(source);
    s.n++;
    for (const t of tiles) add(s.votes, t, 1 / tiles.length);
  }

  /** Participant speaking on the track during the interval, or null when in doubt */
  who(track, start, end) {
    const votes = new Map();
    for (const r of this.snapshots) {
      if (r.track !== track || r.instant < start || r.instant > end) continue;
      const s = this.sources.get(r.source);
      const known = s && s.n >= LEARNING ? majority(s.votes) : null;
      if (known) add(votes, known, 1);
      else for (const t of r.tiles) add(votes, t, 1 / r.tiles.length);
    }
    return majority(votes);
  }
}
