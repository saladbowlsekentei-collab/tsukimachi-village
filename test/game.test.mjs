import test from 'node:test';
import assert from 'node:assert/strict';
import { act, addPlayer, advance, canHear, leave, newRoom, seatLimit, view } from '../game.mjs';
import { customProblem, extensionBands, lineup, recommendationOf, recommendations, recommended, roleCounts, roles, seatsIn, villageTitle } from '../public/rules.js';

const roomOf = (n=9) => {
  const r = newRoom('TEST23');
  for(let i=1;i<=n;i++) addPlayer(r,'参加者'+i);
  return r;
};
const action = (r,p,type,extra={}) => act(r,p,{type,turn:r.turn,...extra},1000);
test('capacity and role counts are independent lobby settings and survive a rematch',()=>{
  for (const capacity of [0,21,2.5,'5',null]) assert.throws(()=>newRoom('TEST23',true,{capacity}),/定員/);
  const counts={citizen:4,wolf:1};
  const room=newRoom('TEST23',false,{capacity:8});
  const host=addPlayer(room,'村主');
  assert.deepEqual(room.customCounts,{});
  assert.throws(()=>action(room,host,'preset',{preset:'custom',counts:{wolf:-1}}),/人数/);
  action(room,host,'preset',{preset:'custom',counts});
  for(let n=2;n<=5;n++) addPlayer(room,'席'+n);
  action(room,host,'start');
  assert.equal(room.phase,'night');
  assert.throws(()=>action(room,host,'capacity',{capacity:12}));
  room.phase='ended';
  action(room,host,'again');
  assert.equal(room.capacity,8);
  assert.deepEqual(room.customCounts,counts);
});
function standardRoom(n=9) {
  const r = roomOf(n);
  action(r,r.players[0],'preset',{preset:'custom',counts:roleCounts(lineup(n,'standard'))});
  return r;
}
function fixture(roles,phase='night') {
  const r=roomOf(roles.length); r.phase=phase; r.day=1; r.deadline=1000; r.turn=1;
  r.customCounts=roleCounts(roles);r.players.forEach((p,i)=>{p.role=roles[i];});return r;
}
function choose(r,seat,target) { action(r,r.players[seat-1],'choose',{target}); }
function timeUp(r) { assert(advance(r,r.deadline)); }

test('only confirmed public losses are marked in the village and broadcast news',async()=>{
  const {publicBoard,isLossNews,villageBulletin}=await import('../public/board.js');
  const roles=['wolf','guard','citizen','citizen','citizen','citizen','citizen'];
  const r=fixture(roles,'vote');
  choose(r,1,3);timeUp(r);
  assert.equal(r.news.at(-1).kind,'execution');
  choose(r,1,4);
  assert.deepEqual(villageBulletin(publicBoard(view(r,r.players[0]))).lines,['参加者3さんが処刑されました。']);
  timeUp(r);
  action(r,r.players[0],'claim',{role:'wolf'});
  const news=publicBoard(view(r,r.players[0])).news;
  assert(!isLossNews(news[0]));
  assert.deepEqual(news.filter(isLossNews),[
    {day:2,text:'人狼の襲撃で死亡：参加者4',kind:'nightLoss',casualties:{bitten:['参加者4'],other:[]}},
    {day:1,text:'参加者3 が処刑されました。',kind:'execution'},
  ]);
  const safe=fixture(roles,'vote');
  safe.players[2].fx.holy=true;
  choose(safe,1,3);timeUp(safe);
  choose(safe,1,4);action(safe,safe.players[1],'power',{ability:'guard',ids:[4]});timeUp(safe);
  assert(safe.news.some(e=>e.text.includes('処刑を生き延び')));
  const guarded='狩人の護衛が人狼の襲撃を防ぎました。昨夜の犠牲者はいませんでした。';
  assert.equal(safe.news.filter(e=>e.kind==='guardSave').length,1);
  assert(!safe.news.some(isLossNews));
  for (const p of safe.players) assert.deepEqual(villageBulletin(publicBoard(view(safe,p))),
    {day:2,title:'護衛成功',tone:'guard',lines:[guarded]});
  assert.deepEqual(view(safe,safe.players[1]).readings,['護衛先：参加者4。']);
  assert.deepEqual(view(safe,safe.players[3]).readings,[]);
});

test('護衛の演出は実際に狼の襲撃を止め、夜の脱落がなかった場合だけ公表する',()=>{
  const cases=[
    ['能ある人狼','guard','citizen','spare',[],false],
    ['wolf','guard','fox','attack',[3],false],
    ['wolf','guard','citizen','attack',[4],false],
    ['一途な人狼','guard','citizen','pierce',[3],false],
    ['wolf','医者','citizen','attack',[3],true],
    ['wolf','番犬','citizen','attack',[3],true],
    ['wolf','聖職者','citizen','attack',[3],true],
    ['一途な人狼','聖職者','citizen','pierce',[3],false],
    ['wolf','巫女','citizen','attack',[2],true],
    ['wolf','魔法少女','citizen','attack',[3],true],
  ];
  for(const [wolfRole,protector,target,attack,ids,success] of cases){
    const r=fixture([wolfRole,protector,target,'citizen','citizen','citizen']);
    if(protector==='番犬')r.players[1].fx.owner=3;
    else {
      const ability=({'医者':'inject','聖職者':'holy','巫女':'shrine'})[protector] || 'guard';
      action(r,r.players[1],'power',{ability,ids:ability==='shrine'?[]:[3]});
    }
    action(r,r.players[0],'power',{ability:attack,ids});
    timeUp(r);
    const saves=r.news.filter(e=>e.kind==='guardSave');
    assert.equal(saves.length,Number(success),[protector,target,attack,ids].join('/'));
    if(success)assert.equal(saves[0].text,'護衛が人狼の襲撃を防ぎました。昨夜の犠牲者はいませんでした。');
  }
  const r=fixture(['強欲な人狼','guard','citizen','citizen','citizen','citizen']);
  action(r,r.players[0],'power',{ability:'attack',ids:[3]});
  action(r,r.players[0],'power',{ability:'greedy',ids:[4]});
  action(r,r.players[1],'power',{ability:'guard',ids:[3]});
  timeUp(r);
  assert(r.players[2].alive && !r.players[3].alive && !r.news.some(e=>e.kind==='guardSave'));
  const departing=fixture(['wolf','guard','citizen','サンタ','citizen','citizen','citizen']);
  const santa=departing.players[3], lover=departing.players[4];
  santa.fx.gifts=departing.players.filter(p=>p!==santa).map(p=>p.id);
  santa.fx.partners=[lover.id]; lover.fx.partners=[santa.id];
  action(departing,departing.players[0],'power',{ability:'attack',ids:[3]});
  action(departing,departing.players[1],'power',{ability:'guard',ids:[3]});
  timeUp(departing);
  assert(!lover.alive && !departing.news.some(e=>e.kind==='guardSave'));
  assert(departing.news.some(e=>e.kind==='nightLoss' && e.casualties.other.includes(lover.name)));
});

test('死因スタンプは全席と配信で一致し、復活・再脱落のたびに更新される',async()=>{
  const {publicBoard,villageBulletin}=await import('../public/board.js');
  const r=fixture(['wolf','魔女','citizen','citizen','citizen','赤ずきん','citizen','citizen'],'vote');
  const [wolf,witch,executed,partner,bitten,hood]=r.players;
  executed.fx.partners=[partner.id];partner.fx.partners=[executed.id];
  function checkStamps(expected) {
    for(const viewer of r.players){
      const state=view(r,viewer);
      for(const {players} of [state,publicBoard(state)]){
        assert.deepEqual(players.filter(p=>!p.alive).map(p=>[p.id,p.lossKind]),expected);
        assert(players.every(p=>!p.alive || !('lossKind' in p)));
      }
    }
  }
  choose(r,wolf.id,executed.id);timeUp(r);
  checkStamps([[executed.id,'execution'],[partner.id,'self']]);
  action(r,witch,'power',{ability:'revive',ids:[executed.id]});
  choose(r,wolf.id,bitten.id);timeUp(r);
  checkStamps([[partner.id,'self'],[bitten.id,'bite']]);
  assert.deepEqual(villageBulletin(publicBoard(view(r,witch))).lines,
    [bitten.name+'さんが人狼に噛まれました。',executed.name+' が蘇生しました。']);
  action(r,wolf,'vote');timeUp(r);
  choose(r,wolf.id,executed.id);timeUp(r);
  checkStamps([[executed.id,'bite'],[partner.id,'self'],[bitten.id,'bite']]);
  action(r,wolf,'vote');timeUp(r);
  choose(r,wolf.id,hood.id);timeUp(r);
  assert.equal(hood.fx.cause,'仮死');
  checkStamps([[executed.id,'bite'],[partner.id,'self'],[bitten.id,'bite'],[hood.id,'other']]);
  assert.deepEqual(villageBulletin(publicBoard(view(r,wolf))).lines,[hood.name+'さんが夜に脱落しました。']);
});

