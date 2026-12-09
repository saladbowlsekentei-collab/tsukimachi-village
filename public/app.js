import { roles, wolfKinds, reportKindsForClaim, reportMoment, reportTitles, isChatDeclaration, villageChatPause, scanName, roleGroups, baseRoles, firstVictim, overlays, seatsIn, draftProblem, customProblem, extensionBands, recommendations, recommended, villageTitle, MAX_PLAYERS } from './rules.js';
import { Voice } from './audio.js';
import { CUE_LIST, SoundEffects, sceneCue } from './sfx.js';
import { AFTER_CUE, Announcer, VOICE_LINES, discussionWarning, rememberScene, voiceLines } from './voice.js';
import { drawVillage, paintHeroScene, sceneMood } from './village.js';
import { CHAT_VERSION, newEndpoint, newSecret, safetyNumber, signChallenge } from './secure.js';
import { createSeat, readSeat, forgetSeat, rememberSession, savedSessions, readHistory, writeHistory, readMutes, writeMutes } from './seat.js';
import { PrivateCall, audienceChanged, privateRooms, roomVersion } from './private-call.js';
import { bindMicToggle } from './mic-toggle.js';
import { LocalCaptions } from './captions.js';
import { drawProgressTable, drawVillageBulletin, isLossNews, lossStamp, plannedCounts, publicBoard, speakingOrder } from './board.js';
import {drawResultHistory, drawResultSummary, otherRoleNotes, privateRoleNotices, readingTime} from './role-results.js';
import {publicNoticeTitles, resetDeclarations, updateDeclarations} from './declarations.js';
import { isAutomaticAttack, needsRoleChoice, roleGuide } from './role-guide.js';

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
  opening: '初夜・相手決め',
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

let mode = invite ? 'join' : 'find', state = null, socket = null, session = null;
// どこから村に入ったか。invite＝招待リンク、public＝村の一覧、create＝自分で作った。
let entryKind = 'invite';
// 村を作って募集する時に、待合室へ入ってすぐ送る配役。
let createPlan = null;
// 自分の端末でだけ声を消した相手。席ではなく端末の鍵で覚えるので、席が入れ替わっても別の人は消さない。
const mutedPeers = new Set();
const isMuted = p => !!p?.peer && mutedPeers.has(p.peer.identity);
function saveMutes() {
  if (!seat || replacedWindow(seat.owner, seat.id)) return;
  try { writeMutes(seat.id, voice.playbackMuted, mutedPeers); }
  catch { notice('消音設定は、この画面を開いている間だけ有効です。'); }
}
let villageCards = [], villagesLoaded = false, viewedVillage = null;
let unseatOpen = false, unseatArmed = null, unseatTimer;
let activeTab = 'all', selectedChat = 'main';
let declarationPanel = null;
let mainReply = null;
const unreadChats = new Set(), roomChats = new Map();
let connected = false, micBusy = false, reconnectTimer, retry = 0, toastTimer;
let restoreCaptions = false;
let refreshTimer, refreshId = 0, pendingRefresh = null, selectedCoDay = null;
let seat, roomSecret, call, pendingChannel, captureVersion = 0;
let storageWarning = false, historyReadable = true, pendingSay = null;
const ownerKey = id => 'tsukimachi-window:' + id;
function claimWindow() {
  seat.owner = crypto.randomUUID();
  try { localStorage.setItem(ownerKey(seat.id), seat.owner); } catch {}
}
function replacedWindow(owner, id) {
  try {
    const current = localStorage.getItem(ownerKey(id));
    return owner && current && current !== owner;
  } catch { return false; }
}
function lostWindow() {
  if (!seat?.owner || !replacedWindow(seat.owner, seat.id)) return false;
  exitRoom(false);
  notice('別の画面で村に復帰しました。');
  return true;
}
addEventListener('storage', e => { if (seat && e.key === ownerKey(seat.id)) lostWindow(); });
let pendingVoice = null;
let audienceVersion = 0, captionVersion = 0, localChat = [], moderationKey = '';
const captions = new LocalCaptions(renderVoice, notice);
const sfx = new SoundEffects();
// 案内の声。効果音と同じ AudioContext を使い、音量と入り切りは別に持つ。
const announcer = new Announcer({ getContext: () => sfx.ensureContext() });
let lastScene = null, warnedDeadline = 0;
const voicePins = new Map();
const speaks = new Map();
let pendingLineup = null;
let broadcast = null, boardSnapshot = null, boardKey = '', plannedKey = '';
const broadcastKey = code => 'tsukimachi-board-window:' + code;

// スマホは、聞いているだけで触らないでいると画面が消え、通話と接続が切れる（だれかの接続が切れるたびに、
// 話している人のマイクも切れる）。村にいる間は画面を点けたままにする。対応していない端末では何もしない。
let screenLock = null, screenLockBusy = false;
async function keepScreenOn() {
  if (!state || screenLock || screenLockBusy || document.hidden || !navigator.wakeLock?.request) return;
  screenLockBusy = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { if (screenLock === lock) screenLock = null; });
    if (state) screenLock = lock; else lock.release().catch(() => {});
  } catch {} finally { screenLockBusy = false; }
}
function releaseScreen() {
  const lock = screenLock;
  screenLock = null;
  lock?.release().catch(() => {});
}
// Unlock Web Audio smoothly on the first user gesture so scene transition cues play reliably.
function onGesture(event) {
  sfx.unlock(); announcer.unlock();
  // 再読み込みで村に戻った直後は、相手の声を鳴らす準備がまだ無い。自分で消していなければ、最初の操作で聞こえる状態に戻す。
  if (event.target !== $('listen') && event.target !== $('startListening')) resumePlayback();
  keepScreenOn();
}
document.addEventListener('pointerdown', onGesture, { passive: true });
document.addEventListener('pointerup', event => { if (event.pointerType !== 'mouse') onGesture(event); }, { passive: true });
document.addEventListener('keydown', onGesture, { passive: true });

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

$('voiceGuideSwitch').checked = announcer.isEnabled();
$('voiceGuideSwitch').onchange = e => {
  announcer.setEnabled(e.target.checked);
  if (e.target.checked) announcer.unlock();
};
for (const [id, label, line] of VOICE_LINES) {
  const btn = node('button', label, 'secondary');
  btn.type = 'button';
  btn.title = line;
  btn.onclick = async () => {
    if (!await announcer.say([id], { force: true })) notice('案内の声を再生できませんでした。通信の状態を確かめて、もう一度お試しください。');
  };
  $('voiceGuideButtons').append(btn);
}

// Build 5-tab navigation rail matching the mockup.
const tabDots = new Map();
for (const [id, label, symbol] of TABS) {
  const tab = node('button', undefined, 'tab');
  tab.type = 'button';
  tab.id = 'tab-' + id;
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', 'view-' + id);
  const dot = node('span', undefined, 'tab-dot');
  if (id === 'chat') dot.append(node('span', '未読あり', 'sr'));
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
  btn.onclick = () => {
    if (btn.dataset.open === 'chat') selectChat(btn.id === 'openPrivateChat' ? privateRooms(state)[0]?.id : 'main');
    nav(btn.dataset.open, true);
    if (btn.id === 'openVillageChat' && !$('dayChatArchive').hidden) {
      $('dayChatArchive').open = true;
      $('dayChatArchive').scrollIntoView({block:'nearest'});
    }
  };
});
$('composerHistory').onclick = () => nav('chat', true);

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
  tabDots.get('stage').hidden = activeTab === 'stage' || !hasRequests;
  tabDots.get('chat').hidden = !unreadChats.size;
  tabDots.get('all').hidden = activeTab === 'all' || !(needsRoleChoice(state) || myTurn);
  tabDots.get('voice').hidden = true;
  tabDots.get('co').hidden = true;
}

function updateMastTitle() {
  if (state && state.phase !== 'lobby') {
    $('mastTitle').textContent = state.phase === 'night' && !state.day ? '初夜' : state.phase === 'vote' && state.runoff ? '決選投票' : PHASE_TITLES[state.phase];
    return;
  }
  $('mastTitle').textContent = ({all:'村の全体', stage:state?.phase === 'lobby' ? '村の準備' : '村の進行記録', voice:'通話席', chat:'チャット', co:'CO表'})[activeTab];
}

function nav(id, focus = false) {
  if (!TABS.some(([key]) => key === id)) return;
  if ($('room').classList.contains('in-play')) {
    const sheet = $('playCoSheet');
    activeTab = id;
    if (sheet.open && id !== 'co') sheet.close();
    const journal = $('playJournal'), voicePanel = $('playVoice');
    journal.open = id === 'stage';
    voicePanel.open = id === 'voice';
    if (journal.open) drawJournal();
    if (id === 'co' && narrowBallot.matches && !sheet.open) {
      releaseMic();
      sheet.showModal();
    }
    if (id === 'chat') {
      clearChatNotice();
      unreadChats.delete(selectedChat);
      drawChatPicker();
    }
    placeSpeakerControls();
    const targets = {all:'playBoard',stage:'historyCard',voice:'voiceCard',chat:selectedChat === 'main' ? 'chatCard' : 'privateChatCard',co:'closePlayCo'};
    const target = id === 'co' && !narrowBallot.matches ? $('playCoDetails').querySelector('summary') : $(targets[id]);
    if (focus) target.focus({preventScroll:true});
    if (id === 'all') $('workspace').scrollTop = 0;
    else target.scrollIntoView({block:'start'});
    updateTabDots();
    saveHistory();
    return;
  }
  const changed = activeTab !== id;
  if (changed) declarationPanel = null;
  activeTab = id;
  updateMastTitle();
  for (const [key] of TABS) {
    const selected = key === id, tab = $('tab-' + key);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $('view-' + key).hidden = !selected;
  }
  if (state) placeSpeakerControls();
  if (id === 'stage' && state) drawJournal();
  if (state && (id === 'all' || id === 'co')) drawClaims();
  if (id === 'chat' && state) {
    clearChatNotice();
    unreadChats.delete(selectedChat);
    drawChatPicker();
    const feed = selectedChat === 'main' ? $('chatFeed') : $('privateFeed');
    feed.scrollTop = feed.scrollHeight;
  }
  updateTabDots();
  if (focus) $('tab-' + id).focus();
  $('workspace').scrollTop = 0;
  paintVisibleScenes();
  if (changed) saveHistory();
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
$('overviewBroadcast').onclick = $('openBroadcast').onclick = () => {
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
  if (!p.alive) return isTalking ? '発言中' : '';
  if (!p.connected) return '離席中';
  if (isMuted(p)) return '声を消しています';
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
    if (version === captureVersion && ws === socket && bytes && voice.stream && connected &&
        ws.readyState === WebSocket.OPEN && ws.bufferedAmount <= 65536) {
      ws.send(bytes);
      speaking(state.me);
    }
  }).catch(() => {
    if (version === captureVersion) { releaseMic(); notice('音声を暗号化できないためマイクを停止しました。'); }
  });
}, speaking, renderVoice);

function resumePlayback() {
  if (connected && state?.voiceEnabled !== false && !document.hidden && !voice.playbackMuted && voice.context?.state !== 'running') {
    voice.listen().catch(() => {});
  }
}

function setMode(next) {
  mode = next;
  for (const [id, key] of [['findTab', 'find'], ['createTab', 'create'], ['joinTab', 'join']]) $(id).setAttribute('aria-pressed', mode === key);
  const waiting = !$('waiting').hidden;
  $('villageBrowser').hidden = waiting || mode !== 'find';
  $('entryForm').hidden = waiting || mode === 'find';
  $('codeField').hidden = mode !== 'join';
  $('code').required = mode === 'join';
  $('name').required = mode !== 'find';
  $('createVoiceField').hidden = $('createKindField').hidden = mode !== 'create';
  syncCreateFields();
  if (mode === 'find') refreshVillages();
}
// 村を作る時の「友達だけ／参加者を募集する」で、出す欄と言葉を切り替える。
function syncCreateFields() {
  const recruit = mode === 'create' && $('createKind').value === 'recruit';
  $('createLineupField').hidden = !recruit;
  $('createCapacityField').hidden = mode !== 'create' || recruit;
  $('enter').textContent = mode === 'join' ? '入村を申請する' : recruit ? '村をつくって募集する' : '村をつくる';
  $('entryHint').textContent = mode === 'join' ? '友達から届いた招待リンクで申請し、村主の承認を待ちます。'
    : recruit ? '村を作ると、すぐ「いま遊べる村」の一覧に出ます。人数がそろったら、あなたが「ゲームを始める」を押します。'
    : '村を作ったあと、待合室で配役を選んだり、友達を招待したりできます。';
  if (!recruit) return;
  const size = Number($('createSize').value), picked = $('createRecommend').value;
  const choices = recommendations.filter(([id]) => recommended(id, size));
  $('createRecommend').replaceChildren(...choices.map(([id, name]) => option(id === 'standard' && size === 5 ? 'はじめての5人村（スタンダード）' : name, id)));
  $('createRecommend').value = choices.some(([id]) => id === picked) ? picked : 'standard';
  const [, , about] = recommendations.find(([id]) => id === $('createRecommend').value);
  $('createLineupSummary').textContent = lineupText(recommended($('createRecommend').value, size)) + '。' + about;
}
function setEntryBusy(busy) {
  $('resumeSeats').disabled = busy;
  $('entryFields').disabled = $('findTab').disabled = $('createTab').disabled = $('joinTab').disabled = $('villageFields').disabled = busy;
}
function showWaiting(visible, expiresAt) {
  $('waiting').hidden = !visible;
  $('entryTabs').hidden = visible;
  $('entryForm').hidden = visible || mode === 'find';
  $('villageBrowser').hidden = visible || mode !== 'find';
  $('waitingNumber').textContent = '';
  $('copyNumber').disabled = true;
  if (visible) {
    $('waitingDeadline').textContent = Number.isFinite(expiresAt)
      ? '承認期限は ' + new Date(expiresAt).toLocaleTimeString('ja-JP') + ' です（申請から3分）。'
      : '申請は3分間有効です。';
    $('waitingTitle').focus();
  }
}

$('copyNumber').onclick = async () => {
  const field = $('waitingNumber'), number = field.textContent;
  if (!number) return;
  try {
    await navigator.clipboard.writeText(number);
    if (field.textContent === number) notice('確認番号をコピーしました。');
  } catch {
    if (field.textContent !== number) return;
    const range = document.createRange();
    range.selectNodeContents(field);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    notice('選択した確認番号をコピーしてください。');
  }
};

// 配役を「市民3・人狼1・占い師1」の形にする。並びは役職表の順。
function lineupText(counts) {
  return Object.keys(roles).filter(id => counts?.[id] > 0).map(id => roles[id][0] + counts[id]).join('・');
}
const voiceText = v => v.voice ? '声を聞きながら文字でも返せます' : '全員が文字で遊ぶ村';
const morningText = v => v.appeals === 'off' || v.seats < v.minPlayers ? '自由討論から' : v.appeals === 'daily' ? '毎朝、席順で発言' : '初日は席順で発言';
const needText = v => 'あと' + (v.seats - v.players) + '人で開始';
// サーバーから届いた一覧のうち、形の合う物だけを使う。
function usableCard(v) {
  return v && typeof v.code === 'string' && typeof v.host === 'string' && Number.isInteger(v.players) && Number.isInteger(v.seats) &&
    v.seats > v.players && v.counts && typeof v.counts === 'object' && !draftProblem(v.counts) && seatsIn(v.counts) === v.seats &&
    ['off', 'first', 'daily'].includes(v.appeals) && [v.minPlayers, v.seconds, v.discussion, v.voteSeconds, v.nightSeconds].every(Number.isInteger);
}
async function refreshVillages() {
  if (state || $('homeScreen').hidden) return;
  try {
    const response = await fetch('/villages', { cache: 'no-store' });
    if (!response.ok) throw Error();
    const list = (await response.json()).villages;
    villageCards = Array.isArray(list) ? list.filter(usableCard) : [];
    villagesLoaded = true;
  } catch {
    if (!villagesLoaded) villageCards = [];
  }
  drawVillages();
}
function drawVillages() {
  $('villages').replaceChildren(...villageCards.map(v => {
    const item = node('li', undefined, 'village-card'), head = node('div', undefined, 'village-head');
    const tags = node('div', undefined, 'chip-row'), foot = node('div', undefined, 'village-foot');
    head.append(node('b', villageTitle(v.counts)), node('span', needText(v), 'village-need' + (v.seats - v.players === 1 ? ' soon' : '')));
    tags.append(...[lineupText(v.counts), voiceText(v), morningText(v)].map(text => node('span', text, 'chip')));
    const open = node('button', 'この村を見る', 'primary');
    open.type = 'button';
    open.onclick = () => showVillage(v);
    foot.append(node('span', '村主　' + v.host, 'subtle'), open);
    item.append(head, tags, foot);
    return item;
  }));
  $('villagesHint').hidden = !villageCards.length;
  $('villagesEmpty').hidden = !!villageCards.length;
  $('villagesEmpty').textContent = villagesLoaded
    ? 'いま参加者を募集している村はありません。「村をつくる」で自分の村を開いて、参加者を募集できます。'
    : '村の一覧を読み込めませんでした。「更新」を押すか、少し待ってからお試しください。';
}
// 村の決まりを読む画面。読んでニックネームを入れると、承認なしで待合室に入る。
function showVillage(v) {
  viewedVillage = v;
  $('villageName').textContent = villageTitle(v.counts);
  $('villageHost').textContent = '村主　' + v.host;
  $('villageNeed').textContent = 'いま' + v.players + '人　' + needText(v);
  const lineup = node('dd');
  for (const id of Object.keys(roles).filter(id => v.counts[id] > 0)) {
    const role = node('button', roles[id][0] + ' ' + v.counts[id], 'chip role-link');
    role.type = 'button';
    role.title = roles[id][0] + 'の説明を読む';
    role.onclick = () => openRoleGuide(id, 'catalog');
    lineup.append(role);
  }
  const first = morningText(v) === '自由討論から' ? '朝は全員で話し始める' : (v.appeals === 'daily' ? '毎朝' : '初日の朝は') + '席順で一人' + v.seconds + '秒';
  $('villageRules').replaceChildren(
    node('dt', '配役（押すと説明が読めます）'), lineup,
    node('dt', '話し方'), node('dd', v.voice ? '声を聞きながら、文字でも返せます。マイクが無くても遊べます。' : '全員が文字だけで遊びます。マイクは使いません。'),
    node('dt', '進み方'), node('dd', '初夜 → ' + first + ' → 話し合い' + v.discussion + '分 → 投票' + v.voteSeconds + '秒 → 夜' + v.nightSeconds + '秒'),
    node('dt', 'おやくそく'), node('dd', '暴言を言わない。本名や連絡先を聞き出さない。合わない相手の声は「通話」で一人ずつ消せます。'),
  );
  $('villageNick').value = $('name').value || load('tsukimachi-name') || '';
  $('villageNote').hidden = true;
  $('villageDialog').showModal();
  $('villageDialog').scrollTop = 0;
}
function villageProblem(text) {
  $('villageNote').textContent = text;
  $('villageNote').hidden = false;
}
function clearSound() {
  voice.flush();
  const activeIds = [...speaks.keys()];
  for (const timer of speaks.values()) clearTimeout(timer);
  speaks.clear();
  for (const id of activeIds) syncSpeakingSeat(id);
}

