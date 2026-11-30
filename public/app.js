import { roles, presets, lineup, roleCounts, roleGroups, baseRoles, overlays, seatsIn, customProblem, MAX_PLAYERS } from './rules.js';
import { Voice } from './audio.js';
import { drawVillage } from './village.js';
import { newEndpoint, newSecret, safetyNumber, signChallenge } from './secure.js';
import { createSeat, readSeat, forgetSeat } from './seat.js';
import { PrivateCall, audienceChanged } from './private-call.js';
import { bindPushToTalk } from './push-to-talk.js';
import { LocalCaptions } from './captions.js';
import {drawBoard, plannedCounts, publicBoard, remainingTime} from './board.js';

const $ = id => document.getElementById(id);
const node = (tag, text, css) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (css) el.className = css;
  return el;
};
const invite = new URL(location.href).searchParams.get('v')?.toUpperCase() || '';
function parseInvite(raw) {
  try {
    const url=new URL(raw);
    const code=url.searchParams.get('v'), secret=new URLSearchParams(url.hash.slice(1)).get('k');
    if (url.origin===location.origin && url.pathname==='/' && /^[A-HJ-NP-Z2-9]{6}$/.test(code) && /^[\w-]{43}$/.test(secret)) return {code,secret};
  } catch {}
  return null;
}
const initialLink=parseInvite(location.href) ? location.href : '';
if (location.hash) history.replaceState(null,'',location.pathname+location.search);
const storageKey = code => 'tsukimachi:' + code;
function load(key) { try { return sessionStorage.getItem(key); } catch { return null; } }
function save(key,value) { try { if (value) sessionStorage.setItem(key,value); else sessionStorage.removeItem(key); } catch {} }
let mode = invite ? 'join' : 'create', state = null, socket = null, session = null;
let connected = false, shown = false, micBusy = false, reconnectTimer, retry = 0, toastTimer;
let seat, roomSecret, call, pendingChannel, captureVersion=0;
let pendingVoice=null;
let audienceVersion=0, captionVersion=0, localChat=[], moderationKey='';
const captions=new LocalCaptions(renderVoice,notice);
const voicePins=new Map();
const speaks = new Map();
let pendingLineup = null;
let broadcast = null, boardSnapshot = null, boardKey = '', plannedKey = '';
const broadcastKey = code => 'tsukimachi-board-window:' + code;
function connectBroadcast(id) {
  broadcast = new BroadcastChannel('tsukimachi-board-' + id);
  broadcast.onmessage = ({data}) => {
    if (data?.type === 'ready') publishBoard();
  };
}
function publishBoard() {
  broadcast?.postMessage({type: 'board', board: connected ? boardSnapshot : null});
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
  const lobby = state.phase === 'lobby';
  const root = $('gameBoard');
  const enteringGame = root.hidden && !lobby;
  root.hidden = lobby;
  $('lobbyHeading').hidden = !lobby;
  $('lobbyCount').textContent = state.players.length + ' ／ ' + MAX_PLAYERS + '人';
  const id = load(broadcastKey(state.code));
  if (id && !broadcast && 'BroadcastChannel' in window) connectBroadcast(id);
  if (key !== boardKey) {
    boardKey = key;
    boardSnapshot = snapshot;
    if (!lobby) drawBoard(root, snapshot);
    publishBoard();
  }
  if (enteringGame) root.focus();
}
function notice(text, persist=false) {
  clearTimeout(toastTimer);
  $('message').textContent = text; $('message').hidden = !text;
  if (!persist) toastTimer = setTimeout(() => { $('message').hidden = true; }, 4500);
}
function speaking(id) {
  const row = $('people').querySelector('[data-seat="' + id + '"]');
  if (!row) return;
  clearTimeout(speaks.get(id)); row.classList.add('speaking');
  speaks.set(id,setTimeout(() => { row.classList.remove('speaking'); speaks.delete(id); }, 230));
}
const voice = new Voice((samples,version,voiced) => {
  if(version!==captureVersion || !state)return;
  const turn=state.turn;
  const ws=socket;
  if (!voice.stream || !connected || ws?.readyState!==WebSocket.OPEN) return;
  captions.feed(samples);
  if(!voiced || ws.bufferedAmount>65536)return;
  call?.transmit(samples,turn,bytes=>{
    if (version===captureVersion && ws===socket && bytes && voice.stream && connected && ws.readyState===WebSocket.OPEN) { ws.send(bytes); speaking(state.me); }
  }).catch(()=>{
    if (version===captureVersion) { releaseMic();notice('音声を暗号化できないためマイクを停止しました。'); }
  });
}, speaking, renderVoice);