test('faction text follows whisper roles and individual lover pairs throughout a round',()=>{
  const r=fixture(['fox','ささやく背教者','子狐','背徳者','ゾンビ','囁くゾンビ博士','ゾンビマニア','悪女','wolf','citizen','テレパシスト']);
  const [fox,whisper,child,devotee,zombie,doctor,fan,seducer,wolf,decoy,tele]=r.players;
  seducer.fx.partners=[wolf.id];wolf.fx.partners=[seducer.id];decoy.fx.fakeLover=seducer.id;
  tele.fx.telepathy=fox.id;r.voiceEnabled=false;
  const rooms=p=>view(r,p).factionChats;
  for(const phase of ['opening','appeal','day','vote','defense','night','judgment']){
    r.phase=phase;
    assert.deepEqual(rooms(fox),[{id:'foxes',members:[fox.id,whisper.id,tele.id]},{id:'tele-'+tele.id,members:[fox.id,tele.id]}]);
    assert.deepEqual(rooms(zombie),[{id:'zombies',members:[zombie.id,doctor.id]}]);
    assert.equal(rooms(seducer).length,2);
    for(const lover of [wolf,decoy]){
      assert.deepEqual(rooms(lover)[0].members,[seducer.id,lover.id]);
      assert(canHear(r,lover,seducer,'lovers'));assert(canHear(r,seducer,lover,'lovers'));
    }
    assert(!canHear(r,wolf,decoy,'lovers'));assert(!canHear(r,seducer,wolf,'pack'));
    assert.deepEqual(view(r,wolf).pack,[wolf.id]);
    for(const p of [child,devotee,fan])assert.deepEqual(rooms(p),[]);
    for(const a of r.players)for(const b of r.players)for(const medium of ['foxes','zombies','lovers']){
      const shared=rooms(a).some(room=>room.id.split('-')[0]===medium && room.members.includes(b.id));
      assert.equal(canHear(r,a,b,medium),a!==b && shared);
    }
  }
  whisper.fx.subs.push('酔っぱらい');assert.deepEqual(rooms(whisper),[]);assert(!canHear(r,fox,whisper,'foxes'));
  whisper.fx.sober=true;whisper.connected=false;assert(!canHear(r,fox,whisper,'foxes'));
  whisper.connected=true;assert(canHear(r,fox,whisper,'foxes'));
  whisper.alive=false;assert.deepEqual(rooms(whisper),[{id:'afterlife',members:[whisper.id]}]);assert.deepEqual(rooms(fox)[0].members,[fox.id,tele.id]);
  whisper.alive=true;assert(canHear(r,fox,whisper,'foxes'));
  whisper.role='citizen';assert.deepEqual(rooms(whisper),[]);assert(!canHear(r,fox,whisper,'foxes'));
  decoy.left=true;assert.deepEqual(rooms(decoy),[]);assert(!canHear(r,seducer,decoy,'lovers'));
  for(const phase of ['ended','lobby']){
    r.phase=phase;assert(r.players.every(p=>!rooms(p).length));
    assert(!canHear(r,zombie,doctor,'zombies'));assert(!canHear(r,wolf,seducer,'lovers'));
  }
});

test('a lobby voice choice applies to every seat through the recap and rematch while text keeps its normal audiences',()=>{
  const r=standardRoom(7), [host,mate,tele,ghost,other]=r.players;
  assert.equal(view(r,mate).voiceEnabled,true);
  assert.throws(()=>action(r,mate,'roomVoice',{voiceEnabled:false}),/村主/);
  assert.throws(()=>action(r,host,'roomVoice',{voiceEnabled:'off'}));
  action(r,host,'roomVoice',{voiceEnabled:false});
  action(r,host,'moderation',{...r.moderation,afterlifeVoice:true});
  assert.equal(view(r,mate).chatChannel,'village');
  action(r,host,'start');
  assert.throws(()=>action(r,host,'roomVoice',{voiceEnabled:true}));
  r.players.forEach((p,i)=>{p.role=['wolf','wolf','テレパシスト','citizen','citizen','citizen','citizen'][i];});
  tele.fx.telepathy=host.id;ghost.alive=other.alive=false;
  for(const phase of ['lobby','opening','day','appeal','defense','vote','night','judgment','ended']){
    r.phase=phase;r.appealQueue=[host.id];
    for(const p of r.players){
      const v=view(r,p);
      assert.equal(v.channel,null);assert.deepEqual(v.voicePeers,[]);
      for(const dest of r.players)assert.equal(canHear(r,p,dest),false);
    }
    if(['day','appeal','defense'].includes(phase)){
      action(r,host,'say',{text:'文字で発言'});
      assert.equal(view(r,mate).chat.at(-1).text,'文字で発言');
      action(r,host,'claim',{role:'seer'});
      action(r,host,'report',{kind:'seer',target:mate.id,result:'white'});
      assert.equal(view(r,mate).chat.at(-1).kind,'report');
      assert.throws(()=>action(r,ghost,'say',{text:'昼'}));
    }
    if(phase==='night'){
      assert.deepEqual(view(r,ghost).chatPeers,[other.id]);assert.deepEqual(view(r,host).chatPeers,[mate.id]);
      action(r,tele,'talkChannel',{channel:'wolves'});
      assert.deepEqual(view(r,tele).chatPeers,[host.id,mate.id]);
    }
  }
  assert.equal(view(r,ghost).chatChannel,'village');
  action(r,host,'again');assert.equal(view(r,mate).voiceEnabled,false);
  action(r,host,'roomVoice',{voiceEnabled:true});assert(canHear(r,host,mate));
});

test('moderated mornings enforce speaker turns, self-pass, host skip and discussion length',()=>{
  const r=standardRoom(5), [host,b,c,d,e]=r.players;
  const settings={appeals:'first',seconds:90,discussion:4};
  assert.throws(()=>action(r,b,'moderation',settings),/村主/);
  assert.throws(()=>action(r,host,'moderation',{...settings,seconds:20}));
  action(r,host,'moderation',settings);action(r,host,'start');action(r,host,'cut');
  assert.equal(r.phase,'appeal');assert.deepEqual(r.appealQueue,[1,2,3,4,5]);assert.equal(r.deadline,91_000);
  assert.equal(view(r,b).channel,null);assert(canHear(r,host,b));assert(!canHear(r,b,host));
  for(const type of ['say','claim','nextSpeaker','vote'])assert.throws(()=>action(r,b,type,{text:'声',role:'seer'}));
  action(r,host,'say',{text:'最初の発言'});assert.equal(r.chat[0].from,host.id);
  const oldTurn=r.turn;
  timeUp(r);assert(canHear(r,b,host));assert.throws(()=>act(r,host,{type:'nextSpeaker',turn:oldTurn},r.deadline));
  action(r,b,'nextSpeaker');assert.equal(r.appealQueue[0],c.id);
  c.connected=false;assert(advance(r,1001));assert.equal(r.appealQueue[0],d.id);
  action(r,host,'nextSpeaker');assert.equal(r.appealQueue[0],e.id);
  action(r,e,'nextSpeaker');assert.equal(r.phase,'day');assert.equal(r.deadline,241_000);
  timeUp(r);timeUp(r);timeUp(r);assert.equal(r.phase,'day');assert.equal(r.day,2);
  const daily=standardRoom(5);
  action(daily,daily.players[0],'moderation',{...settings,appeals:'daily'});action(daily,daily.players[0],'start');timeUp(daily);
  for(let i=0;i<8;i++)timeUp(daily);
  assert.equal(daily.day,2);assert.equal(daily.phase,'appeal');
  const small=standardRoom(5);
  action(small,small.players[0],'moderation',{...settings,minPlayers:10});
  action(small,small.players[0],'start');timeUp(small);assert.equal(small.phase,'day');
});

test('public COs track independent, conflicting declarations and retractions without exposing roles',()=>{
  const r=fixture(['citizen','wolf','seer','citizen','guard'],'day'), [a,b,c]=r.players;
  for(const p of [a,b])action(r,p,'claim',{role:'seer'});
  action(r,b,'claim',{role:'seer'});assert.equal(b.claims.length,1);
  assert.deepEqual(view(r,c).players.slice(0,2).map(p=>[p.role,p.claims[0].role]),[[null,'seer'],[null,'seer']]);
  action(r,a,'claim',{role:'guard'});action(r,a,'claim',{role:null});
  assert.deepEqual(a.claims.map(c=>c.role),[null]);
  assert.throws(()=>action(r,a,'claim',{role:'medium'}),/開始配役/);
  assert.throws(()=>action(r,b,'claim',{role:'toString'}));
  b.alive=false;assert.throws(()=>action(r,b,'claim',{role:'citizen'}));
  r.phase='night';assert.throws(()=>action(r,c,'claim',{role:'wolf'}));
  r.phase='ended';action(r,a,'again');
  assert(r.players.every(p=>p.claims.length===0));assert.deepEqual(r.chat,[]);
});

test('host can prepare a custom village, wait for matching seats, and keep the configuration on rematch',()=>{
  const room=roomOf(4), [host,guest]=room.players;
  const counts=roleCounts(['wolf','seer','seer','guard','fox']);
  const settings={preset:'custom',counts};
  assert.throws(()=>action(room,guest,'preset',settings),/村主/);
  action(room,host,'preset',settings);
  assert.deepEqual(view(room,guest).customCounts,counts);
  assert.throws(()=>action(room,host,'start'));
  const fifth=addPlayer(room,'五人目'), extra=addPlayer(room,'六人目');
  assert.throws(()=>action(room,host,'start'),/あと1人分/);
  assert(room.players.every(p=>p.role===null));
  leave(room,extra,1000);
  fifth.connected=false;assert.throws(()=>action(room,host,'start'));fifth.connected=true;
  action(room,host,'start');
  assert.deepEqual(roleCounts(room.players.map(p=>p.role)),counts);
  for (const seer of room.players.filter(p=>p.role==='seer')) {
    assert.equal(seer.notes.length,1);
    assert(room.players.some(other=>other!==seer && !['wolf','fox'].includes(other.role) && seer.notes[0].includes(other.name)));
    assert(view(room,seer).players.every(p=>p.role===null));
  }
  assert.throws(()=>action(room,host,'preset',settings));
  timeUp(room);action(room,host,'vote');
  const wolf=room.players.find(p=>p.role==='wolf');
  for (const voter of room.players) choose(room,voter.id,voter===wolf?room.players.find(p=>p!==wolf).id:wolf.id);
  assert.equal(room.winner,'妖狐');
  action(room,host,'again');
  assert.equal(room.preset,'custom');assert.deepEqual(room.customCounts,counts);
  action(room,host,'preset',{preset:'standard'});action(room,host,'start');
  assert.deepEqual(roleCounts(room.players.map(p=>p.role)),roleCounts(lineup(5,'standard')));
});
test('invalid counts cannot overwrite a draft; twenty seats can play without a seer',()=>{
  const room=roomOf(20), [host]=room.players;
  const counts={...roleCounts([]),wolf:4,citizen:9,traitor:3,baker:2,fox:2};
  action(room,host,'preset',{preset:'custom',counts});
  const invalid=[null,[], {...counts,extra:0}, {...counts,citizen:'9'}, {...counts,baker:-1},
    {...counts,citizen:9.5}, {...counts,citizen:21}, {...counts,citizen:10}];
  for(const bad of invalid) {
    assert.throws(()=>action(room,host,'preset',{preset:'custom',counts:bad}));
    assert.deepEqual(room.customCounts,counts);
  }
  action(room,host,'start');
  assert.deepEqual(roleCounts(room.players.map(p=>p.role)),counts);
  assert(room.players.every(p=>!p.notes.length));
});

