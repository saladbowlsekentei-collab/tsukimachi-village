import {wolfKinds,villageChatPause,isChatDeclaration,reportKindsForClaim,reportTitles} from 'village-demo/public/rules.js';
import {view} from 'village-demo/game.mjs';
import {bindMicToggle} from 'village-demo/public/mic-toggle.js';
import {publicBoard,drawBoard,drawProgressTable,drawVillageBulletin} from 'village-demo/public/board.js';
import {drawResultSummary, drawResultHistory, otherRoleNotes, privateRoleNotices} from 'village-demo/public/role-results.js';
import {resetDeclarations,updateDeclarations} from 'village-demo/public/declarations.js';
import {SoundEffects} from 'village-demo/public/sfx.js';
import {unpack,tourCommand,finishExamplePhase} from 'village-demo/scripts/play-demo-session.mjs';

const $ = id => document.getElementById(id);
const {chapters,deal,guides,captureCSS} = JSON.parse($('sample').textContent);
const mobile = document.body.dataset.device === 'mobile';
const sfx = new SoundEffects();
document.addEventListener('click',()=>sfx.unlock({preload:false}),{capture:true});
document.addEventListener('keydown',()=>sfx.unlock({preload:false}),{capture:true});
let room, seat = 1, now, state, voice = true, selection = null, editing = false;
let lastTurn = '', liveNotice, selectedChat = null;
const drafts = new Map();
let localChat = [];
const sceneLabels = {lobby:'村の待合室',appeal:'朝のアピール',day:'自由討論',vote:'夕方の投票',defense:'同票の弁明',night:'夜の行動',ended:'感想戦'};
const roleName = id => guides[id]?.name || id;
const me = () => state.players.find(person => person.id === seat);
const nameOf = id => id === 0 ? '初日犠牲者（CPU）' : state.players.find(person => person.id === id)?.name || '参加者';
const dayLabel = day => day ? day + '日目' : '初夜';
const votesLabel = vote => dayLabel(vote.day) + (vote.runoff ? '・決選投票' : '・投票');
const canDeclare = () => state.chatChannel === 'village' && ['appeal','defense','day'].includes(state.phase);

function node(tag,text,cls) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (cls) item.className = cls;
  return item;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const use = document.createElementNS(svg.namespaceURI,'use');
  svg.classList.add('icon');
  svg.setAttribute('aria-hidden','true');
  use.setAttribute('href','#i-'+name);
  svg.append(use);
  return svg;
}
function btn(label,click,cls='button',symbol) {
  const item = node('button',label,cls);
  item.type = 'button'; item.onclick = click;
  if (symbol) item.prepend(icon(symbol));
  return item;
}
function avatar(id) { const item = node('span',nameOf(id)[0],'avatar t'+id); item.setAttribute('aria-hidden','true'); return item; }
function empty(text) { return node('p',text,'empty'); }
function selectField(label,choices,value,id) {
  const wrap = node('label',label,'field'), input = node('select');
  input.id = id;
  choices.forEach(([key,text]) => input.add(new Option(text,String(key))));
  input.value = String(value); wrap.append(input);
  return wrap;
}
function facts(entries) {
  const list = node('dl',null,'facts');
  entries.forEach(([term,value]) => list.append(node('dt',term),node('dd',value)));
  return list;
}
function notice(message) {
  clearTimeout(liveNotice);
  $('notice').textContent = message; $('notice').hidden = false;
  liveNotice = setTimeout(() => { $('notice').hidden = true; },3500);
}
function sendAs(id,type,fields={}) {
  tourCommand(room,id,{type,...fields},++now,deal);
}
function command(type,fields={},onAccepted) {
  try { sendAs(seat,type,fields); } catch (e) { notice(e.message); return false; }
  onAccepted?.();
  render(); return true;
}
const micButton = btn('',null,'turn-mic','mic');
const micLabel = node('span');
micButton.append(micLabel);
let micOn = false;
function setMic(on) {
  micOn = on;
  micButton.setAttribute('aria-pressed',String(on));
  micLabel.textContent = on ? 'マイクをオフにする' : 'マイクをオンにする';
}
setMic(false);
const turnMicOff = bindMicToggle(micButton,()=>micOn,()=>setMic(true),()=>setMic(false));

