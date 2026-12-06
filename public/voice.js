// Short spoken guidance for scene changes ("アピールタイムを始めます" and so on).
// The clips are recorded ahead of time and served from this origin as /voice/<id>.mp3.
// Nothing is synthesized while a village is running, so no key or outside service is involved,
// and a clip can never contain a participant's name.

const STORAGE_KEY = 'tsukimachi-voice';

// [id, 設定画面での呼び名, 読み上げる文]。文を変えたら scripts/voice-lines.mjs で音声を作り直す。
export const VOICE_LINES = [
  ['openingNight', '最初の夜', '最初の夜でございます。役職をご確認ください。'],
  ['start', 'ゲーム開始', 'ゲームを始めます。役職をご確認ください。'],
  ['dawnAppeal', '朝（アピールタイム）', '朝でございます。アピールタイムを始めます。'],
  ['dawnTalk', '朝（自由討論）', '朝でございます。話し合いをどうぞ。'],
  ['nextSpeaker', '発言の交代', '次の方、どうぞ。'],
  ['yourTurn', '自分の発言番', 'あなたの番でございます。'],
  ['discussion', '自由討論', '自由討論でございます。'],
  ['thirtySeconds', '残り30秒', '残り三十秒でございます。'],
  ['vote', '投票', '投票の時間でございます。'],
  ['tie', '同票・弁明', '同票でございます。弁明をどうぞ。'],
  ['runoff', '決選投票', '決選投票でございます。'],
  ['night', '夜', '夜でございます。行動をお選びください。'],
  ['wait', '追加行動', '少々お待ちください。'],
  ['ended', '決着', '決着でございます。お疲れさまでした。'],
];

// 効果音が鳴った時に、声を何秒あとから始めるか（鐘や遠吠えに声を重ねない）。
// 遠吠えの録音は 5.1 秒で、3.6 秒から小さくなっていく。声はその消え際に始める。
export const AFTER_CUE = {
  wolfHowl: 4.3, dawn: 1.5, dusk: 1.7, runoff: 1.2, discussion: 0.8, turn: 0.45,
  judgment: 1.1, ended: 1.7, endedDraw: 1.9, lobby: 0,
};

const speaking = phase => phase === 'appeal' || phase === 'defense';
const head = state => (speaking(state.phase) ? state.appealQueue?.[0] ?? null : null);

/**
 * The scene a seat was last shown, ignoring the short pause for extra choices (judgment).
 * voiceLines uses it to stay quiet when the same scene simply resumes after that pause.
 */
export function rememberScene(scene, state) {
  if (!state) return null;
  if (state.phase === 'judgment') return scene?.code === state.code ? scene : null;
  return { code: state.code, phase: state.phase, day: state.day, runoff: !!state.runoff, speaker: head(state) };
}

/**
 * Pure transition detector: the clip ids to speak, in order, when a seat's view moves
 * from `previous` to `next`. `scene` is the value rememberScene kept before this update.
 */
export function voiceLines(previous, next, scene = null) {
  if (!previous || !next || previous.code !== next.code) return [];
  const mine = () => (head(next) != null && head(next) === next.me ? ['yourTurn'] : []);
  const turn = () => (head(next) == null ? [] : head(next) === next.me ? ['yourTurn'] : ['nextSpeaker']);
  if (previous.phase === next.phase) {
    if (next.phase === 'vote' && !previous.runoff && next.runoff) return ['runoff'];
    if (speaking(next.phase) && head(previous) !== head(next)) return turn();
    return [];
  }
  let from = previous;
  if (previous.phase === 'judgment' && scene?.code === next.code) {
    // 追加行動の待ち時間から、案内済みの場面へ戻っただけなら繰り返さない。
    if (scene.phase === next.phase && scene.day === next.day && scene.runoff === !!next.runoff) {
      return speaking(next.phase) && scene.speaker !== head(next) ? turn() : [];
    }
    from = scene;
  }
  const opened = from.phase === 'lobby' ? ['start'] : [];
  switch (next.phase) {
    case 'opening':
      return ['openingNight'];
    case 'appeal':
      return [...opened, 'dawnAppeal', ...mine()];
    case 'day':
      if (opened.length) return [...opened, 'dawnTalk'];
      return [next.day > from.day ? 'dawnTalk' : 'discussion'];
    case 'vote':
      return [next.runoff ? 'runoff' : 'vote'];
    case 'defense':
      return ['tie', ...mine()];
    case 'night':
      return next.day === 0 && from.phase === 'lobby' ? ['openingNight'] : ['night'];
    case 'judgment':
      // 道連れや眷属を選ぶ本人には「お待ちください」と言わない。
      return next.powers?.length ? [] : ['wait'];
    case 'ended':
      return ['ended'];
    default:
      return [];
  }
}

