import { roles, presets, lineup, roleCounts, roleGroups, baseRoles, overlays, seatsIn, draftProblem, customProblem, MAX_PLAYERS } from './rules.js';
import { Voice } from './audio.js';
import { CUE_LIST, SoundEffects, sceneCue } from './sfx.js';
import { drawVillage, paintHeroScene, sceneMood } from './village.js';
import { CHAT_VERSION, PACK_CHAT_VERSION, newEndpoint, newSecret, safetyNumber, signChallenge } from './secure.js';
import { createSeat, readSeat, forgetSeat } from './seat.js';
import { PrivateCall, audienceChanged } from './private-call.js';
import { bindPushToTalk } from './push-to-talk.js';
import { LocalCaptions } from './captions.js';
import { plannedCounts, publicBoard, speakingOrder } from './board.js';
import { needsRoleChoice, roleGuide } from './role-guide.js';

const $ = id => document.getElementById(id);
const node = (tag, text, css) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (css) el.className = css;
  return el;
};
const svgIcon = name => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.classList.add('icon');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
};

const TABS = [
  ['all', '全体', 'grid'],
  ['stage', '進行', 'stage'],
  ['voice', '通話', 'voice'],
  ['chat', 'チャット', 'chat'],
  ['co', 'CO表', 'co'],
];
const PHASE_TITLES = {
  lobby: '村の待合室',
  opening: '最初の夜',
  appeal: 'アピールタイム',
  day: '昼の議論',
  defense: '決選前の弁明',
  vote: '夕方の投票',
  night: '夜の行動',
  judgment: '結果待ち',
  ended: 'ゲーム終了',
};

const invite = new URL(location.href).searchParams.get('v')?.toUpperCase() || '';
function parseInvite(raw) {
  try {
    const url = new URL(raw);
    const code = url.searchParams.get('v'), secret = new URLSearchParams(url.hash.slice(1)).get('k');
    if (url.origin === location.origin && url.pathname === '/' && /^[A-HJ-NP-Z2-9]{6}$/.test(code) && /^[\w-]{43}$/.test(secret)) return { code, secret };
  } catch {}
  return null;
}
const initialLink = parseInvite(location.href) ? location.href : '';
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
const storageKey = code => 'tsukimachi:' + code;
function load(key) { try { return sessionStorage.getItem(key); } catch { return null; } }
function save(key, value) { try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key); } catch {} }

let mode = invite ? 'join' : 'create', state = null, socket = null, session = null;
let activeTab = 'all', unreadChat = false, lastChatCount = 0;
let connected = false, micBusy = false, reconnectTimer, retry = 0, toastTimer;
let restoreCaptions = false;
let refreshTimer, packMessages = [], selectedCoDay = null;
let seat, roomSecret, call, pendingChannel, captureVersion = 0;
let pendingVoice = null;
let audienceVersion = 0, captionVersion = 0, localChat = [], moderationKey = '';
const captions = new LocalCaptions(renderVoice, notice);
const sfx = new SoundEffects();
const voicePins = new Map();
const speaks = new Map();
let pendingLineup = null;
let broadcast = null, boardSnapshot = null, boardKey = '', plannedKey = '';
const broadcastKey = code => 'tsukimachi-board-window:' + code;

// Unlock Web Audio smoothly on the first user gesture so scene transition cues play reliably.
document.addEventListener('pointerdown', () => sfx.unlock(), { passive: true });
document.addEventListener('keydown', () => sfx.unlock(), { passive: true });

function renderSoundControls() {
  const on = sfx.isEnabled();
  $('sfxToggle').setAttribute('aria-pressed', String(on));
  $('sfxToggleLabel').textContent = on ? '効果音 オン' : '効果音 オフ';
  $('sfxToggleIcon').setAttribute('href', on ? '#i-sound' : '#i-mute');
  $('mobileSfxToggle').setAttribute('aria-pressed', String(on));
  $('mobileSfxIcon').setAttribute('href', on ? '#i-sound' : '#i-mute');
  $('sfxSwitch').checked = on;
}
function toggleSfx(next) {
  sfx.setEnabled(next);
  if (next) sfx.unlock();
  renderSoundControls();
}
$('sfxToggle').onclick = () => toggleSfx(!sfx.isEnabled());
$('mobileSfxToggle').onclick = () => toggleSfx(!sfx.isEnabled());
$('sfxSwitch').onchange = e => toggleSfx(e.target.checked);
for (const [cue, label] of CUE_LIST) {
  const btn = node('button', label, 'secondary');
  btn.type = 'button';
  btn.onclick = () => {
    sfx.unlock();
    if (!sfx.play(cue, { force: true })) notice('このブラウザでは効果音を再生できませんでした。');
  };
  $('sfxButtons').append(btn);
}
renderSoundControls();

// Build 5-tab navigation rail matching the mockup.
const tabDots = new Map();
for (const [id, label, symbol] of TABS) {
  const tab = node('button', undefined, 'tab');
  tab.type = 'button';
  tab.id = 'tab-' + id;
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', 'view-' + id);
  const dot = node('span', undefined, 'tab-dot');
  dot.hidden = true;
  tabDots.set(id, dot);
  tab.append(svgIcon(symbol), node('span', label), dot);
  tab.onclick = () => nav(id);
  $('tabs').append(tab);
}
$('tabs').onkeydown = e => {
  const n = TABS.findIndex(([id]) => id === activeTab);
  let index;
  if (e.key === 'Home') index = 0;
  else if (e.key === 'End') index = TABS.length - 1;
  else if (['ArrowRight', 'ArrowDown'].includes(e.key)) index = (n + 1) % TABS.length;
  else if (['ArrowLeft', 'ArrowUp'].includes(e.key)) index = (n + TABS.length - 1) % TABS.length;
  else return;
  e.preventDefault();
  nav(TABS[index][0], true);
};
document.querySelectorAll('[data-open]').forEach(btn => {
  btn.onclick = () => nav(btn.dataset.open, true);
});

function paintVisibleScenes() {
  const mood = state ? sceneMood(state.phase) : 'lobby';
  document.querySelectorAll('[data-hero]').forEach(hero => {
    hero.dataset.mood = mood;
  });
  document.querySelectorAll('.stage-canvas').forEach(canvas => {
    paintHeroScene(canvas, mood);
  });
}
if ('ResizeObserver' in window) {
  const observer = new ResizeObserver(paintVisibleScenes);
  document.querySelectorAll('.stage-canvas').forEach(c => observer.observe(c));
} else {
  addEventListener('resize', paintVisibleScenes);
}

function updateTabDots() {
  if (!state) {
    for (const dot of tabDots.values()) dot.hidden = true;
    return;
  }
  const hasRequests = !!(state.joinRequests?.length);
  const myTurn = ['appeal', 'defense'].includes(state.phase) && state.appealQueue[0] === state.me;
  tabDots.get('stage').hidden = activeTab === 'stage' || !(hasRequests || needsRoleChoice(state) || myTurn);
  tabDots.get('chat').hidden = activeTab === 'chat' || !unreadChat;
  tabDots.get('all').hidden = true;
  tabDots.get('voice').hidden = true;
  tabDots.get('co').hidden = true;
}

function nav(id, focus = false) {
  if (!TABS.some(([key]) => key === id)) return;
  if (activeTab === 'voice' && activeTab !== id) releaseMic();
  activeTab = id;
  for (const [key] of TABS) {
    const selected = key === id, tab = $('tab-' + key);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $('view-' + key).hidden = !selected;
  }
  if (id === 'chat') {
    unreadChat = false;
    $('chatFeed').scrollTop = $('chatFeed').scrollHeight;
  }
  updateTabDots();
  if (focus) $('tab-' + id).focus();
  $('workspace').scrollTop = 0;
  paintVisibleScenes();
}

function connectBroadcast(id) {
  broadcast = new BroadcastChannel('tsukimachi-board-' + id);
  broadcast.onmessage = ({ data }) => {
    if (data?.type === 'ready') publishBoard();
  };
}
function publishBoard() {
  broadcast?.postMessage({ type: 'board', board: connected ? boardSnapshot : null });
}
$('openBroadcast').onclick = () => {
  if (!('BroadcastChannel' in window)) { notice('配信用画面には、別ウィンドウ間の通信に対応したブラウザが必要です。'); return; }
  const key = broadcastKey(state.code);
  const id = broadcast?.name.slice('tsukimachi-board-'.length) || load(key) || crypto.randomUUID();
  if (!broadcast) connectBroadcast(id);
  save(key, id);
  window.open('/broadcast#' + id, '_blank', 'popup,noopener,noreferrer,width=1280,height=720');
};
function updateBoard() {
  const snapshot = publicBoard(state);
  const key = JSON.stringify(snapshot);
  const id = load(broadcastKey(state.code));
  if (id && !broadcast && 'BroadcastChannel' in window) connectBroadcast(id);
  if (key !== boardKey) {
    boardKey = key;
    boardSnapshot = snapshot;
    publishBoard();
  }
}

function notice(text, persist = false) {
  clearTimeout(toastTimer);
  $('message').textContent = text;
  $('message').hidden = !text;
  if (!persist) toastTimer = setTimeout(() => { $('message').hidden = true; }, 4500);
}