function restoreChapter(index) {
  clearTimeout(liveNotice); $('notice').hidden=true;
  for (const root of [$('lossNotice'),castRoot,frameRoot]) if (root) resetDeclarations(root);
  state = null;
  room = unpack(chapters[index].checkpoint); now = chapters[index].now;
  room.voiceEnabled = voice;
  localChat = []; lastTurn = ''; selection = null;
  render();
}
function advance() {
  if (state.phase === 'ended') { restoreChapter(0); return; }
  try {
    // Public claims and reports belong to the players. Advancing time does not publish a reading.
    if (state.phase === 'day') sendAs(room.host,'vote');
    else if (['appeal','defense'].includes(state.phase)) sendAs(room.host,'nextSpeaker');
    else finishExamplePhase(room,sendAs);
  } catch (e) { notice(e.message); return; }
  render();
}
function openDetail(title,content) {
  $('detailTitle').textContent = title;
  $('detailBody').replaceChildren(...content);
  if (!$('detail').open) $('detail').showModal();
}
function closeDetail() { $('detail').close(); }
document.querySelectorAll('[data-close]').forEach(el => el.onclick = () => el.closest('dialog').close());
function showDemo() {
  const phase = selectField('場面の見本',chapters.map((c,i)=>[i,c.group+' · '+c.label]),'', 'chapter');
  const chapter = phase.querySelector('select');
  chapter.prepend(new Option('今の進行を続ける','',true,true)); chapter.value = '';
  const seatField = selectField('体験する人',state.players.map(p=>[p.id,p.name+(p.id===state.host?'（村主）':'')]),seat,'seat');
  const modeField = selectField('見本の会話',[['voice','ボイスあり'],['text','文字のみ']],voice?'voice':'text','voiceMode');
  const sounds = selectField('効果音',[['on','オン'],['off','オフ']],sfx.isEnabled()?'on':'off','sampleSounds');
  sounds.querySelector('select').onchange = () => {
    sfx.setEnabled($('sampleSounds').value==='on');
    sfx.unlock({preload:false});
  };
  const tryReport = btn('昼の見本で占い報告を試す',()=>{
    closeDetail(); seat=1; restoreChapter(3);
    sendAs(1,'claim',{role:'seer'});
    sendAs(1,'report',{kind:'seer',target:2,result:'black',resultDay:0});
    render();
  },'subtle-btn');
  const tryGuard = btn('護衛成功の夜明けを見る',()=>{
    closeDetail(); seat=4; restoreChapter(7);
    sendAs(seat,'power',{ability:'guard',ids:[2]});
    advance();
  },'subtle-btn');
  openDetail('見本の設定',[tryReport,tryGuard,phase,seatField,modeField,sounds,node('p','場面を選ぶと、その場面のサンプルから始まります。通話ボタンは録音せずに試せます。','mini'),
    btn('この設定で見る',()=>{
      seat = Number($('seat').value); voice = $('voiceMode').value === 'voice'; closeDetail();
      if (chapter.value !== '') restoreChapter(Number(chapter.value));
      else { room.voiceEnabled = voice; render(); }
    },'button primary')]);
}
$('openDemo').onclick = showDemo;
function showRole() {
  const guide = guides[state.role];
  if (!guide) return;
  const history=node('section',null,'role-result-history');
  drawResultHistory(history,state);
  const parts = [history,node('p',guide.group,'kicker'),node('p',guide.summary),node('h3','勝利条件'),node('p',guide.win)];
  const notes=otherRoleNotes(state);
  if (notes.length) parts.push(node('h3','自分に届いた情報'),...notes.map(text=>node('p',text)));
  if (state.pack.length) parts.push(node('h3','人狼の仲間'),node('p',state.pack.map(nameOf).join('、')));
  openDetail('あなたは'+guide.name,parts);
}
$('myRole').onclick = showRole;
if (mobile) $('openBook').onclick = () => $('book').showModal();

