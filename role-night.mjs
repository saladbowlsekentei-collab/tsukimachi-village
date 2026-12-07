import {firstVictim} from './public/rules.js';
import {allMoves,actions,openingActions} from './role-actions.mjs';
import {postVillageChat,announce,giveReading,byId,change,cityMember,devotedTo,drunk,enabled,fox,has,inheritRole,live,livingOwner,mediumLine,nameOf,note,pair,parentFox,pick,remember,reportScan,selfRole,shuffled,suppressed,tell,wolf,zombie} from './role-world.mjs';
import {die,expireUnused,settle} from './role-outcomes.mjs';

function morningNotice(r,now,text,day=r.day) {
  note(r,text);
  const event=announce(r,text,day,null,'morning');
  postVillageChat(r,{id:null,name:'朝のお知らせ'},now,text,{day:event.day,kind:'morning'});
}

function announceNightOutcome(r,fallen,guardSave) {
  const peace='昨夜の犠牲者はいませんでした。';
  if(fallen.length){
    const bitten=fallen.filter(p=>p.fx.cause==='人狼の襲撃').map(p=>p.name);
    const other=fallen.filter(p=>p.fx.cause!=='人狼の襲撃').map(p=>p.name);
    const lines=[];
    if(bitten.length)lines.push('人狼の襲撃で死亡：'+bitten.join('、'));
    if(other.length)lines.push('夜の脱落者：'+other.join('、'));
    note(r,fallen.map(p=>p.name).join('、')+' が夜に倒れました。');
    announce(r,lines.join(' ／ '),r.day+1,null,'nightLoss',{bitten,other});
  }else{
    const text=guardSave ? guardSave+'が人狼の襲撃を防ぎました。'+peace : peace;
    note(r,text);
    announce(r,text,r.day+1,null,guardSave?'guardSave':null);
  }
}
function assignPartner(r,p,ability,ids) {
  const [a,b]=ids.map(id=>byId(r,id));
  switch(ability){
    case 'couple':pair(a,b);p.fx.cupid=[a.id,b.id];tell(p,'恋人にした二人：'+a.name+'、'+b.name);break;
    case 'seduce':pair(p,a);b.fx.fakeLover=p.id;tell(p,'本命：'+a.name+'　手玉：'+b.name);break;
    case 'tele':p.fx.telepathy=a.id;tell(p,'交信相手：'+a.name);break;
    case 'love':p.fx.love=a.id;tell(p,'愛する人：'+a.name);break;
    case 'owner':p.fx.owner=a.id;tell(p,'飼い主：'+a.name);break;
    case 'spirit':p.fx.spirit=a.id;tell(p,'取り憑いた相手：'+a.name);break;
  }
  return ability==='owner' && a.role==='サイコ';
}
// 仲間の正体や秘密の会話を知る本役職。人狼・妖狐・ゾンビ本体とサブ役職は別に判定する。
const exposedByTheft=new Set(['ささやく双子','狂信者','ささやく狂人','背信者','背徳者','ささやく背教者','背徳の呪術師',
  'ゾンビマニア','囁くゾンビ博士','赤鼻のトナカイ','ねずみ娘','キューピット','悪女','テレパシスト']);
