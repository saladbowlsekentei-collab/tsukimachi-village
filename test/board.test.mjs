import assert from 'node:assert/strict';
import test from 'node:test';
import {act, addPlayer, advance, newRoom, view} from '../game.mjs';
import {plannedCounts, progressDays, publicBoard, villageBulletin} from '../public/board.js';
import {seatsIn} from '../public/rules.js';
import {giveReading, tell} from '../role-world.mjs';
import {privateRoleNotices} from '../public/role-results.js';

test('独裁と猫又の処刑では公開された発動と道連れを記録し、本人の霊能判定を配信に出さない',()=>{
  const room=newRoom('ABC234');
  const players=['独裁者','猫又','wolf','medium','wolf','citizen','citizen','citizen','citizen'].map((role,i)=>{
    const p=addPlayer(room,'席'+(i+1));p.role=role;return p;
  });
  Object.assign(room,{phase:'day',day:1,turn:1});
  const medium=players[3], previous=structuredClone(view(room,medium));
  act(room,players[0],{type:'power',ability:'edict',ids:[2],turn:1},100);
  const state=view(room,medium), board=publicBoard(state);
  const collateral=players.find(p=>p.fx.cause==='道連れ');
  assert.deepEqual(board.news.filter(e=>['secondaryLoss','roleEvent'].includes(e.kind)).map(e=>[e.kind,e.text]),
    [['secondaryLoss',collateral.name+' が道連れで脱落しました。'],['roleEvent','席1 が独裁者を宣言しました。']]);
  assert(board.news.filter(e=>e.kind==='roleEvent'||e.kind==='secondaryLoss').every(e=>Number.isInteger(e.seq)));
  assert(privateRoleNotices(previous,state).some(e=>e.title==='霊能者の霊能結果'));
  for(const p of players)assert.deepEqual(publicBoard(view(room,p)),board);
  assert(!JSON.stringify(board).includes('霊能者の霊能結果'));
});

test('同文の新着判定は個人メモが100件を超えても一度ずつ届き、復帰・他席・再戦で再生しない',()=>{
  const r=newRoom('ABC234'), p=addPlayer(r,'席1'), other=addPlayer(r,'席2');
  Object.assign(r,{phase:'night',day:2});p.role='賢者';other.role='citizen';
  for(let i=0;i<100;i++)giveReading(r,p,'役職占い','同じ判定');
  const before=structuredClone(view(r,p)), spectator=structuredClone(view(r,other));
  giveReading(r,p,'役職占い','同じ判定');giveReading(r,p,'役職占い','同じ判定');
  tell(p,'サンタから贈り物が届きました。');
  const current=view(r,p);
  assert.deepEqual(privateRoleNotices(before,current).map(e=>e.text),['同じ判定','同じ判定','サンタから贈り物が届きました。']);
  for(const old of [null,spectator,{...before,round:before.round+1},current])
    assert.deepEqual(privateRoleNotices(old,current),[]);
  assert.deepEqual(privateRoleNotices(spectator,view(r,other)),[]);
  assert(!JSON.stringify(publicBoard(current)).includes('同じ判定'));
});

test('仕事を終えた二人の退去は夜明けの速報に載り、贈り物は受け取った席だけに届く',()=>{
  const r=newRoom('ABC234');
  const [santa,,wolf,,,target]=['サンタ','赤鼻のトナカイ','能ある人狼','citizen','citizen','citizen'].map((role,i)=>{
    const p=addPlayer(r,'席'+(i+1));p.role=role;return p;
  });
  Object.assign(r,{phase:'night',day:2,turn:1,deadline:1000});
  santa.fx.gifts=[2,3,4,5];
  const old=structuredClone(view(r,target));
  act(r,santa,{type:'power',ability:'gift',ids:[6],turn:1},100);
  act(r,wolf,{type:'power',ability:'spare',ids:[],turn:1},100);
  advance(r,1000);
  const board=publicBoard(view(r,target));
  assert.deepEqual(villageBulletin(board).lines,['昨夜の犠牲者はいませんでした。','席1 が仕事を終えて退去しました。','席2 が仕事を終えて退去しました。']);
  assert(privateRoleNotices(old,view(r,target)).some(e=>e.text.includes('贈り物')));
  assert(!JSON.stringify(board).includes('贈り物'));
});