test('standard nine, role secrecy, initial white and host-only decisions',()=>{
  const r=standardRoom();
  const [host,guest]=r.players;
  assert.throws(()=>action(r,guest,'start'));
  action(r,host,'start'); assert.equal(r.phase,'night');
  assert.deepEqual(r.players.map(p=>p.role).sort(),lineup(9,'standard').sort());
  const wolves=r.players.filter(p=>p.role==='wolf');
  for(const p of r.players) {
    const s=view(r,p);assert.equal(s.role,p.role);
    assert.deepEqual(s.players.filter(o=>o.role).map(o=>o.id),p.role==='wolf'?wolves.map(w=>w.id):[]);
    assert.equal(s.notes.length,p.role==='seer'?1:0);
    assert(!('choices' in s));
  }
  assert.throws(()=>addPlayer(r,'途中参加'));assert.throws(()=>act(r,host,{type:'vote',turn:0},1001));
});
test('twenty seats can play, the twenty-first is refused, and a vacant seat can be reused',()=>{
  const r = standardRoom(20);
  assert.throws(() => addPlayer(r,'21人目'), /満員/);
  leave(r,r.players[19],1000);
  assert.equal(addPlayer(r,'交代参加').id,20);
  action(r,r.players[0],'start');
  const count = role => r.players.filter(p => p.role === role).length;
  assert.equal(count('wolf'),4);
  assert.equal(count('citizen'),12);
  for (const role of ['seer','guard','medium','traitor']) assert.equal(count(role),1);
});
test('every supported village size has the specified number of seats and wolves in each preset',()=>{
  const wolfCounts = [1,1,1,2,2,2,2,3,3,3,3,3,4,4,4,4]; // 5 through 20 players
  for (const preset of ['standard','baker','fox']) {
    for (let count = preset === 'fox' ? 7 : 5; count <= 20; count++) {
      const deck = lineup(count,preset);
      assert.equal(deck.length,count);
      assert.equal(deck.filter(role => role === 'wolf').length,wolfCounts[count-5]);
      if (preset !== 'standard') assert.equal(deck.filter(role => role === preset).length,1);
    }
  }
});
test('lobby counts and absent players, preset limits and duplicate names',()=>{
  const r=roomOf(4),[host]=r.players;
  assert.throws(()=>action(r,host,'start'));assert.throws(()=>addPlayer(r,host.name));
  assert.throws(()=>addPlayer(r,'   '));assert.throws(()=>addPlayer(r,'x'.repeat(17)));
  const next=addPlayer(r,'新しい人'); next.connected=false;
  assert.throws(()=>action(r,host,'start')); next.connected=true;
  action(r,host,'preset',{preset:'fox'});assert.throws(()=>action(r,host,'start'));
  action(r,host,'preset',{preset:'baker'});action(r,host,'start');
  timeUp(r);assert(r.log.some(v=>v.includes('パン'))); assert(r.players.some(p=>p.role==='baker'));
});
test('restricted voice matrix, including dead listeners',()=>{
  const r=fixture(['wolf','wolf','traitor','citizen']);const [w1,w2,h,dead]=r.players; dead.alive=false;
  assert(canHear(r,w1,w2)); assert(!canHear(r,w1,h));assert(!canHear(r,w1,dead));assert(!canHear(r,dead,w2));
  r.phase='day';assert(canHear(r,h,dead));assert(!canHear(r,dead,h));
  r.phase='vote';assert(!canHear(r,w1,w2));
  for(const phase of ['lobby','ended']){r.phase=phase;assert(canHear(r,dead,h));}
});
test('a tie has one runoff, rematched ballots are secret and stale votes cannot carry over',()=>{
  const r=fixture(['wolf','seer','guard','citizen','citizen'],'vote');
  choose(r,1,2);choose(r,2,1);choose(r,3,1);choose(r,4,2);choose(r,5,3);
  assert.equal(r.phase,'defense');timeUp(r);timeUp(r);
  assert.equal(r.phase,'vote');assert.deepEqual(r.runoff.sort(),[1,2]);assert.equal(r.choices.size,0);
  assert.throws(()=>choose(r,3,5));choose(r,1,2);choose(r,2,1);timeUp(r);
  assert([1,2].includes(r.executed));assert.equal(r.players.filter(p=>!p.alive).length,1);
});
test('ballot history publishes final choices after the count, defends tied seats in order, then runs off once',()=>{
  const r=fixture(['wolf','seer','guard','citizen','citizen'],'vote'), [a,b,c,d,e]=r.players;
  choose(r,1,3);choose(r,1,2);choose(r,2,1);choose(r,3,1);choose(r,4,2);
  assert.deepEqual(view(r,e).votes,[]);
  choose(r,5,3);
  const board=view(r,c);
  assert.equal(r.phase,'defense');assert.equal(r.deadline,31_000);
  assert.deepEqual(board.appealQueue,[1,2]);
  assert.deepEqual(board.votes[0].rows.map(row=>row.target),[2,1,1,2,3]);
  assert.equal(board.votes[0].runoff,false);assert.equal(board.choice,null);
  assert(!('graveRows' in board.votes[0]));assert(!('recap' in board));
  assert.throws(()=>choose(r,3,1));assert.throws(()=>action(r,d,'nextSpeaker'));
  assert(canHear(r,a,e));assert(!canHear(r,e,a));assert.throws(()=>action(r,b,'say',{text:'先に話す'}));
  action(r,a,'say',{text:'私が占い師です'});action(r,a,'nextSpeaker');
  assert(canHear(r,b,e));timeUp(r);assert.equal(r.phase,'vote');assert.deepEqual(r.appealQueue,[]);
  assert.throws(()=>choose(r,3,4));choose(r,1,2);choose(r,2,1);timeUp(r);
  const [,runoff]=view(r,d).votes;
  assert(runoff.runoff);assert.deepEqual(runoff.rows.map(row=>row.target),[2,1,null,null,null]);
  assert([1,2].includes(r.executed));assert.match(runoff.result,/抽選/);
});
test('disconnected defense candidates are skipped; grave ballots are attributed only at game end',()=>{
  const r=fixture(['wolf','citizen','citizen','citizen','墓場の司祭','citizen'],'vote');
  const [a,b,,,priest,f]=r.players;priest.alive=false;priest.fx.graveVote=true;
  choose(r,1,2);choose(r,2,1);choose(r,3,2);choose(r,5,1);
  b.connected=false;timeUp(r);
  assert.deepEqual(view(r,a).appealQueue,[1,2]);
  assert(!view(r,a).votes[0].rows.some(v=>v.voter===priest.id));
  a.connected=false;assert(advance(r,1001));assert.equal(r.phase,'vote');
  choose(r,6,1);timeUp(r);assert.equal(r.phase,'ended');
  assert.deepEqual(view(r,f).votes[0].rows.at(-1),{voter:5,target:1});
});
test('living and dead have separate night audiences for every combination of voice and text settings',()=>{
  const r=fixture(['wolf','wolf','蘇る人狼','citizen','citizen']);
  const [wolf,mate,ghost,other,observer]=r.players;ghost.alive=other.alive=false;ghost.fx.reviveDay=3;
  assert.equal(r.moderation.afterlifeVoice,false);assert.equal(r.moderation.afterlifeChat,true);
  for(const text of [false,true])for(const voice of [false,true]){
    Object.assign(r.moderation,{afterlifeChat:text,afterlifeVoice:voice});
    const g=view(r,ghost);
    assert.equal(canHear(r,ghost,other,'afterlife'),text);
    assert.equal(g.channel,voice?'afterlife':null);assert.equal(g.chatChannel,text?'afterlife':null);
    assert.deepEqual(g.voicePeers,voice?[other.id]:[]);assert.deepEqual(g.chatPeers,text?[other.id]:[]);
    assert.deepEqual(view(r,wolf).voicePeers,[mate.id]);
    for(const medium of ['voice','text']){
      for(const p of [wolf,mate,observer]){
        assert(!canHear(r,p,ghost,medium));assert(!canHear(r,ghost,p,medium));
      }
    }
    assert.throws(()=>action(r,ghost,'talkChannel',{channel:'wolves'}));assert.throws(()=>action(r,wolf,'talkChannel',{channel:'afterlife'}));
    assert.throws(()=>action(r,ghost,'say',{text:'夜の秘密'}));
  }
  other.alive=true;assert.deepEqual(view(r,ghost).chatPeers,[]);other.alive=false;
  for(const phase of ['day','appeal','defense','vote','judgment','opening']){
    r.phase=phase;r.appealQueue=[wolf.id];assert.equal(view(r,ghost).chatChannel,null);assert.equal(view(r,ghost).channel,null);
    assert.deepEqual(view(r,ghost).factionChats,[{id:'afterlife',members:[ghost.id,other.id]}]);
    assert(canHear(r,ghost,other,'afterlife'));
    assert(!canHear(r,ghost,wolf,'afterlife'));assert(!canHear(r,wolf,ghost,'afterlife'));
  }
  other.fx.cause='仮死';assert(!canHear(r,other,ghost,'afterlife'));
  other.alive=true;assert(!canHear(r,ghost,other,'afterlife'));
  r.phase='lobby';
  const flags={afterlifeChat:false,afterlifeVoice:true,showVotes:false};
  assert.throws(()=>action(r,mate,'moderation',{...r.moderation,...flags}));
  assert.throws(()=>action(r,wolf,'moderation',{...r.moderation,afterlifeVoice:'true'}));
  action(r,wolf,'moderation',{...r.moderation,...flags});
  r.phase='ended';action(r,wolf,'again');
  for(const key of Object.keys(flags))assert.equal(r.moderation[key],flags[key]);
});
test('reports may contradict actual readings; recap contains resolved actions only after play and clears on rematch',()=>{
  const r=fixture(['wolf','seer','guard','citizen','medium','citizen'],'day'), [a,b,c,d]=r.players;
  action(r,a,'claim',{role:'seer'});action(r,a,'report',{kind:'seer',target:c.id,result:'black'});
  action(r,d,'claim',{role:'medium'});action(r,d,'report',{target:b.id,result:'white'});
  action(r,c,'say',{text:'雑談は感想戦に入れない'});
  for(const extra of [{kind:'seer',target:999,result:'black'},{kind:'scan',target:c.id,result:'white'},{kind:'seer',target:b.id,result:'wolf'}])assert.throws(()=>action(r,a,'report',extra));
  assert.deepEqual(view(r,b).reports[0],{from:1,day:1,target:3,kind:'seer',result:'black'});
  action(r,a,'vote');timeUp(r);assert.equal(r.phase,'night');
  assert.throws(()=>action(r,a,'report',{kind:'seer',target:c.id,result:'white'}));
  choose(r,1,2);choose(r,1,4);choose(r,2,1);choose(r,3,4);timeUp(r);
  assert(d.alive);assert(!('recap' in view(r,c)));
  action(r,a,'vote');choose(r,3,1);timeUp(r);assert.equal(r.phase,'ended');
  const recap=view(r,c).recap.map(e=>e.text).join('\n');
  assert.match(recap,/参加者1さん「参加者3さんは黒」（占い結果の自己申告）/);assert.match(recap,/護衛：参加者3 → 参加者4/);
  assert.match(recap,/人狼の襲撃：参加者1 → 参加者4/);assert.doesNotMatch(recap,/人狼の襲撃：参加者1 → 参加者2/);
  assert.match(recap,/襲撃を阻止：参加者4/);assert.match(recap,/参加者1 は人狼です/);assert.doesNotMatch(recap,/雑談/);
  action(r,a,'again');assert.deepEqual(r.recap,[]);assert.deepEqual(r.reports,[]);assert.deepEqual(r.votes,[]);
});
test('白黒の報告は公開COに従い、自分を選べず、名乗り直す前の種類も記録に残る',()=>{
  const r=fixture(['wolf','seer','medium','guard','黒い占い師','魔法少女'],'day');
  const [reporter,target]=r.players;
  const claim=role=>action(r,reporter,'claim',{role});
  const report=(kind,id=target.id)=>action(r,reporter,'report',{kind,target:id,result:'white'});
  assert.throws(()=>report('seer'),/先に/);
  claim('seer');
  assert.throws(()=>report('seer',reporter.id),/自分以外/);
  assert.throws(()=>report('medium'),/名乗っている役職/);
  report();
  claim('medium');
  assert.throws(()=>report('seer'),/名乗っている役職/);
  report();
  claim('guard');assert.throws(()=>report('seer'),/先に/);
  claim('黒い占い師');report();
  claim('魔法少女');report('seer');report('medium');
  assert.throws(()=>report(),/名乗っている役職/);
  claim(null);assert.throws(()=>report('medium'),/先に/);
  assert.deepEqual(view(r,target).reports.map(r=>r.kind),['seer','medium','seer','seer','medium']);
});
test('別の日に追加した占い・霊能の公開報告には、判定日と報告日がそれぞれ残る',()=>{
  const r=fixture(['seer','medium','wolf','citizen','citizen'],'day');
  const [seer,medium,wolf]=r.players;
  for(const p of [seer,medium]){
    action(r,p,'claim',{role:p.role});
    action(r,p,'report',{resultDay:0,target:wolf.id,result:'white'});
  }
  r.day=3;
  for(const p of [seer,medium]){
    action(r,p,'report',{resultDay:1,target:5,result:'black'});
    assert.throws(()=>action(r,p,'report',{resultDay:p===seer?3:4,target:4,result:'white'}));
    action(r,p,'claim',{role:null});
  }
  assert.deepEqual(view(r,wolf).reports.map(m=>[m.from,m.day,m.resultDay,m.target,m.result]),
    [[1,1,0,3,'white'],[2,1,0,3,'white'],[1,3,1,5,'black'],[2,3,1,5,'black']]);
});
test('村内チャットには受理した公開申告だけが手入力と同じ順番で入り、他の席からも読み返せる',()=>{
  const r=fixture(['wolf','seer','medium','citizen','citizen'],'day');
  const [bluff,reader,target]=r.players;
  reader.readings.push({day:0,target:bluff.id,result:'秘密の判定'});
  action(r,reader,'say',{text:'結果をお願いします'});
  action(r,bluff,'claim',{role:'seer'});
  action(r,bluff,'claim',{role:'seer'});
  assert.throws(()=>action(r,bluff,'report',{kind:'medium',target:target.id,result:'white'}));
  action(r,bluff,'report',{kind:'seer',resultDay:0,target:target.id,result:'white'});
  action(r,reader,'say',{text:'確認しました',replyTo:r.chat.at(-1).id});
  action(r,bluff,'claim',{role:null});
  r.phase='vote';
  assert.throws(()=>action(r,bluff,'claim',{role:'medium'}));
  const history=view(r,target).chat;
  assert.deepEqual(history.map(m=>[m.id,m.name,m.kind,m.text]),[
    [1,reader.name,undefined,'結果をお願いします'],[2,bluff.name,'claim','占い師 CO'],
    [3,bluff.name,'report','占い結果を報告　'+target.name+' → 白（初夜）'],
    [4,reader.name,undefined,'確認しました'],[5,bluff.name,'claim','COを撤回'],
  ]);
  assert.deepEqual(history[3].quote,{name:bluff.name,text:history[2].text});
  assert.deepEqual(view(r,reader).chat,history);
  assert(!JSON.stringify(history).includes('秘密の判定'));
  r.phase='day';
  for(let i=0;i<100;i++) action(r,bluff,'say',{text:'発言'+i});
  assert.equal(r.chat.length,100);
  assert.equal(r.chat[0].id,6);
  assert.throws(()=>action(r,reader,'say',{text:'古い投稿への返信',replyTo:3}));
});
test('村への返信は同じ村の公開発言から引用を作り、無効な返信先は発言に残さない',()=>{
  const r=fixture(['wolf','seer','citizen','citizen','citizen'],'day');
  action(r,r.players[0],'say',{text:'最初の発言'});
  action(r,r.players[1],'say',{text:'返信',replyTo:r.chat[0].id,quote:{name:'他の人',text:'別の文'}});
  assert.deepEqual(r.chat[1].quote,{name:r.players[0].name,text:'最初の発言'});
  assert.throws(()=>action(r,r.players[1],'say',{text:'返信',replyTo:3}));
  assert.equal(r.chat.length,2);
});
test('初夜の襲撃先はCPUだけで、初日白出しと自動襲撃は入力期限にかからない',()=>{
  const r=standardRoom(9), host=r.players[0];
  action(r,host,'moderation',{...r.moderation,powerTimeout:true});
  action(r,host,'start');
  assert.equal(r.phase,'night');assert.equal(r.day,0);
  const wolves=r.players.filter(p=>p.role==='wolf'), seer=r.players.find(p=>p.role==='seer'), guard=r.players.find(p=>p.role==='guard');
  const reading=view(r,seer).readings[0];
  assert.match(reading,/初日占い.*（白）/);
  assert.deepEqual(view(r,seer).powers,[]);assert(!view(r,seer).powerRequired);
  assert.throws(()=>choose(r,seer.id,guard.id));
  assert.throws(()=>action(r,seer,'power',{ability:'scan',ids:[guard.id]}));
  assert.deepEqual(view(r,wolves[0]).targets,[0]);assert(!view(r,wolves[0]).powerRequired);
  assert.throws(()=>choose(r,wolves[0].id,seer.id));
  assert.throws(()=>action(r,wolves[0],'power',{ability:'attack',ids:[seer.id]}));
  choose(r,wolves[0].id,0);
  assert.deepEqual(view(r,wolves[1]).packVotes,[{from:wolves[0].id,targets:[0]}]);
  action(r,wolves[0],'cancelPower',{ability:'attack'});
  action(r,guard,'power',{ability:'guard',ids:[seer.id]});
  timeUp(r);
  assert.equal(r.day,1);assert.equal(r.phase,'day');
  assert(r.players.every(p=>p.alive));assert.equal(guard.fx.guarded,seer.id);
  assert(r.news.some(e=>e.kind==='nightLoss' && e.day===1 && e.text.includes('初日犠牲者（CPU）')));
  assert.deepEqual(view(r,seer).readings,[reading]);
  action(r,host,'scene',{phase:'night'});
  assert(view(r,seer).powers.some(a=>a.id==='scan'));assert(view(r,wolves[0]).targets.includes(seer.id));
  assert(!view(r,wolves[0]).targets.includes(0));
});

