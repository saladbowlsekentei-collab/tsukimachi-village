import test from 'node:test';
import assert from 'node:assert/strict';
import {act, addPlayer, advance, canHear, leave, newRoom, view} from '../game.mjs';
import {roles, roleGroups, overlays, dependencies, seatsIn, customProblem} from '../public/rules.js';
import {roleGuide} from '../public/role-guide.js';
import {publicBoard} from '../public/board.js';
import {die, settle, winners, winningSide} from '../role-outcomes.mjs';
import {actions, votePower} from '../role-actions.mjs';
import {mediumLine, reading} from '../role-world.mjs';

function board(ids,phase='night'){
  const r=newRoom('TEST23');
  for(const id of ids){const p=addPlayer(r,'席'+(r.players.length+1));p.role=id;}
  Object.assign(r,{phase,day:1,turn:1,deadline:1000});
  return r;
}
const seat=(r,n)=>r.players[n-1];
const go=(r,n,type,fields={})=>act(r,seat(r,n),{type,turn:r.turn,...fields},900);
const power=(r,n,id,...ids)=>go(r,n,'power',{ability:id,ids});
const vote=(r,n,target)=>go(r,n,'choose',{target});
const tick=r=>assert(advance(r,r.deadline));
const info=(r,n)=>view(r,seat(r,n));
const alive=(r,n)=>seat(r,n).alive;
function countsFor(id) {
  const counts={citizen:4,wolf:1};
  counts[id]=['恋人','双子','ささやく双子'].includes(id)?2:Math.max(1,counts[id]||0);
  for(const need of dependencies[id]?.slice(0,1)||[]) counts[need]=1;
  return counts;
}

test('all 124 catalog entries belong to one faction; primary roles use seats and five overlays use none',()=>{
  assert.equal(Object.keys(roles).length,124);
  assert.equal(overlays.size,5);
  assert.deepEqual(Object.values(roleGroups).flat().sort(),Object.keys(roles).sort());
  assert.equal(seatsIn({citizen:16,wolf:4,'恋人':2,'悪魔':1}),20);
  assert(customProblem({citizen:16,wolf:4,'恋人':1}));
  assert(customProblem({citizen:3,wolf:1,'双子':1}));
  assert(customProblem({citizen:4,wolf:1,'プリンセス':1}));
});
for(const id of Object.keys(roles)){
  test('配役から昼・投票・夜を進行できる：'+roles[id][0],()=>{
    const counts=countsFor(id), r=newRoom('TEST23');
    assert.equal(customProblem(counts),'');
    for(let i=0;i<seatsIn(counts);i++)addPlayer(r,'席'+(i+1));
    go(r,1,'preset',{preset:'custom',counts});go(r,1,'start');
    if(overlays.has(id)) assert.equal(r.players.filter(p=>p.fx.subs.includes(id)).length,counts[id]);
    else if(['光の使徒','闇の化身','銀色の影'].includes(id))assert(r.players.some(p=>p.notes.some(s=>s.includes('変化'))));
    else assert.equal(r.players.filter(p=>p.role===id).length,counts[id]);
    for(let i=0;i<10&&r.phase!=='ended';i++){
      for(const p of r.players){
        const options=info(r,p.id).powers;
        if(!options.length)continue;
        const a=options[0];
        power(r,p.id,a.id,...a.targets.slice(0,a.min));
        if(r.phase==='ended')break;
      }
      if(r.phase!=='ended')tick(r);
    }
    for(const p of r.players) assert.doesNotThrow(()=>JSON.stringify(info(r,p.id)));
  });
}

test('every selectable role has instructions, its own example and a victory condition', () => {
  const examples = new Set();
  for (const [group, ids] of Object.entries(roleGroups)) for (const id of ids) {
    const guide = roleGuide(id);
    assert.equal(guide.name, roles[id][0]);
    assert.equal(guide.group, group);
    assert.equal(guide.sub, overlays.has(id));
    for (const key of ['play','example','win']) assert.ok(guide[key]?.trim(), id+' '+key);
    examples.add(guide.example);
  }
  assert.equal(examples.size, Object.keys(roles).length);
});

