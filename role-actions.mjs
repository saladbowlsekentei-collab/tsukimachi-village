import {firstVictim} from './public/rules.js';
import {byId, drunk, enabled, firstWhiteApplies, known, live, livingOwner, packMember, revealScan, suppressed, wolf} from './role-world.mjs';

export const openingActions={
  '怪盗':['steal','盗む'], '番犬':['owner','飼い主にする'], '生霊':['spirit','取り憑く'],
  'キューピット':['couple','恋人にする',2], '悪女':['seduce','本命・手玉の順に選ぶ',2],
  '純愛者':['love','愛する人を選ぶ'], '激愛女':['love','愛する人を選ぶ'], 'テレパシスト':['tele','交信する'],
};
const nightActions={
  'seer':['scan','占う'],'偽占い師':['scan','占う'],'賢者':['scan','役職を占う'],'妖術師':['scan','妖術で調べる'],'子狐':['scan','占う'],'黒い占い師':['scan','占う'],
  'guard':['guard','護衛する'],'狼憑きの狩人':['guard','護衛する'],'饒舌な狩人':['guard','護衛する'],'迷惑な狩人':['guard','護衛する'],'二丁拳銃':['guard','護衛する'],
  '罠師':['trap','罠を置く'],'逃亡者':['escape','逃亡する'],'聖職者':['holy','護りを授ける',1],'暗殺者':['kill','暗殺する',1],
  '巫女':['shrine','自分を守る',1],'医者':['inject','注射する'],'イタコ':['deadRead','死者を調べる',1],'家政婦':['visit','訪問する'],
  '幸福の梟':['bless','祝福する'],'聖騎士':['knight','討伐する',1],'風来坊':['track','気配を探る'],
  '爆弾狂':['bomb','爆弾を置く',1],'九尾の狐':['foxAttack','襲撃する',1],'変異狐':['mutate','今夜だけ変異する'],
  '背徳の呪術師':['hex','呪いをかける'],'ゾンビ':['infect','感染させる'],'襲撃のゾンビ':['infect','感染させる'],
  'サンタ':['gift','贈る'],'復讐者':['enemy','仇敵を指名する',1],
};
// 使うかどうかを本人が決める能力。回数に限りがある物（一度きりの能力・魔女の薬・マッチ）と、
// 番犬の噛みつき・変異狐の変異・襲撃の見送りと貯蓄。「能力未使用の突然死」はこれらを数えない。
// ここに無い能力は、毎回選ぶ物として数える。
const optionalPowers=new Set(['edict','swap','convert','holy','kill','shrine','deadRead','knight','bomb','foxAttack','enemy',
  'mutate','poison','revive','medium','biteOwner','double','match','spare','stockAttack','greedy','pierce','sleep','zAttack']);