test('初日自由占いは確定直後に一度だけ本人に届き、魔法少女も同じ晩に行動を上書きできない',async()=>{
  const {publicBoard}=await import('../public/board.js');
  const r=roomOf(7), host=r.players[0];
  action(r,host,'preset',{preset:'custom',counts:{wolf:1,seer:1,'魔法少女':1,citizen:4}});
  assert.throws(()=>action(r,host,'moderation',{...r.moderation,firstWhite:'off'}));
  action(r,host,'moderation',{...r.moderation,firstWhite:false});
  action(r,host,'start');
  const wolf=r.players.find(p=>p.role==='wolf'), seer=r.players.find(p=>p.role==='seer'), mage=r.players.find(p=>p.role==='魔法少女');
  assert.deepEqual(view(r,mage).powers,[]);
  {
    const p=seer;
    assert.deepEqual(view(r,p).readings,[]);
    choose(r,p.id,wolf.id);
    const info=view(r,p);
    assert.equal(info.phase,'night');assert.deepEqual(info.readings,['初日占い：'+wolf.name+' は人狼です（黒）。']);
    assert.deepEqual(info.powers,[]);assert.deepEqual(info.targets,[]);
    assert.throws(()=>action(r,p,'cancelPower',{ability:'scan'}));
    assert.throws(()=>action(r,p,'power',{ability:'scan',ids:[wolf.id]}));
    assert.throws(()=>choose(r,p.id,host.id));
    assert(!JSON.stringify(publicBoard(info)).includes(info.readings[0]));
    assert.deepEqual(view(r,wolf).readings,[]);
  }
  assert.throws(()=>action(r,mage,'power',{ability:'guard',ids:[seer.id]}));
  timeUp(r);
  assert.equal(view(r,seer).readings.length,1);assert.equal(view(r,mage).readings.length,0);
  action(r,host,'scene',{phase:'night'});
  assert(view(r,mage).powers.some(a=>a.id==='guard'));
  action(r,mage,'power',{ability:'scan',ids:[wolf.id]});
  assert.throws(()=>action(r,mage,'power',{ability:'guard',ids:[seer.id]}));
  assert(!view(r,mage).powers.some(a=>a.id==='scan'));
  const target=r.players.find(p=>p.role==='citizen');
  action(r,seer,'power',{ability:'scan',ids:[target.id]});
  leave(r,target,1000);
  assert.throws(()=>choose(r,seer.id,wolf.id));assert.equal(view(r,seer).readings.length,2);
  action(r,r.players.find(p=>p.id===r.host),'cut');
  assert.equal(view(r,seer).readings.length,2);
  leave(r,wolf,1000);
  action(r,r.players.find(p=>p.id===r.host),'again');
  assert.equal(r.moderation.firstWhite,false);assert.deepEqual(view(r,seer).readings,[]);
});

