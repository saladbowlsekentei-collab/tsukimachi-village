import {allMoves,actions,openingActions} from './role-actions.mjs';
import {announce,giveReading,byId,change,cityMember,devotedTo,drunk,enabled,fox,has,inheritRole,live,livingOwner,mediumLine,nameOf,note,pair,parentFox,pick,reading,remember,shuffled,suppressed,tell,wolf,zombie} from './role-world.mjs';
import {die,expireUnused,settle} from './role-outcomes.mjs';

function reportFallen(r) {
  const fallen=r.players.filter(p=>!p.alive && p.fx.deathPhase===r.phase && p.fx.deathDay===r.day && !p.left);
  if(r.phase==='night' || fallen.length)note(r,fallen.length?fallen.map(p=>p.name).join('、')+' が夜に倒れました。':'昨夜の犠牲者はいませんでした。');
  if(r.phase==='night' || fallen.length){
    const bitten=fallen.filter(p=>p.fx.cause==='人狼の襲撃');
    const other=fallen.filter(p=>p.fx.cause!=='人狼の襲撃');
    const lines=[];
    if(bitten.length)lines.push('人狼の襲撃で死亡：'+bitten.map(p=>p.name).join('、'));
    if(other.length)lines.push('夜の脱落者：'+other.map(p=>p.name).join('、'));
    announce(r,lines.join(' ／ ') || '昨夜の犠牲者はいませんでした。',r.day+1,null,fallen.length?'nightLoss':null);
  }
  for(const p of live(r).filter(p=>enabled(r,p))){
    if(p.role==='名探偵')for(const o of fallen)giveReading(p,o.name+' は'+nameOf(o.role)+'です。');
    if(p.role==='新聞配達' && fallen.length)note(r,'新聞：'+fallen.map(o=>o.name+'（'+o.fx.cause+'）').join('、'));
  }
}