let castWindow = null, castRoot = null, frameRoot = null;
function prepareCast(doc) {
  doc.documentElement.lang='ja';
  doc.title='月待ち村｜配信用画面';
  const style=doc.createElement('style'), viewport=doc.createElement('meta');
  style.textContent=captureCSS;
  viewport.name='viewport'; viewport.content='width=device-width,initial-scale=1';
  doc.head.replaceChildren(viewport,style);
  doc.body.className='broadcast-page';
  const main=doc.createElement('main'), root=doc.createElement('section');
  root.className='game-board'; root.setAttribute('aria-label','月待ち村の公開盤面');
  main.append(root); doc.body.replaceChildren(main);
  return root;
}
function updatePublicViews(personal = []) {
  if (castWindow?.closed) { castWindow=null; castRoot=null; }
  const sheet=$('detail').open ? $('daySheet') : null;
  const board=publicBoard(state);
  drawVillageBulletin($('lossNotice'),board,true);
  updateDeclarations($('lossNotice'),board,()=>sfx.play('declaration'),personal);
  if (!castRoot && !$('castPreview').open && !sheet) return;
  if (sheet) sheet.replaceChildren(drawProgressTable(board));
  // The tour clock moves only when the participant advances a scene.
  board.deadline=board.deadline ? Date.now()+Math.max(0,board.deadline-now) : 0;
  if (castRoot) drawBoard(castRoot,board);
  if ($('castPreview').open && frameRoot) drawBoard(frameRoot,board);
}
$('openCast').onclick=()=>{
  if (castWindow && !castWindow.closed) { castWindow.focus(); updatePublicViews(); return; }
  let popup;
  try { popup=window.open('','_blank','popup,width=1280,height=720'); } catch { /* Inline preview in browsers that block popups. */ }
  if (popup) {
    popup.opener=null;
    castWindow=popup; castRoot=prepareCast(popup.document);
  } else {
    $('castPreview').showModal();
    frameRoot=prepareCast($('castFrame').contentDocument);
  }
  updatePublicViews();
};
$('openProgress').onclick=()=>{
  const sheet=node('div'); sheet.id='daySheet';
  sheet.append(drawProgressTable(publicBoard(state)));
  openDetail('日別の進行表',[sheet]);
};
window.addEventListener('pagehide',()=>{ if (castWindow && !castWindow.closed) castWindow.close(); });

function hostSettings() {
  const m = state.moderation;
  const fields = [
    selectField('朝の発言順',[['first','初日の朝だけ席順'],['daily','毎朝席順'],['off','自由討論から']],m.appeals,'appeals'),
    selectField('自由討論の長さ',Array.from({length:10},(_,i)=>[i+1,(i+1)+'分']),m.discussion,'discussion'),
    selectField('開票後の投票先',[['show','村に公開する'],['hide','公開しない']],m.showVotes?'show':'hide','votePrivacy')
  ];
  openDetail('村の進行設定',[...fields,btn('設定を保存',()=>{
    if (command('moderation',{...m,appeals:$('appeals').value,discussion:Number($('discussion').value),showVotes:$('votePrivacy').value==='show'})) { closeDetail(); notice('村の進行設定を保存しました'); }
  },'button primary')]);
}
function showClaim() {
  const mine = me().claims.at(-1)?.role;
  const options = Object.keys(state.customCounts).filter(id=>state.customCounts[id]>0).map(id=>[id,roleName(id)]);
  const choice = selectField('村に名乗る役職',options,mine || state.role,'claimRole');
  const parts = [choice,btn('この役職でCOする',()=>{
    command('claim',{role:$('claimRole').value},closeDetail);
  },'button primary')];
  if (mine) parts.push(btn('COを撤回する',()=>command('claim',{role:null},closeDetail)));
  openDetail('COする',parts);
}
function showReport() {
  const kinds = reportKindsForClaim(me().claims.at(-1)?.role);
  const other = state.players.filter(p=>p.id!==seat);
  const parts = [];
  if (kinds.length > 1) parts.push(selectField('報告の種類',kinds.map(k=>[k,reportTitles[k]]),kinds[0],'reportKind'));
  parts.push(selectField('相手',other.map(p=>[p.id,p.name]),other[0].id,'reportTarget'),
    selectField('報告する判定',[['white','白（人狼ではない）'],['black','黒（人狼）']],'white','reportResult'),
    btn('村に結果を報告する',()=>{
      command('report',{kind:$('reportKind')?.value || kinds[0],target:Number($('reportTarget').value),result:$('reportResult').value},closeDetail);
    },'button primary'));
  openDetail('報告する',parts);
}