test('怪盗はほかの初夜役と同じ時間に選び、盗んだ占いを次の夜から使う',()=>{
  for(const firstWhite of [true,false]){
    const r=roomOf(7),host=r.players[0];
    action(r,host,'preset',{preset:'custom',counts:{wolf:1,'怪盗':1,seer:1,'番犬':1,guard:1,citizen:2}});
    action(r,host,'moderation',{...r.moderation,nightSeconds:75,firstWhite});
    action(r,host,'start');
    const find=role=>r.players.find(p=>p.role===role);
    const wolf=find('wolf'),thief=find('怪盗'),seer=find('seer'),dog=find('番犬'),guard=find('guard');
    assert.equal(r.phase,'night');assert.equal(r.deadline,76000);
    choose(r,thief.id,guard.id);
    action(r,thief,'cancelPower',{ability:'steal'});
    action(r,thief,'power',{ability:'steal',ids:[seer.id]});
    action(r,dog,'power',{ability:'owner',ids:[thief.id]});
    choose(r,guard.id,seer.id);
    if(!firstWhite)choose(r,seer.id,wolf.id);
    assert.equal(view(r,seer).readings.length,1);
    assert.throws(()=>action(r,thief,'power',{ability:'scan',ids:[wolf.id]}));
    assert(!advance(r,r.deadline-1));
    if(firstWhite)timeUp(r);else action(r,host,'scene',{phase:'day'});
    assert.equal(r.phase,'day');assert.equal(r.day,1);
    assert.equal(dog.fx.owner,thief.id);assert.equal(guard.fx.guarded,seer.id);
    assert.equal(view(r,thief).role,'seer');assert.deepEqual(view(r,thief).readings,[]);
    assert.equal(view(r,seer).role,'seer');assert.equal(seer.role,'citizen');
    assert(!view(r,seer).notes.some(line=>line.includes('盗まれ')));
    assert.equal(r.news.filter(e=>e.text.includes('初日犠牲者（CPU）')).length,1);
    action(r,host,'vote');timeUp(r);
    assert.equal(r.phase,'night');assert.equal(view(r,seer).role,'citizen');
    assert(view(r,seer).notes.some(line=>line.includes('盗まれ')));
    assert.throws(()=>choose(r,seer.id,wolf.id));
    choose(r,thief.id,wolf.id);
    assert.match(view(r,thief).readings[0],/人狼です（黒）/);
    assert.equal(view(r,seer).readings.length,1);
  }
});

test('盗まれた偽占い師の表示名と、盗まれた人狼の死亡・仲間の交代',()=>{
  for(const role of ['偽占い師','wolf']){
    const r=fixture(['wolf','怪盗',role,'citizen','citizen','citizen','citizen']);
    r.day=0;
    const [wolf,thief,target]=r.players;
    target.fx.holy=true;
    action(r,thief,'power',{ability:'steal',ids:[target.id]});
    timeUp(r);
    if(role==='偽占い師'){
      assert(target.alive);assert.equal(view(r,target).role,'seer');
      assert.equal(view(r,thief).role,'seer');assert.deepEqual(view(r,thief).readings,[]);
    }else{
      assert.equal(target.fx.cause,'盗難');assert(!target.alive);
      assert.deepEqual(view(r,wolf).pack,[wolf.id,thief.id]);
      assert.deepEqual(view(r,target).pack,[]);
    }
  }
});

test('初夜に占い師が退出した場合は継承した弟子に白出しを一度だけ届ける',()=>{
  const r=fixture(['wolf','seer','占い師の弟子','citizen','citizen','citizen']);
  r.day=0;
  const [,seer,apprentice]=r.players;
  leave(r,seer,1000);leave(r,r.players[5],1000);
  assert.equal(view(r,apprentice).role,'seer');
  assert.equal(apprentice.readings.length,1);assert.match(view(r,apprentice).readings[0],/（白）/);
  assert.deepEqual(view(r,apprentice).powers,[]);
});

test('怪盗二人が同じ役職を二重に盗んだり、別の怪盗を経由して盗んだりできない',()=>{
  for(const sameTarget of [true,false]){
    const r=fixture(['wolf','怪盗','怪盗','guard','citizen','citizen']);
    r.day=0;
    const [,first,second,guard]=r.players;
    choose(r,first.id,sameTarget?guard.id:second.id);choose(r,second.id,guard.id);
    timeUp(r);
    assert.equal([first,second].filter(p=>p.role==='guard').length,1);
    assert.equal([first,second].filter(p=>p.role==='怪盗').length,1);
    if(!sameTarget)assert.equal(first.role,'怪盗');
    assert.equal(guard.role,'citizen');assert.equal(view(r,guard).role,'guard');
  }
});

test('強欲・一途・貯蓄・見送りの人狼も初夜の襲撃先を参加者に変えられない',()=>{
  for(const [role,ability] of [['強欲な人狼','greedy'],['一途な人狼','pierce'],['ギャンブル狼','stockAttack'],['能ある人狼','spare']]){
    const r=fixture([role,'seer','citizen','citizen','citizen']);
    r.day=0;
    assert.deepEqual(view(r,r.players[0]).powers.map(a=>a.id),['attack']);
    assert.throws(()=>action(r,r.players[0],'power',{ability,ids:['spare','stockAttack'].includes(ability)?[]:[2]}));
    action(r,r.players[0],'power',{ability:'attack',ids:[0]});
    timeUp(r);
    assert(r.players.every(p=>p.alive));assert.equal(r.banked,0);
  }
});

test('role actions, private reading, guarding, fox immunity and simultaneous night outcomes',()=>{
  const r=fixture(['wolf','seer','guard','fox','medium','citizen','citizen']);
  assert.throws(()=>choose(r,3,3));assert.throws(()=>choose(r,5,1));choose(r,1,4);choose(r,2,1);timeUp(r);
  assert(r.players[3].alive);assert(r.players[1].notes[0].includes('人狼です'));
  assert.equal(view(r,r.players[5]).notes.length,0);
  timeUp(r);timeUp(r);choose(r,1,5);choose(r,3,5);choose(r,2,4);timeUp(r);
  assert(r.players[4].alive);assert(!r.players[3].alive);assert.equal(r.phase,'day');
});
test('medium receives execution result, only after votes, and end reveals seats',()=>{
  const r=fixture(['wolf','medium','citizen','traitor','guard'],'vote');
  choose(r,1,2);for(const p of r.players.slice(1))choose(r,p.id,1);
  assert.equal(r.winner,'市民陣営');assert(r.players[1].notes[0].includes('人狼でした'));
  assert(view(r,r.players[2]).players.every(p=>p.role));
  action(r,r.players[0],'again');assert.equal(r.phase,'lobby');
  assert(r.players.every(p=>!p.role && p.alive && !p.notes.length));assert(!r.winner);
});
test('human traitor counts for parity, living fox takes priority and dead players cannot act',()=>{
  const r=fixture(['wolf','traitor','citizen','fox']);
  leave(r,r.players[2],1);assert.equal(r.winner,'妖狐');
  const s=fixture(['wolf','traitor','citizen']);leave(s,s.players[2],1);assert.equal(s.winner,'人狼陣営');
  const u=fixture(['wolf','guard','citizen','citizen','citizen']);u.players[1].alive=false;
  assert.throws(()=>choose(u,2,3));
});

