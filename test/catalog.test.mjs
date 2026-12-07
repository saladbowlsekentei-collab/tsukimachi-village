import test from 'node:test';
import assert from 'node:assert/strict';
import {act, addPlayer, advance, canHear, leave, newRoom, view} from '../game.mjs';
import {roles, roleGroups, overlays, dependencies, seatsIn, customProblem, faction, foxKinds, wolfKinds} from '../public/rules.js';
import {needsRoleChoice, roleGuide} from '../public/role-guide.js';
import {publicBoard} from '../public/board.js';
import {privateRoleNotices} from '../public/role-results.js';
import {die, settle, winners, winningSide} from '../role-outcomes.mjs';
import {actions, votePower} from '../role-actions.mjs';
import {firstReadings, mediumLine, reading} from '../role-world.mjs';

function board(ids,phase='night',day=1){
  const r=newRoom('TEST23');
  for(const id of ids){const p=addPlayer(r,'席'+(r.players.length+1));p.role=id;}
  Object.assign(r,{phase,day,turn:1,deadline:1000});
  return r;
}
const seat=(r,n)=>r.players[n-1];
const go=(r,n,type,fields={})=>act(r,seat(r,n),{type,turn:r.turn,...fields},900);
const power=(r,n,id,...ids)=>go(r,n,'power',{ability:id,ids});
const vote=(r,n,target)=>go(r,n,'choose',{target});
// 噛み先が一つも入らない夜は、抽選で襲撃が起きる。狼の選択を書いていない場面は病人の夜と同じ扱いにして、
// 襲撃なしで進める。抽選の襲撃そのものを調べる試験は rawTick を使う。
const rawTick=r=>assert(advance(r,r.deadline));
const wolfChose=r=>[...r.moves.keys()].some(id=>wolfKinds.has(r.players.find(p=>p.id===id).role));
const tick=r=>{if(r.phase==='night' && !r.moderation.powerTimeout && !wolfChose(r))r.sickNight=r.day;rawTick(r);};
function firstDawn(r){
  assert.equal(r.day,0);
  assert.equal(r.phase,'night');
  rawTick(r);
}
const info=(r,n)=>view(r,seat(r,n));
const alive=(r,n)=>seat(r,n).alive;
function countsFor(id) {
  const counts={citizen:4,wolf:1};
  counts[id]=['恋人','双子','ささやく双子'].includes(id)?2:Math.max(1,counts[id]||0);
  if(id!=='wolf' && wolfKinds.has(id))counts.citizen=5;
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
  test('配役・ターン進行・決着・全席の結果公開：'+roles[id][0],()=>{
    const counts=countsFor(id), r=newRoom('TEST23');
    assert.equal(customProblem(counts),'');
    for(let i=0;i<seatsIn(counts);i++)addPlayer(r,'席'+(i+1));
    go(r,1,'preset',{preset:'custom',counts});go(r,1,'start');
    if(overlays.has(id)) assert.equal(r.players.filter(p=>p.fx.subs.includes(id)).length,counts[id]);
    else if(['光の使徒','闇の化身','銀色の影'].includes(id)){
      const dealt=r.players.find(p=>p.fx.origin===id);
      assert(dealt);assert(!counts[dealt.role]);assert(!overlays.has(dealt.role));
      if(id==='銀色の影')assert(!['市民陣営','人狼陣営'].includes(faction(dealt.role)));
      else assert.equal(faction(dealt.role),faction(id));
      assert(dealt.notes.some(s=>s.includes('変化')));
    }
    else assert.equal(r.players.filter(p=>p.role===id).length,counts[id]);
    let previousViews = r.players.map(p=>structuredClone(info(r,p.id)));
    for(let i=0;i<80&&r.phase!=='ended';i++){
      const turn=r.turn;
      const living=r.players.filter(p=>p.alive);
      const suspect=living.find(p=>wolfKinds.has(p.role) && p.role!=='人狼王') ?? living.find(p=>wolfKinds.has(p.role));
      for(const p of r.players){
        const state=info(r,p.id);
        assert(!('recap' in state));assert(state.players.every(o=>!('won' in o)));
        if(r.phase==='day' && p.alive)go(r,p.id,'say',{text:p.fx.word || '相談しましょう'});
        else if(r.phase==='vote' && r.day>=2 && state.targets.length){
          vote(r,p.id,state.targets.includes(suspect?.id)?suspect.id:state.targets[0]);
        }else if(state.powers.length){
          const a=state.powers[0];
          power(r,p.id,a.id,...a.targets.slice(0,a.min));
        }
        if(r.turn!==turn)break;
      }
      if(r.turn===turn)tick(r);
      assert(r.turn>turn);
      const views = r.players.map(p=>structuredClone(info(r,p.id)));
      const broadcast = publicBoard(views[0]);
      views.forEach((state,index)=>{
        const previous = previousViews[index], notices = privateRoleNotices(previous,state);
        assert.deepEqual(publicBoard(state),broadcast);
        for (const [i,text] of state.readings.entries()) if (i>=previous.readings.length) {
          assert(notices.some(n=>n.kind==='private' && n.title===state.readingTitles[i] && n.text===text));
        }
        assert.deepEqual(privateRoleNotices(state,state),[]);
      });
      previousViews = views;
    }
    assert.equal(r.phase,'ended',roles[id][0]);
    assert(r.winner);assert.equal(r.deadline,0);
    for(const p of r.players){
      const result=info(r,p.id);
      assert.deepEqual(result.players.map(o=>o.role),r.players.map(o=>o.role));
      assert.deepEqual(result.players.filter(o=>o.won).map(o=>o.id).sort(),[...r.victors].sort());
      assert.deepEqual(result.powers,[]);assert.deepEqual(result.targets,[]);
    }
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

test('調査した夜の役職と能力が本人の結果に残り、偽占い師には占い師と表示する',()=>{
  const cases=[
    ['seer','占い師の占い結果','占い'],['偽占い師','占い師の占い結果','占い'],
    ['賢者','賢者の役職占い結果','役職占い'],['妖術師','妖術師の妖術結果','妖術'],
    ['子狐','子狐の占い結果','占い'],['黒い占い師','黒い占い師の占い結果','占い'],
  ];
  for(const [role,title,ability] of cases){
    const r=board([role,'wolf','citizen','guard','citizen','citizen']);
    power(r,1,'scan',4);
    const state=info(r,1);
    assert.deepEqual(state.readingTitles,[title]);
    assert(state.readings[0].startsWith('1日目の'+ability+'：席4'));
    assert.equal(state.notes.at(-1),title+'　'+state.readings[0]);
    assert.throws(()=>go(r,1,'cancelPower',{ability:'scan'}),{message:'結果が出た'+ability+'は取り消せません。'});
    assert.deepEqual(info(r,2).readingTitles,[]);
    assert(!Object.hasOwn(publicBoard(state),'readingTitles'));
    if(role==='偽占い師'){
      assert(!Object.hasOwn(state,'recap'));
      assert(r.recap.some(entry=>entry.text.startsWith('席1（偽占い師）の占い結果')));
    }
    if(role==='妖術師'){
      tick(r);tick(r);tick(r);tick(r);
      assert.match(info(r,1).notes.at(-1),/^妖術師の妖術結果　2日目の妖術：対象が未選択/);
    }
  }
});

test('wolf attack, protection, investigation and counterattacks resolve together',()=>{
  for(const [role,id,targetLives,wolfLives] of [['罠師','trap',true,false],['guard','guard',true,true],['医者','inject',true,true],['聖職者','holy',true,true]]){
    const r=board(['wolf',role,'citizen','seer','citizen','citizen']);power(r,1,'attack',3);power(r,2,id,3);tick(r);
    assert.equal(alive(r,3),targetLives);assert.equal(alive(r,1),wolfLives);
    const reason={trap:'罠師の罠',guard:'狩人の護衛',inject:'医者の注射'}[id];
    if(reason)assert(r.recap.some(e=>e.text===reason+'で襲撃を阻止：席3'));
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
  assert.equal(info(r,4).powers.find(a=>a.id==='disguise').label,'占い結果を人狼に変える');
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
  const b=board(['wolf','悪女','citizen','citizen','コウモリ男','citizen'],'night',0);
  power(b,2,'seduce',3,4);tick(b);
  assert(info(b,2).notes.includes('本命：席3　手玉：席4'));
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
  assert(canHear({...r,phase:'night'},seat(r,2),seat(r,1)));tick(r);tick(r);power(r,1,'attack',4);tick(r);
  assert(alive(r,2)&&!alive(r,3)&&alive(r,4));leave(r,seat(r,2),900);tick(r);tick(r);tick(r);
  assert(alive(r,3)&&!alive(r,4));
  const b=board(['wolf','怪盗','サイコ','citizen','citizen'],'night',0);power(b,2,'steal',3);firstDawn(b);
  assert.equal(seat(b,2).role,'サイコ');assert.equal(info(b,3).role,'サイコ');assert.equal(seat(b,3).role,'citizen');
  tick(b);tick(b);tick(b);assert.equal(info(b,3).role,'citizen');
  const s=board(['wolf','生霊','独裁者','反逆の狂人','citizen','citizen'],'night',0);
  power(s,2,'spirit',3);firstDawn(s);power(s,3,'edict',5);assert(!alive(s,3));assert.equal(info(s,2).role,'独裁者');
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
  const news=publicBoard(info(b,2)).news;
  assert(news.some(e=>e.day===2 && e.text==='新聞：席4（人狼の襲撃）'));
  assert(!news.some(e=>e.text.includes('席4 は市民')));
  const hood=board(['wolf','赤ずきん','新聞配達','新聞配達','citizen','citizen']);
  power(hood,1,'attack',2);tick(hood);
  assert.equal(seat(hood,2).fx.cause,'仮死');
  assert.deepEqual(info(hood,6).news.filter(e=>e.text.startsWith('新聞：')).map(e=>e.text),['新聞：席2（夜の脱落）']);
});

test('悪徳政治家の交換は通常の開票で一度だけ。決選候補以外を処刑しない', () => {
  const r = board(['悪徳政治家','citizen','citizen','citizen','wolf','citizen','citizen'],'vote');
  power(r,1,'swap',2,3);
  vote(r,5,2); vote(r,6,4); tick(r);
  assert.deepEqual([...r.runoff].sort(),[3,4]);
  while(r.phase==='defense')tick(r);
  assert.deepEqual(info(r,1).targets,[3,4]);
  assert.deepEqual(info(r,1).powers,[]);
  vote(r,1,3); tick(r);
  assert.equal(r.executed,3);
  assert(alive(r,2));
});

test('心眼は交換前に本人だけが有効な一票を入れた相手を読む', () => {
  const r = board(['心眼の人狼','悪徳政治家','guard','citizen','citizen','citizen'],'vote');
  power(r,2,'swap',3,4); vote(r,1,3); vote(r,3,4); vote(r,5,4); tick(r);
  assert.match(info(r,1).notes.at(-1),/心眼：席3 は狩人/);
  const plague = board(['心眼の人狼','guard','citizen','citizen','citizen'],'vote');
  seat(plague,1).fx.subs.push('疫病神');
  vote(plague,1,2); vote(plague,3,2); tick(plague);
  assert.deepEqual(info(plague,1).notes,[]);
});

test('貴族・サンタ・ゾンビの専属の身代わりは純愛者より先に働く', () => {
  for (const [role,protector] of [['貴族','奴隷'],['サンタ','赤鼻のトナカイ'],['ゾンビ','囁くゾンビ博士']]) {
    const r = board(['wolf',role,protector,'純愛者','citizen','citizen'],'night',0);
    if (role === '貴族') seat(r,3).fx.noble = 2;
    power(r,4,'love',2); firstDawn(r); tick(r); tick(r);
    power(r,1,'attack',2); tick(r);
    assert(!alive(r,3),protector);
    assert(alive(r,2) && alive(r,4),role);
  }
});

test('純愛者がサイコの反撃を引き受けると暗殺が成立する', () => {
  const r = board(['wolf','純愛者','暗殺者','サイコ','citizen','citizen'],'night',0);
  power(r,2,'love',3); firstDawn(r); tick(r); tick(r);
  power(r,3,'kill',4); tick(r);
  assert(alive(r,3)); assert(!alive(r,2)); assert(!alive(r,4));
});

test('同じ妖狐への狼の襲撃を防いでもゾンビの追加襲撃は解決する', () => {
  const r = board(['wolf','襲撃のゾンビ','fox','citizen','citizen','citizen']);
  power(r,1,'attack',3); power(r,2,'zAttack',3); tick(r);
  assert.equal(seat(r,3).fx.cause,'ゾンビの襲撃');
});

test('番犬は最初の夜にサイコを選ぶと倒れ、朝に犠牲者と名探偵の結果が届く', () => {
  const r = board(['番犬','サイコ','名探偵','wolf','citizen','citizen'],'night',0);
  power(r,1,'owner',2); firstDawn(r);
  assert.equal(r.phase,'day'); assert(!alive(r,1)); assert(alive(r,2));
  assert(r.log.some(s => s.includes('席1') && s.includes('倒れ')));
  assert(info(r,3).readings.some(s=>s.includes('席1 は番犬')));
  assert.deepEqual(info(r,5).notes,[]);
});

test('票で処刑された人の後追い・継承を解決してから狼信者の誘惑を判定する', () => {
  const r = board(['wolf','誘惑の狼信者','生霊','サイコ','citizen','citizen'],'night',0);
  power(r,3,'spirit',4); firstDawn(r); tick(r);
  power(r,2,'convert',3); vote(r,1,4); tick(r);
  assert(!alive(r,2)); assert.equal(seat(r,3).role,'サイコ');
  const lovers = board(['wolf','誘惑の狼信者','seer','citizen','citizen','citizen'],'vote');
  seat(lovers,3).fx.partners=[4]; seat(lovers,4).fx.partners=[3];
  power(lovers,2,'convert',3); tick(lovers);
  assert(alive(lovers,2)); assert.equal(seat(lovers,3).role,'traitor');
  assert.deepEqual(info(lovers,3).knownSubRoles,['恋人']);
});

test('双子・狂信者・女王騙り・背信者は各席で許された相手だけを見分ける', () => {
  const r = board(['双子','双子','wolf','狂信者','女王','偽女王','女王騙り','fox','子狐','背信者','背徳者','citizen']);
  seat(r,1).fx.twin=2; seat(r,2).fx.twin=1;
  const seen = (viewer,target) => info(r,viewer).players[target-1].role;
  assert.equal(seen(1,2),'双子'); assert.equal(seen(12,2),null);
  assert.equal(seen(4,3),'wolf'); assert.equal(seen(3,4),null); assert.deepEqual(info(r,4).channels,[]);
  assert.equal(seen(12,5),'女王'); assert.equal(seen(12,7),'女王'); assert.equal(seen(12,6),null);
  assert.equal(seen(3,7),'女王騙り'); assert.equal(seen(6,5),null);
  assert.equal(seen(11,8),'fox'); assert.equal(seen(11,9),'子狐'); assert.equal(seen(10,9),'子狐');
  assert.equal(seen(8,9),null); assert.equal(seen(8,10),'背信者'); assert.equal(seen(9,10),'背信者');
  assert.equal(seen(8,11),null); assert.equal(seen(9,8),'fox');
  leave(r,seat(r,8),900); assert(alive(r,10) && alive(r,11));
  leave(r,seat(r,9),901); assert(!alive(r,10) && !alive(r,11));
});

test('襲撃死・処刑・無事な護衛で道連れの条件が変わる', () => {
  for (const role of ['猫又','人狼キラー']) {
    const r = board(['wolf',role,'citizen','citizen','citizen']);
    power(r,1,'attack',2); tick(r);
    assert.deepEqual(r.players.filter(p=>!p.alive).map(p=>p.id),[1,2],role);
    assert.equal(r.winner,'市民陣営');
  }
  const r = board(['wolf','黒猫','citizen','citizen','citizen'],'vote');
  vote(r,1,2); tick(r);
  assert(alive(r,1)); assert(!alive(r,2));
  assert.equal(r.players.filter(p=>p.fx.cause==='道連れ').length,1);
  const guard = board(['wolf','迷惑な狩人','citizen','citizen','citizen']);
  power(guard,1,'attack',2); power(guard,2,'guard',3); tick(guard);
  assert.equal(seat(guard,3).fx.cause,'道連れ');
  const son = board(['wolf','貴族の息子','citizen','citizen','citizen'],'vote');
  vote(son,1,2); tick(son);
  assert(alive(son,2)); assert.notEqual(son.executed,2);
  assert.equal(son.players.filter(p=>p.fx.cause==='処刑').length,1);
});

test('逃亡先での巻き添え、家政婦の目撃、賢狼の報告はそれぞれ本人に届く', () => {
  const r = board(['賢狼','逃亡者','家政婦','seer','citizen','citizen','citizen']);
  power(r,1,'attack',4); power(r,2,'escape',4); power(r,3,'visit',4); tick(r);
  assert.equal(seat(r,2).fx.cause,'巻き添え'); assert(alive(r,3));
  assert.match(info(r,1).notes.at(-1),/席4 は占い師/);
  assert.match(info(r,3).notes.at(-1),/人狼を目撃：席1/);
  assert.deepEqual(info(r,5).notes,[]);
  const safe = board(['wolf','逃亡者','citizen','citizen','citizen']);
  power(safe,1,'attack',2); power(safe,2,'escape',3); tick(safe); assert(alive(safe,2));
  tick(safe); tick(safe); power(safe,2,'escape',1); tick(safe); assert(!alive(safe,2));
});

test('病人は翌晩だけ狼の行動を止め、長老は一度耐えて死亡後に市民の能力を止める', () => {
  const r = board(['wolf','病人','長老','seer','citizen','citizen','citizen','citizen']);
  power(r,1,'attack',2); tick(r); tick(r); tick(r);
  assert.deepEqual(info(r,1).powers,[]);
  assert.equal(info(r,1).notes.at(-1),'今夜は役職の行動を選べません。');
  assert(!JSON.stringify(publicBoard(info(r,1))).includes('役職の行動を選べません'));
  power(r,4,'scan',1); tick(r); tick(r); tick(r);
  power(r,1,'attack',3); tick(r); assert(alive(r,3)); tick(r); tick(r);
  power(r,1,'attack',3); tick(r); assert(!alive(r,3)); tick(r); tick(r);
  assert.deepEqual(info(r,4).powers,[]); assert(info(r,1).powers.some(a=>a.id==='attack'));
  assert.equal(info(r,4).notes.at(-1),'今夜は役職の行動を選べません。');
});

test('神父・風来坊・詩人は、護衛に来た人物と訪問先を各自の能力どおりに報告する', () => {
  const r = board(['wolf','guard','神父','風来坊','詩人','citizen','citizen']);
  power(r,2,'guard',3); power(r,4,'track',2); tick(r);
  assert.match(info(r,3).notes.at(-1),/席2 は狩人/);
  assert.match(info(r,4).notes.at(-1),/席2 は今夜能力を使いました/);
  assert(r.log.some(line=>/狩人 が 席3|風来坊 が 席2/.test(line)));
  assert(info(r,6).news.some(e=>e.kind==='morning' && e.phase==='dawn' && e.day===2 && e.text.startsWith('詩人の歌：')));
  tick(r); tick(r); power(r,4,'track',2); tick(r);
  assert.match(info(r,4).notes.at(-1),/席2 は今夜行動しませんでした/);
});

test('イタコ・魔法少女・二丁拳銃・聖騎士は選んだ能力と残り回数どおりに働く', () => {
  const r = board(['wolf','イタコ','魔法少女','二丁拳銃','聖騎士','traitor','citizen','citizen','citizen'],'vote');
  vote(r,1,6); tick(r);
  power(r,2,'deadRead',6); power(r,3,'medium'); power(r,4,'double',7,8);
  power(r,1,'attack',8); power(r,5,'knight',9); tick(r);
  assert.match(info(r,2).notes.at(-1),/席6 は狂人/);
  assert.match(info(r,3).notes.at(-1),/席6 は人狼ではありませんでした/);
  assert(alive(r,7) && alive(r,8) && alive(r,9)); assert(!alive(r,5));
  tick(r); tick(r);
  const powers = n=>info(r,n).powers.map(a=>a.id);
  assert.deepEqual(powers(2),[]); assert.deepEqual(powers(3),['scan','guard']); assert.deepEqual(powers(4),['guard']);
  power(r,3,'guard',7); power(r,1,'attack',7); tick(r); assert(alive(r,7));
  tick(r); tick(r); assert.deepEqual(powers(3),['scan']);
  power(r,3,'scan',1); tick(r); assert.match(info(r,3).notes.at(-1),/席1 は人狼です/);
  assert.deepEqual(info(r,2).readingTitles,['イタコが調べた死者の役職']);
  assert.deepEqual(info(r,3).readingTitles,['魔法少女の霊能結果','魔法少女の護衛記録','魔法少女の占い結果']);
  assert.match(info(r,3).readings[1],/護衛先：席7/);
  assert(!JSON.stringify(publicBoard(info(r,3))).includes('護衛先：席7'));
});

test('狼少女の偽装はその夜だけ、黒い占い師・背徳の呪術師の組み合わせは呪殺を起こす', () => {
  const r = board(['wolf','狼少女','黒い占い師','背徳の呪術師','fox','seer','citizen','citizen'],'vote');
  assert.equal(info(r,2).powers.find(a=>a.id==='disguise').label,'占い結果を市民に変える');
  power(r,2,'disguise',1); tick(r); power(r,3,'scan',1); power(r,6,'scan',7); power(r,4,'hex',7); tick(r);
  assert.match(info(r,3).notes.at(-1),/席1 は人狼ではありません/);
  assert.equal(seat(r,7).fx.cause,'呪殺');
  tick(r); tick(r); power(r,3,'scan',5); power(r,6,'scan',1); tick(r);
  assert.equal(seat(r,5).fx.cause,'呪殺'); assert.equal(seat(r,4).fx.cause,'後追い');
  assert.match(info(r,6).notes.at(-1),/席1 は人狼です/);
});

test('子狐は占われても生存し、狼の襲撃では死亡する。九尾の狐の襲撃では猫又が反撃しない', () => {
  const r = board(['wolf','九尾の狐','子狐','猫又','seer','citizen','citizen','citizen']);
  power(r,2,'foxAttack',4); power(r,3,'scan',1); power(r,5,'scan',3); tick(r);
  assert(!alive(r,4)); assert(alive(r,1) && alive(r,2) && alive(r,3));
  assert.match(info(r,3).notes.at(-1),/席1 は人狼です|占いは失敗/);
  tick(r); tick(r); assert.deepEqual(info(r,2).powers,[]);
  power(r,1,'attack',3); tick(r); assert.equal(seat(r,3).fx.cause,'人狼の襲撃');
});

test('幸福の梟の祝福、ギャンブル狂の貯票、チキンへの敵票は実際の開票に効く', () => {
  const r = board(['wolf','幸福の梟','ギャンブル狂','チキン','citizen','citizen','citizen','citizen']);
  power(r,2,'bless',5); tick(r); tick(r);
  vote(r,5,6); vote(r,1,4); power(r,3,'bankVote'); tick(r);
  assert.equal(r.executed,6); assert.equal(seat(r,4).fx.cause,'投票の衝撃');
  assert(!info(r,2).powers[0].targets.includes(5)); tick(r); tick(r);
  vote(r,3,7); vote(r,1,2); tick(r); assert.equal(r.executed,7);
  const reversal = board(['wolf','チキン','fox','citizen'],'vote');
  vote(reversal,2,4); tick(reversal); assert.equal(reversal.winner,'市民陣営'); assert(reversal.victors.includes(2));
});

test('能ある人狼の合意、人狼王の生存条件、饒舌な人狼のお題を日をまたいで判定する', () => {
  const r = board(['能ある人狼','人狼王','饒舌な人狼',...Array(8).fill('citizen')]);
  for (const id of [1,2,3]) power(r,id,'spare');
  tick(r); assert(r.players.every(p=>p.alive));
  go(r,3,'say',{text:'今日のお題は'+seat(r,3).fx.word}); tick(r); vote(r,4,2); tick(r);
  assert(alive(r,2) && alive(r,3));
  power(r,1,'spare'); power(r,2,'attack',4); power(r,3,'spare'); tick(r); assert(!alive(r,4));
  tick(r); vote(r,5,1); tick(r);
  assert(!alive(r,1)); assert.equal(seat(r,3).fx.cause,'突然死');
  tick(r); tick(r); vote(r,5,2); tick(r); assert.equal(r.winner,'市民陣営');
});

test('キューピット・ねずみ娘・復讐者と追加勝利は決着した席ごとに判定する', () => {
  const r = board(['wolf','キューピット','citizen','citizen','ねずみ娘','復讐者','てるてる坊主','ぶた男','天邪鬼','citizen'],'night',0);
  power(r,2,'couple',3,4); firstDawn(r);
  assert.deepEqual(info(r,3).knownSubRoles,['恋人']);
  assert(info(r,5).players[2].role); assert.equal(info(r,10).players[2].role,null);
  tick(r); vote(r,10,7); tick(r); power(r,1,'attack',8); power(r,6,'enemy',1); tick(r);
  tick(r); vote(r,10,1); tick(r);
  assert.equal(r.winner,'恋人陣営'); assert.deepEqual(r.victors,[2,3,4,5,6,7,8,9]);
});

test('てるてる坊主の処刑で村は続き、後日全滅しても本人の追加勝利が残る', () => {
  const r = board(['強欲な人狼','てるてる坊主','猫又','citizen','citizen'],'vote');
  vote(r,4,2);
  rawTick(r);
  assert.equal(r.phase,'night');
  assert.deepEqual(r.players.filter(p=>p.alive).map(p=>p.id),[1,3,4,5]);
  assert.equal(seat(r,2).fx.cause,'処刑');

  power(r,1,'attack',4);
  rawTick(r); // 翌朝は狼・猫又・市民が生存。
  rawTick(r); // 投票へ。
  rawTick(r); // 処刑を見送って夜へ。
  power(r,1,'attack',3);
  power(r,1,'greedy',5);
  rawTick(r);
  assert.equal(r.phase,'ended');
  assert.equal(r.winner,'全滅');
  for (const p of r.players) {
    const result = view(r,p).players;
    assert(result.every(o=>!o.alive));
    assert.deepEqual(result.filter(o=>o.won).map(o=>o.id),[2]);
  }
});

test('処刑を生き延びたてるてる坊主が後で狼に噛まれても追加勝利しない', () => {
  const r = board(['wolf','てるてる坊主','聖職者','citizen','citizen'],'night',0);
  power(r,3,'holy',2);
  firstDawn(r);
  rawTick(r);
  vote(r,4,2);
  rawTick(r);
  assert(alive(r,2));
  assert.equal(r.executed,null);
  power(r,1,'attack',2);
  rawTick(r);
  assert.equal(seat(r,2).fx.cause,'人狼の襲撃');
  rawTick(r);
  vote(r,3,1);
  rawTick(r);
  assert.equal(r.winner,'市民陣営');
  assert.equal(info(r,2).players.find(p=>p.id===2).won,false);
});

test('激愛女の反撃とジキルとハイドの人格交代が勝敗に反映される', () => {
  const r = board(['wolf','激愛女','citizen','ジキルとハイド','guard','citizen','citizen'],'night',0);
  seat(r,4).fx.hyde=true;
  power(r,2,'love',3); firstDawn(r); assert.match(info(r,4).companions.join(''),/ハイド/);
  tick(r); tick(r); power(r,5,'guard',3); tick(r);
  assert(!alive(r,5)); assert(alive(r,3)); assert.match(info(r,4).companions.join(''),/ジキル/);
  tick(r); vote(r,3,1); tick(r); assert.equal(r.winner,'市民陣営');
  assert(r.victors.includes(2) && r.victors.includes(4));
});

test('三晩目に酔いが覚め、その夜に相手を選んで朝に確定する', () => {
  for (const [role,ability,property] of [
    ['番犬','owner','owner'], ['生霊','spirit','spirit'], ['キューピット','couple','cupid'],
    ['悪女','seduce','partners'], ['純愛者','love','love'], ['激愛女','love','love'], ['テレパシスト','tele','telepathy'],
  ]) {
    const r=board(['wolf',role,'citizen','citizen','citizen','citizen']);
    seat(r,2).fx.subs.push('酔っぱらい');
    assert.equal(info(r,2).role,'citizen'); assert.deepEqual(info(r,2).powers,[]);
    tick(r); assert.equal(r.day,2); assert.deepEqual(info(r,2).powers,[]);
    tick(r); tick(r); assert.equal(r.phase,'night'); assert.equal(info(r,2).role,role);
    assert.equal(info(r,2).powers[0].id,ability);
    const ids=['seduce','couple'].includes(ability)?[3,4]:[3];
    power(r,2,ability,...ids); tick(r);
    const stored=seat(r,2).fx[property];
    assert.equal(Array.isArray(stored)?stored[0]:stored,3);
    assert(!seat(r,2).fx.awaitingPartner); assert.equal(r.phase,'day');
  }
  const absent=board(['番犬','wolf','citizen','citizen','citizen']);
  seat(absent,1).fx.subs.push('酔っぱらい'); absent.day=2;absent.phase='vote';
  tick(absent);tick(absent); assert([2,3,4,5].includes(seat(absent,1).fx.owner));
});

test('酔った人狼だけの夜は自動襲撃し、酔った市長・猫又・病人の受動能力は働く', () => {
  const r=board(['賢狼','citizen','citizen','citizen','citizen']);
  seat(r,1).fx.subs.push('酔っぱらい');
  assert.deepEqual(info(r,1).powers,[]); rawTick(r);
  assert.equal(r.players.filter(p=>!p.alive).length,1); assert.deepEqual(info(r,1).notes,[]);
  for(const role of ['猫又','病人','呪われし者']){
    const s=board(['wolf',role,'市長','citizen','citizen','citizen']);
    for(const n of [2,3])seat(s,n).fx.subs.push('酔っぱらい');
    assert.equal(votePower(s,seat(s,3)),2); power(s,1,'attack',2); tick(s);
    if(role==='猫又')assert.equal(s.winner,'市民陣営');
    if(role==='病人'){tick(s);tick(s);assert.deepEqual(info(s,1).powers,[]);}
    if(role==='呪われし者'){assert.equal(seat(s,2).role,'wolf');assert.equal(info(s,2).role,'citizen');assert.deepEqual(info(s,2).notes,[]);}
  }
});

test('変異の取り消し・追加襲撃の取り消しはその枠だけを戻し、確定した夜には持ち越さない', () => {
  const r=board(['強欲な人狼','変異狐','citizen','citizen','citizen','citizen']);
  power(r,2,'mutate'); go(r,2,'cancelPower',{ability:'mutate'});
  power(r,1,'attack',2); power(r,1,'greedy',3); go(r,1,'cancelPower',{ability:'greedy'});
  assert.deepEqual(info(r,1).selected,[{id:'attack',ids:[2]}]); assert.deepEqual(info(r,2).selected,[]);
  tick(r); assert(alive(r,2) && alive(r,3)); assert(!seat(r,1).fx.used.greedy);
  assert.throws(()=>go(r,1,'cancelPower',{ability:'attack'}));
  tick(r); tick(r); power(r,2,'mutate'); power(r,1,'attack',2); tick(r); assert(!alive(r,2));
});

test('行動の案内は同じ枠の別の能力や投票に代わる能力を未選択として数えない', () => {
  const r=board(['強欲な人狼','魔女','能ある人狼','ギャンブラー','citizen','citizen','citizen','citizen']);
  power(r,1,'greedy',6); assert(needsRoleChoice(info(r,1)));
  power(r,1,'attack',5); assert(!needsRoleChoice(info(r,1)));
  power(r,3,'spare'); assert(!needsRoleChoice(info(r,3)));
  tick(r); tick(r); assert(needsRoleChoice(info(r,4))); power(r,4,'bankVote');
  assert(!needsRoleChoice(info(r,4))); go(r,4,'cancelPower',{ability:'bankVote'});
  assert(needsRoleChoice(info(r,4)));
});

test('狐憑きの呪殺・偽女王の継承後の見え方と、ねずみ娘に見える恋人の表示', () => {
  const r=board(['wolf','seer','guard','fox','citizen','citizen','citizen']);
  seat(r,3).fx.subs.push('狐憑き'); power(r,2,'scan',3); tick(r);
  assert.equal(seat(r,3).fx.cause,'呪殺');
  const queen=board(['wolf','女王','プリンセス','偽女王','citizen','citizen'],'vote');
  vote(queen,1,2); tick(queen);
  assert.equal(info(queen,3).role,'女王'); assert.equal(info(queen,4).players[2].role,'プリンセス');
  const lovers=board(['wolf','ねずみ娘','悪女','seer','guard','citizen'],'night',0);
  power(lovers,3,'seduce',4,5); tick(lovers);
  assert.equal(info(lovers,2).players[3].role,'恋人'); assert.equal(info(lovers,2).players[4].role,'恋人');
});

test('初日占いではサイコを通常の白候補から外し、候補が尽きたらほかの生存者から抽選する', () => {
  for(const counts of [{wolf:1,seer:1,'サイコ':3},{wolf:1,seer:1,'サイコ':2,guard:1}]){
    const r=newRoom('TEST23');
    for(let i=1;i<=5;i++)addPlayer(r,'席'+i);
    go(r,1,'preset',{preset:'custom',counts}); go(r,1,'start');
    const seer=r.players.find(p=>p.role==='seer'),guard=r.players.find(p=>p.role==='guard');
    const result=info(r,seer.id).readings[0];
    if(guard)assert.equal(result,'初日占い：'+guard.name+' は人狼ではありません（白）。');
    else assert.match(result,/席[1-5].*（白|（黒/);
    assert(!r.log.some(s=>s.includes('初日占い')));
  }
});

test('決選が必要でも使った貯票と票交換は二度適用しない', () => {
  const r=board(['wolf','ギャンブラー','citizen','citizen','citizen','citizen'],'vote');
  power(r,2,'bankVote'); tick(r); tick(r); tick(r);
  vote(r,2,3); vote(r,1,4); vote(r,5,4); tick(r);
  assert.deepEqual([...r.runoff].sort(),[3,4]);
  while(r.phase==='defense')tick(r);
  vote(r,2,3); vote(r,1,4); tick(r);
  assert([3,4].includes(r.executed)); assert.equal(votePower(r,seat(r,2)),1);
});

test('暗殺者に女王と女王騙りは同じ候補制限となり、詩人は失敗した暗殺を歌わない', () => {
  const r=board(['wolf','女王','女王騙り','暗殺者','citizen','citizen']);
  assert.deepEqual(info(r,4).powers[0].targets,[1,5,6]);
  assert.throws(()=>power(r,4,'kill',3));
  const poem=board(['wolf','暗殺者','サイコ','詩人','citizen','citizen']);
  power(poem,2,'kill',3); tick(poem); assert(!alive(poem,2)); assert(alive(poem,3));
  assert(!poem.log.some(s=>s.includes('暗殺者 が 席3')));
});

test('長老の死亡後も女王騙りが見え、番犬の飼い主を引き継いだ生霊はサイコを噛める', () => {
  const r=board(['wolf','女王','女王騙り','長老','citizen','citizen'],'vote');
  vote(r,1,4); tick(r);
  assert.equal(info(r,5).players[1].role,null); assert.equal(info(r,5).players[2].role,'女王');
  const dog=board(['wolf','生霊','番犬','サイコ','citizen','citizen'],'night',0);
  power(dog,2,'spirit',3); power(dog,3,'owner',4); firstDawn(dog);
  assert(!alive(dog,3)); assert.equal(info(dog,2).role,'番犬');
  tick(dog); tick(dog); power(dog,2,'biteOwner',4); tick(dog);
  assert(alive(dog,2)); assert.equal(seat(dog,4).fx.cause,'番犬');
});

test('マッチ売りは指定した狼の通常襲撃を止め、最後の一本を使った夜に倒れる', () => {
  const r=board(['wolf','マッチ売り','citizen','citizen','citizen','citizen']);
  for(let night=1;night<=3;night++){
    power(r,1,'attack',3); power(r,2,'match',1); tick(r);
    assert(alive(r,3)); assert.equal(seat(r,2).fx.matches,3-night);
    assert.equal(alive(r,2),night<3);
    if(night<3){tick(r);tick(r);}
  }
});

test('最後の蘇る人狼の仮死では市民が勝ち、再戦時に復活予約も消える', () => {
  const r=board(['蘇る人狼','citizen','citizen','citizen','citizen']);
  power(r,1,'sleep'); tick(r);
  assert.equal(r.winner,'市民陣営'); assert.deepEqual(r.victors,[2,3,4,5]);
  go(r,1,'again'); assert.equal(r.phase,'lobby'); assert(!seat(r,1).fx.reviveDay);
});

test('突然死ありでもギャンブラーとギャンブル狂は貯票と通常投票のどちらも選べる', () => {
  for(const role of ['ギャンブラー','ギャンブル狂']){
    const r=board(['wolf',role,'citizen','citizen','citizen','citizen'],'vote');
    r.moderation.powerTimeout=true;
    assert(info(r,2).powerRequired);
    power(r,2,'bankVote');tick(r);
    assert.equal(seat(r,2).fx.stock,1);
    r.sickNight=r.day;go(r,1,'cut');go(r,1,'vote');
    vote(r,2,3);assert(!info(r,2).powerRequired);assert(!needsRoleChoice(info(r,2)));
    vote(r,1,4);tick(r);
    assert(alive(r,2));assert.equal(r.executed,3);assert.equal(seat(r,2).fx.stock,0);
    r.sickNight=r.day;go(r,1,'cut');go(r,1,'vote');
    for(const p of r.players.filter(p=>p.alive))vote(r,p.id,p.id===4?5:4);
    assert.equal(r.phase,'night');assert(alive(r,2));assert.equal(r.executed,4);
  }
});

test('突然死ありでも、使うかどうかを選べる能力・回数に限りがある能力は使わなくてよい', () => {
  const rule=r=>{r.moderation.powerTimeout=true;return r;};
  // 独裁者と指導者は、宣言しないまま昼が終わっても脱落しない。
  for(const role of ['独裁者','指導者']){
    const r=rule(board(['wolf',role,'citizen','citizen','citizen'],'day'));
    assert(info(r,2).powers.some(a=>a.id==='edict'));assert(!info(r,2).powerRequired);
    tick(r);assert.equal(r.phase,'vote');assert(alive(r,2));
  }
  // 番犬の護衛は自動。飼い主を噛まない夜も脱落しない。
  const dog=rule(board(['wolf','番犬','citizen','citizen','citizen','citizen']));
  seat(dog,2).fx.owner=3;
  assert(info(dog,2).powers.some(a=>a.id==='biteOwner'));assert(!info(dog,2).powerRequired);
  power(dog,1,'attack',4);tick(dog);
  assert(alive(dog,2));assert(alive(dog,3));assert.equal(seat(dog,4).fx.cause,'人狼の襲撃');
  // 一度きりの能力・薬・マッチ・変異は、使わずに夜が明けても脱落しない。
  const roles=['wolf','暗殺者','聖職者','巫女','イタコ','聖騎士','爆弾狂','復讐者','魔女','魔法少女','マッチ売り','変異狐','九尾の狐','citizen','citizen'];
  const night=rule(board(roles));
  seat(night,14).alive=false;
  for(let n=2;n<=13;n++){assert(info(night,n).powers.length,roles[n-1]);assert(!info(night,n).powerRequired,roles[n-1]);}
  power(night,1,'attack',15);tick(night);
  for(let n=2;n<=13;n++)assert(alive(night,n),roles[n-1]);
  // 毎晩の護衛は今までどおり必須。二丁拳銃は、二人護衛を使わなくても通常の護衛は選ぶ。
  for(const double of [false,true]){
    const guns=rule(board(['wolf','二丁拳銃','citizen','citizen','citizen','citizen']));
    assert(info(guns,2).powerRequired);
    if(double)power(guns,2,'double',3,4);
    power(guns,1,'attack',5);tick(guns);
    assert.equal(alive(guns,2),double);
    if(!double)assert.equal(seat(guns,2).fx.cause,'突然死');
  }
});

test('突然死ありでも、投票の代わりに使う能力の人はふつうの投票で行動済みになる', () => {
  const room=role=>{
    const r=board(['wolf',role,'seer','citizen','citizen','citizen'],'vote');
    r.moderation.powerTimeout=true;return r;
  };
  const everyone=r=>{for(const p of r.players)vote(r,p.id,p.id===6?5:6);};
  // 一度きりの入れ替え・誘惑は任意。全員が投票したら締切を待たずに開票する。
  for(const role of ['悪徳政治家','誘惑の狼信者']){
    const r=room(role);
    assert.equal(info(r,2).powers.length,1);assert(!info(r,2).powerRequired);
    everyone(r);
    assert.equal(r.phase,'night');assert(alive(r,2));assert.equal(r.executed,6);
    const idle=room(role);tick(idle);assert(alive(idle,2));
  }
  // 封印は毎日選べる。投票か封印のどちらかで行動済み、どちらも無ければ時間切れ。
  const voted=room('封魔の狼信者');
  assert(info(voted,2).powerRequired);
  vote(voted,2,6);assert(!info(voted,2).powerRequired);assert(!needsRoleChoice(info(voted,2)));
  everyone(voted);assert.equal(voted.phase,'night');assert(alive(voted,2));
  const sealed=room('封魔の狼信者');
  power(sealed,2,'seal',3);assert(!info(sealed,2).powerRequired);
  tick(sealed);assert(alive(sealed,2));assert.equal(seat(sealed,3).fx.sealed,1);
  const idle=room('封魔の狼信者');tick(idle);
  assert.equal(seat(idle,2).fx.cause,'突然死');
});

test('仲間の噛み先は共有し、見送りと襲撃の貯蓄には各人狼の選択が必要', () => {
  for(const [role,id] of [['能ある人狼','spare'],['ギャンブル狼','stockAttack']]){
    for(const both of [false,true]){
      const r=board([role,'wolf','citizen','citizen','citizen','citizen','citizen']);
      r.moderation.powerTimeout=true;
      power(r,1,'attack',7);assert(!info(r,2).powerRequired);
      power(r,1,id);assert(info(r,2).powerRequired);assert(!info(r,1).powerRequired);
      if(both)power(r,2,id);
      tick(r);assert.equal(alive(r,2),both);
      assert.equal(r.banked,Number(both && id==='stockAttack'));
      if(!both)assert.equal(seat(r,2).fx.cause,'突然死');
    }
  }
});

test('チキンの投票判定は当日の通常投票と決選の有効票を両方使う', () => {
  for(const enemyVote of [false,true]){
    const r=board(['wolf','チキン','citizen','citizen','citizen','citizen','citizen'],'vote');
    if(!enemyVote)seat(r,1).fx.subs.push('疫病神');
    vote(r,1,2);vote(r,3,4);vote(r,4,3);vote(r,5,4);vote(r,6,3);tick(r);
    assert.equal(r.phase,'defense');assert(alive(r,2));
    while(r.phase==='defense')tick(r);
    vote(r,7,3);tick(r);assert.equal(r.executed,3);
    assert.equal(alive(r,2),!enemyVote);
    if(enemyVote)assert.equal(seat(r,2).fx.cause,'投票の衝撃');
  }
});

test('鉄の女は一度遅延死を防いだ後も、次の襲撃から改めて一晩だけ生き延びる', () => {
  const r=board(['wolf','鉄の女','聖職者','citizen','citizen','citizen']);
  power(r,1,'attack',2);tick(r);assert(alive(r,2));
  tick(r);tick(r);power(r,3,'holy',2);tick(r);assert(alive(r,2));
  assert.equal(seat(r,2).fx.ironDue,undefined);
  tick(r);tick(r);power(r,1,'attack',2);tick(r);assert(alive(r,2));
  tick(r);tick(r);tick(r);assert.equal(seat(r,2).fx.cause,'遅延した襲撃');
});

test('同じ夜に暗殺された赤ずきん・蘇る人狼は入力順によらず仮死や復活にならない', () => {
  for(const role of ['赤ずきん','蘇る人狼'])for(const assassinFirst of [true,false]){
    const r=board(['wolf','wolf',role,'暗殺者','citizen','citizen','citizen','citizen','citizen']);
    if(assassinFirst)power(r,4,'kill',3);
    if(role==='赤ずきん')power(r,1,'attack',3);
    else {power(r,3,'sleep');power(r,1,'attack',9);}
    if(!assassinFirst)power(r,4,'kill',3);
    tick(r);assert.equal(seat(r,3).fx.cause,'暗殺');
    assert(!seat(r,3).fx.hoodSleeping && !seat(r,3).fx.reviveDay);
    tick(r);vote(r,4,1);tick(r);tick(r);
    assert(!alive(r,3));assert(!r.news.some(e=>e.text.includes('戻って')));
  }
  const r=board(['wolf','蘇る人狼','citizen','citizen','citizen','citizen','citizen']);
  power(r,2,'sleep');power(r,1,'attack',7);tick(r);tick(r);tick(r);tick(r);
  assert(alive(r,2));assert(r.news.some(e=>e.day===3 && e.text.includes('席2 が戻って')));
});

test('一途な人狼の命がけは仲間の同じ噛み先にも有効で、呪われし者の変化では犠牲を払わない', () => {
  for(const target of ['citizen','呪われし者']){
    for(let n=0;n<20;n++){
      const r=board(['一途な人狼','wolf','guard',target,'citizen','citizen','citizen','citizen','citizen']);
      power(r,1,'pierce',4);power(r,2,'attack',4);power(r,3,'guard',4);tick(r);
      const converted=target==='呪われし者';
      assert(seat(r,1).fx.used.pierce);assert.equal(alive(r,1),converted);assert.equal(alive(r,4),converted);
      if(converted)assert.equal(seat(r,4).role,'wolf');
      else assert.equal(seat(r,4).fx.cause,'人狼の襲撃');
    }
  }
});

test('闇の化身と銀色の影の同時変化でも初日の人間は人狼より多い', () => {
  const counts={wolf:1,'闇の化身':1,fox:2,'銀色の影':1,citizen:2};
  for(let i=0;i<120;i++){
    const r=newRoom('TEST23');
    for(let n=1;n<=7;n++)addPlayer(r,'席'+n);
    go(r,1,'preset',{preset:'custom',counts});go(r,1,'start');
    assert.equal(r.players.filter(p=>wolfKinds.has(p.role)).length,2);
    assert.equal(winningSide(r),null);
  }
});

test('イタコの結果は翌朝の本人の結果欄に残り、他の席と配信画面には出ない', () => {
  const r=board(['wolf','イタコ','guard','citizen','citizen','citizen'],'vote');
  vote(r,1,3);tick(r);
  power(r,2,'deadRead',3);tick(r);
  assert.match(info(r,2).readings.at(-1),/席3 は狩人/);
  assert.deepEqual(info(r,1).readings,[]);
  assert(!JSON.stringify(publicBoard(info(r,2))).includes('席3 は狩人'));
});

test('変化役の多い村でも開始配役に含む役職には変化せず、サブ役職の対象人数を満たす', () => {
  const counts={wolf:1,fox:1,'コウモリ男':1,'銀色の影':11,citizen:6,'狐憑き':18};
  const r=newRoom('TEST23');
  for(let n=1;n<=20;n++)addPlayer(r,'席'+n);
  assert.equal(customProblem(counts),'');go(r,1,'preset',{preset:'custom',counts});go(r,1,'start');
  const shadows=r.players.filter(p=>p.fx.origin==='銀色の影');
  assert.equal(shadows.length,11);assert.equal(new Set(shadows.map(p=>p.role)).size,11);
  assert(shadows.every(p=>!counts[p.role] && p.fx.subs.includes('狐憑き')));
  assert.match(customProblem({...counts,citizen:1,'銀色の影':16}),/変化先/);
  assert.match(customProblem({'闇の化身':1,citizen:3,fox:1,'狐憑き':4}),/狐憑き/);
});

test('通常投票を能力に使った5役も決選の一票を持ち、貯票は次の通常投票に残る', () => {
  for(const [role,ability,ids] of [
    ['ギャンブラー','bankVote',[]],['ギャンブル狂','bankVote',[]],
    ['悪徳政治家','swap',[5,6]],['誘惑の狼信者','convert',[5]],['封魔の狼信者','seal',[5]],
  ]){
    const r=board(['wolf',role,'citizen','citizen','seer','citizen','citizen'],'vote');
    const banking=ability==='bankVote';
    if(banking)seat(r,2).fx.stock=2;
    power(r,2,ability,...ids);vote(r,3,4);vote(r,4,3);tick(r);
    while(r.phase==='defense')tick(r);
    assert.deepEqual(info(r,2).targets,[3,4]);assert.deepEqual(info(r,2).powers,[]);
    for(const [voter,target] of [[1,3],[3,4],[4,3],[5,4],[6,3],[7,4]])vote(r,voter,target);
    assert.equal(r.phase,'vote');assert.equal(votePower(r,seat(r,2)),1);
    vote(r,2,3);
    assert.equal(r.executed,3);assert.equal(r.phase,'night');
    if(banking){
      assert.equal(seat(r,2).fx.stock,3);
      tick(r);tick(r);
      vote(r,2,4);vote(r,1,5);vote(r,6,5);tick(r);
      assert.equal(r.executed,4);assert.equal(seat(r,2).fx.stock,0);
    }
    if(ability==='convert')assert.equal(seat(r,5).role,'traitor');
    if(ability==='seal')assert.deepEqual(info(r,5).powers,[]);
  }
});

test('長老は同じ夜の狼と第三陣営の初襲撃に耐え、翌晩の再襲撃で死亡する', () => {
  for(const [other,attack] of [['九尾の狐','foxAttack'],['襲撃のゾンビ','zAttack']]){
    const r=board(['wolf',other,'長老','guard','citizen','citizen','citizen']);
    power(r,1,'attack',3);power(r,2,attack,3);tick(r);
    assert(alive(r,3));assert(seat(r,3).fx.used.endure);
    tick(r);tick(r);assert(info(r,4).powers.some(a=>a.id==='guard'));
    power(r,1,'attack',3);tick(r);
    assert(!alive(r,3));assert(r.elderLost);
  }
});

test('一匹狼は仲間から狙えても通常襲撃・命がけでは死なず、狐の襲撃では死亡する', () => {
  for(const ability of ['attack','pierce']){
    const r=board(['一途な人狼','一匹狼','九尾の狐',...Array(5).fill('citizen')]);
    power(r,1,ability,2);tick(r);
    assert(alive(r,2));assert(alive(r,1));
    tick(r);tick(r);power(r,3,'foxAttack',2);tick(r);
    assert.equal(seat(r,2).fx.cause,'狐の襲撃');
  }
});

test('ぶた男の追加勝利は人狼の襲撃による死亡で成立する', () => {
  for(const [attacker,attack] of [['wolf','attack'],['九尾の狐','foxAttack'],['襲撃のゾンビ','zAttack']]){
    const r=board(['wolf',attacker,'ぶた男',...Array(5).fill('citizen')]);
    power(r,2,attack,3);tick(r);assert(!alive(r,3));
    tick(r);vote(r,4,1);tick(r);
    if(attacker==='wolf'){tick(r);tick(r);vote(r,4,2);tick(r);}
    assert.equal(r.phase,'ended');assert.equal(r.victors.includes(3),attacker==='wolf');
  }
});

test('二丁拳銃が片方で罠にかかると選択順によらず二人護衛が失敗する', () => {
  for(const ids of [[4,5],[5,4]]){
    const r=board(['wolf','二丁拳銃','罠師','citizen','citizen','citizen']);
    power(r,2,'double',...ids);power(r,3,'trap',4);power(r,1,'attack',5);tick(r);
    assert.equal(seat(r,2).fx.cause,'罠');assert.equal(seat(r,5).fx.cause,'人狼の襲撃');
    assert(alive(r,1));assert(alive(r,4));
  }
});

test('護衛と聖なる護りは同じ襲撃で発動し、純愛者の身代わりでは護りが残る', () => {
  for(const [role,ability] of [['guard','guard'],['罠師','trap'],['純愛者','love']]){
    const r=board(['wolf',role,'聖職者','citizen','wolf','citizen','citizen','citizen'],
      'night',role==='純愛者'?0:1);
    if(role==='純愛者'){power(r,2,ability,4);firstDawn(r);tick(r);tick(r);}
    else power(r,2,ability,4);
    power(r,3,'holy',4);power(r,1,'attack',4);tick(r);
    assert(alive(r,4));assert.equal(!!seat(r,4).fx.holy,role==='純愛者');
    assert.equal([1,5].filter(id=>!alive(r,id)).length,role==='罠師'?1:0);assert.equal(alive(r,2),role!=='純愛者');
    tick(r);tick(r);power(r,alive(r,5)?5:1,'attack',4);tick(r);
    assert.equal(alive(r,4),role==='純愛者');
  }
});

test('悪女の本命が後追いすると悪女を継いだ生霊も後追いし、手玉は生き残る', () => {
  const r=board(['wolf','生霊','悪女','citizen','citizen','citizen','citizen'],'night',0);
  power(r,2,'spirit',3);power(r,3,'seduce',4,5);firstDawn(r);tick(r);tick(r);
  power(r,1,'attack',3);tick(r);
  assert.equal(seat(r,2).role,'悪女');assert.equal(seat(r,2).fx.cause,'後追い');
  assert.equal(seat(r,4).fx.cause,'後追い');assert(alive(r,5));
});

test('元の飼い主が怪盗・生霊で番犬を継いだ場合は自己護衛も自己噛みもできない', () => {
  for(const [role,ability] of [['怪盗','steal'],['生霊','spirit']]){
    const r=board(['wolf',role,'番犬','citizen','citizen','citizen'],'night',0);
    power(r,2,ability,3);power(r,3,'owner',2);firstDawn(r);tick(r);
    if(role==='生霊')vote(r,4,3);
    tick(r);assert.equal(info(r,2).role,'番犬');
    assert(!info(r,2).powers.some(a=>a.id==='biteOwner'));
    assert.throws(()=>power(r,2,'biteOwner',2));
    power(r,1,'attack',2);tick(r);assert.equal(seat(r,2).fx.cause,'人狼の襲撃');
  }
});

test('純愛者は饒舌のお題未達を身代わりにでき、能力未入力による突然死では後追いする', () => {
  for(const role of ['饒舌な狩人','饒舌な人狼','饒舌な妖狐','guard']){
    const r=board(['wolf','純愛者',role,...Array(5).fill('citizen')],'night',0);
    power(r,2,'love',3);firstDawn(r);tick(r);tick(r);
    if(role==='guard'){
      r.moderation.powerTimeout=true;power(r,1,'attack',4);tick(r);
      assert.equal(seat(r,3).fx.cause,'突然死');assert.equal(seat(r,2).fx.cause,'後追い');
    }else{
      assert(alive(r,3));assert.equal(seat(r,2).fx.cause,'身代わり');
    }
  }
});

test('復讐者は封印の通知を受けず、その夜にも仇敵を指名できる', () => {
  const r=board(['wolf','封魔の狼信者','復讐者','citizen','citizen'],'vote');
  power(r,2,'seal',3);tick(r);assert(!info(r,3).notes.some(s=>s.includes('封じ')));
  power(r,3,'enemy',1);tick(r);assert.equal(seat(r,3).fx.enemy,1);
  assert(info(r,3).notes.includes('仇敵：席1。'));assert(!info(r,1).notes.includes('仇敵：席1。'));
});

test('襲撃のゾンビの追加襲撃は感染の入力にならず、感染を取り消すと再び未入力になる', () => {
  for(const cancel of [false,true]){
    const r=board(['wolf','襲撃のゾンビ','citizen','citizen','citizen','citizen']);
    r.moderation.powerTimeout=true;
    power(r,1,'attack',5);power(r,2,'zAttack',4);
    assert(info(r,2).powerRequired);assert(needsRoleChoice(info(r,2)));
    power(r,2,'infect',3);assert(!info(r,2).powerRequired);
    if(cancel)go(r,2,'cancelPower',{ability:'infect'});
    assert.equal(info(r,2).powerRequired,cancel);tick(r);
    assert.equal(alive(r,2),!cancel);assert.equal(!!seat(r,3).fx.infected,!cancel);
    if(cancel)assert.equal(seat(r,2).fx.cause,'突然死');
  }
});

test('護衛・罠・妖狐の耐性で止まった襲撃では身代わりは倒れず、襲撃が届く時だけ代わりに倒れる', () => {
  const guarded=board(['wolf','貴族','奴隷','guard','citizen','citizen','citizen']);
  seat(guarded,3).fx.noble=2;
  power(guarded,1,'attack',2);power(guarded,4,'guard',2);tick(guarded);
  assert(guarded.players.every(p=>p.alive));
  const trapped=board(['wolf','貴族','奴隷','罠師','wolf','citizen','citizen','citizen']);
  seat(trapped,3).fx.noble=2;
  power(trapped,1,'attack',2);power(trapped,4,'trap',2);tick(trapped);
  assert(alive(trapped,2) && alive(trapped,3));assert.equal([1,5].filter(id=>seat(trapped,id).fx.cause==='罠').length,1);
  const resistant=board(['wolf','fox','純愛者','citizen','citizen','citizen','citizen']);
  seat(resistant,3).fx.love=2;
  power(resistant,1,'attack',2);tick(resistant);
  assert(resistant.players.every(p=>p.alive));
  const reached=board(['wolf','貴族','奴隷','guard','citizen','citizen','citizen']);
  seat(reached,3).fx.noble=2;
  power(reached,1,'attack',2);power(reached,4,'guard',5);tick(reached);
  assert(alive(reached,2));assert.equal(seat(reached,3).fx.cause,'身代わり');
  const pierced=board(['一途な人狼','貴族','奴隷','guard','wolf','citizen','citizen','citizen']);
  seat(pierced,3).fx.noble=2;
  power(pierced,1,'pierce',2);power(pierced,4,'guard',2);tick(pierced);
  assert(alive(pierced,2));assert.equal(seat(pierced,3).fx.cause,'身代わり');
});

test('噛み先が未入力の夜は抽選で一人を襲い、見送り・貯蓄の合意、仮死、病人の夜、マッチ、時間切れの脱落では襲わない', () => {
  const idle=board(['wolf','wolf','seer','citizen','citizen','citizen','citizen']);
  rawTick(idle);
  const fallen=idle.players.filter(p=>!p.alive);
  assert.equal(fallen.length,1);assert.equal(fallen[0].fx.cause,'人狼の襲撃');assert(!wolfKinds.has(fallen[0].role));
  assert.equal(idle.day,2);
  const sick=board(['wolf','citizen','citizen','citizen','citizen']);
  sick.sickNight=1;rawTick(sick);assert(sick.players.every(p=>p.alive));
  const asleep=board(['蘇る人狼','citizen','citizen','citizen','citizen']);
  power(asleep,1,'sleep');rawTick(asleep);
  assert.deepEqual(asleep.players.filter(p=>!p.alive).map(p=>p.fx.cause),['仮死']);
  const matched=board(['wolf','マッチ売り','citizen','citizen','citizen','citizen']);
  power(matched,2,'match',1);rawTick(matched);assert(matched.players.every(p=>p.alive));
  for(const [role,id] of [['能ある人狼','spare'],['ギャンブル狼','stockAttack']])for(const both of [true,false]){
    const r=board([role,'wolf','citizen','citizen','citizen','citizen','citizen']);
    power(r,1,id);if(both)power(r,2,id);rawTick(r);
    assert.equal(r.players.filter(p=>!p.alive).length,both?0:1);
    assert.equal(r.banked,Number(both && id==='stockAttack'));
  }
  const strict=board(['wolf','citizen','citizen','citizen','citizen']);
  strict.moderation.powerTimeout=true;rawTick(strict);
  assert.equal(seat(strict,1).fx.cause,'突然死');assert.equal(strict.players.filter(p=>!p.alive).length,1);
});

test('市民陣営が一人もいない配役は開始前に断る', () => {
  assert.match(customProblem({wolf:2,traitor:3},5),/市民陣営/);
  assert.match(customProblem({wolf:1,fox:1,'コウモリ男':3},5),/市民陣営/);
  assert.equal(customProblem({wolf:1,traitor:3,citizen:1},5),'');
  assert.equal(customProblem({wolf:1,traitor:3,'光の使徒':1},5),'');
});

test('公式表の通常116役の人数カウント・占い・霊能・護衛なしの襲撃結果',()=>{
  const countedWolves='wolf 饒舌な人狼 大狼 強欲な人狼 賢狼 蘇る人狼 能ある人狼 一途な人狼 一匹狼 呪狼 新種の人狼 心眼の人狼 ギャンブル狼 人狼王 窮地の人狼'.split(' ');
  const neutral=['fox','子狐','九尾の狐','饒舌な妖狐','変異狐'];
  const unusualWhite=['大狼','新種の人狼'];
  const normal=Object.keys(roles).filter(id=>!overlays.has(id)&&!['光の使徒','闇の化身','銀色の影'].includes(id));
  assert.equal(normal.length,116);
  for(const id of normal){
    const r=board(['wolf',id,'citizen','citizen','citizen','citizen','citizen']);
    const player=seat(r,2),isWolf=countedWolves.includes(id);
    assert.equal(wolfKinds.has(id),isWolf,id);
    assert.equal(foxKinds.has(id),neutral.includes(id),id);
    const black=isWolf&&!unusualWhite.includes(id)||['番犬','狼憑き','狼憑きの狩人'].includes(id);
    assert.equal(reading(player,false,1),black?'人狼です':'人狼ではありません',id);
    const medium=id==='大狼'?'大狼でした':id==='子狐'?'子狐でした':(isWolf&&id!=='新種の人狼'||id==='番犬')?'人狼でした':'人狼ではありませんでした';
    assert(mediumLine(player).includes(medium),id);
    if(isWolf && id!=='一匹狼'){assert(!info(r,1).targets.includes(2),id);continue;}
    power(r,1,'attack',2);rawTick(r);
    const survives=['一匹狼','fox','九尾の狐','饒舌な妖狐','変異狐','サイコ','長老','鉄の女','呪われし者'].includes(id);
    assert.equal(player.alive,survives,id);
    if(id==='赤ずきん')assert(player.fx.hoodSleeping);
    if(id==='鉄の女')assert.equal(player.fx.ironDue,2);
    if(id==='呪われし者')assert.equal(player.role,'wolf');
  }
});

test('初夜に使えない五役の能力は次の夜に開き、初夜の神父と詩人は報告しない',()=>{
  for(const [role,ability] of [['逃亡者','escape'],['暗殺者','kill'],['聖騎士','knight'],['魔女','poison'],['魔法少女','scan']]){
    const r=board(['wolf',role,'citizen','citizen','citizen'],'night',0);
    assert.deepEqual(info(r,2).powers,[],role);
    firstDawn(r);tick(r);tick(r);
    assert(info(r,2).powers.some(p=>p.id===ability),role);
  }
  const r=board(['wolf','guard','神父','詩人','citizen'],'night',0);
  power(r,2,'guard',3);firstDawn(r);
  assert.deepEqual(info(r,3).readings,[]);assert(!r.log.some(line=>line.includes('訪れました')));
});

test('初夜の自動占いは6役に届き、賢者と妖術師で抽選対象が変わる',()=>{
  for(const role of ['seer','偽占い師','賢者','妖術師','子狐','黒い占い師']){
    const r=board(['wolf',role,'サイコ','fox',role==='妖術師'?'狼憑き':'citizen'],'night',0);
    firstReadings(r);
    assert.equal(info(r,2).readings.length,1,role);
    const selected=seat(r,2).fx.firstScan;
    assert(role==='妖術師'?[1,5].includes(selected):selected===5,role);
    assert(!info(r,2).powers.some(p=>p.id==='scan'),role);
    firstReadings(r);assert.equal(info(r,2).readings.length,1);
  }
  const fallback=board(['seer','サイコ','サイコ','サイコ','サイコ'],'night',0);
  firstReadings(fallback);firstDawn(fallback);
  assert.equal(seat(fallback,1).fx.cause,'夜の反撃');
});

test('役職の変化と開始時のサブ役職の割当は競合しても重複せず、配れない編成は開始前に判明する',()=>{
  assert.match(customProblem({citizen:4,wolf:1,'酔っぱらい':4,'恋人':2}),/一人一つ/);
  for(const n of [5,6,7,11,12,16,17,20]){
    const limit=n<=6?1:n<=11?2:n<=16?3:4;
    assert.equal(customProblem({wolf:limit,citizen:n-limit}),'');
    assert.match(customProblem({wolf:limit,'大狼':1,citizen:n-limit-1}),/人まで/);
  }
  const counts={wolf:1,fox:1,citizen:5,'光の使徒':1,'銀色の影':2,'恋人':2,'悪魔':2,'疫病神':2,'狐憑き':4};
  for(let n=0;n<16;n++){
    const r=newRoom('TEST23');for(let i=0;i<10;i++)addPlayer(r,'席'+i);
    go(r,1,'preset',{preset:'custom',counts});go(r,1,'start');
    assert(r.players.every(p=>p.fx.subs.length===1));
    for(const sub of overlays)assert.equal(r.players.filter(p=>p.fx.subs.includes(sub)).length,counts[sub]||0);
  }
});

test('仮死中は墓場を送受信できず、蘇る人狼だけが狼の秘密の文字会話に残る',()=>{
  const r=board(['蘇る人狼','赤ずきん','wolf','ささやく狂人','テレパシスト','citizen','citizen','citizen']);
  seat(r,5).fx.telepathy=3;
  for(const i of [1,2,6]){seat(r,i).alive=false;seat(r,i).fx.cause=i===6?'処刑':'仮死';}
  r.moderation.afterlifeVoice=true;
  for(const i of [1,2])for(const media of ['voice','text']){
    assert(!canHear(r,seat(r,i),seat(r,6),media));
    assert(!canHear(r,seat(r,6),seat(r,i),media));
  }
  for(const medium of ['text','voice'])assert(canHear(r,seat(r,1),seat(r,3),medium) && canHear(r,seat(r,3),seat(r,1),medium));
  for(const i of [3,4,5])assert(canHear(r,seat(r,1),seat(r,i),'pack') && canHear(r,seat(r,i),seat(r,1),'pack'));
  assert.deepEqual(info(r,2).pack,[]);assert.deepEqual(info(r,1).powers,[]);
  power(r,3,'attack',7);
  assert.equal(info(r,3).packVotes.length,1);
  for(const i of [1,4,5])assert.deepEqual(info(r,i).packVotes,[]);
});

test('純愛者は護衛より先に身代わりになり、鉄の女の遅延死・蘇る人狼の仮死では後追いする',()=>{
  for(const role of ['citizen','鉄の女','蘇る人狼']){
    const r=board(['wolf','純愛者',role,'guard','citizen','citizen','citizen']);
    seat(r,2).fx.love=3;
    if(role==='蘇る人狼'){power(r,3,'sleep');power(r,1,'attack',7);}
    else {power(r,1,'attack',3);if(role==='citizen')power(r,4,'guard',3);}
    tick(r);
    if(role==='citizen'){assert(alive(r,3));assert.equal(seat(r,2).fx.cause,'身代わり');}
    if(role==='鉄の女'){assert(alive(r,2)&&alive(r,3));tick(r);tick(r);tick(r);assert.equal(seat(r,2).fx.cause,'後追い');}
    if(role==='蘇る人狼'){assert.equal(seat(r,2).fx.cause,'後追い');assert.equal(seat(r,3).fx.cause,'仮死');}
  }
});

test('変化先の初期設定で初日占い・逃亡・配達・祝福・封印・処刑代理を処理する',()=>{
  for(const role of ['seer','逃亡者','新聞配達','幸福の梟','封魔の狼信者','貴族の息子']){
    const phase=['封魔の狼信者','貴族の息子'].includes(role)?'vote':'night';
    const r=board(['wolf',role,'citizen','citizen','citizen','citizen','citizen'],phase,role==='seer'?0:1);
    const p=seat(r,2);p.fx.defaultSettings=true;p.fx.origin=role==='封魔の狼信者'?'闇の化身':'光の使徒';
    if(role==='seer'){r.moderation.firstWhite=false;firstReadings(r);assert(p.fx.firstScan);}
    if(role==='逃亡者'){tick(r);assert.equal(p.fx.cause,'逃亡せず');}
    if(role==='新聞配達'){power(r,2,'publish');power(r,1,'attack',3);tick(r);assert(r.log.some(s=>s.includes('新聞：')));tick(r);tick(r);assert.deepEqual(info(r,2).powers,[]);}
    if(role==='幸福の梟'){power(r,2,'bless',3);tick(r);tick(r);tick(r);assert.deepEqual(info(r,2).powers,[]);}
    if(role==='封魔の狼信者'){power(r,2,'seal',3);tick(r);tick(r);tick(r);assert(!info(r,2).powers[0].targets.includes(3));}
    if(role==='貴族の息子'){vote(r,3,2);tick(r);assert.equal(r.phase,'judgment');power(r,2,'proxy',4);assert.equal(r.phase,'night');assert.equal(r.executed,4);assert(alive(r,2));}
  }
});

test('公開した開票表は市長の2票と疫病神の0票を示し、非公開の村では投票者に結び付けない',()=>{
  const r=board(['wolf','市長','citizen','citizen','citizen'],'vote');
  seat(r,3).fx.subs=['疫病神'];vote(r,2,4);vote(r,3,4);tick(r);
  const rows=info(r,1).votes.at(-1).rows;
  assert.deepEqual(rows.filter(row=>row.target===4).map(row=>row.weight),[2,0]);
  r.moderation.showVotes=false;assert.deepEqual(info(r,1).votes,[]);
});

test('聖騎士と指導者は市民側のジキルや純愛者を指定しても自害しない',()=>{
  for(const role of ['聖騎士','指導者'])for(const other of ['ジキルとハイド','純愛者']){
    const r=board(['wolf',role,other,'citizen','citizen','citizen'],role==='指導者'?'day':'night');
    if(role==='指導者')power(r,2,'edict',3);
    else {power(r,2,'knight',3);tick(r);}
    assert(alive(r,2));assert(!alive(r,3));
  }
});

test('悪魔が眷属に選んだ人が同じ追加行動で死亡したら、本来の陣営のまま決着する',()=>{
  const r=board(['wolf','citizen','わら人形','citizen','citizen','citizen'],'judgment');
  const demon=seat(r,2);demon.alive=false;demon.fx.awake=true;demon.fx.subs=['悪魔'];
  seat(r,3).alive=false;r.pending=[{actor:2,type:'minion'},{actor:3,type:'revenge'}];r.continuation='night';
  power(r,2,'minion',4);power(r,3,'revenge',4);
  assert(!alive(r,4));assert(!seat(r,4).fx.minion);assert(!demon.fx.chosenMinion);
  assert(winners(r,'市民陣営').includes(4));assert(!winners(r,'市民陣営').includes(2));
});

test('狼少年の偽装は通常占いを変え、魔法少女には本来の判定が届く',()=>{
  const r=board(['wolf','狼少年','seer','魔法少女','citizen','citizen','citizen'],'vote');
  power(r,2,'disguise',5);tick(r);
  power(r,3,'scan',5);power(r,4,'scan',5);
  assert.match(info(r,3).readings.at(-1),/（黒）/);assert.match(info(r,4).readings.at(-1),/（白）/);
});

test('パン屋と毎朝の新聞配達の死亡は翌朝に村へ伝わり、酔ったままなら知らせない',()=>{
  for(const [role,item] of [['baker','パン'],['新聞配達','新聞']])for(const drunk of [false,true]){
    const r=board(['wolf',role,'citizen','citizen','citizen','citizen']);
    if(drunk)seat(r,2).fx.subs.push('酔っぱらい');
    power(r,1,'attack',2);tick(r);
    assert.equal(r.log.includes('今日は'+item+'が届きませんでした。'),!drunk);
    assert.equal(info(r,3).news.some(e=>e.day===2 && e.kind==='morning' && e.text==='今日は'+item+'が届きませんでした。'),!drunk);
  }
});
test('複数のパン屋がいても朝のパンは村全員に一件届き、最後の一人が倒れた翌朝だけ不着を知らせる',()=>{
  const r=board(['新種の人狼','baker','baker','チキン','チキン','citizen','citizen','citizen'],'night',0);
  r.moderation.appeals='first';
  const bread='パンが焼けました。', missing='今日はパンが届きませんでした。';
  const breadNews=(p,day)=>view(r,p).news.filter(e=>e.kind==='morning' && e.day===day && e.text.includes('パン')).map(e=>e.text);
  firstDawn(r);
  assert.equal(r.phase,'appeal');
  for(const p of r.players)assert.deepEqual(breadNews(p,1),[bread]);
  const notices=info(r,6).news.filter(e=>e.kind==='morning');
  assert(notices.every(e=>e.phase==='dawn' && e.day===1));
  assert.deepEqual(notices.map(e=>e.text),[bread,'新種の人狼の気配があります。','チキンの鳴き声が響きました。']);
  assert(publicBoard(info(r,1)).news.some(e=>e.day===1 && e.text===bread));
  assert.deepEqual(r.chat.map(m=>m.text),notices.map(e=>e.text));
  assert(r.chat.every(m=>m.kind==='morning' && m.from===null && m.name==='朝のお知らせ' && m.day===1));
  assert(publicBoard(info(r,1)).chat.some(m=>m.kind==='morning' && m.text===bread));
  for(const [target,day,expected] of [[2,2,[bread]],[3,3,[missing]],[6,4,[]]]){
    go(r,1,'scene',{phase:'night'});power(r,1,'attack',target);tick(r);
    for(const p of r.players){
      assert.deepEqual(breadNews(p,day),expected);
      assert.deepEqual(view(r,p).chat.filter(m=>m.day===day && m.text.includes('パン')).map(m=>m.text),expected);
    }
  }
});

test('夜の追加行動がすべて済んでから、道連れと後追いを犠牲者・新聞・探偵に一度ずつ載せる',()=>{
  const r=board(['wolf','わら人形','新聞配達','名探偵','citizen','citizen','citizen','citizen']);
  seat(r,5).fx.partners=[6];seat(r,6).fx.partners=[5];
  power(r,1,'attack',2);tick(r);
  assert.equal(r.phase,'judgment');
  assert(!r.news.some(e=>e.kind==='nightLoss'));assert.deepEqual(r.chat,[]);
  power(r,2,'revenge',5);
  assert.equal(r.phase,'day');
  const news=info(r,7).news.filter(e=>e.kind==='nightLoss');
  assert.equal(news.length,1);
  assert.deepEqual(news[0].casualties,{bitten:['席2'],other:['席5','席6']});
  const paper=r.chat.filter(m=>m.kind==='morning' && m.text.startsWith('新聞：'));
  assert.equal(paper.length,1);assert.match(paper[0].text,/席2（人狼の襲撃）、席5（道連れ）、席6（後追い）/);
  assert.deepEqual(info(r,4).readings,['席2 はわら人形です。','席5 は市民です。','席6 は市民です。']);
  assert.deepEqual(info(r,7).readings,[]);
});

test('夜の追加行動で新聞配達が死亡した朝は不配になり、わら人形が退出しても襲撃の記録は残る',()=>{
  for(const mode of ['新聞配達を指名','退出','時間切れ','村主の場面変更']){
    const r=board(['wolf','わら人形','新聞配達','名探偵','citizen','citizen','citizen']);
    power(r,1,'attack',2);tick(r);
    if(mode==='新聞配達を指名')power(r,2,'revenge',3);
    if(mode==='退出')leave(r,seat(r,2),1000);
    if(mode==='時間切れ')tick(r);
    if(mode==='村主の場面変更')go(r,1,'scene',{phase:'vote'});
    const news=r.news.filter(e=>e.kind==='nightLoss');
    assert.equal(news.length,1);assert.deepEqual(news[0].casualties.bitten,['席2']);
    assert.equal(news[0].casualties.other.length,mode==='退出'?0:1);
    if(mode==='新聞配達を指名')assert.deepEqual(r.chat.map(m=>m.text),['今日は新聞が届きませんでした。']);
  }
});

test('迷惑な狩人がサイコを護衛した夜は、狩人まで襲撃が届いた場合に限ってサイコを道連れにする',()=>{
  for(const hit of ['襲撃','見送り','他の狩人が護衛']){
    const r=board(['能ある人狼','迷惑な狩人','サイコ','guard','citizen','citizen']);
    power(r,2,'guard',3);
    if(hit==='他の狩人が護衛')power(r,4,'guard',2);
    if(hit==='見送り')power(r,1,'spare');else power(r,1,'attack',2);
    tick(r);
    assert(!alive(r,2));assert.equal(alive(r,3),hit!=='襲撃');
    if(hit==='襲撃')assert.equal(seat(r,3).fx.cause,'道連れ');
  }
});

test('仇敵のサンタ・トナカイの退去と、仇敵が実際に死亡した場合で復讐者の勝敗が分かれる',()=>{
  for(const enemy of [2,3,5]){
    const r=board(['能ある人狼','サンタ','赤鼻のトナカイ','復讐者','citizen','citizen'],'night',0);
    power(r,4,'enemy',enemy);
    for(const gift of [1,3,4,5,6]){
      if(r.day){go(r,1,'scene',{phase:'night'});power(r,1,'spare');}
      power(r,2,'gift',gift);tick(r);
    }
    assert(seat(r,2).fx.departed && seat(r,3).fx.departed);
    go(r,1,'scene',{phase:'night'});power(r,1,'attack',5);tick(r);
    go(r,1,'vote');vote(r,6,1);tick(r);
    assert.equal(r.winner,'市民陣営');
    assert.equal(info(r,4).players[3].won,enemy===5);
  }
});

test('30日目の夜は最終行動を解決し、未決着なら全員死亡、決着していれば通常の勝者を確定する',()=>{
  for(const target of [1,6]){
    const r=board(['wolf','わら人形','てるてる坊主','聖職者','巫女','citizen','citizen','citizen'],'vote',30);
    vote(r,1,3);tick(r);
    power(r,1,'attack',2);power(r,4,'holy',7);power(r,5,'shrine');tick(r);
    assert.equal(r.phase,'judgment');power(r,2,'revenge',target);
    assert.equal(r.phase,'ended');assert.equal(r.day,30);
    assert(r.news.every(e=>e.day<=30));
    const state=info(r,4);
    if(target===1){
      assert.equal(state.winner,'市民陣営');assert(alive(r,5));assert(alive(r,7));
    }else{
      assert.equal(state.winner,'全滅');assert(!state.players.some(p=>p.alive));
      assert.deepEqual(state.players.filter(p=>p.won).map(p=>p.id),[3]);
      assert.match(state.news.at(-1).text,/30日目の夜/);
    }
    go(r,1,'again');assert.equal(r.day,0);assert(!r.dawnReport);assert.deepEqual(r.chat,[]);
  }
});

test('非公開開票は補正・入れ替え後の得票だけを席順で渡し、決選は決選の候補だけを載せる',()=>{
  const r=board(['wolf','市長','悪徳政治家','citizen','citizen','citizen','墓場の司祭'],'vote');
  r.moderation.showVotes=false;seat(r,4).fx.subs=['疫病神'];
  seat(r,7).alive=false;seat(r,7).fx.graveVote=true;
  vote(r,2,6);vote(r,4,5);vote(r,1,5);vote(r,7,5);power(r,3,'swap',4,6);tick(r);
  const expected=[0,0,0,2,2,0];
  assert.equal(r.phase,'defense');
  while(r.phase==='defense')tick(r);
  vote(r,2,5);tick(r);
  for(const p of r.players){
    const state=view(r,p);
    assert.deepEqual(state.votes,[]);
    const [first,final]=state.voteTotals;
    assert.equal(first.runoff,false);assert.equal(final.runoff,true);
    assert.deepEqual(first.totals,expected.map((count,i)=>({target:i+1,count})));
    assert.deepEqual(final.totals,[{target:4,count:0},{target:5,count:2}]);
    assert.deepEqual(Object.keys(first).sort(),['day','result','runoff','totals']);
    const stream=publicBoard(state);assert.deepEqual(stream.ballots,[]);
    assert.deepEqual(stream.totals,[{name:'席4',count:0},{name:'席5',count:2}]);
  }
});

test('襲撃で勝敗が決まった朝も、パンの配達・不配は結果画面のチャットに残る',()=>{
  for(const target of [2,3]){
    const r=board(['wolf','baker','citizen']);
    power(r,1,'attack',target);tick(r);
    assert.equal(r.phase,'ended');
    for(const p of r.players){
      const posts=view(r,p).chat.filter(m=>m.kind==='morning');
      assert.deepEqual(posts.map(m=>[m.day,m.from,m.text]),[[2,null,target===2?'今日はパンが届きませんでした。':'パンが焼けました。']]);
    }
    assert.equal(r.news.at(-1).kind,'ended');
  }
});