function playerById(id) {
  return state?.players.find(p => p.id === id) || null;
}
function avatarMark(name) {
  return [...(name || '?')][0] || '?';
}
function avatarTone(id) {
  return ((Number(id) || 1) - 1) % 5;
}
function makeAvatar(name, id) {
  const tone = avatarTone(id);
  const el = node('span', avatarMark(name), 'avatar' + (tone ? ' t' + tone : ''));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function seatStatusText(p, isTalking) {
  if (!state) return '';
  if (state.phase === 'ended') {
    return [roles[p.role]?.[0], ...(p.subs || []), p.won ? '勝利' : '', isTalking ? '発言中' : ''].filter(Boolean).join('・');
  }
  if (!p.alive) return '脱落';
  if (!p.connected) return '離席中';
  if (isTalking) return '発言中';
  if (['appeal', 'defense'].includes(state.phase) && state.appealQueue[0] === p.id) return '発言の番';
  if (state.voiceEnabled === false) return p.id === state.host ? '村主' : '参加中';
  if (state.phase === 'vote' || state.phase === 'judgment') return '休止中';
  if (['night', 'opening'].includes(state.phase)) {
    const canTalk = p.id === state.me ? !!state.channel : state.voicePeers?.includes(p.id);
    return canTalk ? '通話可' : '休止中';
  }
  return p.id === state.host ? '待機中・村主' : '待機中';
}

function syncSpeakingSeat(id) {
  const p = playerById(id);
  if (!p) return;
  const active = speaks.has(id);
  const status = seatStatusText(p, active);
  for (const containerId of ['miniSeats', 'voiceSeats']) {
    const row = $(containerId).querySelector('[data-seat="' + id + '"]');
    if (!row) continue;
    row.classList.toggle('talking', active);
    const small = row.querySelector('small');
    if (small) small.textContent = status;
  }
}

function speaking(id) {
  if (!state) return;
  clearTimeout(speaks.get(id));
  speaks.set(id, setTimeout(() => {
    speaks.delete(id);
    syncSpeakingSeat(id);
  }, 230));
  syncSpeakingSeat(id);
}

const voice = new Voice((samples, version, voiced) => {
  if (version !== captureVersion || !state) return;
  const turn = state.turn;
  const ws = socket;
  if (!voice.stream || !connected || ws?.readyState !== WebSocket.OPEN) return;
  captions.feed(samples);
  if (!voiced || ws.bufferedAmount > 65536) return;
  call?.transmit(samples, turn, bytes => {
    if (version === captureVersion && ws === socket && bytes && voice.stream && connected && ws.readyState === WebSocket.OPEN) {
      ws.send(bytes);
      speaking(state.me);
    }
  }).catch(() => {
    if (version === captureVersion) { releaseMic(); notice('音声を暗号化できないためマイクを停止しました。'); }
  });
}, speaking, renderVoice);

function setMode(next) {
  mode = next;
  $('createTab').setAttribute('aria-pressed', mode === 'create');
  $('joinTab').setAttribute('aria-pressed', mode === 'join');
  $('codeField').hidden = mode !== 'join';
  $('code').required = mode === 'join';
  $('createVoiceField').hidden = mode !== 'create';
  $('createCapacityField').hidden = mode !== 'create';
  $('enter').textContent = mode === 'join' ? '入村を申請する' : '村をつくる';
  $('entryHint').textContent = mode === 'join' ? '友達から届いた招待リンクで申請し、村主の承認を待ちます。' : '村を作ったあと、待合室で配役を選んだり、友達を招待したりできます。';
}
function setEntryBusy(busy) {
  $('entryFields').disabled = $('createTab').disabled = $('joinTab').disabled = busy;
}
function showWaiting(visible) {
  $('waiting').hidden = !visible;
  $('entryForm').hidden = $('entryTabs').hidden = visible;
  if (visible) $('waitingTitle').focus();
  else $('waitingNumber').textContent = '';
}
function clearSound() {
  voice.flush();
  const activeIds = [...speaks.keys()];
  for (const timer of speaks.values()) clearTimeout(timer);
  speaks.clear();
  for (const id of activeIds) syncSpeakingSeat(id);
}

function exitRoom(eraseKey = true) {
  clearTimeout(refreshTimer); restoreCaptions = false;
  packMessages = []; selectedCoDay = null;
  $('packText').value = '';
  if (session) save(broadcastKey(session.code), null);
  boardSnapshot = null; boardKey = ''; plannedKey = '';
  publishBoard(); broadcast?.close(); broadcast = null;
  $('previewSize').value = '';
  $('lineupExamples').open = false;
  audienceVersion++; captionVersion++; captions.disable(); localChat = []; moderationKey = '';
  unreadChat = false; lastChatCount = 0;
  releaseMic();
  showWaiting(false);
  pendingLineup = null;
  if ($('roleGuideDialog').open) $('roleGuideDialog').close();
  if ($('lineupDialog').open) $('lineupDialog').close();
  clearTimeout(reconnectTimer); retry = 0;
  if (session) save(storageKey(session.code), null);
  if (eraseKey && seat) forgetSeat(seat.id).catch(() => {});
  call?.close(); call = null; voicePins.clear(); seat = null; roomSecret = null;
  pendingChannel = null; pendingVoice = null;
  session = null; state = null; connected = false;
  voice.disable(); clearSound();
  const old = socket; socket = null; old?.close();
  history.replaceState(null, '', '/');
  $('room').hidden = true;
  $('homeScreen').hidden = false;
  setEntryBusy(false);
  $('code').value = '';
  setMode('join');
  $('sayText').value = '';
  $('claimRole').value = '';
  $('chatFeed').replaceChildren();
  $('miniChat').replaceChildren();
  $('miniSeats').replaceChildren();
  $('voiceSeats').replaceChildren();
  $('miniClaims').replaceChildren();
  $('coRows').replaceChildren();
  $('reportList').replaceChildren();
  $('voteRounds').replaceChildren(); delete $('voteRounds').dataset.key;
  $('recapDays').replaceChildren(); delete $('recapDays').dataset.key;
  feedKey = ''; powerKey = '';
  nav('all');
}

function finishRequest(message) {
  const invitation = $('code').value;
  exitRoom();
  $('code').value = invitation;
  notice(message);
}

function connect(first) {
  clearTimeout(reconnectTimer);
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/live');
  socket = ws;
  ws.binaryType = 'arraybuffer';
  ws.onmessage = async e => {
    if (socket !== ws) return;
    if (e.data instanceof ArrayBuffer) {
      await call?.receive(e.data, (id, pcm) => voice.receive(id, pcm), addLocalChat);
      return;
    }
    const msg = JSON.parse(e.data);
    if (msg.type === 'challenge') {
      try {
        const identity = seat.identity, endpoint = await newEndpoint(roomSecret, first.name, identity);
        const login = { ...first, admission: endpoint.admission, peer: endpoint.peer };
        login.proof = await signChallenge(identity, msg.nonce, login);
        if (ws !== socket || ws.readyState !== WebSocket.OPEN) return;
        call?.close();
        call = new PrivateCall(endpoint, notice, voicePins);
        ws.send(JSON.stringify(login));
      } catch {
        if (ws === socket) {
          if (first.type === 'resume') { ws.close(); return; }
          exitRoom();
          if (first.type === 'create') setMode('create');
          notice('このブラウザで安全な接続を開始できませんでした。');
        }
      }
    } else if (msg.type === 'waiting') {
      showWaiting(true);
      const number = await safetyNumber(call.endpoint.peer.identity);
      if (socket === ws && !$('waiting').hidden) $('waitingNumber').textContent = number;
    } else if (msg.type === 'denied') {
      finishRequest(msg.message);
    } else if (msg.type === 'session') {
      showWaiting(false);
      connected = true; boardKey = ''; retry = 0; session = { code: msg.code, token: msg.token, name: first.name };
      $('createCapacity').value = '';
      save(storageKey(msg.code), JSON.stringify({ ...session, seatId: seat.id, secret: roomSecret }));
      history.replaceState(null, '', '/?v=' + msg.code);
      $('code').value = '';
      notice('');
    } else if (msg.type === 'state') {
      clearTimeout(refreshTimer);
      const previous = state;
      if (!msg.state.pack?.length || previous?.code !== msg.state.code) {
        packMessages = []; $('packText').value = '';
      }
      if (pendingChannel && (msg.state.turn !== pendingChannel.turn || msg.state.chatChannel === pendingChannel.channel)) pendingChannel = null;
      if (msg.state.voiceEnabled === pendingVoice || msg.state.host !== msg.state.me || msg.state.phase !== 'lobby') pendingVoice = null;
      if (audienceChanged(previous, msg.state)) {
        audienceVersion++;
        captions.discard();
        if (releaseMic()) notice('通話先が変わったためマイクを切りました。通話先を確認して押し直してください。');
        clearSound();
      }
      if (previous && scopeOf(previous) !== scopeOf(msg.state)) {
        $('sayText').value = '';
        localChat = localChat.filter(m => m.scope === 'day' && msg.state.phase !== 'lobby');
        lastChatCount = 0;
      }
      if (msg.state.phase === 'lobby' && previous?.phase !== 'lobby') {
        selectedCoDay = null;
        $('claimRole').value = '';
        $('reportForm').reset();
        $('reportTarget').value = '';
      }
      const cue = sceneCue(previous, msg.state);
      state = msg.state;
      call.update(state);
      if (state.voiceEnabled === false && captions.status !== 'off') captions.disable();
      if (cue) sfx.play(cue);
      render();
    } else if (msg.type === 'error') {
      if (pendingChannel && msg.command === 'talkChannel') { pendingChannel = null; renderVoice(); drawChat(); }
      if (msg.command === 'roomVoice') { pendingVoice = null; drawAction(); }
      if (pendingLineup) { pendingLineup = null; updateLineupEditor(); }
      notice(msg.message);
      if (!state && first.type !== 'resume') {
        forgetSeat(seat.id).catch(() => {}); seat = null; roomSecret = null; call?.close(); call = null;
        socket = null; ws.close(); setEntryBusy(false);
      }
    } else if (msg.type === 'expired' || msg.type === 'left') {
      exitRoom();
      notice(msg.message || '村を退出しました。');
    }
  };
  ws.onclose = e => {
    if (ws !== socket) return;
    clearTimeout(refreshTimer);
    pendingLineup = null;
    pendingChannel = null; pendingVoice = null;
    audienceVersion++; captions.discard(); localChat = localChat.filter(m => m.scope === 'day');
    connected = false; boardKey = ''; publishBoard(); releaseMic(); voice.disable(); clearSound(); call?.close();
    if (e.code === 4001) { exitRoom(false); notice('別の画面で村に復帰しました。'); return; }
    if (e.code === 1008) {
      exitRoom();
      if (first.type === 'create') setMode('create');
      notice(first.type === 'create' ? '端末を確認できませんでした。もう一度村を作ってください。' : '端末の認証を確認できません。招待リンクから入村してください。');
      return;
    }
    if (session) {
      if (state) render();
      notice('村に再接続しています…', true);
      reconnectTimer = setTimeout(() => connect({ type: 'resume', ...session }), Math.min(5000, 500 * 2 ** retry++));
    } else {
      finishRequest('村に接続できませんでした。もう一度お試しください。');
      if (first.type === 'create') setMode('create');
    }
  };
}

function send(type, extra = {}) {
  if (!connected || socket?.readyState !== WebSocket.OPEN) { notice('再接続中です。'); return; }
  socket.send(JSON.stringify({ type, turn: state.turn, ...extra }));
}
function button(text, fn, css = 'secondary', disabled = false) {
  const el = node('button', text, css);
  el.type = 'button';
  el.disabled = disabled || !connected;
  el.onclick = fn;
  return el;
}

const roleInputs = new Map();
function option(label, value) { const el = node('option', label); el.value = value; return el; }
for (const s of [60, 90, 120, 150, 180]) $('appealSeconds').append(option(s + '秒', s));
for (let n = 5; n <= MAX_PLAYERS; n++) $('appealMin').append(option(n === 5 ? '参加人数にかかわらず' : n + '人以上で開始したとき', n));
for (let m = 1; m <= 10; m++) $('discussionMinutes').append(option(m + '分', m));
function moderationDraft() {
  return {
    appeals: $('appealMode').value,
    minPlayers: Number($('appealMin').value),
    seconds: Number($('appealSeconds').value),
    discussion: Number($('discussionMinutes').value),
    extensions: $('extensions').valueAsNumber,
    showVotes: $('showVotes').checked,
    powerTimeout: $('powerTimeout').checked,
    afterlifeChat: $('afterlifeChat').checked,
    afterlifeVoice: $('afterlifeVoice').checked,
  };
}
$('moderationForm').onsubmit = e => {
  e.preventDefault();
  send('moderation', moderationDraft());
};
function previewModeration() {
  const draft = moderationDraft();
  const inOrder = draft.appeals !== 'off';
  $('appealOptions').hidden = !inOrder;
  let morning = '朝はすぐに自由討論を始めます。';
  if (inOrder) {
    const when = draft.appeals === 'first' ? '初日の朝だけ' : '毎朝';
    morning = when + '、生存者が席順に一人' + draft.seconds + '秒ずつ話します。';
    if (draft.minPlayers > 5) morning = draft.minPlayers + '人以上で始めると、' + morning + (draft.minPlayers - 1) + '人以下なら自由討論から始めます。';
  }
  const night = [draft.afterlifeChat && '文字チャット', state.voiceEnabled !== false && draft.afterlifeVoice && 'ボイス通話'].filter(Boolean);
  const lines = [morning, '昼は' + draft.discussion + '分、投票は100秒、夜は120秒です。',
    '最多同票なら一人30秒の弁明後に決選投票し、それでも決まらなければ候補から抽選します。',
    draft.powerTimeout ? '能力の入力が時間切れなら突然死します。投票中に能力がある人は、その能力も選んでください。人狼の噛み先は仲間の1票で行動済みです。村主の時間カットでは突然死しません。' : '能力の入力が時間切れでも、それだけで脱落することはありません。',
    night.length ? '夜の脱落者同士は' + night.join('と') + 'が使えます。' : '夜の脱落者同士の会話はお休みです。'];
  const preview = $('moderationPreview');
  if (preview.textContent !== lines.join('')) preview.replaceChildren(...lines.map(line => node('li', line)));
  const changed = Object.keys(draft).some(k => draft[k] !== state.moderation[k]);
  $('saveModeration').textContent = changed ? 'この司会設定を保存' : '現在の司会設定を使用中';
  $('saveModeration').disabled = !changed;
}
$('moderationForm').onchange = previewModeration;
function drawModeration() {
  const lobby = state.phase === 'lobby';
  $('moderationCard').hidden = !lobby;
  const settings = state.moderation, editable = state.me === state.host;
  const key = JSON.stringify([state.code, state.phase, state.host, settings]);
  if (moderationKey !== key) {
    moderationKey = key;
    $('appealMode').value = settings.appeals;
    $('appealMin').value = settings.minPlayers;
    $('appealSeconds').value = settings.seconds;
    $('discussionMinutes').value = settings.discussion;
    $('extensions').value = settings.extensions;
    for (const k of ['showVotes', 'powerTimeout', 'afterlifeChat', 'afterlifeVoice']) $(k).checked = settings[k];
  }
  $('moderationFields').disabled = !connected || !editable;
  $('afterlifeVoice').disabled = state.voiceEnabled === false;
  $('afterlifeVoice').parentElement.title = state.voiceEnabled === false ? '村全体のボイスをオンにすると選べます。' : '';
  $('afterlifeVoiceHint').hidden = state.voiceEnabled !== false;
  $('saveModeration').hidden = !editable;
  if (lobby) previewModeration();
}

for (const key of ['すべて', '選択中', 'サブ役職', ...Object.keys(roleGroups)]) $('roleGroup').append(option(key, key));
const availableRole = id => state.catalogVersion >= 3 || baseRoles.includes(id);
function filterEditor() {
  const group = $('roleGroup').value, query = $('roleSearch').value.trim();
  let visible = 0;
  for (const [id, input] of roleInputs) {
    const matches = group === 'すべて' || (group === '選択中' && input.valueAsNumber > 0) || (group === 'サブ役職' && overlays.has(id)) || roleGroups[group]?.includes(id);
    input.parentElement.hidden = !availableRole(id) || !matches || !roles[id][0].includes(query);
    if (!input.parentElement.hidden) visible++;
  }
  $('noRoles').hidden = visible > 0;
}
for (const [id, [name]] of Object.entries(roles)) {
  const row = node('div', undefined, 'role-field');
  const label = node('label', name + (overlays.has(id) ? '（サブ）' : ''));
  const input = node('input');
  input.type = 'number'; input.min = '0'; input.max = String(MAX_PLAYERS); input.step = '1'; input.inputMode = 'numeric';
  input.id = 'role-count-' + id; label.htmlFor = input.id;
  row.append(label, guideButton(id, 'lineup'), input);
  $('roleFields').append(row); roleInputs.set(id, input);
}
function draftCounts() {
  return Object.fromEntries([...roleInputs].filter(([id]) => availableRole(id)).map(([id, input]) => [
    id, input.value === '' && !input.validity.badInput ? 0 : input.valueAsNumber,
  ]));
}
function updateLineupEditor() {
  const dialog = $('lineupDialog');
  if (!dialog.open) return;
  if (state?.phase !== 'lobby' || state.me !== state.host) {
    pendingLineup = null; dialog.close(); return;
  }
  if (pendingLineup && state.preset === 'custom' && Object.keys(roles).every(id => (state.customCounts[id] ?? 0) === (pendingLineup[id] ?? 0))) {
    pendingLineup = null; dialog.close(); return;
  }
  filterEditor();
  const counts = draftCounts(), total = seatsIn(counts);
  const extra = [...overlays].reduce((sum, id) => sum + (counts[id] || 0), 0);
  const issue = draftProblem(counts);
  const capacity = state.capacity;
  $('lineupTotal').textContent = '本役職 ' + (Number.isFinite(total) ? total : '—') + '人分' + (extra ? ' ＋ サブ役職 ' + extra + '件' : '') + (capacity ? ' ／ 定員 ' + capacity + '人' : '');
  const startIssue = planProblem(counts, capacity);
  $('lineupHint').textContent = issue || (total < 5 ? '好きな役職を1人分ずつ追加できます。途中でも保存できます。' :
    startIssue ? '途中保存できます。' + startIssue : 'この配役は' + total + '人で遊べます。');
  $('saveLineup').disabled = !!issue || !connected || !!pendingLineup;
  $('cancelLineup').disabled = !!pendingLineup;
  $('clearLineup').disabled = !!pendingLineup || Object.values(counts).every(n => n === 0);
  for (const input of roleInputs.values()) input.disabled = !!pendingLineup;
}
function fillLineup(counts) {
  for (const [id, input] of roleInputs) input.value = String(counts[id] ?? 0);
  $('roleSearch').value = ''; $('roleGroup').value = 'すべて';
}
function editLineup() {
  if (!connected || state?.phase !== 'lobby' || state.me !== state.host) return;
  fillLineup(state.customCounts ?? {});
  $('lineupDialog').showModal(); updateLineupEditor();
}
$('clearLineup').onclick = () => {
  fillLineup({});
  updateLineupEditor();
};
$('lineupForm').oninput = updateLineupEditor;
$('cancelLineup').onclick = () => $('lineupDialog').close();
$('lineupDialog').oncancel = e => { if (pendingLineup) e.preventDefault(); };
$('lineupDialog').onclose = () => { pendingLineup = null; };
$('lineupForm').onsubmit = e => {
  e.preventDefault();
  if (!connected || pendingLineup || state?.phase !== 'lobby' || state.me !== state.host) return;
  const counts = draftCounts();
  if (draftProblem(counts)) return;
  const selected = Object.fromEntries(Object.entries(counts).filter(([, n]) => n));
  if (state.preset === 'custom' && Object.entries(counts).every(([id, n]) => n === (state.customCounts[id] ?? 0))) {
    $('lineupDialog').close();
    return;
  }
  pendingLineup = counts;
  updateLineupEditor();
  send('preset', { preset: 'custom', counts: state.catalogVersion >= 3 ? selected : counts });
};

$('editCounts').onclick = editLineup;
for (let n = 1; n <= MAX_PLAYERS; n++) {
  $('createCapacity').append(option(n + '人', n));
  $('lobbyCapacity').append(option(n + '人', n));
}
$('lobbyCapacity').onchange = e => {
  const capacity = Number(e.target.value);
  e.target.value = state.capacity;
  send('capacity', {capacity});
};
$('browseRoles').onclick = () => {
  $('help').showModal(); $('guideSearch').focus(); $('guideSearch').scrollIntoView({ block: 'start' });
};
$('previewSize').append(option('参考にする人数を選ぶ', ''));
for (let n = 5; n <= MAX_PLAYERS; n++) $('previewSize').append(option(n + '人', n));
function compareLineups() {
  const count = Number($('previewSize').value);
  if (count < 5) {
    $('presetComparison').replaceChildren(node('p', '参考にしたい人数を選んでください。'));
    return;
  }
  const list = node('dl');
  for (const [id, name] of Object.entries(presets)) {
    if (id === 'custom' || (id === 'fox' && count < 7)) continue;
    list.append(node('dt', name));
    const entries = Object.entries(roleCounts(lineup(count, id))).filter(([, n]) => n > 0);
    list.append(node('dd', entries.map(([role, n]) => roles[role][0] + ' ×' + n).join('、')));
  }
  $('presetComparison').replaceChildren(node('p', count + '人で遊ぶ例'), list);
}
$('previewSize').onchange = compareLineups;

function drawLineup() {
  const lobby = state.phase === 'lobby';
  $('lineupCard').hidden = false;
  $('miniLineupCard').hidden = false;
  $('lobbyLineupOptions').hidden = !lobby;
  $('stageRules').hidden = lobby;
  $('stageRules').textContent = '昼' + state.moderation.discussion + '分・投票100秒・夜120秒 ／ 昼の60秒延長は2日目まで計' +
    state.moderation.extensions + '回 ／ 投票先' + (state.moderation.showVotes ? '公開' : '非公開') +
    ' ／ 能力未使用の突然死' + (state.moderation.powerTimeout ? 'あり' : 'なし');
  $('lineupHeading').textContent = lobby ? 'この村の配役' : 'この村の開始配役';
  $('miniClaimsCard').hidden = lobby;
  const host = state.me === state.host;
  $('lobbyCapacity').value = state.capacity ?? MAX_PLAYERS;
  $('lobbyCapacity').disabled = !connected || !host || state.capacity === undefined;
  for (const opt of $('lobbyCapacity').options) opt.disabled = Number(opt.value) < state.players.length;
  $('editCounts').hidden = !host || !lobby;
  $('editCounts').disabled = !connected;
  const key = JSON.stringify([lobby, state.capacity, state.preset, state.customCounts, state.players.length]);
  if (key === plannedKey) return;
  plannedKey = key;
  const counts = plannedCounts(state);
  const summary = !lobby ? state.players.length + '人村の開始配役' : Object.values(counts).some(n => n > 0)
    ? '本役職 ' + seatsIn(counts) + '人分 ／ 現在の参加者 ' + state.players.length + '人'
    : '全役職 0人 ／ 現在の参加者 ' + state.players.length + '人';
  $('plannedSeats').textContent = summary;
  $('miniLineupSummary').textContent = summary;
  const chips = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([id, n]) => node('span', (overlays.has(id) ? 'サブ・' : '') + roles[id][0] + ' ×' + n, 'chip'));
  $('miniLineupChips').replaceChildren(...chips);

  const groups = [];
  for (const [name, ids] of Object.entries(roleGroups)) {
    const selected = ids.filter(id => counts[id] > 0);
    if (!selected.length) continue;
    const group = node('section'), rows = node('ul');
    group.append(node('h3', name), rows);
    for (const id of selected) {
      const row = node('li'), details = node('details'), summaryEl = node('summary');
      summaryEl.append(node('b', roles[id][0] + (overlays.has(id) ? '（サブ）' : '')), node('span', ' ×' + counts[id]));
      details.append(summaryEl, node('p', roles[id][1]));
      row.append(details);
      rows.append(row);
    }
    groups.push(group);
  }
  $('plannedRoles').replaceChildren(...groups);
  compareLineups();
}