for (const winner of ['市民陣営', '人狼陣営']) {
  test('標準村の5〜20人で、配役から夜明け・決着・再戦まで進む：' + winner, () => {
    for (let size = 5; size <= 20; size++) {
      const r = standardRoom(size);
      const host = r.players[0];
      let now=1000;
      const send=(p,type,fields={})=>act(r,p,{type,turn:r.turn,...fields},now);
      const expire=()=>{
        assert(r.deadline>now);
        now=r.deadline;
        assert(advance(r,now));
      };
      send(host,'start');
      const seer = r.players.find(p => p.role === 'seer');
      const medium = r.players.find(p => p.role === 'medium');
      const wolves = r.players.filter(p => p.role === 'wolf');
      assert.match(view(r,seer).notes[0], /初日占い/);
      expire();
      for (let day = 1; day <= size; day++) {
        assert.equal(r.phase,'day');
        assert.equal(r.day,day);
        const living = r.players.filter(p => p.alive);
        const target = day > 1 && winner === '市民陣営'
          ? wolves.find(p => p.alive) : living.find(p => !['wolf','seer','medium'].includes(p.role)) ?? seer;
        send(seer.alive ? seer : living[0],'say',{text:'今日の投票先を相談します'});
        const evening=r.deadline;
        assert.equal(advance(r,evening-1),false);
        expire();
        assert.equal(r.phase,'vote');
        assert.equal(r.deadline-evening,100_000);
        assert.throws(() => send(living[0],'say',{text:'投票中'}));
        for (const p of living) {
          send(p,'choose',{target:p === target ? living.find(other => other !== p).id : target.id});
        }
        assert.equal(target.alive,false);
        assert.equal(r.votes.at(-1).rows.length,living.length);
        if (medium?.alive) assert.match(medium.notes.at(-1), new RegExp(target.name+' は'+(target.role==='wolf'?'人狼でした':'人狼ではありませんでした')));
        if (r.phase === 'ended') break;
        assert.equal(r.phase,'night');
        const wolf = wolves.find(p => p.alive);
        const prey = r.players.find(p => p.alive && p.role !== 'wolf' && p !== seer && p !== medium && p.role !== 'guard') ?? seer;
        const guard = r.players.find(p => p.alive && p.role === 'guard' && p !== prey);
        if (seer.alive) send(seer,'power',{ability:'scan',ids:[wolf.id]});
        for (const w of wolves.filter(p => p.alive)) send(w,'power',{ability:'attack',ids:[prey.id]});
        if (guard && winner === '市民陣営') send(guard,'power',{ability:'guard',ids:[prey.id]});
        assert.equal(r.deadline-now,120_000);
        assert.equal(advance(r,r.deadline-1),false);
        expire();
        assert.equal(prey.alive,!!guard && winner === '市民陣営');
        if (seer.alive) assert.match(seer.notes.at(-1),new RegExp(wolf.name+' は人狼です'));
        if (r.phase === 'ended') break;
      }
      assert.equal(r.phase,'ended');
      assert.equal(r.winner,winner);
      for (const p of view(r,host).players) {
        assert.equal(p.won,['wolf','traitor'].includes(p.role) === (winner === '人狼陣営'));
      }
      send(host,'again');
      assert.equal(r.phase,'lobby');
      assert.equal(r.day,0);
      assert.equal(r.players.every(p => p.alive && !p.role && !p.notes.length),true);
    }
  });
}

test('three tied finalists defend once, then only surviving finalists enter the no-ballot lottery',()=>{
  const r=fixture(['wolf','citizen','citizen','citizen','citizen','citizen','citizen'],'vote');
  choose(r,1,2);choose(r,2,3);choose(r,3,4);timeUp(r);
  const speakers=[];
  while(r.phase==='defense'){
    speakers.push(r.appealQueue[0]);timeUp(r);
  }
  assert.deepEqual(speakers,[2,3,4]);
  assert.deepEqual(view(r,r.players[0]).targets,[2,3,4]);
  timeUp(r);
  assert([2,3,4].includes(r.executed));
  assert(r.news.some(e=>e.text.includes('抽選')));
  assert.equal(r.votes.length,2);
});

test('lobby rules stay fixed through recap and hide individual ballots on every seat and on broadcast', async()=>{
  const {publicBoard}=await import('../public/board.js');
  const r=standardRoom(7), [h,g]=r.players;
  assert.equal(r.moderation.powerTimeout,false);assert.equal(r.moderation.showVotes,true);
  assert.throws(()=>action(r,g,'moderation',{...r.moderation,showVotes:false}),/村主/);
  assert.throws(()=>action(r,h,'moderation',{...r.moderation,powerTimeout:1}));
  action(r,h,'moderation',{...r.moderation,showVotes:false});
  action(r,h,'start');timeUp(r);
  assert.throws(()=>action(r,h,'moderation',{...r.moderation,showVotes:true}));
  const victim=r.players.find(p=>p!==h && p.role!=='wolf');
  action(r,h,'vote');choose(r,1,victim.id);timeUp(r);
  for(const phase of ['night','ended']){
    r.phase=phase;
    for(const player of r.players){
      const state=view(r,player);
      assert.deepEqual(state.votes,[]);
      const board=publicBoard(state);assert.deepEqual(board.ballots,[]);assert(board.news.some(e=>e.text.includes(victim.name)));
      assert(state.news.some(e=>e.text.includes(victim.name) && e.text.includes('処刑')));
    }
  }
  action(r,h,'again');assert.equal(r.moderation.showVotes,false);
});

test('a host can unseat a lobby seat that will not return, then start with the people present',()=>{
  const r=roomOf(6), [host,guest,gone]=r.players;
  action(r,host,'preset',{preset:'custom',counts:roleCounts(lineup(5,'standard'))});
  gone.connected=false;
  assert.throws(()=>action(r,host,'start'),/全員が接続/);
  assert.throws(()=>action(r,guest,'unseat',{target:gone.id}),/村主/);
  assert.throws(()=>action(r,host,'unseat',{target:guest.id}),/接続中/);
  for(const target of [host.id,99,undefined])assert.throws(()=>action(r,host,'unseat',{target}),/外す席/);
  assert.equal(r.players.length,6);
  action(r,host,'unseat',{target:gone.id});
  assert(gone.left);assert.deepEqual(r.players.map(p=>p.id),[1,2,4,5,6]);assert.equal(r.host,host.id);
  action(r,host,'start');assert.notEqual(r.phase,'lobby');
  guest.connected=false;
  assert.throws(()=>action(r,host,'unseat',{target:guest.id}));
  assert(guest.alive && !guest.left);assert.equal(r.players.length,5);
});

test('natural ability deadlines distinguish skipped, unavailable, passive and shared wolf actions',()=>{
  const r=fixture(['wolf','wolf','seer','guard','medium','citizen','暗殺者','citizen','citizen','citizen']);
  const [w,mate,seer,guard,medium,prey,assassin]=r.players;
  assassin.fx.used.kill=true;
  r.moderation.powerTimeout=true;
  action(r,w,'power',{ability:'attack',ids:[prey.id]});
  action(r,seer,'power',{ability:'scan',ids:[w.id]});
  action(r,guard,'power',{ability:'guard',ids:[seer.id]});
  action(r,guard,'cancelPower',{ability:'guard'});
  assert.equal(advance(r,r.deadline-1),false);timeUp(r);
  assert(w.alive && mate.alive && seer.alive && medium.alive && assassin.alive);
  assert.equal(guard.fx.cause,'突然死');assert.equal(prey.fx.cause,'人狼の襲撃');
  assert.equal(r.day,2);assert.match(view(r,seer).readings.at(-1),/参加者1 は人狼です/);
  assert.deepEqual(view(r,w).readings,[]);
  // 突然死なしの村では、何も選ばなくても時間切れで脱落しない。噛み先が未入力の夜は抽選で一人が襲われる。
  const off=fixture(['wolf','seer','guard','medium','citizen']);timeUp(off);
  assert(off.players[0].alive);assert(!off.players.some(p=>p.fx.cause==='突然死'));
  assert.deepEqual(off.players.filter(p=>!p.alive).map(p=>p.fx.cause),['人狼の襲撃']);
  const opening=fixture(['wolf','番犬','citizen','citizen','citizen']);
  opening.day=0;
  opening.moderation.powerTimeout=true;timeUp(opening);
  assert.equal(opening.players[1].fx.cause,'突然死');assert.equal(opening.players[1].fx.owner,undefined);
});

test('a host can cut early without a timeout penalty, jump phases, and extend the first two discussions within one budget',()=>{
  const r=fixture(['wolf','seer','citizen','citizen','citizen'],'day'), [host,guest]=r.players;
  Object.assign(r.moderation,{extensions:2,powerTimeout:true});
  for(const [type,fields] of [['cut',{}],['extend',{}],['scene',{phase:'night'}]])assert.throws(()=>action(r,guest,type,fields),/村主/);
  const before=r.deadline;action(r,host,'extend');assert.equal(r.deadline,before+60_000);
  action(r,host,'scene',{phase:'night'});assert.equal(r.deadline,121_000);
  action(r,host,'power',{ability:'attack',ids:[5]});
  action(r,host,'cut');assert.equal(r.day,2);assert(guest.alive && host.alive);
  action(r,host,'extend');assert.throws(()=>action(r,host,'extend'));
  action(r,host,'scene',{phase:'vote'});choose(r,1,3);
  action(r,host,'scene',{phase:'day'});
  assert.equal(r.choices.size,0);assert(r.players[2].alive);
  action(r,host,'scene',{phase:'night'});action(r,host,'power',{ability:'attack',ids:[4]});action(r,host,'cut');assert.equal(r.day,3);
  r.moderation.extensions=5;assert.throws(()=>action(r,host,'extend'));
});

