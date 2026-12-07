import {randomInt} from 'node:crypto';
import {roles, scanName, faction, wolfKinds, foxKinds, assignOverlays, transformedDeck, openingSeers} from './public/rules.js';

export const pick = xs => xs.length ? xs[randomInt(xs.length)] : null;
export function shuffled(xs) {
  const copy=[...xs];
  for(let i=copy.length-1;i>0;i--){const j=randomInt(i+1);[copy[i],copy[j]]=[copy[j],copy[i]];}
  return copy;
}
export const live = r => r.players.filter(p=>p.alive && !p.left);
export const byId = (r,id) => r.players.find(p=>p.id===id);
export const devotedTo = (players,target) => players.find(p=>p.role==='純愛者' && p.fx.love===target.id);
export function livingOwner(r,dog) {
  const owner=byId(r,dog.fx.owner);
  return owner?.alive && owner!==dog ? owner : null;
}
export const wolf = p => wolfKinds.has(p.role);
export const fox = p => foxKinds.has(p.role);
export const parentFox = p => fox(p) && p.role!=='子狐';
export const zombie = p => ['ゾンビ','襲撃のゾンビ'].includes(p.role);
export const has = (p,sub) => p.fx.subs.includes(sub);
export const nameOf = role => roles[role]?.[0] || role;
export const LAST_NIGHT = 30;
export const resolvingNight = r => r.phase==='night' || !!r.dawnReport;
export function postVillageChat(room, sender, now, text, fields = {}) {
  room.chat.push({id:++room.chatSerial, from:sender.id, name:sender.name, day:room.day, time:now, text, ...fields});
  if (room.chat.length > 100) room.chat.shift();
}
export function note(r,line){r.log.push(line);if(r.log.length>80) r.log.shift();}
function journalPhase(r) {
  return r.phase==='vote' && r.runoff.length ? 'runoff' : r.phase;
}
export function announce(r,text,day=r.day,claimant=null,kind=null,casualties=null) {
  const seq=(r.news.at(-1)?.seq ?? r.news.length)+1;
  const phase=kind==='morning' || day>r.day && r.phase!=='ended'?'dawn':journalPhase(r);
  const event={seq,day:Math.min(day,LAST_NIGHT),phase,text,claimant,...(kind && {kind}),...(casualties && {casualties})};
  r.news.push(event);
  if(r.news.length>1500)r.news.shift();
  return event;
}
export function announceRole(r,text) {
  note(r,text);
  return announce(r,text,r.day,null,'roleEvent');
}
export function giveReading(r,p,title,text,day=r.day) {
  tell(p,title+'　'+text);
  const phase=day>r.day?'dawn':journalPhase(r);
  // Position within the public events. Other seats never receive a counter of private actions.
  p.readings.push({title,text,day:Math.min(day,LAST_NIGHT),phase,after:r.news.at(-1)?.seq ?? r.news.length});
  if(p.readings.length>200)p.readings.shift();
}
export function remember(r,text,claimant=null) {
  if(claimant!==null)r.recap=r.recap.filter(e=>e.day!==r.day || e.claimant!==claimant);
  r.recap.push({day:r.day,phase:r.phase,text,...(claimant===null?{}:{claimant})});
  if(r.recap.length>1500)r.recap.shift();
}
export function tell(p,line){
  p.noteSerial=(p.noteSerial ?? p.notes.length)+1;
  p.notes.push(line);
  if(p.notes.length>100)p.notes.shift();
}
export const fresh = () => ({subs:[],partners:[],used:{},stock:0,blessed:[],gifts:[],matches:3});
export function team(p) {
  if (p.fx.minion || p.fx.awake) return '悪魔陣営';
  if (p.fx.partners.length) return '恋人陣営';
  if (has(p,'狐憑き')) return '妖狐陣営';
  if (p.role==='ジキルとハイド') return p.fx.hyde?'人狼陣営':'市民陣営';
  return faction(p.role);
}
export const cityMember = p => faction(p.role)==='市民陣営' && team(p)==='市民陣営';
export const drunk = p => has(p,'酔っぱらい') && !p.fx.sober;
export const suppressed = (r,p) => faction(p.role)==='市民陣営' && (r.elderLost || (r.curseDay===r.day && resolvingNight(r)));
export const enabled = (r,p) => !drunk(p) && !suppressed(r,p);
export function selfRole(p){
  if (drunk(p) || ['呪われし者','プリンセス'].includes(p.role)) return 'citizen';
  if (p.role==='偽占い師') return 'seer';
  if (p.role==='偽女王') return '女王';
  return p.fx.stolenMask || p.role;
}
export function knownSubRoles(p) {
  if (drunk(p)) return [];
  const shown = [];
  if (p.fx.partners.length || p.fx.fakeLover) shown.push('恋人');
  if (has(p,'狐憑き')) shown.push('狐憑き');
  if (p.fx.awake) shown.push('悪魔');
  if (p.fx.sober && has(p,'酔っぱらい')) shown.push('酔っぱらい');
  return shown;
}
export function change(p,role){
  p.role=role;
  delete p.fx.defaultSettings;
  delete p.fx.stolenMask;
  delete p.fx.awaitingPartner;
  delete p.fx.word;
  if(!drunk(p))tell(p,'今の役職：'+nameOf(selfRole(p))+'。');
}
export function inheritRole(r,receiver,source,steal=false){
  const role=source.role;
  change(receiver,role);
  const defaults=fresh();
  for(const key of ['used','defaultSettings','sealedTargets','twin','noble','owner','spirit','love','telepathy','cupid','hyde','matches','blessed','gifts','stock','enemy']){
    const value=source.fx[key];
    if(value===undefined)delete receiver.fx[key];
    else receiver.fx[key]=structuredClone(value);
    if(steal){
      if(Object.hasOwn(defaults,key))source.fx[key]=defaults[key];
      else delete source.fx[key];
    }
  }
  if(receiver.fx.twin)byId(r,receiver.fx.twin).fx.twin=receiver.id;
  if(role==='貴族')for(const servant of r.players.filter(p=>p.fx.noble===source.id))servant.fx.noble=receiver.id;
}
export function pair(a,b){
  if (!a || !b || a===b || a.fx.partners.includes(b.id)) return;
  a.fx.partners.push(b.id);b.fx.partners.push(a.id);
}
export function initialize(r,deck,counts) {
  const dealt=shuffled(deck), resolved=transformedDeck(dealt,counts,shuffled);
  if(!resolved)throw Error('変化先を割り当てられません。村の配役を確認してください。');
  r.players.forEach((p,i)=>{
    p.role=resolved[i];p.fx=fresh();p.notes=[];p.noteSerial=0;p.readings=[];
    if(dealt[i]!==p.role){
      p.fx.origin=dealt[i];p.fx.defaultSettings=true;
      if(p.role==='マッチ売り')p.fx.matches=2;
    }
  });
  const seats=shuffled(r.players);
  const assigned=assignOverlays(seats.map(p=>p.role),counts);
  if(!assigned)throw Error('変化後の配役にサブ役職を割り当てられません。');
  const lovers=[];
  seats.forEach((p,i)=>{
    if(assigned[i])p.fx.subs.push(assigned[i]);
    if(assigned[i]==='恋人')lovers.push(p);
  });
  for(let i=0;i<lovers.length;i+=2)pair(lovers[i],lovers[i+1]);
  for(const p of r.players)if(p.fx.origin && !drunk(p))tell(p,nameOf(p.fx.origin)+'から'+nameOf(selfRole(p))+'に変化しました。');
  for(const role of ['双子','ささやく双子']){
    const twins=shuffled(r.players.filter(p=>p.role===role));
    for(let i=0;i<twins.length;i+=2){twins[i].fx.twin=twins[i+1].id;twins[i+1].fx.twin=twins[i].id;}
  }
  const nobles=shuffled(r.players.filter(p=>p.role==='貴族'));
  r.players.filter(p=>p.role==='奴隷').forEach((p,i)=>{p.fx.noble=nobles[i].id;});
  for(const p of r.players) if(p.role==='ジキルとハイド')p.fx.hyde=!!randomInt(2);
}
export function known(r,p,o) {
  if(r.phase==='ended')return o.role;
  if(!p.role || drunk(p))return null;
  if(p.fx.minion===o.id)return '悪魔';
  if(['双子','ささやく双子'].includes(p.role)&&o.id===p.fx.twin)return p.role;
  if(p.role==='奴隷' && o.id===p.fx.noble)return '貴族';
  if(p.role==='テレパシスト' && o.id===p.fx.telepathy)return o.role;
  if((wolf(p)||['狂信者','ささやく狂人'].includes(p.role)) && wolf(o) && (o.role!=='一匹狼'||o===p))return 'wolf';
  if((wolf(p)||p.role==='ささやく狂人') && o.role==='ささやく狂人')return o.role;
  if((parentFox(p)||['子狐','背徳者','背信者','背徳の呪術師','ささやく背教者'].includes(p.role)||has(p,'狐憑き')) && parentFox(o))return 'fox';
  if((['背徳者','背信者','背徳の呪術師'].includes(p.role)||has(p,'狐憑き')) && o.role==='子狐')return '子狐';
  if(fox(p) && o.role==='背信者')return o.role;
  if(zombie(o) && (zombie(p)||['ゾンビマニア','囁くゾンビ博士'].includes(p.role)))return 'ゾンビ';
  if(o.role==='サンタ' && p.role==='赤鼻のトナカイ')return o.role;
  if((o.role==='プリンセス'||(p.role==='偽女王'&&o.fx.coronated)) && ['女王','偽女王'].includes(p.role) && !r.elderLost)return 'プリンセス';
  if((o.role==='女王' && !r.elderLost || o.role==='女王騙り') && team(p)==='市民陣営' && p.role!=='偽女王')return '女王';
  if(o.role==='女王騙り' && team(p)==='人狼陣営')return o.role;
  if(p.role==='ねずみ娘'){
    if(o.fx.fakeLover || o.fx.partners.length)return '恋人';
    if(has(o,'悪魔')||o.fx.minion)return '悪魔';
    if(has(o,'狐憑き'))return '狐憑き';
    if(['妖狐陣営','恋人陣営','ゾンビ陣営'].includes(team(o)))return o.role;
  }
  return null;
}
export function companions(r,p) {
  if(drunk(p))return [];
  const lines=[];
  for(const id of [...p.fx.partners,...(p.fx.fakeLover?[p.fx.fakeLover]:[])])lines.push('恋人：'+byId(r,id).name);
  if(p.fx.minion)lines.push('あなたは'+byId(r,p.fx.minion).name+'の眷属です。決着まで生き残り、悪魔陣営の勝利を目指してください。');
  if(has(p,'狐憑き'))lines.push('サブ役職：狐憑き');
  if(fox(p))for(const o of r.players.filter(o=>has(o,'狐憑き')))lines.push('狐憑き：'+o.name);
  if(p.role==='ジキルとハイド')lines.push('今の人格：'+(p.fx.hyde?'ハイド（人狼側）':'ジキル（市民側）'));
  if(p.fx.word)lines.push('今日のお題：'+p.fx.word+'。議論中の「村への発言」に含めて送信してください。');
  return lines;
}
function whisperFaction(p) {
  if(parentFox(p)||p.role==='ささやく背教者')return 'foxes';
  if(zombie(p)||p.role==='囁くゾンビ博士')return 'zombies';
  return null;
}
function baseGroups(r,p) {
  if(!p.role||p.left||drunk(p)||!p.alive)return [];
  const g=[];
  if((wolf(p)&&p.role!=='一匹狼')||p.role==='ささやく狂人')g.push('wolves');
  const faction=whisperFaction(p);
  if(faction)g.push(faction);
  if(p.role==='ささやく双子' && p.fx.twin && !suppressed(r,p))g.push('twins-'+Math.min(p.id,p.fx.twin));
  return g;
}
function privateChatEligible(r,p) {
  return !!p.role && !['lobby','ended'].includes(r.phase) && p.alive && !p.left && !drunk(p);
}
export function packMember(r,p) {
  return privateChatEligible(r,p) && wolf(p) && p.role!=='一匹狼';
}
function loverPair(a,b) {
  return a.fx.partners.includes(b.id) || a.fx.fakeLover===b.id || b.fx.fakeLover===a.id;
}
const sleepingWolf=p=>p.role==='蘇る人狼' && !p.alive && p.fx.cause==='仮死';
export function chatIds(r,p){
  if(!p.role || p.left || ['lobby','ended'].includes(r.phase))return [];
  if(!p.alive){
    if(p.fx.cause==='仮死')return sleepingWolf(p) && !drunk(p)?['pack']:[];
    return r.moderation.afterlifeChat?['afterlife']:[];
  }
  if(drunk(p))return [];
  const ids=new Set(groups(r,p).map(id=>id==='wolves'?'pack':id));
  for(const o of live(r))if(o!==p && loverPair(p,o))ids.add('lovers-'+[p.id,o.id].sort((a,b)=>a-b).join('-'));
  return [...ids];
}
export function chatMembers(r,p){
  const ids=chatIds(r,p);
  if(!ids.length)return [];
  const members=r.players.map(o=>[o.id,chatIds(r,o)]);
  return ids.map(id=>({id,members:members.filter(([,rooms])=>rooms.includes(id)).map(([seat])=>seat)}));
}
export function groups(r,p) {
  if(p.left||drunk(p))return [];
  if(!p.alive)return sleepingWolf(p)?['wolves']:[];
  const g=baseGroups(r,p);
  if(p.fx.telepathy){const o=byId(r,p.fx.telepathy);if(o?.alive)g.push('tele-'+p.id,...baseGroups(r,o));}
  for(const o of live(r))if(o.fx.telepathy===p.id)g.push('tele-'+o.id);
  return [...new Set(g)];
}
export function channel(r,p,medium='voice') {
  if(p.left || (medium==='voice' && r.voiceEnabled===false))return null;
  if(['lobby','ended'].includes(r.phase))return 'village';
  if(r.phase==='appeal'||r.phase==='defense')return p.alive && p.id===r.appealQueue[0]?'village':null;
  if(r.phase==='day')return p.alive?'village':null;
  if(!['night','opening'].includes(r.phase))return null;
  if(!p.alive){
    if(p.fx.cause==='仮死')return sleepingWolf(p)?'wolves':null;
    const allowed=medium==='text'?r.moderation.afterlifeChat:r.moderation.afterlifeVoice;
    return r.phase==='night' && allowed?'afterlife':null;
  }
  const options=groups(r,p);return options.includes(p.fx.channel)?p.fx.channel:options[0]||null;
}
export function canHear(r,a,b,medium='voice'){
  if(a===b||b.left||!a.connected||!b.connected)return false;
  if(['pack','foxes','zombies','lovers','twins','tele','afterlife'].includes(medium)){
    const rooms=chatIds(r,b);
    return rooms.length>0 && chatIds(r,a).some(id=>id.split('-')[0]===medium && rooms.includes(id));
  }
  if(medium!=='voice' && medium!=='text')return false;
  const c=channel(r,a,medium);return !!c && (c==='village'||channel(r,b,medium)===c);
}
export const readRole = p=>['大狼','新種の人狼'].includes(p.role)?'citizen':p.role;
export function reading(p,exact,day,canBeMisled=true){
  if(canBeMisled && p.fx.disguiseDay===day)return p.fx.disguise==='wolf'?(exact?'人狼':'人狼です'):(exact?'市民':'人狼ではありません');
  if(exact)return nameOf(readRole(p));
  return ((wolf(p)&&!['大狼','新種の人狼'].includes(p.role))||['狼憑き','狼憑きの狩人','番犬'].includes(p.role))?'人狼です':'人狼ではありません';
}
export const firstWhiteApplies = (r,p) => r.day===0 && openingSeers.has(p.role) && (r.moderation.firstWhite || p.fx.defaultSettings && !r.players.some(o=>openingSeers.has(o.fx.origin||o.role)));