async function copyInvite(container) {
  const link = location.origin + '/?v=' + state.code + '#k=' + roomSecret;
  try {
    await navigator.clipboard.writeText(link);
    notice('招待リンクをコピーしました。');
  } catch {
    const field = node('input');
    field.readOnly = true;
    field.value = link;
    field.setAttribute('aria-label', 'コピー用の招待リンク');
    container.append(field);
    field.select();
    notice('選択した招待リンクをコピーしてください。');
  }
}

function planProblem(counts, capacity, players) {
  if (capacity && seatsIn(counts) > capacity) return 'この配役で始めるには定員を' + seatsIn(counts) + '人以上にするか、本役職を減らしてください。';
  return customProblem(counts, players);
}
function lobbyStartHint() {
  const counts = plannedCounts(state);
  if (!Object.values(counts).some(n => n > 0)) return state.me === state.host
    ? '今は全役職が0人です。使いたい役職から選んでください。'
    : '今は全役職が0人です。村主が開始前に配役を決められます。';
  const issue = planProblem(counts, state.capacity, state.players.length);
  if (issue) return issue;
  return state.players.some(p => !p.connected) ? '離席中の参加者の復帰を待っています。' : '';
}

function drawOverviewAlert() {
  const box = $('allAlert');
  box.replaceChildren();
  const host = state.host === state.me;
  if (state.phase === 'lobby') {
    const text = node('div');
    const pending = state.joinRequests?.length || 0;
    const waiting = lobbyStartHint();
    text.append(
      node('p', pending ? '入村申請が ' + pending + '件 届いています' : '村コード ' + state.code + '（待合室）'),
      node('p', waiting || (host ? '全員がそろったら開始できます。' : '村主の開始を待っています。'), 'subtle')
    );
    const actions = node('div', undefined, 'tool-row');
    actions.append(button('招待リンクをコピー', () => copyInvite(actions), 'secondary'));
    if (pending) actions.append(button('申請を確認 →', () => nav('stage', true), 'primary'));
    else if (host && !waiting && pendingVoice === null) actions.append(button('ゲームを始める', () => send('start'), 'primary'));
    else if (host) actions.append(button('役職と人数を選ぶ', editLineup, 'primary'));
    else actions.append(button('配役・設定へ →', () => nav('stage', true), 'secondary'));
    box.append(text, actions);
    box.hidden = false;
    return;
  }
  if (state.phase === 'ended') {
    const text = node('div');
    text.append(
      node('p', state.winner === '全滅' ? '村は全滅しました' : state.winner + 'の勝利'),
      node('p', '「進行」で感想戦や各日の振り返りを確認できます。', 'subtle')
    );
    const actions = node('div', undefined, 'tool-row');
    actions.append(button('感想戦を見る →', () => { nav('stage'); $('recapCard').focus(); }, 'primary'));
    if (host) actions.append(button('同じ村でもう一局', () => send('again'), 'secondary'));
    box.append(text, actions);
    box.hidden = false;
    return;
  }
  if (['appeal', 'defense'].includes(state.phase) && state.appealQueue[0] === state.me) {
    const text = node('div');
    text.append(
      node('p', 'あなたの' + (state.phase === 'defense' ? '弁明' : 'アピールタイム') + 'です'),
      node('p', '話し終えたら次の人へ進めます。', 'subtle')
    );
    box.append(text, button('発言を終える', () => send('nextSpeaker'), 'primary'));
    box.hidden = false;
    return;
  }
  if (state.phase === 'vote' && needsRoleChoice(state)) {
    const text = node('div');
    text.append(
      node('p', state.runoff ? '決選投票の時間です' : '夕方の投票の時間です'),
      node('p', state.choice && state.powers.length ? '投票先を受け付けました。役職の能力も選んでください。' : '投票したい相手を選んでください。', 'subtle')
    );
    box.append(text, button('進行で投票する →', () => nav('stage', true), 'primary'));
    box.hidden = false;
    return;
  }
  if (needsRoleChoice(state)) {
    const bite = state.powers.some(a => a.id === 'attack');
    const text = node('div');
    text.append(
      node('p', bite ? '今夜、誰を噛みますか？' : state.phase === 'judgment' ? '最後の行動を選んでください' : '役職の行動を選んでください'),
      node('p', state.phase === 'judgment' ? '決定すると結果に反映されます。' : '時間内なら選び直せます。', 'subtle')
    );
    box.append(text, button(bite ? '噛み先に投票する →' : '進行で選ぶ →', () => nav('stage', true), 'primary'));
    box.hidden = false;
    return;
  }
  box.hidden = true;
}

