import {announce, announceRole, giveReading, byId, change, devotedTo, enabled, fox, has, inheritRole, live, mediumLine, nameOf, note, parentFox, pick, remember, resolvingNight, suppressed, team, tell, wolf, zombie} from './role-world.mjs';

// 席と配信に出す大まかな死因。役職を特定できる詳細や仮死は公開しない。
export const publicLossKinds = new Map([
  ['処刑','execution'], ['人狼の襲撃','bite'],
  ['後追い','self'], ['命がけ','self'], ['誓約','self'],
  ['道連れ','collateral'], ['巻き添え','collateral'],
  ['突然死','sudden'], ['退出','left'], ['退去','departed'],
]);

const compulsory=new Set(['後追い','突然死','退出','逃亡せず']);
export function expireUnused(r,players) {
  for(const p of players)die(r,p,'突然死');
}
export function die(r,p,cause,forced=false,onShield) {
  if(!p?.alive)return false;
  const inevitable=compulsory.has(cause);
  if(!forced && !inevitable) {
    if(p.role==='人狼王' && live(r).some(o=>o.role!=='人狼王' && wolf(o)))return false;
    const lover=devotedTo(live(r),p);
    if(lover && !['処刑','投票の衝撃','遅延した襲撃'].includes(cause)){die(r,lover,'身代わり',true);return false;}
    if(enabled(r,p) && (p.fx.shrineThrough>r.day || p.fx.shrineThrough===r.day && !resolvingNight(r))){onShield?.();return false;}
    if(p.fx.holy && !r.elderLost && !(resolvingNight(r) && r.curseDay===r.day)){delete p.fx.holy;onShield?.();return false;}
  }
  p.alive=false;p.fx.cause=cause;p.fx.deathDay=r.day;p.fx.deathPhase=resolvingNight(r)?'night':r.phase;delete p.fx.ironDue;
  if(cause==='突然死')announce(r,p.name+' が時間切れで脱落しました。',r.day,null,'timeout');
  else if(!resolvingNight(r) && cause!=='処刑' && cause!=='退出'){
    // Only name a cause that is already shown on the public seat. Keep the actor and hidden ability private.
    const stamp=publicLossKinds.get(cause);
    const line=stamp==='collateral'?' が道連れで脱落しました。':stamp==='self'?' が自死しました。':' が脱落しました。';
    announce(r,p.name+line,r.day,null,'secondaryLoss');
  }
  remember(r,p.name+' が脱落（'+cause+'）');
  r.deaths.push({p,cause,active:enabled(r,p),passive:!suppressed(r,p)});
  return true;
}
export function settle(r,nightWolves,attackedHunters) {
  while(r.deaths.length) {
    const batch=r.deaths.splice(0), wolfLost=batch.some(d=>wolf(d.p)&&d.cause!=='仮死');
    const retaliations=[];
    for(const {p,cause,active,passive} of batch){
      if(cause==='仮死'){
        if(p.role==='蘇る人狼')for(const o of live(r).filter(o=>o.role==='純愛者' && o.fx.love===p.id))die(r,o,'後追い');
        continue;
      }
      if(cause==='退去')continue;
      if(active && (p.role==='baker'||p.role==='新聞配達' && !p.fx.defaultSettings))r.lostServices.add(p.role);
      const first=cause==='処刑', bitten=cause==='人狼の襲撃', attacked=bitten||cause==='狐の襲撃'||cause==='ゾンビの襲撃';
      if(first || cause==='突然死' || cause==='退出'){
        for(const m of live(r).filter(o=>o.role==='medium' && enabled(r,o))){
          const result=(r.day?r.day+'日目':'初夜')+'の霊能：'+mediumLine(p);
          giveReading(r,m,'霊能者の霊能結果',result);remember(r,m.name+'（霊能者）の霊能結果　'+result);
        }
      }
      if(passive && ((p.role==='猫又' && (first||bitten))||(p.role==='人狼キラー' && bitten)||(p.role==='黒猫' && first))){
        const pool=bitten && nightWolves?nightWolves:live(r).filter(o=>p.role==='黒猫'?!wolf(o):bitten?wolf(o):true);
        retaliations.push(pick(pool));
      }
      if(active && p.role==='迷惑な狩人' && (attacked || cause==='夜の反撃' && attackedHunters?.has(p.id)))retaliations.push(byId(r,p.fx.guarded));
      if(active && p.role==='わら人形' && (first||attacked))r.pending.push({actor:p.id,type:'revenge'});
      if(has(p,'悪魔') && !p.fx.awake && !p.left){
        p.fx.awake=true;announceRole(r,'悪魔が覚醒しました。');r.pending.push({actor:p.id,type:'minion'});
      }
      if(p.role==='呪狼' && first){r.curseDay=r.day;announceRole(r,'呪狼の呪いが今夜の村を覆います。');}
      if(p.role==='病人' && passive && bitten)r.sickNight=r.day+1;
      if(p.role==='長老' && passive){r.elderLost=true;for(const o of r.players){delete o.fx.holy;delete o.fx.shrineThrough;}}
      if(p.role==='墓場の司祭' && active && resolvingNight(r) && !p.left){
        p.fx.graveVote=true;
        tell(p,'これからの投票では、墓場から生存者に投票できます。');
      }
      if(p.role==='ギャンブル狼' && !live(r).some(o=>o.role==='ギャンブル狼'))r.banked=0;
      for(const spirit of live(r).filter(o=>o.role==='生霊' && o.fx.spirit===p.id && enabled(r,o))){
        inheritRole(r,spirit,p);
        if(p.role==='悪女' && p.fx.partners.length)die(r,spirit,'後追い');
      }
      if(p.role==='女王' && !r.elderLost && !live(r).some(o=>o.role==='女王')){
        const heir=live(r).filter(o=>o.role==='プリンセス' && enabled(r,o));
        for(const o of heir){o.fx.coronated=true;change(o,'女王');}
        if(!heir.length)for(const o of live(r).filter(o=>!wolf(o)&&!fox(o)))die(r,o,'後追い');
      }
      for(const partner of p.fx.partners)die(r,byId(r,partner),'後追い');
      for(const o of live(r)) {
        if(o.fx.love===p.id || o.fx.telepathy===p.id || o.fx.cupid?.includes(p.id))die(r,o,'後追い');
      }
    }
    for(const o of retaliations)die(r,o,'道連れ');
    if(wolfLost)for(const o of r.players.filter(o=>o.fx.hoodSleeping)){o.fx.hoodWake=true;}
    const remaining=live(r);
    if(!remaining.some(p=>p.role==='seer')) for(const o of remaining.filter(o=>o.role==='占い師の弟子' && !suppressed(r,o)))change(o,'seer');
    if(!remaining.some(wolf))for(const o of remaining.filter(o=>o.role==='人狼の末裔'))change(o,'wolf');
    if(!remaining.some(zombie)){
      for(const o of remaining.filter(o=>o.role==='ゾンビマニア' && o.fx.infected))change(o,'ゾンビ');
      if(!live(r).some(zombie))for(const o of live(r).filter(o=>['ゾンビマニア','囁くゾンビ博士'].includes(o.role)))die(r,o,'後追い');
    }
    for(const o of live(r)){
      if((['背徳者','背信者','背徳の呪術師'].includes(o.role)||has(o,'狐憑き')) && !remaining.some(fox))die(r,o,'後追い');
      if(o.role==='ささやく背教者' && !remaining.some(parentFox))die(r,o,'後追い');
      if(o.role==='赤鼻のトナカイ' && !remaining.some(p=>p.role==='サンタ') && !r.players.some(p=>p.fx.departed && p.role==='サンタ'))die(r,o,'後追い');
      if(o.role==='ねずみ娘' && !remaining.some(p=>['妖狐陣営','ゾンビ陣営','恋人陣営','悪魔陣営'].includes(team(p))||has(p,'悪魔')))die(r,o,'後追い');
    }
  }
}
export function winningSide(r) {
  const alive=live(r), wolves=alive.filter(wolf).length, humans=alive.filter(p=>!wolf(p)&&!fox(p)).length;
  if(!alive.length)return '全滅';
  let side=wolves===0?'市民陣営':wolves>=humans?'人狼陣営':null;
  if(side && alive.some(fox))side='妖狐';
  if(side && alive.some(p=>p.fx.partners.some(id=>byId(r,id)?.alive)))side='恋人陣営';
  if(alive.some(zombie)&&alive.every(p=>zombie(p)||p.fx.infected))side='ゾンビ陣営';
  if(side && alive.some(p=>p.fx.minion))side='悪魔陣営';
  if(side && alive.some(p=>p.role==='チキン' && team(p)==='市民陣営' && !suppressed(r,p)))side='市民陣営';
  return side;
}
export function winners(r,side) {
  const selected=new Set(), followers=[];
  for(const p of r.players){
    const f=p.fx, t=team(p);
    let win=t===side || (t==='妖狐陣営' && side==='妖狐');
    if(f.minion || f.awake)win=side==='悪魔陣営' && (f.minion?p.alive:byId(r,f.chosenMinion)?.alive);
    else if(f.partners.length)win=side==='恋人陣営' && p.alive && f.partners.some(id=>byId(r,id)?.alive);
    else if(has(p,'狐憑き'))win=side==='妖狐';
    if (p.role==='キューピット' && !f.partners.length && !f.minion && !f.awake)win=side==='恋人陣営' && f.cupid?.every(id=>byId(r,id)?.alive);
    if (p.role==='悪女' && !f.partners.length && !f.minion && !f.awake)win=false;
    if (zombie(p) && side==='ゾンビ陣営')win=true;
    const partyWin=win;
    switch(p.role){
      case '奴隷':if(t==='市民陣営')win=win && !byId(r,f.noble)?.alive;break;
      case '逃亡者':case 'ジキルとハイド':if(!f.partners.length&&!has(p,'狐憑き')&&!f.minion)win=win && p.alive;break;
      case 'サンタ':case '赤鼻のトナカイ':win=!!f.departed;break;
      case '殉教者':win=!p.alive && !['突然死','退出'].includes(f.cause);break;
      case 'てるてる坊主':win=f.cause==='処刑';break;
      case 'ぶた男':win=f.cause==='人狼の襲撃';break;
      case 'コウモリ男':win=p.alive;break;
      case '復讐者':{const enemy=byId(r,f.enemy);win=p.alive && !!enemy && !enemy.alive && !enemy.fx.departed;break;}
      case '天邪鬼':win=!['市民陣営','全滅'].includes(side);break;
      case 'ねずみ娘':win=['妖狐','ゾンビ陣営','悪魔陣営','恋人陣営'].includes(side);break;
      case '激愛女':win=p.alive && byId(r,f.love)?.alive;break;
      case 'テレパシスト':case '純愛者':followers.push([p.id,f.telepathy||f.love]);win=false;break;

    }
    if(win || partyWin && (f.partners.length||has(p,'狐憑き')||f.minion||f.awake))selected.add(p.id);
  }
  for(let i=0;i<followers.length;i++)for(const [id,target] of followers)if(selected.has(target))selected.add(id);
  return [...selected];
}
export function execute(r,p,redirected=false) {
  if(!p)return;
  if(!redirected && p.role==='貴族の息子' && !p.fx.used.proxy && enabled(r,p)){
    p.fx.used.proxy=true;p=pick(live(r).filter(o=>o!==p))||p;announceRole(r,'処刑される人が交代しました。');
  }
  const died=die(r,p,'処刑');
  if(died)r.executed=p.id;
  const result=p.name+(died?' が処刑されました。':' は処刑を生き延びました。');
  note(r,result);announce(r,result,r.day,null,died?'execution':null);
}
