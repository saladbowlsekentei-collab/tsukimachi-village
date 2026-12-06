import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {view} from '../game.mjs';
import {publicBoard} from '../public/board.js';
import {finishExamplePhase,phaseIndex,tourCommand,unpack} from '../scripts/play-demo-session.mjs';

const html = readFileSync(new URL('../mockups/月待ち村のプレイデモ.html',import.meta.url),'utf8');
const {chapters,catalog,deal} = JSON.parse(html.match(/<script id="demo-data" type="application\/json">([^<]+)<\/script>/)[1]);

function session(index=0) {
  const r=unpack(chapters[index].checkpoint);
  let now=chapters[index].now;
  const send=(id,type,fields={})=>tourCommand(r,id,{type,...fields},++now,deal);
  return {r,send,next:()=>finishExamplePhase(r,send)};
}

test('デモの七人は本体の初夜に入り、朝・同票弁明・決選・感想戦へ進む',()=>{
  const {r,next}=session();
  for(let i=0;i<chapters.length;i++){
    assert.equal(phaseIndex(r),i);
    if(i===1){assert.equal(r.day,0);assert.equal(r.phase,'night');assert.equal(view(r,r.players[0]).powers[0].id,'scan');}
    if(i===2)assert.equal(r.day,1);
    if(i<chapters.length-1)next();
  }
  assert.equal(r.winner,'市民陣営');
});

test('体験者の占い先・CO・公開発言・投票が実際の次の場面に引き継がれる',()=>{
  const {r,send,next}=session(1);
  const board=()=>publicBoard(view(r,r.players[0]));
  send(1,'power',{ability:'scan',ids:[5]});
  assert.match(view(r,r.players[0]).readings[0],/レン.*黒/);
  assert.deepEqual(board().reports,[]);
  next();next();
  send(1,'claim',{role:'seer'});
  send(1,'report',{kind:'seer',target:5,result:'white'});
  send(1,'say',{text:'村に報告します。'});
  assert.deepEqual(board().reports[0],{day:1,kind:'seer',from:'アオ',target:'レン',result:'white'});
  next();
  assert.equal(board().reports.length,1);
  assert.equal(board().chat[0].text,'村に報告します。');
  send(1,'choose',{target:5});
  assert.deepEqual(board().ballots,[]);
  next();
  assert.equal(r.phase,'night');
  assert.equal(r.executed,5);
  assert(board().ballots.some(b=>b.voter==='アオ' && b.target==='レン'));
});

test('役職図鑑の全124件が本体の初夜の本人視点と一致する',()=>{
  assert.equal(Object.keys(catalog).length,124);
  for(const entry of Object.values(catalog)){
    const room=unpack(entry.checkpoint),state=view(room,room.players.find(p=>p.id===entry.seat));
    assert.equal(room.phase,'night');assert.equal(room.day,0);
    assert.equal(catalog[state.role].name,entry.visible);
    assert.deepEqual(state.knownSubRoles,entry.subs);
  }
});

test('進行記録はCOの訂正を残し、占いの時点と本人判定はその席だけに返す',()=>{
  const {r,send} = session(8);
  const [seer,other] = r.players;
  const own = view(r,seer);
  assert.deepEqual(own.readingMoments.map(e=>[e.day,e.phase]), [[0,'night'],[1,'night']]);
  assert.match(own.readings[0],/ユキ.*白/);
  assert.match(own.readings[1],/レン.*黒/);
  const execution = own.news.find(e=>e.kind==='execution');
  const dawn = own.news.find(e=>e.day===2 && e.kind==='nightLoss');
  assert.match(execution.text,/ナギ/);
  assert.match(dawn.text,/ユキ/);
  assert.equal(dawn.phase,'dawn');
  assert(execution.seq <= own.readingMoments[1].after && own.readingMoments[1].after < dawn.seq);
  assert.deepEqual(view(r,other).readingMoments,[]);
  assert(!JSON.stringify(publicBoard(own)).includes(own.readings[1]));
  for (const role of ['medium',null,'seer']) send(seer.id,'claim',{role});
  const revised = view(r,other);
  assert.deepEqual(revised.news.filter(e=>e.kind==='claim' && e.day===2).map(e=>[e.phase,e.text]),
    [['day','アオ：霊能者 CO'],['day','アオ：CO撤回'],['day','アオ：占い師 CO']]);
  assert.equal(revised.players[0].claims.filter(c=>c.day===2).length,1);
  const ended = session(10);
  ended.send(1,'again');
  const fresh = view(ended.r,ended.r.players[0]);
  assert.deepEqual([fresh.news,fresh.readings,fresh.readingMoments],[[],[],[]]);
});
