import assert from 'node:assert/strict';
import test from 'node:test';
import {act, addPlayer, newRoom, view} from '../game.mjs';
import {plannedCounts, publicBoard} from '../public/board.js';
import {seatsIn} from '../public/rules.js';

test('the lobby previews the minimum deck and keeps custom sub-roles outside the seat count', () => {
  const room = newRoom('ABC234'), host = addPlayer(room, '村主');
  assert.equal(seatsIn(plannedCounts(view(room, host))), 5);
  act(room, host, {type:'preset', turn:0, preset:'fox'}, 100);
  assert.equal(seatsIn(plannedCounts(view(room, host))), 7);
  act(room, host, {type:'preset', turn:0, preset:'custom', counts:{citizen:4, wolf:1, '恋人':2}}, 100);
  const state = view(room, host);
  assert.equal(seatsIn(plannedCounts(state)), 5);
  assert(publicBoard(state).lineup.includes('サブ・恋人 ×2'));
});

test('all seats project the same board, including public CO and only resolved vote results', () => {
  const room = newRoom('ABC234');
  for (let i = 0; i < 8; i++) addPlayer(room, '席' + i);
  act(room, room.players[0], {type:'start', turn:0}, 100);
  room.phase = 'night';
  room.players[0].claims.push({role:'seer'});
  room.players[1].alive = false;
  room.votes.push({day:1,runoff:false,result:'処刑を見送りました。',rows:[{voter:1,target:2}],graveRows:[{voter:2,target:1}]});
  const first = publicBoard(view(room, room.players[0]));
  for (const player of room.players) {
    player.notes.push('秘密の占い結果');
    player.peer = {identity:'端末の秘密'};
    const state = view(room, player);
    state.joinRequests = [{number:'確認番号'}];
    state.choice = 3; state.chat = [{text:'秘密の会話'}];
    assert.deepEqual(publicBoard(state), first);
  }
  assert.deepEqual(Object.keys(first).sort(),
    ['phase','title','day','deadline','speaker','result','lastVote','ballots','players','lineup'].sort());
  assert.deepEqual(first.players[0], {id:1,name:'席0',alive:true,claim:'占い師'});
  assert.equal(first.players[1].alive, false);
  assert.match(first.lastVote, /処刑を見送り/);
  assert.deepEqual(first.ballots, [{voter:'席0',target:'席1',voided:false}]);
  assert.equal(first.speaker, null);
  assert(!JSON.stringify(first).includes(room.code));
  room.phase = 'defense'; room.appealQueue = [3, 4];
  assert.equal(publicBoard(view(room, room.players[0])).speaker, 3);
});