function resolveThefts(r,steals){
  const originalRoles=new Map();
  for(const m of shuffled(steals)){
    const p=byId(r,m.actor),o=byId(r,m.ids[0]),stolen=o.role;
    tell(p,'盗む相手：'+o.name+'。');
    if(stolen==='怪盗'||originalRoles.has(o.id)){
      tell(p,'役職を盗めませんでした。');continue;
    }
    originalRoles.set(p.id,p.role);
    originalRoles.set(o.id,stolen);
    const shown=selfRole(o);
    inheritRole(r,p,o,true);
    if(wolf(o)||fox(o)||zombie(o)||exposedByTheft.has(stolen)||o.fx.partners.length||o.fx.fakeLover||has(o,'狐憑き'))die(r,o,'盗難',true);
    else {o.role='citizen';o.fx.stolenMask=shown;}
  }
  return originalRoles;
}
// Departure happens at dawn, including the dawn on which another faction wins.
export function depart(r){
  for(const santa of live(r).filter(p=>p.role==='サンタ')){
    if(!live(r).every(o=>o===santa||santa.fx.gifts.includes(o.id)))continue;
    const departing=live(r).filter(o=>o===santa||o.role==='赤鼻のトナカイ');
    for(const o of departing){
      o.fx.departed=true;o.alive=false;o.fx.cause='退去';note(r,o.name+' が仕事を終えて退去しました。');
      announce(r,o.name+' が仕事を終えて退去しました。',r.day+1,null,'departure');
      remember(r,o.name+' が退去');
    }
    for(const o of departing)for(const id of o.fx.partners)die(r,byId(r,id),'後追い');
  }
  settle(r);
}
export function wakeAtNight(r){
  // 初夜を一晩目として三晩目に目覚め、その夜から本役職の行動を選ぶ。
  if(r.day<2)return;
  for(const p of live(r).filter(drunk)){
    p.fx.sober=true;
    tell(p,'酔いが覚めました。役職を確認してください。');
    if(openingActions[p.role] && p.role!=='怪盗')p.fx.awaitingPartner=true;
  }
}
export function morning(r,now) {
  for(const p of live(r)){
    if(p.role==='ジキルとハイド' && r.day>1)p.fx.hyde=!p.fx.hyde;
    if(['饒舌な人狼','饒舌な狩人','饒舌な妖狐'].includes(p.role)&&enabled(r,p)){
      p.fx.word=pick(['月','時計','森','朝食','手紙','昨日','雲','窓','足音','約束','花','天気']);p.fx.spoken=false;
    }else delete p.fx.word;
  }
  announceServices(r,now,r.day);
}
export function announceServices(r,now,day){
  const present=live(r).filter(p=>enabled(r,p));
  if(!r.elderLost)for(const role of r.lostServices){
    if(!present.some(p=>p.role===role))morningNotice(r,now,role==='baker'?'今日はパンが届きませんでした。':'今日は新聞が届きませんでした。',day);
  }
  r.lostServices.clear();
  if(present.some(p=>p.role==='baker'))morningNotice(r,now,'パンが焼けました。',day);
  if(present.some(p=>p.role==='新種の人狼'))morningNotice(r,now,'新種の人狼の気配があります。',day);
  if(present.filter(p=>p.role==='チキン').length>=2)morningNotice(r,now,'チキンの鳴き声が響きました。',day);
}
export function night(r,missed=[]){
  const atStart=live(r);
  const moves=allMoves(r).filter(m=>{
    const p=byId(r,m.actor);
    return p?.alive && actions(r,p).some(a=>a.id===m.id && m.ids.every(n=>a.targets.includes(n)));
  });
  // 全員が同じ夜に入力する。相手が必要な初夜役は、未指定なら従来どおり抽選する。
  for(const p of atStart){
    if((r.day!==0 && !p.fx.awaitingPartner) || !openingActions[p.role] || missed.includes(p) || moves.some(m=>m.actor===p.id))continue;
    const option=actions(r,p)[0];
    if(option)moves.push({actor:p.id,id:option.id,ids:shuffled(option.targets).slice(0,option.min)});
  }
  if(r.day===0)for(const p of atStart){
    if(p.fx.firstScan && byId(r,p.fx.firstScan)?.alive)moves.push({actor:p.id,id:'scan',ids:[p.fx.firstScan]});
  }
  const of=id=>moves.filter(m=>m.id===id), actor=m=>byId(r,m.actor), target=m=>byId(r,m.ids[0]);
  for(const p of atStart){
    if(!['seer','偽占い師','賢者','妖術師','子狐','黒い占い師'].includes(p.role) || !actions(r,p).some(a=>a.id==='scan'))continue;
    if(r.moves.get(p.id)?.main?.id!=='scan'){
      reportScan(r,p,'対象が未選択のため、判定はありません。',{record:false});
    }
  }
  const protections=new Map(), traps=new Map(), blocked=new Set(), deaths=[], sleeping=[];
  function protect(id,ability){
    if(!protections.has(id))protections.set(id,new Set());
    protections.get(id).add(ability);
  }
  const dueTonight=atStart.filter(p=>p.fx.ironDue===r.day);
  for(const p of dueTonight)delete p.fx.ironDue;
  const kill=(p,cause,force=false,sacrifice)=>{if(p)deaths.push([p,cause,force,sacrifice]);};
  const partnerMoves=moves.filter(m=>m.id!=='steal' && openingActions[actor(m).role]?.[0]===m.id);
  for(const m of partnerMoves){
    if(assignPartner(r,actor(m),m.id,m.ids))kill(actor(m),'夜の反撃');
    delete actor(m).fx.awaitingPartner;
  }
  const wolves=atStart.filter(wolf);
  const used=(m,id=m.id)=>{actor(m).fx.used[id]=true;};
  for(const m of moves){
    const p=actor(m),o=target(m);
    switch(m.id){
      case 'holy':used(m);o.fx.holy=true;break;
      case 'shrine':used(m);p.fx.shrineThrough=r.day+1;break;
      case 'mutate':p.fx.mutated=r.day;break;
      case 'hex':p.fx.hexDay=r.day;o.fx.hexDay=r.day;break;
      case 'trap':traps.set(o.id,p);break;
      case 'match':p.fx.matches-=m.ids.length;for(const id of m.ids)blocked.add(id);if(!p.fx.matches)kill(p,'マッチ切れ');break;
      case 'bless':p.fx.blessed.push(o.id);o.fx.blessDay=r.day+1;break;
      case 'publish':used(m);p.fx.publishedDay=r.day;break;
      case 'enemy':used(m);p.fx.enemy=o.id;tell(p,'仇敵：'+o.name+'。');break;
      case 'gift':p.fx.gifts.push(o.id);tell(o,'サンタから贈り物が届きました。');break;
      case 'infect':o.fx.infected=true;break;
    }
  }
  const bombs=of('bomb');for(const m of bombs)used(m);
  const touching=m=>!['attack','pierce','greedy','spare','stockAttack','sleep','zAttack','foxAttack','shrine','mutate','deadRead','revive','medium'].includes(m.id);
  const loved=new Set(atStart.filter(p=>r.day>0 && p.role==='激愛女').map(p=>p.fx.love));
  const triggered=new Set(), stopped=new Set(), psychoVisits=[];
  const survivesPsycho=p=>p.fx.holy&&!r.elderLost&&r.curseDay!==r.day || p.fx.shrineThrough>r.day ||
    devotedTo(atStart,p);
  const touch=(p,o,move,packHit=false)=>{
    const armed=bombs.filter(b=>b!==move && target(b)===o);
    for(const bomb of armed)triggered.add(bomb);
    const psycho=o.role==='サイコ' && move?.id!=='biteOwner' && move?.id!=='steal';
    if(!psycho && !loved.has(o.id) && !armed.length)return true;
    const victim=packHit?pick(wolves):p;
    kill(victim,'夜の反撃');
    if(psycho)psychoVisits.push({actor:o.id,id:'psycho',ids:[victim.id]});
    return !packHit && psycho && survivesPsycho(p) && !loved.has(o.id) && !armed.length;
  };
  const visits=moves.filter(m=>touching(m) && !partnerMoves.includes(m));
  const guards=of('guard').concat(of('double'));
  const patrols=new Map();
  for(const m of guards){
    const p=actor(m);
    if(m.id==='double'||p.role==='魔法少女')used(m);
    p.fx.guarded=m.ids[0];
    giveReading(r,p,nameOf(p.role)+'の護衛記録','護衛先：'+m.ids.map(id=>byId(r,id).name).join('、')+'。');
    const trapped=m.ids.filter(id=>traps.has(id));
    if(trapped.length){
      kill(p,'罠');
      for(const id of trapped){
        traps.get(id).fx.failedTrap=r.day;
        remember(r,'護衛失敗（罠）：'+p.name+' → '+byId(r,id).name);
      }
      continue;
    }
    for(const id of m.ids) {
      remember(r,'護衛：'+p.name+' → '+byId(r,id).name);
      protect(id,nameOf(p.role)+'の護衛');
      if(!patrols.has(id) || p.role==='guard')patrols.set(id,p.role==='guard'?'狩人の護衛':'護衛');
    }
  }
  const injections=new Map();
  for(const m of of('inject')){const id=target(m).id;injections.set(id,(injections.get(id)||0)+1);protect(id,'医者の注射');remember(r,'注射で護衛：'+actor(m).name+' → '+target(m).name);}
  for(const [id,n] of injections){const o=byId(r,id);if(n>1||o.fx.lastInjection===r.day-1)kill(o,'注射');o.fx.lastInjection=r.day;}
  for(const p of atStart.filter(p=>p.role==='迷惑な狩人' && !guards.some(m=>m.actor===p.id)))delete p.fx.guarded;
  for(const p of atStart.filter(p=>p.role==='番犬' && enabled(r,p))){
    const owner=livingOwner(r,p);
    if(!owner)continue;
    protect(owner.id,'番犬の護衛');remember(r,'番犬の護衛：'+p.name+' → '+owner.name);
  }
  for(const m of visits)for(const id of m.ids){
    if(!touch(actor(m),byId(r,id),m))stopped.add(m);
  }
  const escape=of('escape'), spies=of('visit');
  for(const p of atStart.filter(p=>p.role==='逃亡者' && p.fx.defaultSettings && actions(r,p).some(a=>a.id==='escape'))){
    if(!escape.some(m=>m.actor===p.id))kill(p,'逃亡せず');
  }
  for(const m of [...escape,...spies])if(wolf(target(m)))kill(actor(m),'訪問先の人狼');
  for(const m of moves) {
    const p=actor(m),o=target(m);
    switch(m.id){
      case 'scan': {
        if(!['偽占い師','子狐','妖術師'].includes(p.role) && ((parentFox(o) && o.fx.mutated!==r.day)||o.fx.hexDay===r.day||has(o,'狐憑き')))kill(o,'呪殺');
        break;
      }
      case 'deadRead':used(m);giveReading(r,p,'イタコが調べた死者の役職',o.name+' は'+nameOf(o.role)+'です。');break;
      case 'medium':{const result=r.day+'日目の霊能：'+mediumLine(byId(r,r.executed));used(m);giveReading(r,p,'魔法少女の霊能結果',result);remember(r,p.name+'（魔法少女）の霊能結果　'+result);break;}
      case 'track':{
        const own=moves.filter(a=>a.actor===o.id);
        const acted=wolf(o)?r.sickNight!==r.day && !own.some(a=>['spare','stockAttack','sleep'].includes(a.id)):
          (o.role==='medium' && enabled(r,o)) || own.some(a=>!['mutate','shrine','steal','couple','seduce','medium'].includes(a.id) && actor(a).role!=='魔法少女');
        giveReading(r,p,'風来坊が探った相手の行動',o.name+(acted?' は今夜能力を使いました。':' は今夜行動しませんでした。'));break;
      }
      case 'kill':case 'knight':case 'poison':case 'biteOwner':{
        if(m.id==='poison')p.fx.used.potions=(p.fx.used.potions||0)+1;else used(m);
        if(m.id==='knight' && cityMember(o))kill(p,'誓約');
        else if(!stopped.has(m))kill(o,{kill:'暗殺',knight:'聖騎士',poison:'毒薬',biteOwner:'番犬'}[m.id]);
        break;
      }
      case 'revive':p.fx.used.potions=(p.fx.used.potions||0)+1;used(m);if(o.fx.awake || o.alive)break;o.alive=true;delete o.fx.cause;delete o.fx.graveVote;note(r,o.name+' が蘇生しました。');announce(r,o.name+' が蘇生しました。',r.day+1,null,'revival');remember(r,p.name+' が '+o.name+' を蘇生');break;
      case 'sleep':used(m);sleeping.push([p]);break;
    }
  }
  const nominations=moves.filter(m=>['attack','pierce'].includes(m.id) && !of('sleep').some(s=>s.actor===m.actor));
  const pack=r.day===0?[]:nominations.filter(m=>m.id==='pierce'||!blocked.has(m.actor)||actor(m).role==='窮地の人狼'&&wolves.length===1);
  const skipped=wolves.length && wolves.every(p=>moves.some(m=>m.actor===p.id && m.id==='stockAttack'));
  const strikes=[];
  if(skipped)r.banked=Math.min(2,(r.banked||0)+1);
  else if(pack.length){
    const nominated=[...new Set(pack.flatMap(m=>m.ids))];
    const options=shuffled(nominated).slice(0,1+(r.banked||0));r.banked=0;
    for(const id of options){
      const votes=pack.filter(m=>m.ids.includes(id));
      const piercing=votes.filter(m=>m.id==='pierce');
      const m=pick(piercing.length?piercing:votes);
      strikes.push([actor(m),byId(r,id),'人狼の襲撃',m.id==='pierce']);
      if(m.id==='pierce')used(m);
    }
  }
  const allDrunk=wolves.length>0 && wolves.every(drunk);
  // 噛み先が一つも入らなかった夜は抽選で襲う。全員の見送り・貯蓄、病人の夜は襲撃なし。
  // 見送りや仮死を選んだ狼、マッチで止められた狼、時間切れで脱落する狼は襲撃役にならない。
  if(r.day>0 && !nominations.length && !skipped && r.sickNight!==r.day){
    const resting=p=>moves.some(m=>m.actor===p.id && ['spare','sleep'].includes(m.id));
    const available=wolves.filter(p=>(allDrunk || !drunk(p)) && (!blocked.has(p.id)||p.role==='窮地の人狼'&&wolves.length===1) && !resting(p) && !missed.includes(p));
    const hunter=pick(available);
    if(hunter){
      for(const prey of shuffled(atStart.filter(p=>!wolf(p))).slice(0,1+(r.banked||0)))strikes.push([hunter,prey,'人狼の襲撃',false]);
      r.banked=0;
    }
  }
  for(const m of moves.filter(m=>['greedy','foxAttack','zAttack'].includes(m.id))){
    used(m);if(m.id==='greedy' && blocked.has(m.actor))continue;
    strikes.push([actor(m),target(m),m.id==='greedy'?'人狼の襲撃':m.id==='foxAttack'?'狐の襲撃':'ゾンビの襲撃',false]);
  }
  const packTargets=new Set(), attackVisits=[], endured=new Set(), attackedHunters=new Set();
  let guardSave=null;
  if(r.day===0){
    remember(r,'人狼の襲撃：'+firstVictim.name);
    for(const w of wolves.filter(w=>w.role==='賢狼' && !drunk(w)))giveReading(r,w,'賢狼が調べた襲撃先の役職','襲撃先 '+firstVictim.name+' は市民です。');
  }else if(!strikes.some(([, ,cause])=>cause==='人狼の襲撃'))remember(r,'人狼の襲撃なし');
  for(const [attacker,intended,cause,sacrifice] of strikes){
    const packHit=cause==='人狼の襲撃',pierce=sacrifice || (attacker.role==='窮地の人狼' && wolves.length===1);
    if(packHit && packTargets.has(intended.id))continue;
    if(packHit)packTargets.add(intended.id);
    attackVisits.push({actor:attacker.id,id:packHit?'attack':cause==='狐の襲撃'?'foxAttack':'zAttack',ids:[intended.id]});
    remember(r,cause+'：'+attacker.name+' → '+intended.name);
    if(packHit)for(const w of wolves.filter(w=>w.role==='賢狼' && !drunk(w)))giveReading(r,w,'賢狼が調べた襲撃先の役職','襲撃先 '+intended.name+' は'+nameOf(intended.role)+'です。');
    if(packHit && intended.role==='一匹狼')continue;
    if(intended.role==='チキン' && !suppressed(r,intended)){
      for(const bomb of bombs)if(target(bomb)===intended)triggered.add(bomb);
      kill(intended,cause,true);continue;
    }
    if(!touch(attacker,intended,null,packHit))continue;
    const o=intended;
    const trap=traps.get(o.id),escaping=escape.some(m=>m.actor===o.id);
    const defenses=[...(protections.get(o.id)||[])];
    if(trap && trap.fx.failedTrap!==r.day)defenses.push('罠師の罠');
    const guarded=defenses.length>0;
    const resistant=packHit && parentFox(o) && o.fx.mutated!==r.day;
    const holy=o.fx.holy && !r.elderLost && r.curseDay!==r.day;
    const holyShield=holy || o.fx.shrineThrough>r.day;
    const delayed=o.role==='鉄の女' && !suppressed(r,o);
    const elder=o.role==='長老' && !suppressed(r,o) && !o.fx.used.endure;
    const servant=atStart.find(p=>(p.role==='奴隷' && p.fx.noble===o.id && !suppressed(r,p))||
      (p.role==='赤鼻のトナカイ'&&o.role==='サンタ')||(p.role==='囁くゾンビ博士'&&zombie(o)));
    const lover=devotedTo(atStart,o);
    const cursed=packHit && o.role==='呪われし者' && !suppressed(r,o);
    if(lover && !escaping && !cursed && (pierce || !resistant && !delayed && !elder)){
      kill(servant && devotedTo(atStart,servant) || servant || lover,'身代わり',true);continue;
    }
    const protectedTarget=guarded||escaping||resistant||elder;
    if(protectedTarget && !pierce){
      if(guarded){
        remember(r,defenses.join('と')+'で襲撃を阻止：'+o.name);
        if(packHit && !escaping && !resistant && !elder && !delayed && !cursed)
          guardSave=guardSave || (!holyShield && patrols.get(o.id)) || '護衛';
        if(holy)delete o.fx.holy;
      }
      if(!guarded&&!escaping&&elder)endured.add(o);
      if(trap && trap.fx.failedTrap!==r.day)kill(packHit?pick(wolves):attacker,'罠');
      continue;
    }
    if(servant){kill(devotedTo(atStart,servant)||servant,'身代わり',true);continue;}
    if(cursed){change(o,'wolf');continue;}
    if(delayed && !pierce){o.fx.ironDue??=r.day+1;continue;}
    const cost=sacrifice && (protectedTarget||holyShield||delayed)?attacker:null;
    if(packHit&&o.role==='赤ずきん'&&enabled(r,o)&&!o.fx.used.hood){sleeping.push([o,cost]);continue;}
    if(o.role==='迷惑な狩人' && byId(r,o.fx.guarded)?.role==='サイコ')attackedHunters.add(o.id);
    kill(o,cause,pierce,cost);
  }
  for(const p of atStart.filter(p=>r.day>0 && p.role==='神父' && enabled(r,p))){
    const visitors=new Set([...visits,...partnerMoves,...attackVisits].filter(m=>m.actor!==p.id && m.ids.includes(p.id) && !wolf(actor(m))).map(m=>actor(m)));
    for(const o of visitors)giveReading(r,p,'神父を訪れた人の役職',o.name+' は'+nameOf(o.role==='偽占い師'?'seer':o.role)+'です。');
  }
  // 同じ夜に集中した通常の襲撃は、長老にとって一度の襲撃になる。
  for(const elder of endured)elder.fx.used.endure=true;
  for(const m of bombs)if(!triggered.has(m))kill(actor(m),'爆弾');
  // 配られた役職でこの晩の行動を終えてから盗む。盗んだ役職で二度目の夜行動は行わない。
  const beforeTheft=resolveThefts(r,of('steal').filter(m=>!stopped.has(m)));
  const nightRole=p=>beforeTheft.get(p.id)??p.role;
  expireUnused(r,missed);
  for(const p of dueTonight)kill(p,'遅延した襲撃');
  for(const [p,cause,forced,sacrifice] of deaths){
    const shield=cause==='人狼の襲撃'?()=>{guardSave??='護衛';}:undefined;
    if(die(r,p,cause,forced,shield) && sacrifice)die(r,sacrifice,'命がけ');
  }
  for(const [p,sacrifice] of sleeping){
    if(!die(r,p,'仮死',true))continue;
    if(p.role==='赤ずきん'){p.fx.used.hood=true;p.fx.hoodSleeping=true;}
    else p.fx.reviveDay=r.day+2;
    if(sacrifice)die(r,sacrifice,'命がけ');
  }
  for(const m of escape)if(!target(m).alive && ['人狼の襲撃','狐の襲撃','ゾンビの襲撃'].includes(target(m).fx.cause))die(r,actor(m),'巻き添え');
  for(const m of spies)if(!target(m).alive && target(m).fx.cause==='人狼の襲撃')giveReading(r,actor(m),'家政婦の目撃情報','人狼を目撃：'+pick(wolves).name+'。');
  settle(r,wolves,attackedHunters);
  // Keep only the roles that acted tonight, including roles stolen during the first night.
  const witnesses=live(r).filter(p=>enabled(r,p));
  const report=r.dawnReport={
    guardSave, detectives:witnesses.filter(p=>nightRole(p)==='名探偵').map(p=>p.id),
    publishers:witnesses.filter(p=>nightRole(p)==='新聞配達' && (!p.fx.defaultSettings||p.fx.publishedDay===r.day)).map(p=>p.id),
    songs:[], revivedLosses:[], prepared:false,
  };
  for(const p of live(r).filter(p=>r.day>0 && nightRole(p)==='詩人' && enabled(r,p))){
    const performed=moves.filter(m=>m.ids.length && !['attack','pierce','greedy','foxAttack','zAttack'].includes(m.id));
    const song=pick(performed.concat(attackVisits,psychoVisits.filter(m=>target(m).fx.cause==='夜の反撃' && target(m).fx.deathDay===r.day)).filter(m=>
      !['kill','poison','knight','foxAttack','zAttack'].includes(m.id) || !target(m).alive));
    if(song){
      const role=nightRole(actor(song));
      const names=song.ids.map(id=>byId(r,id).name).join('、');
      report.songs.push({poet:p.id,text:'詩人の歌：'+nameOf(role==='偽占い師'?'seer':role)+' が '+names+(song.id==='psycho'?' を倒しました。':' を訪れました。')});
    }
  }
}

