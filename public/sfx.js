// Scene transition cues. Bells and chimes are synthesized with the Web Audio API.
// The wolf howl is a field recording served from this origin as /sfx/wolf-howl.mp3,
// so nothing is fetched from outside and the strict CSP still holds.

const STORAGE_KEY = 'tsukimachi-sfx';

export const CUE_LIST = [
  ['dawn', '朝（夜明け）'],
  ['discussion', '自由討論'],
  ['declaration', 'CO・結果報告'],
  ['dusk', '夕方（投票）'],
  ['wolfHowl', '夜（オオカミの遠吠え）'],
  ['runoff', '決選・弁明'],
  ['judgment', '追加行動'],
  ['ended', '決着'],
];

// 録音した音で鳴らす効果音。[合図, /sfx/ に置いたファイル名（.mp3 を除く）]
export const SAMPLE_FILES = { wolfHowl: 'wolf-howl' };
// 読み込みがこれより遅れた音は鳴らさない（後に続く案内の声に重なるため）。
const SAMPLE_WAIT_MS = 1500;

/**
 * Pure transition detector: returns the cue id to play when transitioning
 * from `previous` state to `next` state, or `null` if no sound should play.
 */
export function sceneCue(previous, next) {
  if (!previous || !next || previous.code !== next.code) return null;
  const samePhase = previous.phase === next.phase;
  if (samePhase) {
    if (next.phase === 'vote' && !previous.runoff && next.runoff) return 'runoff';
    if ((next.phase === 'appeal' || next.phase === 'defense') &&
        previous.appealQueue?.[0] !== next.appealQueue?.[0] &&
        next.appealQueue?.length) {
      return 'turn';
    }
    return null;
  }
  switch (next.phase) {
    case 'night':
      return previous.phase === 'opening' && next.day === 0 ? null : 'wolfHowl';
    case 'opening':
      return 'wolfHowl';
    case 'vote':
      return next.runoff ? 'runoff' : 'dusk';
    case 'defense':
      return 'runoff';
    case 'appeal':
      return 'dawn';
    case 'day':
      if (previous.phase === 'appeal') return 'discussion';
      if (previous.phase === 'judgment' && previous.day === next.day) return 'discussion';
      return 'dawn';
    case 'judgment':
      return 'judgment';
    case 'ended':
      return next.winner === '全滅' ? 'endedDraw' : 'ended';
    case 'lobby':
      return 'lobby';
    default:
      return null;
  }
}

function loadEnabled() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === null ? true : saved !== 'off';
  } catch {
    return true;
  }
}

function saveEnabled(enabled) {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {}
}

function seededNoise(length, seed = 1337) {
  const data = new Float32Array(length);
  let s = seed >>> 0;
  for (let i = 0; i < length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[i] = (s / 2147483648) - 1;
  }
  return data;
}

// Create a smooth, woody mountain-valley reverb impulse response.
function buildForestImpulse(ctx, seconds = 1.65) {
  const rate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buffer = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const raw = seededNoise(length, 9101 + ch * 7919);
    const out = buffer.getChannelData(ch);
    let lp = 0;
    const alpha = 0.16; // soft lowpass for distant pine forest reflection
    for (let i = 0; i < length; i++) {
      const t = i / length;
      lp += alpha * (raw[i] - lp);
      const decay = Math.pow(1 - t, 2.75) * Math.exp(-t * 2.2);
      const preDelay = i < rate * 0.025 ? i / (rate * 0.025) : 1;
      out[i] = lp * decay * preDelay * 0.85;
    }
  }
  return buffer;
}

async function fetchSample(name) {
  const response = await fetch('/sfx/' + name + '.mp3');
  if (!response.ok) throw Error('sample unavailable');
  return response.arrayBuffer();
}

function decode(ctx, bytes) {
  // Older Safari only supports the callback form.
  return new Promise((resolve, reject) => {
    const pending = ctx.decodeAudioData(bytes, resolve, reject);
    if (pending?.then) pending.then(resolve, reject);
  });
}

// Resonant bell partial helper for dawn / dusk / runoff / finale cues.
function bellStrike(ctx, dest, start, freq, duration, volume, ratios = [1, 2.0, 2.756, 4.07]) {
  const amps = [1, 0.42, 0.22, 0.10];
  ratios.forEach((ratio, idx) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * ratio, start);
    const decay = duration / (1 + idx * 0.55);
    const peak = volume * (amps[idx] ?? 0.08);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(peak, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + decay);
    osc.connect(g);
    g.connect(dest);
    osc.start(start);
    osc.stop(start + decay + 0.04);
  });
}