test('夜明けの速報は複数の噛み先・別の脱落者・復活を公表どおりに載せ、決着時も残す',()=>{
  const room=newRoom('ABC234'), player=addPlayer(room,'村主');
  const state=view(room,player);
  Object.assign(state,{day:1,phase:'ended',news:[
    {day:1,kind:'execution',text:'ナギ が処刑されました。'},
    {day:2,kind:'revival',text:'ハル が蘇生しました。'},
    {day:2,kind:'nightLoss',text:'公開された犠牲者',casualties:{bitten:['ユキ、スズ','ハナ'],other:['ソラ'],secret:'未公開の死因'}},
    {day:2,kind:'ended',text:'市民陣営の勝利です。'}
  ]});
  const board=publicBoard(state);
  assert.deepEqual(villageBulletin(board),{day:2,title:'夜明け',tone:'loss',
    lines:['ユキ、スズさん、ハナさんが人狼に噛まれました。','ソラさんが夜に脱落しました。','ハル が蘇生しました。']});
  assert(!JSON.stringify(board).includes('未公開の死因'));
  assert.equal(villageBulletin({...board,phase:'lobby'}),null);
});

test('同票・処刑見送り・過去形式の夜明けを扱い、COや未公開の噛み先では更新しない',()=>{
  const board={day:2,phase:'defense',news:[{day:2,kind:'runoff',text:'同票で決選へ：ナギ、レン'}]};
  assert.deepEqual(villageBulletin(board).lines,['同票のため、決選投票に進みます。','候補　ナギ、レン']);
  board.news.unshift({day:2,text:'今回は処刑を見送りました。'});
  board.news.unshift({day:2,text:'スズ：占い師 CO'});
  board.packVotes=[{targets:[3]}];
  assert.deepEqual(villageBulletin(board).lines,['今回は処刑を見送りました。']);
  board.news=[{day:2,kind:'nightLoss',text:'人狼の襲撃で死亡：ユキ ／ 夜の脱落者：ハル'}];
  assert.deepEqual(villageBulletin(board).lines,['人狼に噛まれた人：ユキ ／ 夜の脱落者：ハル']);
  assert.equal(villageBulletin({...board,day:3}),null);
});

test('進行表は公表日ごとに犠牲者・処刑・各人の申告を積み重ね、判定日も区別する',()=>{
  const room=newRoom('ABC234');
  const [ao,umi]=['アオ','ウミ','ユキ','ハル','ソラ'].map(name=>addPlayer(room,name));
  const state=view(room,ao);
  Object.assign(state,{day:2, phase:'day',readings:['共有していない判定'],news:[
    {day:1,kind:'nightLoss',text:'人狼の襲撃で死亡：初日犠牲者（CPU）'},
    {day:1,kind:'execution',text:'ソラ が処刑されました。'},
    ...Array.from({length:201},()=>({day:1,kind:'claim',text:'公開の名乗り'})),
    {day:2,text:'昨夜の犠牲者はいませんでした。'}
  ],reports:[
    {day:2,resultDay:0,from:ao.id,target:umi.id,kind:'seer',result:'white'},
    {day:2,resultDay:1,from:umi.id,target:ao.id,kind:'medium',result:'black'},
    {day:2,from:ao.id,target:umi.id,kind:'seer',result:'black'}
  ]});
  assert.deepEqual(progressDays(publicBoard(state)),[
    {day:1,morning:['人狼の襲撃で死亡：初日犠牲者（CPU）'],execution:['ソラ が処刑されました。'],seer:[],medium:[]},
    {day:2,morning:['昨夜の犠牲者はいませんでした。'],execution:[],seer:['アオ → ウミ 白（初夜）','アオ → ウミ 黒'],medium:['ウミ → アオ 黒（1日目）']}
  ]);
});