test('every recommended lineup fits its head count, differs from the others, and plays to an end',()=>{
  assert(recommendations.length>=10);
  assert.equal(new Set(recommendations.map(([id])=>id)).size,recommendations.length);
  for(const [id,name,note,min] of recommendations)assert(/^[a-z]+$/.test(id) && name && note.endsWith('。') && min>=5 && min<=9,id);
  assert.equal(recommended('unknown',9),null);
  for(const bad of [4,21,7.5,'9',null])assert.equal(recommended('standard',bad),null);
  for(let n=5;n<=20;n++){
    const seen=new Map();
    for(const [id,,,min] of recommendations){
      const counts=recommended(id,n);
      if(n<min){assert.equal(counts,null,id+n);continue;}
      assert(counts,id+n);
      assert.equal(seatsIn(counts),n,id+n);
      assert.equal(customProblem(counts,n),'',id+n);
      assert(Object.keys(counts).every(role=>Object.hasOwn(roles,role)));
      const key=JSON.stringify(counts);
      assert(!seen.has(key),n+'人で'+id+'と'+seen.get(key)+'が同じ配役');seen.set(key,id);
      // 画面と同じ形（0人の役職を除く）で保存し、誰も操作しなくても決着まで進む。
      const r=roomOf(n), host=r.players[0];
      action(r,host,'preset',{preset:'custom',counts:Object.fromEntries(Object.entries(counts).filter(([,v])=>v))});
      assert.deepEqual(roleCounts(lineup(n,'custom',r.customCounts)),counts);
      action(r,host,'start');
      let now=1000;
      for(let step=0;step<400 && r.phase!=='ended';step++){now=Math.max(now+1,r.deadline);advance(r,now);}
      assert.equal(r.phase,'ended',id+n);
    }
    // 5人でも4通り、9人からは全部の配役を選べる。
    assert(seen.size>=4);
    if(n>=9)assert.equal(seen.size,recommendations.length);
  }
  // おなじみの3つは、これまでの人数別の例と同じ配役のまま（妖狐の村は14人から背徳者が加わる）。
  for(const n of [5,9,13,20])for(const id of ['standard','baker'])assert.deepEqual(recommended(id,n),roleCounts(lineup(n,id)));
  for(const n of [7,10,13])assert.deepEqual(recommended('fox',n),roleCounts(lineup(n,'fox')));
  assert.equal(recommended('fox',14)['背徳者'],1);
});

test('the host sets the vote and night lengths freely, and both default to 100 and 120 seconds',()=>{
  const r=standardRoom(5), [host,guest]=r.players;
  assert.equal(r.moderation.voteSeconds,100);assert.equal(r.moderation.nightSeconds,120);
  assert.throws(()=>action(r,guest,'moderation',{...r.moderation,voteSeconds:60}),/村主/);
  for(const bad of [9,601,45.5,'60',null,NaN]){
    assert.throws(()=>action(r,host,'moderation',{...r.moderation,voteSeconds:bad}),/10〜600秒/);
    assert.throws(()=>action(r,host,'moderation',{...r.moderation,nightSeconds:bad}),/10〜600秒/);
  }
  assert.equal(r.moderation.voteSeconds,100);
  // 古い画面は新しい項目を送ってこない。その時は今の値を保つ。
  action(r,host,'moderation',{...r.moderation,voteSeconds:45,nightSeconds:200});
  action(r,host,'moderation',{appeals:'off',seconds:60,discussion:2});
  assert.equal(r.moderation.voteSeconds,45);assert.equal(r.moderation.nightSeconds,200);assert.equal(r.moderation.discussion,2);
  assert.equal(view(r,guest).moderation.voteSeconds,45);
  action(r,host,'start');assert.equal(r.phase,'night');assert.equal(r.deadline,201_000);
  action(r,host,'cut');assert.equal(r.phase,'day');assert.equal(r.deadline,121_000);
  action(r,host,'vote');assert.equal(r.phase,'vote');assert.equal(r.deadline,46_000);
  // 同票の決選投票も同じ長さ。弁明は一人30秒のまま。
  const [a,b,c,d,e]=r.players;
  for(const [voter,target] of [[a,b],[b,a],[c,a],[d,b]])action(r,voter,'choose',{target:target.id});
  action(r,e,'choose',{target:c.id});
  assert.equal(r.phase,'defense');assert.equal(r.deadline,31_000);
  action(r,host,'nextSpeaker');action(r,host,'nextSpeaker');
  assert(r.phase==='vote' && r.runoff.length);assert.equal(r.deadline,46_000);
  // 夜は決めた長さになる。対戦が始まったら変えられない。
  action(r,host,'scene',{phase:'night'});assert.equal(r.phase,'night');assert.equal(r.deadline,201_000);
  assert.throws(()=>action(r,host,'moderation',{...r.moderation,nightSeconds:60}));
  // 再戦しても設定は残る。
  r.phase='ended';action(r,host,'again');
  assert.equal(r.moderation.voteSeconds,45);assert.equal(r.moderation.nightSeconds,200);
});

test('day extensions are budgeted per span of days: 1-2, 3-4, 5-6, and 7 onward',()=>{
  const lobby=standardRoom(5), boss=lobby.players[0];
  assert.deepEqual(extensionBands.map(([key])=>lobby.moderation[key]),[0,0,0,0]);
  for(const [key] of extensionBands)for(const bad of [-1,1.5,'2',null,NaN]){
    assert.throws(()=>action(lobby,boss,'moderation',{...lobby.moderation,[key]:bad}),/延長回数/);
  }
  action(lobby,boss,'moderation',{...lobby.moderation,extensions:1,extensions3:2,extensions5:0,extensions7:3});
  action(lobby,boss,'moderation',{appeals:'off',seconds:60,discussion:4});
  assert.deepEqual(extensionBands.map(([key])=>lobby.moderation[key]),[1,2,0,3]);

  const r=fixture(['wolf','seer','citizen','citizen','citizen'],'day'), [host,guest]=r.players;
  Object.assign(r.moderation,{extensions:1,extensions3:2,extensions5:0,extensions7:3});
  const left=()=>view(r,guest).extensionsLeft;
  const extend=()=>{const before=r.deadline;action(r,host,'extend');assert.equal(r.deadline,before+60_000);};
  const day=n=>{r.day=n;r.phase='day';};
  // 1・2日目は合わせて1回。1日目に使うと2日目には残らない。
  assert.equal(left(),1);extend();assert.equal(left(),0);assert.throws(()=>action(r,host,'extend'));
  day(2);assert.equal(left(),0);assert.throws(()=>action(r,host,'extend'));
  // 3・4日目は合わせて2回。前の区切りの使い残しや使い切りは持ち越さない。
  day(3);assert.equal(left(),2);extend();
  day(4);assert.equal(left(),1);extend();assert.throws(()=>action(r,host,'extend'));
  // 0回の区切りでは延長できない。
  day(5);assert.equal(left(),0);assert.throws(()=>action(r,host,'extend'));
  day(6);assert.throws(()=>action(r,host,'extend'));
  // 7日目から後は、何日目でも同じ3回を分け合う。
  day(7);assert.equal(left(),3);extend();
  day(9);assert.equal(left(),2);extend();
  day(12);assert.equal(left(),1);extend();assert.equal(left(),0);assert.throws(()=>action(r,host,'extend'));
  // 昼以外では延長できない。村主以外も延長できない。
  r.extensionsUsed[3]=0;assert.throws(()=>action(r,guest,'extend'),/村主/);
  r.phase='vote';assert.throws(()=>action(r,host,'extend'));
  // 再戦すると使った回数は戻る。
  r.phase='ended';action(r,host,'again');
  assert.deepEqual(r.extensionsUsed,[0,0,0,0]);assert.equal(view(r,host).extensionsLeft,1);
});

test('a single wolf vote suffices and the wolf-only audience is private across all turns',()=>{
  const r=fixture(['wolf','wolf','wolf','citizen','ささやく狂人','citizen','citizen','citizen','citizen','citizen']);
  const [a,b,c,villager,ally,prey]=r.players;
  for(const phase of ['opening','day','appeal','defense','vote','night','judgment']){
    r.phase=phase;
    assert.deepEqual(view(r,a).pack,[1,2,3,5]);assert.deepEqual(view(r,ally).pack,[1,2,3,5]);
    assert(canHear(r,a,c,'pack'));assert(!canHear(r,a,villager,'pack'));assert(canHear(r,a,ally,'pack'));
  }
  r.phase='night';action(r,a,'power',{ability:'attack',ids:[prey.id]});
  assert.deepEqual(view(r,b).packVotes,[{from:a.id,targets:[prey.id]}]);
  assert.deepEqual(view(r,villager).packVotes,[]);timeUp(r);assert(!prey.alive);
  r.phase='night';choose(r,1,4);choose(r,2,4);choose(r,3,5);timeUp(r);
  assert.notEqual(villager.alive,ally.alive);
  b.alive=false;assert(!canHear(r,a,b,'pack'));assert.deepEqual(view(r,b).pack,[]);
  r.phase='ended';assert(!canHear(r,a,c,'pack'));
});