function setTask(label,title,hint='') {
  $('eyebrow').textContent = label; $('task').textContent = title; $('hint').textContent = hint;
}
function primary(label,handler) {
  const item = btn(label,handler,'button primary'); $('primary').append(item); return item;
}
function focusText(destination = null) {
  if (typeof destination === 'string' && destination !== selectedChat) {
    selectedChat=destination; renderChat();
  }
  const target = $('message').disabled ? $('chatReadOnly') : $('message');
  target.focus({preventScroll:true});

}
$('openChat').onclick = () => {
  $('conversation').scrollIntoView({block:'start'});
  $('feedTitle').focus({preventScroll:true});
};
function selectionForm(ids,label,submit) {
  const list = node('fieldset',null,'choices');
  list.append(node('legend',label,'sr'));
  const confirm = primary('',()=>submit(selection));
  const update = () => {
    confirm.disabled = selection === null;
    const targetName = selection === 0 ? nameOf(selection) : nameOf(selection)+'さん';
    confirm.textContent = selection === null ? '相手を選んでください' : targetName+(label==='投票する'?'に':'を')+label;
  };
  for (const id of ids) {
    const row = node('label',null,'choice'), input = node('input');
    input.type = 'radio'; input.name = 'target'; input.value = id; input.checked = selection === id;
    input.onchange = () => { selection = id; update(); };
    row.append(avatar(id),document.createTextNode(nameOf(id)),input); list.append(row);
  }
  $('work').append(list); update();
}
function lobby() {
  const host = seat === state.host;
  setTask(host?'村主のあなたへ':'入村しました',host?'7人そろいました':'村主の開始を待ちましょう',
    host?'配役を確認したら、初夜を始められます。':'ゲームが始まると、自分の役職が届きます。');
  const strip = node('div',null,'roster-strip'); state.players.forEach(p=>strip.append(avatar(p.id)));
  const lineup = node('div',null,'row');
  Object.entries(state.customCounts).filter(([,n])=>n>0).forEach(([id,n])=>lineup.append(node('span',roleName(id)+' ×'+n,'chip')));
  $('work').append(strip,lineup,facts([['自由討論',state.moderation.discussion+'分'],['会話',voice?'ボイス・文字':'文字のみ']]));
  if (host) {
    $('work').append(btn('村の進行設定',hostSettings,'subtle-btn'));
    primary('ゲームを始める',()=>command('start'));
  } else primary('待合室であいさつする',focusText);
}
function night() {
  const ability = state.powers[0], chosen = state.selected[0];
  if (!me().alive) {
    setTask('脱落者の席','夜明けを待ちましょう',state.chatChannel==='afterlife'?'あの世にいる人と話せます。':'次の朝の知らせが届きます。');
  } else if (ability && (!chosen || editing)) {
    setTask('あなたは'+roleName(state.role),ability.id==='scan'?'誰を占いますか？':ability.id==='guard'?'誰を護衛しますか？':'襲撃する相手を選んでください',
      ability.id==='scan'?'判定はあなたにだけ届きます。占い先は確定後に変更できません。':'相手を選んでから確定してください。');
    selectionForm(ability.targets,ability.id==='attack'?'襲撃する':ability.label,id=>{
      editing = false; command('power',{ability:ability.id,ids:[id]});
    });
    return;
  } else if (chosen) {
    const reading = chosen.id==='scan' && state.readings.at(-1);
    setTask('あなたは'+roleName(state.role),reading?'占い結果が届きました':'今夜の行動を受け付けました',reading?'この判定は、まだ村に公表されていません。':nameOf(chosen.ids[0])+'を選びました。');
    if (reading) $('work').append(node('p',reading,'result'));
    if (ability && chosen.id!=='scan') $('work').append(btn('相手を選び直す',()=>{editing=true;selection=chosen.ids[0];render();}));
  } else setTask('あなたは'+roleName(state.role),'夜明けを待ちましょう','今夜、あなたが選ぶ行動はありません。');
  primary('見本を夜明けに進める',advance);
}
function talk() {
  const speaker = state.appealQueue[0], mine = speaker===seat, free = state.phase==='day';
  if (free && me().alive) setTask('自由討論','みんなで話し合いましょう','発言とCOを見比べながら、気になる相手に質問できます。');
  else if (mine) setTask('あなたの番',state.phase==='defense'?'投票前の弁明をどうぞ':'村のみんなに一言どうぞ',voice?'声でも文字でも、村の全員に届きます。':'入力した文字が村の全員に届きます。');
  else if (speaker) setTask('発言を聞く',nameOf(speaker)+'さんの番です',state.appealQueue[1]===seat?'次はあなたの番です。':'発言が終わると次の人に交代します。');
  else setTask('脱落者の席','議論を見守りましょう','村の公開発言やCOを見返せます。');
  if (state.appealQueue.length) {
    const order = node('ol',null,'speech-order');
    state.appealQueue.slice(0,3).forEach((id,i)=>{
      const person = node('li');
      person.append(node('small',['発言中','次','その次'][i]),node('b',nameOf(id)));
      order.append(person);
    });
    $('work').append(order);
  }
  if (canDeclare() || mine) {
    const actions = node('div',null,'speech-commands');
    if (canDeclare()) {
      actions.append(btn('COする',showClaim,'declare-action','co'));
      if (reportKindsForClaim(me().claims.at(-1)?.role).length) actions.append(btn('報告する',showReport,'declare-action report-action','report'));
    }
    if (mine) {
      const finish = btn('発言を終える',()=>command('nextSpeaker'),'finish-speech');
      finish.append(icon('arrow'));
      actions.append(finish);
    }
    $('work').append(actions);
  }
  if (state.channel) $('primary').append(micButton);
  else if (state.factionChats.some(chat=>chat.id==='afterlife')) primary('あの世に書く',()=>focusText('afterlife'));
  else if (state.chatChannel!=='village') primary('見本を次の場面へ進める',advance);
  const dawn = state.news.filter(n=>n.day===state.day && n.phase==='dawn' &&
    n.kind!=='nightLoss' && n.kind!=='guardSave' && n.kind!=='revival' && n.text!=='昨夜の犠牲者はいませんでした。');
  if (dawn.length && state.phase!=='defense') {
    const morning = node('details');
    morning.append(node('summary','朝のお知らせ（'+dawn.length+'件）'),...dawn.map(n=>node('p',n.text,'entry')));
    $('work').append(morning);
  }
}
function vote() {
  if (!state.targets.length) {
    setTask('開票待ち','投票を見守りましょう','投票がそろうと結果が届きます。');
    primary('見本を開票まで進める',advance); return;
  }
  if (state.choice != null && !editing) {
    setTask('投票済み',nameOf(state.choice)+'さんに投票しました','開票までは投票先を変更できます。');
    $('work').append(btn('投票先を変更',()=>{ selection=state.choice;editing=true;render(); }));
    primary('ほかの人の投票を進める',advance); return;
  }
  setTask(state.runoff?'決選投票':'あなたの番','誰に投票しますか？',state.runoff?'同票になった候補から一人を選びます。':'COと結果報告を見返してから投票できます。');
  selectionForm(state.targets,'投票する',id=>{ editing=false;command('choose',{target:id}); });
}
function endGame() {
  setTask('決着',state.winner+'の勝利です','全員の役職と、実際の夜の行動を振り返れます。');
  const recap = btn('夜の答え合わせ',()=>{
    openDetail('対戦の振り返り',(state.recap || []).map(e=>node('p',dayLabel(e.day)+'　'+e.text,'entry')));
  });
  $('work').append(recap); primary('もう一度、待合室から',()=>restoreChapter(0));
}
function publicProfile(id) {
  const person = state.players.find(p=>p.id===id), block = node('div',null,'profile');
  function group(title,lines,fallback) {
    block.append(node('h3',title));
    if (lines.length) lines.forEach(line=>block.append(node('p',line,'entry')));
    else block.append(empty(fallback));
  }
  group('役職の名乗り',person.claims.map(c=>dayLabel(c.day)+'　'+(c.role?roleName(c.role)+'とCO':'COを撤回')),'まだ名乗っていません。');
  group('公開した結果',state.reports.filter(r=>r.from===id).map(r=>dayLabel(r.day)+'　'+nameOf(r.target)+'は'+(r.result==='white'?'白':'黒')),'まだ報告はありません。');
  group('村内チャット',state.chat.filter(m=>m.from===id).map(m=>dayLabel(m.day)+'　'+m.text),'公開したメッセージ・申告はまだありません。');
  group('開票済みの投票先',state.votes.flatMap(round=>{
    const row=round.rows.find(v=>v.voter===id);
    return row?[votesLabel(round)+'　'+(row.target!=null?nameOf(row.target):'投票なし')]:[];
  }),state.moderation.showVotes?'まだ公開された投票はありません。':'この村では投票先を公開しません。');
  return block;
}
function comparePeople() {
  const parts = state.players.map(p=>[p.id,p.name]), columns = node('div',null,'compare-grid');
  const selectors=[], panes=[];
  for (let i=0;i<2;i++) {
    const col = node('section'), field = selectField(i?'右の参加者':'左の参加者',parts,parts[i][0],'compare'+i), panel=node('div');
    selectors.push(field.querySelector('select')); panes.push(panel);
    col.append(field,panel); columns.append(col);
  }
  function refresh() {
    selectors.forEach((select,i)=>{
      for (const opt of select.options) opt.disabled = opt.value===selectors[1-i].value;
      panes[i].replaceChildren(publicProfile(Number(select.value)));
    });
  }
  selectors.forEach(select=>select.onchange=refresh); refresh();
  openDetail('2人の公開記録を見比べる',[columns]);
}
function references() {
  const claimed = state.players.filter(p=>p.claims.at(-1)?.role);
  $('claims').replaceChildren();
  if (!claimed.length) $('claims').append(empty(state.phase==='lobby'?'ゲームが始まると、ここに村のCOが並びます。':'まだ役職を名乗った人はいません。'));
  for (const p of claimed) {
    const el = node('div',null,'claim'), line = node('div',null,'claim-line');
    line.append(node('b',p.name),node('span',roleName(p.claims.at(-1).role),'claim-label')); el.append(line);
    $('claims').append(el);
  }
  for (const r of state.reports) $('claims').append(node('p',dayLabel(r.day)+'　'+nameOf(r.from)+' → '+nameOf(r.target)+'（'+(r.result==='white'?'白':'黒')+'）','entry'));
  $('count').textContent = state.phase==='lobby'?state.players.length+'人':state.players.filter(p=>p.alive).length+'人生存';
  $('compareSlot').replaceChildren();
  if (!mobile && state.phase!=='lobby') $('compareSlot').append(btn('2人を比較',comparePeople,'subtle-btn'));
  $('players').replaceChildren(...state.players.map(p=>{
    const line = node('li'), player = btn('',()=>openDetail(p.name+'の公開記録',[publicProfile(p.id)]),'player'+(p.alive?'':' out'));
    const label = [p.id===seat?'あなた':'',p.id===state.host?'村主':''].filter(Boolean);
    const right = state.phase==='ended'?roleName(p.role):p.id===state.appealQueue[0]?'発言中':p.alive?state.phase==='lobby'?'入村済み':'生存':'脱落';
    player.append(avatar(p.id),node('b',p.name+(label.length?'（'+label.join('・')+'）':'')),node('small',right));
    player.setAttribute('aria-label',p.name+'の公開記録を見る');
    line.append(player);
    return line;
  }));
  $('events').replaceChildren();
  const news = state.news.slice().reverse();
  if (news.length) {
    $('events').append(node('p',dayLabel(news[0].day)+'　'+news[0].text,'entry'));
    if (news.length>1) {
      const details = node('details'); details.append(node('summary','これまでの出来事'));
      for (const n of news.slice(1)) details.append(node('p',dayLabel(n.day)+'　'+n.text,'entry'));
      $('events').append(details);
    }
  } else $('events').append(empty('村の出来事がここに残ります。'));
  const rounds = state.moderation.showVotes ? state.votes : state.voteTotals;
  if (rounds?.length) {
    const details = node('details'); details.append(node('summary','開票済みの投票表'));
    for (const round of [...rounds].reverse()) {
      details.append(node('h3',votesLabel(round)),node('p',round.result,'mini'));
      if (!state.moderation.showVotes) for (const {target,count} of round.totals || []) details.append(node('p',nameOf(target)+'　'+count+'票','entry'));
      else round.rows.forEach(r=>details.append(node('p',nameOf(r.voter)+' → '+(r.target!=null?nameOf(r.target):'投票なし'),'entry')));
    }
    $('events').append(details);
  }
}