export function reportScan(r,p,text,{record=true}={}) {
  const ability=scanName(p.role);
  const when=r.day ? r.day+'日目の' : (ability==='占い'?'初日':'初夜の');
  const result=when+ability+'：'+text;
  giveReading(r,p,nameOf(selfRole(p))+'の'+ability+'結果',result);
  if(record)remember(r,p.name+'（'+nameOf(p.role)+'）の'+ability+'結果　'+result);
}
export function revealScan(r,p,o) {
  if(p.role==='子狐' && !pick([false,true]))return reportScan(r,p,o.name+' の占いは失敗しました。');
  const exact=['賢者','妖術師'].includes(p.role);
  const answer=p.role==='偽占い師'?'人狼ではありません':reading(o,exact,r.day,p.role!=='魔法少女');
  const verdict=exact?answer+'です':answer+(answer==='人狼です'?'（黒）':'（白）');
  reportScan(r,p,o.name+' は'+verdict+'。');
}
export function mediumLine(p){
  const result=p.role==='大狼'?'大狼でした（黒）':p.role==='子狐'?'子狐でした':((wolf(p)&&p.role!=='新種の人狼')||p.role==='番犬')?'人狼でした（黒）':'人狼ではありませんでした（白）';
  return p.name+' は'+result+'。'+(p.fx.minion?'悪魔の眷属でした。':'');
}
export function firstReadings(r) {
  for(const p of live(r).filter(p=>firstWhiteApplies(r,p) && enabled(r,p) && !p.fx.firstWhiteReceived)){
    p.fx.firstWhiteReceived=true;
    const others=live(r).filter(o=>o!==p);
    const safe=others.filter(o=>o.role!=='サイコ' && !parentFox(o) && !has(o,'狐憑き') &&
      (p.role==='妖術師' || reading(o,false,r.day)==='人狼ではありません' && (p.role!=='賢者'||!wolf(o))));
    const o=pick(safe.length?safe:others);
    if(o){p.fx.firstScan=o.id;revealScan(r,p,o);}
    else reportScan(r,p,'対象となる人がいませんでした。');
  }
}
