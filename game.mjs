import {customProblem, draftProblem, extensionBands, firstVictim, faction, isChatUuid, lineup, MAX_PLAYERS, presets, reportKindsForClaim, reportMoment, reportTitles, roleCounts, roles, scanName, seatsIn} from './public/rules.js';
import {LAST_NIGHT, announce, announceRole, postVillageChat, byId, canHear, change, channel, cityMember, companions, devotedTo, enabled, chatMembers, firstReadings, fresh, giveReading, groups, initialize, known, knownSubRoles, live, nameOf, note, packMember, pick, remember, selfRole, suppressed, team, tell, wolf} from './role-world.mjs';
import {actions, allMoves, ballot, owesPower, readyVote, selectableActions, setMove, votePower} from './role-actions.mjs';
import {die, execute, expireUnused, publicLossKinds, settle, winners, winningSide} from './role-outcomes.mjs';
import {announceServices, completeNightReport, prepareDawn, morning, night, wakeAtNight} from './role-night.mjs';

export {channel, canHear};
// 村主が変えられない場面の長さ。投票と夜の長さは司会設定（voteSeconds・nightSeconds）で決まる。
const duration = {defense:30_000, judgment:25_000};
// 昼の60秒延長は、日数の区切り（2日ずつ。最後は7日目以降）ごとに回数を決める。
const extensionKeys = extensionBands.map(([key])=>key);
const extensionBand = day => Math.min(extensionKeys.length-1, Math.floor((Math.max(1,day)-1)/2));
const extensionsLeft = r => r.moderation[extensionKeys[extensionBand(r.day)]]-r.extensionsUsed[extensionBand(r.day)];
const speakingTurn = phase => phase==='appeal'||phase==='defense';
const publicSpeech = phase => phase==='day'||speakingTurn(phase);
// 通信が一瞬切れただけの人は、5秒までは席にいるものとして発言番を飛ばさない。
const present = (p,now) => p.connected || now-(p.offlineSince??-Infinity)<5000;
export const minimum = preset => preset === 'fox' ? 7 : 5;
function roundData(){
  return {winner:'',victors:[],choices:new Map(),moves:new Map(),runoff:[],log:[],pending:[],minionChoices:[],deaths:[],lostServices:new Set(),
    dawnReport:null,executed:null,elderLost:false,curseDay:-1,sickNight:-1,banked:0,ballotExtras:[],enemyBallots:[],continuation:null,resume:null,
    appealQueue:[],appealTotal:0,chat:[],chatSerial:0,votes:[],reports:[],recap:[],news:[],extensionsUsed:extensionKeys.map(()=>0)};
}
function checkCapacity(capacity, occupied = 0) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_PLAYERS) throw Error('定員は1〜20人から選んでください。');
  if (capacity < occupied) throw Error('定員は、現在の参加者'+occupied+'人以上にしてください。');
}
export function newRoom(code,voiceEnabled=true,{capacity=MAX_PLAYERS}={}) {
  if(typeof voiceEnabled!=='boolean')throw Error('村のボイス設定を確認してください。');
  checkCapacity(capacity);
  // open＝いま参加者を募集している。public＝一度でも募集した村（通話の鍵をサーバーが預かっている）。
  return {code,voiceEnabled,capacity,open:false,public:false,round:1,phase:'lobby',turn:0,day:0,deadline:0,host:null,players:[],preset:'custom',customCounts:{},
    moderation:{appeals:'off',minPlayers:5,seconds:60,discussion:4,voteSeconds:100,nightSeconds:120,
      extensions:0,extensions3:0,extensions5:0,extensions7:0,firstWhite:true,showVotes:true,powerTimeout:false,afterlifeChat:true,afterlifeVoice:false}, ...roundData()};
}
// 募集している村は、配役の人数で締め切る（定員が大きくても、始められる人数までしか入れない）。
export const seatLimit = room => room.open ? Math.min(room.capacity, seatsIn(room.customCounts) || room.capacity) : room.capacity;
export function checkNewPlayer(room, name) {
  if (room.phase !== 'lobby') throw Error('この村ではすでにゲームが始まっています。');
  if (room.players.length >= seatLimit(room)) throw Error('この村は満員です。');
  if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 16 || /[\p{Cc}\p{Cf}]/u.test(name)) throw Error('名前は1〜16文字で入力してください。');
  name = name.trim();
  if (room.players.some(p => p.name === name)) throw Error('同じ名前の参加者がいます。別の名前を入力してください。');
  return name;
}
export function addPlayer(room, name) {
  name = checkNewPlayer(room, name);
  let id = 1;
  while (room.players.some(p => p.id === id)) id++;
  const p = { id, name, alive: true, role: null, fx:fresh(), notes: [], readings:[], claims:[], connected: true, left: false };
  room.players.push(p);
  room.host ??= id;
  return p;
}
function phase(r,next,now) {
  r.phase=next;r.turn++;r.choices.clear();r.moves.clear();
  if(next==='night'){wakeAtNight(r);if(r.day===0)firstReadings(r);}
  if(next==='night' && r.day>0)for(const p of r.players.filter(p=>p.fx.stolenMask)){
    delete p.fx.stolenMask;tell(p,'あなたの役職は盗まれました。');
  }
  if(next==='night' && (r.elderLost || r.curseDay===r.day || r.sickNight===r.day)){
    const unrestricted={...r,elderLost:false,curseDay:-1,sickNight:-1};
    for(const p of live(r)){
      if(!actions(r,p).length && actions(unrestricted,p).length)tell(p,'今夜は役職の行動を選べません。');
    }
  }
  const m=r.moderation;
  const ms=next==='appeal'?m.seconds*1000:next==='day'?m.discussion*60_000:next==='vote'?m.voteSeconds*1000:next==='night'?m.nightSeconds*1000:duration[next];
  r.deadline=ms?now+ms:0;
}
function nextSpeaker(r,now,mode) {
  while (r.appealQueue.length) {
    const candidate=byId(r,r.appealQueue[0]);
    if (candidate?.alive && present(candidate,now) && !candidate.left) break;
    r.appealQueue.shift();
  }
  phase(r,r.appealQueue.length?mode:mode==='defense'?'vote':'day',now);
}
function finishAppeal(r,now) {
  r.appealQueue.shift();
  nextSpeaker(r,now,r.phase);
}
function dawn(r,now) {
  r.day++;
  const mode=r.moderation.appeals;
  const scheduled=mode==='daily' || (mode==='first' && r.day===1);
  r.appealQueue=scheduled && r.players.length>=r.moderation.minPlayers?live(r).filter(p=>present(p,now)).map(p=>p.id):[];
  r.appealTotal=r.appealQueue.length;
  nextSpeaker(r,now,'appeal');
  note(r,r.day+'日目の朝になりました。');morning(r,now);
}
function start(r,now) {
  if(r.players.length<minimum(r.preset)||r.players.some(p=>!p.connected))throw Error('必要な人数がそろい、全員が接続してから開始できます。');
  const deck=lineup(r.players.length,r.preset,r.customCounts);
  // Keep the lobby intact if randomized transformations cannot accommodate a requested sub-role.
  const staging={...r,players:r.players.map(p=>({...p}))};
  initialize(staging,deck,r.preset==='custom'?r.customCounts:null);
  staging.players.forEach((p,i)=>Object.assign(r.players[i],p));
  phase(r,'night',now);
}
function after(r,next,now) {
  settle(r);
  r.pending=r.pending.filter(q=>!byId(r,q.actor)?.left && live(r).some(p=>q.type!=='minion'||!['medium','人狼王','女王'].includes(p.role)));
  if(r.pending.length){
    if(next==='hold' && r.phase!=='judgment'){
      r.resume={phase:r.phase,remaining:Math.max(1,r.deadline-now),choices:new Map(r.choices),moves:new Map(r.moves)};
    }
    r.continuation=next;
    phase(r,'judgment',now);return;
  }
  for(const [demon,target] of r.minionChoices.splice(0)){
    const o=byId(r,target);
    if(o?.alive){o.fx.minion=demon;byId(r,demon).fx.chosenMinion=target;}
  }
  if(r.dawnReport && !r.dawnReport.prepared){
    prepareDawn(r);
    if(r.pending.length)return after(r,next,now);
  }
  let side=winningSide(r);
  const expired=!side && next==='day' && r.day>=LAST_NIGHT;
  if(expired){
    // The day limit ends play immediately, including protection and any further death choices.
    for(const p of live(r)){
      p.alive=false;p.fx.cause='日数上限';p.fx.deathDay=r.day;p.fx.deathPhase='night';
      remember(r,p.name+' が脱落（日数上限）');
    }
    side='全滅';
  }
  if(r.dawnReport)completeNightReport(r,now);
  if(side){r.winner=side;r.victors=winners(r,side);phase(r,'ended',now);
    if(next==='day' && !expired)announceServices(r,now,r.day+1);
    const result=expired?'30日目の夜が終わり、村は全滅しました。':side==='全滅'?'生存者がいなくなりました。':side+'の勝利です。';
    note(r,result);announce(r,result,Math.max(r.day,r.news.at(-1)?.day ?? 0),null,'ended');return;}
  if(next==='day')dawn(r,now);
  else if(next==='night')phase(r,'night',now);
  else if(next==='hold' && r.phase==='judgment' && r.resume){
    const previous=r.resume;delete r.resume;phase(r,previous.phase,now);
    r.deadline=now+previous.remaining;r.choices=previous.choices;r.moves=previous.moves;
  }else if(next==='hold' && r.phase==='night' && r.day===0){
    firstReadings(r); // 初夜の途中退出で占い師を継いだ人にも知らせる。
  }
}
export function targets(r,p) {
  if(r.phase==='vote' && ballot(r,p))return live(r).filter(o=>o!==p && (!r.runoff.length||r.runoff.includes(o.id)));
  if(r.phase!=='night')return [];
  const opt=selectableActions(r,p).find(a=>a.slot==='main'&&a.min===1&&a.max===1);
  return opt?opt.targets.map(id=>id===firstVictim.id?firstVictim:byId(r,id)):[];
}
function beginVote(r,now){
  phase(r,'vote',now);
  after(r,'hold',now);
}
function resolveVote(r,now) {
  const counts=new Map(), noncityVotes=new Set(r.enemyBallots), insightVotes=[];
  const extras=(r.runoff.length?r.ballotExtras:allMoves(r)).filter(m=>!byId(r,m.actor).left);
  const round={day:r.day,runoff:!!r.runoff.length,rows:[],graveRows:[],result:''};
  for(const p of r.players.filter(p=>ballot(r,p))){
    const chosen=r.choices.get(p.id)??null;
    const o=targets(r,p).find(o=>o.id===chosen);
    const row={voter:p.id,target:chosen};
    if(chosen!==null && !o)row.voided=true;
    if(p.alive)round.rows.push(row);
    else if(chosen!==null)round.graveRows.push(row);
    if(!o)continue;
    const n=votePower(r,p);
    if(n!==1)row.weight=n;
    if(p.role==='心眼の人狼' && enabled(r,p) && n===1)insightVotes.push([p,o]);
    if(!r.runoff.length)p.fx.stock=0;
    if(n)counts.set(o.id,(counts.get(o.id)||0)+n);
    if(n && team(p)!=='市民陣営')noncityVotes.add(o.id);
  }
  for(const [p,o] of insightVotes){
    if(counts.get(o.id)===1)giveReading(r,p,'心眼の人狼が調べた投票先の役職','心眼：'+o.name+' は'+nameOf(o.role)+'です。');
  }
  for(const m of extras.filter(m=>m.id==='swap' && !r.runoff.length)){
    byId(r,m.actor).fx.used.swap=true;
    const [a,b]=m.ids;
    if(!byId(r,a).alive || !byId(r,b).alive)continue;
    const x=counts.get(a)||0,y=counts.get(b)||0;counts.set(a,y);counts.set(b,x);
  }
  const max=Math.max(0,...counts.values());
  const tied=live(r).filter(p=>max && counts.get(p.id)===max).map(p=>p.id);
  round.totals=live(r).filter(p=>!round.runoff || r.runoff.includes(p.id)).map(p=>({target:p.id,count:counts.get(p.id)||0}));
  r.votes.push(round);
  if(r.votes.length>100)r.votes.shift();
  if(tied.length>1 && !r.runoff.length){
    r.runoff=tied;r.ballotExtras=extras;r.enemyBallots=[...noncityVotes];
    round.result='同票で決選へ：'+tied.map(id=>byId(r,id).name).join('、');
    note(r,round.result);remember(r,round.result);announce(r,round.result,r.day,null,'runoff');
    r.appealQueue=[...tied].sort((a,b)=>a-b);r.appealTotal=tied.length;
    nextSpeaker(r,now,'defense');after(r,'hold',now);return;
  }
  r.executed=null;
  const finalists=tied.length?tied:r.runoff.filter(id=>byId(r,id)?.alive);
  const chosen=pick(finalists);
  const lottery=round.runoff && finalists.length>1;
  if(lottery){
    const line='決選で決まらず、抽選で'+byId(r,chosen).name+'が処刑対象になりました。';
    note(r,line);announce(r,line,r.day,null,'lottery');
  }
  handleExecution(r,byId(r,chosen),now,{round,lottery,noncityVotes,extras});
}
function handleExecution(r,p,now,tally,redirected=false){
  if(!redirected && p?.role==='貴族の息子' && p.fx.defaultSettings && !p.fx.used.proxy && enabled(r,p) && live(r).some(o=>o!==p)){
    p.fx.used.proxy=true;
    r.pending.push({actor:p.id,type:'proxy',tally});
    r.continuation='night';
    phase(r,'judgment',now);return;
  }
  if(p)execute(r,p,redirected);
  else if(tally){note(r,'今回は処刑を見送りました。');announce(r,'今回は処刑を見送りました。');}
  if(!tally){after(r,'night',now);return;}
  const {round,lottery,noncityVotes,extras}=tally;
  round.result=(lottery?'抽選の結果、':'')+(r.executed?byId(r,r.executed).name+' が処刑されました。':p?'処刑による脱落はありませんでした。':'処刑を見送りました。');
  remember(r,(round.runoff?'決選投票：':'通常投票：')+round.result);
  for(const p of live(r)){
    if(p.fx.word&&!p.fx.spoken){
      const lover=devotedTo(live(r),p);
      if(lover)die(r,lover,'身代わり',true);
      else die(r,p,'突然死');
    }
    else if(p.role==='チキン' && !suppressed(r,p) && noncityVotes.has(p.id))die(r,p,'投票の衝撃');
  }
  settle(r);
  for(const m of extras){
    const p=byId(r,m.actor),o=byId(r,m.ids[0]);
    switch(m.id){
      case 'disguise':o.fx.disguise=p.role==='狼少年'?'wolf':'citizen';o.fx.disguiseDay=r.day;break;
      case 'bankVote':p.fx.stock=Math.min(8,p.fx.stock+1);break;
      case 'seal':
        if(p.fx.defaultSettings)(p.fx.sealedTargets??=[]).push(o.id);
        if(o.alive && !wolf(o) && !['復讐者','新聞配達'].includes(o.role) && actions({...r,phase:'night'},o).some(a=>!['owner','spirit','couple','seduce','tele','love'].includes(a.id))){o.fx.sealed=r.day;tell(o,'今夜は能力を封じられました。');}
        break;
      case 'convert':
        p.fx.used.convert=true;
        if(o.alive){if(faction(o.role)==='市民陣営'){change(o,'traitor');tell(p,o.name+' は狂人になりました。');}else die(r,p,'誘惑失敗');}break;
    }
  }
  r.runoff=[];r.ballotExtras=[];r.enemyBallots=[];after(r,'night',now);
}
function judgment(r,p,id,now){
  const index=r.pending.findIndex(q=>q.actor===p.id);
  if(index<0)return;
  const [q]=r.pending.splice(index,1),o=byId(r,id);
  if(q.type==='proxy'){
    announceRole(r,'処刑される人が交代しました。');
    handleExecution(r,o,now,q.tally,true);return;
  }
  if(o?.alive){
    if(q.type==='revenge')die(r,o,'道連れ');
    else r.minionChoices.push([p.id,o.id]);
  }
  after(r,r.continuation,now);
}
function unusedPowers(r) {
  if(!r.moderation.powerTimeout)return [];
  return live(r).filter(p=>owesPower(r,p,actions(r,p)));
}
function finishTimedPhase(r,now,missed=[]) {
  if(r.phase!=='night' && missed.length){expireUnused(r,missed);settle(r);}
  switch(r.phase){
    case 'appeal':case 'defense':finishAppeal(r,now);break;
    case 'day':beginVote(r,now);break;
    case 'vote':resolveVote(r,now);break;
    case 'night':night(r,missed);after(r,'day',now);break;
    case 'judgment':{const p=byId(r,r.pending[0].actor);judgment(r,p,pick(actions(r,p)[0]?.targets||[]),now);break;}
  }
}
export function advance(r,now){
  if(speakingTurn(r.phase)){
    const speaker=byId(r,r.appealQueue[0]);
    if(!speaker?.alive || !present(speaker,now) || now>=r.deadline){finishAppeal(r,now);return true;}
  }
  if(!r.deadline || now<r.deadline)return false;
  finishTimedPhase(r,now,unusedPowers(r));
  return true;
}
function forceScene(r,target,now) {
  if(!['day','vote','night'].includes(target) || !r.deadline || r.phase===target)throw Error('移動先の場面を選んでください。');
  // Resolve actions already due at dawn and outstanding death effects before redirecting.
  while(r.phase==='judgment')finishTimedPhase(r,now);
  if(!r.deadline || r.phase===target)return;
  if(r.phase==='night'){
    finishTimedPhase(r,now);
    while(r.phase==='judgment')finishTimedPhase(r,now);
    if(!r.deadline || r.phase===target)return;
  }
  if(r.phase==='defense' && target==='vote'){
    r.appealQueue=[];
    phase(r,'vote',now);
    return;
  }
  if(r.phase==='appeal' && target!=='day')phase(r,'day',now);
  if(['vote','defense','day','appeal'].includes(r.phase) && target==='night'){
    r.executed=null;
    announce(r,'村主が夜に進めました。処刑はありません。');
  }
  r.runoff=[];r.ballotExtras=[];r.enemyBallots=[];r.appealQueue=[];
  phase(r,target,now);
  after(r,'hold',now);
}
export function changeHost(room) {
  room.host = room.players.find(p => p.connected && !p.left)?.id ?? null;
}
export function leave(room, p, now) {
  p.left=true;p.connected=false;
  if(room.phase==='lobby')room.players=room.players.filter(other=>other!==p);
  else if(room.phase!=='ended'){
    die(room,p,'退出');note(room,p.name+' が退出しました。');announce(room,p.name+' が退出しました。',room.day,null,'left');
    // 退出した人に入れていた票と、その人を選んでいた投票時の能力は、選び直しにする。
    if(room.phase==='vote'){
      for(const [voter,target] of room.choices)if(target===p.id)room.choices.delete(voter);
      for(const slots of room.moves.values())for(const key of Object.keys(slots))if(slots[key].ids.includes(p.id))delete slots[key];
    }
    const proxy=room.pending.find(q=>q.type==='proxy');
    if(proxy && (proxy.actor===p.id||!live(room).some(o=>o.id!==proxy.actor))){
      const replacement=pick(live(room).filter(o=>o.id!==proxy.actor));
      judgment(room,byId(room,proxy.actor),replacement?.id,now);
    }else after(room,room.phase==='judgment'?room.continuation:'hold',now);
    if(speakingTurn(room.phase))advance(room,now);
    // 残った全員の投票がそろっていれば、締め切りを待たずに開票する。
    else if(room.phase==='vote' && room.players.filter(v=>ballot(room,v)).every(v=>readyVote(room,v)))resolveVote(room,now);
  }
  if(p.id===room.host)changeHost(room);
}
export function act(room,p,msg,now) {
  if(p.left || msg.turn!==room.turn)throw Error('進行が変わりました。現在の画面を確認してください。');
  if(msg.type==='talkChannel'){
    if(!['opening','night'].includes(room.phase)||!groups(room,p).includes(msg.channel))throw Error('この通話には参加できません。');
    p.fx.channel=msg.channel;return;
  }
  if(msg.type==='say'){
    if(!publicSpeech(room.phase)||!channel(room,p,'text')||typeof msg.text!=='string'||!msg.text.trim()||/[\p{Cc}\p{Cf}]/u.test(msg.text)||msg.text.length>160)throw Error('現在の発言者が160文字以内で送れます。');
    const {replyTo}=msg;
    const parent=room.chat.find(m=>m.id===replyTo);
    // A UUID references an encrypted daytime caption. Its text stays on the recipients' devices.
    if(replyTo!=null && !parent && !isChatUuid(replyTo))throw Error('返信元の発言を確認してください。');
    const line=msg.text.trim();note(room,p.name+'「'+line+'」');
    postVillageChat(room,p,now,line,{...(replyTo!=null && {replyTo}), ...(parent && {quote:{name:parent.name,text:parent.text}})});
    if(room.phase!=='defense' && p.fx.word && line.normalize('NFKC').includes(p.fx.word))p.fx.spoken=true;return;
  }
  if(msg.type==='claim'){
    if(!publicSpeech(room.phase)||!channel(room,p,'text'))throw Error('自分の発言時間にCOできます。');
    if(msg.role!==null && (typeof msg.role!=='string'||!Object.hasOwn(roles,msg.role)||!(room.customCounts[msg.role]>0)))throw Error('この村の開始配役から選んでください。');
    if((p.claims.at(-1)?.role??null)===msg.role)return;
    if(p.claims.at(-1)?.day===room.day)p.claims.pop();
    p.claims.push({role:msg.role,day:room.day,time:now});
    const event=announce(room,p.name+'：'+(msg.role?nameOf(msg.role)+' CO':'CO撤回'),room.day,p.id,'claim');
    event.declaration={from:p.name,role:msg.role?nameOf(msg.role):null};
    postVillageChat(room,p,now,msg.role ? nameOf(msg.role)+' CO' : 'COを撤回',{kind:'claim'});
    remember(room,p.name+'：'+(msg.role?nameOf(msg.role)+' CO':'CO撤回'),p.id);
    if(p.claims.length>20)p.claims.shift();
    return;
  }
  if(msg.type==='report'){
    if(!publicSpeech(room.phase)||!channel(room,p,'text'))throw Error('自分の発言時間に結果を報告できます。');
    const kinds=reportKindsForClaim(p.claims.at(-1)?.role);
    if(!kinds.length)throw Error('先に占いや霊能ができる役職を名乗ってください。');
    const kind=msg.kind===undefined && kinds.length===1 ? kinds[0] : msg.kind;
    if(!kinds.includes(kind))throw Error('今名乗っている役職の結果を報告してください。');
    const target=byId(room,msg.target);
    if(!target || target===p)throw Error('自分以外の相手を選んでください。');
    if(!['white','black'].includes(msg.result))throw Error('白か黒を選んでください。');
    const {resultDay}=msg;
    if(resultDay!==undefined && (!Number.isInteger(resultDay) || resultDay<0 || resultDay>room.day-(kind==='seer'?1:0)))throw Error('結果が出た日を確認してください。');
    room.reports.push({from:p.id,day:room.day,target:target.id,kind,result:msg.result,...(resultDay!==undefined && {resultDay})});
    const when=resultDay===undefined?'':reportMoment(kind,resultDay)+'の';
    const text=p.name+'さん「'+target.name+'さんは'+(msg.result==='white'?'白':'黒')+'」（'+when+reportTitles[kind]+'の自己申告）';
    const event=announce(room,text,room.day,null,'report');
    event.declaration={from:p.name,target:target.name,kind,result:msg.result,...(resultDay!==undefined && {resultDay})};
    const at=resultDay===undefined?'':'（'+reportMoment(kind,resultDay)+'）';
    postVillageChat(room,p,now,reportTitles[kind]+'を報告　'+target.name+' → '+(msg.result==='white'?'白':'黒')+at,{kind:'report'});
    if(room.reports.length>200)room.reports.shift();
    remember(room,text);
    return;
  }
  if(msg.type==='nextSpeaker'){
    if(!speakingTurn(room.phase)||(p.id!==room.host && p.id!==room.appealQueue[0]))throw Error('村主か発言中の人が次へ進めます。');
    finishAppeal(room,now);return;
  }
  if(msg.type==='cancelPower'){
    if(!['opening','night','vote'].includes(room.phase))throw Error('現在は選択を取り消せません。');
    const slots=room.moves.get(p.id);
    const slot=Object.keys(slots || {}).find(key=>slots[key].id===msg.ability);
    if(!slot)throw Error('選択済みの能力を確認してください。');
    if(slots[slot].id==='scan')throw Error('結果が出た'+scanName(p.role)+'は取り消せません。');
    delete slots[slot];
    if(room.phase==='night' && slot==='main')room.choices.delete(p.id);
    return;
  }
  if(msg.type==='power'){
    const m=setMove(room,p,msg.ability,msg.ids);
    if(room.phase==='night' && room.moves.get(p.id).main===m)room.choices.delete(p.id);
    if(room.phase==='judgment'){judgment(room,p,m.ids[0],now);return;}
    if(m.id==='edict'){
      p.fx.used.edict=true;room.executed=null;const o=byId(room,m.ids[0]);
      const back=p.role==='指導者'?cityMember(o):live(room).some(v=>v.role==='反逆の狂人');
      announceRole(room,p.name+' が'+nameOf(p.role)+'を宣言しました。');handleExecution(room,back?p:o,now,null);return;
    }
    if(room.phase==='vote'){
      if(m.id!=='disguise')room.choices.delete(p.id);
      if(room.players.filter(v=>ballot(room,v)).every(v=>readyVote(room,v)))resolveVote(room,now);
    }
    return;
  }
  if(msg.type==='choose'){
    if(!targets(room,p).some(t=>t.id===msg.target))throw Error('この相手を選ぶことはできません。');
    if(room.phase==='night'){
      const opt=selectableActions(room,p).find(a=>a.slot==='main' && a.min===1 && a.max===1 && a.targets.includes(msg.target));
      setMove(room,p,opt.id,[msg.target]);
    }else {const slots=room.moves.get(p.id);if(slots)delete slots.main;}
    room.choices.set(p.id,msg.target);
    if(room.phase==='vote' && room.players.filter(v=>ballot(room,v)).every(v=>readyVote(room,v)))resolveVote(room,now);
    return;
  }
  if (room.host !== p.id) throw Error('村主だけが操作できます。');
  if(msg.type==='cut' && room.deadline)return finishTimedPhase(room,now);
  if(msg.type==='scene')return forceScene(room,msg.phase,now);
  if(msg.type==='extend' && room.phase==='day' && extensionsLeft(room)>0){
    room.extensionsUsed[extensionBand(room.day)]++;room.deadline+=60_000;return;
  }
  // 待合室では、戻ってこない席を村主が外して開始できる。
  if (msg.type === 'unseat' && room.phase === 'lobby') {
    const target = byId(room, msg.target);
    if (!target || target === p) throw Error('外す席を確認してください。');
    // 募集した村では知らない人が入るので、始まる前なら接続中の席も外せる。友達だけの村は離席中の席だけ。
    if (target.connected && !room.public) throw Error('接続中の参加者の席は外せません。');
    leave(room, target, now);
    return;
  }
  if (msg.type === 'capacity' && room.phase === 'lobby') {
    checkCapacity(msg.capacity, room.players.length);
    if (room.open && msg.capacity < seatsIn(room.customCounts)) throw Error('募集中は、定員を配役の人数（'+seatsIn(room.customCounts)+'人）より少なくできません。');
    room.capacity = msg.capacity;
    return;
  }
  // 参加者の募集。募集中は村の一覧に出て、承認なしで待合室に入れる（通話の鍵の預かりは server.mjs）。
  if (msg.type === 'recruit' && room.phase === 'lobby') {
    if (typeof msg.open !== 'boolean') throw Error('募集の設定を確認してください。');
    if (msg.open) {
      const issue = customProblem(room.customCounts);
      if (issue) throw Error('募集する前に配役を決めてください。' + issue);
      if (seatsIn(room.customCounts) < room.players.length) throw Error('いまの参加者より少ない配役では募集できません。');
      // 募集中は配役の人数で締め切るので、定員がそれより少ないと、そろう前に満員になってしまう。
      if (seatsIn(room.customCounts) > room.capacity) throw Error('定員（'+room.capacity+'人）より多い配役では募集できません。定員を増やすか、配役を減らしてください。');
      if (!room.public) {
        room.public = true;
        // 知らない人同士は話し出しにくいので、はじめて募集する時に「初日の朝だけ席順で一人ずつ」にする。
        if (room.moderation.appeals === 'off') room.moderation = {...room.moderation, appeals:'first', minPlayers:5};
      }
    }
    room.open = msg.open;
    return;
  }
  if(msg.type==='roomVoice' && room.phase==='lobby'){
    if(typeof msg.voiceEnabled!=='boolean')throw Error('村のボイス設定を確認してください。');
    if(room.voiceEnabled!==msg.voiceEnabled){
      room.voiceEnabled=msg.voiceEnabled;
      room.turn++;
    }
    return;
  }
  if(msg.type==='moderation' && room.phase==='lobby'){
    const {appeals,minPlayers=room.moderation.minPlayers,seconds,discussion}=msg;
    const {firstWhite=room.moderation.firstWhite,showVotes=room.moderation.showVotes,powerTimeout=room.moderation.powerTimeout,
      voteSeconds=room.moderation.voteSeconds,nightSeconds=room.moderation.nightSeconds,
      afterlifeChat=room.moderation.afterlifeChat,afterlifeVoice=room.moderation.afterlifeVoice}=msg;
    const extensions=Object.fromEntries(extensionKeys.map(key=>[key,msg[key]===undefined?room.moderation[key]:msg[key]]));
    if(![firstWhite,showVotes,powerTimeout,afterlifeChat,afterlifeVoice].every(v=>typeof v==='boolean'))throw Error('村の設定を確認してください。');
    if(Object.values(extensions).some(n=>!Number.isSafeInteger(n)||n<0))throw Error('延長回数は0以上の整数で指定してください。');
    if(![voteSeconds,nightSeconds].every(n=>Number.isInteger(n)&&n>=10&&n<=600))throw Error('投票と夜の時間は10〜600秒で指定してください。');
    const validSize=Number.isInteger(minPlayers) && minPlayers>=5 && minPlayers<=MAX_PLAYERS;
    const validMinutes=Number.isInteger(discussion) && discussion>=1 && discussion<=10;
    if(!validSize || !validMinutes || !['off','first','daily'].includes(appeals) || ![60,90,120,150,180].includes(seconds))throw Error('司会設定の人数・時間・進行を確認してください。');
    room.moderation={appeals,minPlayers,seconds,discussion,voteSeconds,nightSeconds,...extensions,firstWhite,showVotes,powerTimeout,afterlifeChat,afterlifeVoice};return;
  }
  if (msg.type === 'start' && room.phase === 'lobby') return start(room, now);
  if (msg.type === 'preset' && room.phase === 'lobby' && typeof msg.preset === 'string' && Object.hasOwn(presets, msg.preset)) {
    // Older clients can still explicitly choose a preset. Freeze it at the selected size.
    const counts = msg.preset === 'custom' ? msg.counts :
      roleCounts(lineup(Math.max(minimum(msg.preset), room.players.length), msg.preset));
    const issue = draftProblem(counts);
    if (issue) throw Error(issue);
    if (room.open) {
      // 募集中の村は一覧に出ているので、始められない配役や、いまの人数より少ない配役にはできない。
      const blocked = customProblem(counts) || (seatsIn(counts) < room.players.length ? 'いまの参加者より少ない配役にはできません。' : '') ||
        (seatsIn(counts) > room.capacity ? '定員（'+room.capacity+'人）より多い配役にはできません。' : '');
      if (blocked) throw Error('募集中は、始められる配役だけ保存できます。' + blocked);
    }
    room.customCounts = {...counts};
    room.preset = 'custom';
    return;
  }
  if (msg.type === 'vote' && room.phase === 'day' && p.alive) return beginVote(room,now);
  if (msg.type === 'again' && room.phase === 'ended') {
    room.players = room.players.filter(other => !other.left);
    for (const other of room.players) Object.assign(other, { role: null, alive: true, notes: [], noteSerial:0, readings:[], claims:[], fx:fresh() });
    room.day = 0; room.round = (room.round ?? 1) + 1; Object.assign(room,roundData());
    return phase(room, 'lobby', now);
  }
  throw Error('現在この操作はできません。');
}
export function view(r,p) {
  const ended=r.phase==='ended', play=!!p.role, options=selectableActions(r,p), night=['night','opening'].includes(r.phase);
  const chats=chatMembers(r,p);
  return {code:r.code,voiceEnabled:r.voiceEnabled,capacity:r.capacity,open:!!r.open,public:!!r.public,round:r.round,phase:r.phase,turn:r.turn,day:r.day,deadline:r.deadline,host:r.host,preset:r.preset,customCounts:r.customCounts,
    catalogVersion:3,winner:r.winner,log:r.log,chat:r.chat,moderation:r.moderation,appealQueue:speakingTurn(r.phase)?r.appealQueue:[],
    appealTotal:speakingTurn(r.phase)?r.appealTotal:0,
    news:r.news,extensionsLeft:Math.max(0,extensionsLeft(r)),
    readings:p.readings.map(entry=>entry.text??entry),readingTitles:p.readings.map(entry=>entry.title??null),
    readingMoments:p.readings.map(({day,phase,after})=>day===undefined?null:{day,phase,after}),
    pack:chats.find(room=>room.id==='pack')?.members||[],
    factionChats:chats.filter(room=>room.id!=='pack'),
    packVotes:r.phase==='night' && packMember(r,p)?allMoves(r).filter(m=>['attack','pierce'].includes(m.id) && packMember(r,byId(r,m.actor))).map(m=>({from:m.actor,targets:m.ids})):[],
    reports:r.reports,votes:r.moderation.showVotes?r.votes.map(({graveRows,rows,totals,...round})=>({...round,rows:ended?[...rows,...graveRows]:rows})):[],
    voteTotals:r.moderation.showVotes?[]:r.votes.map(({day,runoff,result,totals})=>({day,runoff,result,totals})),
    ...(ended?{recap:r.recap}:{}),
    runoff:!!r.runoff.length,me:p.id,role:play?selfRole(p):null,knownSubRoles:play?knownSubRoles(p):[],
    notes:p.notes,noteSerial:p.noteSerial ?? p.notes.length,companions:play?companions(r,p):[],channel:channel(r,p),channels:night?groups(r,p):[],
    voicePeers:night?r.players.filter(o=>canHear(r,p,o)).map(o=>o.id):[],
    chatChannel:channel(r,p,'text'),chatPeers:night?r.players.filter(o=>canHear(r,p,o,'text')).map(o=>o.id):[],
    autoFirstScan:p.fx.firstScan!=null && r.day===0,powers:options,powerRequired:owesPower(r,p,options),selected:Object.values(r.moves.get(p.id)||{}).map(({id,ids})=>({id,ids})),
    choice:r.choices.get(p.id)??null,targets:targets(r,p).map(t=>t.id),
    players:r.players.map(o=>({id:o.id,name:o.name,alive:o.alive,connected:o.connected,peer:o.peer,claims:o.claims,role:known(r,p,o),
      ...(!o.alive?{lossKind:publicLossKinds.get(o.fx.cause) ?? 'other'}:{}),
      ...(ended?{won:r.victors.includes(o.id),subs:o.fx.subs}:{} )}))};
}