function renderChat() {
  const rooms = [];
  if (state.pack.includes(seat)) rooms.push({id:'pack',label:'人狼',members:state.pack});
  const deadChat = state.factionChats.find(chat=>chat.id==='afterlife');
  if (deadChat) rooms.push({...deadChat,label:'あの世'});
  const preferred = deadChat?.id || (state.chatChannel==='wolves'?'pack':'main');
  if (selectedChat===null || (selectedChat!=='main' && !rooms.some(r=>r.id===selectedChat))) selectedChat=preferred;
  const privateRoom = rooms.find(r=>r.id===selectedChat);
  const channel = privateRoom ? privateRoom.id : state.chatChannel==='village'?'village':null;
  const title = privateRoom ? privateRoom.label+'専用チャット' : '村内チャット';
  const publicLive = ['day','appeal','defense'].includes(state.phase);
  $('feedTitle').textContent = title;
  $('writeTo').textContent = title;
  $('composer').classList.toggle('private-destination',!!privateRoom);
  $('feedScope').textContent = privateRoom ? '仲間だけ' : '村全体に公開';
  const key = privateRoom ? privateRoom.id : state.phase;
  const local = localChat.filter(m=>m.key===key && m.members.includes(seat));
  const visible = privateRoom || state.phase==='lobby' ? local : [...state.chat,...(state.phase==='ended'?local:[])];
  const feed = $('feed'), feedKey = JSON.stringify([seat,key,visible]);
  if (feed.dataset.key !== feedKey) {
    const bottom = feed.dataset.room !== key || feed.scrollHeight-feed.scrollTop-feed.clientHeight<16;
    feed.dataset.key = feedKey; feed.dataset.room = key;
    feed.replaceChildren(...visible.map(m=>{
      const el = node('div',null,'message'), body = node('div');
      const system = m.from === null && m.kind === 'morning';
      body.append(node('b',system?'朝のお知らせ':nameOf(m.from)),node('span',m.day ? dayLabel(m.day) : (state.phase==='lobby'?'待合室':'初夜'),'day-tag'));
      if (isChatDeclaration(m)) {
        el.classList.add('chat-declaration'); body.append(node('small','本人の申告','chat-report-label'));
      }
      body.append(node('p',m.text)); if(!system)el.append(avatar(m.from)); el.append(body);return el;
    }));
    if (!visible.length) feed.append(empty('まだメッセージはありません。'));
    if (bottom) feed.scrollTop = feed.scrollHeight;
  }
  const dest = $('destination');
  const choices = [['main','村内チャット'],...rooms.map(r=>[r.id,r.label])];
  const destKey = JSON.stringify(choices);
  if (dest.dataset.key !== destKey) {
    dest.dataset.key=destKey; dest.replaceChildren();
    if (rooms.length) {
      for (const [id,label] of choices) {
        const target = btn(label,()=>focusText(id),'room-option',id==='main'?'chat':'lock');
        target.dataset.room=id;
        dest.append(target);
      }
    }
  }
  dest.hidden = !rooms.length;
  for (const target of dest.children) target.setAttribute('aria-pressed',String(target.dataset.room===selectedChat));
  $('writeTo').hidden = !!rooms.length;
  const hint = $('chatReadOnly'), input = $('message'), submit = $('submitMessage');
  hint.hidden = !!channel; hint.textContent = channel ? '' : villageChatPause(state);
  input.disabled = !channel;
  input.placeholder=title+'に書く';
  input.setAttribute('aria-label',title+'へのメッセージ');
  input.setAttribute('aria-describedby','chatReadOnly');
  const draftText = drafts.get(selectedChat) || '';
  if (input.value !== draftText) input.value=draftText;
  submit.disabled=!channel || !draftText.trim();
  input.oninput=()=>{drafts.set(selectedChat,input.value);submit.disabled=!channel || !input.value.trim();};
  $('sendMessage').onsubmit = e=>{
    e.preventDefault(); const text = input.value.trim(); if(!channel || !text) return;
    if (publicLive && channel==='village') {
      try { sendAs(seat,'say',{text}); } catch(error) {notice(error.message);return;}
    } else {
      const members = privateRoom?[...privateRoom.members]:state.players.map(p=>p.id);
      localChat.push({key,members,from:seat,text,day:state.day});
    }
    drafts.delete(selectedChat);render();input.focus();notice(title+'に送りました');
  };
}
function render() {
  const focusInAction = document.activeElement.closest('#primary,#work')!==null;
  const previous = state;
  state = view(room,room.players.find(p=>p.id===seat));
  if (previous?.me !== state.me) resetDeclarations($('lossNotice'));
  const turnKey = [seat,state.turn,state.phase,state.appealQueue[0]].join('/');
  const changed = !!lastTurn && turnKey!==lastTurn;
  if (!state.channel || turnKey!==lastTurn) turnMicOff();
  if (turnKey!==lastTurn) { selection=null;editing=false;drafts.clear();selectedChat=null;lastTurn=turnKey; }
  const phase = state.phase;
  document.body.dataset.phase=phase;
  $('place').textContent=phase==='night' && !state.day?'初夜':phase==='vote' && state.runoff?'決選投票':sceneLabels[phase];
  $('date').textContent = phase==='lobby'?'友達だけの村　／　7人村':(phase==='ended'?'対戦終了':dayLabel(state.day))+'　／　'+state.players.filter(p=>p.alive).length+'人生存';
  $('identity').textContent = nameOf(seat)+'（'+(seat===state.host?'村主':'あなた')+'）';
  const wolf = wolfKinds.has(state.role);
  $('myRole').hidden = !state.role;
  $('myRole').classList.toggle('wolf-role',wolf);
  $('myRoleName').textContent = state.role ? roleName(state.role) : '';
  drawResultSummary($('myRole'), state.role ? state : null);
  $('myRoleIcon').setAttribute('href',wolf ? '#i-wolf' : '#i-lock');
  $('clock').replaceChildren();
  if (state.deadline) {
    const seconds = Math.max(0,Math.ceil((state.deadline-now)/1000));
    $('clock').append(node('small','残り時間'),node('strong',Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')));
  } else $('clock').append(node('small',phase==='lobby'?'参加人数':'対戦日数'),node('strong',phase==='lobby'?state.players.length+' / 7':state.day+' 日'));
  $('work').replaceChildren();$('primary').replaceChildren();
  if (phase==='lobby') lobby();
  else if (phase==='night') night();
  else if (phase==='vote') vote();
  else if (phase==='ended') endGame();
  else talk();
  if (state.channel && !micButton.isConnected) {
    const micRow=node('div',null,'actions mic-row');
    const audience=state.channel==='wolves'?'人狼の仲間へ':state.channel==='afterlife'?'あの世へ':'村全体へ';
    micRow.append(node('span',audience,'mini'),micButton); $('work').append(micRow);
  }
  $('forward').hidden = phase==='ended' || phase==='lobby' && seat===state.host || phase==='night' && !state.powers.length || phase==='vote' && state.choice!=null && !editing;
  $('forward').textContent=({lobby:'村主の開始を再現 →',night:'見本を朝まで進める →',appeal:'次の発言者へ →',defense:'次の発言者へ →',day:'見本を投票へ進める →',vote:'見本を開票まで進める →'})[phase] || '見本を進める →';
  references();renderChat();paintArt();updatePublicViews(privateRoleNotices(previous,state));
  if ((changed || focusInAction) && !document.querySelector('dialog[open]')) {
    $('task').focus({preventScroll:true});
    if (changed) window.scrollTo(0,0);
  }
}
function paintArt() { paintHeroScene($('landscape'),sceneMood(state.phase)); }
$('forward').onclick=advance;
restoreChapter(0);
new ResizeObserver(paintArt).observe($('landscape'));
const dock = document.querySelector(mobile ? '.dock' : '.desktop-chat-dock');
new ResizeObserver(() => document.body.style.setProperty('--chat-dock-height',dock.offsetHeight+'px')).observe(dock);