function drawAction() {
  const body = $('actionBody'); body.replaceChildren();
  const host = state.host === state.me, me = playerById(state.me);
  const title = $('actionTitle'), desc = $('instruction');
  if (state.phase === 'lobby') {
    title.textContent = '友達を招待';
    desc.textContent = '一緒に遊ぶ人にだけ、鍵付きのリンクを渡してください。入村申請は村主に届きます。';
    const row = node('div', undefined, 'tool-row');
    row.append(node('strong', state.code, 'room-code'), button('招待リンクをコピー', () => copyInvite(row), 'secondary'));
    body.append(row);
    const voiceWrap = node('div');
    const voiceLabel = node('label', '村全体のボイス'); voiceLabel.htmlFor = 'roomVoice';
    const roomVoice = $('createVoice').cloneNode(true); roomVoice.id = 'roomVoice';
    roomVoice.value = (pendingVoice ?? (state.voiceEnabled !== false)) ? 'on' : 'off';
    roomVoice.disabled = !host || !connected || pendingVoice !== null;
    roomVoice.onchange = () => {
      const enabled = roomVoice.value === 'on';
      pendingVoice = enabled;
      if (!enabled) releaseMic();
      drawAction(); send('roomVoice', { voiceEnabled: enabled });
    };
    voiceWrap.append(voiceLabel, roomVoice);
    body.append(voiceWrap);
    const actions = node('div', undefined, 'tool-row');
    const waiting = lobbyStartHint();
    if (host) actions.append(button('ゲームを始める', () => send('start'), 'primary', !!waiting || pendingVoice !== null));
    body.append(actions, node('p', waiting || (host ? '全員がそろったら開始してください。' : '村主の開始を待っています。'), 'subtle'));
  } else if (state.phase === 'ended') {
    title.textContent = state.winner === '全滅' ? '村は全滅しました' : state.winner + 'の勝利';
    desc.textContent = (state.voiceEnabled === false ? '全員で文字チャットができます。' : '全員で通話できます。') + '通話席に役職、感想戦に各日の出来事が出ます。';
    const actions = node('div', undefined, 'tool-row');
    actions.append(button('感想戦を見る', () => $('recapCard').focus(), 'secondary'));
    if (host) actions.append(button('同じ村でもう一局', () => send('again'), 'primary'));
    body.append(actions);
  } else if (state.phase === 'appeal' || state.phase === 'defense') {
    const names = speakingOrder(state).map(p => p.name);
    const mine = state.me === state.appealQueue[0];
    const defense = state.phase === 'defense';
    if (!names.length) {
      title.textContent = '発言者を交代中';
      desc.textContent = '';
      return;
    }
    title.textContent = (mine ? 'あなた' : names[0] + 'さん') + 'の' + (defense ? '弁明' : 'アピールタイム');
    desc.textContent = names.length > 1 ? '次の発言者：' + names.slice(1).join(' → ') : 'この発言のあと' + (defense ? '決選投票' : '自由討論') + 'に移ります。';
    if (mine || host) {
      const actions = node('div', undefined, 'tool-row');
      actions.append(button(mine ? '発言を終える' : '次の発言者へ', () => send('nextSpeaker'), 'primary'));
      body.append(actions);
    }
  } else if (state.phase === 'day') {
    title.textContent = me.alive ? '自由討論 · 生存者全員が発言できます' : '村を見守る';
    desc.textContent = me.alive ? '話し合いながら、投票したい相手を考えましょう。' : state.voiceEnabled === false ? '生存者の議論をチャットで読めます。' : '生存者の議論を聞くことができます。';
    if (host && me.alive) {
      const actions = node('div', undefined, 'tool-row');
      actions.append(button('投票に移る', () => send('vote'), 'primary'));
      body.append(actions);
    }
  } else if (state.catalogVersion >= 3 && ['opening', 'judgment', 'night'].includes(state.phase)) {
    title.textContent = state.powers.length ? '行動を選ぶ' : state.phase === 'judgment' ? '結果を待つ' : '夜明けを待つ';
    desc.textContent = state.powers.length ? (state.phase === 'judgment' ? '最後の行動を決定してください。' : '時間内なら選び直せます。') : '時間が来ると村に結果が届きます。';
    if (!me.alive && state.phase === 'night' && !state.powers.length) {
      if (state.chatChannel === 'afterlife') desc.textContent = '夜明けまで「あの世チャット」で脱落した人同士で話せます。';
      else if (state.channel === 'afterlife') desc.textContent = '夜明けまで脱落した人同士でボイス通話できます。';
    }
  } else if (state.targets.length) {
    const vote = state.phase === 'vote';
    title.textContent = vote ? (state.runoff ? '決選投票' : '投票する') : ({ wolf: '襲撃する', seer: '占う', guard: '護衛する' })[state.role];
    desc.textContent = vote ? '最多票の人が処刑されます。自分以外の一人を選んでください。' : '今夜の対象を一人選んでください。';
    const group = node('div', undefined, 'btns');
    for (const p of state.players.filter(p => state.targets.includes(p.id))) {
      const el = button(p.name, () => send('choose', { target: p.id }), 'secondary');
      el.setAttribute('aria-pressed', String(state.choice === p.id));
      group.append(el);
    }
    body.append(group);
    if (state.choice) body.append(node('p', '選択済み：' + playerById(state.choice)?.name, 'choice-info'));
  } else {
    title.textContent = state.phase === 'night' ? '夜明けを待つ' : '投票を見守る';
    desc.textContent = state.phase === 'night' ? '夜が明けると、村に結果が届きます。' : '投票が終わると結果が表示されます。';
  }
}

