import {allMoves,actions} from './role-actions.mjs';
import {byId,change,enabled,fox,has,inheritRole,live,mediumLine,nameOf,note,pair,parentFox,pick,reading,remember,shuffled,team,tell,wolf,zombie} from './role-world.mjs';
import {die,settle} from './role-outcomes.mjs';

export function opening(r){
  const initial=new Map(r.players.map(p=>[p.id,p.role]));
  const thieves=[];
  for(const p of r.players){
    const opt=actions(r,p)[0]; if(!opt)continue;
    const chosen=r.moves.get(p.id)?.main;
    const ids=chosen?.ids.every(id=>opt.targets.includes(id))?chosen.ids:shuffled(opt.targets).slice(0,opt.min);
    const [a,b]=ids.map(id=>byId(r,id));
    if(!a)continue;
    switch(opt.id){
      case 'couple':pair(a,b);p.fx.cupid=[a.id,b.id];break;
      case 'seduce':pair(p,a);b.fx.fakeLover=p.id;break;
      case 'tele':p.fx.telepathy=a.id;break;
      case 'love':p.fx.love=a.id;break;
      case 'owner':p.fx.owner=a.id;break;
      case 'spirit':p.fx.spirit=a.id;break;
      case 'steal':thieves.push([p,a]);break;
    }
    tell(p,'最初の夜に選んだ人：'+ids.map(id=>byId(r,id).name).join('、')+'。');
  }
  const robbed=new Set();
  for(const [p,o] of shuffled(thieves)){
    const stolen=initial.get(o.id);
    if(stolen==='怪盗'||robbed.has(o.id))continue;
    robbed.add(o.id);
    inheritRole(r,p,o,true);
    if(o.fx.partners.length||has(o,'狐憑き')||wolf(o)||fox(o)||zombie(o)||['ささやく双子','狂信者','ささやく狂人','背信者','背徳者','ささやく背教者','背徳の呪術師','ゾンビマニア','囁くゾンビ博士','赤鼻のトナカイ','ねずみ娘','キューピット','悪女','テレパシスト'].includes(stolen))die(r,o,'盗難');
    else {o.role='citizen';o.fx.stolenMask=stolen;}
  }
  settle(r);
}
// Departure happens at dawn, including the dawn on which another faction wins.
export function depart(r){
  for(const santa of live(r).filter(p=>p.role==='サンタ')){
    if(!live(r).every(o=>o===santa||santa.fx.gifts.includes(o.id)))continue;
    const departing=live(r).filter(o=>o===santa||o.role==='赤鼻のトナカイ');
    for(const o of departing){
      o.fx.departed=true;o.alive=false;o.fx.cause='退去';note(r,o.name+' が仕事を終えて退去しました。');
      remember(r,o.name+' が退去');
    }
    for(const o of departing)for(const id of o.fx.partners)die(r,byId(r,id),'後追い');
  }
  settle(r);
}
export function morning(r) {
  for(const p of live(r)){
    if(has(p,'酔っぱらい') && r.day>=3 && !p.fx.sober){p.fx.sober=true;tell(p,'酔いが覚めました。役職を確認してください。');}
    if(p.role==='ジキルとハイド' && r.day>1)p.fx.hyde=!p.fx.hyde;
    if(['饒舌な人狼','饒舌な狩人','饒舌な妖狐'].includes(p.role)&&enabled(r,p)){
      p.fx.word=pick(['月','時計','森','朝食','手紙','昨日','雲','窓','足音','約束','花','天気']);p.fx.spoken=false;
    }else delete p.fx.word;
  }
  const present=live(r).filter(p=>enabled(r,p));
  if(present.some(p=>p.role==='baker'))note(r,'村に焼きたてのパンが届きました。');
  if(present.some(p=>p.role==='新種の人狼'))note(r,'新種の人狼の気配があります。');
  if(present.filter(p=>p.role==='チキン').length>=2)note(r,'チキンの鳴き声が響きました。');
}
export function night(r){
  const atStart=live(r);
  const moves=allMoves(r).filter(m=>{
    const p=byId(r,m.actor);
    return p?.alive && actions(r,p).some(a=>a.id===m.id && m.ids.every(n=>a.targets.includes(n)));
  });
  const of=id=>moves.filter(m=>m.id===id), actor=m=>byId(r,m.actor), target=m=>byId(r,m.ids[0]);
  const protectedIds=new Set(), traps=new Map(), blocked=new Set(), deaths=[];
  const kill=(p,cause,force=false)=>{if(p)deaths.push([p,cause,force]);};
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
      case 'enemy':used(m);p.fx.enemy=o.id;break;
      case 'gift':p.fx.gifts.push(o.id);tell(o,'サンタから贈り物が届きました。');break;
      case 'infect':o.fx.infected=true;break;
    }
  }
  const bombs=of('bomb');for(const m of bombs)used(m);
  const touching=m=>!['attack','pierce','greedy','spare','stockAttack','sleep','zAttack','foxAttack','shrine','mutate','deadRead','revive','medium'].includes(m.id);
  const dangerous=new Set(atStart.filter(p=>p.role==='サイコ').map(p=>p.id));
  for(const m of bombs)dangerous.add(target(m).id);
  for(const p of atStart.filter(p=>p.role==='激愛女' && p.fx.love))dangerous.add(p.fx.love);
  const triggered=new Set();
  const touch=(p,o)=>{
    if(o && dangerous.has(o.id)){
      triggered.add(o.id);kill(p,'夜の反撃');
      return o.role==='サイコ' && (p.fx.holy&&!r.elderLost&&r.curseDay!==r.day || p.fx.shrineThrough>r.day);
    }
    return true;
  };
  const visits=moves.filter(m=>touching(m));
  const guards=of('guard').concat(of('double'));
  for(const m of guards){
    const p=actor(m);
    if(m.id==='double'||p.role==='魔法少女')used(m);
    p.fx.guarded=m.ids[0];
    for(const id of m.ids) {
      const protection=p.name+' → '+byId(r,id).name;
      if(traps.has(id)){remember(r,'護衛失敗（罠）：'+protection);kill(p,'罠');traps.get(id).fx.failedTrap=r.day;continue;}
      remember(r,'護衛：'+protection);
      protectedIds.add(id);
    }
  }
  const injections=new Map();
  for(const m of of('inject')){const id=target(m).id;injections.set(id,(injections.get(id)||0)+1);protectedIds.add(id);remember(r,'注射で護衛：'+actor(m).name+' → '+target(m).name);}
  for(const [id,n] of injections){const o=byId(r,id);if(n>1||o.fx.lastInjection===r.day-1)kill(o,'注射');o.fx.lastInjection=r.day;}
  for(const p of atStart.filter(p=>p.role==='迷惑な狩人' && !guards.some(m=>m.actor===p.id)))delete p.fx.guarded;
  for(const p of atStart.filter(p=>p.role==='番犬' && enabled(r,p)&&p.fx.owner)){
    protectedIds.add(p.fx.owner);remember(r,'番犬の護衛：'+p.name+' → '+byId(r,p.fx.owner).name);
  }
  for(const m of visits)for(const id of m.ids)if(!(m.id==='bomb' && !of('bomb').some(other=>other.actor!==m.actor && other.ids.includes(id))))touch(actor(m),byId(r,id));
  const escape=of('escape'), spies=of('visit');
  for(const m of [...escape,...spies])if(wolf(target(m)))kill(actor(m),'訪問先の人狼');
  for(const m of moves) {
    const p=actor(m),o=target(m);
    switch(m.id){
      case 'scan': {
        if(p.role==='魔法少女')used(m);
        if(p.role==='子狐' && !pick([false,true])){tell(p,'今夜の占いは失敗しました。');remember(r,p.name+'の占い失敗：'+o.name);break;}
        const exact=['賢者','妖術師'].includes(p.role);
        const answer=p.role==='偽占い師'?'人狼ではありません':reading(o,exact,r.day);
        const result=r.day+'日目の占い：'+o.name+' は'+answer+(exact?'です':'')+'。';
        tell(p,result);remember(r,p.name+'の'+result);
        if(!['偽占い師','子狐','妖術師'].includes(p.role) && ((parentFox(o) && o.fx.mutated!==r.day)||o.fx.hexDay===r.day||has(o,'狐憑き')))kill(o,'呪殺');
        break;
      }
      case 'deadRead':used(m);tell(p,'イタコの結果：'+o.name+' は'+nameOf(o.role)+'です。');break;
      case 'medium':{const result=mediumLine(byId(r,r.executed));used(m);tell(p,result);remember(r,p.name+'の霊能：'+result);break;}
      case 'track':{
        const own=moves.filter(a=>a.actor===o.id);
        const acted=wolf(o)?r.sickNight!==r.day && !own.some(a=>['spare','stockAttack','sleep'].includes(a.id)):
          o.role==='medium' || own.some(a=>!['mutate','shrine'].includes(a.id));
        tell(p,o.name+(acted?' は今夜能力を使いました。':' は今夜行動しませんでした。'));break;
      }
      case 'kill':case 'knight':case 'poison':case 'biteOwner':{
        if(m.id==='poison')p.fx.used.potions=(p.fx.used.potions||0)+1;else used(m);
        if(m.id==='knight' && team(o)==='市民陣営')kill(p,'誓約');
        else if(!dangerous.has(o.id) || o.role==='サイコ' && (p.fx.holy&&!r.elderLost&&r.curseDay!==r.day||p.fx.shrineThrough>r.day))kill(o,{kill:'暗殺',knight:'聖騎士',poison:'毒薬',biteOwner:'番犬'}[m.id]);
        break;
      }
      case 'revive':p.fx.used.potions=(p.fx.used.potions||0)+1;used(m);if(o.fx.awake)break;o.alive=true;delete o.fx.cause;delete o.fx.graveVote;note(r,o.name+' が蘇生しました。');remember(r,p.name+' が '+o.name+' を蘇生');break;
      case 'sleep':used(m);p.fx.reviveDay=r.day+2;kill(p,'仮死',true);break;
    }
  }
  for(const p of atStart.filter(p=>p.role==='神父'&&enabled(r,p))){
    for(const m of visits.filter(m=>m.actor!==p.id && m.ids.includes(p.id) && !wolf(actor(m))))tell(p,actor(m).name+' は'+nameOf(actor(m).role==='偽占い師'?'seer':actor(m).role)+'です。');
  }
  const pack=moves.filter(m=>m.id==='pierce'||m.id==='attack'&&(!blocked.has(m.actor)||actor(m).role==='窮地の人狼'&&wolves.length===1));
  const skipped=wolves.length && wolves.every(p=>moves.some(m=>m.actor===p.id && m.id==='stockAttack'));
  const strikes=[];
  if(skipped)r.banked=Math.min(2,(r.banked||0)+1);
  else if(pack.length){
    const options=shuffled([...new Set(pack.flatMap(m=>m.ids))]).slice(0,1+(r.banked||0));r.banked=0;
    for(const id of options){const m=pick(pack.filter(m=>m.ids.includes(id)));strikes.push([actor(m),byId(r,id),'人狼の襲撃',m.id==='pierce']);if(m.id==='pierce')used(m);}
  }
  if(!pack.length && !skipped && wolves.some(p=>p.role==='能ある人狼') && r.sickNight!==r.day && wolves.some(p=>!moves.some(m=>m.actor===p.id && m.id==='spare'))){
    const available=wolves.filter(p=>!blocked.has(p.id)&&!moves.some(m=>m.actor===p.id&&m.id==='spare'));
    const hunter=pick(available), prey=pick(atStart.filter(p=>!wolf(p)));
    if(hunter&&prey)strikes.push([hunter,prey,'人狼の襲撃',false]);
  }
  for(const m of moves.filter(m=>['greedy','foxAttack','zAttack'].includes(m.id))){
    used(m);if(m.id==='greedy' && blocked.has(m.actor))continue;
    strikes.push([actor(m),target(m),m.id==='greedy'?'人狼の襲撃':m.id==='foxAttack'?'狐の襲撃':'ゾンビの襲撃',false]);
  }
  const hit=new Set();
  if(!strikes.some(([, ,cause])=>cause==='人狼の襲撃'))remember(r,'人狼の襲撃なし');
  for(const [attacker,intended,cause,sacrifice] of strikes){
    if(hit.has(intended.id))continue;hit.add(intended.id);
    remember(r,cause+'：'+attacker.name+' → '+intended.name);
    const packHit=cause==='人狼の襲撃',pierce=sacrifice || (attacker.role==='窮地の人狼' && wolves.length===1);
    if(packHit)for(const w of wolves.filter(w=>w.role==='賢狼'))tell(w,'襲撃先 '+intended.name+' は'+nameOf(intended.role)+'です。');
    if(intended.role==='チキン' && enabled(r,intended)){
      triggered.add(intended.id);kill(intended,cause,true);continue;
    }
    if(!touch(attacker,intended))continue;
    const o=intended;
    const substitute=atStart.find(p=>p.role==='純愛者' && p.fx.love===o.id) || atStart.find(p=>
      (p.role==='奴隷' && p.fx.noble===o.id && enabled(r,o))||(p.role==='赤鼻のトナカイ'&&o.role==='サンタ')||(p.role==='囁くゾンビ博士'&&zombie(o)));
    if(substitute){kill(substitute,'身代わり',true);continue;}
    const trap=traps.get(o.id),escaping=escape.some(m=>m.actor===o.id);
    const guarded=protectedIds.has(o.id)||(trap && trap.fx.failedTrap!==r.day);
    const resistant=packHit && parentFox(o) && o.fx.mutated!==r.day;
    const holyShield=(o.fx.holy&&!r.elderLost&&r.curseDay!==r.day)||o.fx.shrineThrough>r.day;
    const delayed=o.role==='鉄の女'&&enabled(r,o);
    const elder=o.role==='長老' && enabled(r,o) && !o.fx.used.endure;
    if(guarded||escaping||resistant||elder||pierce&&(holyShield||delayed)){
      if(pierce){if(sacrifice)kill(attacker,'命がけ');}
      else {
        if(guarded)remember(r,'護衛・罠で襲撃を阻止：'+o.name);
        if(!guarded&&!escaping&&elder)o.fx.used.endure=true;
        if(trap && trap.fx.failedTrap!==r.day)kill(attacker,'罠');
        continue;
      }
    }
    if(packHit&&o.role==='呪われし者' && enabled(r,o)){change(o,'wolf');continue;}
    if(o.role==='鉄の女' && enabled(r,o) && !pierce){o.fx.ironDue??=r.day+1;continue;}
    if(packHit&&o.role==='赤ずきん'&&enabled(r,o)&&!o.fx.used.hood){o.fx.used.hood=true;o.fx.hoodSleeping=true;kill(o,'仮死',true);continue;}
    kill(o,cause,pierce);
  }
  for(const m of bombs)if(!triggered.has(target(m).id))kill(actor(m),'爆弾');
  for(const p of atStart)if(p.fx.ironDue===r.day)kill(p,'遅延した襲撃');
  for(const [p,cause,forced] of deaths)die(r,p,cause,forced);
  for(const m of escape)if(!target(m).alive && ['人狼の襲撃','狐の襲撃','ゾンビの襲撃'].includes(target(m).fx.cause))die(r,actor(m),'巻き添え');
  for(const m of spies)if(!target(m).alive && target(m).fx.cause==='人狼の襲撃')tell(actor(m),'人狼を目撃：'+pick(wolves).name+'。');
  settle(r);
  const fallen=r.players.filter(p=>!p.alive && p.fx.deathPhase==='night' && p.fx.deathDay===r.day && !p.left);
  note(r,fallen.length?fallen.map(p=>p.name).join('、')+' が夜に倒れました。':'昨夜の犠牲者はいませんでした。');
  for(const p of live(r).filter(p=>enabled(r,p))){
    if(p.role==='名探偵')for(const o of fallen)tell(p,o.name+' は'+nameOf(o.role)+'です。');
    if(p.role==='新聞配達' && fallen.length)note(r,'新聞：'+fallen.map(o=>o.name+'（'+o.fx.cause+'）').join('、'));
    if(p.role==='詩人'){
      const song=pick(moves.filter(m=>m.ids.length));if(song)note(r,nameOf(actor(song).role==='偽占い師'?'seer':actor(song).role)+' が '+song.ids.map(id=>byId(r,id).name).join('、')+' を訪れました。');
    }
  }
  for(const p of r.players.filter(p=>!p.alive && !p.left && (p.fx.hoodWake||p.fx.reviveDay===r.day+1))){
    p.alive=true;delete p.fx.hoodSleeping;delete p.fx.hoodWake;delete p.fx.reviveDay;delete p.fx.cause;note(r,p.name+' が戻ってきました。');
    remember(r,p.name+' が復活');
  }
}
