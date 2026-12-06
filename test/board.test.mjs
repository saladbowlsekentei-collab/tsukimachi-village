import assert from 'node:assert/strict';
import test from 'node:test';
import {act, addPlayer, newRoom, view} from '../game.mjs';
import {plannedCounts, publicBoard} from '../public/board.js';
import {seatsIn} from '../public/rules.js';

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
    ['phase','title','day','deadline','speaker','nextSpeaker','capacity','result','news','chat','lastVote','ballots','players','claims','reports','lineup'].sort());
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
  assert.deepEqual(snapshot.chat, [
    {day:2, name:'ウミ', text:'昨日の続きです'},
    ...[5,4,3,2].map(i => ({day:1, name:'アオ', text:'発言' + i})),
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