let powerKey = '';
function drawPowers() {
  const powers = state.powers || [], selected = state.selected || [];
  const key = JSON.stringify([state.code, state.me, state.turn, connected, powers, selected]);
  if (key === powerKey) return;
  powerKey = key;
  const section = $('powers'); section.replaceChildren();
  for (const a of powers) {
    const form = node('form'), fields = [], prior = selected.find(m => m.id === a.id);
    form.dataset.ability = a.id;
    if (a.id === 'attack' && a.max === 1) {
      form.append(node('h3', '今夜、誰を噛みますか？'), node('p', '1票で襲撃が成立します。複数の候補は得票順、同数なら抽選です。', 'subtle'));
      const buttons = node('div', undefined, 'btns');
      for (const id of a.targets) {
        const target = button(seatName(id), () => send('power', { ability:'attack', ids:[id] }));
        target.setAttribute('aria-pressed', String(prior?.ids.includes(id) ?? false));
        buttons.append(target);
      }
      form.append(buttons);
      if (prior) form.append(button('噛み先を取り消す', () => send('cancelPower', { ability:'attack' })));
      section.append(form); continue;
    }
    form.append(node('b', a.label));
    for (let i = 0; i < a.max; i++) {
      const field = node('select'); field.required = i < a.min;
      field.setAttribute('aria-label', a.label + ' 対象' + (i + 1));
      field.append(option(i < a.min ? '相手を選ぶ' : '追加する相手（任意）', ''));
      for (const p of state.players.filter(p => a.targets.includes(p.id))) field.append(option(p.name, p.id));
      field.value = prior?.ids[i] ?? ''; fields.push(field); form.append(field);
    }
    const row = node('div', undefined, 'tool-row');
    const submit = node('button', prior ? '選択を更新' : a.max ? 'この相手に決定' : a.label, 'primary');
    submit.disabled = !connected;
    row.append(submit);
    if (prior) {
      row.append(node('span', '選択済み', 'choice-info'));
      if (['opening','night','vote','day'].includes(state.phase)) {
        const cancel = button('選択を取り消す', () => send('cancelPower', { ability: a.id }));
        cancel.type = 'button';
        cancel.disabled = !connected;
        row.append(cancel);
      }
    }
    form.append(row);
    form.onsubmit = e => {
      e.preventDefault();
      const ids = fields.filter(el => el.value).map(el => Number(el.value));
      if (new Set(ids).size !== ids.length) { notice('別々の相手を選んでください。'); return; }
      send('power', { ability: a.id, ids });
    };
    section.append(form);
  }
}

function scopeOf(s) {
  if (['opening', 'night'].includes(s.phase)) return s.turn + '/' + (s.chatChannel || '');
  if (['lobby', 'ended'].includes(s.phase)) return s.phase;
  return 'day';
}
function addLocalChat(id, kind, text, onlyMe = false) {
  const speaker = playerById(id);
  if (!speaker) return;
  if (kind === 'pack') {
    if (!state.pack?.includes(id)) return;
    packMessages.push({from:id, name:speaker.name, kind, text, onlyMe, time:Date.now(), day:state.day});
    if (packMessages.length > 100) packMessages.shift();
    if (id !== state.me && activeTab !== 'chat') { unreadChat = true; updateTabDots(); }
    drawPack(); return;
  }
  localChat.push({ from: id, name: speaker.name, kind, text, onlyMe, scope: scopeOf(state), time: Date.now(), day: state.day });
  if (localChat.length > 100) localChat.shift();
  drawChat();
}
async function sealedChat(kind, text, valid, pack = false) {
  const ws = socket, version = audienceVersion;
  const wireVersion = pack ? PACK_CHAT_VERSION : CHAT_VERSION;
  const current = () => connected && ws === socket && ws?.readyState === WebSocket.OPEN && version === audienceVersion && (pack || !pendingChannel) && valid();
  if (!current() || !(pack ? state.pack?.length : state.chatChannel) || (kind === 'caption' && state.channel !== state.chatChannel)) return false;
  const displayKind = pack ? 'pack' : kind;
  if (!call.hasChatListeners(wireVersion)) { addLocalChat(state.me, displayKind, text, true); return true; }
  const sent = await call.sendChat(kind, text, current, wire => {
    if (ws.bufferedAmount > 65536) return false;
    ws.send(wire); return true;
  }, wireVersion).catch(() => false);
  if (sent && current()) addLocalChat(state.me, displayKind, text);
  else if (current()) notice('送信できませんでした。相手の接続と鍵の確認状況を確認してください。');
  return sent;
}
$('sayForm').onsubmit = async e => {
  e.preventDefault();
  const field = $('sayText'), text = field.value.trim();
  if (!connected || !state.chatChannel || pendingChannel || !text) return;
  if (['day', 'appeal', 'defense'].includes(state.phase)) { send('say', { text }); field.value = ''; }
  else if (await sealedChat('typed', text, () => true) && field.value.trim() === text) field.value = '';
};
$('packForm').onsubmit = async e => {
  e.preventDefault();
  const field = $('packText'), text = field.value.trim();
  if (text && await sealedChat('typed', text, () => true, true) && field.value.trim() === text) field.value = '';
};

function drawPack() {
  const members = state.pack || [], active = members.length > 0;
  $('packChatCard').hidden = !active;
  $('packText').disabled = $('sendPack').disabled = !connected || !active;
  const names = members.map(id => seatName(id) + (id === state.me ? '（自分）' : '')).join('、');
  $('packAudience').textContent = active ? 'このチャットの参加者　' + names : '';
  $('packNames').hidden = $('openPack').hidden = !active;
  const mates = members.filter(id => id !== state.me).map(seatName);
  $('packNames').textContent = active ? '生存中の仲間の人狼　' + (mates.join('、') || '自分ひとり') : '';
  const feed = $('packFeed'), key = JSON.stringify(packMessages);
  if (feed.dataset.key !== key) {
    feed.dataset.key = key;
    feed.replaceChildren(...packMessages.map(messageRow));
    feed.scrollTop = feed.scrollHeight;
  }
}

const formatTime = new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit' });
let feedKey = '';
function messageRow(m) {
  const sender = (m.from ? playerById(m.from) : null) || state.players.find(p => p.name === m.name);
  const row = node('div', undefined, 'message');
  const body = node('div', undefined, 'msg-body');
  const meta = node('div', undefined, 'meta');
  const detail = [m.day ? m.day + '日目' : '', formatTime.format(m.time), m.kind === 'caption' ? '音声から' : '手入力', m.onlyMe ? '自分のみ' : ''].filter(Boolean).join(' · ');
  meta.append(node('b', m.name), node('small', detail));
  body.append(meta, node('p', m.text));
  row.append(makeAvatar(m.name, sender?.id ?? 1), body);
  return row;
}

function drawChat() {
  const scope = scopeOf(state), privateChannel = ['night', 'opening'].includes(state.phase);
  const messages = [
    ...(scope === 'day' || scope === 'ended' ? state.chat : []),
    ...localChat.filter(m => m.scope === scope || (scope === 'ended' && m.scope === 'day')),
  ].sort((a, b) => a.time - b.time);

  const key = JSON.stringify([scope, privateChannel && !state.chatChannel, messages]);
  const feed = $('chatFeed');
  if (key !== feedKey) {
    if (feedKey && messages.length > lastChatCount && activeTab !== 'chat') {
      unreadChat = true;
      updateTabDots();
    }
    lastChatCount = messages.length;
    feedKey = key;
    const atBottom = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 16;
    feed.replaceChildren(...messages.map(messageRow));
    if (atBottom) feed.scrollTop = feed.scrollHeight;

    const mini = $('miniChat');
    if (privateChannel && !state.chatChannel) {
      mini.replaceChildren(node('p', '夜の間、村全体のチャットはお休みです。', 'empty'));
    } else if (!messages.length) {
      mini.replaceChildren(node('p', 'まだ発言はありません。', 'empty'));
    } else {
      mini.replaceChildren(...messages.slice(-3).map(messageRow));
    }
  }

  const writable = connected && !!state.chatChannel && !pendingChannel;
  const pausedNight = privateChannel && !state.chatChannel;
  $('chatEmpty').hidden = !!messages.length;
  $('chatEmpty').textContent = pausedNight ? '夜の間、村全体のチャットはお休みです。' : 'まだ発言はありません。';
  const chTitle = privateChannel ? (state.chatChannel ? channelName(state.chatChannel) : '夜の休止中') : '村全体';
  $('chatHeading').textContent = privateChannel ? '夜の会話先の発言' : '村の発言';
  $('chatChannel').textContent = chTitle;
  $('sayLabel').textContent = writable ? chTitle + 'へのメッセージ' : '今は閲覧のみ';
  $('sayText').placeholder = writable ? chTitle + 'にメッセージ' : pausedNight ? '村全体の発言は昼に再開します' : '今は閲覧のみです';
  $('sayText').disabled = $('sendChat').disabled = !writable;
}

function drawClaimOptions() {
  const field = $('claimRole'), counts = plannedCounts(state);
  const ids = Object.keys(roles).filter(id => counts[id] > 0), key = JSON.stringify(ids);
  if (field.dataset.key === key) return;
  const prev = field.value;
  field.dataset.key = key;
  field.replaceChildren(option('役職を選ぶ', ''), ...ids.map(id => option(roles[id][0], id)));
  field.value = ids.includes(prev) ? prev : '';
}
$('coDay').onchange = () => {
  const day = Number($('coDay').value);
  selectedCoDay = day === state.day ? null : day;
  drawClaims();
};
$('claimRole').onchange = () => { if (state) drawClaims(); };
$('claimForm').onsubmit = e => {
  e.preventDefault();
  if ($('claimRole').value) send('claim', { role: $('claimRole').value });
};
$('retractClaim').onclick = () => send('claim', { role: null });
$('reportForm').onsubmit = e => {
  e.preventDefault();
  if ($('reportTarget').value) send('report', { kind: $('reportKind').value, target: Number($('reportTarget').value), result: $('reportResult').value });
};