// Death choices finish before dawn. A revived player must still appear in that night's report.
export function prepareDawn(r){
  r.dawnReport.prepared=true;
  for(const p of r.players.filter(p=>!p.alive && !p.left && p.fx.cause==='仮死' && (p.fx.hoodWake||p.fx.reviveDay===r.day+1))){
    if(p.fx.deathDay===r.day)r.dawnReport.revivedLosses.push({id:p.id,name:p.name,role:p.role,fx:{cause:'仮死'}});
    p.alive=true;delete p.fx.hoodSleeping;delete p.fx.hoodWake;delete p.fx.reviveDay;delete p.fx.cause;note(r,p.name+' が戻ってきました。');
    announce(r,p.name+' が戻ってきました。',r.day+1,null,'revival');
    remember(r,p.name+' が復活');
  }
  depart(r);
}

export function completeNightReport(r,now){
  const report=r.dawnReport;
  const losses=new Map(report.revivedLosses.map(p=>[p.id,p]));
  for(const p of r.players){
    if(!p.alive && p.fx.cause!=='退出' && p.fx.deathPhase==='night' && p.fx.deathDay===r.day && !p.fx.departed)losses.set(p.id,p);
  }
  const fallen=[...losses.values()];
  if(r.day===0)fallen.unshift({...firstVictim,role:'citizen',fx:{cause:'人狼の襲撃'}});
  const leftTonight=r.players.some(p=>p.left && p.fx.deathPhase==='night' && p.fx.deathDay===r.day);
  announceNightOutcome(r,fallen,leftTonight?null:report.guardSave);
  const canReport=id=>{const p=byId(r,id);return p.alive && !p.left && enabled(r,p);};
  for(const id of report.detectives.filter(canReport)){
    for(const o of fallen)giveReading(r,byId(r,id),'名探偵の捜査結果',o.name+' は'+nameOf(o.role)+'です。',r.day+1);
  }
  if(report.publishers.some(canReport)){
    const causes=fallen.map(o=>o.name+'（'+(o.fx.cause==='仮死'?'夜の脱落':o.fx.cause)+'）');
    morningNotice(r,now,'新聞：'+(causes.join('、')||'昨夜の犠牲者はいませんでした。'),r.day+1);
  }
  for(const {poet,text} of report.songs)if(canReport(poet))morningNotice(r,now,text,r.day+1);
  r.dawnReport=null;
}