test('an enabled vote-time power gets its full input window even when everyone has voted',()=>{
  for(const usePower of [false,true]){
    const r=fixture(['wolf','狼少年','citizen','citizen','citizen','citizen'],'vote');
    r.moderation.powerTimeout=true;
    for(const p of r.players)choose(r,p.id,p.id===6?5:6);
    assert.equal(r.phase,'vote');
    if(usePower)action(r,r.players[1],'power',{ability:'disguise',ids:[3]});
    else timeUp(r);
    assert.equal(r.players[1].alive,usePower);assert.equal(r.phase,'night');
  }
});
test('jumping from defense to voting keeps the runoff candidates and drops old ballots',()=>{
  const r=fixture(['wolf','citizen','citizen','citizen','citizen','citizen'],'vote');
  choose(r,1,2);choose(r,2,3);timeUp(r);
  action(r,r.players[0],'scene',{phase:'vote'});
  assert.deepEqual(view(r,r.players[0]).targets,[2,3]);assert.equal(r.choices.size,0);
  choose(r,1,2);timeUp(r);assert.equal(r.executed,2);assert(r.votes[1].runoff);
});

test('投票中に退出があると、その人への票は選び直しになり、残り全員がそろえばすぐ開票する',()=>{
  const r=fixture(['wolf','seer','citizen','citizen','citizen','citizen'],'vote');
  choose(r,1,3);choose(r,2,3);choose(r,3,1);choose(r,4,1);choose(r,5,3);
  assert.equal(r.phase,'vote');
  leave(r,r.players[5],1000);
  assert.equal(r.phase,'night');assert.equal(r.executed,3);
  const again=fixture(['wolf','seer','citizen','citizen','citizen','citizen'],'vote');
  choose(again,1,6);choose(again,2,3);choose(again,3,1);choose(again,4,1);
  leave(again,again.players[5],1000);
  assert.equal(again.phase,'vote');assert.equal(view(again,again.players[0]).choice,null);
  choose(again,5,3);assert.equal(again.phase,'vote');
  choose(again,1,3);assert.equal(again.phase,'night');assert.equal(again.executed,3);
  const sealer=fixture(['wolf','封魔の狼信者','seer','citizen','citizen','citizen'],'vote');
  action(sealer,sealer.players[1],'power',{ability:'seal',ids:[6]});
  leave(sealer,sealer.players[5],1000);
  assert.deepEqual(view(sealer,sealer.players[1]).selected,[]);assert.equal(sealer.phase,'vote');
});

test('発言中の通信が一瞬切れても5秒までは発言番を飛ばさず、切れたままなら次の人へ進む',()=>{
  const r=fixture(['wolf','seer','citizen','citizen','citizen'],'appeal');
  r.appealQueue=[1,2,3];r.deadline=60_000;
  const [speaker,second]=r.players;
  speaker.connected=false;speaker.offlineSince=10_000;
  assert.equal(advance(r,12_000),false);assert.equal(r.appealQueue[0],1);
  speaker.connected=true;assert.equal(advance(r,20_000),false);
  speaker.connected=false;speaker.offlineSince=30_000;
  second.connected=false;second.offlineSince=34_000;
  assert.equal(advance(r,35_000),true);assert.deepEqual(r.appealQueue,[2,3]);
  assert.equal(advance(r,36_000),false);
  assert.equal(advance(r,39_000),true);assert.deepEqual(r.appealQueue,[3]);
});

test('募集する村は配役が決まってから開き、配役の人数で締め切り、初日の朝を席順にする',()=>{
  const room=newRoom('TEST23');
  const host=addPlayer(room,'村主'), guest=addPlayer(room,'友達');
  assert.equal(view(room,host).open,false);assert.equal(view(room,host).public,false);
  assert.throws(()=>action(room,guest,'recruit',{open:true}),/村主/);
  assert.throws(()=>action(room,host,'recruit',{open:'yes'}),/募集の設定/);
  assert.throws(()=>action(room,host,'recruit',{open:true}),/配役を決めて/);
  action(room,host,'preset',{preset:'custom',counts:{wolf:1,citizen:1}});
  assert.throws(()=>action(room,host,'recruit',{open:true}),/配役を決めて/);
  assert.equal(room.public,false);assert.equal(room.moderation.appeals,'off');
  const counts=recommended('standard',6);
  action(room,host,'preset',{preset:'custom',counts});
  assert.equal(seatLimit(room),20);
  action(room,host,'recruit',{open:true});
  assert.deepEqual([room.open,room.public,room.moderation.appeals,room.moderation.minPlayers],[true,true,'first',5]);
  assert.equal(seatLimit(room),6);
  // 募集中は、始められない配役や、いまの人数より少ない配役を保存できない。
  assert.throws(()=>action(room,host,'preset',{preset:'custom',counts:{}}),/募集中/);
  assert.throws(()=>action(room,host,'preset',{preset:'custom',counts:{wolf:2,citizen:2}}),/募集中/);
  for(const name of ['三人目','四人目','五人目','六人目'])addPlayer(room,name);
  assert.throws(()=>addPlayer(room,'七人目'),/満員/);
  assert.throws(()=>action(room,host,'preset',{preset:'custom',counts:recommended('standard',5)}),/少ない配役/);
  assert.deepEqual(room.customCounts,counts);
  // 村主が朝の進め方を変えたあとは、募集を止めて開き直しても上書きしない。
  action(room,host,'moderation',{appeals:'off',minPlayers:5,seconds:60,discussion:4});
  action(room,host,'recruit',{open:false});
  assert.deepEqual([room.open,room.public,seatLimit(room)],[false,true,20]);
  action(room,host,'recruit',{open:true});
  assert.equal(room.moderation.appeals,'off');
  action(room,host,'moderation',{appeals:'first',minPlayers:5,seconds:60,discussion:4});
  for(const p of room.players)p.connected=true;
  action(room,host,'start');timeUp(room);
  assert.equal(room.phase,'appeal');
  assert.throws(()=>action(room,host,'recruit',{open:false}));
  // 席順の発言では、全体の人数が変わらないので「自分は何番目か」を数えられる。
  const last=room.players[5];
  assert.deepEqual([view(room,last).appealQueue.length,view(room,last).appealTotal],[6,6]);
  action(room,host,'nextSpeaker');
  assert.deepEqual([view(room,last).appealQueue,view(room,last).appealTotal],[[2,3,4,5,6],6]);
  for(let i=0;i<5;i++)action(room,host,'nextSpeaker');
  assert.equal(room.phase,'day');assert.equal(view(room,last).appealTotal,0);
  // もう一局でも募集の設定は残り、配役の人数で締め切る。
  room.phase='ended';action(room,host,'again');
  assert.deepEqual([room.open,room.public,seatLimit(room)],[true,true,6]);
});

test('募集した村では開始前に接続中の席を外せ、友達だけの村では離席中の席だけ外せる',()=>{
  const friends=standardRoom(5), open=standardRoom(5);
  for(const p of [...friends.players,...open.players])p.connected=true;
  assert.throws(()=>action(friends,friends.players[0],'unseat',{target:2}),/接続中/);
  action(open,open.players[0],'recruit',{open:true});
  assert.throws(()=>action(open,open.players[1],'unseat',{target:3}),/村主/);
  assert.throws(()=>action(open,open.players[0],'unseat',{target:1}),/外す席/);
  action(open,open.players[0],'unseat',{target:2});
  assert.deepEqual(open.players.map(p=>p.id),[1,3,4,5]);
  // 募集を止めたあとも、入ってきた人を外せる。
  action(open,open.players[0],'recruit',{open:false});
  action(open,open.players[0],'unseat',{target:3});
  assert.deepEqual(open.players.map(p=>p.id),[1,4,5]);
  // 始まったあとは外せない。
  const playing=standardRoom(5);
  for(const p of playing.players)p.connected=true;
  action(playing,playing.players[0],'recruit',{open:true});action(playing,playing.players[0],'start');
  assert.throws(()=>action(playing,playing.players[0],'unseat',{target:2}));
  assert.equal(playing.players.length,5);
});

test('配役から村の呼び名が決まり、5人のスタンダードは「はじめての5人村」になる',()=>{
  assert.equal(villageTitle(recommended('standard',5)),'はじめての5人村');
  assert.equal(villageTitle(recommended('standard',9)),'スタンダード 9人村');
  assert.equal(villageTitle(recommended('fox',7)),'妖狐の村 7人村');
  assert.equal(villageTitle({wolf:1,citizen:4}),'カスタム配役 5人村');
  assert.equal(recommendationOf({}),null);
  for(const [id,name,,min] of recommendations)for(let n=min;n<=20;n++){
    const found=recommendationOf(recommended(id,n));
    // 人数によっては別のおすすめと同じ中身になるので、名前は「同じ中身の最初の一つ」と一致すればよい。
    assert(found,'no title for '+id+' at '+n);
    assert.deepEqual(recommended(found[0],n),recommended(id,n),name+' '+n);
  }
});

test('募集する村では、定員より多い配役にできず、定員を配役の人数より少なくできない',()=>{
  const room=newRoom('OPEN44',true,{capacity:6}), host=addPlayer(room,'村主');
  const save=counts=>act(room,host,{type:'preset',preset:'custom',counts,turn:room.turn},0);
  const recruit=open=>act(room,host,{type:'recruit',open,turn:room.turn},0);
  save(recommended('standard',9));
  assert.throws(()=>recruit(true),/定員（6人）より多い配役では募集できません/);
  assert.equal(room.public,false);
  save(recommended('standard',6));recruit(true);
  assert.equal(seatLimit(room),6);
  assert.throws(()=>save(recommended('standard',9)),/定員（6人）より多い配役にはできません/);
  act(room,host,{type:'capacity',capacity:9,turn:room.turn},0);
  save(recommended('standard',9));
  assert.equal(seatLimit(room),9);
  assert.throws(()=>act(room,host,{type:'capacity',capacity:8,turn:room.turn},0),/配役の人数（9人）より少なくできません/);
  // 募集を止めれば、定員は今までどおり参加者の人数まで下げられる。
  recruit(false);
  act(room,host,{type:'capacity',capacity:3,turn:room.turn},0);
  assert.equal(seatLimit(room),3);
  assert.throws(()=>recruit(true),/定員（3人）より多い配役では募集できません/);
});