test('a new host can plan from an empty deck while arrivals leave the saved draft intact', () => {
  const room = newRoom('ABC234'), host = addPlayer(room, '村主');
  assert.deepEqual(publicBoard(view(room, host)).lineup, []);
  for (const draft of [{wolf:1}, {citizen:2, '双子':1}, {}]) {
    act(room, host, {type:'preset', turn:0, preset:'custom', counts:draft}, 100);
    assert.deepEqual(plannedCounts(view(room, host)), draft);
  }
  for (let i = 2; i <= 5; i++) addPlayer(room, '席'+i);
  for (const counts of [{}, {citizen:3,wolf:1}, {citizen:5}, {wolf:1,citizen:3,'双子':1}]) {
    act(room, host, {type:'preset', turn:0, preset:'custom', counts}, 100);
    assert.deepEqual(plannedCounts(view(room, room.players[1])), counts);
    assert.throws(() => act(room, host, {type:'start', turn:0}, 100));
    assert.equal(room.phase, 'lobby');
    assert(room.players.every(p => p.role === null));
  }
  act(room, host, {type:'preset', turn:0, preset:'fox'}, 100);
  for (let i = 6; i <= 8; i++) addPlayer(room, '席'+i);
  assert.equal(seatsIn(plannedCounts(view(room, host))), 7);
  act(room, host, {type:'preset', turn:0, preset:'custom', counts:{citizen:4, wolf:1, '恋人':2}}, 100);
  const state = view(room, host);
  assert.equal(seatsIn(plannedCounts(state)), 5);
  assert(publicBoard(state).lineup.includes('サブ・恋人 ×2'));
});

test('all seats project the same board, including public CO and only resolved vote results', () => {
  const room = newRoom('ABC234');
  for (let i = 0; i < 8; i++) addPlayer(room, '席' + i);
  act(room, room.players[0], {type:'preset', turn:0, preset:'custom', counts:{citizen:6,wolf:2}}, 100);
  act(room, room.players[0], {type:'start', turn:0}, 100);
  room.phase = 'night';
  room.players[0].claims.push({role:'seer', day:1, time:100});
  room.players[1].alive = false;
  room.votes.push({day:1,runoff:false,result:'処刑を見送りました。',rows:[{voter:1,target:2}],graveRows:[{voter:2,target:1}]});
  const first = publicBoard(view(room, room.players[0]));
  for (const player of room.players) {
    player.notes.push('秘密の占い結果');
    player.peer = {identity:'端末の秘密'};
    const state = view(room, player);
    state.joinRequests = [{number:'確認番号'}];
    state.chat = [{text:'秘密の会話'}];
    state.choice = 3; state.factionChats = [{messages:[{from:1, text:'仲間の会話'}]}];
    state.localChat = [{from:1, text:'夜の会話'}];
    assert.deepEqual(publicBoard(state), first);
  }
  assert.deepEqual(Object.keys(first).sort(),
    ['phase','title','day','round','deadline','speaker','nextSpeaker','capacity','result','news','chat','lastVote','ballots','players','claims','reports','lineup'].sort());
  assert.deepEqual(first.players[0], {id:1,name:'席0',alive:true,connected:true,claim:'占い師'});
  assert.equal(first.players[1].alive, false);
  assert.match(first.lastVote, /処刑を見送り/);
  assert.deepEqual(first.ballots, [{voter:'席0',target:'席1',voided:false}]);
  assert.equal(first.speaker, null);
  assert(!JSON.stringify(first).includes(room.code));
  room.phase = 'defense'; room.appealQueue = [3, 2, 4, 5];
  room.players[3].connected = false;
  const turns = publicBoard(view(room, room.players[0]));
  assert.equal(turns.speaker, 3);
  assert.equal(turns.nextSpeaker, 5);
  room.phase = 'day';
  assert.equal(publicBoard(view(room, room.players[0])).nextSpeaker, null);
});