test('private guides follow the role the seat can see, including apparent partners and concealed overlays', () => {
  const room = board(['偽占い師','プリンセス','偽女王','guard','citizen','wolf']);
  const [seer, princess, queen, guard, partner] = room.players;
  guard.fx.subs.push('酔っぱらい','疫病神','悪魔','狐憑き');
  assert.deepEqual([seer,princess,queen,guard].map(p=>view(room,p).role), ['seer','citizen','女王','citizen']);
  assert.deepEqual(view(room,guard).knownSubRoles, []);
  guard.fx.sober = true;
  assert.equal(view(room,guard).role,'guard');
  assert.deepEqual(view(room,guard).knownSubRoles,['狐憑き','酔っぱらい']);
  guard.fx.awake = true;
  assert.deepEqual(view(room,guard).knownSubRoles,['狐憑き','悪魔','酔っぱらい']);
  partner.fx.fakeLover = seer.id;
  const apparent = view(room,partner);
  partner.fx.fakeLover = null;
  partner.fx.partners.push(seer.id);
  assert.deepEqual(apparent.knownSubRoles,['恋人']);
  assert.deepEqual(apparent.knownSubRoles,view(room,partner).knownSubRoles);
  assert.deepEqual(apparent.companions,view(room,partner).companions);
  assert(!Object.hasOwn(publicBoard(view(room,guard)), 'knownSubRoles'));
  assert(!view(room,seer).players.some(p=>Object.hasOwn(p,'subs') || Object.hasOwn(p,'knownSubRoles')));
});

test('wolf variants, fake seer and fox rules produce distinct readings and private results',()=>{
  for(const role of ['大狼','新種の人狼','狼憑き','狼憑きの狩人','番犬']){
    const p=seat(board([role]),1);
    assert.equal(reading(p,true,1),['大狼','新種の人狼'].includes(role)?'市民':role);
    assert.equal(reading(p,false,1),['大狼','新種の人狼'].includes(role)?'人狼ではありません':'人狼です');
    if(role==='大狼')assert.match(mediumLine(p),/大狼でした/);
  }
  const r=board(['偽占い師','賢者','変異狐','大狼','妖術師','狼憑き','citizen']);
  assert.equal(info(r,1).role,'seer');
  power(r,1,'scan',4);power(r,2,'scan',3);power(r,3,'mutate');power(r,5,'scan',6);tick(r);
  assert(alive(r,3));assert.match(info(r,1).notes.at(-1),/人狼ではありません/);
  assert.match(info(r,2).notes.at(-1),/変異狐/);assert.match(info(r,5).notes.at(-1),/狼憑き/);
  assert(!JSON.stringify(info(r,7).notes).includes('狼憑き'));
});

test('wolf attack, protection, investigation and counterattacks resolve together',()=>{
  for(const [role,id,targetLives,wolfLives] of [['罠師','trap',true,false],['guard','guard',true,true],['医者','inject',true,true],['聖職者','holy',true,true]]){
    const r=board(['wolf',role,'citizen','seer','citizen','citizen']);power(r,1,'attack',3);power(r,2,id,3);tick(r);
    assert.equal(alive(r,3),targetLives);assert.equal(alive(r,1),wolfLives);
  }
  const r=board(['wolf','サイコ','賢者','guard','citizen','citizen','citizen']);
  power(r,1,'attack',2);power(r,3,'scan',2);power(r,4,'guard',2);tick(r);
  assert(alive(r,2));for(const n of [1,3,4])assert(!alive(r,n));
  const b=board(['wolf','爆弾狂','citizen','citizen','citizen']);
  power(b,2,'bomb',3);tick(b);assert(!alive(b,2));assert(alive(b,3));
});

test('active, passive and inherited roles change legal moves before the next night',()=>{
  const r=board(['wolf','呪われし者','占い師の弟子','seer','魔女','子狐','citizen','citizen']);
  assert.equal(info(r,2).role,'citizen');power(r,1,'attack',2);tick(r);
  assert.equal(info(r,2).role,'wolf');assert(canHear({...r,phase:'night'},seat(r,1),seat(r,2)));
  tick(r);vote(r,1,4);tick(r);
  assert(!alive(r,4));assert.equal(info(r,3).role,'seer');
  power(r,5,'revive',4);tick(r);assert(alive(r,4));
  const s=board(['wolf','人狼の末裔','女王','プリンセス','citizen','citizen'],'day');
  assert.equal(info(s,4).role,'citizen');assert.equal(info(s,3).players[3].role,'プリンセス');
  leave(s,seat(s,1),900);assert.equal(seat(s,2).role,'wolf');
  leave(s,seat(s,3),901);assert.equal(seat(s,4).role,'女王');assert(alive(s,5));
});

test('voting, abstention and curses alter the resulting count or night powers',()=>{
  const r=board(['wolf','市長','ギャンブラー','狼少年','封魔の狼信者','賢者','citizen'],'vote');
  assert.equal(votePower(r,seat(r,2)),2);
  power(r,3,'bankVote');power(r,4,'disguise',7);power(r,5,'seal',6);
  vote(r,1,4);vote(r,2,4);vote(r,4,1);vote(r,6,1);vote(r,7,2);
  assert.equal(r.phase,'night');assert(!alive(r,4));assert.equal(votePower(r,seat(r,3)),2);
  assert.equal(reading(seat(r,7),true,1),'人狼');assert.deepEqual(info(r,6).powers,[]);
  assert.throws(()=>power(r,6,'scan',1));assert.match(seat(r,6).notes.at(-1),/封じ/);
  seat(r,2).fx.subs.push('疫病神');assert.equal(votePower(r,seat(r,2)),1);
  seat(r,2).fx.blessDay=1;assert.equal(votePower(r,seat(r,2)),3);
});