function exitRoom(eraseKey = true) {
  clearTimeout(refreshTimer); refreshTimer = null; restoreCaptions = false;
  announcer.stop(); lastScene = null; warnedDeadline = 0;
  clearPrivateChats(); selectedCoDay = null;
  ballotRound = ''; draftTarget = sendingTarget = null;
  delete $('coRows').dataset.key;
  if (session) save(broadcastKey(session.code), null);
  boardSnapshot = null; boardKey = ''; plannedKey = '';
  resetDeclarations($('room'));
  drawVillageBulletin($('lossNotice'),null);
  delete $('lossNotice').dataset.bulletin;
  publishBoard(); broadcast?.close(); broadcast = null;
  $('previewSize').value = '';
  $('lineupExamples').open = false;
  audienceVersion++; captionVersion++; captions.disable(); localChat = []; moderationKey = '';
  unreadChats.clear();
  releaseMic();
  showWaiting(false);
  pendingLineup = null;
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  $('fingerprints').replaceChildren();
  clearTimeout(reconnectTimer); retry = 0;
  if (session) save(storageKey(session.code), null);
  if (eraseKey && seat) {
    try { localStorage.removeItem(ownerKey(seat.id)); } catch {}
    forgetSeat(seat.id).then(showResumeSeats, storageProblem);
  } else showResumeSeats();
  pendingSay = null; historyReadable = true; storageWarning = false;
  $('cancelResume').hidden = true;
  call?.close(); call = null; voicePins.clear(); seat = null; roomSecret = null;
  pendingChannel = null; pendingVoice = null;
  createPlan = null; mutedPeers.clear(); unseatOpen = false; unseatArmed = null; clearTimeout(unseatTimer);
  session = null; state = null; connected = false;
  setPlayLayout(false);
  releaseScreen();
  voice.disable(); voice.setPlaybackMuted(false); clearSound();
  const old = socket; socket = null; old?.close();
  history.replaceState(null, '', '/');
  $('room').hidden = true;
  $('homeScreen').hidden = false;
  setEntryBusy(false);
  $('code').value = '';
  setMode(entryKind === 'invite' ? 'join' : 'find');
  $('sayText').value = '';
  $('claimRole').value = '';
  $('chatFeed').replaceChildren();
  $('dayChatFeed').replaceChildren(); delete $('dayChatFeed').dataset.key;
  $('dayChatArchive').open = false;
  $('miniChat').replaceChildren(); delete $('miniChat').dataset.key;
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

// 接続が無くなった時の後始末。回線が切れた時（onclose）と、別のアプリから戻って接続を
// 張り直す時（reconnectOnReturn）の両方で使う。張り直しでは socket を先に入れ替えるので、
// 古い接続の onclose は何もせずに終わる。返事待ちの印をここで外さないと、
// 「ゲームを始める」が出ない・配役の画面を閉じられないまま残る。
function dropConnection() {
  resetDeclarations($('room'));
  clearTimeout(refreshTimer); refreshTimer = null;
  pendingRefresh = null;
  pendingLineup = null;
  pendingChannel = null; pendingVoice = null;
  clearChatNotice();
  for (const thread of roomChats.values()) thread.draft = '';
  audienceVersion++; captions.discard();
  connected = false; boardKey = ''; publishBoard(); releaseMic(); voice.disable(); clearSound(); call?.close();
}

function connect(first) {
  clearTimeout(reconnectTimer);
  if (first.type === 'resume' && lostWindow()) return;
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/live');
  let receivedState = false, refreshAck = false, historyRead, savedHistory;
  socket = ws;
  if (first.type === 'resume') watchConnection(ws, 20_000);
  ws.binaryType = 'arraybuffer';
  ws.onmessage = async e => {
    if (socket !== ws) return;
    // A cold resume claims the seat before reading its final history. Keep the
    // incoming snapshots and encrypted frames in order while that read finishes.
    if (historyRead) {
      await historyRead;
      if (ws !== socket || ws.readyState !== WebSocket.OPEN) return;
    }
    if (e.data instanceof ArrayBuffer) {
      await call?.receive(e.data, (id, pcm) => {
        if (isMuted(playerById(id))) speaking(id);
        else voice.receive(id, pcm);
      }, addLocalChat);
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
      showWaiting(true, msg.expiresAt);
      const number = await safetyNumber(call.endpoint.peer.identity);
      if (socket === ws && !$('waiting').hidden) {
        $('waitingNumber').textContent = number;
        $('copyNumber').disabled = false;
      }
    } else if (msg.type === 'denied') {
      finishRequest(msg.message);
    } else if (msg.type === 'session') {
      if (lostWindow()) return;
      showWaiting(false);
      refreshAck = msg.refreshAck === true;
      boardKey = ''; session = { code: msg.code, token: msg.token, name: first.name };
      $('createCapacity').value = '';
      if (!seat.owner) claimWindow();
      if (first.type === 'resume' && !state) {
        const mutes = readMutes(seat.id);
        if (mutes) {
          voice.setPlaybackMuted(mutes.playback === true);
          if (Array.isArray(mutes.peers)) for (const key of mutes.peers) mutedPeers.add(key);
        }
        historyRead = readHistory(seat.id).then(history => {
          savedHistory = history;
          if (ws === socket) historyReadable = true;
        }, () => {
          if (ws === socket) historyReadable = false;
        }).finally(() => { historyRead = null; });
      }
      const saved = { ...session, seatId: seat.id, secret: roomSecret, kind: entryKind, owner: seat.owner };
      save(storageKey(msg.code), JSON.stringify(saved));
      rememberSession(saved).catch(storageProblem);
      history.replaceState(null, '', '/?v=' + msg.code);
      $('code').value = '';
    } else if (msg.type === 'state') {
      const checkedAfterSend = pendingSay && msg.refreshId === pendingRefresh && msg.refreshId > pendingSay.lastProbe;
      if (!receivedState || !refreshAck || pendingRefresh === null || msg.refreshId === pendingRefresh) {
        clearTimeout(refreshTimer); refreshTimer = null; pendingRefresh = null;
      }
      connected = true; retry = 0;
      const previous = state;
      const newRound = previous?.code !== msg.state.code || previous?.me !== msg.state.me || previous?.round !== msg.state.round;
      if (newRound || previous?.turn !== msg.state.turn) declarationPanel = null;
      if (!receivedState || newRound) {
        resetDeclarations($('room'));
        drawVillageBulletin($('lossNotice'),null);
        delete $('lossNotice').dataset.bulletin;
      }
      const personal = privateRoleNotices(receivedState ? previous : null, msg.state);
      if (pendingSay) {
        const delivered = !newRound && msg.state.chat.some(m =>
          !isChatDeclaration(m) && m.id > pendingSay.after && m.from === msg.state.me && m.text === pendingSay.text && m.replyTo === pendingSay.replyTo);
        if (delivered && $('sayText').value.trim() === pendingSay.text && mainReply?.id === pendingSay.replyTo) {
          $('sayText').value = ''; mainReply = null;
        }
        if (delivered || checkedAfterSend || !receivedState || newRound || previous?.turn !== msg.state.turn) pendingSay = null;
      }
      if (newRound) {
        clearPrivateChats();
        localChat = []; unreadChats.clear();
        $('sayText').value = '';
      }
      const roomsChanged = syncPrivateChats(msg.state);
      if (pendingChannel && (msg.state.turn !== pendingChannel.turn || msg.state.chatChannel === pendingChannel.channel)) pendingChannel = null;
      if (msg.state.voiceEnabled === pendingVoice || msg.state.host !== msg.state.me || msg.state.phase !== 'lobby') pendingVoice = null;
      if (audienceChanged(previous, msg.state)) {
        clearChatNotice();
        audienceVersion++;
        captions.discard();
        if (releaseMic()) notice('通話先が変わったためマイクを切りました。通話先を確認して押し直してください。');
        clearSound();
      }
      if (previous && scopeOf(previous) !== scopeOf(msg.state)) {
        mainReply = null;
        $('sayText').value = '';
        localChat = localChat.filter(m => m.scope === 'day' && msg.state.phase !== 'lobby');
        unreadChats.delete('main');
      }
      if (mainReply && previous?.chatChannel !== msg.state.chatChannel) {
        mainReply = null;
        $('sayText').value = '';
      }
      if (msg.state.phase === 'lobby' && previous?.phase !== 'lobby') {
        selectedCoDay = null;
        $('coFilter').value = 'all';
        $('coUnclaimed').open = false;
        $('claimRole').value = '';
        $('reportForm').reset();
        $('reportTarget').value = '';
      }
      const cue = sceneCue(previous, msg.state);
      const lines = voiceLines(previous, msg.state, lastScene);
      lastScene = rememberScene(lastScene, msg.state);
      state = msg.state;
      const layoutChanged = setPlayLayout(state.phase !== 'lobby');
      if (!receivedState || previous?.voiceEnabled !== state.voiceEnabled) resumePlayback();
      const restoredTab = restoreHistory(savedHistory);
      savedHistory = null;
      if (!receivedState) {
        $('cancelResume').hidden = true;
        notice(historyReadable ? '' : '元の席に復帰しました。端末のチャット履歴を読み込めなかったため、今回の履歴はこの画面内で保持します。');
      }
      // The first snapshot on each connection is history. Only new server chat IDs are arrivals.
      if (receivedState && previous?.code === state.code && previous.me === state.me && scopeOf(state) === 'day') {
        const lastId = previous.chat.at(-1)?.id ?? 0;
        const latest = state.chat.findLast(m => m.id > lastId && m.from !== state.me && m.kind !== 'morning' && !isChatDeclaration(m));
        if (latest) chatArrived('main', 'village', '村全体', latest);
      }
      receivedState = true;
      call.update(state);
      keepScreenOn();
      if (state.voiceEnabled === false && captions.status !== 'off') captions.disable();
      // 鐘や遠吠えが鳴る時は、その後に声を続ける。
      const chimed = cue ? sfx.play(cue) : false;
      if (lines.length) announcer.say(lines, { delay: chimed ? AFTER_CUE[cue] ?? 0.6 : 0 });
      if (layoutChanged) nav('all');
      if (restoredTab) nav(restoredTab);
      render();
      if (newRound || roomsChanged || (previous && scopeOf(previous) !== scopeOf(state))) saveHistory();
      if (activeTab === 'all' && previous?.turn === state.turn && state.phase === 'night' &&
          state.selected.some(m => m.id === 'scan') && !previous.selected.some(m => m.id === 'scan')) {
        $('reveal').focus({preventScroll:true});
      }
      if (createPlan && state.phase === 'lobby' && state.me === state.host) {
        // 「村をつくって募集する」で作った村は、待合室に入ってすぐ配役を決めて一覧に出す。
        const { counts } = createPlan;
        createPlan = null;
        send('preset', { preset: 'custom', counts });
        send('recruit', { open: true, key: roomSecret });
      }
      // 募集した村では、始まった瞬間に自分の役職をひらく（はじめての人が気づかないまま朝を迎えないように）。
      if (state.public && state.role && previous?.code === state.code && previous.phase === 'lobby' && state.phase !== 'lobby' && state.phase !== 'ended') {
        if ($('roleGuideDialog').open) $('roleGuideDialog').close();
        openRoleGuide(state.role, 'self');
        $('roleStartTip').hidden = false;
      }
      const choice = state.phase === 'judgment' && state.powers[0];
      const prompt = choice ? {
        kind:'action', key:state.turn+'/'+choice.id, day:state.day,
        title:'あなたの追加行動', text:choice.label, open() {
          for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
          nav('all');
          $('actionTitle').focus();
        },
      } : null;
      updateDeclarations($('room'),boardSnapshot,()=>sfx.play('declaration'),personal,prompt);
    } else if (msg.type === 'error') {
      if (msg.command === 'say') { pendingSay = null; drawChat(); }
      if (msg.command === 'choose' && sendingTarget !== null) { sendingTarget = null; drawBallot(); }
      if (pendingChannel && msg.command === 'talkChannel') { pendingChannel = null; renderVoice(); drawChat(); }
      if (msg.command === 'roomVoice') { pendingVoice = null; drawAction(); }
      if (pendingLineup) { pendingLineup = null; updateLineupEditor(); }
      notice(msg.message);
      if (!state && first.type !== 'resume') {
        forgetSeat(seat.id).catch(() => {}); seat = null; roomSecret = null; call?.close(); call = null;
        socket = null; ws.close(); setEntryBusy(false); createPlan = null;
        if (entryKind === 'public') refreshVillages();
      }
    } else if (msg.type === 'expired' || msg.type === 'left') {
      if (lostWindow()) return;
      const link = initialLink;
      exitRoom();
      if (msg.type === 'expired' && link) $('code').value = link;
      notice(msg.message || '村を退出しました。');
    }
  };
  ws.onclose = e => {
    if (ws !== socket) return;
    dropConnection();
    socket = null;
    if (lostWindow()) return;
    if (e.code === 4001) { exitRoom(false); notice('別の画面で村に復帰しました。'); return; }
    if (e.code === 1008 && !session) {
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
  if (!connected || socket?.readyState !== WebSocket.OPEN) { notice('再接続中です。'); return false; }
  socket.send(JSON.stringify({ type, turn: state.turn, ...extra }));
  return true;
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
// 昼の延長回数は、日数の区切りごとに1つずつ入力欄を並べる。
for (const [key, label] of extensionBands) {
  const field = node('div'), caption = node('label', label), input = node('input');
  input.id = key; caption.htmlFor = key;
  input.type = 'number'; input.min = '0'; input.step = '1'; input.inputMode = 'numeric'; input.required = true;
  field.append(caption, input);
  $('extensionFields').append(field);
}
// 例：「1・2日目 計2回、3・4日目 計1回」。どの区切りも0回なら「なし」。
function extensionSummary(settings) {
  const set = extensionBands.filter(([key]) => settings[key] > 0).map(([key, label]) => label + ' 計' + settings[key] + '回');
  return set.length ? set.join('、') : 'なし';
}
const secondsText = value => (Number.isFinite(value) ? value : '—') + '秒';
function moderationDraft() {
  return {
    appeals: $('appealMode').value,
    minPlayers: Number($('appealMin').value),
    seconds: Number($('appealSeconds').value),
    discussion: Number($('discussionMinutes').value),
    voteSeconds: $('voteSeconds').valueAsNumber,
    nightSeconds: $('nightSeconds').valueAsNumber,
    ...Object.fromEntries(extensionBands.map(([key]) => [key, $(key).valueAsNumber])),
    firstWhite: $('firstWhite').checked,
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
  const lines = [draft.firstWhite ? '初夜の占い先は、役職ごとの候補から自動で選びます。' : '初夜から占い師が相手を選べます。', morning, '昼は' + draft.discussion + '分、投票は' + secondsText(draft.voteSeconds) + '、夜は' + secondsText(draft.nightSeconds) + 'です。',
    '村主が昼を60秒延長できる回数：' + extensionSummary(draft) + '。',
    draft.showVotes ? '開票後は全員の投票先を公開します。' : '候補ごとの得票数だけを公開します。',
    '最多同票なら一人30秒の弁明後に決選投票し、それでも決まらなければ候補から抽選します。',
    draft.powerTimeout ? '毎晩の占い・護衛・襲撃のように毎回選ぶ能力を、選ばないまま時間切れになると突然死します。一度きりの能力や、使うかどうかを選べる能力は対象外です。投票の代わりに使う能力は、ふつうに投票しても行動済みです。人狼の噛み先は仲間の1票で行動済みです。村主の時間カットでは突然死しません。' : '能力の入力が時間切れでも、それだけで脱落することはありません。',
    '脱落者のあの世チャットは' + (draft.afterlifeChat ? '昼も夜も使えます。' : 'オフです。') +
    '夜のボイス通話は' + (state.voiceEnabled !== false && draft.afterlifeVoice ? 'オンです。' : 'オフです。')];
  const preview = $('moderationPreview');
  if (preview.textContent !== lines.join('')) preview.replaceChildren(...lines.map(line => node('li', line)));
  // 空欄の入力（NaN）は、保存済みの値と違うものとして扱う。
  const changed = Object.keys(draft).some(k => draft[k] !== state.moderation[k]);
  $('saveModeration').textContent = changed ? 'この司会設定を保存' : '現在の司会設定を使用中';
  $('saveModeration').disabled = !changed;
}
$('moderationForm').onchange = previewModeration;
function drawModeration() {
  const lobby = state.phase === 'lobby';
  $('moderationCard').hidden = !lobby;
  const settings = state.moderation, editable = state.me === state.host;
  $('moderationEditor').hidden = !editable;
  const key = JSON.stringify([state.code, state.phase, state.host, editable, settings]);
  if (moderationKey !== key) {
    moderationKey = key;
    $('appealMode').value = settings.appeals;
    $('appealMin').value = settings.minPlayers;
    $('appealSeconds').value = settings.seconds;
    $('discussionMinutes').value = settings.discussion;
    for (const key of ['voteSeconds', 'nightSeconds', ...extensionBands.map(([key]) => key)]) $(key).value = settings[key];
    for (const k of ['firstWhite', 'showVotes', 'powerTimeout', 'afterlifeChat', 'afterlifeVoice']) $(k).checked = settings[k];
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
  // おすすめは、いま集まっている人数の例から見せる（5人に満たない間は人数を選んでもらう）。
  $('recommendPicker').open = false;
  $('recommendSize').value = state.players.length >= 5 ? state.players.length : '';
  pickRecommended();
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
for (const id of ['previewSize', 'recommendSize']) {
  $(id).append(option('人数を選ぶ', ''));
  for (let n = 5; n <= MAX_PLAYERS; n++) $(id).append(option(n + '人', n));
}
const sameCounts = (a, b) => Object.keys(roles).every(id => (a?.[id] ?? 0) === (b?.[id] ?? 0));
const chosenRoles = counts => Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
// その人数で遊べるおすすめ配役の一覧。各配役の最後に control(id, name, counts) が返す部品（ボタンや印）を置く。
function recommendList(count, control) {
  const list = node('div', undefined, 'recommend-list');
  for (const [id, name, note] of recommendations) {
    const counts = recommended(id, count);
    if (!counts) continue;
    const item = node('section', undefined, 'recommend-item'), cast = node('p', undefined, 'recommend-roles');
    // 「霊能者 ×1」の途中で行が折れないよう、役職ごとにひとまとまりにする。
    Object.entries(chosenRoles(counts)).forEach(([role, n], i) => cast.append(i ? '、' : '', node('span', roles[role][0] + ' ×' + n)));
    item.append(node('h3', name), node('p', note), cast);
    const extra = control(id, name, counts);
    if (extra) item.append(extra);
    list.append(item);
  }
  return list;
}
// 待合室の「人数別のおすすめ配役」。村主は押すだけで、その配役を村の配役にできる。
function compareLineups() {
  const count = Number($('previewSize').value);
  if (count < 5) {
    $('presetComparison').replaceChildren(node('p', '遊ぶ人数を選ぶと、その人数のおすすめ配役が並びます。'));
    return;
  }
  const host = state.phase === 'lobby' && state.me === state.host;
  const list = recommendList(count, (id, name, counts) => {
    if (sameCounts(counts, state.customCounts)) return node('p', '✓ いまの村の配役です', 'recommend-current');
    return host ? button('この配役にする', () => send('preset', { preset: 'custom', counts: chosenRoles(counts) })) : null;
  });
  $('presetComparison').replaceChildren(
    node('p', count + '人で遊ぶおすすめ配役（' + list.childElementCount + '通り）'),
    ...(host ? [node('p', '「この配役にする」を押すと、いまの配役と入れ替わります。あとから「役職と人数を選ぶ」で調整できます。', 'subtle')] : []),
    list);
}
$('previewSize').onchange = compareLineups;
// 「役職と人数を選ぶ」の中のおすすめ。押すと人数欄に入るだけで、保存するまで村の配役は変わらない。
function pickRecommended() {
  const count = Number($('recommendSize').value);
  if (count < 5) {
    $('recommendChoices').replaceChildren();
    return;
  }
  $('recommendChoices').replaceChildren(recommendList(count, (id, name, counts) => button('この配役を入れる', () => {
    fillLineup(counts);
    $('recommendPicker').open = false;
    updateLineupEditor();
    $('roleGroup').value = '選択中'; filterEditor();
    notice(count + '人の「' + name + '」を入れました。調整して「配役を保存」を押してください。');
  })));
}
$('recommendSize').onchange = pickRecommended;

function bindGuide(control, id, source = 'public') {
  control.type = 'button';
  control.setAttribute('aria-haspopup', 'dialog');
  control.setAttribute('aria-controls', 'roleGuideDialog');
  control.onclick = () => openRoleGuide(id, source);
}
function lineupEntry(id, count) {
  const control = node('button', undefined, 'lineup-entry');
  bindGuide(control, id);
  const name = node('span', roles[id][0], 'lineup-role');
  if (overlays.has(id)) name.append(node('small', 'サブ役職'));
  control.append(name, node('span', '×'+count, 'lineup-count'), svgIcon('chevron'));
  return control;
}

function drawLineup() {
  const lobby = state.phase === 'lobby';
  $('lineupCard').hidden = false;
  $('miniLineupCard').hidden = !lobby;
  $('lobbyLineupOptions').hidden = !lobby;
  $('stageRules').hidden = lobby;
  $('stageRules').textContent = '昼' + state.moderation.discussion + '分・投票' + state.moderation.voteSeconds + '秒・夜' + state.moderation.nightSeconds +
    '秒 ／ 初日白出し' + (state.moderation.firstWhite ? 'あり' : 'なし') + ' ／ 昼の60秒延長：' + extensionSummary(state.moderation) + ' ／ 投票先' + (state.moderation.showVotes ? '公開' : '非公開') +
    ' ／ 能力未使用の突然死' + (state.moderation.powerTimeout ? 'あり' : 'なし');
  $('lineupHeading').textContent = lobby ? 'この村の配役' : 'この村の開始配役';
  $('miniClaimsCard').hidden = lobby;
  const host = state.me === state.host;
  $('capacityEditor').hidden = !host;
  $('lineupExamples').querySelector('summary').textContent = host ? '人数別のおすすめ配役から選ぶ' : '人数別のおすすめ配役を見る';
  $('lobbyCapacity').value = state.capacity ?? MAX_PLAYERS;
  $('lobbyCapacity').disabled = !connected || !host || state.capacity === undefined;
  for (const opt of $('lobbyCapacity').options) opt.disabled = Number(opt.value) < state.players.length;
  $('editCounts').hidden = !host || !lobby;
  $('editCounts').disabled = !connected;
  const key = JSON.stringify([lobby, state.capacity, state.preset, state.customCounts, state.players.length, host, connected]);
  if (key === plannedKey) return;
  plannedKey = key;
  const counts = plannedCounts(state);
  const summary = !lobby ? state.players.length + '人村の開始配役' : Object.values(counts).some(n => n > 0)
    ? '本役職 ' + seatsIn(counts) + '人分 ／ 現在の参加者 ' + state.players.length + '人'
    : '全役職 0人 ／ 現在の参加者 ' + state.players.length + '人';
  $('plannedSeats').textContent = lobby && !host && state.capacity ? summary + ' ／ 定員 ' + state.capacity + '人' : summary;
  $('miniLineupSummary').textContent = summary + '。役職名を押すと説明が開きます。';
  const chips = Object.entries(counts).filter(([, count]) => count > 0);
  $('miniLineupChips').replaceChildren(...chips.map(([id, count]) => lineupEntry(id, count)));
  $('plannedRoles').replaceChildren(...Object.entries(roleGroups).flatMap(([name, ids]) => {
    const selected = ids.filter(id => counts[id] > 0);
    if (!selected.length) return [];
    const group = node('section'), list = node('div', undefined, 'lineup-entries');
    list.append(...selected.map(id => lineupEntry(id, counts[id])));
    group.append(node('h3', name), list);
    return [group];
  }));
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
function lobbyLineupIssue() {
  const counts = plannedCounts(state);
  if (!Object.values(counts).some(n => n > 0)) return state.me === state.host
    ? '今は全役職が0人です。使いたい役職から選んでください。'
    : '今は全役職が0人です。村主が開始前に配役を決められます。';
  return planProblem(counts, state.capacity, state.players.length);
}
const awaySeats = () => state.players.filter(p => !p.connected);
function lobbyStartHint() {
  const issue = lobbyLineupIssue();
  if (issue) return issue;
  if (!awaySeats().length) return '';
  return '離席中の参加者の復帰を待っています。' + (state.me === state.host ? '戻らない時は「進行」で席を外せます。' : '');
}

// 募集した村の待合室で出す「あと何人」。人数は定員ではなく、配役の人数を基準に数える。友達だけの村は null。
function lobbyGathering() {
  if (!state.public || lobbyLineupIssue() && !/あと\d+人の参加が必要/.test(lobbyLineupIssue())) return null;
  const seats = seatsIn(plannedCounts(state)), have = state.players.length, need = seats - have, host = state.me === state.host;
  if (need > 0) return state.open
    ? { headline: '募集中　' + have + ' / ' + seats + '人　あと' + need + '人で開始', detail: host ? 'トップ画面の「いま遊べる村」に出ています。入った人は、承認なしでここに加わります。' : 'あと' + need + '人入ると、村主が開始できます。' }
    : { headline: '募集を止めています　' + have + ' / ' + seats + '人', detail: host ? '「進行」で募集を再開するか、招待リンクを渡してください。' : '村主が募集を止めています。' };
  const away = awaySeats().length;
  return { headline: seats + '人そろいました', detail: away ? lobbyStartHint() : host ? '「ゲームを始める」を押すと始まります。' : '村主が開始を押すと始まります。' };
}
// 募集している間は、配役の人数までしか入れない。見出しの「参加 4 / 5 人」に使う。
function lobbyLimit() {
  const capacity = state.capacity ?? MAX_PLAYERS;
  return state.open ? Math.min(capacity, seatsIn(plannedCounts(state)) || capacity) : capacity;
}
// はじめての人向けの一言と、CO表のやさしい説明。募集した村でだけ出す。
function drawStarterTip() {
  const me = playerById(state.me), playing = !['lobby', 'ended'].includes(state.phase);
  const show = state.public && state.day === 1 && me?.alive && ['appeal', 'day'].includes(state.phase);
  $('starterTip').hidden = !show;
  if (show) $('starterTip').textContent = state.phase === 'day'
    ? 'まだ何も分からなくて大丈夫です。気になったことを一言どうぞ。声でも、画面下の村内チャットから文字でも話せます。'
    : state.appealQueue[0] === state.me ? 'あなたの番です。一言だけでも大丈夫。名乗る役職が無ければ「まだ分かりません」で十分です。'
    : 'まだ何も分からなくて大丈夫です。自分の番が来たら、一言だけでも。声でも文字でも話せます。';
  $('miniCoPlain').hidden = $('coPlain').hidden = !state.public || !playing;
}

function drawOverviewAlert() {
  const box = $('allAlert');
  box.replaceChildren();
  const host = state.host === state.me;
  if (state.phase === 'lobby') {
    const text = node('div');
    const pending = state.joinRequests?.length || 0;
    const waiting = lobbyStartHint();
    const gathering = lobbyGathering();
    text.append(
      node('p', pending ? '入村申請が ' + pending + '件 届いています' : gathering?.headline ?? '村コード ' + state.code + '（待合室）'),
      node('p', gathering?.detail ?? (waiting || (host ? '全員がそろったら開始できます。' : '村主の開始を待っています。')), 'subtle')
    );
    const actions = node('div', undefined, 'tool-row');
    actions.append(button('招待リンクをコピー', () => copyInvite(actions), 'secondary'));
    if (pending) actions.append(button('申請を確認 →', () => nav('stage', true), 'primary'));
    else if (host && !waiting && pendingVoice === null) actions.append(button('ゲームを始める', () => send('start'), 'primary'));
    else if (host && !lobbyLineupIssue() && awaySeats().length) actions.append(button('離席中の席を確認 →', () => nav('stage', true), 'primary'));
    else if (host) actions.append(button('役職と人数を選ぶ', editLineup, 'primary'));
    else actions.append(button('配役・設定へ →', () => nav('stage', true), 'secondary'));
    box.append(text, actions);
    box.hidden = false;
    return;
  }
  box.hidden = true;
}

function powerInstruction(powers) {
  if (state.phase === 'judgment') return '最後の行動を決定してください。';
  if (powers.some(a => a.id === 'steal')) return '初夜に一人を選びます。盗んだ役職の夜の能力は、次の日の夜から使えます。';
  if (powers.some(a => a.id === 'scan')) {
    const choice = powers.length > 1 ? '今夜使う能力を一つ選んでください。' : '';
    return choice + scanName(state.role) + 'の相手を決定すると、すぐに結果が出ます。一晩に調べられるのは一人です。';
  }
  return '時間内なら選び直せます。';
}

function drawAction() {
  const body = $('actionBody'); body.replaceChildren();
  const host = state.host === state.me, me = playerById(state.me);
  if ($('recruitDialog').open && (!host || state.phase !== 'lobby')) $('recruitDialog').close();
  const title = $('actionTitle'), desc = $('instruction');
  $('actionCard').hidden = ['appeal', 'defense'].includes(state.phase) && !state.powers?.length;
  if (state.phase === 'lobby') {
    title.textContent = state.public ? '参加者を集める' : '友達を招待';
    desc.textContent = state.open ? 'トップ画面の「いま遊べる村」に出ています。決まりを読んだ人は、承認なしで待合室に入ります。招待リンクを渡すこともできます。'
      : state.public ? '募集を止めています。新しく入る人は、招待リンクと村主の承認が要ります。'
      : '一緒に遊ぶ人にだけ、鍵付きのリンクを渡してください。入村申請は村主に届きます。';
    const row = node('div', undefined, 'tool-row');
    row.append(node('strong', state.code, 'room-code'), button('招待リンクをコピー', () => copyInvite(row), 'secondary'));
    body.append(row);
    if (host) {
      // 募集は、始められる配役が決まってから。はじめて募集する時だけ、鍵を預けることを確かめる。
      const counts = plannedCounts(state);
      const blocked = customProblem(counts) ? '募集するには、先に配役を決めてください。' : seatsIn(counts) < state.players.length ? 'いまの参加者より少ない配役では募集できません。'
        : seatsIn(counts) > (state.capacity ?? MAX_PLAYERS) ? '定員より多い配役では募集できません。定員を増やすか、配役を減らしてください。' : '';
      const recruit = node('div', undefined, 'tool-row');
      if (state.open) recruit.append(button('募集を止める', () => send('recruit', { open: false }), 'secondary'));
      else recruit.append(button(state.public ? '募集を再開する' : '参加者を募集する', () => {
        if (state.public) send('recruit', { open: true });
        else $('recruitDialog').showModal();
      }, 'secondary', !!blocked));
      body.append(recruit);
      if (state.open) body.append(node('p', '募集を止めると一覧から消え、新しい人は入れなくなります。いまいる人はそのままです。', 'subtle'));
      else if (blocked) body.append(node('p', blocked, 'subtle'));
      const voiceWrap = node('div');
      const voiceLabel = node('label', '村全体のボイス'); voiceLabel.htmlFor = 'roomVoice';
      const roomVoice = $('createVoice').cloneNode(true); roomVoice.id = 'roomVoice';
      roomVoice.value = (pendingVoice ?? (state.voiceEnabled !== false)) ? 'on' : 'off';
      roomVoice.disabled = !connected || pendingVoice !== null;
      roomVoice.onchange = () => {
        const enabled = roomVoice.value === 'on';
        pendingVoice = enabled;
        if (!enabled) releaseMic();
        drawAction(); send('roomVoice', { voiceEnabled: enabled });
      };
      voiceWrap.append(voiceLabel, roomVoice);
      body.append(voiceWrap);
    } else {
      body.append(node('p', '村全体のボイスは' + (state.voiceEnabled === false ? 'オフ（文字のみ）' : 'オン') + 'です。', 'subtle'));
    }
    const actions = node('div', undefined, 'tool-row');
    const waiting = lobbyStartHint();
    if (host) actions.append(button('ゲームを始める', () => send('start'), 'primary', !!waiting || pendingVoice !== null));
    body.append(actions, node('p', waiting || (host ? '全員がそろったら開始してください。' : '村主の開始を待っています。'), 'subtle'));
    // 戻る予定のない人の席は村主が外せる。
    if (host) for (const p of awaySeats()) {
      const away = node('div', undefined, 'tool-row');
      away.append(node('span', p.name + 'さんは離席中です。'), button(p.name + 'さんの席を外す', () => send('unseat', { target: p.id }), 'secondary'));
      body.append(away);
    }
    if (host && awaySeats().length) body.append(node('p', '席を外すと、残りの人で始められます。外した人は招待リンクからもう一度入村できます。', 'subtle'));
    // 募集した村では知らない人が入るので、始まる前なら接続中の席も外せる。押し間違えないよう二度押しにする。
    const strangers = host && state.public ? state.players.filter(p => p.connected && p.id !== state.me) : [];
    if (strangers.length) {
      const drawer = node('details');
      drawer.open = unseatOpen;
      drawer.ontoggle = () => { unseatOpen = drawer.open; };
      drawer.append(node('summary', '入ってきた人の席を外す'), node('p', '外せるのは、ゲームが始まる前だけです。外された人には「村主がこの席を外しました」と伝わります。', 'subtle'));
      for (const p of strangers) {
        const line = node('div', undefined, 'tool-row'), armed = unseatArmed === p.id;
        line.append(node('span', p.name + 'さん'), button(armed ? '本当に外す' : '席を外す', () => {
          clearTimeout(unseatTimer);
          if (armed) { unseatArmed = null; send('unseat', { target: p.id }); return; }
          unseatArmed = p.id;
          unseatTimer = setTimeout(() => { unseatArmed = null; if (state?.phase === 'lobby') drawAction(); }, 5000);
          drawAction();
        }, armed ? 'primary' : 'secondary'));
        drawer.append(line);
      }
      body.append(drawer);
    }
  } else if (state.phase === 'ended') {
    title.textContent = state.winner === '全滅' ? '村は全滅しました' : state.winner + 'の勝利';
    desc.textContent = (state.voiceEnabled === false ? '全員で文字チャットができます。' : '全員で通話できます。') + '通話席に役職、感想戦に各日の出来事が出ます。';
    const actions = node('div', undefined, 'tool-row');
    actions.append(button('感想戦を見る', () => { nav('stage'); $('recapCard').focus(); }, 'secondary'));
    if (host) actions.append(button('同じ村でもう一局', () => send('again'), 'primary'));
    body.append(actions);
  } else if (state.phase === 'appeal' || state.phase === 'defense') {
    title.textContent = state.phase === 'appeal' ? '朝のアピール' : '決選前の弁明';
    desc.textContent = '';
  } else if (state.phase === 'day') {
    title.textContent = me.alive ? '気になることを聞いてみよう' : '村を見守る';
    desc.textContent = me.alive ? '話し合いながら、投票したい相手を考えましょう。' : state.voiceEnabled === false ? '生存者の議論をチャットで読めます。' : '生存者の議論を聞くことができます。';
    if (host && me.alive) {
      const actions = node('div', undefined, 'tool-row');
      actions.append(button('投票に移る', () => send('vote'), 'primary'));
      body.append(actions);
    }
  } else if (state.catalogVersion >= 3 && ['opening', 'judgment', 'night'].includes(state.phase)) {
    const manual = state.powers.filter(power => !isAutomaticAttack(state, power));
    const autoAttack = manual.length < state.powers.length;
    title.textContent = manual.length ? '行動を選ぶ' : autoAttack ? '今夜の襲撃は自動です' : state.phase === 'judgment' ? '結果を待つ' : '夜明けを待つ';
    desc.textContent = manual.length ? powerInstruction(manual) : autoAttack ? firstVictim.name + 'が襲撃されます。朝までお待ちください。' : '時間が来ると村に結果が届きます。';
    if (state.phase === 'opening' && !state.powers.length) {
      title.textContent = '初夜の行動を待つ';
      desc.textContent = '相手決めが終わると、占いや護衛の時間になります。';
    }
    const autoRead = state.phase === 'night' && state.day === 0 && state.autoFirstScan && state.readings.length;
    if (autoRead || state.selected.some(m => m.id === 'scan')) {
      title.textContent = autoRead ? '初夜の占い結果が届きました' : '今夜の' + scanName(state.role) + 'は完了しました';
      desc.textContent = '画面上部の結果欄で判定を確認できます。';
    }
    if (!me.alive && state.phase === 'night' && !state.powers.length) {
      if (state.pack?.includes(state.me)) desc.textContent = '仮死中も人狼の仲間と相談できます。';
      else if (state.chatChannel === 'afterlife') desc.textContent = '「あの世チャット」で脱落した人同士で話せます。';
      else if (state.channel === 'afterlife') desc.textContent = '夜明けまで脱落した人同士でボイス通話できます。';
    }
  } else if (state.phase === 'vote') {
    const canAct = state.targets.length || state.powers?.length;
    title.textContent = canAct ? (state.targets.length ? '誰に投票しますか？' : '役職の行動を選んでください') : '投票を見守る';
    desc.textContent = state.targets.length ? '候補を選び、名前を確認して投票してください。全員の行動がそろうと開票します。'
      : canAct ? '役職の行動を選んでください。' : '開票すると村に結果が届きます。';
  } else if (state.targets.length) {
    title.textContent = ({ wolf: '襲撃する', seer: '占う', guard: '護衛する' })[state.role];
    desc.textContent = '今夜の対象を一人選んでください。';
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

// Keep the tentative choice separate from the server's accepted ballot.
let ballotRound = '', ballotAnnounced = false, editingBallot = false, draftTarget = null, sendingTarget = null;
const narrowBallot = matchMedia('(max-width:680px)');
narrowBallot.addEventListener('change', () => { if (state) drawBallot(); });

function closeBallotReference() {
  const dialog = $('ballotCoDialog');
  if (!dialog.open) return;
  if ($('roleGuideDialog').open) $('roleGuideDialog').close();
  dialog.close();
}

function drawBallot() {
  const eligible = state.phase === 'vote' && (state.targets.length > 0 || state.powers?.length > 0);
  const round = eligible ? [state.code, state.me, state.turn, state.runoff].join('/') : '';
  if (round !== ballotRound) {
    closeBallotReference();
    ballotRound = round;
    ballotAnnounced = editingBallot = false;
    draftTarget = sendingTarget = null;
  }
  $('ballotArea').hidden = !eligible;
  const confirm = $('confirmBallot');
  if (!eligible) {
    if (confirm.parentElement !== $('ballotArea')) $('ballotArea').append(confirm);
    return;
  }

  const targets = state.targets;
  if (sendingTarget !== null && sendingTarget === state.choice) editingBallot = false;
  if (!connected || sendingTarget === state.choice || !targets.includes(sendingTarget)) sendingTarget = null;
  if (!targets.includes(draftTarget) || draftTarget === state.choice) draftTarget = null;
  const selected = draftTarget ?? state.choice;
  const choices = $('ballotChoices');
  const candidates = state.players.filter(p => targets.includes(p.id));
  const key = JSON.stringify([round, candidates.map(p => [p.id, p.name])]);
  if (choices.dataset.key !== key) {
    choices.dataset.key = key;
    choices.replaceChildren(...candidates.map(player => {
      const label = node('label'), radio = node('input');
      radio.type = 'radio';
      radio.name = 'ballot-target';
      radio.value = String(player.id);
      radio.onchange = () => { draftTarget = player.id; drawBallot(); };
      label.append(radio, node('span', player.name));
      return label;
    }));
  }
  for (const radio of choices.querySelectorAll('input')) radio.checked = Number(radio.value) === selected;
  const accepted = targets.includes(state.choice) && !editingBallot;
  $('ballotFields').hidden = !targets.length || accepted;
  $('changeBallot').hidden = !accepted;
  $('changeBallot').disabled = !connected;
  if (accepted) {
    $('actionTitle').textContent = seatName(state.choice) + 'さんに投票しました';
    $('instruction').textContent = 'ほかの人の投票を待っています。開票までは変更できます。';
  }
  $('ballotFields').disabled = !connected || sendingTarget !== null;
  const holder = $(narrowBallot.matches && !accepted && targets.includes(selected) ? 'ballotDock' : 'ballotArea');
  if (confirm.parentElement !== holder) holder.append(confirm);
  confirm.hidden = !targets.length || accepted;
  confirm.disabled = !connected || sendingTarget !== null || !targets.includes(selected) || selected === state.choice;
  confirm.textContent = sendingTarget !== null ? '送信中…' : selected === state.choice && selected != null
    ? seatName(selected)+'さんに投票済み' : selected != null ? seatName(selected)+'さんに投票' : '投票先を選んでください';
  const replacement = state.powers?.find(power => power.slot === 'main' && state.selected?.some(move => move.id === power.id));
  const status = state.choice != null ? seatName(state.choice)+'さんに投票済み。開票前なら変更できます。'
    : replacement ? '投票の代わりに「'+replacement.label+'」を受け付けました。'
    : targets.length ? 'まだ投票していません。' : '';
  if ($('ballotStatus').textContent !== status) $('ballotStatus').textContent = status;
  if ($('ballotCoDialog').open) drawBallotReference();
  if (connected && !ballotAnnounced) {
    ballotAnnounced = true;
    for (const dialog of document.querySelectorAll('dialog[open]:not(#leaveDialog)')) dialog.close();
    nav('all');
    $('actionTitle').focus();
  }
}

$('changeBallot').onclick = () => {
  editingBallot = true;
  drawAction();
  drawBallot();
  $('ballotChoices').querySelector('input:checked')?.focus();
};
$('confirmBallot').onclick = () => {
  if (!connected || state.phase !== 'vote' || sendingTarget !== null || !state.targets.includes(draftTarget)) return;
  sendingTarget = draftTarget;
  drawBallot();
  send('choose', {target:draftTarget});
};
$('openBallotCo').onclick = () => {
  const select = $('ballotCoDay');
  select.replaceChildren(...Array.from({length:state.day}, (_,i) => option((state.day-i)+'日目', state.day-i)));
  select.disabled = select.length < 2;
  drawBallotReference();
  $('ballotCoDialog').showModal();
  $('ballotCoDialog').scrollTop = 0;
};
$('ballotCoDay').onchange = drawBallotReference;
$('closeBallotCo').onclick = closeBallotReference;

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
      const firstNight = state.day === 0;
      if (!firstNight) form.append(node('h3', '今夜、誰を噛みますか？'), node('p', '1票で襲撃が成立します。噛み先が分かれたら、選ばれた候補から抽選します。誰も選ばないまま夜が明けると、襲撃先は抽選になります。', 'subtle'));
      const buttons = node('div', undefined, 'btns');
      for (const id of a.targets) {
        const target = button(seatName(id), () => send('power', { ability:'attack', ids:[id] }));
        target.setAttribute('aria-pressed', String(prior?.ids.includes(id) ?? false));
        buttons.append(target);
      }
      form.append(buttons);
      if (prior && !firstNight) form.append(button('噛み先を取り消す', () => send('cancelPower', { ability:'attack' })));
      if (firstNight) {
        const details = node('details');
        details.open = !!prior;
        details.append(node('summary', '初日犠牲者への襲撃票を入れる（任意）'), form);
        section.append(details);
      } else section.append(form);
      continue;
    }
    form.append(node('b', a.label));
    for (let i = 0; i < a.max; i++) {
      const field = node('select'); field.required = i < a.min;
      const partner = a.id === 'seduce' ? ['本命', '手玉'][i] : '';
      field.setAttribute('aria-label', partner || a.label + ' 対象' + (i + 1));
      field.append(option(partner ? partner + 'を選ぶ' : i < a.min ? '相手を選ぶ' : '追加する相手（任意）', ''));
      for (const p of state.players.filter(p => a.targets.includes(p.id))) field.append(option(p.name, p.id));
      field.value = prior?.ids[i] ?? ''; fields.push(field); form.append(field);
    }
    const row = node('div', undefined, 'tool-row');
    let submitText = a.max ? 'この相手に決定' : a.label;
    if (a.id === 'scan') submitText = state.role === '妖術師' ? 'この相手を妖術で調べる' : 'この相手を占う';
    const submit = node('button', prior ? '選択を更新' : submitText, 'primary');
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
    section.insertBefore(form, section.querySelector('details'));
  }
}

function scopeOf(s) {
  if (['opening', 'night'].includes(s.phase)) return s.turn + '/' + (s.chatChannel || '');
  if (['lobby', 'ended'].includes(s.phase)) return s.phase;
  return 'day';
}

function storageProblem() {
  if (storageWarning) return;
  storageWarning = true;
  notice('このブラウザに復帰情報を保存できません。村のタブを開いたままにしてください。');
}
function saveHistory() {
  if (!historyReadable || !connected || !session || !seat || !state || replacedWindow(seat.owner, seat.id)) return;
  const history = {
    code:state.code, me:state.me, round:state.round, scope:scopeOf(state),
    local:localChat.slice(), rooms:[...roomChats].filter(([,thread]) => thread.messages.length)
      .map(([id,thread]) => ({id, membership:thread.membership, messages:thread.messages.slice()})),
    tab:activeTab, selected:selectedChat,
  };
  writeHistory(seat.id, history).catch(storageProblem);
}
function restoreHistory(history) {
  if (!Array.isArray(history?.local) || !Array.isArray(history.rooms) || !Number.isInteger(state.round) ||
      history.code !== state.code || history.me !== state.me || history.round !== state.round) return;
  const scope = scopeOf(state);
  const readable = m => m && typeof m.text === 'string' && typeof m.name === 'string' &&
    Number.isFinite(m.time) && Math.abs(m.time) <= 8.64e15;
  const withId = m => m.id == null ? {...m, id:crypto.randomUUID()} : m;
  localChat = history.local.filter(m => readable(m) && ((m.scope === 'day' && scope !== 'lobby') ||
    (history.scope === scope && m.scope === scope))).slice(-100).map(withId);
  for (const entry of history.rooms) {
    if (!Array.isArray(entry?.messages)) continue;
    const {id, membership, messages} = entry;
    const thread = roomChats.get(id);
    if (thread && thread.membership === membership) thread.messages = messages.filter(readable).slice(-100).map(withId);
  }
  selectedChat = roomChats.has(history.selected) ? history.selected : 'main';
  return history.tab;
}

let chatNoticeTimer;
function clearChatNotice() {
  clearTimeout(chatNoticeTimer);
  const notice = $('chatNotice');
  notice.hidden = true;
  delete notice.dataset.room;
  delete notice.dataset.tone;
  $('chatNoticeRoom').replaceChildren();
  $('chatNoticeSender').textContent = $('chatNoticeText').textContent = '';
}
function chatArrived(roomId, channel, label, message) {
  if (message.from === state.me || (activeTab === 'chat' && selectedChat === roomId)) return;
  unreadChats.add(roomId);
  if (!connected || activeTab === 'chat' || message.kind === 'caption' || document.hidden || document.querySelector('dialog[open]')) return;
  const family = channel.split('-')[0];
  const tone = {village:'village', twins:'village', pack:'wolf', wolves:'wolf', afterlife:'afterlife'}[family] || 'private';
  const notice = $('chatNotice');
  notice.dataset.room = roomId;
  notice.dataset.tone = tone;
  $('chatNoticeRoom').replaceChildren(svgIcon(channel === 'village' ? 'chat' : 'lock'), label);
  $('chatNoticeSender').textContent = message.name;
  $('chatNoticeText').textContent = message.text;
  notice.hidden = false;
  clearTimeout(chatNoticeTimer);
  if (document.activeElement !== notice) chatNoticeTimer = setTimeout(clearChatNotice, 5000);
}
$('chatNotice').onclick = () => {
  selectChat($('chatNotice').dataset.room);
  nav('chat', true);
};
$('chatNotice').onfocus = () => clearTimeout(chatNoticeTimer);
$('chatNotice').onblur = () => {
  if (!$('chatNotice').hidden) chatNoticeTimer = setTimeout(clearChatNotice, 5000);
};

function addLocalChat(id, kind, text, ref = {}, onlyMe = false) {
  const speaker = playerById(id);
  if (!speaker || !connected) return;
  const message = {id:ref.id ?? crypto.randomUUID(), from:id, name:speaker.name, kind, text, onlyMe, time:Date.now(), day:state.day, replyTo:ref.replyTo};
  // Night voice captions and older clients use the night transport for the same graveyard.
  const roomId = kind === 'typed' || kind === 'caption'
    ? (state.chatChannel === 'afterlife' && roomChats.has('afterlife') ? 'afterlife' : null) : kind;
  const room = roomId && privateRooms(state).find(r => r.id === roomId && r.members.includes(id));
  const thread = roomChats.get(roomId);
  if (roomId && (!room || !thread)) return;
  const history = thread?.messages ?? localChat;
  if (!thread) message.scope = scopeOf(state);
  if (ref.replyTo != null) {
    const village = ['day','ended'].includes(message.scope);
    const parent = history.find(m => m.id === ref.replyTo && (m.scope === message.scope || village && m.scope === 'day'))
      ?? (village && state.chat.find(m => m.id === ref.replyTo));
    if (parent) message.quote = {name:parent.name, text:parent.text};
  }
  history.push(message);
  if (history.length > 100) history.shift();
  saveHistory();
  if (room) {
    chatArrived(roomId, roomId, privateRoomName(room), message);
    drawChatPicker(); updateTabDots(); return;
  }
  const night = ['opening','night'].includes(state.phase);
  if (!night || state.chatChannel && !pendingChannel) {
    chatArrived('main', night ? state.chatChannel : 'village', night ? channelName(state.chatChannel) : '村全体', message);
  }
  drawChatPicker(); updateTabDots();
  drawChat();
}
async function sealedChat(kind, text, valid, roomId = null, replyTo) {
  const ws = socket, version = audienceVersion;
  const wireVersion = roomId ? roomVersion(roomId) : CHAT_VERSION;
  const current = () => connected && ws === socket && ws?.readyState === WebSocket.OPEN && version === audienceVersion && (roomId || !pendingChannel) && valid();
  if (!current() || !(roomId ? roomChats.has(roomId) : state.chatChannel) || (kind === 'caption' && state.channel !== state.chatChannel)) return false;
  const displayKind = roomId || kind;
  const ref = {id:crypto.randomUUID(), replyTo};
  if (!call.hasChatListeners(wireVersion, roomId)) { addLocalChat(state.me, displayKind, text, ref, true); return true; }
  const sent = await call.sendChat(kind, text, current, wire => {
    if (ws.bufferedAmount > 65536) return false;
    ws.send(wire); return true;
  }, wireVersion, roomId, ref).catch(() => false);
  if (sent && current()) addLocalChat(state.me, displayKind, text, ref);
  else if (current()) notice('送信できませんでした。相手の接続と鍵の確認状況を確認してください。');
  return sent;
}
$('sayForm').onsubmit = async e => {
  e.preventDefault();
  const field = $('sayText'), text = field.value.trim();
  const reply = mainReply, replyTo = reply?.id;
  if (selectedChat !== 'main' || !connected || !mainChatWritable() || !text) return;
  if (['day', 'appeal', 'defense'].includes(state.phase)) {
    if (pendingSay) return;
    const outgoing = pendingSay = {text, replyTo, after:state.chat.at(-1)?.id ?? 0, lastProbe:refreshId};
    if (!send('say', {text, replyTo})) pendingSay = null;
    else setTimeout(() => {
      if (pendingSay === outgoing && connected && !document.hidden) reconnectOnReturn();
    }, 8000);
    drawChat();
  }
  else if (await sealedChat('typed', text, () => selectedChat === 'main' && mainReply === reply, null, replyTo) && field.value.trim() === text && mainReply === reply) {
    field.value = ''; mainReply = null; drawReplyBar();
  }
};
$('privateForm').onsubmit = async e => {
  e.preventDefault();
  const roomId = selectedChat, thread = roomChats.get(roomId);
  const field = $('privateText'), text = field.value.trim();
  if (!connected || !thread || !text) return;
  const audience = thread.audience, reply = thread.reply;
  const valid = () => selectedChat === roomId && roomChats.get(roomId) === thread && thread.audience === audience && thread.reply === reply;
  if (await sealedChat('typed', text, valid, roomId, reply?.id) && valid() && field.value.trim() === text) {
    field.value = thread.draft = ''; thread.reply = null; drawReplyBar();
  }
};
$('privateText').oninput = e => {
  const thread = roomChats.get(selectedChat);
  if (thread) thread.draft = e.target.value;
};

function clearPrivateChats() {
  clearChatNotice();
  for (const id of roomChats.keys()) unreadChats.delete(id);
  roomChats.clear();
  mainReply = null;
  selectedChat = 'main';
  drawReplyBar();
  $('privateText').value = '';
  $('privateFeed').replaceChildren();
  delete $('privateFeed').dataset.key;
}

function syncPrivateChats(next) {
  const rooms = privateRooms(next);
  let changed = false;
  for (const id of roomChats.keys()) {
    if (rooms.some(room => room.id === id)) continue;
    if ($('chatNotice').dataset.room === id) clearChatNotice();
    roomChats.delete(id);
    changed = true;
    unreadChats.delete(id);
    if (selectedChat === id) selectedChat = 'main';
  }
  for (const room of rooms) {
    const audience = JSON.stringify(room.members.map(id => {
      const p = next.players.find(p => p.id === id);
      return [id, p?.connected, p?.peer?.voice];
    }));
    const thread = roomChats.get(room.id);
    const membership = next.chatMemberships?.[room.id];
    if (!thread || thread.membership !== membership) {
      if ($('chatNotice').dataset.room === room.id) clearChatNotice();
      roomChats.set(room.id, {messages:[], draft:'', audience, membership});
      unreadChats.delete(room.id);
      changed = true;
    } else if (thread.audience !== audience) {
      if ($('chatNotice').dataset.room === room.id) clearChatNotice();
      thread.audience = audience;
      thread.draft = '';
      thread.reply = null;
    }
  }
  return changed;
}

function privateRoomName(room) {
  if (room.id.startsWith('twins-')) return '双子';
  if (room.id.startsWith('tele-')) return '交信・' + seatName(room.members.find(id => id !== state.me));
  if (room.id.startsWith('lovers-')) return '恋人・' + seatName(room.members.find(id => id !== state.me));
  return {pack:'人狼',foxes:'妖狐',zombies:'ゾンビ',afterlife:'あの世'}[room.id];
}

function selectChat(id) {
  selectedChat = roomChats.has(id) ? id : 'main';
  saveHistory();
  unreadChats.delete(selectedChat);
  drawChatPicker();
  updateTabDots();
  const feed = selectedChat === 'main' ? $('chatFeed') : $('privateFeed');
  feed.scrollTop = feed.scrollHeight;
}

function drawChatPicker() {
  const rooms = connected ? privateRooms(state) : [];
  const privateRoom = rooms.find(room => room.id === selectedChat);
  const picker = $('chatPicker');
  picker.hidden = !rooms.length;
  const options = [['main', mainChatTitle()], ...rooms.map(r => [r.id, privateRoomName(r)])];
  const key = JSON.stringify(options);
  if (picker.dataset.key !== key) {
    picker.dataset.key = key;
    picker.replaceChildren(...options.map(([id, name]) => {
      const btn = button(name, () => selectChat(id), 'room-option');
      btn.dataset.room = id;
      btn.prepend(svgIcon(id === 'main' ? 'chat' : 'lock'));
      btn.setAttribute('aria-controls', id === 'main' ? 'sayForm chatCard' : 'privateForm privateChatCard');
      btn.append(node('small', '未読'));
      return btn;
    }));
  }
  for (const btn of picker.children) {
    btn.setAttribute('aria-pressed', String(btn.dataset.room === selectedChat));
    btn.lastElementChild.hidden = !unreadChats.has(btn.dataset.room);
  }
  $('chatCard').hidden = !!privateRoom;
  $('privateChatCard').hidden = !privateRoom;
  $('sayForm').hidden = !!privateRoom;
  $('privateForm').hidden = !privateRoom;
  $('composerStatus').hidden = !!privateRoom;
  $('privateText').disabled = $('sendPrivate').disabled = !privateRoom;
  const thread = privateRoom && roomChats.get(selectedChat);
  const draft = thread?.draft || '';
  if ($('privateText').value !== draft) $('privateText').value = draft;
  const title = privateRoom ? (privateRoom.id.startsWith('lovers-') ? '恋人' : privateRoomName(privateRoom)) + '専用チャット' : '';
  $('composerAudience').textContent = title || mainChatTitle();
  $('composerAudience').hidden = !picker.hidden;
  $('chatDock').classList.toggle('private-destination', !!privateRoom || !!nightChatChannel());
  $('privateHeading').replaceChildren(svgIcon('lock'), document.createTextNode(title));
  $('privateLabel').textContent = title + 'へのメッセージ';
  $('privateText').placeholder = privateRoom ? privateRoomName(privateRoom) + 'にメッセージ' : '';
  $('audienceSummary').textContent = privateRoom ? '参加者を見る（' + privateRoom.members.length + '人）' : '';
  $('privateAudience').textContent = privateRoom ? '送信先　' + privateRoom.members.map(id =>
    seatName(id) + (id === state.me ? '（自分）' : !playerById(id)?.connected ? '（離席中）' : '')).join('、') : '';
  const feed = $('privateFeed'), messages = thread?.messages || [];
  feed.classList.toggle('can-reply', !!privateRoom);
  const feedKey = JSON.stringify([selectedChat, messages]);
  if (feed.dataset.key !== feedKey) {
    const atBottom = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 16;
    feed.dataset.key = feedKey;
    feed.replaceChildren(...messages.map(m => messageRow(m, messages, selectedChat)));
    if (atBottom) feed.scrollTop = feed.scrollHeight;
  }
  $('privateEmpty').hidden = !!messages.length;
  drawReplyBar();
}

const formatTime = new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit' });
let feedKey = '';
function nightChatChannel() {
  if (!['night','opening'].includes(state.phase) || (state.chatChannel === 'afterlife' && roomChats.has('afterlife'))) return null;
  return state.chatChannel;
}
function mainChatTitle() {
  const night = nightChatChannel();
  return night ? channelName(night) : '村内チャット';
}
function mainChatWritable() {
  return !!state?.chatChannel && !pendingChannel && !(state.chatChannel === 'afterlife' && roomChats.has('afterlife'));
}

function drawReplyBar() {
  const main = selectedChat === 'main', thread = roomChats.get(selectedChat);
  const reply = connected && (main ? mainChatWritable() && mainReply : thread?.reply);
  const bar = $('replyBar'), form = $(main ? 'sayForm' : 'privateForm');
  if (bar.nextElementSibling !== form) form.before(bar);
  bar.hidden = !reply;
  $('replyName').textContent = reply ? reply.name + 'さんに返信' : '';
  $('replyExcerpt').textContent = reply ? reply.text : '';
}
$('cancelReply').onclick = () => {
  if (selectedChat === 'main') mainReply = null;
  else if (roomChats.has(selectedChat)) roomChats.get(selectedChat).reply = null;
  drawReplyBar();
  $(selectedChat === 'main' ? 'sayText' : 'privateText').focus();
};

function messageRow(m, history, roomId) {
  if (m.kind === 'morning' && m.from === null) {
    const row = node('div', undefined, 'morning-message');
    const meta = node('div', undefined, 'meta');
    meta.append(node('b', '朝のお知らせ'), node('small', m.day + '日目'));
    row.append(meta, node('p', m.text));
    return row;
  }
  const sender = (m.from ? playerById(m.from) : null) || state.players.find(p => p.name === m.name);
  const row = node('div', undefined, sender?.id === state.me ? 'message mine' : 'message');
  const body = node('div', undefined, 'msg-body');
  const meta = node('div', undefined, 'meta');
  const detail = [m.day ? m.day + '日目' : '', formatTime.format(m.time), m.kind === 'caption' ? '文字起こし' : '', m.onlyMe ? '自分のみ' : ''].filter(Boolean).join(' · ');
  meta.append(node('b', m.name), node('small', detail));
  if (isChatDeclaration(m)) {
    row.classList.add('chat-declaration');
    meta.append(node('small', '本人の申告', 'chat-report-label'));
  }
  body.append(meta);
  if (m.replyTo != null) {
    const parent = m.quote || history.find(entry => entry.id === m.replyTo);
    const quote = node('blockquote', undefined, 'message-quote');
    if (parent) quote.append(node('b', parent.name + 'さんへの返信'), node('span', parent.text));
    else quote.textContent = '以前の発言への返信';
    body.append(quote);
  }
  body.append(node('p', m.text));
  if (roomId && m.id != null) {
    const control = node('button', '返信', 'reply-button');
    control.type = 'button';
    control.setAttribute('aria-label', m.name + 'さんの発言に返信');
    control.onclick = () => {
      if (!connected || selectedChat !== roomId) return;
      if (roomId === 'main') {
        if (!mainChatWritable() || pendingSay) return;
        mainReply = m;
      } else {
        const thread = roomChats.get(roomId);
        if (!thread?.messages.includes(m)) return;
        thread.reply = m;
      }
      row.classList.remove('reply-open');
      drawReplyBar();
      $(roomId === 'main' ? 'sayText' : 'privateText').focus();
    };
    meta.append(control);
  }
  row.append(makeAvatar(m.name, sender?.id ?? 1), body);
  return row;
}

for (const feed of [$('chatFeed'), $('privateFeed')]) {
  let press;
  const cancel = () => { clearTimeout(press?.timer); press = null; };
  const reveal = row => {
    feed.querySelector('.reply-open')?.classList.remove('reply-open');
    row.classList.add('reply-open');
  };
  feed.addEventListener('pointerdown', e => {
    cancel();
    if (e.target.closest('button')) return;
    const row = e.target.closest('.message');
    feed.querySelector('.reply-open')?.classList.remove('reply-open');
    if (!e.isPrimary || e.button !== 0 || !row || !feed.classList.contains('can-reply')) return;
    press = {x:e.clientX, y:e.clientY, timer:setTimeout(() => reveal(row), 480)};
  });
  feed.addEventListener('pointermove', e => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancel();
  });
  for (const event of ['pointerup','pointercancel','pointerleave','scroll']) feed.addEventListener(event, cancel);
  feed.addEventListener('contextmenu', e => {
    const row = e.target.closest('.message');
    if (!row || !feed.classList.contains('can-reply')) return;
    e.preventDefault(); cancel(); reveal(row);
  });
}

function drawChat() {
  const privateChannel = nightChatChannel();
  const scope = (privateChannel || ['lobby','ended'].includes(state.phase)) ? scopeOf(state) : 'day';
  const publicMessages = [
    ...(state.phase === 'lobby' ? [] : state.chat),
    ...localChat.filter(m => (m.scope === 'day' && state.phase !== 'lobby') ||
      (connected && ['lobby','ended'].includes(state.phase) && m.scope === state.phase)),
  ].sort((a,b) => a.time - b.time);
  const archive = $('dayChatArchive'), dayFeed = $('dayChatFeed');
  const daytime = privateChannel ? publicMessages : [];
  const archiveKey = JSON.stringify(daytime);
  if (archiveKey !== dayFeed.dataset.key) {
    dayFeed.dataset.key = archiveKey;
    dayFeed.replaceChildren(...daytime.map(m => messageRow(m, daytime)));
  }
  archive.hidden = !daytime.length;
  if (archive.hidden) archive.open = false;

  const messages = privateChannel ? localChat.filter(m => connected && m.scope === scope) : publicMessages;
  const key = JSON.stringify([scope, messages]);
  const feed = $('chatFeed');
  if (key !== feedKey) {
    feedKey = key;
    const atBottom = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 16;
    feed.replaceChildren(...messages.map(m => messageRow(m, messages, 'main')));
    if (atBottom) feed.scrollTop = feed.scrollHeight;
  }
  const mini = $('miniChat'), latest = publicMessages.slice(-3);
  const miniKey = JSON.stringify(latest);
  if (mini.dataset.key !== miniKey) {
    mini.dataset.key = miniKey;
    mini.replaceChildren(...latest.map(m => messageRow(m, publicMessages)));
    if (!latest.length) mini.append(node('p', 'まだメッセージはありません。', 'empty'));
  }

  const writable = connected && mainChatWritable();
  feed.classList.toggle('can-reply', writable && !pendingSay);
  $('chatEmpty').hidden = !!messages.length;
  const title = mainChatTitle();
  $('chatHeading').textContent = title;
  $('chatChannel').textContent = privateChannel ? '仲間だけ' : '村全体に公開';
  const hint = !connected ? '再接続を待っています' : pendingChannel ? '送信先を切り替えています' : villageChatPause(state);
  $('composerStatus').textContent = writable ? '' : hint;
  $('sayLabel').textContent = writable ? title + 'へのメッセージ' : title + '・' + hint;
  $('sayText').placeholder = title + 'に書く';
  $('sayText').disabled = !writable;
  $('sendChat').disabled = !writable || !!pendingSay;
  drawReplyBar();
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
$('coFilter').onchange = () => drawClaims();
for (const control of document.querySelectorAll('[data-filter]')) {
  control.onclick = () => { $('coFilter').value = control.dataset.filter; drawClaims(); };
}
$('reportKind').onchange = () => drawClaims();
$('claimRole').onchange = () => { if (state) drawClaims(); };
function toggleDeclarationPanel(type) {
  declarationPanel = declarationPanel === type ? null : type;
  if (declarationPanel === 'claim') $('claimRole').value = playerById(state.me)?.claims.at(-1)?.role || '';
  drawClaims();
  if (declarationPanel === 'claim') $('claimRole').focus({preventScroll:true});
  if (declarationPanel === 'report') $($('reportKindLabel').hidden ? 'reportWhen' : 'reportKind').focus({preventScroll:true});
}
$('overviewClaimButton').onclick = () => toggleDeclarationPanel('claim');
$('reportButton').onclick = () => toggleDeclarationPanel('report');
$('claimForm').onsubmit = e => {
  e.preventDefault();
  if ($('claimRole').value) send('claim', { role: $('claimRole').value });
};
$('retractClaim').onclick = () => send('claim', { role: null });
$('reportForm').onsubmit = e => {
  e.preventDefault();
  if (!$('reportForm').hidden && $('reportTarget').value) {
    send('report', {kind:$('reportKind').value, resultDay:Number($('reportWhen').value),
      target:Number($('reportTarget').value), result:$('reportResult').value});
  }
};

const seatName = id => id === firstVictim.id ? firstVictim.name : playerById(id)?.name || '';

function publicReport(report, showKind = false) {
  const line = node('span', undefined, 'co-report-line');
  const target = report.from === report.target ? '自分' : seatName(report.target) + 'さん';
  const verdict = report.result === 'white' ? '白' : '黒';
  if (showKind) line.append(reportTitles[report.kind] + ' ');
  line.append('「' + target + 'は', node('strong', verdict), '」');
  return line;
}

function claimantRow(player, reports, votes, claim) {
  const item = node('li', undefined, 'claimant');
  const person = node('div', undefined, 'record-person');
  const name = node('div', undefined, 'record-name');
  name.append(node('b', player.name + 'さん'));
  if (player.id === state.me) name.append(node('small', '自分'));
  if (!player.alive) name.append(lossStamp(player.lossKind));
  person.append(makeAvatar(player.name, player.id), name);
  item.append(person);

  const history = reports.filter(report => report.from === player.id);
  const kinds = reportKindsForClaim(claim);
  const latest = claim ? history.findLast(r => kinds.includes(r.kind) && r.target !== player.id) : history.at(-1);
  if (latest) name.append(publicReport(latest, kinds.length !== 1));
  else if (kinds.length) name.append(node('small', history.length ? 'この役職での報告はまだありません' : 'この日の報告はまだありません'));
  const otherReports = history.filter(r => r !== latest);
  if (otherReports.length) {
    const earlier = node('details', undefined, 'earlier-co-results');
    earlier.append(node('summary', 'この日のほかの報告（' + otherReports.length + '件）'));
    for (const report of otherReports.reverse()) {
      earlier.append(publicReport(report, kinds.length !== 1 || !kinds.includes(report.kind)));
    }
    item.append(earlier);
  }
  for (const round of votes) {
    const row = round.rows.find(vote => vote.voter === player.id);
    if (!row) continue;
    const ballot = node('p', undefined, 'public-ballot');
    ballot.append(node('small', round.runoff ? '決選投票' : '投票先'), row.target === null ? '投票なし' : '→ ' + seatName(row.target));
    if (row.weight !== undefined) ballot.append('（' + row.weight + '票）');
    if (row.voided) ballot.append('（無効）');
    item.append(ballot);
  }
  return item;
}

function rolePanel(id, capacity, claimants, reports, votes) {
  const panel = node('section', undefined, 'co-role-panel');
  panel.dataset.role = id;
  panel.classList.toggle('no-claims', !claimants.length);
  panel.classList.toggle('over-capacity', claimants.length > capacity);
  const head = node('div', undefined, 'co-role-head'), title = node('h3');
  const name = roles[id][0];
  const control = node('button', undefined, 'co-guide-link');
  bindGuide(control, id);
  const label = node('span', name);
  label.append(node('small', 'を名乗っている人'));
  control.append(label, svgIcon('help'));
  title.append(control);
  head.append(title,
    node('span', claimants.length + '人', 'co-number'),
    node('small', (overlays.has(id) ? 'サブ配役 ' : '村の配役 ') + capacity + '人', 'role-capacity')
  );
  panel.append(head);
  if (claimants.length) {
    const list = node('ul', undefined, 'claimants');
    list.setAttribute('aria-label', name + 'をCOした人');
    list.append(...claimants.map(player => claimantRow(player, reports, votes, id)));
    panel.append(list);
  }
  return panel;
}

function publicCoSnapshot(day) {
  const entries = Object.entries(plannedCounts(state)).filter(([, count]) => count > 0);
  const groups = new Map(entries.map(([id]) => [id, []]));
  const reports = (state.reports || []).filter(report => report.day === day);
  const votes = state.moderation.showVotes === false ? [] : (state.votes || []).filter(round => round.day === day);
  const reportOnly = [], unclaimed = [];
  for (const player of state.players) {
    const declared = player.claims?.findLast(claim => claim.day <= day)?.role;
    if (groups.has(declared)) groups.get(declared).push(player);
    else if (reports.some(report => report.from === player.id)) reportOnly.push(player);
    else unclaimed.push(player);
  }
  const occupied = entries.filter(([id]) => groups.get(id).length);
  const vacant = entries.filter(([id]) => !groups.get(id).length);
  return {occupied, vacant, groups, reports, votes, reportOnly, unclaimed};
}

function publicCoKey(day) {
  // Only public seat data and opened votes can affect a CO board.
  return JSON.stringify([state.code, state.me, state.day, day, plannedCounts(state), state.moderation.showVotes,
    state.players.map(p => [p.id, p.name, p.alive, p.lossKind, p.claims]), state.reports, state.moderation.showVotes === false ? [] : state.votes]);
}

function renderRolePanels(container, model, onlyClaims) {
  const entries = onlyClaims ? model.occupied : [...model.occupied, ...model.vacant];
  container.replaceChildren(...entries.map(([id, count]) =>
    rolePanel(id, count, model.groups.get(id), model.reports, model.votes)));
}

function drawReportHistory(container, day) {
  const reports = (state.reports || []).filter(r => r.day <= day).reverse();
  container.replaceChildren(...Object.entries(reportTitles).map(([kind, title]) => {
    const seer = kind === 'seer', section = node('section'), entries = reports.filter(r => r.kind === kind);
    section.append(node('h4', title + 'の報告'));
    if (!entries.length) {
      section.append(node('p', 'まだ報告はありません。', 'empty'));
      return section;
    }
    const table = node('table'), head = table.createTHead().insertRow();
    table.setAttribute('aria-label', title + 'の公開履歴');
    for (const label of [seer ? '占った夜' : '判定した日', '報告した人', seer ? '占った相手' : '判定した相手', '判定']) {
      const th = node('th', label); th.scope = 'col'; head.append(th);
    }
    const body = table.createTBody();
    for (const r of entries) {
      const row = body.insertRow();
      row.insertCell().append(reportMoment(kind, r.resultDay), node('small', r.day + '日目に報告'));
      row.insertCell().textContent = seatName(r.from);
      row.insertCell().textContent = seatName(r.target);
      const verdict = node('b', r.result === 'white' ? '白' : '黒', 'result-badge');
      verdict.dataset.result = r.result;
      row.insertCell().append(verdict);
    }
    section.append(table);
    return section;
  }));
}

function drawRoleBoard(day) {
  const onlyClaims = $('coFilter').value === 'claims';
  const key = publicCoKey(day) + '/' + onlyClaims;
  if ($('coRows').dataset.key === key) return;
  $('coRows').dataset.key = key;
  const model = publicCoSnapshot(day);
  $('reportsCard').hidden = !day;
  drawReportHistory($('reportList'), day);
  const current = day === state.day ? model : publicCoSnapshot(state.day);
  $('miniClaims').replaceChildren(...current.occupied.map(([id, count]) => {
    const row = node('li'), label = node('span', undefined, 'mini-claim-role');
    label.append(node('b', roles[id][0]), node('small', '配役 '+count+'人'));
    row.append(label, node('span', current.groups.get(id).map(p => p.name).join('・'), 'mini-claim-names'));
    return row;
  }));
  $('miniClaimsEmpty').hidden = current.occupied.length > 0;
  const summary = $('currentClaims');
  summary.replaceChildren();
  for (const [role] of current.occupied) {
    const group = node('section');
    const list = node('ul', undefined, 'claimants');
    list.append(...current.groups.get(role).map(p => claimantRow(p,current.reports,[],role)));
    group.append(node('h3',roles[role][0]),list);
    summary.append(group);
  }
  if (current.reportOnly.length) {
    const list = node('ul',undefined,'claimants');
    list.append(...current.reportOnly.map(p => claimantRow(p,current.reports,[])));
    summary.append(node('h3','役職を名乗らずに報告した人'),list);
  }
  if (current.unclaimed.length) summary.append(node('h3','まだ名乗っていない人'),
    node('p',current.unclaimed.map(p => p.name + (p.id === state.me ? '（あなた）' : '')).join('、')));
  const total = model.occupied.length + model.vacant.length;
  for (const control of document.querySelectorAll('[data-filter]')) {
    control.setAttribute('aria-pressed', String(control.dataset.filter === $('coFilter').value));
    control.querySelector('.counter').textContent = control.dataset.filter === 'all' ? total : model.occupied.length;
  }
  renderRolePanels($('coRows'), model, onlyClaims);
  $('coEmpty').hidden = $('coRows').childElementCount > 0;
  $('coEmpty').textContent = onlyClaims ? 'この日までにCOした人はいません。' : 'この村の配役はまだ決まっていません。';
  const claimed = state.players.length - model.unclaimed.length - model.reportOnly.length;
  $('claimSummary').hidden = false;
  $('claimSummary').textContent = 'COした人　'+claimed+' / '+state.players.length+'人';
  $('coReportOnly').hidden = !model.reportOnly.length;
  $('coReportOnlyList').replaceChildren(...model.reportOnly.map(p => claimantRow(p, model.reports, model.votes)));
  $('coUnclaimed').hidden = onlyClaims || !model.unclaimed.length;
  $('coUnclaimedTitle').textContent = 'CO・報告のない参加者（'+model.unclaimed.length+'人）';
  $('coUnclaimedList').replaceChildren(...model.unclaimed.map(p => claimantRow(p, [], model.votes)));
  $('votePending').hidden = !day || state.moderation.showVotes === false || model.votes.length > 0;
}

function drawBallotReference() {
  const day = Number($('ballotCoDay').value);
  const container = $('ballotCoRows'), key = publicCoKey(day);
  if (key === container.dataset.key) return;
  container.dataset.key = key;
  const model = publicCoSnapshot(day);
  drawReportHistory($('ballotReports'), day);
  renderRolePanels(container, model, false);
  const extra = $('ballotOtherReports');
  extra.replaceChildren();
  if (model.reportOnly.length) {
    const list = node('ul', undefined, 'claimants');
    list.append(...model.reportOnly.map(p => claimantRow(p, model.reports, model.votes)));
    extra.append(node('h3', '役職未COの報告'), list);
  }
  if (model.unclaimed.length) {
    const details = node('details'), list = node('ul', undefined, 'claimants');
    list.append(...model.unclaimed.map(p => claimantRow(p, [], model.votes)));
    details.append(node('summary', 'CO・報告のない参加者（'+model.unclaimed.length+'人）'), list);
    extra.append(details);
  }
}

function drawClaims() {
  drawClaimOptions();
  const day = selectedCoDay ?? state.day;
  const picker = $('coDay');
  if (picker.dataset.days !== String(state.day)) {
    picker.dataset.days = String(state.day);
    const days = Array.from({length:state.day}, (_, i) => state.day - i);
    picker.replaceChildren(...(days.length ? days.map(d => option(d + '日目', d)) : [option('開始前', 0)]));
  }
  picker.value = String(day);
  picker.disabled = state.day < 2;
  drawRoleBoard(day);

  const me = playerById(state.me);
  const lastClaim = me?.claims.at(-1), current = lastClaim?.role ?? null;
  const kinds = reportKindsForClaim(current);
  const speechPhase = ['day','appeal','defense'].includes(state.phase);
  const canSpeak = connected && me?.alive && speechPhase && state.chatChannel === 'village';
  const overview = state.phase !== 'lobby' || activeTab === 'all';
  const controls = $('overviewClaim'), parent = $(overview ? 'allClaim' : 'tableClaim');
  if (controls.parentElement !== parent) parent.append(controls);
  controls.hidden = overview ? !speechPhase || !me?.alive : activeTab !== 'co';
  const editingToday = overview || day === state.day;
  const canClaim = editingToday && canSpeak;
  const form = $('reportForm'), trigger = $('overviewClaimButton'), reportButton = $('reportButton');
  const claimChanged = form.dataset.claim !== (current || '');
  if (canClaim && claimChanged && $('overviewClaimPanel').contains(document.activeElement)) trigger.focus({preventScroll:true});
  if (!canClaim || claimChanged) declarationPanel = null;
  const claimOpen = declarationPanel === 'claim', reportOpen = declarationPanel === 'report';
  $('overviewClaimPanel').hidden = !declarationPanel;
  trigger.disabled = !canClaim;
  trigger.setAttribute('aria-expanded', String(claimOpen));
  reportButton.hidden = !kinds.length;
  reportButton.disabled = !canClaim;
  reportButton.setAttribute('aria-expanded', String(reportOpen));
  $('overviewClaimTitle').textContent = current ? roles[current][0] + 'でCO中' : 'COする';
  $('overviewClaimHint').textContent = !connected ? '村に再接続しています'
    : !editingToday ? 'COや報告は今日の欄でできます'
    : !me?.alive || !speechPhase ? '生存中の昼にCOできます'
    : !canSpeak ? '自分の発言順にCOできます'
    : current ? '名乗る役職を変更・撤回する' : '村のみんなに役職を名乗る';
  $('claimForm').hidden = $('coHint').hidden = !claimOpen;
  $('claimLabel').textContent = overview ? '名乗る役職' : (me ? me.name : 'あなた') + '（あなた）のCO';
  $('claimRole').disabled = !canClaim;
  $('retractClaim').hidden = overview && !current;
  $('retractClaim').disabled = !canClaim || !current;
  $('claimSubmit').disabled = !canClaim || !$('claimRole').value || current === $('claimRole').value;
  $('claimSubmit').textContent = overview && $('claimRole').value ? roles[$('claimRole').value][0] + 'でCOする' : 'COする';
  $('coHint').textContent = current ? '今は' + roles[current][0] + 'を名乗っています。'
    : lastClaim ? 'COを撤回しました。' : '選んだ役職でCOすると、村のみんなに伝わります。';

  const myReport = reportOpen && state.reports?.findLast(r => r.day === state.day && r.from === state.me);
  const lastReport = $('overviewLastReport');
  lastReport.hidden = !myReport;
  const reportText = myReport ? '今日の公開報告　' + reportTitles[myReport.kind] + '「' + seatName(myReport.target) + 'さんは' + (myReport.result === 'white' ? '白' : '黒') + '」' : '';
  if (lastReport.textContent !== reportText) lastReport.textContent = reportText;
  form.hidden = !reportOpen;
  if (claimChanged) {
    form.dataset.claim = current || '';
    form.reset();
  }
  if (!form.hidden) {
    $('reportKindLabel').hidden = kinds.length < 2;
    if (!kinds.includes($('reportKind').value)) $('reportKind').value = kinds[0];
    const kind = $('reportKind').value, seer = kind === 'seer';
    $('reportSubmit').textContent = reportTitles[kind] + 'を報告';
    $('reportWhenLabel').textContent = seer ? '占った夜' : '判定した日';
    $('reportTargetLabel').textContent = seer ? '占った相手' : '判定した相手';
    const when = $('reportWhen'), whenKey = [state.round, state.day, kind].join('/');
    if (when.dataset.key !== whenKey) {
      when.dataset.key = whenKey;
      const last = state.day - (seer ? 1 : 0);
      when.replaceChildren(...Array.from({length:last + 1}, (_, i) => option(reportMoment(kind, last-i), last-i)));
    }
    const field = $('reportTarget'), prev = field.value;
    const members = state.players.filter(p => p.id !== me.id).map(p => [p.id, p.name + (p.alive ? '' : '（脱落）')]);
    const key = JSON.stringify(members);
    if (field.dataset.members !== key) {
      field.dataset.members = key;
      field.replaceChildren(option('相手を選ぶ', ''), ...members.map(([id, name]) => option(name, id)));
      if (members.some(([id]) => String(id) === prev)) field.value = prev;
    }
  }
}

const journalPeriods = { ...PHASE_TITLES, dawn:'夜明け', night:'夜', appeal:'朝のアピール', day:'昼の議論', runoff:'決選投票' };
const journalKinds = { ...publicNoticeTitles, execution:'処刑', runoff:'同票', nightLoss:'犠牲者', guardSave:'護衛成功', revival:'復活', departure:'退去', timeout:'脱落', claim:'CO', report:'公開報告' };
const journalDayName = day => day === 0 ? '初夜' : day + '日目';
let journalKey = '', journalSeat = '';

function drawJournal() {
  const picker = $('journalDay'), list = $('journalEvents'), card = $('historyCard');
  const lobby = state.phase === 'lobby';
  const seatKey = JSON.stringify([state.code, state.me, lobby]);
  if (journalSeat !== seatKey) {
    journalSeat = seatKey;
    picker.replaceChildren();
    list.replaceChildren();
    $('moreLog').open = false;
    journalKey = '';
  }
  card.hidden = lobby;
  if (lobby) {
    $('history').replaceChildren();
    delete $('history').dataset.key;
    return;
  }
  if (!$('playJournal').open && activeTab !== 'stage') return;
  if (boardSnapshot) $('publicTimeline').replaceChildren(drawProgressTable(boardSnapshot));
  const news = state.news || [], readings = state.readings || [], moments = state.readingMoments || [];
  const lastDay = Math.max(state.day, ...news.map(e => e.day));
  const undated = readings.some((_, i) => moments[i]?.day == null);
  const optionsKey = lastDay + '/' + undated;
  if (!picker.length || picker.dataset.key !== optionsKey) {
    const previous = picker.value;
    const days = Array.from({length:lastDay}, (_, i) => lastDay-i-1);
    picker.replaceChildren(option(journalDayName(lastDay) + '（最新）', ''), ...days.map(day => option(journalDayName(day), day)));
    if (undated) picker.append(option('日付不明の個人結果', 'undated'));
    if ([...picker.options].some(o => o.value === previous)) picker.value = previous;
    picker.disabled = picker.length === 1;
    picker.dataset.key = optionsKey;
  }
  const day = picker.value === 'undated' ? null : Number(picker.value || lastDay);
  const events = news.map((e, i) => ({...e, order:e.seq ?? i+1})).filter(e => e.day === day);
  if (day === 0) events.unshift({phase:'night', text:'村が始まり、役職が配られました。', order:0});
  readings.forEach((text, i) => {
    const moment = moments[i];
    if ((moment?.day ?? null) !== day) return;
    events.push({text, phase:moment?.phase, order:(moment?.after ?? 0)+0.5,
      personal:true, title:state.readingTitles?.[i] || '役職の結果'});
  });
  events.sort((a,b) => a.order-b.order);
  const key = JSON.stringify([day, events]);
  if (journalKey !== key) {
    journalKey = key;
    list.replaceChildren(...events.map(e => {
      const row = node('li', undefined, 'journal-event');
      const meta = node('div', undefined, 'journal-meta');
      if (e.phase) meta.append(node('span', journalPeriods[e.phase] || e.phase));
      if (e.personal) {
        row.classList.add('personal');
        meta.append(node('b', '自分だけ'), node('span', e.title));
      } else if (journalKinds[e.kind]) {
        meta.append(node('b', journalKinds[e.kind]));
        if (isLossNews(e)) row.classList.add('loss');
      }
      row.append(meta, node('p', e.text));
      return row;
    }));
    $('journalEmpty').hidden = !!events.length;
  }
  const log = state.log || [], history = $('history'), logKey = JSON.stringify(log);
  $('moreLog').hidden = !log.length;
  if (history.dataset.key !== logKey) {
    history.dataset.key = logKey;
    history.replaceChildren(...[...log].reverse().map(line => node('li', line)));
  }
}
$('journalDay').onchange = drawJournal;

function drawRecords() {
  const anonymous = state.moderation.showVotes === false;
  const votes = (anonymous ? state.voteTotals : state.votes) || [], ended = state.phase === 'ended';
  $('votesCard').hidden = !votes.length && state.phase !== 'vote';
  const rounds = $('voteRounds'), key = JSON.stringify([state.code, anonymous, votes]);
  if (rounds.dataset.key !== key) {
    rounds.dataset.key = key;
    const open = new Set([...rounds.querySelectorAll('details[open]')].map(d => d.dataset.round));
    rounds.replaceChildren(...[...votes].reverse().map((v, i) => {
      const details = node('details'), title = v.day + '日目・' + (v.runoff ? '決選投票' : '通常投票');
      details.dataset.round = title;
      details.open = i === 0 || open.has(title);
      const table = node('table'), head = table.createTHead().insertRow();
      for (const label of (anonymous ? ['候補', '得票数'] : ['投票した人', '投票先'])) { const th = node('th', label); th.scope = 'col'; head.append(th); }
      const body = table.createTBody();
      if (anonymous) for (const {target, count} of v.totals || []) {
        const row = body.insertRow(), th = node('th', seatName(target)); th.scope = 'row';
        row.append(th, node('td', count + '票'));
      }
      else for (const { voter, target, voided, weight } of v.rows) {
        const row = body.insertRow(), th = node('th', seatName(voter)); th.scope = 'row';
        row.append(th, node('td', target === null ? '投票なし' : seatName(target) + (weight === undefined ? '' : '（' + weight + '票）') + (voided ? '（開票時に無効）' : '')));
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
  clearChatNotice();
  audienceVersion++; captions.discard(); $('sayText').value = '';
  pendingChannel = { channel, turn: state.turn };
  releaseMic(); renderVoice(); drawChat(); send('talkChannel', { channel });
}
$('talkChannel').onchange = e => switchNightChannel(e.target.value);
$('voiceTalkChannel').onchange = e => switchNightChannel(e.target.value);

function guideButton(id, source) {
  const control = node('button', undefined, 'role-help');
  bindGuide(control, id, source);
  control.setAttribute('aria-label', roles[id][0] + 'の説明');
  control.append(svgIcon('help'));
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
  $('roleStartTip').hidden = true;
  showGuideText(id, source === 'self');
  $('privateRoleTurn').hidden = source !== 'self';
  if (source !== 'self') drawResultHistory($('roleResultHistory'), null);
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
  const actions = state.powers.filter(power => !isAutomaticAttack(state, power)).map(p => '「' + p.label + '」');
  if (actions.length) return '行動欄で' + actions.join('、') + 'を選べます。';
  if (state.powers.some(power => isAutomaticAttack(state, power))) return '今夜の襲撃は自動です。朝までお待ちください。';
  if (state.phase === 'vote' && state.targets.length) return state.choice
    ? '投票先を選びました。開票前なら行動欄で変更できます。' : '夕方の投票です。行動欄で投票先を一人選んでください。';
  if (!playerById(state.me)?.alive) return '今は脱落しています。これまでに届いた情報をここで読み返せます。';
  if (state.phase === 'appeal' || state.phase === 'defense') return state.appealQueue[0] === state.me
    ? '今はあなたが話す番です。話し終えたら画面上部の「発言を終える」で次の人に交代できます。' : '画面上部で発言順を確認できます。今の発言者の話を聞きましょう。';
  if (state.phase === 'day') return '今は自由討論です。昼の発言やCO表を手掛かりに、夕方の投票先を考えましょう。';
  return '今は自分で選ぶ行動はありません。次の場面を待ちましょう。';
}
function drawPrivateRole() {
  if ($('roleGuideDialog').dataset.role !== state.role) showGuideText(state.role, true);
  $('roleTurnText').textContent = currentRoleHint();
  $('roleGoAction').hidden = state.phase === 'night' && !(state.powers || []).some(power => !isAutomaticAttack(state, power)) && !state.powerRequired && (state.catalogVersion >= 3 || !state.targets.length);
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
  drawResultHistory($('roleResultHistory'), state);
  const lines = otherRoleNotes(state);
  $('privateRoleNotes').hidden = !lines.length;
  $('roleNotes').replaceChildren(...lines.map(line => node('li', line)));
}
function drawRole() {
  const available = !!state.role && state.phase !== 'ended';
  const wolf = available && wolfKinds.has(state.role);
  $('reveal').hidden = !available;
  $('reveal').classList.toggle('wolf-role', wolf);
  $('myRoleIcon').setAttribute('href', wolf ? '#i-wolf' : '#i-lock');
  $('myRoleName').textContent = available ? roles[state.role][0] : '';
  drawResultSummary($('reveal'), available ? state : null);
  const subs = available ? (state.knownSubRoles || []) : [];
  $('myRoleSubs').hidden = !subs.length;
  $('myRoleSubs').textContent = subs.length ? 'サブ役職　' + subs.map(id => roles[id][0]).join('・') : '';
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
      li.append(makeAvatar(p.name, p.id), node('b', p.name + (p.id === state.me ? '（自分）' : '')));
      if (!p.alive) li.append(lossStamp(p.lossKind));
      li.append(node('small', seatStatusText(p, isTalking)));
      // 募集した村では、合わない相手の声を自分の端末でだけ消せる。相手には伝わらない。
      if (!compact && state.public && state.voiceEnabled !== false && p.id !== state.me && p.peer) {
        const muted = isMuted(p), toggle = node('button', muted ? '声を戻す' : '声を消す', 'seat-mute');
        toggle.type = 'button';
        toggle.setAttribute('aria-pressed', String(muted));
        toggle.setAttribute('aria-label', p.name + 'さんの' + (muted ? '声を戻す' : '声を消す'));
        toggle.onclick = () => {
          if (muted) mutedPeers.delete(p.peer.identity);
          else { mutedPeers.add(p.peer.identity); voice.flush(); }
          saveMutes();
          drawSeats();
        };
        li.append(toggle);
      }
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
  if (!me.alive && state.phase === 'night' && !state.channel) $('channel').textContent = '現在、参加できる夜のボイス通話はありません。';
  const textOnly = state.voiceEnabled === false;
  $('voiceControls').hidden = textOnly;
  $('captionSwitch').disabled = textOnly;
  if (textOnly) $('channel').textContent = '村全体のボイスはオフです。文字チャットで参加できます。';
  voice.setAllowed(connected && !pendingChannel && !!state.channel);
  voice.setTurn(captureVersion);
  $('micActionLabel').textContent = micBusy ? 'マイクの開始を取り消す' : voice.stream ? 'マイクをオフにする' : 'マイクをオンにする';
  placeSpeakerControls();
  $('mic').disabled = !connected || !!pendingChannel || !state.channel;
  $('mic').setAttribute('aria-pressed', String(!!voice.stream));
  $('speakerAudience').textContent = textOnly ? '村全体へ' : voice.stream ? '村全体へ送話中' : micBusy ? '村全体へ · 初回はマイクを許可してください' : '村全体へ · マイクはオフ';
  const playbackOn = !voice.playbackMuted && voice.context?.state === 'running';
  $('startListening').hidden = !connected || textOnly || voice.playbackMuted || playbackOn;
  $('listen').textContent = playbackOn ? 'オン' : 'オフ';
  $('listen').setAttribute('aria-checked', String(playbackOn));
  const playbackStatus = playbackOn || voice.playbackMuted ? '' : '通話相手の声を聞くには、スイッチをオンにしてください。';
  $('listenStatus').hidden = !playbackStatus;
  if ($('listenStatus').textContent !== playbackStatus) $('listenStatus').textContent = playbackStatus;
  $('micHint').textContent = voice.stream
    ? 'マイクはオンです。もう一度押すとオフになります。'
    : micBusy
      ? '初回はブラウザでマイクを許可してください。'
      : 'マイクはオフです。タップ、クリック、スペースキー、Enterキーで切り替えられます。';
  $('captionSwitch').checked = captions.status !== 'off';
  $('captionHint').textContent = captions.status === 'loading'
    ? '日本語モデルを準備中です。通話はそのまま使えます。'
    : captions.status === 'ready'
      ? 'オン · マイクをオンにして話すと、認識した文が通話相手のチャットに届きます。'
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
  if (discussionWarning(state, state.deadline - Date.now(), warnedDeadline)) {
    warnedDeadline = state.deadline;
    announcer.say(['thirtySeconds']);
  }
  document.querySelectorAll('[data-timer-wrap]').forEach(el => { el.hidden = !active; });
  if (active) document.querySelectorAll('[data-clock]').forEach(el => { el.textContent = text; });
}

function drawPhaseHeaders() {
  const title = state.phase === 'night' && state.day === 0 ? '初夜' : state.phase === 'vote' && state.runoff ? '決選投票' : PHASE_TITLES[state.phase] || '';
  const alive = state.players.filter(p => p.alive).length;
  const total = state.players.length;
  const countHtml = state.phase === 'lobby'
    ? ['参加 ', total + ' / ' + lobbyLimit() + ' 人']
    : ['生存 ', alive + ' / ' + total + ' 人'];

  const period = ['appeal','day'].includes(state.phase) ? 'day'
    : ['defense','vote'].includes(state.phase) ? 'vote' : ['opening','night'].includes(state.phase) ? 'night' : '';
  const symbol = {day:'sun', vote:'sunset', night:'moon'}[period] || 'stage';
  $('mastPhaseIcon').replaceChildren(svgIcon(symbol));
  $('mastPhase').textContent = state.phase === 'lobby' ? title : state.day ? state.day + '日目' : 'ゲーム開始';
  $('mastAlive').textContent = countHtml[0] + countHtml[1];
  $('voiceCount').textContent = countHtml[0] + countHtml[1];
  const track = document.querySelector('.phase-track');
  track.hidden = !period;
  for (const step of track.children) {
    if (step.dataset.step === period) step.setAttribute('aria-current','step');
    else step.removeAttribute('aria-current');
  }

  const [speaker, next] = speakingOrder(state);
  const strip = $('speakerStrip');
  strip.hidden = !connected || !speaker;
  placeSpeakerControls();
  if (!strip.hidden) {
    const mine = speaker.id === state.me;
    $('finishMySpeech').hidden = !mine && state.host !== state.me;
    $('finishMySpeech').textContent = mine ? '発言を終える' : '次の発言者へ';
    strip.classList.toggle('my-turn', mine);
    // 募集した村では、自分が何番目に話すかを出す。途中で発言を終えた人がいても番号は変わらない。
    // いま話している時と、次が自分の時は、すでに名前が出ているので番号は足さない。
    const place = state.appealQueue.indexOf(state.me);
    const order = state.public && state.appealTotal && place > 1 ? 'あなたは' + (state.appealTotal - state.appealQueue.length + place + 1) + '番目' : '';
    $('speakerOrder').hidden = !order;
    const turnText = {
      speakerLabel: (state.phase === 'appeal' ? '朝のアピール' : '決選前の弁明') + ' · ' + (mine ? 'あなたの番' : 'いま話す人'),
      speakerName: mine ? (state.phase === 'defense' ? '投票前の弁明をどうぞ' : 'みんなに一言どうぞ') : speaker.name + 'さんが発言中です',
      speakerNext: (next ? '次に話す人　' + next.name + 'さん' + (next.id === state.me ? '（あなた）' : '') : 'このあと　' + (state.phase === 'appeal' ? '自由討論' : '決選投票')),
      speakerOrder: order,
    };
    for (const [id, value] of Object.entries(turnText)) if ($(id).textContent !== value) $(id).textContent = value;
  }
  const noteEl = $('heroNote');
  if (state.phase === 'ended') {
    noteEl.textContent = state.winner === '全滅' ? '村は全滅しました' : state.winner + 'の勝利';
    noteEl.hidden = false;
  } else if (state.day === 0 && ['opening','night'].includes(state.phase)) {
    noteEl.textContent = '今夜、人狼が噛めるのは' + firstVictim.name + 'だけです。';
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
  }
}

$('openVillageHistory').onclick = () => {
  nav('stage');
  $('historyCard').focus();
};

function drawVillageUpdates() {
  const news = state.news || [];
  const morning = ['appeal','day'].includes(state.phase) ? news.filter(e => e.kind === 'morning' && e.day === state.day) : [];
  const lines = $('morningLines'), morningKey = JSON.stringify(morning);
  if (lines.dataset.key !== morningKey) {
    lines.dataset.key = morningKey;
    lines.replaceChildren(...morning.map(e => node('li', e.text)));
    $('morningNotice').hidden = !morning.length;
  }
  drawVillageBulletin($('lossNotice'),boardSnapshot,true);
  $('openVillageHistory').hidden = state.phase === 'lobby';
  drawChatPicker();
  const rooms = connected ? privateRooms(state) : [];
  const pack = rooms.find(room => room.id === 'pack');
  $('packNames').hidden = !pack;
  $('packNames').textContent = pack ? '人狼チャットの参加者　' + (pack.members.filter(id => id !== state.me).map(seatName).join('、') || '自分ひとり') : '';
  $('openPrivateChat').hidden = !rooms.length;
  $('openPrivateChat').textContent = rooms.length ? privateRoomName(rooms[0]) + '専用チャットを開く' : '';
  const readings = state.readings || [];
  const expectsReading = ['medium','seer'].includes(state.role);
  $('personalCard').hidden = !rooms.length;
  $('readingPanel').hidden = !readings.length && !expectsReading;
  const titles = state.readingTitles || [];
  const title = titles.at(-1) || (expectsReading ? roles[state.role][0] + 'の' + reportTitles[state.role] : '届いた結果');
  $('readingTitle').textContent = title + '（自分だけ）';
  const latest = readings.at(-1) || (state.role === 'medium' ? '処刑・突然死・退出があると、ここにその人の霊能結果が届きます。'
    : state.phase === 'opening' ? '相手決めの後、初夜の占いが始まります。' : '占う相手を決定すると、ここに結果が届きます。');
  if ($('lastReading').textContent !== latest) $('lastReading').textContent = latest;
  $('earlierReadings').hidden = readings.length < 2;
  $('earlierReadings').querySelector('ul').replaceChildren(...readings.slice(0,-1).map((message,i) => node('li', [readingTime(state.readingMoments?.[i]), titles[i], message].filter(Boolean).join('　'))).reverse());
  const ballots = state.packVotes || [];
  $('packBallots').hidden = !ballots.length;
  $('packBallots').textContent = ballots.length ? '仲間の噛み先　' + ballots.map(v => seatName(v.from) + ' → ' + v.targets.map(seatName).join('・')).join(' ／ ') : '';
  $('timeoutHint').hidden = !state.powerRequired;
  // 突然死の対象は毎回選ぶ能力だけ。投票の代わりに使う能力（貯票・封印）は、投票でも行動済みになる。
  const due = state.powers.filter(p => !p.optional);
  $('timeoutHint').textContent = 'この村では、能力を選ばず時間切れになると突然死します。' +
    (state.powers.some(p=>p.id==='bankVote') ? '投票するか、票を貯めてください。'
      : state.phase === 'vote' ? (due.length && due.every(p => p.slot === 'main') ? '投票するか、「' + due[0].label + '」を選んでください。' : '投票とは別に、役職の能力も選んでください。')
      : state.powers.some(p=>p.id==='attack') && state.pack?.length && state.phase === 'night' ? '仲間の噛み先の投票も有効です。' : '');
}

function placeSpeakerControls() {
  const mine = connected && ['appeal','defense'].includes(state.phase) && state.appealQueue[0] === state.me;
  const journalOpen = $('playJournal').open;
  const inVoice = $('playVoice').open || (state.phase === 'lobby' && activeTab === 'voice');
  const available = mine && !inVoice && !journalOpen;
  const useMic = available && state.voiceEnabled !== false && state.channel === 'village';
  const onCard = state.phase !== 'lobby' && !inVoice && !journalOpen && !useMic && connected && state.voiceEnabled !== false && !!state.channel;
  const docked = !useMic && !onCard && !inVoice && (micBusy || !!voice.stream);
  $('liveMicDock').hidden = !docked;
  const mic = $('mic'), holder = $(useMic ? 'speakerMic' : onCard ? 'playMic' : docked ? 'liveMicDock' : 'voiceMic');
  if (mic.parentElement !== holder) holder.prepend(mic);
  mic.setAttribute('aria-describedby', useMic ? 'speakerAudience micHint' : 'micHint');
  $('speakerActions').hidden = !useMic;
  $('voiceMic').hidden = useMic || onCard;
  $('playMicAudience').hidden = !onCard;
  if (onCard) $('playMicAudience').textContent = (state.channel === 'village' ? '村全体' : state.channel === 'afterlife' ? '脱落者' : channelName(state.channel)) + 'へ';
  $('playWrite').hidden = !connected || !mainChatWritable() || !['appeal','defense','day','ended'].includes(state.phase);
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
  // 残り回数は、いまの日が入る区切り（1・2日目、3・4日目…）の分をサーバーが数えて送ってくる。
  const remaining = state.extensionsLeft;
  $('extendDay').hidden = state.phase !== 'day' || !(remaining > 0);
  $('extendDay').textContent = '昼を60秒延長（残り' + remaining + '回）';
  const field = $('sceneTarget');
  if (field.dataset.phase !== state.phase) {
    field.dataset.phase = state.phase;
    field.replaceChildren(...['day','vote','night'].filter(p => p !== state.phase).map(p => option(PHASE_TITLES[p],p)));
  }
}

// Keep the live controls and their handlers when moving between the lobby and the match.
const playSlots = {
  overviewTurn:'playAction', speakerStrip:'playSpeaker', allClaim:'playDeclare', starterTip:'playDeclare',
  'view-chat':'playLog', 'view-co':'playCoDetails', 'view-voice':'playVoiceBody', 'view-stage':'playJournalBody',
  hostControls:'lobbyMain', personalCard:'playVoiceBody'
};
const lobbyPositions = new Map(Object.keys(playSlots).map(id => {
  const marker = document.createComment(id);
  $(id).before(marker);
  return [id, marker];
}));
function placePlayCo() {
  if (!$('room').classList.contains('in-play')) return;
  if (!narrowBallot.matches && $('playCoSheet').open) $('playCoSheet').close();
  const host = $(narrowBallot.matches ? 'playCoBody' : 'playCo');
  if ($('playReference').parentElement !== host) host.append($('playReference'));
}
function setPlayLayout(playing) {
  if ($('room').classList.contains('in-play') === playing) return false;
  $('room').classList.toggle('in-play', playing);
  $('playBoard').hidden = !playing;
  $('playCoDetails').open = false;
  $('playVoice').open = $('playJournal').open = false;
  if ($('playCoSheet').open) $('playCoSheet').close();
  for (const [id, slot] of Object.entries(playSlots)) {
    if (playing) $(slot).append($(id));
    else lobbyPositions.get(id).after($(id));
  }
  for (const [key,label] of TABS) {
    const pane = $('view-' + key);
    pane.hidden = !playing && key !== 'all';
    if (playing) {
      pane.setAttribute('role','region');
      pane.removeAttribute('aria-labelledby');
      pane.setAttribute('aria-label',label);
    } else {
      pane.setAttribute('role','tabpanel');
      pane.removeAttribute('aria-label');
      pane.setAttribute('aria-labelledby','tab-'+key);
    }
  }
  placePlayCo();
  return true;
}
narrowBallot.addEventListener('change',placePlayCo);
$('playCoButton').onclick = () => nav('co',true);
$('closePlayCo').onclick = () => $('playCoSheet').close();
$('playCoSheet').addEventListener('close', () => {
  if (activeTab === 'co' && !$('playCoSheet').open) activeTab = 'all';
});
$('playJournal').ontoggle = () => {
  if (!state || state.phase === 'lobby') return;
  if ($('playJournal').open) drawJournal();
  placeSpeakerControls();
};
$('playVoice').ontoggle = () => { if (state) placeSpeakerControls(); };
for (const [id, section] of [['stage','playJournal'],['voice','playVoice']]) {
  $(section).querySelector('summary').onclick = event => {
    event.preventDefault();
    nav($(section).open ? 'all' : id, true);
  };
}
$('playBoard').addEventListener('focusin', event => {
  if (event.target === $('playBoard') || event.target.closest('.play-turn')) activeTab = 'all';
});
$('playWrite').onclick = () => {
  selectChat('main');
  $('sayText').focus();
};

function placeGameControls() {
  const lobby = state.phase === 'lobby';
  const setup = $('villageSettings'), turn = $('turnControls');
  const setupParent = $('view-stage');
  const turnParent = $(lobby ? 'lobbyMain' : 'overviewTurn');
  if (lobby && setup !== setupParent.firstElementChild) setupParent.prepend(setup);
  if (!lobby && setup !== setupParent.lastElementChild) setupParent.append(setup);
  if (turn.parentElement !== turnParent) turnParent.prepend(turn);

  updateMastTitle();
}

function render() {
  placeGameControls();
  updateLineupEditor();
  $('homeScreen').hidden = true;
  $('room').hidden = false;
  updateBoard();
  drawPhaseHeaders();
  if (state.phase !== 'lobby') $('playIdentity').textContent = seatName(state.me) + '（あなた）';
  drawOverviewAlert();
  drawStarterTip();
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
  drawBallot();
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

  drawJournal();
}

$('entryForm').onsubmit = async e => {
  e.preventDefault();
  if ($('entryFields').disabled) return;
  const name = $('name').value.trim(), invitation = parseInvite($('code').value.trim());
  if (!name || [...name].length > 16) { notice('名前は1〜16文字で入力してください。'); return; }
  if (mode === 'join' && !invitation) { notice('鍵付きの招待リンク全体を入力してください。'); return; }
  if (mode === 'find') return;
  const type = mode, voiceEnabled = $('createVoice').value === 'on';
  const plan = type === 'create' ? { voiceEnabled } : {};
  const recruit = type === 'create' && $('createKind').value === 'recruit';
  const counts = recruit ? recommended($('createRecommend').value, Number($('createSize').value)) : null;
  if (recruit && !counts) { notice('人数と配役を選び直してください。'); return; }
  if (type === 'create' && !recruit && $('createCapacity').value) plan.capacity = Number($('createCapacity').value);
  entryKind = type === 'create' ? 'create' : 'invite';
  createPlan = recruit ? { counts } : null;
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
    setEntryBusy(false); createPlan = null;
    notice('安全な入村には、端末の鍵を保存できるブラウザが必要です。');
  }
};
$('findTab').onclick = () => setMode('find');
$('createTab').onclick = () => setMode('create');
$('joinTab').onclick = () => setMode('join');
$('createKind').onchange = $('createSize').onchange = $('createRecommend').onchange = syncCreateFields;
$('refreshVillages').onclick = refreshVillages;
$('closeVillage').onclick = () => $('villageDialog').close();
// 村の一覧から入る。入る時にだけ、その村の通話の鍵をサーバーから受け取る。
$('villageForm').onsubmit = async e => {
  e.preventDefault();
  const village = viewedVillage, name = $('villageNick').value.trim();
  if (!village || $('villageFields').disabled) return;
  if (!name || [...name].length > 16) { villageProblem('名前は1〜16文字で入力してください。'); return; }
  setEntryBusy(true);
  sfx.unlock();
  voice.listen().catch(() => {});
  save('tsukimachi-name', name);
  $('name').value = name;
  try {
    const response = await fetch('/village?v=' + encodeURIComponent(village.code), { cache: 'no-store' });
    if (response.status === 404) {
      setEntryBusy(false);
      $('villageDialog').close();
      notice('この村は募集を締め切りました。ほかの村を選んでください。');
      refreshVillages();
      return;
    }
    const info = await response.json();
    if (!response.ok || !/^[\w-]{43}$/.test(info.key)) throw Error();
    if (seat) await forgetSeat(seat.id);
    seat = await createSeat();
    roomSecret = info.key;
    entryKind = 'public'; createPlan = null;
    $('villageDialog').close();
    connect({ type: 'join', name, code: village.code });
  } catch {
    setEntryBusy(false);
    villageProblem('村に入れませんでした。通信の状態を確かめて、もう一度お試しください。');
  }
};
$('cancelRecruit').onclick = () => $('recruitDialog').close();
$('confirmRecruit').onclick = () => {
  $('recruitDialog').close();
  if (state?.phase === 'lobby' && state.me === state.host) send('recruit', { open: true, key: roomSecret });
};

const releaseMic = bindMicToggle($('mic'), () => micBusy || !!voice.stream, async () => {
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
async function startListening() {
  try { await voice.listen(); }
  catch { notice('通話相手の声をオンにできませんでした。もう一度押してください。'); }
  renderVoice();
}
$('startListening').onclick = startListening;
$('listen').onclick = () => {
  const mute = !voice.playbackMuted && voice.context?.state === 'running';
  voice.setPlaybackMuted(mute);
  saveMutes();
  if (!mute) return startListening();
  renderVoice();
};
$('reveal').onclick = () => {
  if (state?.role && state.phase !== 'ended') openRoleGuide(state.role, 'self');
};
$('closeRoleGuide').onclick = () => $('roleGuideDialog').close();
$('roleGoAction').onclick = () => { $('roleGuideDialog').close(); nav('all', true); };
$('roleGuideDialog').onclose = () => {
  if ($('roleGuideDialog').open) return;
  drawResultHistory($('roleResultHistory'), null);
  $('roleStartTip').hidden = true;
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
  const villageSocket = socket;
  const items = await Promise.all(state.players.map(async p => [
    node('dt', p.name + (p.id === state.me ? '（自分）' : '')),
    node('dd', p.id === state.me || call?.peers.get(p.id)?.keys ? await safetyNumber(p.peer.identity) : '通話用の鍵の照合待ち'),
  ]));
  if (villageSocket !== socket || !state) return;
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
addEventListener('pagehide', () => { clearChatNotice(); broadcast?.postMessage({type:'board', board:null}); pauseCaptions(); voice.disable(); clearSound(); });
function watchConnection(ws, timeout) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (ws === socket && session && !document.hidden) reconnectOnReturn();
  }, timeout);
}
function refreshOnReturn() {
  if (document.hidden) return;
  if (!session) {
    if (!$('entryFields').disabled && !state) showResumeSeats();
    return;
  }
  if (lostWindow()) return;
  // 画面を点けたままにする指定は、画面を離れると外れる。戻ったら掛け直す。
  keepScreenOn();
  if (restoreCaptions) {
    restoreCaptions = false;
    if (state && state.voiceEnabled !== false) captions.enable();
  }
  resumePlayback();
  if (refreshTimer) return;
  if (socket?.readyState === WebSocket.CONNECTING || socket?.readyState === WebSocket.OPEN && !connected) {
    watchConnection(socket, 8000);
  } else if (connected && socket?.readyState === WebSocket.OPEN) {
    watchConnection(socket, 4000);
    pendingRefresh = ++refreshId;
    socket.send(JSON.stringify({type:'refresh', refreshId:pendingRefresh}));
  } else reconnectOnReturn();
}
function reconnectOnReturn() {
  const previous = socket;
  dropConnection();
  if (state) render();
  connect({type:'resume', ...session});
  previous?.close();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { clearTimeout(refreshTimer); refreshTimer = null; clearChatNotice(); pauseCaptions(); }
  else refreshOnReturn();
});
addEventListener('online', refreshOnReturn);
addEventListener('focus', refreshOnReturn);
document.addEventListener('resume', refreshOnReturn);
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
$('createSize').replaceChildren(...Array.from({ length: MAX_PLAYERS - 4 }, (_, i) => option(i + 5 + '人', String(i + 5))));
setMode(mode);
// トップ画面で「村を探す」を開いている間は、一覧を時々読み直す。
setInterval(() => {
  if (!state && mode === 'find' && !document.hidden && !$('villageDialog').open && !$('entryFields').disabled) refreshVillages();
}, 10_000);
nav('all');
drawVillage(document.querySelector('.scene'));
setInterval(clock, 250);
// 無料のサーバーは、通信が15分途絶えると休止して村が消える。村にいる間は4分ごとに小さな合図を送る。
setInterval(() => {
  if (connected && state && socket?.readyState === WebSocket.OPEN) socket.send('{"type":"ping"}');
}, 240_000);

function tabSession(code) {
  try { return JSON.parse(load(storageKey(code))); } catch { return null; }
}
async function showResumeSeats() {
  const seats = await savedSessions().catch(() => []);
  const code = new URL(location.href).searchParams.get('v')?.toUpperCase();
  const tab = code && tabSession(code);
  if (tab && !seats.some(s => s.seatId === tab.seatId)) seats.push(tab);
  const matches = seats.filter(s => !code || s.code === code);
  $('resumeSeats').hidden = !matches.length;
  $('resumeSeats').querySelector('.tool-row').replaceChildren(...matches.map(saved => {
    const btn = node('button', saved.name + 'として村 ' + saved.code + ' に戻る', 'secondary');
    btn.type = 'button';
    btn.onclick = () => {
      if (!readMutes(saved.seatId)?.playback) voice.listen().catch(() => {});
      resumeSeat(saved);
    };
    return btn;
  }));
}
async function resumeSeat(saved) {
  setEntryBusy(true);
  try {
    const identity = await readSeat(saved.seatId);
    if (!identity) {
      save(storageKey(saved.code), null);
      await forgetSeat(saved.seatId);
      await showResumeSeats();
      setEntryBusy(false); notice('このブラウザに元の席の鍵がありません。招待リンクから入村してください。'); return;
    }
    seat = { id: saved.seatId, identity };
    roomSecret = saved.secret;
    entryKind = ['public', 'create'].includes(saved.kind) ? saved.kind : 'invite';
    session = { code: saved.code, token: saved.token, name: saved.name };
    save(storageKey(saved.code), JSON.stringify(saved));
    history.replaceState(null, '', '/?v=' + saved.code);
    $('cancelResume').hidden = false;
    notice('元の席に再接続しています…', true);
    connect({ type: 'resume', ...session });
  } catch {
    if (session && seat) exitRoom(false);
    else { setEntryBusy(false); showResumeSeats(); }
    notice('元の席の情報を読み込めませんでした。もう一度「戻る」を押してください。');
  }
}
$('cancelResume').onclick = () => { exitRoom(false); notice('復帰を中断しました。元の席は入口から選べます。'); };
const saved = invite && tabSession(invite);
if (saved?.code === invite && !replacedWindow(saved.owner, saved.seatId)) resumeSeat(saved);
else showResumeSeats();