export const allMoves = r => [...r.moves.values()].flatMap(slots=>Object.values(slots));
export function actions(r,p){
  const result=[], alive=live(r), others=alive.filter(o=>o!==p), dead=r.players.filter(o=>!o.alive&&!o.left && !o.fx.departed);
  function add(id,label,pool=others,max=1,slot='main',min=max) {
    if(pool.length<min)return;
    // 魔法少女の占い・護衛・霊能は各一度きりなので、同じ名前の毎晩の能力と分ける。
    const optional=optionalPowers.has(id)||id==='publish'||(id==='bless' && p.fx.defaultSettings)||p.role==='魔法少女'||(id==='attack' && r.day===0);
    result.push({id,label,targets:pool.map(o=>o.id),min,max:Math.min(max,pool.length),slot,...(optional?{optional}:{})});
  }
  if(p.left)return result;
  if(r.phase==='judgment'){
    const item=r.pending.find(q=>q.actor===p.id);
    if(item){
      const labels={minion:'眷属を選ぶ',revenge:'道連れを選ぶ',proxy:'代わりに処刑する人を選ぶ'};
      const pool=item.type==='proxy'?others:item.type==='minion'?alive.filter(o=>!['medium','人狼王','女王'].includes(o.role)):alive;
      add(item.type,labels[item.type],pool);
    }
    return result;
  }
  if(!p.alive || !enabled(r,p))return result;
  const f=p.fx;
  if(r.phase==='night' && (r.day===0 || f.awaitingPartner) && openingActions[p.role]){
    const def=openingActions[p.role];
    add(def[0],def[1],p.role==='キューピット'?alive:others,def[2]||1);
    return result;
  }
  if(r.phase==='day'){
    if(['指導者','独裁者'].includes(p.role) && !f.used.edict)add('edict','正体を公開して処刑する');
    return result;
  }
  if(r.phase==='vote'){
    if(r.runoff.length)return result;
    if(['ギャンブラー','ギャンブル狂'].includes(p.role))add('bankVote','票を貯める',[],0);
    if(p.role==='狼少年')add('disguise','占い結果を人狼に変える',alive,1,'extra');
    if(p.role==='狼少女')add('disguise','占い結果を市民に変える',alive,1,'extra');
    if(p.role==='悪徳政治家' && !f.used.swap)add('swap','二人の得票を入れ替える',others,2);
    if(p.role==='誘惑の狼信者' && !f.used.convert)add('convert','狂人に誘う');
    if(p.role==='封魔の狼信者')add('seal','今夜の能力を封じる',others.filter(o=>!f.defaultSettings||!f.sealedTargets?.includes(o.id)));
    return result;
  }
  if(r.phase!=='night' || (f.sealed===r.day && !wolf(p)))return result;
  if(r.day===0 && ['逃亡者','暗殺者','聖騎士','魔女','魔法少女'].includes(p.role))return result;
  if(wolf(p)){
    if(r.day===0){
      add('attack','初日犠牲者を襲撃する',[firstVictim]);
    }else{
      if(r.sickNight===r.day)return result;
      const prey=others.filter(o=>!wolf(o)||o.role==='一匹狼' && p.role!=='一匹狼');
      add('attack','襲撃する',prey,1+(r.banked||0),'main',1);
      if(alive.some(o=>o.role==='能ある人狼' && !drunk(o)))add('spare','襲撃を見送る',[],0);
      if(alive.some(o=>o.role==='ギャンブル狼'))add('stockAttack','襲撃を貯める',[],0);
      if(p.role==='強欲な人狼'&&!f.used.greedy)add('greedy','もう一人襲撃する',prey,1,'extra');
      if(p.role==='一途な人狼'&&!f.used.pierce)add('pierce','命がけで襲撃する',prey);
    }
    if(p.role==='蘇る人狼'&&!f.used.sleep)add('sleep','仮死になる',[],0,'extra');
  }
  if(p.role==='新聞配達' && f.defaultSettings && !f.used.publish)add('publish','朝に新聞を配る',[],0);
  const def=nightActions[p.role];
  if(def && !(p.role==='幸福の梟' && f.defaultSettings && f.blessed.length) && !firstWhiteApplies(r,p) && (!def[2] || !f.used[def[0]])){
    const [id,label]=def;
    const pool=id==='shrine'||id==='mutate'?[]:id==='deadRead'?dead:id==='kill'?others.filter(o=>known(r,p,o)!=='女王'):
      ['inject','bomb'].includes(id)?alive:id==='bless'?others.filter(o=>!f.blessed.includes(o.id)):
      id==='gift'?others.filter(o=>!f.gifts.includes(o.id)):id==='infect'?others.filter(o=>!o.fx.infected&&!['ゾンビ','襲撃のゾンビ'].includes(o.role)):others;
    add(id,label,pool,['shrine','mutate'].includes(id)?0:1);
  }
  if(p.role==='魔女' && (f.used.potions||0)<2) {
    add('poison','毒薬を使う');
    const o=byId(r,r.executed);
    if(o&&!o.alive&&!o.left&&!f.used.revive)add('revive','処刑された人を蘇生する',[o]);
  }
  if(p.role==='魔法少女'){
    if(!f.used.scan || r.moves.get(p.id)?.main?.id==='scan')add('scan','占いを使う');
    if(!f.used.guard)add('guard','護衛を使う');
    if(!f.used.medium && r.executed)add('medium','霊能を使う',[],0);
  }
  if(p.role==='番犬'){
    const owner=livingOwner(r,p);
    if(owner)add('biteOwner','飼い主を噛む',[owner]);
  }
  if(p.role==='二丁拳銃' && !f.used.double)add('double','二人を護衛する',others,2);
  if(p.role==='マッチ売り' && f.matches>0)add('match','マッチを使う',others,f.matches,'main',1);
  if(p.role==='襲撃のゾンビ' && !f.used.zAttack)add('zAttack','追加で襲撃する',others,1,'extra');
  return result;
}
export function selectableActions(r,p) {
  const options=actions(r,p);
  return r.phase==='night' && r.moves.get(p.id)?.main?.id==='scan' ? options.filter(a=>a.slot!=='main') : options;
}
export function setMove(r,p,id,ids) {
  const option=selectableActions(r,p).find(o=>o.id===id);
  if(!option||!Array.isArray(ids)||ids.length<option.min||ids.length>option.max||new Set(ids).size!==ids.length||ids.some(n=>!option.targets.includes(n)))throw Error('この役職・進行ではその行動を選べません。');
  const slots=r.moves.get(p.id)||{};
  slots[option.slot]={actor:p.id,id,ids:[...ids]};
  r.moves.set(p.id,slots);
  if(id==='scan'){
    revealScan(r,p,byId(r,ids[0]));
    if(p.role==='魔法少女')p.fx.used.scan=true;
  }
  return slots[option.slot];
}
export function owesPower(r,p,options) {
  if(!r.moderation.powerTimeout || !p.alive)return false;
  const slots=r.moves.get(p.id);
  const due=options.filter(a=>!a.optional && !slots?.[a.slot]);
  // 仮死は襲撃を休む選択。追加襲撃だけでは通常の襲撃・感染を選んだことにはならない。
  if(!due.length || slots?.extra?.id==='sleep')return false;
  // 貯票・封印のように投票の代わりに使う能力は、有効な投票でも行動済み。変装は投票と別に選ぶ。
  if(r.phase==='vote' && due.every(a=>a.slot==='main') && byId(r,r.choices.get(p.id))?.alive)return false;
  if(r.phase==='night' && packMember(r,p)){
    return !r.players.some(other=>{
      const move=r.moves.get(other.id)?.main;
      return packMember(r,other) && ['attack','pierce'].includes(move?.id) && move.ids.every(id=>byId(r,id)?.alive);
    });
  }
  return true;
}
export function readyVote(r,p){
  if(r.moderation.powerTimeout && owesPower(r,p,actions(r,p)))return false;
  return r.choices.has(p.id)||!!r.moves.get(p.id)?.main || !r.players.some(o=>o.alive&&o!==p&&(!r.runoff.length||r.runoff.includes(o.id)));
}
export const ballot = (r,p) => !p.left && (p.alive || (p.fx.graveVote && !drunk(p) && !r.elderLost));
export function votePower(r,p) {
  const natural=p.role==='市長' && !suppressed(r,p)?2:1;
  const boosted=p.fx.blessDay===r.day?(hasPlague(p)?3:2):0;
  const stock=r.runoff.length?0:(p.fx.stock||0);
  return Math.max(boosted,Math.max(0,natural+stock-(hasPlague(p)?1:0)));
}
const hasPlague=p=>p.fx.subs.includes('疫病神');