test('delayed death choice runs ahead of victory and is visible to its owner alone',()=>{
  const r=board(['wolf','わら人形','citizen','citizen','citizen'],'vote');
  vote(r,1,2);tick(r);assert.equal(r.phase,'judgment');
  assert.deepEqual(info(r,1).powers,[]);assert.equal(info(r,2).powers[0].id,'revenge');
  assert.throws(()=>power(r,1,'revenge',2));power(r,2,'revenge',1);assert.equal(r.winner,'市民陣営');
  const b=board(['wolf','citizen','medium','citizen','citizen'],'vote');
  seat(b,2).fx.subs.push('悪魔');vote(b,1,2);tick(b);
  assert(!info(b,2).powers[0].targets.includes(3));power(b,2,'minion',4);
  leave(b,seat(b,1),900);assert.equal(b.winner,'悪魔陣営');assert.deepEqual(b.victors,[2,4]);
});

test('whisper twins, wolves, foxes and telepaths share audio only in their selected channel',()=>{
  const r=board(['ささやく双子','ささやく双子','wolf','一匹狼','ささやく狂人','fox','子狐','ささやく背教者','テレパシスト','citizen']);
  seat(r,1).fx.twin=2;seat(r,2).fx.twin=1;seat(r,9).fx.telepathy=3;
  for(const [id,expected] of [[1,[2]],[2,[1]],[3,[5]],[4,[]],[5,[3]],[6,[8]],[7,[]],[8,[6]],[9,[]],[10,[]]]){
    assert.deepEqual(info(r,id).voicePeers,expected);
  }
  assert.throws(()=>go(r,10,'talkChannel',{channel:'wolves'}));go(r,9,'talkChannel',{channel:'wolves'});
  assert.deepEqual(info(r,9).voicePeers,[3,5]);assert.deepEqual(info(r,3).voicePeers,[5,9]);
  seat(r,5).alive=false;assert(!canHear(r,seat(r,9),seat(r,5)));
});

test('lovers, infection and independent victory use the final live participants',()=>{
  const r=board(['wolf','ゾンビ','ゾンビマニア','citizen','citizen']);
  power(r,2,'infect',3);tick(r);assert(seat(r,3).fx.infected);
  assert(!JSON.stringify(info(r,3)).includes('感染者になりました'));
  die(r,seat(r,2),'処刑');settle(r);assert.equal(seat(r,3).role,'ゾンビ');
  for(const p of r.players)p.fx.infected=true;assert.equal(winningSide(r),'ゾンビ陣営');
  const b=board(['wolf','悪女','citizen','citizen','コウモリ男','citizen'],'opening');
  power(b,2,'seduce',3,4);tick(b);
  assert.deepEqual(seat(b,2).fx.partners,[3]);assert.deepEqual(seat(b,4).fx.partners,[]);
  assert(info(b,4).companions.some(m=>m.includes('恋人')));
  leave(b,seat(b,1),900);assert.equal(b.winner,'恋人陣営');assert.deepEqual(winners(b,b.winner),[2,3,5]);
});

test('public word entry and private edict have distinct deadlines',()=>{
  const r=board(['wolf','饒舌な狩人','饒舌な妖狐','独裁者','citizen','citizen']);
  tick(r);const word=seat(r,2).fx.word;assert(word);go(r,2,'say',{text:'今日は'+word+'の話をしよう'});
  assert(r.log.at(-1).includes(word));tick(r);assert.throws(()=>go(r,3,'say',{text:seat(r,3).fx.word}));
  tick(r);assert(alive(r,2));assert(!alive(r,3));
  const s=board(['指導者','wolf','citizen','citizen','citizen'],'day');
  power(s,1,'edict',3);assert(!alive(s,1));assert(alive(s,3));assert.equal(s.phase,'night');
});