// Delicate morning bird chirp for dawn cue.
function birdChirp(ctx, dest, start, baseFreq, volume) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(baseFreq, start);
  osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.38, start + 0.055);
  osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.12, start + 0.11);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.linearRampToValueAtTime(volume, start + 0.018);
  g.gain.exponentialRampToValueAtTime(0.0001, start + 0.13);
  osc.connect(g);
  g.connect(dest);
  osc.start(start);
  osc.stop(start + 0.15);
}

export class SoundEffects {
  /**
   * @param load returns the encoded bytes of one recorded sample (a name from SAMPLE_FILES).
   */
  constructor(AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext, { load = fetchSample } = {}) {
    this.AudioCtx = AudioCtx;
    this.load = load;
    this.enabled = loadEnabled();
    this.context = null;
    this.reverb = null;
    this.masterGain = null;
    this.wetGain = null;
    this.dryGain = null;
    this.cueBus = null;
    this.sampleGain = null;
    this.samples = new Map();
    this.playing = new Set();
  }

  isEnabled() {
    return this.enabled;
  }

  setEnabled(value) {
    this.enabled = !!value;
    saveEnabled(this.enabled);
    if (this.masterGain && this.context) {
      const target = this.enabled ? 0.42 : 0;
      if (this.masterGain.gain.setTargetAtTime) {
        this.masterGain.gain.setTargetAtTime(target, this.context.currentTime, 0.015);
      } else {
        this.masterGain.gain.setValueAtTime(target, this.context.currentTime);
      }
    }
  }

  ensureContext() {
    if (!this.AudioCtx) return null;
    if (!this.context) {
      const ctx = new this.AudioCtx();
      this.context = ctx;
      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.enabled ? 0.42 : 0;
      this.masterGain.connect(ctx.destination);

      this.dryGain = ctx.createGain();
      this.dryGain.gain.value = 0.78;
      this.dryGain.connect(this.masterGain);

      this.wetGain = ctx.createGain();
      this.wetGain.gain.value = 0.44;
      if (ctx.createConvolver) {
        this.reverb = ctx.createConvolver();
        this.reverb.buffer = buildForestImpulse(ctx, 1.65);
        this.wetGain.connect(this.reverb);
        this.reverb.connect(this.masterGain);
      } else {
        this.wetGain.connect(this.masterGain);
      }

      this.cueBus = ctx.createGain();
      this.cueBus.gain.value = 1;
      this.cueBus.connect(this.dryGain);
      this.cueBus.connect(this.wetGain);

      // 録音はその場の響きを含んでいるので、残響を足さずにそのまま流す。
      // ファイルは -16 LUFS にそろえてあり、鐘と同じくらいの大きさ（案内の声より少し小さめ）になる。
      this.sampleGain = ctx.createGain();
      this.sampleGain.gain.value = 0.9;
      this.sampleGain.connect(this.masterGain);
    }
    return this.context;
  }

  // The decoded recording for a cue, fetched once. A failed fetch is retried on the next request.
  sample(cue) {
    if (!this.samples.has(cue)) {
      const ctx = this.context;
      const ready = Promise.resolve()
        .then(() => this.load(SAMPLE_FILES[cue]))
        .then(bytes => decode(ctx, bytes))
        .catch(() => {
          if (this.samples.get(cue) === ready) this.samples.delete(cue);
          return null;
        });
      this.samples.set(cue, ready);
    }
    return this.samples.get(cue);
  }

  // 鳴っている途中の録音を短く絞って止める（次の場面の音に重ねない）。
  stopSamples(ctx) {
    for (const { source, gain } of this.playing) {
      try {
        gain.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
        source.stop(ctx.currentTime + 0.25);
      } catch {}
    }
    this.playing.clear();
  }

  playSample(ctx, cue) {
    const requested = Date.now();
    this.sample(cue).then(buffer => {
      if (!buffer || Date.now() - requested > SAMPLE_WAIT_MS || ctx.state !== 'running') return;
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      const entry = { source, gain };
      source.buffer = buffer;
      source.connect(gain);
      gain.connect(this.sampleGain);
      source.onended = () => this.playing.delete(entry);
      source.start(ctx.currentTime + 0.02);
      this.playing.add(entry);
    }).catch(() => {});
  }