/**
 * True once when free discussion enters its last 30 seconds. `warnedDeadline` is the deadline
 * already announced; a host extension changes the deadline and re-arms the warning.
 * Joining or resuming with less than 20 seconds left stays quiet so it cannot run into the vote.
 */
export function discussionWarning(state, remainingMs, warnedDeadline) {
  return !!state && state.phase === 'day' && !!state.deadline && state.deadline !== warnedDeadline &&
    remainingMs <= 30_000 && remainingMs > 20_000;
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

async function fetchClip(id) {
  const response = await fetch('/voice/' + id + '.mp3');
  if (!response.ok) throw Error('clip unavailable');
  return response.arrayBuffer();
}

function decode(ctx, bytes) {
  // Older Safari only supports the callback form.
  return new Promise((resolve, reject) => {
    const pending = ctx.decodeAudioData(bytes, resolve, reject);
    if (pending?.then) pending.then(resolve, reject);
  });
}

export class Announcer {
  /**
   * @param getContext shares an AudioContext with the sound effects (a page should keep few of them).
   * @param load returns the encoded bytes of one clip.
   */
  constructor({ getContext = null, AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext, load = fetchClip } = {}) {
    this.getContext = getContext;
    this.AudioCtx = AudioCtx;
    this.load = load;
    this.enabled = loadEnabled();
    this.context = null;
    this.gain = null;
    this.clips = new Map();
    this.sources = new Set();
    this.serial = 0;
  }

  isEnabled() {
    return this.enabled;
  }

  setEnabled(value) {
    this.enabled = !!value;
    saveEnabled(this.enabled);
    if (!this.enabled) this.stop();
  }

  ensureContext() {
    if (!this.context) {
      const ctx = this.getContext ? this.getContext() : this.AudioCtx ? new this.AudioCtx() : null;
      if (!ctx) return null;
      this.context = ctx;
      this.gain = ctx.createGain();
      this.gain.gain.value = 0.9;
      this.gain.connect(ctx.destination);
    }
    return this.context;
  }

  // Call from a user gesture: browsers only start audio after one, and the clips are fetched here
  // so that the first announcement of a game is not late.
  unlock() {
    if (!this.enabled) return;
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      for (const [id] of VOICE_LINES) this.clip(id);
    } catch {}
  }

  clip(id) {
    if (!this.clips.has(id)) {
      const ctx = this.context;
      const ready = Promise.resolve()
        .then(() => this.load(id))
        .then(bytes => decode(ctx, bytes))
        .catch(() => {
          // 取れなかった音声は次の機会にもう一度取りに行く。
          if (this.clips.get(id) === ready) this.clips.delete(id);
          return null;
        });
      this.clips.set(id, ready);
    }
    return this.clips.get(id);
  }

  stop() {
    this.serial++;
    for (const source of this.sources) {
      try { source.stop(); } catch {}
    }
    this.sources.clear();
  }

  /**
   * Speak the clips in order, starting `delay` seconds from now. A newer call replaces an older one.
   * Resolves to whether anything was scheduled. Never throws: guidance must not disturb the game.
   */
  async say(ids, { delay = 0, force = false } = {}) {
    if (!ids?.length || (!this.enabled && !force)) return false;
    try {
      const ctx = this.ensureContext();
      if (!ctx) return false;
      this.stop();
      const serial = this.serial, requested = Date.now();
      if (ctx.state === 'suspended') await ctx.resume();
      if (ctx.state !== 'running') return false;
      const buffers = (await Promise.all(ids.map(id => this.clip(id)))).filter(Boolean);
      const waited = (Date.now() - requested) / 1000;
      // 次の案内に置き換わった時と、読み込みが遅れて場面に間に合わない時は話さない。
      if (serial !== this.serial || waited > 2.5 || (!this.enabled && !force)) return false;
      let at = ctx.currentTime + Math.max(0.05, delay - waited);
      for (const buffer of buffers) {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(this.gain);
        source.onended = () => this.sources.delete(source);
        source.start(at);
        this.sources.add(source);
        at += buffer.duration + 0.18;
      }
      return buffers.length > 0;
    } catch {
      return false;
    }
  }
}