test('a mid-game capture gets declarations, withdrawals and self-reports from before it opened', () => {
  const room = newRoom('ABC234');
  const [ao, umi] = ['アオ', 'ウミ', 'ユキ', 'ハル', 'ソラ'].map(name => addPlayer(room, name));
  const go = (player, type, fields, time) => act(room, player, {type, turn:room.turn, ...fields}, time);
  go(ao, 'preset', {preset:'custom', counts:{wolf:1,citizen:1,seer:1,medium:1,guard:1}}, 10);
  go(ao, 'start', {}, 20);
  go(ao, 'cut', {}, 25);
  go(ao, 'claim', {role:'seer'}, 30);
  for (let i = 1; i <= 5; i++) go(ao, 'say', {text:'発言' + i}, 30 + i);
  go(umi, 'claim', {role:'seer'}, 40);
  go(umi, 'report', {kind:'seer',target:ao.id,result:'white'}, 50);
  room.day = 2;
  go(umi, 'say', {text:'昨日の続きです'}, 59);
  go(ao, 'claim', {role:'medium'}, 60);
  go(umi, 'claim', {role:null}, 70);
  go(umi, 'claim', {role:'guard'}, 70);
  go(ao, 'report', {kind:'medium',target:umi.id,result:'black'}, 80);
  go(ao, 'report', {kind:'medium',target:umi.id,result:'white'}, 90);
  ao.alive = false;
  const snapshot = publicBoard(view(room, umi));
  const posts = snapshot.news.filter(e=>e.declaration);
  assert.deepEqual(posts.slice(0,5).map(e=>e.declaration),[
    {from:'アオ',target:'ウミ',kind:'medium',result:'white'},
    {from:'アオ',target:'ウミ',kind:'medium',result:'black'},
    {from:'ウミ',role:'狩人'},{from:'ウミ',role:null},{from:'アオ',role:'霊能者'},
  ]);
  assert(posts.every((e,i)=>Number.isInteger(e.seq) && (!i || e.seq<posts[i-1].seq)));
  assert.deepEqual(publicBoard(view(room,ao)).news,snapshot.news);
  assert.deepEqual(snapshot.chat, [
    {day:2, name:'アオ', kind:'report', text:'霊能結果を報告　ウミ → 白'},
    {day:2, name:'アオ', kind:'report', text:'霊能結果を報告　ウミ → 黒'},
    {day:2, name:'ウミ', kind:'claim', text:'狩人 CO'},
    {day:2, name:'ウミ', kind:'claim', text:'COを撤回'},
    {day:2, name:'アオ', kind:'claim', text:'霊能者 CO'},
  ]);
  assert.deepEqual(snapshot.claims, [
    {day:2, name:'ウミ', previous:'占い師', claim:'狩人'},
    {day:2, name:'アオ', previous:'占い師', claim:'霊能者'},
    {day:1, name:'ウミ', previous:'', claim:'占い師'},
    {day:1, name:'アオ', previous:'', claim:'占い師'},
  ]);
  assert.deepEqual(snapshot.reports, [
    {day:2, from:'アオ', target:'ウミ', kind:'medium', result:'white'},
    {day:2, from:'アオ', target:'ウミ', kind:'medium', result:'black'},
    {day:1, from:'ウミ', target:'アオ', kind:'seer', result:'white'},
  ]);
  const privateView = view(room, ao);
  privateView.players[0].claims[0].privateNote = '非公開';
  privateView.reports[0].privateResult = '非公開';
  privateView.news.find(e=>e.declaration).declaration.privateReading='非公開';
  privateView.notes = ['非公開'];
  privateView.chat.at(-1).privateNote = '非公開';
  privateView.recap = [{text:'非公開'}];
  assert.deepEqual(publicBoard(privateView), snapshot);
  room.phase = 'ended';
  go(ao, 'again', {}, 100);
  const next = publicBoard(view(room, ao));
  assert.deepEqual(next.claims, []);
  assert.deepEqual(next.chat, []);
  assert.deepEqual(next.reports, []);
});
