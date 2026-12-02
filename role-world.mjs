import {randomInt} from 'node:crypto';
import {roles, conflictWith, faction, wolfKinds, foxKinds, overlays, overlayEligible, dependencies} from './public/rules.js';

export const pick = xs => xs.length ? xs[randomInt(xs.length)] : null;
export function shuffled(xs) {
  const copy=[...xs];
  for(let i=copy.length-1;i>0;i--){const j=randomInt(i+1);[copy[i],copy[j]]=[copy[j],copy[i]];}
  return copy;
}
export const live = r => r.players.filter(p=>p.alive && !p.left);
export const byId = (r,id) => r.players.find(p=>p.id===id);
export const wolf = p => wolfKinds.has(p.role);
export const fox = p => foxKinds.has(p.role);
export const parentFox = p => fox(p) && p.role!=='子狐';
export const zombie = p => ['ゾンビ','襲撃のゾンビ'].includes(p.role);
export const has = (p,sub) => p.fx.subs.includes(sub);
export const nameOf = role => roles[role]?.[0] || role;
export function note(r,line){r.log.push(line);if(r.log.length>80) r.log.shift();}
export function announce(r,text,day=r.day,claimant=null) {
  if(claimant!==null)r.news=r.news.filter(e=>e.day!==day || e.claimant!==claimant);
  r.news.push({day,text,claimant});
  if(r.news.length>200)r.news.shift();
}
export function giveReading(p,text) {
  tell(p,text);
  p.readings.push(text);
  if(p.readings.length>200)p.readings.shift();
}
export function remember(r,text,claimant=null) {
  if(claimant!==null)r.recap=r.recap.filter(e=>e.day!==r.day || e.claimant!==claimant);
  r.recap.push({day:r.day,phase:r.phase,text,...(claimant===null?{}:{claimant})});
  if(r.recap.length>1500)r.recap.shift();
}
export function tell(p,line){p.notes.push(line);if(p.notes.length>100)p.notes.shift();}
export const fresh = () => ({subs:[],partners:[],used:{},stock:0,blessed:[],gifts:[],matches:3});
export function team(p) {
  if (p.fx.minion) return '悪魔陣営';
  if (p.fx.partners.length) return '恋人陣営';
  if (has(p,'狐憑き')) return '妖狐陣営';
  if (p.role==='ジキルとハイド') return p.fx.hyde?'人狼陣営':'市民陣営';
  return faction(p.role);
}
export const cityMember = p => faction(p.role)==='市民陣営' && team(p)==='市民陣営';
export const drunk = p => has(p,'酔っぱらい') && !p.fx.sober;
export const suppressed = (r,p) => faction(p.role)==='市民陣営' && (r.elderLost || (r.curseDay===r.day && r.phase==='night'));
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
  delete p.fx.stolenMask;
  delete p.fx.awaitingPartner;
  delete p.fx.word;
  if(!drunk(p))tell(p,'今の役職：'+nameOf(selfRole(p))+'。');
}
export function inheritRole(r,receiver,source,steal=false){
  const role=source.role;
  change(receiver,role);
  const defaults=fresh();
  for(const key of ['used','twin','noble','owner','spirit','love','telepathy','cupid','hyde','matches','blessed','gifts','stock','enemy']){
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
const transformations={'光の使徒':'市民陣営','闇の化身':'人狼陣営','銀色の影':'other'};
function transform(r,deck,counts) {
  const reserved=new Set([...deck,...Object.keys(counts||{}).filter(id=>counts[id]>0)]);
  for(const p of r.players.filter(p=>Object.hasOwn(transformations,p.role))) {
    const group=transformations[p.role];
    const bound=r.players.length<=6?1:r.players.length<=11?2:r.players.length<=16?3:4;
    const needWolf=group==='人狼陣営' && r.players.filter(wolf).length<bound;
    const candidates=Object.keys(roles).filter(id=>{
      if([...overlays].some(sub=>(counts?.[sub]||0)>r.players.filter(o=>overlayEligible(o===p?id:o.role,sub)).length))return false;
      const wolvesAfter=r.players.filter(o=>wolfKinds.has(o===p?id:o.role)).length;
      const foxesAfter=r.players.filter(o=>foxKinds.has(o===p?id:o.role)).length;
      if(r.players.length-foxesAfter<=2*wolvesAfter)return false;
      if(conflictWith(id,reserved))return false;
      if(id==='人狼王' && Math.min(bound,r.players.filter(o=>wolf(o)||o.role==='闇の化身').length)<2)return false;
      if(reserved.has(id)||overlays.has(id)||Object.hasOwn(transformations,id)||['双子','ささやく双子','貴族','奴隷','呪われし者','プリンセス','偽占い師','偽女王'].includes(id))return false;
      if(dependencies[id] && !dependencies[id].some(k=>reserved.has(k)))return false;
      if(group==='other') return !['市民陣営','人狼陣営'].includes(faction(id));
      return faction(id)===group && (group!=='人狼陣営'||wolfKinds.has(id)===needWolf);
    });
    const before=p.role;
    p.role=pick(candidates) || (needWolf?'wolf':group==='市民陣営'?'citizen':group==='人狼陣営'?'traitor':'コウモリ男');
    reserved.add(p.role);p.fx.origin=before;
  }
}
export function initialize(r,deck,counts) {
  const dealt=shuffled(deck);
  r.players.forEach((p,i)=>{p.role=dealt[i];p.fx=fresh();p.notes=[];p.readings=[];});
  transform(r,deck,counts);
  for(const sub of overlays) {
    const pool=shuffled(r.players.filter(p=>overlayEligible(p.role,sub)));
    if(pool.length<(counts?.[sub]||0))throw Error('変化後の配役にサブ役職を割り当てられません。');
    const chosen=pool.slice(0,counts?.[sub]||0);
    for(const p of chosen)p.fx.subs.push(sub);
    if(sub==='恋人') for(let i=0;i<chosen.length;i+=2)pair(chosen[i],chosen[i+1]);
  }
  for(const p of r.players)if(p.fx.origin && !drunk(p))tell(p,nameOf(p.fx.origin)+'から'+nameOf(p.role)+'に変化しました。');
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
  if(p.fx.minion)lines.push('あなたは悪魔の眷属です。決着まで生き残り、悪魔陣営の勝利を目指してください。');
  if(has(p,'狐憑き'))lines.push('サブ役職：狐憑き');
  if(fox(p))for(const o of r.players.filter(o=>has(o,'狐憑き')))lines.push('狐憑き：'+o.name);
  if(p.role==='ジキルとハイド')lines.push('今の人格：'+(p.fx.hyde?'ハイド（人狼側）':'ジキル（市民側）'));
  if(p.fx.word)lines.push('今日のお題：'+p.fx.word+'。議論中の「村への発言」に含めて送信してください。');
  return lines;
}
function baseGroups(r,p) {
  if(!p.role||p.left||drunk(p)||!p.alive)return [];
  const g=[];
  if((wolf(p)&&p.role!=='一匹狼')||p.role==='ささやく狂人')g.push('wolves');
  if(parentFox(p)||p.role==='ささやく背教者')g.push('foxes');
  if(zombie(p)||p.role==='囁くゾンビ博士')g.push('zombies');
  if(p.role==='ささやく双子' && p.fx.twin && !suppressed(r,p))g.push('twins-'+Math.min(p.id,p.fx.twin));
  return g;
}
export function packMember(r,p) {
  return !['lobby','ended'].includes(r.phase) && p.alive && !p.left && !drunk(p) && wolf(p) && p.role!=='一匹狼';
}
export function groups(r,p) {
  if(p.left||drunk(p)||!p.alive)return [];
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
    const allowed=medium==='text'?r.moderation.afterlifeChat:r.moderation.afterlifeVoice;
    return r.phase==='night' && allowed?'afterlife':null;
  }
  const options=groups(r,p);return options.includes(p.fx.channel)?p.fx.channel:options[0]||null;
}
export function canHear(r,a,b,medium='voice'){
  if(a===b||b.left||!a.connected||!b.connected)return false;
  if(medium==='pack')return packMember(r,a) && packMember(r,b);
  const c=channel(r,a,medium);return !!c && (c==='village'||channel(r,b,medium)===c);
}
export const readRole = p=>['大狼','新種の人狼'].includes(p.role)?'citizen':p.role;
export function reading(p,exact,day){
  if(p.fx.disguiseDay===day)return p.fx.disguise==='wolf'?(exact?'人狼':'人狼です'):(exact?'市民':'人狼ではありません');
  if(exact)return nameOf(readRole(p));
  return ((wolf(p)&&!['大狼','新種の人狼'].includes(p.role))||['狼憑き','狼憑きの狩人','番犬'].includes(p.role))?'人狼です':'人狼ではありません';
}
export function mediumLine(p){
  const result=p.role==='大狼'?'大狼でした':p.role==='子狐'?'子狐でした':((wolf(p)&&p.role!=='新種の人狼')||p.role==='番犬')?'人狼でした':'人狼ではありませんでした';
  return p.name+' は'+result+'。'+(p.fx.minion?'悪魔の眷属でした。':'');
}
export function firstReadings(r) {
  for(const p of live(r).filter(p=>['seer','偽占い師','賢者','黒い占い師','妖術師','子狐'].includes(p.role) && enabled(r,p))){
    const exact=['賢者','妖術師'].includes(p.role);
    const eligible=live(r).filter(o=>o!==p && o.role!=='サイコ' && !parentFox(o) && !has(o,'狐憑き'));
    const o=pick(eligible.filter(o=>p.role==='妖術師' || reading(o,false,-1)==='人狼ではありません' && (!exact||!wolf(o))));
    let result='初日占い：対象となる人がいませんでした。';
    if(o)result=p.role==='子狐' && !pick([false,true])?'初日占い：占いは失敗しました。':
      '初日占い：'+o.name+' は'+(exact?nameOf(readRole(o))+'です':'人狼ではありません')+'。';
    giveReading(p,result);remember(r,p.name+'の'+result);
  }
}