function assignPartner(r,p,ability,ids) {
  const [a,b]=ids.map(id=>byId(r,id));
  switch(ability){
    case 'couple':pair(a,b);p.fx.cupid=[a.id,b.id];break;
    case 'seduce':pair(p,a);b.fx.fakeLover=p.id;break;
    case 'tele':p.fx.telepathy=a.id;break;
    case 'love':p.fx.love=a.id;break;
    case 'owner':p.fx.owner=a.id;break;
    case 'spirit':p.fx.spirit=a.id;break;
  }
  tell(p,'選んだ相手：'+ids.map(id=>byId(r,id).name).join('、')+'。');
  return ability==='owner' && a.role==='サイコ';
}
export function completeSoberChoices(r) {
  const countered=[];
  for(const p of live(r).filter(p=>p.fx.awaitingPartner)){
    const option=actions(r,p)[0];
    if(!option)continue;
    delete p.fx.awaitingPartner;
    const chosen=r.moves.get(p.id)?.main;
    const ids=chosen?.id===option.id && chosen.ids.every(id=>option.targets.includes(id))
      ? chosen.ids : shuffled(option.targets).slice(0,option.min);
    if(assignPartner(r,p,option.id,ids))countered.push(p);
  }
  for(const p of countered)if(die(r,p,'夜の反撃'))note(r,p.name+' が倒れました。');
}
export function opening(r){
  const initial=new Map(r.players.map(p=>[p.id,p.role]));
  const thieves=[],countered=[];
  for(const p of r.players){
    const opt=actions(r,p)[0]; if(!opt)continue;
    const chosen=r.moves.get(p.id)?.main;
    const ids=chosen?.ids.every(id=>opt.targets.includes(id))?chosen.ids:shuffled(opt.targets).slice(0,opt.min);
    if(opt.id==='steal'){
      const target=byId(r,ids[0]);
      thieves.push([p,target]);
      tell(p,'盗む相手：'+target.name+'。');
    }
    else if(assignPartner(r,p,opt.id,ids))countered.push(p);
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
  for(const p of countered)die(r,p,'夜の反撃');
  settle(r);
  reportFallen(r);
}
// Departure happens at dawn, including the dawn on which another faction wins.
export function depart(r){
  for(const santa of live(r).filter(p=>p.role==='サンタ')){
    if(!live(r).every(o=>o===santa||santa.fx.gifts.includes(o.id)))continue;
    const departing=live(r).filter(o=>o===santa||o.role==='赤鼻のトナカイ');
    for(const o of departing){
      o.fx.departed=true;o.alive=false;o.fx.cause='退去';note(r,o.name+' が仕事を終えて退去しました。');
      announce(r,o.name+' が仕事を終えて退去しました。',r.day+1);
      remember(r,o.name+' が退去');
    }
    for(const o of departing)for(const id of o.fx.partners)die(r,byId(r,id),'後追い');
  }
  settle(r);
}
export function morning(r) {
  for(const p of live(r)){
    if(drunk(p) && r.day>=3){
      p.fx.sober=true;
      tell(p,'酔いが覚めました。役職を確認してください。');
      if(openingActions[p.role] && p.role!=='怪盗'){
        p.fx.awaitingPartner=true;
        tell(p,'今日の自由討論中に「進行」で相手を選んでください。');
      }
    }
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
export function night(r,missed=[]){
  const atStart=live(r);
  const moves=allMoves(r).filter(m=>{
    const p=byId(r,m.actor);
    return p?.alive && actions(r,p).some(a=>a.id===m.id && m.ids.every(n=>a.targets.includes(n)));
  });
  const of=id=>moves.filter(m=>m.id===id), actor=m=>byId(r,m.actor), target=m=>byId(r,m.ids[0]);
  for(const p of atStart){
    if(!['seer','偽占い師','賢者','妖術師','子狐','黒い占い師'].includes(p.role) || !actions(r,p).some(a=>a.id==='scan'))continue;
    if(!moves.some(m=>m.actor===p.id && m.id==='scan')){
      const selected=r.moves.get(p.id)?.main?.id==='scan';
      giveReading(p,r.day+'日目の占い：'+(selected?'選んだ相手を占えませんでした。':'対象が未選択のため、判定はありません。'));
    }
  }
  const protectedIds=new Set(), traps=new Map(), blocked=new Set(), deaths=[], sleeping=[];
  const dueTonight=atStart.filter(p=>p.fx.ironDue===r.day);
  for(const p of dueTonight)delete p.fx.ironDue;
  const kill=(p,cause,force=false,sacrifice)=>{if(p)deaths.push([p,cause,force,sacrifice]);};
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
  const loved=new Set(atStart.filter(p=>p.role==='激愛女').map(p=>p.fx.love));
  const triggered=new Set(), stopped=new Set();
  const survivesPsycho=p=>p.fx.holy&&!r.elderLost&&r.curseDay!==r.day || p.fx.shrineThrough>r.day ||
    devotedTo(atStart,p);
  const touch=(p,o,move)=>{
    const armed=bombs.filter(b=>b!==move && target(b)===o);
    for(const bomb of armed)triggered.add(bomb);
    const psycho=o.role==='サイコ' && move?.id!=='biteOwner';
    if(!psycho && !loved.has(o.id) && !armed.length)return true;
    kill(p,'夜の反撃');
    return psycho && survivesPsycho(p) && !loved.has(o.id) && !armed.length;
  };
  const visits=moves.filter(m=>touching(m));
  const guards=of('guard').concat(of('double'));
  for(const m of guards){
    const p=actor(m);
    if(m.id==='double'||p.role==='魔法少女')used(m);
    p.fx.guarded=m.ids[0];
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
      protectedIds.add(id);
    }
  }
  const injections=new Map();
  for(const m of of('inject')){const id=target(m).id;injections.set(id,(injections.get(id)||0)+1);protectedIds.add(id);remember(r,'注射で護衛：'+actor(m).name+' → '+target(m).name);}
  for(const [id,n] of injections){const o=byId(r,id);if(n>1||o.fx.lastInjection===r.day-1)kill(o,'注射');o.fx.lastInjection=r.day;}
  for(const p of atStart.filter(p=>p.role==='迷惑な狩人' && !guards.some(m=>m.actor===p.id)))delete p.fx.guarded;
  for(const p of atStart.filter(p=>p.role==='番犬' && enabled(r,p))){
    const owner=livingOwner(r,p);
    if(!owner)continue;
    protectedIds.add(owner.id);remember(r,'番犬の護衛：'+p.name+' → '+owner.name);
  }
  for(const m of visits)for(const id of m.ids){
    if(!touch(actor(m),byId(r,id),m))stopped.add(m);
  }
  const escape=of('escape'), spies=of('visit');
  for(const m of [...escape,...spies])if(wolf(target(m)))kill(actor(m),'訪問先の人狼');
  for(const m of moves) {
    const p=actor(m),o=target(m);
    switch(m.id){
      case 'scan': {
        if(p.role==='魔法少女')used(m);
        if(p.role==='子狐' && !pick([false,true])){giveReading(p,r.day+'日目の占い：'+o.name+' の占いは失敗しました。');remember(r,p.name+'の占い失敗：'+o.name);break;}
        const exact=['賢者','妖術師'].includes(p.role);
        const answer=p.role==='偽占い師'?'人狼ではありません':reading(o,exact,r.day);
        const result=r.day+'日目の占い：'+o.name+' は'+answer+(exact?'です':'')+'。';
        giveReading(p,result);remember(r,p.name+'の'+result);
        if(!['偽占い師','子狐','妖術師'].includes(p.role) && ((parentFox(o) && o.fx.mutated!==r.day)||o.fx.hexDay===r.day||has(o,'狐憑き')))kill(o,'呪殺');
        break;
      }
      case 'deadRead':used(m);giveReading(p,'イタコの結果：'+o.name+' は'+nameOf(o.role)+'です。');break;
      case 'medium':{const result=r.day+'日目の霊能：'+mediumLine(byId(r,r.executed));used(m);giveReading(p,result);remember(r,p.name+'の霊能：'+result);break;}
      case 'track':{
        const own=moves.filter(a=>a.actor===o.id);
        const acted=wolf(o)?r.sickNight!==r.day && !own.some(a=>['spare','stockAttack','sleep'].includes(a.id)):
          o.role==='medium' || own.some(a=>!['mutate','shrine'].includes(a.id));
        giveReading(p,o.name+(acted?' は今夜能力を使いました。':' は今夜行動しませんでした。'));break;
      }
      case 'kill':case 'knight':case 'poison':case 'biteOwner':{
        if(m.id==='poison')p.fx.used.potions=(p.fx.used.potions||0)+1;else used(m);
        if(m.id==='knight' && cityMember(o))kill(p,'誓約');
        else if(!stopped.has(m))kill(o,{kill:'暗殺',knight:'聖騎士',poison:'毒薬',biteOwner:'番犬'}[m.id]);
        break;
      }
      case 'revive':p.fx.used.potions=(p.fx.used.potions||0)+1;used(m);if(o.fx.awake || o.alive)break;o.alive=true;delete o.fx.cause;delete o.fx.graveVote;note(r,o.name+' が蘇生しました。');announce(r,o.name+' が蘇生しました。',r.day+1);remember(r,p.name+' が '+o.name+' を蘇生');break;
      case 'sleep':used(m);sleeping.push([p]);break;
    }
  }
  for(const p of atStart.filter(p=>p.role==='神父'&&enabled(r,p))){
    for(const m of visits.filter(m=>m.actor!==p.id && m.ids.includes(p.id) && !wolf(actor(m))))giveReading(p,actor(m).name+' は'+nameOf(actor(m).role==='偽占い師'?'seer':actor(m).role)+'です。');
  }
  const pack=moves.filter(m=>m.id==='pierce'||m.id==='attack'&&(!blocked.has(m.actor)||actor(m).role==='窮地の人狼'&&wolves.length===1));
  const skipped=wolves.length && wolves.every(p=>moves.some(m=>m.actor===p.id && m.id==='stockAttack'));
  const strikes=[];
  if(skipped)r.banked=Math.min(2,(r.banked||0)+1);
  else if(pack.length){
    const tally=new Map();
    for(const m of pack)for(const id of m.ids)tally.set(id,(tally.get(id)||0)+1);
    const options=shuffled([...tally.keys()]).sort((a,b)=>tally.get(b)-tally.get(a)).slice(0,1+(r.banked||0));r.banked=0;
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
  if(!pack.length && !skipped && r.sickNight!==r.day){
    const resting=p=>moves.some(m=>m.actor===p.id && ['spare','sleep'].includes(m.id));
    const available=wolves.filter(p=>(allDrunk || !drunk(p)) && !blocked.has(p.id) && !resting(p) && !missed.includes(p));
    const hunter=pick(available), prey=pick(atStart.filter(p=>!wolf(p)));
    if(hunter&&prey)strikes.push([hunter,prey,'人狼の襲撃',false]);
  }
  for(const m of moves.filter(m=>['greedy','foxAttack','zAttack'].includes(m.id))){
    used(m);if(m.id==='greedy' && blocked.has(m.actor))continue;
    strikes.push([actor(m),target(m),m.id==='greedy'?'人狼の襲撃':m.id==='foxAttack'?'狐の襲撃':'ゾンビの襲撃',false]);
  }
  const packTargets=new Set(), attackVisits=[], endured=new Set();
  if(!strikes.some(([, ,cause])=>cause==='人狼の襲撃'))remember(r,'人狼の襲撃なし');
  for(const [attacker,intended,cause,sacrifice] of strikes){
    const packHit=cause==='人狼の襲撃',pierce=sacrifice || (attacker.role==='窮地の人狼' && wolves.length===1);
    if(packHit && packTargets.has(intended.id))continue;
    if(packHit)packTargets.add(intended.id);
    attackVisits.push({actor:attacker.id,id:packHit?'attack':cause==='狐の襲撃'?'foxAttack':'zAttack',ids:[intended.id]});
    remember(r,cause+'：'+attacker.name+' → '+intended.name);
    if(packHit)for(const w of wolves.filter(w=>w.role==='賢狼' && !drunk(w)))giveReading(w,'襲撃先 '+intended.name+' は'+nameOf(intended.role)+'です。');
    if(packHit && intended.role==='一匹狼')continue;
    if(intended.role==='チキン' && !suppressed(r,intended)){
      for(const bomb of bombs)if(target(bomb)===intended)triggered.add(bomb);
      kill(intended,cause,true);continue;
    }
    if(!touch(attacker,intended))continue;
    const o=intended;
    const trap=traps.get(o.id),escaping=escape.some(m=>m.actor===o.id);
    const guarded=protectedIds.has(o.id)||(trap && trap.fx.failedTrap!==r.day);
    const resistant=packHit && parentFox(o) && o.fx.mutated!==r.day;
    const holy=o.fx.holy && !r.elderLost && r.curseDay!==r.day;
    const holyShield=holy || o.fx.shrineThrough>r.day;
    const delayed=o.role==='鉄の女' && !suppressed(r,o);
    const elder=o.role==='長老' && !suppressed(r,o) && !o.fx.used.endure;
    const protectedTarget=guarded||escaping||resistant||elder;
    if(protectedTarget && !pierce){
      if(guarded){
        remember(r,'護衛・罠で襲撃を阻止：'+o.name);
        if(holy)delete o.fx.holy;
      }
      if(!guarded&&!escaping&&elder)endured.add(o);
      if(trap && trap.fx.failedTrap!==r.day)kill(attacker,'罠');
      continue;
    }
    // 身代わりは襲撃が相手に届く時だけ。護衛・罠・逃亡・妖狐の耐性・長老の我慢で止まった襲撃では誰も代わりに倒れない。
    const substitute=atStart.find(p=>(p.role==='奴隷' && p.fx.noble===o.id && !suppressed(r,o))||
      (p.role==='赤鼻のトナカイ'&&o.role==='サンタ')||(p.role==='囁くゾンビ博士'&&zombie(o))) ||
      devotedTo(atStart,o);
    if(substitute){kill(substitute,'身代わり',true);continue;}
    if(packHit&&o.role==='呪われし者' && !suppressed(r,o)){change(o,'wolf');continue;}
    if(delayed && !pierce){o.fx.ironDue??=r.day+1;continue;}
    const cost=sacrifice && (protectedTarget||holyShield||delayed)?attacker:null;
    if(packHit&&o.role==='赤ずきん'&&enabled(r,o)&&!o.fx.used.hood){sleeping.push([o,cost]);continue;}
    kill(o,cause,pierce,cost);
  }
  // 同じ夜に集中した通常の襲撃は、長老にとって一度の襲撃になる。
  for(const elder of endured)elder.fx.used.endure=true;
  for(const m of bombs)if(!triggered.has(m))kill(actor(m),'爆弾');
  expireUnused(r,missed);
  for(const p of dueTonight)kill(p,'遅延した襲撃');
  for(const [p,cause,forced,sacrifice] of deaths)if(die(r,p,cause,forced) && sacrifice)die(r,sacrifice,'命がけ');
  for(const [p,sacrifice] of sleeping){
    if(!die(r,p,'仮死',true))continue;
    if(p.role==='赤ずきん'){p.fx.used.hood=true;p.fx.hoodSleeping=true;}
    else p.fx.reviveDay=r.day+2;
    if(sacrifice)die(r,sacrifice,'命がけ');
  }
  for(const m of escape)if(!target(m).alive && ['人狼の襲撃','狐の襲撃','ゾンビの襲撃'].includes(target(m).fx.cause))die(r,actor(m),'巻き添え');
  for(const m of spies)if(!target(m).alive && target(m).fx.cause==='人狼の襲撃')giveReading(actor(m),'人狼を目撃：'+pick(wolves).name+'。');
  settle(r);
  reportFallen(r);
  for(const p of live(r).filter(p=>p.role==='詩人' && enabled(r,p))){
    const performed=moves.filter(m=>m.ids.length && !['attack','pierce','greedy','foxAttack','zAttack'].includes(m.id));
    const song=pick(performed.concat(attackVisits).filter(m=>
      !['kill','poison','knight','foxAttack','zAttack'].includes(m.id) || !target(m).alive));
    if(song)note(r,nameOf(actor(song).role==='偽占い師'?'seer':actor(song).role)+' が '+song.ids.map(id=>byId(r,id).name).join('、')+' を訪れました。');
  }
  for(const p of r.players.filter(p=>!p.alive && !p.left && p.fx.cause==='仮死' && (p.fx.hoodWake||p.fx.reviveDay===r.day+1))){
    p.alive=true;delete p.fx.hoodSleeping;delete p.fx.hoodWake;delete p.fx.reviveDay;delete p.fx.cause;note(r,p.name+' が戻ってきました。');
    announce(r,p.name+' が戻ってきました。',r.day+1);
    remember(r,p.name+' が復活');
  }
}