test('forbidden role pairs and ineligible overlays are rejected during composition',()=>{
  assert(customProblem({wolf:1,citizen:3,'魔女':1,'恋人':2}));
  assert(customProblem({wolf:1,citizen:2,'女王':1,'偽女王':1,'恋人':4}));
  assert.equal(customProblem({wolf:1,citizen:2,'女王':1,'偽女王':1,'恋人':2}),'');
});
test('doctor injections, holy protection and shrine expiry have different lifetimes',()=>{
  const b=board(['wolf','医者','citizen','巫女','citizen','citizen']);
  power(b,2,'inject',3);power(b,4,'shrine');power(b,1,'attack',4);tick(b);
  assert(alive(b,4));tick(b);vote(b,1,4);tick(b);assert(alive(b,4));
  power(b,2,'inject',3);power(b,1,'attack',4);tick(b);assert(!alive(b,3));assert(!alive(b,4));
  const s=board(['wolf','サイコ','聖職者','暗殺者','citizen','citizen']);
  power(s,3,'holy',4);power(s,4,'kill',2);tick(s);assert(!alive(s,2));assert(alive(s,4));
});
test('additional attacks, stored attacks and lone-wolf protection have distinct costs',()=>{
  const r=board(['強欲な人狼','ギャンブル狼','citizen','citizen','citizen','citizen','citizen','citizen','citizen']);
  power(r,1,'stockAttack');power(r,2,'stockAttack');tick(r);assert.equal(r.banked,1);
  tick(r);tick(r);power(r,1,'attack',3,4);power(r,1,'greedy',5);tick(r);
  assert(!alive(r,3)&&!alive(r,4)&&!alive(r,5));assert.equal(r.banked,0);
  for(const [id,lives] of [['窮地の人狼',true],['一途な人狼',false]]){
    const s=board([id,'fox','マッチ売り','citizen','citizen']);
    power(s,3,'match',1);power(s,1,id==='窮地の人狼'?'attack':'pierce',2);tick(s);
    assert(!alive(s,2));assert.equal(alive(s,1),lives);
  }
});
test('false death, delayed death, living spirit and stolen powers obey their timing',()=>{
  const r=board(['wolf','蘇る人狼','赤ずきん','鉄の女','citizen','citizen','citizen','citizen']);
  power(r,1,'attack',3);power(r,2,'sleep');tick(r);assert(!alive(r,2)&&!alive(r,3));
  assert(!canHear({...r,phase:'night'},seat(r,2),seat(r,1)));tick(r);tick(r);power(r,1,'attack',4);tick(r);
  assert(alive(r,2)&&!alive(r,3)&&alive(r,4));leave(r,seat(r,2),900);tick(r);tick(r);tick(r);
  assert(alive(r,3)&&!alive(r,4));
  const b=board(['wolf','怪盗','サイコ','citizen','citizen'],'opening');power(b,2,'steal',3);tick(b);
  assert.equal(seat(b,2).role,'サイコ');assert.equal(info(b,3).role,'サイコ');assert.equal(seat(b,3).role,'citizen');
  tick(b);tick(b);tick(b);assert.equal(info(b,3).role,'citizen');
  const s=board(['wolf','生霊','独裁者','反逆の狂人','citizen','citizen'],'opening');
  power(s,2,'spirit',3);tick(s);power(s,3,'edict',5);assert(!alive(s,3));assert.equal(info(s,2).role,'独裁者');
  assert(seat(s,2).fx.used.edict);
});
test('sleeping devil, personal victory of a dead lover, and Santa leaving with a partner',()=>{
  const r=board(['wolf','魔女','citizen','citizen','citizen','citizen'],'vote');
  seat(r,3).fx.subs.push('悪魔');vote(r,1,3);tick(r);power(r,3,'minion',4);
  power(r,2,'revive',3);tick(r);assert(!alive(r,3));assert(seat(r,2).fx.used.revive);
  const b=board(['wolf','殉教者','citizen','サンタ','赤鼻のトナカイ','citizen']);
  seat(b,2).fx.partners=[4];seat(b,4).fx.partners=[2];
  seat(b,4).fx.gifts=[1,2,3,5];power(b,4,'gift',6);tick(b);
  assert(!alive(b,4)&&!alive(b,5)&&!alive(b,2));assert(seat(b,5).fx.departed);
  leave(b,seat(b,1),900);assert(b.victors.includes(2));assert(b.victors.includes(4)&&b.victors.includes(5));
});
test('night suppression, detective reports and baked bread are tied to the living role',()=>{
  const r=board(['wolf','呪狼','賢者','名探偵','baker','citizen','citizen'],'vote');
  vote(r,1,2);tick(r);assert.equal(r.phase,'night');assert.deepEqual(info(r,3).powers,[]);
  power(r,1,'attack',5);tick(r);assert(!alive(r,5));assert(!r.log.some(s=>s.includes('パン')));
  assert(!info(r,4).notes.length);tick(r);tick(r);assert(info(r,3).powers.some(a=>a.id==='scan'));
  const b=board(['wolf','名探偵','新聞配達','citizen','citizen']);power(b,1,'attack',4);tick(b);
  assert.match(info(b,2).notes.at(-1),/席4 は市民/);assert(b.log.some(s=>s.includes('人狼の襲撃')));
});