function setMode(next) {
  mode = next;
  $('createTab').setAttribute('aria-pressed', mode === 'create');
  $('joinTab').setAttribute('aria-pressed', mode === 'join');
  $('codeField').hidden = mode !== 'join'; $('code').required = mode === 'join';
  $('createVoiceField').hidden=mode!=='create';
  $('enter').textContent = mode === 'join' ? '入村を申請する' : '村をつくる';
  $('entryHint').textContent = mode === 'join' ? '友達から届いた招待リンクで申請し、村主の承認を待ちます。' : '村をつくると、友達に渡せる招待リンクをコピーできます。';
}
function showWaiting(visible) {
  $('waiting').hidden = !visible;
  $('entryForm').hidden = $('entryTabs').hidden = visible;
  if (visible) $('waitingTitle').focus();
  else $('waitingNumber').textContent = '';
}
function clearSound() {
  voice.flush();
  for (const timer of speaks.values()) clearTimeout(timer);
  speaks.clear();
}
function exitRoom(eraseKey=true) {
  if (session) save(broadcastKey(session.code), null);
  boardSnapshot = null; boardKey = ''; plannedKey = '';
  publishBoard(); broadcast?.close(); broadcast = null;
  $('gameBoard').hidden = true;
  $('previewSize').value = '';
  audienceVersion++;captionVersion++;captions.disable();localChat=[];moderationKey='';
  releaseMic();
  showWaiting(false);
  pendingLineup=null;
  if ($('lineupDialog').open) $('lineupDialog').close();
  clearTimeout(reconnectTimer); retry = 0;
  if (session) save(storageKey(session.code),null);
  if (eraseKey && seat) forgetSeat(seat.id).catch(()=>{});
  call?.close();call=null;voicePins.clear();seat=null;roomSecret=null;
  pendingChannel=null;pendingVoice=null;
  session = null; state = null; shown = false; connected = false;
  voice.disable(); clearSound();
  const old = socket; socket = null; old?.close();
  history.replaceState(null,'','/'); $('room').hidden = true; $('home').hidden = false;
  $('enter').disabled = false; $('code').value='';setMode('join');
  $('sayText').value='';$('claimRole').value='';
  $('chatFeed').replaceChildren();$('claimBoard').replaceChildren();$('claimHistory').replaceChildren();feedKey='';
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
  socket = ws; ws.binaryType = 'arraybuffer';
  ws.onmessage = async e => {
    if (socket !== ws) return;
    if (e.data instanceof ArrayBuffer) {
      await call?.receive(e.data,(id,pcm)=>voice.receive(id,pcm),addLocalChat);
      return;
    }
    const msg = JSON.parse(e.data);
    if (msg.type==='challenge') {
      try {
        const identity=seat.identity, endpoint=await newEndpoint(roomSecret,first.name,identity);
        const login={...first,admission:endpoint.admission,peer:endpoint.peer};
        login.proof=await signChallenge(identity,msg.nonce,login);
        if (ws!==socket || ws.readyState!==WebSocket.OPEN) return;
        call?.close();call=new PrivateCall(endpoint,notice,voicePins);ws.send(JSON.stringify(login));
      } catch { if(ws===socket){exitRoom();notice('このブラウザで安全な接続を開始できませんでした。');} }
    } else if (msg.type === 'waiting') {
      showWaiting(true);
      const number = await safetyNumber(call.endpoint.peer.identity);
      if (socket === ws && !$('waiting').hidden) $('waitingNumber').textContent = number;
    } else if (msg.type === 'denied') {
      finishRequest(msg.message);
    } else if (msg.type === 'session') {
      showWaiting(false);
      connected = true; boardKey = ''; retry = 0; session = {code:msg.code, token:msg.token, name:first.name};
      save(storageKey(msg.code),JSON.stringify({...session,seatId:seat.id,secret:roomSecret})); history.replaceState(null,'','/?v='+msg.code); $('code').value='';notice('');
    } else if (msg.type === 'state') {
      if (pendingChannel && (msg.state.turn !== pendingChannel.turn || msg.state.chatChannel === pendingChannel.channel)) pendingChannel=null;
      if(msg.state.voiceEnabled===pendingVoice || msg.state.host!==msg.state.me || msg.state.phase!=='lobby')pendingVoice=null;
      if (audienceChanged(state,msg.state)) {
        audienceVersion++;captions.discard();
        if (releaseMic()) notice('通話先が変わったためマイクを切りました。通話先を確認して押し直してください。');
        clearSound();
      }
      if(state && scopeOf(state)!==scopeOf(msg.state)){
        $('sayText').value='';
        localChat=localChat.filter(m=>m.scope==='day' && msg.state.phase!=='lobby');
      }
      if(msg.state.phase==='lobby' && state?.phase!=='lobby'){
        $('claimRole').value='';$('reportForm').reset();$('reportTarget').value='';
      }
      if (!state || state.phase === 'lobby' || msg.state.phase === 'lobby') shown = false;
      state = msg.state; call.update(state);
      if(state.voiceEnabled===false && captions.status!=='off')captions.disable();
      render();
    } else if (msg.type === 'error') {
      if (pendingChannel && msg.command==='talkChannel') { pendingChannel=null;renderVoice();drawChat(); }
      if (msg.command==='roomVoice') {pendingVoice=null;drawAction();}
      if (pendingLineup) { pendingLineup=null;updateLineupEditor(); }
      notice(msg.message);
      if (!state && first.type !== 'resume') {
        forgetSeat(seat.id).catch(()=>{});seat=null;roomSecret=null;call?.close();call=null;
        socket = null; ws.close(); $('enter').disabled = false;
      }
    } else if (msg.type === 'expired' || msg.type === 'left') {
      exitRoom(); notice(msg.message || '村を退出しました。');
    }
  };
  ws.onclose = e => {
    if (ws !== socket) return;
    pendingLineup=null;
    pendingChannel=null;pendingVoice=null;
    audienceVersion++;captions.discard();localChat=localChat.filter(m=>m.scope==='day');
    connected = false; boardKey = ''; publishBoard(); releaseMic(); voice.disable(); clearSound();call?.close();
    if (e.code === 4001) { exitRoom(false); notice('別の画面で村に復帰しました。'); return; }
    if (e.code===1008) { exitRoom();notice('端末の認証を確認できません。招待リンクから入村してください。');return; }
    if (session) {
      if (state) render();
      notice('村に再接続しています…',true);
      reconnectTimer = setTimeout(() => connect({type:'resume',...session}), Math.min(5000,500*2**retry++));
    } else { finishRequest('村に接続できませんでした。もう一度お試しください。'); }
  };
}
function send(type, extra={}) {
  if (!connected || socket?.readyState !== WebSocket.OPEN) { notice('再接続中です。'); return; }
  socket.send(JSON.stringify({type,turn:state.turn,...extra}));
}
function button(text,fn,css='secondary',disabled=false) {
  const el=node('button',text,css); el.type='button'; el.disabled=disabled || !connected; el.onclick=fn; return el;
}
const roleInputs = new Map();
function option(label,value){const el=node('option',label);el.value=value;return el;}
for(const s of [60,90,120,150,180])$('appealSeconds').append(option(s+'秒',s));
for(let n=5;n<=MAX_PLAYERS;n++)$('appealMin').append(option(n+'人以上',n));
for(let m=1;m<=10;m++)$('discussionMinutes').append(option(m+'分',m));
$('appealMode').onchange=()=>{$('appealMin').disabled=$('appealSeconds').disabled=$('appealMode').value==='off';};
$('moderationForm').onsubmit=e=>{
  e.preventDefault();
  send('moderation',{appeals:$('appealMode').value,minPlayers:Number($('appealMin').value),seconds:Number($('appealSeconds').value),discussion:Number($('discussionMinutes').value),
    defense:$('defense').checked,afterlifeChat:$('afterlifeChat').checked,afterlifeVoice:$('afterlifeVoice').checked});
};
function drawModeration(){
  $('moderationForm').hidden=state.phase!=='lobby';
  const settings=state.moderation, editable=state.me===state.host;
  const key=JSON.stringify([state.code,state.phase,state.host,settings]);
  if(moderationKey!==key){
    moderationKey=key;$('appealMode').value=settings.appeals;
    $('appealMin').value=settings.minPlayers;$('appealSeconds').value=settings.seconds;$('discussionMinutes').value=settings.discussion;
    for(const key of ['defense','afterlifeChat','afterlifeVoice'])$(key).checked=settings[key];
    $('appealMin').disabled=$('appealSeconds').disabled=settings.appeals==='off';
  }
  $('moderationFields').disabled=!connected || !editable;
  $('afterlifeVoice').disabled=state.voiceEnabled===false;
  $('afterlifeVoice').parentElement.hidden=state.voiceEnabled===false;
  $('saveModeration').hidden=!editable;
}
for(const key of ['すべて','選択中','サブ役職',...Object.keys(roleGroups)]) $('roleGroup').append(option(key,key));
const availableRole=id=>state?.catalogVersion>=3 || baseRoles.includes(id);
function filterEditor(){
  const group=$('roleGroup').value, query=$('roleSearch').value.trim();
  let visible=0;
  for(const [id,input] of roleInputs){
    const matches=group==='すべて'||group==='選択中'&&input.valueAsNumber>0||group==='サブ役職'&&overlays.has(id)||roleGroups[group]?.includes(id);
    input.parentElement.hidden=!availableRole(id)||!matches||!roles[id][0].includes(query);
    if(!input.parentElement.hidden)visible++;
  }
  $('noRoles').hidden=visible>0;
}
for (const [id,[name]] of Object.entries(roles)) {
  const label=node('label',name+(overlays.has(id)?'（サブ）':''));
  const input=node('input');
  input.type='number'; input.min='0'; input.max=String(MAX_PLAYERS); input.step='1'; input.inputMode='numeric';
  input.id='role-count-'+id; label.htmlFor=input.id;
  label.append(input); $('roleFields').append(label); roleInputs.set(id,input);
}
function draftCounts() {
  return Object.fromEntries([...roleInputs].filter(([id])=>availableRole(id)).map(([id,input])=>[id,input.valueAsNumber]));
}
function updateLineupEditor() {
  const dialog=$('lineupDialog');
  if (!dialog.open) return;
  if (!state || state.phase!=='lobby' || state.me!==state.host) { pendingLineup=null;dialog.close();return; }
  if (pendingLineup && state.preset==='custom' && Object.keys(roles).every(id=>(state.customCounts[id]??0)===(pendingLineup[id]??0))) {
    pendingLineup=null;dialog.close();return;
  }
  filterEditor();
  const counts=draftCounts(), total=seatsIn(counts);
  const extra=[...overlays].reduce((sum,id)=>sum+(counts[id]||0),0);
  const issue=customProblem(counts);
  $('lineupTotal').textContent='配役合計 '+(Number.isFinite(total)?total:'—')+'人'+(extra?' ＋ サブ役職 '+extra+'件':'')+' ／ 現在の参加者 '+state.players.length+'人';
  const mismatch=customProblem(counts,state.players.length);
  $('lineupHint').textContent=issue || (mismatch ? '先に保存できます。'+mismatch : '参加人数と一致しています。');
  $('saveLineup').disabled=!!issue || !connected || !!pendingLineup;
  $('cancelLineup').disabled=!!pendingLineup;
  for (const input of roleInputs.values()) input.disabled=!!pendingLineup;
}
function editLineup() {
  const counts=state.customCounts ?? plannedCounts(state);
  for (const [id,input] of roleInputs) input.value=String(counts[id]??0);
  $('roleSearch').value='';$('roleGroup').value='すべて';
  $('lineupDialog').showModal();updateLineupEditor();
}
$('lineupForm').oninput=updateLineupEditor;
$('cancelLineup').onclick=()=>$('lineupDialog').close();
$('lineupDialog').oncancel=e=>{if (pendingLineup) e.preventDefault();};
$('lineupDialog').onclose=()=>{pendingLineup=null;};
$('lineupForm').onsubmit=e=>{
  e.preventDefault();
  const counts=draftCounts();
  if (!connected || pendingLineup || customProblem(counts) || state?.me!==state?.host || state?.phase!=='lobby') return;
  pendingLineup=counts;
  updateLineupEditor();
  send('preset',{preset:'custom',counts:state.catalogVersion>=3?Object.fromEntries(Object.entries(counts).filter(([,n])=>n)):counts});
};
for (const [id, name] of Object.entries(presets)) $('preset').append(option(name, id));
$('preset').onchange = e => {
  if (e.target.value === 'custom') { e.target.value = state.preset; editLineup(); }
  else send('preset', {preset: e.target.value});
};
$('editCounts').onclick = editLineup;
$('browseRoles').onclick = () => {
  $('help').showModal(); $('guideSearch').focus(); $('guideSearch').scrollIntoView({block: 'start'});
};
$('previewSize').append(option('今の参加人数に合わせる', ''));
for (let n = 5; n <= MAX_PLAYERS; n++) $('previewSize').append(option(n + '人', n));
function compareLineups() {
  const count = Number($('previewSize').value) || Math.max(5, state.players.length);
  const list = node('dl');
  for (const [id, name] of Object.entries(presets)) {
    if (id === 'custom') continue;
    list.append(node('dt', name));
    if (id === 'fox' && count < 7) { list.append(node('dd', '7人から選べます')); continue; }
    const entries = Object.entries(roleCounts(lineup(count, id))).filter(([, n]) => n > 0);
    list.append(node('dd', entries.map(([role, n]) => roles[role][0] + ' ×' + n).join('、')));
  }
  $('presetComparison').replaceChildren(node('p', count + '人で遊ぶ場合'), list);
}
$('previewSize').onchange = compareLineups;
function drawLineup() {
  const lobby = state.phase === 'lobby';
  $('lineupCard').hidden = !lobby;
  if (!lobby) return;
  const host = state.me === state.host;
  $('lineupControls').hidden = !host;
  $('preset').value = state.preset;
  $('preset').disabled = $('editCounts').disabled = !connected;
  $('preset').querySelector('[value="custom"]').hidden = !Object.hasOwn(state, 'customCounts');
  $('editCounts').hidden = state.preset !== 'custom';
  const key = JSON.stringify([state.preset, state.customCounts, state.players.length]);
  if (key === plannedKey) return;
  plannedKey = key;
  const counts = plannedCounts(state);
  $('plannedSeats').textContent = presets[state.preset] + '　／　本役職 ' + seatsIn(counts) + '人分';
  const groups = [];
  for (const [name, ids] of Object.entries(roleGroups)) {
    const selected = ids.filter(id => counts[id] > 0);
    if (!selected.length) continue;
    const group = node('section'), rows = node('ul');
    group.append(node('h3', name), rows);
    for (const id of selected) {
      const row = node('li'), details = node('details'), summary = node('summary');
      summary.append(node('b', roles[id][0] + (overlays.has(id) ? '（サブ）' : '')), node('span', ' ×' + counts[id]));
      details.append(summary, node('p', roles[id][1])); row.append(details); rows.append(row);
    }
    groups.push(group);
  }
  $('plannedRoles').replaceChildren(...groups);
  compareLineups();
}
function drawAction() {
  const body=$('actionBody'); body.replaceChildren();
  const host = state.host === state.me, me = state.players.find(p=>p.id===state.me);
  const title=$('actionTitle'), desc=$('instruction');
  if (state.phase === 'lobby') {
    title.textContent='友達を招待';
    desc.textContent='一緒に遊ぶ人にだけ、鍵付きのリンクを渡してください。入村申請は村主に届きます。';
    const row=node('div',undefined,'row');
    row.append(node('strong',state.code,'room-code'),button('招待リンクをコピー',async () => {
      const link=location.origin+'/?v='+state.code+'#k='+roomSecret;
      try { await navigator.clipboard.writeText(link); notice('招待リンクをコピーしました。'); }
      catch {
        const field=node('input');field.readOnly=true;field.value=link;field.setAttribute('aria-label','コピー用の招待リンク');
        row.append(field);field.select();notice('選択した招待リンクをコピーしてください。');
      }
    },'ghost')); body.append(row);
    const min=state.preset==='fox'?7:5, count=state.players.length;
    const custom=state.preset==='custom';
    const voiceLabel=node('label','村全体のボイス');voiceLabel.htmlFor='roomVoice';
    const roomVoice=$('createVoice').cloneNode(true);roomVoice.id='roomVoice';
    roomVoice.value=(pendingVoice??(state.voiceEnabled!==false))?'on':'off';
    roomVoice.disabled=!host || !connected || pendingVoice!==null;
    roomVoice.onchange=()=>{
      const enabled=roomVoice.value==='on';
      pendingVoice=enabled;
      if(!enabled)releaseMic();
      drawAction();send('roomVoice',{voiceEnabled:enabled});
    };
    body.append(voiceLabel,roomVoice);
    const actions=node('div',undefined,'row');
    const issue=custom?customProblem(state.customCounts,count):count<min?'開始まであと'+(min-count)+'人です。':'';
    const waiting=issue || (state.players.some(p=>!p.connected)?'離席中の参加者の復帰を待っています。':'');
    if (host) actions.append(button('ゲームを始める',()=>send('start'),'primary',!!waiting || pendingVoice!==null));
    body.append(actions,node('p',waiting || (host?'全員がそろったら開始してください。':'村主の開始を待っています。'),'hint'));
  } else if (state.phase === 'ended') {
    title.textContent=state.winner==='全滅'?'村は全滅しました':state.winner+'の勝利';desc.textContent=(state.voiceEnabled===false?'全員で文字チャットができます。':'全員で通話できます。')+'参加者一覧に役職、感想戦に各日の出来事が出ます。';
    body.append(button('感想戦を見る',()=>$('recapCard').focus()));
    if(host) body.append(button('同じ村でもう一局',()=>send('again'),'primary'));
  } else if (state.phase === 'appeal'||state.phase === 'defense') {
    const names=state.appealQueue.map(id=>state.players.find(p=>p.id===id)?.name);
    const mine=state.me===state.appealQueue[0];
    const defense=state.phase==='defense';
    title.textContent=(mine?'あなた':names[0]+'さん')+'の'+(defense?'弁明':'アピールタイム');
    desc.textContent=names.length>1?'次の発言者：'+names.slice(1).join(' → '):'この発言のあと'+(defense?'決選投票':'自由討論')+'に移ります。';
    if(mine || host)body.append(button(mine?'発言を終える':'次の発言者へ',()=>send('nextSpeaker')));
  } else if (state.phase === 'day') {
    title.textContent=me.alive?'村の話し合い':'村を見守る';
    desc.textContent=me.alive?'話し合いながら、投票したい相手を考えましょう。':state.voiceEnabled===false?'生存者の議論をチャットで読めます。':'生存者の議論を聞くことができます。';
    if (host && me.alive) body.append(button('投票に移る',()=>send('vote')));
  } else if (state.catalogVersion>=3 && ['opening','judgment','night'].includes(state.phase)) {
    title.textContent=state.powers.length?'行動を選ぶ':state.phase==='judgment'?'結果を待つ':'夜明けを待つ';
    desc.textContent=state.powers.length?(state.phase==='judgment'?'最後の行動を決定してください。':'時間内なら選び直せます。'):'時間が来ると村に結果が届きます。';
    if(!me.alive && state.phase==='night' && !state.powers.length){
      if(state.chatChannel==='afterlife')desc.textContent='夜明けまで「あの世チャット」で脱落した人同士で話せます。';
      else if(state.channel==='afterlife')desc.textContent='夜明けまで脱落した人同士でボイス通話できます。';
    }
  } else if (state.targets.length) {
    const vote = state.phase === 'vote';
    title.textContent=vote?(state.runoff?'決選投票':'投票する'):({wolf:'襲撃する',seer:'占う',guard:'護衛する'})[state.role];
    desc.textContent=vote?'最多票の人が処刑されます。自分以外の一人を選んでください。':'今夜の対象を一人選んでください。';
    const group=node('div',undefined,'btns');
    for (const p of state.players.filter(p=>state.targets.includes(p.id))) {
      const el=button(p.name,()=>send('choose',{target:p.id}));
      el.setAttribute('aria-pressed',state.choice===p.id);group.append(el);
    }
    body.append(group);
    if (state.choice) body.append(node('p','選択済み：'+state.players.find(p=>p.id===state.choice).name,'choice-info'));
  } else {
    title.textContent=state.phase==='night'?'夜明けを待つ':'投票を見守る';
    desc.textContent=state.phase==='night'?'夜が明けると、村に結果が届きます。':'投票が終わると結果が表示されます。';
  }
}
let powerKey='';
function drawPowers(){
  const powers=state.powers||[], selected=state.selected||[];
  const key=JSON.stringify([state.code,state.me,state.turn,connected,powers,selected]);
  if(key===powerKey)return;
  powerKey=key;
  const section=$('powers');section.replaceChildren();
  for(const a of powers){
    const form=node('form'), fields=[], prior=selected.find(m=>m.id===a.id);
    form.dataset.ability=a.id;
    const title=node('b',a.label);form.append(title);
    for(let i=0;i<a.max;i++){
      const field=node('select');field.required=i<a.min;
      field.setAttribute('aria-label',a.label+' 対象'+(i+1));field.append(option(i<a.min?'相手を選ぶ':'追加する相手（任意）',''));
      for(const p of state.players.filter(p=>a.targets.includes(p.id)))field.append(option(p.name,p.id));
      field.value=prior?.ids[i]??'';fields.push(field);form.append(field);
    }
    const submit=node('button',prior?'選択を更新':a.max?'この相手に決定':a.label,'secondary');submit.disabled=!connected;form.append(submit);
    if(prior)form.append(node('span','選択済み','choice-info'));
    form.onsubmit=e=>{
      e.preventDefault();
      const ids=fields.filter(el=>el.value).map(el=>Number(el.value));
      if(new Set(ids).size!==ids.length){notice('別々の相手を選んでください。');return;}
      send('power',{ability:a.id,ids});
    };
    section.append(form);
  }
}
function scopeOf(s){
  if(['opening','night'].includes(s.phase))return s.turn+'/'+(s.chatChannel||'');
  if(['lobby','ended'].includes(s.phase))return s.phase;
  return 'day';
}
function addLocalChat(id,kind,text,onlyMe=false){
  const speaker=state?.players.find(p=>p.id===id);
  if(!speaker)return;
  localChat.push({name:speaker.name,kind,text,onlyMe,scope:scopeOf(state),time:Date.now(),day:state.day});
  if(localChat.length>100)localChat.shift();
  drawChat();
}
async function sealedChat(kind,text,valid){
  const ws=socket, version=audienceVersion;
  const current=()=>connected && ws===socket && ws?.readyState===WebSocket.OPEN && version===audienceVersion && !pendingChannel && valid();
  if(!current() || !state.chatChannel || (kind==='caption' && state.channel!==state.chatChannel))return false;
  if(!call.hasChatListeners()){addLocalChat(state.me,kind,text,true);return true;}
  const sent=await call.sendChat(kind,text,current,wire=>{
    if(ws.bufferedAmount>65536)return false;
    ws.send(wire);return true;
  }).catch(()=>false);
  if(sent && current())addLocalChat(state.me,kind,text);
  else if(current())notice('送信できませんでした。相手の接続と鍵の確認状況を確認してください。');
  return sent;
}
$('sayForm').onsubmit=async e=>{
  e.preventDefault();const field=$('sayText'), text=field.value.trim();
  if(!connected || !state.chatChannel || pendingChannel || !text)return;
  if(['day','appeal','defense'].includes(state.phase)){send('say',{text});field.value='';}
  else if(await sealedChat('typed',text,()=>true) && field.value.trim()===text)field.value='';
};
const formatTime=new Intl.DateTimeFormat('ja-JP',{hour:'2-digit',minute:'2-digit'});
let feedKey='';
function drawChat(){
  const scope=scopeOf(state), privateChannel=['night','opening'].includes(state.phase);
  const messages=[...(scope==='day'||scope==='ended'?state.chat:[]),...localChat.filter(m=>m.scope===scope || (scope==='ended' && m.scope==='day'))].sort((a,b)=>a.time-b.time);
  const key=JSON.stringify([scope,messages]);
  const feed=$('chatFeed');
  if(key!==feedKey){
    feedKey=key;
    const atBottom=feed.scrollHeight-feed.clientHeight-feed.scrollTop<12;
    feed.replaceChildren(...messages.map(m=>{
      const li=node('li'),head=node('div',undefined,'chat-meta');
      head.append(node('b',m.name),node('span',[m.day?m.day+'日目':'',formatTime.format(m.time),m.kind==='caption'?'音声から':'手入力',m.onlyMe?'自分のみ':''].filter(Boolean).join(' · ')));
      li.append(head,node('p',m.text));return li;
    }));
    if(atBottom)feed.scrollTop=feed.scrollHeight;
  }
  const writable=connected && !!state.chatChannel && !pendingChannel;
  $('chatEmpty').hidden=!!messages.length;
  $('chatChannel').textContent=privateChannel?(state.chatChannel?channelName(state.chatChannel):'夜の休止中'):'村全体';
  $('sayLabel').textContent=writable?$('chatChannel').textContent+'へのメッセージ':'今は閲覧のみ';
  $('sayText').disabled=$('sendChat').disabled=!writable;
}
$('claimRole').append(option('役職を選ぶ',''));
for(const [group,ids] of Object.entries(roleGroups)){
  const g=node('optgroup');g.label=group;
  for(const id of ids)g.append(option(roles[id][0],id));
  $('claimRole').append(g);
}
$('claimForm').onsubmit=e=>{e.preventDefault();if($('claimRole').value)send('claim',{role:$('claimRole').value});};
$('retractClaim').onclick=()=>send('claim',{role:null});
$('reportForm').onsubmit=e=>{
  e.preventDefault();
  if($('reportTarget').value)send('report',{kind:$('reportKind').value,target:Number($('reportTarget').value),result:$('reportResult').value});
};
const seatName=id=>state.players.find(p=>p.id===id)?.name;
function drawClaims(){
  const entries=state.players.flatMap(p=>p.claims.map(c=>({...c,name:p.name}))).sort((a,b)=>b.time-a.time);
  const current=new Map();
  for(const p of state.players){
    const claim=p.claims.at(-1);
    if(!claim?.role)continue;
    if(!current.has(claim.role))current.set(claim.role,[]);
    current.get(claim.role).push(p.name+(p.alive?'':'（脱落）'));
  }
  $('claimBoard').replaceChildren(...Array.from(current,([role,names])=>[node('dt',roles[role][0]+'　'+names.length+'人'),node('dd',names.join('、'))]).flat());
  $('claimForm').hidden=!connected || !['day','appeal','defense'].includes(state.phase) || !state.chatChannel;
  $('retractClaim').disabled=!state.players.find(p=>p.id===state.me).claims.at(-1)?.role;
  $('claimsEmpty').textContent=entries.length?'現在COしている人はいません。':'まだCOはありません。';
  $('claimsEmpty').hidden=!!current.size;$('claimDetails').hidden=!entries.length;
  $('claimHistory').replaceChildren(...entries.map(c=>node('li',c.day+'日目 '+formatTime.format(c.time)+'　'+c.name+'　'+(c.role?roles[c.role][0]+' CO':'CO撤回'))));
  const reports=state.reports||[];
  $('reportForm').hidden=$('claimForm').hidden;
  $('reportsTitle').hidden=$('reportForm').hidden && !reports.length;
  if(!$('reportForm').hidden){
    const field=$('reportTarget'), prev=field.value;
    const members=state.players.map(p=>[p.id,p.name+(p.alive?'':'（脱落）')]);
    const key=JSON.stringify(members);
    if(field.dataset.members!==key){
      field.dataset.members=key;
      field.replaceChildren(option('相手を選ぶ',''),...members.map(([id,name])=>option(name,id)));
      field.value=prev;
    }
  }
  $('reportList').replaceChildren(...[...reports].reverse().map(r=>node('li',r.day+'日目　'+seatName(r.from)+'の'+(r.kind==='seer'?'占い':'霊能')+'報告：'+seatName(r.target)+' は'+(r.result==='white'?'白':'黒'))));
}
function drawRecords(){
  const votes=state.votes||[], ended=state.phase==='ended';
  $('votesCard').hidden=$('jumpVotes').hidden=!votes.length && state.phase!=='vote';
  const rounds=$('voteRounds'), key=JSON.stringify([state.code,votes]);
  if(rounds.dataset.key!==key){
    rounds.dataset.key=key;
    const open=new Set([...rounds.querySelectorAll('details[open]')].map(d=>d.dataset.round));
    rounds.replaceChildren(...[...votes].reverse().map((v,i)=>{
      const details=node('details'), title=v.day+'日目・'+(v.runoff?'決選投票':'通常投票');
      details.dataset.round=title;details.open=i===0 || open.has(title);
      const table=node('table'), head=table.createTHead().insertRow();
      for(const label of ['投票した人','投票先']){const th=node('th',label);th.scope='col';head.append(th);}
      const body=table.createTBody();
      for(const {voter,target,voided} of v.rows){
        const row=body.insertRow(), th=node('th',seatName(voter));th.scope='row';
        row.append(th,node('td',target===null?'投票なし':seatName(target)+(voided?'（開票時に無効）':'')));
      }
      details.append(node('summary',title),node('p',v.result),table);return details;
    }));
  }
  $('recapCard').hidden=!ended;
  const days=$('recapDays');
  if(!ended){days.replaceChildren();delete days.dataset.key;return;}
  const recap=state.recap||[], recapKey=JSON.stringify([state.code,recap]);
  if(days.dataset.key===recapKey)return;
  days.dataset.key=recapKey;
  const byDay=new Map();
  const periods={lobby:'配役',opening:'最初の夜',appeal:'朝',day:'昼',defense:'弁明',vote:'夕方',night:'夜',judgment:'追加行動'};
  for(const event of recap){
    if(!byDay.has(event.day))byDay.set(event.day,node('ol'));
    byDay.get(event.day).append(node('li',(periods[event.phase]||'')+'　'+event.text));
  }
  days.replaceChildren(...[...byDay].flatMap(([day,list])=>[node('h3',day?day+'日目':'ゲーム開始時'),list]));
}
for(const jump of document.querySelectorAll('[data-jump]'))jump.onclick=()=>$(jump.dataset.jump).focus();
function channelName(key){
  return ({wolves:'人狼の会話',foxes:'妖狐の会話',zombies:'ゾンビの会話',afterlife:'あの世チャット'})[key] || (key.startsWith('twins-')?'双子の会話':'テレパシー '+key.split('-')[1]);
}
$('talkChannel').onchange=e=>{
  if (!connected || pendingChannel) return;
  const channel=e.target.value;
  audienceVersion++;captions.discard();$('sayText').value='';
  pendingChannel={channel,turn:state.turn};
  releaseMic();renderVoice();drawChat();send('talkChannel',{channel});
};
function drawRole() {
  $('roleCard').hidden=!state.role || state.phase==='ended';
  $('reveal').textContent=shown?'役職を隠す':'自分の役職を見る';
  const secret=$('secret');secret.hidden=!shown;secret.replaceChildren();
  if (!shown || !state.role) return;
  secret.append(node('div',roles[state.role][0],'secret-title'),node('p',roles[state.role][1]));
  for(const line of state.companions||[])secret.append(node('p',line));
  for(const p of state.players.filter(p=>p.id!==state.me && p.role)){
    secret.append(node('p',p.name+' ― '+roles[p.role][0]));
  }
  for(const line of state.notes) secret.append(node('p',line));
}
function renderVoice() {
  if (!state) return;
  const me=state.players.find(p=>p.id===state.me);
  const channels=state.channels||[];
  const selector=$('talkChannel');$('channelLabel').hidden=channels.length<2;
  selector.replaceChildren(...channels.map(key=>option(channelName(key),key)));selector.value=pendingChannel?.channel||state.chatChannel||state.channel||'';selector.disabled=!connected || !!pendingChannel;
  $('channel').textContent=pendingChannel?'通話先を切り替えています。':state.channel==='village'?'今は村全体に声が届きます。':state.channel==='afterlife'?'声は脱落者にだけ届きます。':state.channel?channelName(state.channel)+'に参加しています。':state.phase==='appeal'||state.phase==='defense'?'今は発言者の話を聞く時間です。':!me.alive && state.phase==='day'?'生存者の声を聞けます。':'今は音声が休止しています。';
  if(!me.alive && state.phase==='night' && !state.channel)$('channel').textContent='この村では脱落者のボイスはオフです。';
  const textOnly=state.voiceEnabled===false;
  $('voiceControls').hidden=textOnly;
  $('captionSwitch').disabled=textOnly;
  if(textOnly)$('channel').textContent='村全体のボイスはオフです。文字チャットで参加できます。';
  voice.setAllowed(connected && !pendingChannel && !!state.channel);
  voice.setTurn(captureVersion);
  $('mic').textContent=micBusy?'マイクを確認中…':voice.stream?'話し中 · 離してミュート':'押している間だけ話す';
  $('mic').disabled=!connected || !!pendingChannel || !state.channel;
  $('mic').setAttribute('aria-pressed',!!voice.stream);
  $('listen').hidden=voice.context?.state==='running';
  $('micHint').textContent=voice.stream?'マイクはオンです。':micBusy?'初回はブラウザでマイクを許可してください。':'マイクはオフです。聞くだけでも参加できます。ボタンを選び、スペースキーを押しても話せます。';
  $('captionSwitch').checked=captions.status!=='off';
  $('captionHint').textContent=captions.status==='loading'?'日本語モデルを準備中です。通話はそのまま使えます。':captions.status==='ready'?'オン · 次に押して話すと、認識した文が通話相手のチャットに届きます。':'初回は日本語モデル約50 MBを取得します。音声認識はこの端末で行います。';
  if(captions.active && !voice.stream){captionVersion++;captions.discard();}
  if(state.channel==='afterlife' && !state.chatChannel)$('captionHint').textContent='この村のあの世チャットは音声のみです。文字起こしは休止します。';
}
function clock() {
  const clock = $('gameBoard').querySelector('.board-clock');
  if (state && clock) clock.textContent = remainingTime(state.deadline);
}
function render() {
  updateLineupEditor();
  $('home').hidden=true; $('room').hidden=false;
  updateBoard();drawLineup();
  $('count').textContent=state.phase==='lobby'?state.players.length+' / '+MAX_PLAYERS+'人':state.players.filter(p=>p.alive).length+'人生存';
  drawAction();drawModeration();drawPowers();drawRole();renderVoice();drawChat();drawClaims();drawRecords();clock();
  const requests=state.joinRequests || [];
  $('requestsCard').hidden=!requests.length;
  $('joinRequests').replaceChildren(...requests.map(q=>{
    const entry=node('div'), row=node('div',undefined,'row');
    row.append(button('承認',()=>send('approve',{requestId:q.id})),button('見送る',()=>send('decline',{requestId:q.id}),'ghost'));
    entry.append(node('b',q.name),node('p',q.number),row);
    return entry;
  }));
  const people=$('people');people.replaceChildren();
  for(const p of state.players) {
    const li=node('li');li.dataset.seat=p.id;if(!p.alive)li.classList.add('out');
    li.append(node('span',p.id,'seat'),node('b',p.name,'person'));
    const tags=[p.id===state.me?'自分':'',p.id===state.host?'村主':'',!p.connected?'離席中':'',!p.alive?'脱落':'',state.phase==='ended'?[roles[p.role][0],...(p.subs||[]),p.won?'勝利':''].filter(Boolean).join('・'):''];
    const claim=p.claims.at(-1);
    if(claim)tags.push(claim.role?'CO：'+roles[claim.role][0]:'CO撤回');
    li.append(node('span',tags.filter(Boolean).join(' · '),'tag')); people.append(li);
  }
  $('historyCard').hidden=!state.log.length;$('history').replaceChildren(...[...state.log].reverse().map(line=>node('li',line)));
}
$('entryForm').onsubmit=async e=>{
  e.preventDefault();if ($('enter').disabled) return;
  const name=$('name').value.trim(), invitation=parseInvite($('code').value.trim());
  if (!name || [...name].length>16) {notice('名前は1〜16文字で入力してください。');return;}
  if(mode==='join' && !invitation){notice('鍵付きの招待リンク全体を入力してください。');return;}
  const type=mode, voiceEnabled=$('createVoice').value==='on';
  $('enter').disabled=true;
  if(type==='join'||voiceEnabled)voice.listen().catch(()=>{});
  save('tsukimachi-name',name);
  try {
    if(seat) await forgetSeat(seat.id);
    seat=await createSeat();roomSecret=type==='create'?newSecret():invitation.secret;
    connect({type,name,code:type==='join'?invitation.code:'',...(type==='create'?{voiceEnabled}:{})});
  } catch { $('enter').disabled=false;notice('安全な入村には、端末の鍵を保存できるブラウザが必要です。'); }
};
$('createTab').onclick=()=>setMode('create');$('joinTab').onclick=()=>setMode('join');
const releaseMic = bindPushToTalk($('mic'),async()=>{
  const version=++captureVersion;
  micBusy=true;renderVoice();
  try {
    await voice.enable();
    if(version===captureVersion && voice.stream && state?.chatChannel && state.chatChannel===state.channel){
      const who=audienceVersion, consent=captionVersion;
      captions.begin(words=>{
        const valid=()=>who===audienceVersion && consent===captionVersion && captions.status==='ready';
        if(!valid())return;
        for(const text of words.match(/.{1,100}/gu)||[])void sealedChat('caption',text,valid);
      });
    }
  }
  catch {
    if (version===captureVersion) { releaseMic();notice('ブラウザのマイク許可と入力機器を確認して押し直してください。'); }
  } finally { if (version===captureVersion) { micBusy=false;renderVoice(); } }
},finish=>{
  if(finish)captions.end();
  else {captionVersion++;captions.discard();}
  captureVersion++;micBusy=false;voice.disable();renderVoice();
});
$('captionSwitch').onchange=e=>{
  captionVersion++;
  if(e.target.checked)captions.enable();
  else captions.disable();
};
$('cancelRequest').onclick=()=>finishRequest('入村申請を取り消しました。');
$('listen').onclick=async()=>{try{await voice.listen();renderVoice();}catch{notice('音声を再生できませんでした。');}};
$('reveal').onclick=()=>{shown=!shown;drawRole();};
$('leave').onclick=()=>$('leaveDialog').showModal();$('cancelLeave').onclick=()=>$('leaveDialog').close();
document.querySelector('.brand').onclick=e=>{if(state){e.preventDefault();$('leaveDialog').showModal();}};
$('confirmLeave').onclick=()=>{
  $('leaveDialog').close();
  if (connected) send('leave');
  else { exitRoom(); notice('この画面の参加情報を削除しました。'); }
};
$('helpBtn').onclick=()=>$('help').showModal();$('closeHelp').onclick=()=>$('help').close();
$('verifyPeople').onclick=async()=>{
  if (!state) return;
  const items=await Promise.all(state.players.map(async p=>[
    node('dt',p.name+(p.id===state.me?'（自分）':'')),
    node('dd',p.id===state.me || call?.peers.get(p.id)?.keys ? await safetyNumber(p.peer.identity) : '通話用の鍵の照合待ち'),
  ]));
  $('fingerprints').replaceChildren(...items.flat());$('verifyDialog').showModal();
};
$('closeVerify').onclick=()=>$('verifyDialog').close();
addEventListener('pagehide',()=>{broadcast?.postMessage({type:'board',board:null});captionVersion++;captions.disable();voice.disable();clearSound();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){captionVersion++;captions.discard();}});
addEventListener('pageshow',()=>{renderVoice();publishBoard();});
function drawGuide(){
  const query=$('guideSearch').value.trim();$('guide').replaceChildren();
  for(const [group,ids] of Object.entries(roleGroups)){
    const matches=ids.filter(id=>roles[id][0].includes(query));if(!matches.length)continue;
    const details=node('details'),list=node('dl');details.open=!!query;
    details.append(node('summary',group+'（'+matches.length+'）'),list);
    for(const id of matches){const [name,desc]=roles[id];list.append(node('dt',name+(overlays.has(id)?'（サブ役職）':'')),node('dd',desc));}
    $('guide').append(details);
  }
  if(!$('guide').children.length)$('guide').append(node('p','該当する役職がありません。'));
}
$('guideSearch').oninput=drawGuide;drawGuide();
$('name').value=load('tsukimachi-name')||'';$('code').value=initialLink;setMode(mode);
drawVillage(document.querySelector('.scene'));setInterval(clock,250);
if (invite && !initialLink && load(storageKey(invite))) {
  $('enter').disabled=true;
  try {
    const saved=JSON.parse(load(storageKey(invite)));
    const identity=await readSeat(saved.seatId);
    if (!identity || !saved.secret || saved.code!==invite) throw Error();
    seat={id:saved.seatId,identity};roomSecret=saved.secret;
    session={code:invite,token:saved.token,name:saved.name};connect({type:'resume',...session});
  } catch {save(storageKey(invite),null);$('enter').disabled=false;notice('元の招待リンクを開いてください。');}
}