const seatName = id => playerById(id)?.name || '';

function drawClaims() {
  drawClaimOptions();
  const day = selectedCoDay ?? state.day;
  const picker = $('coDay');
  if (picker.dataset.days !== String(state.day)) {
    picker.dataset.days = String(state.day);
    const days = Array.from({length:state.day}, (_, i) => state.day - i);
    picker.replaceChildren(...days.map(d => option(d + '日目', d)));
  }
  picker.value = String(day);
  picker.disabled = state.day < 2;
  const mini = [], rows = [], tallies = new Map();
  const showVotes = state.moderation.showVotes !== false;
  $('coVoteHead').hidden = !showVotes;
  const votes = (state.votes || []).filter(v => v.day === day);
  for (const p of state.players) {
    const latest = p.claims?.at(-1);
    const atDay = p.claims?.filter(e => e.day <= day).at(-1);
    const role = atDay?.role;
    if (role) tallies.set(role, (tallies.get(role) || 0) + 1);
    const label = p.name + (p.id === state.me ? '（自分）' : '') + (!p.alive ? '（脱落）' : '');
    if (latest?.role) {
      const li = node('li');
      li.append(node('span', p.name, 'claim-name'), node('strong', roles[latest.role][0]));
      mini.push(li);
    }
    const tr = node('tr'), th = node('th', label);
    th.scope = 'row';
    const claim = node('td', role ? roles[role][0] : '未CO');
    const report = (state.reports || []).findLast(r => r.day === day && r.from === p.id);
    if (report) claim.append(node('small', (report.kind === 'seer' ? '占い' : '霊能') + '報告　' +
      seatName(report.target) + '：' + (report.result === 'white' ? '白' : '黒'), 'co-verdict'));
    tr.append(th, claim);
    if (showVotes) {
      const cell = node('td');
      for (const v of votes) {
        const row = v.rows.find(r => r.voter === p.id);
        if (row) cell.append(node('div', (v.runoff ? '決選 → ' : '→ ') +
          (row.target === null ? '投票なし' : seatName(row.target)) + (row.voided ? '（無効）' : '')));
      }
      if (!cell.childElementCount) cell.textContent = votes.length ? '—' : '未開票';
      tr.append(cell);
    }
    rows.push(tr);
  }
  $('miniClaims').replaceChildren(...mini);
  $('miniClaimsEmpty').hidden = mini.length > 0;
  $('coRows').replaceChildren(...rows);

  const summaryEl = $('claimSummary');
  summaryEl.hidden = !tallies.size;
  summaryEl.replaceChildren(...Array.from(tallies, ([role, count]) => node('span', roles[role][0] + ' ' + count + '人', 'chip')));

  const me = playerById(state.me);
  const current = me?.claims.at(-1)?.role ?? null;
  const canClaim = connected && ['day', 'appeal', 'defense'].includes(state.phase) && !!state.chatChannel;
  $('claimLabel').textContent = (me ? me.name : 'あなた') + '（あなた）のCO';
  $('claimRole').disabled = !canClaim;
  $('retractClaim').disabled = !canClaim || !current;
  $('claimSubmit').disabled = !canClaim || !$('claimRole').value || current === $('claimRole').value;
  $('coHint').textContent = state.phase === 'lobby'
    ? 'ゲームが始まると昼にCOを宣言できます。'
    : canClaim
      ? '同じ日に名乗り直すと、その日のCOが更新されます。'
      : !me?.alive
        ? '脱落後はCO履歴を確認できます。'
        : ['appeal', 'defense'].includes(state.phase)
          ? '自分の発言の番にCOや撤回ができます。'
          : 'この場面ではCO履歴を確認できます。宣言と撤回は昼に行えます。';

  const reports = (state.reports || []).filter(r => r.day === day);
  $('reportsTitle').textContent = (day ? day + '日目の' : '') + '占い・霊能の結果報告';
  $('reportsCard').hidden = !canClaim && !reports.length;
  $('reportForm').hidden = !canClaim || day !== state.day;
  if ($('reportKind').dataset.claim !== (current || '')) {
    $('reportKind').dataset.claim = current || '';
    if (['seer','medium'].includes(current)) $('reportKind').value = current;
  }
  if (canClaim) {
    const field = $('reportTarget'), prev = field.value;
    const members = state.players.map(p => [p.id, p.name + (p.alive ? '' : '（脱落）')]);
    const key = JSON.stringify(members);
    if (field.dataset.members !== key) {
      field.dataset.members = key;
      field.replaceChildren(option('対象者を選ぶ', ''), ...members.map(([id, name]) => option(name, id)));
      field.value = prev;
    }
  }
  $('reportList').replaceChildren(...[...reports].reverse().map(r => {
    const li = node('li');
    li.append(
      node('span', r.day + '日目', 'subtle'),
      node('b', seatName(r.from)),
      node('span', 'の' + (r.kind === 'seer' ? '占い' : '霊能') + '報告：' + seatName(r.target)),
      node('span', r.result === 'white' ? '白' : '黒', 'chip ' + (r.result === 'white' ? 'white' : 'black'))
    );
    return li;
  }));
  $('reportsEmpty').hidden = reports.length > 0;
}

function drawRecords() {
  const votes = state.votes || [], ended = state.phase === 'ended';
  $('votesCard').hidden = state.moderation.showVotes === false || !votes.length && state.phase !== 'vote';
  const rounds = $('voteRounds'), key = JSON.stringify([state.code, votes]);
  if (rounds.dataset.key !== key) {
    rounds.dataset.key = key;
    const open = new Set([...rounds.querySelectorAll('details[open]')].map(d => d.dataset.round));
    rounds.replaceChildren(...[...votes].reverse().map((v, i) => {
      const details = node('details'), title = v.day + '日目・' + (v.runoff ? '決選投票' : '通常投票');
      details.dataset.round = title;
      details.open = i === 0 || open.has(title);
      const table = node('table'), head = table.createTHead().insertRow();
      for (const label of ['投票した人', '投票先']) { const th = node('th', label); th.scope = 'col'; head.append(th); }
      const body = table.createTBody();
      for (const { voter, target, voided } of v.rows) {
        const row = body.insertRow(), th = node('th', seatName(voter)); th.scope = 'row';
        row.append(th, node('td', target === null ? '投票なし' : seatName(target) + (voided ? '（開票時に無効）' : '')));
      }
      details.append(node('summary', title), node('p', v.result), table);
      return details;
    }));
  }
  $('recapCard').hidden = !ended;
  const days = $('recapDays');
  if (!ended) { days.replaceChildren(); delete days.dataset.key; return; }
  const recap = state.recap || [], recapKey = JSON.stringify([state.code, recap]);
  if (days.dataset.key === recapKey) return;
  days.dataset.key = recapKey;
  const byDay = new Map();
  const periods = { lobby: '配役', opening: '最初の夜', appeal: '朝', day: '昼', defense: '弁明', vote: '夕方', night: '夜', judgment: '追加行動' };
  for (const event of recap) {
    if (!byDay.has(event.day)) byDay.set(event.day, node('ol'));
    byDay.get(event.day).append(node('li', (periods[event.phase] || '') + '　' + event.text));
  }
  days.replaceChildren(...[...byDay].flatMap(([day, list]) => [node('h3', day ? day + '日目' : 'ゲーム開始時'), list]));
}

function channelName(key) {
  return ({ wolves: '人狼の会話', foxes: '妖狐の会話', zombies: 'ゾンビの会話', afterlife: 'あの世チャット' })[key] ||
    (key.startsWith('twins-') ? '双子の会話' : 'テレパシー ' + key.split('-')[1]);
}
function switchNightChannel(channel) {
  if (!connected || pendingChannel) return;
  audienceVersion++; captions.discard(); $('sayText').value = '';
  pendingChannel = { channel, turn: state.turn };
  releaseMic(); renderVoice(); drawChat(); send('talkChannel', { channel });
}
$('talkChannel').onchange = e => switchNightChannel(e.target.value);
$('voiceTalkChannel').onchange = e => switchNightChannel(e.target.value);

function guideButton(id, source) {
  const control = node('button', undefined, 'role-help');
  control.type = 'button';
  control.setAttribute('aria-label', roles[id][0] + 'の説明');
  control.setAttribute('aria-haspopup', 'dialog');
  control.append(svgIcon('help'));
  control.onclick = () => openRoleGuide(id, source);
  return control;
}
function lessonRows(guide, goalTitle = '勝つには') {
  return [
    node('dt', 'いつ、どう動く？'), node('dd', guide.play),
    node('dt', 'たとえば'), node('dd', guide.example),
    node('dt', goalTitle), node('dd', guide.win),
  ];
}
function showGuideText(id, personal) {
  const guide = roleGuide(id);
  $('roleGuideDialog').dataset.role = id;
  $('roleGuideKind').textContent = (personal ? '自分の本役職' : guide.sub ? 'サブ役職' : '本役職') + ' ／ ' + guide.group;
  $('roleGuideTitle').textContent = guide.name;
  $('roleGuideSummary').textContent = guide.summary;
  $('roleLesson').replaceChildren(...lessonRows(guide, personal ? 'この本役職の勝ち方' : '勝つには'));
}
function openRoleGuide(id, source) {
  const dialog = $('roleGuideDialog');
  dialog.dataset.source = source;
  showGuideText(id, source === 'self');
  $('privateRoleTurn').hidden = source !== 'self';
  $('privateRoleNotes').hidden = true;
  $('privateRoleNotes').open = source === 'self';
  $('roleNotes').replaceChildren();
  $('mySubGuides').replaceChildren();
  delete $('mySubGuides').dataset.key;
  if (source === 'self') drawPrivateRole();
  dialog.showModal();
  dialog.scrollTop = 0;
}
function currentRoleHint() {
  const actions = state.powers.map(p => '「' + p.label + '」');
  if (actions.length) return '「進行」で' + actions.join('、') + 'を選べます。';
  if (state.phase === 'vote' && state.targets.length) return state.choice
    ? '投票先を選びました。開票前なら「進行」で変更できます。' : '夕方の投票です。「進行」で投票先を一人選んでください。';
  if (!playerById(state.me)?.alive) return '今は脱落しています。これまでに届いた情報をここで読み返せます。';
  if (state.phase === 'appeal' || state.phase === 'defense') return state.appealQueue[0] === state.me
    ? '今はあなたが話す番です。話し終えたら「進行」から次の人に交代できます。' : '画面上部で発言順を確認できます。今の発言者の話を聞きましょう。';
  if (state.phase === 'day') return '今は自由討論です。昼の発言やCO表を手掛かりに、夕方の投票先を考えましょう。';
  return '今は自分で選ぶ行動はありません。次の場面を待ちましょう。';
}
function drawPrivateRole() {
  if ($('roleGuideDialog').dataset.role !== state.role) showGuideText(state.role, true);
  $('roleTurnText').textContent = currentRoleHint();
  const subs = $('mySubGuides'), ids = state.knownSubRoles || [];
  if (subs.dataset.key !== ids.join(',')) {
    subs.dataset.key = ids.join(',');
    subs.replaceChildren(...ids.map(id => {
      const entry = node('details'), guide = roleGuide(id), description = node('dl', undefined, 'role-lesson');
      description.append(...lessonRows(guide));
      entry.append(node('summary', 'サブ役職・' + guide.name), node('p', guide.summary), description);
      return entry;
    }));
  }
  const lines = [...(state.companions || []), ...state.players.filter(p => p.id !== state.me && p.role)
    .map(p => p.name + ' ― ' + roles[p.role][0]), ...state.notes.slice().reverse()];
  $('privateRoleNotes').hidden = !lines.length;
  $('roleNotes').replaceChildren(...lines.map(line => node('li', line)));
}
function drawRole() {
  const available = !!state.role && state.phase !== 'ended';
  $('roleCard').hidden = !available;
  for (const btn of document.querySelectorAll('[data-my-role]')) btn.hidden = !available;
  const dialog = $('roleGuideDialog');
  if (!dialog.open) return;
  if (dialog.dataset.source === 'self') {
    if (available) drawPrivateRole();
    else dialog.close();
  } else if (dialog.dataset.source === 'lineup' && !$('lineupDialog').open) dialog.close();
}

