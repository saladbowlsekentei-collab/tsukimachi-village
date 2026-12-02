// Scene transition cues and synthesized sound effects using Web Audio API.
// Zero external assets or network requests; works under strict CSP.

const STORAGE_KEY = 'tsukimachi-sfx';

export const CUE_LIST = [
  ['dawn', '朝（夜明け）'],
  ['discussion', '自由討論'],
  ['dusk', '夕方（投票）'],
  ['wolfHowl', '夜（オオカミの遠吠え）'],
  ['runoff', '決選・弁明'],
  ['judgment', '追加行動'],
  ['ended', '決着'],
];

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

// Glottal-like harmonic wave for organic vocal synthesis (wolf howl).
function createWolfWave(ctx) {
  const harmonics = 14;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  const amps = [0, 1.0, 0.62, 0.42, 0.27, 0.17, 0.11, 0.07, 0.045, 0.03, 0.02, 0.015, 0.011, 0.008, 0.006];
  for (let i = 1; i <= harmonics; i++) {
    imag[i] = amps[i];
    real[i] = (i % 2 === 0 ? -1 : 1) * amps[i] * 0.08;
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function createNoiseBuffer(ctx, seconds = 3.0) {
  const rate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buffer = ctx.createBuffer(1, length, rate);
  buffer.getChannelData(0).set(seededNoise(length, 4242));
  return buffer;
}

// Schedule one vocalized wolf howl ("ア・オ・ー・ン") through moving vowel formants.
function renderHowlVoice(ctx, dest, wave, noiseBuf, start, opts) {
  const {
    pitchScale = 1,
    duration = 2.65,
    gain = 0.72,
    brightness = 1,
    vibratoRate = 5.1,
    vibratoDepth = 10.5,
  } = opts;
  const end = start + duration;
  const d = duration;

  const voiceGain = ctx.createGain();
  voiceGain.gain.setValueAtTime(0.0001, start);
  voiceGain.gain.linearRampToValueAtTime(gain * 0.34, start + d * 0.06);
  voiceGain.gain.linearRampToValueAtTime(gain * 0.94, start + d * 0.22);
  voiceGain.gain.linearRampToValueAtTime(gain * 0.98, start + d * 0.34);
  voiceGain.gain.linearRampToValueAtTime(gain * 0.84, start + d * 0.62);
  voiceGain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * 0.28), start + d * 0.84);
  voiceGain.gain.exponentialRampToValueAtTime(0.0001, end);
  voiceGain.connect(dest);

  // Two slightly detuned glottal oscillators for natural throat richness.
  const oscMain = ctx.createOscillator();
  const oscBody = ctx.createOscillator();
  if (wave && oscMain.setPeriodicWave) {
    oscMain.setPeriodicWave(wave);
    oscBody.setPeriodicWave(wave);
  } else {
    oscMain.type = 'sawtooth';
    oscBody.type = 'triangle';
  }

  const shapePitch = (param, mult) => {
    const s = pitchScale * mult;
    // "ア" (low chest onset) -> "オ" (upward scoop to peak) -> "ー" (sustain) -> "ン" (gentle fall)
    param.setValueAtTime(210 * s, start);
    param.exponentialRampToValueAtTime(305 * s, start + d * 0.06);
    param.exponentialRampToValueAtTime(495 * s, start + d * 0.15);
    param.exponentialRampToValueAtTime(518 * s, start + d * 0.24);
    param.linearRampToValueAtTime(496 * s, start + d * 0.56);
    param.exponentialRampToValueAtTime(442 * s, start + d * 0.72);
    param.exponentialRampToValueAtTime(320 * s, start + d * 0.88);
    param.exponentialRampToValueAtTime(235 * s, end);
  };
  shapePitch(oscMain.frequency, 1.0);
  shapePitch(oscBody.frequency, 0.9955);

  // Organic vibrato fading in during the sustained "オー"
  const vib = ctx.createOscillator();
  const vibGain = ctx.createGain();
  vib.type = 'sine';
  vib.frequency.setValueAtTime(vibratoRate, start);
  vib.frequency.linearRampToValueAtTime(vibratoRate * 0.86, end);
  vibGain.gain.setValueAtTime(0.001, start);
  vibGain.gain.linearRampToValueAtTime(vibratoDepth * pitchScale, start + d * 0.26);
  vibGain.gain.linearRampToValueAtTime(vibratoDepth * 0.75 * pitchScale, start + d * 0.74);
  vibGain.gain.linearRampToValueAtTime(1.5, end);
  vib.connect(vibGain);
  vibGain.connect(oscMain.frequency);
  vibGain.connect(oscBody.frequency);

  const sourceBus = ctx.createGain();
  const mainGain = ctx.createGain();
  const bodyGain = ctx.createGain();
  mainGain.gain.value = 0.82;
  bodyGain.gain.value = 0.26;
  oscMain.connect(mainGain);
  oscBody.connect(bodyGain);
  mainGain.connect(sourceBus);
  bodyGain.connect(sourceBus);

  // Parallel vowel-tract formant filters sweeping "a" -> "o" -> "oo" ("ア" -> "オ" -> "ウー")
  const formants = [
    { q: 3.8, g: 1.05, f0: 700, f1: 500, f2: 465, f3: 335 },
    { q: 4.8, g: 0.60 * brightness, f0: 1200, f1: 960, f2: 880, f3: 620 },
    { q: 6.0, g: 0.20 * brightness, f0: 2380, f1: 2180, f2: 2000, f3: 1650 },
  ];
  for (const fm of formants) {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = fm.q;
    bp.frequency.setValueAtTime(fm.f0 * pitchScale, start);
    bp.frequency.exponentialRampToValueAtTime(fm.f1 * pitchScale, start + d * 0.16);
    bp.frequency.exponentialRampToValueAtTime(fm.f2 * pitchScale, start + d * 0.62);
    bp.frequency.exponentialRampToValueAtTime(fm.f3 * pitchScale, end);
    const fg = ctx.createGain();
    fg.gain.value = fm.g;
    sourceBus.connect(bp);
    bp.connect(fg);
    fg.connect(voiceGain);
  }

  // Warm fundamental body lowpass so the howl stays full, not thin or nasal.
  const warmth = ctx.createBiquadFilter();
  warmth.type = 'lowpass';
  warmth.frequency.setValueAtTime(620 * pitchScale * brightness, start);
  warmth.Q.value = 0.8;
  const warmthGain = ctx.createGain();
  warmthGain.gain.value = 0.30;
  sourceBus.connect(warmth);
  warmth.connect(warmthGain);
  warmthGain.connect(voiceGain);

  // Breathy throat air noise layered subtly into the attack and sustain.
  if (noiseBuf) {
    const breath = ctx.createBufferSource();
    breath.buffer = noiseBuf;
    const breathFilter = ctx.createBiquadFilter();
    breathFilter.type = 'bandpass';
    breathFilter.Q.value = 2.4;
    breathFilter.frequency.setValueAtTime(980 * pitchScale, start);
    breathFilter.frequency.exponentialRampToValueAtTime(720 * pitchScale, start + d * 0.45);
    breathFilter.frequency.exponentialRampToValueAtTime(480 * pitchScale, end);
    const breathGain = ctx.createGain();
    breathGain.gain.setValueAtTime(0.0001, start);
    breathGain.gain.linearRampToValueAtTime(gain * 0.11 * brightness, start + d * 0.08);
    breathGain.gain.linearRampToValueAtTime(gain * 0.055 * brightness, start + d * 0.45);
    breathGain.gain.exponentialRampToValueAtTime(0.0001, end);
    breath.connect(breathFilter);
    breathFilter.connect(breathGain);
    breathGain.connect(dest);
    breath.start(start);
    breath.stop(end + 0.05);
  }

  oscMain.start(start);
  oscBody.start(start);
  vib.start(start);
  oscMain.stop(end + 0.04);
  oscBody.stop(end + 0.04);
  vib.stop(end + 0.04);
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
  constructor(AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext) {
    this.AudioCtx = AudioCtx;
    this.enabled = loadEnabled();
    this.context = null;
    this.reverb = null;
    this.wolfWave = null;
    this.noiseBuffer = null;
    this.masterGain = null;
    this.wetGain = null;
    this.dryGain = null;
    this.cueBus = null;
    this.distantFilter = null;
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

      this.distantFilter = ctx.createBiquadFilter();
      this.distantFilter.type = 'lowpass';
      this.distantFilter.frequency.value = 880;
      this.distantFilter.connect(this.wetGain);

      this.wolfWave = ctx.createPeriodicWave ? createWolfWave(ctx) : null;
      this.noiseBuffer = createNoiseBuffer(ctx, 3.2);
    }
    return this.context;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      const ctx = this.ensureContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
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

    switch (cue) {
      case 'wolfHowl': {
        // Subtle night wind swell under the wolf howl
        if (this.noiseBuffer) {
          const wind = ctx.createBufferSource();
          wind.buffer = this.noiseBuffer;
          const lpf = ctx.createBiquadFilter();
          lpf.type = 'bandpass';
          lpf.Q.value = 1.6;
          lpf.frequency.setValueAtTime(210, now);
          lpf.frequency.linearRampToValueAtTime(340, now + 1.1);
          lpf.frequency.linearRampToValueAtTime(180, now + 3.0);
          const wg = ctx.createGain();
          wg.gain.setValueAtTime(0.0001, now);
          wg.gain.linearRampToValueAtTime(0.08, now + 0.7);
          wg.gain.exponentialRampToValueAtTime(0.0001, now + 3.1);
          wind.connect(lpf);
          lpf.connect(wg);
          wg.connect(this.wetGain);
          wind.start(now);
          wind.stop(now + 3.15);
        }
        // Primary wolf howling "アオーン…"
        renderHowlVoice(ctx, bus, this.wolfWave, this.noiseBuffer, now + 0.04, {
          pitchScale: 1.0,
          duration: 2.65,
          gain: 0.76,
          brightness: 1.0,
          vibratoRate: 5.1,
          vibratoDepth: 11,
        });
        // Faint distant echo wolf across the valley
        renderHowlVoice(ctx, this.distantFilter, this.wolfWave, null, now + 0.72, {
          pitchScale: 0.84,
          duration: 2.15,
          gain: 0.16,
          brightness: 0.65,
          vibratoRate: 4.5,
          vibratoDepth: 7,
        });
        break;
      }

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