  // Call from a user gesture: browsers only start audio after one, and the recordings are fetched
  // here so that the first howl of a game is not late.
  unlock({preload = true} = {}) {
    if (!this.enabled) return;
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      if (preload) for (const cue of Object.keys(SAMPLE_FILES)) this.sample(cue);
    } catch {}
  }

  play(cue, { force = false } = {}) {
    if (!cue || (!this.enabled && !force)) return false;
    let ctx;
    try {
      ctx = this.ensureContext();
    } catch {
      return false;
    }
    if (!ctx) return false;
    if (this.masterGain) {
      this.masterGain.gain.setValueAtTime(this.enabled || force ? 0.42 : 0, ctx.currentTime);
    }
    if (ctx.state === 'suspended') {
      const requestedAt = Date.now();
      ctx.resume().then(() => {
        if (Date.now() - requestedAt < 400 && ctx.state === 'running' && (this.enabled || force)) {
          this.schedule(ctx, cue);
        }
      }).catch(() => {});
      return true;
    }
    if (ctx.state !== 'running') return false;
    this.schedule(ctx, cue);
    return true;
  }

  schedule(ctx, cue) {
    const now = ctx.currentTime + 0.02;
    const bus = this.cueBus;
    if (cue !== 'declaration') this.stopSamples(ctx);

    switch (cue) {
      case 'declaration':
        bellStrike(ctx, bus, now, 880, 0.14, 0.19, [1, 2]);
        bellStrike(ctx, bus, now + 0.09, 1174.66, 0.27, 0.17, [1, 2]);
        break;
      case 'wolfHowl':
        // 本物のオオカミの遠吠え（一匹が鳴き、遠くで群れが応える）。
        this.playSample(ctx, cue);
        break;

      case 'dawn': {
        // Crisp morning village bell + delicate birdsong
        bellStrike(ctx, bus, now, 587.33, 1.5, 0.34, [1, 2.0, 3.0]); // D5
        bellStrike(ctx, bus, now + 0.18, 880.0, 1.7, 0.28, [1, 2.0, 3.0]); // A5
        bellStrike(ctx, bus, now + 0.38, 1174.66, 1.9, 0.22, [1, 2.0]); // D6
        birdChirp(ctx, bus, now + 0.56, 2550, 0.085);
        birdChirp(ctx, bus, now + 0.72, 2950, 0.075);
        birdChirp(ctx, bus, now + 0.90, 2720, 0.065);
        break;
      }

      case 'discussion': {
        // Bright two-note wooden chime when free discussion starts
        bellStrike(ctx, bus, now, 659.25, 0.65, 0.30, [1, 2.0]); // E5
        bellStrike(ctx, bus, now + 0.14, 987.77, 0.95, 0.28, [1, 2.0]); // B5
        break;
      }

      case 'turn': {
        // Brief, polite single chime when appeal/defense speaker rotates
        bellStrike(ctx, bus, now, 783.99, 0.42, 0.24, [1, 2.0]); // G5
        break;
      }

      case 'dusk': {
        // Warm sunset evening bell (夕方の鐘)
        bellStrike(ctx, bus, now, 293.66, 2.1, 0.46, [1, 1.98, 2.756, 4.07]); // D4
        bellStrike(ctx, bus, now + 0.58, 220.0, 2.2, 0.38, [1, 1.99, 2.756, 4.07]); // A3
        break;
      }

      case 'runoff': {
        // Tense double strike for tie / defense / runoff vote
        bellStrike(ctx, bus, now, 329.63, 0.95, 0.42, [1, 2.12, 3.18]); // E4
        bellStrike(ctx, bus, now + 0.26, 311.13, 1.35, 0.44, [1, 2.12, 3.18]); // D#4
        break;
      }

      case 'judgment': {
        // Hushed mysterious low chime for delayed death/minion choice
        bellStrike(ctx, bus, now, 246.94, 1.6, 0.36, [1, 1.5, 2.42]); // B3
        bellStrike(ctx, bus, now + 0.22, 369.99, 1.5, 0.22, [1, 2.0]); // F#4
        break;
      }

      case 'ended': {
        // Warm village cadence on match victory
        const notes = [293.66, 440.0, 587.33, 739.99, 880.0]; // D major 9th spread
        notes.forEach((f, i) => bellStrike(ctx, bus, now + i * 0.13, f, 1.9 - i * 0.1, 0.28, [1, 2.0]));
        break;
      }

      case 'endedDraw': {
        // Quiet minor closing chord when the village is wiped out
        const notes = [293.66, 349.23, 440.0, 523.25]; // Dm7
        notes.forEach((f, i) => bellStrike(ctx, bus, now + i * 0.16, f, 2.0, 0.26, [1, 2.0]));
        break;
      }

      case 'lobby': {
        // Gentle ascending chime returning to waiting room
        bellStrike(ctx, bus, now, 523.25, 0.7, 0.24, [1, 2.0]); // C5
        bellStrike(ctx, bus, now + 0.14, 659.25, 0.9, 0.22, [1, 2.0]); // E5
        break;
      }
    }
  }
}