function drawSeats() {
  if (!state) return;
  const me = playerById(state.me);
  if (me) {
    const tone = avatarTone(me.id);
    $('myAvatar').textContent = avatarMark(me.name);
    $('myAvatar').className = 'avatar' + (tone ? ' t' + tone : '');
    $('myName').textContent = me.name;
    $('mySeatMeta').textContent = me.id === state.host ? '村主 · あなたの席' : 'あなたの席';
  }
  for (const [id, compact] of [['miniSeats', true], ['voiceSeats', false]]) {
    const items = state.players.map(p => {
      const isTalking = speaks.has(p.id);
      const li = node('li', undefined, (compact ? 'mini-person' : 'voice-seat') + (isTalking ? ' talking' : '') + (!p.alive ? ' fallen' : ''));
      li.dataset.seat = String(p.id);
      li.append(
        makeAvatar(p.name, p.id),
        node('b', p.name + (p.id === state.me ? '（自分）' : '')),
        node('small', seatStatusText(p, isTalking))
      );
      return li;
    });
    $(id).replaceChildren(...items);
  }
}

function renderVoice() {
  if (!state) return;
  const me = playerById(state.me);
  const channels = state.channels || [];
  const selectedChannel = pendingChannel?.channel || state.chatChannel || state.channel || '';
  for (const [labelId, selectId] of [['channelLabel', 'talkChannel'], ['voiceChannelLabel', 'voiceTalkChannel']]) {
    $(labelId).hidden = channels.length < 2;
    const selector = $(selectId);
    selector.replaceChildren(...channels.map(key => option(channelName(key), key)));
    selector.value = selectedChannel;
    selector.disabled = !connected || !!pendingChannel;
  }
  $('channel').textContent = pendingChannel
    ? '通話先を切り替えています。'
    : state.channel === 'village'
      ? '今は村全体に声が届きます。'
      : state.channel === 'afterlife'
        ? '声は脱落者にだけ届きます。'
        : state.channel
          ? channelName(state.channel) + 'に参加しています。'
          : state.phase === 'appeal' || state.phase === 'defense'
            ? '今は発言者の話を聞く時間です。'
            : !me.alive && state.phase === 'day'
              ? '生存者の声を聞けます。'
              : '今は音声が休止しています。';
  if (!me.alive && state.phase === 'night' && !state.channel) $('channel').textContent = 'この村では脱落者のボイスはオフです。';
  const textOnly = state.voiceEnabled === false;
  $('voiceControls').hidden = textOnly;
  $('captionSwitch').disabled = textOnly;
  if (textOnly) $('channel').textContent = '村全体のボイスはオフです。文字チャットで参加できます。';
  voice.setAllowed(connected && !pendingChannel && !!state.channel);
  voice.setTurn(captureVersion);
  $('mic').textContent = micBusy ? 'マイクを確認中…' : voice.stream ? '発言中 · 離して終了' : '押している間だけ話す';
  $('mic').disabled = !connected || !!pendingChannel || !state.channel;
  $('mic').setAttribute('aria-pressed', String(!!voice.stream));
  const playbackOn = !voice.playbackMuted && voice.context?.state === 'running';
  $('listen').textContent = playbackOn ? '相手の声を消音する' : '相手の声を再生する';
  const playbackStatus = playbackOn ? '再生オン。相手が話すと、この端末から声が流れます。'
    : voice.playbackMuted ? '消音中。この端末では相手の声を再生しません。'
    : '再生待ち。聞くだけで参加するときも、再生をオンにしてください。';
  if ($('listenStatus').textContent !== playbackStatus) $('listenStatus').textContent = playbackStatus;
  $('micHint').textContent = voice.stream
    ? 'マイクはオンです。'
    : micBusy
      ? '初回はブラウザでマイクを許可してください。'
      : 'マイクはオフです。聞くだけでも参加できます。ボタンを選び、スペースキーを押しても話せます。';
  $('captionSwitch').checked = captions.status !== 'off';
  $('captionHint').textContent = captions.status === 'loading'
    ? '日本語モデルを準備中です。通話はそのまま使えます。'
    : captions.status === 'ready'
      ? 'オン · 次に押して話すと、認識した文が通話相手のチャットに届きます。'
      : '初回は日本語モデル約50 MBを取得します。音声認識はこの端末で行います。';
  if (captions.active && !voice.stream) { captionVersion++; captions.discard(); }
  if (state.channel === 'afterlife' && !state.chatChannel) $('captionHint').textContent = 'この村のあの世チャットは音声のみです。文字起こしは休止します。';
}

function formatClock(deadline) {
  if (!deadline) return '00:00';
  const sec = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
}

function clock() {
  if (!state || document.hidden) return;
  const active = !!state.deadline;
  const text = formatClock(state.deadline);
  document.querySelectorAll('[data-timer-wrap]').forEach(el => { el.hidden = !active; });
  if (active) document.querySelectorAll('[data-clock]').forEach(el => { el.textContent = text; });
}

function drawPhaseHeaders() {
  const title = state.phase === 'vote' && state.runoff ? '決選投票' : PHASE_TITLES[state.phase] || '';
  const heroLabel = state.phase === 'lobby'
    ? '待合室'
    : state.phase === 'opening'
      ? '最初の夜'
      : state.phase === 'ended'
        ? (state.day ? state.day + '日目・決着' : '決着')
        : state.day + '日目';
  const overline = '月待ち村 ／ ' + (state.phase === 'lobby' ? '待合室' : state.day ? state.day + '日目' : '最初の夜');
  const alive = state.players.filter(p => p.alive).length;
  const total = state.players.length;
  const countHtml = state.phase === 'lobby'
    ? ['参加 ', total + ' / ' + (state.capacity ?? MAX_PLAYERS) + ' 人']
    : ['生存 ', alive + ' / ' + total + ' 人'];

  $('allOverline').textContent = overline;
  document.querySelectorAll('[data-stage-overline]').forEach(el => { el.textContent = overline; });
  document.querySelectorAll('[data-hero-label]').forEach(el => { el.textContent = heroLabel; });
  document.querySelectorAll('[data-phase-title]').forEach(el => { el.textContent = title; });

  $('allCount').replaceChildren(document.createTextNode(countHtml[0]), node('b', countHtml[1], 'count-number'));
  $('voiceCount').textContent = countHtml[0] + countHtml[1];
  $('stageStatus').textContent = title + ' · ' + countHtml[0] + countHtml[1];

  const [speaker, next] = speakingOrder(state);
  const strip = $('speakerStrip');
  strip.hidden = !connected || !speaker;
  if (!strip.hidden) {
    const mine = speaker.id === state.me;
    $('finishMySpeech').hidden = !mine;
    strip.classList.toggle('my-turn', mine);
    const turnText = {
      speakerLabel: (state.phase === 'appeal' ? '朝のアピール' : '決選前の弁明') + ' · ' + (mine ? 'あなたの番' : 'いま話す人'),
      speakerName: speaker.name + 'さん',
      speakerNext: next ? '次に話す人　' + next.name + 'さん' + (next.id === state.me ? '（あなた）' : '') : 'このあと　' + (state.phase === 'appeal' ? '自由討論' : '決選投票'),
    };
    for (const [id, value] of Object.entries(turnText)) if ($(id).textContent !== value) $(id).textContent = value;
  }
  const noteEl = $('heroNote');
  if (state.phase === 'ended') {
    noteEl.textContent = state.winner === '全滅' ? '村は全滅しました' : state.winner + 'の勝利';
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
  }

  const arrow = node('span', '→');
  arrow.setAttribute('aria-hidden', 'true');
  $('allStageBtn').replaceChildren(document.createTextNode((state.phase === 'lobby' ? '配役・開始を開く' : '進行を開く') + ' '), arrow);
}

function drawVillageUpdates() {
  const news = state.news || [];
  $('newsCard').hidden = state.phase === 'lobby';
  const feed = $('newsFeed'), key = JSON.stringify(news);
  if (feed.dataset.key !== key) {
    feed.dataset.key = key;
    feed.replaceChildren(...news.slice().reverse().map(e => {
      const li = node('li');
      li.append(node('small', e.day ? e.day + '日目' : '開始時'), node('span', e.text));
      return li;
    }));
    if (!news.length) feed.append(node('li', 'まだ処刑・夜の犠牲者・COはありません。', 'subtle'));
    $('stageNews').replaceChildren(...Array.from(feed.children, li => li.cloneNode(true)));
    feed.scrollTop = 0;
  }
  drawPack();
  const readings = state.readings || [];
  const expectsReading = ['medium','seer'].includes(state.role);
  $('personalCard').hidden = !readings.length && !state.pack?.length && !expectsReading;
  $('readingTitle').hidden = $('lastReading').hidden = !readings.length && !expectsReading;
  $('lastReading').textContent = readings.at(-1) || (state.role === 'medium' ? 'まだ霊能結果はありません。処刑があるとここに届きます。' : '初日の朝に占い結果が届きます。');
  $('earlierReadings').hidden = readings.length < 2;
  $('earlierReadings').querySelector('ul').replaceChildren(...readings.slice(0,-1).reverse().map(s => node('li',s)));
  const ballots = state.packVotes || [];
  $('packBallots').hidden = !ballots.length;
  $('packBallots').textContent = ballots.length ? '仲間の噛み先　' + ballots.map(v => seatName(v.from) + ' → ' + v.targets.map(seatName).join('・')).join(' ／ ') : '';
  $('timeoutHint').hidden = !state.moderation.powerTimeout || !state.powers.length || !playerById(state.me)?.alive;
  $('timeoutHint').textContent = 'この村では、能力を選ばず時間切れになると突然死します。' +
    (state.phase === 'vote' ? '投票中に使える役職の能力を選んでください。' : state.pack?.length && state.phase === 'night' ? '仲間の噛み先の投票も有効です。' : '');
}

$('finishMySpeech').onclick = () => send('nextSpeaker');
$('cutScene').onclick = () => send('cut');
$('extendDay').onclick = () => send('extend');
$('forceScene').onclick = () => send('scene', {phase:$('sceneTarget').value});
function drawHostControls() {
  const show = state.host === state.me && !!state.deadline;
  $('hostControls').hidden = !show;
  if (!show) return;
  $('forceScene').disabled = $('cutScene').disabled = $('extendDay').disabled = !connected;
  const remaining = state.moderation.extensions - state.extensionsUsed;
  $('extendDay').hidden = state.phase !== 'day' || state.day > 2 || !(remaining > 0);
  $('extendDay').textContent = '昼を60秒延長（残り' + remaining + '回）';
  const field = $('sceneTarget');
  if (field.dataset.phase !== state.phase) {
    field.dataset.phase = state.phase;
    field.replaceChildren(...['day','vote','night'].filter(p => p !== state.phase).map(p => option(PHASE_TITLES[p],p)));
  }
}

function render() {
  updateLineupEditor();
  $('homeScreen').hidden = true;
  $('room').hidden = false;
  updateBoard();
  drawPhaseHeaders();
  drawOverviewAlert();
  drawLineup();
  drawAction();
  drawHostControls();
  drawVillageUpdates();
  drawModeration();
  drawPowers();
  drawRole();
  drawSeats();
  renderVoice();
  drawChat();
  drawClaims();
  drawRecords();
  clock();
  paintVisibleScenes();
  updateTabDots();

  const requests = state.joinRequests || [];
  $('requestsCard').hidden = !requests.length;
  $('joinRequests').replaceChildren(...requests.map(q => {
    const entry = node('div'), row = node('div', undefined, 'tool-row');
    row.append(button('承認', () => send('approve', { requestId: q.id }), 'primary'), button('見送る', () => send('decline', { requestId: q.id }), 'secondary'));
    entry.append(node('b', q.name), node('p', q.number), row);
    return entry;
  }));

  $('historyCard').hidden = !state.log.length && !state.news?.length;
  $('history').replaceChildren(...[...state.log].reverse().map(line => node('li', line)));
}

$('entryForm').onsubmit = async e => {
  e.preventDefault();
  if ($('entryFields').disabled) return;
  const name = $('name').value.trim(), invitation = parseInvite($('code').value.trim());
  if (!name || [...name].length > 16) { notice('名前は1〜16文字で入力してください。'); return; }
  if (mode === 'join' && !invitation) { notice('鍵付きの招待リンク全体を入力してください。'); return; }
  const type = mode, voiceEnabled = $('createVoice').value === 'on';
  const plan = type === 'create' ? { voiceEnabled } : {};
  if (type === 'create' && $('createCapacity').value) plan.capacity = Number($('createCapacity').value);
  setEntryBusy(true);
  sfx.unlock();
  if (type === 'join' || voiceEnabled) voice.listen().catch(() => {});
  save('tsukimachi-name', name);
  try {
    if (seat) await forgetSeat(seat.id);
    seat = await createSeat();
    roomSecret = type === 'create' ? newSecret() : invitation.secret;
    connect({ type, name, code: type === 'join' ? invitation.code : '', ...plan });
  } catch {
    setEntryBusy(false);
    notice('安全な入村には、端末の鍵を保存できるブラウザが必要です。');
  }
};
$('createTab').onclick = () => setMode('create');
$('joinTab').onclick = () => setMode('join');

const releaseMic = bindPushToTalk($('mic'), async () => {
  const version = ++captureVersion;
  micBusy = true; renderVoice();
  try {
    await voice.enable();
    if (version === captureVersion && voice.stream && state?.chatChannel && state.chatChannel === state.channel) {
      const who = audienceVersion, consent = captionVersion;
      captions.begin(words => {
        const valid = () => who === audienceVersion && consent === captionVersion && captions.status === 'ready';
        if (!valid()) return;
        for (const text of words.match(/.{1,100}/gu) || []) void sealedChat('caption', text, valid);
      });
    }
  } catch {
    if (version === captureVersion) { releaseMic(); notice('ブラウザのマイク許可と入力機器を確認して押し直してください。'); }
  } finally {
    if (version === captureVersion) { micBusy = false; renderVoice(); }
  }
}, finish => {
  if (finish) captions.end();
  else { captionVersion++; captions.discard(); }
  captureVersion++; micBusy = false; voice.disable(); renderVoice();
});

$('captionSwitch').onchange = e => {
  captionVersion++;
  if (e.target.checked) captions.enable();
  else captions.disable();
};
$('cancelRequest').onclick = () => finishRequest('入村申請を取り消しました。');
$('listen').onclick = async () => {
  const mute = !voice.playbackMuted && voice.context?.state === 'running';
  voice.setPlaybackMuted(mute);
  if (!mute) {
    try { await voice.listen(); }
    catch { notice('相手の声を再生できませんでした。もう一度「相手の声を再生する」を押してください。'); }
  }
  renderVoice();
};
for (const btn of document.querySelectorAll('[data-my-role]')) btn.onclick = () => {
  if (state?.role && state.phase !== 'ended') openRoleGuide(state.role, 'self');
};
$('closeRoleGuide').onclick = () => $('roleGuideDialog').close();
$('roleGoStage').onclick = () => { $('roleGuideDialog').close(); nav('stage', true); };
$('roleGuideDialog').onclose = () => {
  if ($('roleGuideDialog').open) return;
  for (const id of ['roleGuideKind','roleGuideTitle','roleGuideSummary','roleLesson','roleTurnText','roleNotes','mySubGuides']) $(id).replaceChildren();
  delete $('roleGuideDialog').dataset.role;
  delete $('roleGuideDialog').dataset.source;
};
const openLeave = () => $('leaveDialog').showModal();
$('leave').onclick = openLeave;
$('mobileLeaveBtn').onclick = openLeave;
$('railBrand').onclick = openLeave;
$('cancelLeave').onclick = () => $('leaveDialog').close();
$('confirmLeave').onclick = () => {
  $('leaveDialog').close();
  if (connected) send('leave');
  else { exitRoom(); notice('この画面の参加情報を削除しました。'); }
};
const openHelp = () => $('help').showModal();
$('helpBtn').onclick = openHelp;
$('roomHelpBtn').onclick = openHelp;
$('mobileHelpBtn').onclick = openHelp;
$('closeHelp').onclick = () => $('help').close();
$('verifyPeople').onclick = async () => {
  if (!state) return;
  const items = await Promise.all(state.players.map(async p => [
    node('dt', p.name + (p.id === state.me ? '（自分）' : '')),
    node('dd', p.id === state.me || call?.peers.get(p.id)?.keys ? await safetyNumber(p.peer.identity) : '通話用の鍵の照合待ち'),
  ]));
  $('fingerprints').replaceChildren(...items.flat());
  $('verifyDialog').showModal();
};
$('closeVerify').onclick = () => $('verifyDialog').close();

function pauseCaptions() {
  captionVersion++;
  if (captions.status !== 'off') {
    restoreCaptions = true;
    captions.disable();
  }
}
addEventListener('pagehide', () => { broadcast?.postMessage({type:'board', board:null}); pauseCaptions(); voice.disable(); clearSound(); });
function refreshOnReturn() {
  if (!session || document.hidden) return;
  if (restoreCaptions) {
    restoreCaptions = false;
    if (state && state.voiceEnabled !== false) captions.enable();
  }
  if (voice.context && !voice.playbackMuted && voice.context.state !== 'running') voice.listen().catch(() => {});
  if (socket?.readyState === WebSocket.CONNECTING || socket?.readyState === WebSocket.OPEN && !connected) {
    const ws = socket;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { if (ws === socket && !connected && !document.hidden) reconnectOnReturn(); }, 8000);
    return;
  }
  if (connected && socket?.readyState === WebSocket.OPEN) {
    const ws = socket;
    clearTimeout(refreshTimer);
    ws.send(JSON.stringify({type:'refresh'}));
    refreshTimer = setTimeout(() => { if (ws === socket && !document.hidden) reconnectOnReturn(); }, 4000);
  } else reconnectOnReturn();
}
function reconnectOnReturn() {
  const previous = socket;
  connected = false; releaseMic(); clearSound(); call?.close();
  if (state) render();
  connect({type:'resume', ...session});
  previous?.close();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseCaptions(); else refreshOnReturn(); });
addEventListener('online', refreshOnReturn);
addEventListener('pageshow', e => { if (e.persisted) refreshOnReturn(); renderVoice(); publishBoard(); });

function drawGuide() {
  const query = $('guideSearch').value.trim(); $('guide').replaceChildren();
  for (const [group, ids] of Object.entries(roleGroups)) {
    const matches = ids.filter(id => roles[id][0].includes(query)); if (!matches.length) continue;
    const details = node('details'), list = node('dl'); details.open = !!query;
    details.append(node('summary', group + '（' + matches.length + '）'), list);
    for (const id of matches) {
      const [name, desc] = roles[id];
      const title = node('dt', name + (overlays.has(id) ? '（サブ役職）' : ''));
      title.append(guideButton(id, 'catalog'));
      list.append(title, node('dd', desc));
    }
    $('guide').append(details);
  }
  if (!$('guide').children.length) $('guide').append(node('p', '該当する役職がありません。'));
}
$('guideSearch').oninput = drawGuide;
drawGuide();

$('name').value = load('tsukimachi-name') || '';
$('code').value = initialLink;
setMode(mode);
nav('all');
drawVillage(document.querySelector('.scene'));
setInterval(clock, 250);

if (invite && load(storageKey(invite))) {
  setEntryBusy(true);
  try {
    const saved = JSON.parse(load(storageKey(invite)));
    const identity = await readSeat(saved.seatId);
    if (!identity || !saved.secret || saved.code !== invite) throw Error();
    seat = { id: saved.seatId, identity };
    roomSecret = saved.secret;
    session = { code: invite, token: saved.token, name: saved.name };
    connect({ type: 'resume', ...session });
  } catch {
    save(storageKey(invite), null);
    setEntryBusy(false);
    notice('元の招待リンクを開いてください。');
  }
}
