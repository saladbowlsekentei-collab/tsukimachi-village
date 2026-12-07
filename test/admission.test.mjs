import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {memoryVillage} from './memory-village.mjs';
import {CHAT_VERSION, HEADER, PART, VERSION, header, newEndpoint, newIdentity, newSecret, openFrame, privateChatVersions, safetyNumber, sealFrame, signChallenge, verifyChallenge} from '../public/secure.js';
import {join, login, request, saveLineup, sessionTests, type, waitFor} from './room-flow.mjs';
import {recommended} from '../public/rules.js';

sessionTests(memoryVillage);

test('同じ5人で2局続け、再戦の瞬間に切断した2人も元の席で3局目を始められる',async t=>{
  const server=memoryVillage(t), secret=newSecret();
  const host=await login(server,'create','村主',secret), seats=[host];
  await saveLineup(host.ws,{wolf:1,citizen:4});
  for(let i=2;i<=5;i++)seats.push(await join(server,host,'席'+i,secret));
  let turn=0;
  for(const round of [1,2,3]){
    const opening=seats.map(s=>waitFor(s.ws,m=>m.state?.phase==='night' && m.state.round===round));
    host.ws.send(JSON.stringify({type:'start',turn}));
    const states=(await Promise.all(opening)).map(m=>m.state);
    assert.deepEqual(states.map(s=>s.me),[1,2,3,4,5]);
    if(round===3)break;
    const day=await request(host.ws,{type:'cut',turn:states[0].turn},m=>m.state?.phase==='day');
    const vote=await request(host.ws,{type:'vote',turn:day.state.turn},m=>m.state?.phase==='vote');
    const wolf=states.find(s=>s.role==='wolf').me;
    const ended=waitFor(host.ws,m=>m.state?.phase==='ended');
    for(const [i,s] of seats.entries())s.ws.send(JSON.stringify({type:'choose',turn:vote.state.turn,target:i+1===wolf?wolf%5+1:wolf}));
    turn=(await ended).state.turn;
    const away=waitFor(host.ws,m=>m.state?.players.filter(p=>!p.connected).length===2);
    for(const s of seats.slice(-2))s.ws.close();
    await away;
    const lobby=(await request(host.ws,{type:'again',turn},m=>m.state?.phase==='lobby')).state;
    assert.deepEqual(lobby.players.filter(p=>!p.connected).map(p=>p.id),[4,5]);
    for(const id of [4,5]){
      const saved=seats[id-1];
      seats[id-1]=await login(server,'resume','席'+id,secret,host.code,saved);
      assert.equal(seats[id-1].token,saved.token);
    }
    turn=lobby.turn;
  }
});

test('a daytime faction text frame reaches only the eligible endpoint through the relay',async t=>{
  const server=memoryVillage(t), secret=newSecret(), host=await login(server,'create','村主',secret), seats=[host];
  await saveLineup(host.ws,{wolf:1,fox:1,'ささやく背教者':1,'背徳者':1,citizen:1});
  for(let i=2;i<=5;i++)seats.push(await join(server,host,'席'+i,secret));
  const started=seats.map(p=>waitFor(p.ws,m=>m.state?.phase==='night'));
  host.ws.send(JSON.stringify({type:'start',turn:0}));
  const states=(await Promise.all(started)).map(m=>m.state);
  const sender=states.find(s=>s.role==='fox'), mate=states.find(s=>s.role==='ささやく背教者');
  const endpoint=seats[sender.me-1].endpoint, ws=seats[sender.me-1].ws;
  const keys=[];
  const received=[];
  for(const state of states.filter(s=>s!==sender)){
    const seat=seats[state.me-1], p=state.players.find(p=>p.id===state.me);
    keys.push([p.id,(await endpoint.link(host.code,p.name,seat.endpoint.peer)).send]);
    seat.ws.on('message',(buf,binary)=>{if(binary)received.push([p.id,buf[0]]);});
  }
  for(const medium of ['foxes','zombies','lovers','pack']){
    const version=privateChatVersions[medium];
    ws.send(await sealFrame(header(sender.turn,1,version),sender.me,keys,new Uint8Array(1280)));
  }
  await request(ws,{type:'refresh'},type('state'));
  assert.deepEqual(received,[[mate.me,privateChatVersions.foxes]]);
});

test('a host can leave the capacity open, save one role, and clear all roles as people arrive', async t => {
  const server = memoryVillage(t), secret = newSecret();
  const {ws, nonce} = await server.open();
  const identity = await newIdentity(), endpoint = await newEndpoint(secret, '村主', identity);
  const msg = {type:'create', name:'村主', voiceEnabled:false, peer:endpoint.peer, admission:endpoint.admission};
  msg.proof = await signChallenge(identity, nonce, msg);
  const first = waitFor(ws, m => m.state?.phase === 'lobby');
  const owner = {ws, code:(await request(ws, msg, type('session'))).code};
  const initial = (await first).state;
  assert.equal(initial.capacity, 20);
  assert.deepEqual(initial.customCounts, {});
  await saveLineup(ws, {seer:1});
  const arrival = waitFor(ws, m => m.state?.players.length === 2);
  const guest = await join(server, owner, '友達', secret);
  assert.deepEqual((await arrival).state.customCounts, {seer:1});
  const cleared = waitFor(guest.ws, m => m.state && Object.keys(m.state.customCounts).length === 0);
  await saveLineup(ws, {});
  assert.equal((await cleared).state.players.length, 2);
});

test('creation honors the signed capacity and starts with zero roles even for older clients',async t=>{
  const server=memoryVillage(t), secret=newSecret(), {ws,nonce}=await server.open();
  const identity=await newIdentity(), endpoint=await newEndpoint(secret,'村主',identity);
  const counts={wolf:1,'双子':1};
  const msg={type:'create',name:'村主',capacity:2,counts,peer:endpoint.peer,admission:endpoint.admission};
  msg.proof=await signChallenge(identity,nonce,msg);
  assert.equal(await verifyChallenge(nonce,{...msg,capacity:4}),false);
  assert.equal(await verifyChallenge(nonce,{...msg,counts:{}}),false);
  const first=waitFor(ws,m=>m.state?.phase==='lobby');
  const owner={ws,code:(await request(ws,msg,type('session'))).code};
  const state=(await first).state;
  assert.equal(state.capacity,2);
  assert.deepEqual(state.customCounts,{});
  assert.deepEqual((await saveLineup(ws,counts)).state.customCounts,counts);
  const friend=await join(server,owner,'友達',secret);
  assert.match((await login(server,'join','もう一人',secret,owner.code,null,'error')).response.message,/満員/);
  assert.match((await request(friend.ws,{type:'capacity',turn:0,capacity:5},type('error'))).message,/村主/);
  assert.match((await request(ws,{type:'capacity',turn:0,capacity:1},type('error'))).message,/現在の参加者/);
  await request(ws,{type:'capacity',turn:0,capacity:5},m=>m.state?.capacity===5);
  const waiting=await login(server,'join','申請者',secret,owner.code,null,'waiting');
  const refused=waitFor(waiting.ws,type('denied'));
  await request(ws,{type:'capacity',turn:0,capacity:2},m=>m.state?.capacity===2);
  await refused;
  await request(ws,{type:'capacity',turn:0,capacity:3},m=>m.state?.capacity===3);
  await join(server,owner,'もう一人',secret);
});

test('a text-only village is created with the signed choice and relays only text until the host enables voice',async t=>{
  const server=memoryVillage(t),secret=newSecret(),{ws,nonce}=await server.open();
  const identity=await newIdentity(),endpoint=await newEndpoint(secret,'村主',identity);
  const create={type:'create',name:'村主',voiceEnabled:false,peer:endpoint.peer,admission:endpoint.admission};
  create.proof=await signChallenge(identity,nonce,create);
  assert.equal(await verifyChallenge(nonce,{...create,voiceEnabled:true}),false);
  const opening=waitFor(ws,m=>m.state?.phase==='lobby');
  const owner={ws,code:(await request(ws,create,type('session'))).code};
  assert.equal((await opening).state.channel,null);
  const friend=await join(server,owner,'友達',secret);
  const keys=await endpoint.link(owner.code,'友達',friend.endpoint.peer);
  const seen=[];friend.ws.on('message',(buf,binary)=>{if(binary)seen.push(buf[0]);});
  const sendPacket=async(turn,seq,version)=>ws.send(await sealFrame(header(turn,seq,version),1,[[2,keys.send]],new Uint8Array(1280)));
  await sendPacket(0,1,VERSION);await sendPacket(0,1,CHAT_VERSION);
  await request(ws,{type:'say',turn:0,text:'同期'},type('error'));
  assert.deepEqual(seen,[CHAT_VERSION]);
  const changed=waitFor(friend.ws,m=>m.state?.voiceEnabled===true);
  const enabled=await request(ws,{type:'roomVoice',turn:0,voiceEnabled:true},m=>m.state?.voiceEnabled===true);
  const turn=enabled.state.turn;assert(turn>0);assert.equal((await changed).state.channel,'village');
  await sendPacket(0,2,VERSION);await sendPacket(turn,3,VERSION);
  await request(ws,{type:'say',turn,text:'同期'},type('error'));assert.deepEqual(seen,[CHAT_VERSION,VERSION]);
});

test('the relay delivers afterlife text only to the other dead seat and drops muted audio and stale night frames',async t=>{
  const server=memoryVillage(t),secret=newSecret();
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const host=await login(server,'create','村主',secret), seats=[host];
  await saveLineup(host.ws, {wolf:1,citizen:6});
  for(let i=2;i<=7;i++)seats.push(await join(server,host,'村人'+i,secret));
  const started=seats.map(s=>waitFor(s.ws,m=>m.state?.phase==='night'));
  host.ws.send(JSON.stringify({type:'start',turn:0}));
  const states=(await Promise.all(started)).map(m=>m.state);
  const wolf=states.find(s=>s.role==='wolf'), [first,second,third]=states.filter(s=>s.role!=='wolf');
  async function next(state,phase){
    now=state.deadline+1;
    return (await request(host.ws,{type:'tick',turn:state.turn},m=>m.state?.phase===phase)).state;
  }
  async function vote(state,target){
    const v=await next(state,'vote');
    await request(seats[wolf.me-1].ws,{type:'choose',turn:v.turn,target},m=>m.state?.choice===target);
    return next(v,'night');
  }
  const firstNight=await vote(await next(states[0],'day'),first.me);
  // 噛み先が未入力だと抽選で襲われるので、この試験で使わない席を噛んでおく。
  await request(seats[wolf.me-1].ws,{type:'power',turn:firstNight.turn,ability:'attack',ids:[third.me]},m=>m.state?.selected?.length===1);
  const day=await next(firstNight,'day'), night=await vote(day,second.me);
  const sender=seats[first.me-1], receiver=seats[second.me-1], living=seats[wolf.me-1];
  const linkTo=async s=>(await sender.endpoint.link(host.code,s.players[s.me-1].name,seats[s.me-1].endpoint.peer)).send;
  const keys=[[second.me,await linkTo(second)],[wolf.me,await linkTo(wolf)]];
  const from=first.players[first.me-1].name, rx=await receiver.endpoint.link(host.code,from,sender.endpoint.peer);
  const heard=[], other=[];
  receiver.ws.on('message',(buf,bin)=>{if(bin)heard.push(buf);});living.ws.on('message',(buf,bin)=>{if(bin)other.push(buf);});
  const plain=new Uint8Array(1280), msg=new TextEncoder().encode(JSON.stringify(['afterlife','typed','夜だけの話']));
  new DataView(plain.buffer).setUint16(0,msg.length);plain.set(msg,2);
  const sendPacket=async(version,seq)=>sender.ws.send(await sealFrame(header(night.turn,seq,version),first.me,keys,plain));
  await sendPacket(VERSION,1);await sendPacket(CHAT_VERSION,1);
  await request(sender.ws,{type:'say',turn:night.turn,text:'通常のチャット'},type('error'));
  assert.equal(heard.length,1);assert.equal(heard[0][0],CHAT_VERSION);assert.equal(heard[0][HEADER],first.me);
  assert.deepEqual(new Uint8Array(await openFrame(heard[0],second.me,rx.receive)),plain);assert.equal(other.length,0);
  const morning=await next(night,'day');await sendPacket(CHAT_VERSION,2);
  await request(sender.ws,{type:'say',turn:night.turn,text:'翌朝'},type('error'));assert.equal(heard.length,1);
  sender.ws.send(await sealFrame(header(morning.turn,3,privateChatVersions.afterlife),first.me,keys,plain));
  const refreshed=await request(sender.ws,{type:'refresh'},m=>m.type==='state');
  assert(refreshed.state.factionChats.some(r=>r.id==='afterlife'));
  assert.equal(heard.length,2);assert.equal(other.length,0);
  assert.deepEqual(new Uint8Array(await openFrame(heard[1],second.me,rx.receive)),plain);
});

test('only the current host sees and decides pending requests, which get no seat or audio',async t=>{
  const server=memoryVillage(t), secret=newSecret();
  const owner=await login(server,'create','村主',secret);
  const friend=await join(server,owner,'友達',secret);
  const observed=[];
  friend.ws.on('message',(data,binary)=>{ if (!binary) observed.push(JSON.parse(data)); });
  const listed=waitFor(owner.ws,m=>m.state?.joinRequests?.length===1);
  const guest=await login(server,'join','申請者',secret,owner.code,null,'waiting');
  const messages=[];
  guest.ws.on('message',(data,binary)=>messages.push(binary?'audio':JSON.parse(data).type));
  const {state}=await listed, candidate=state.joinRequests[0];
  assert.equal(candidate.number,await safetyNumber(guest.endpoint.peer.identity));
  assert.equal(guest.token,undefined);
  assert.deepEqual(state.players.map(p=>p.name),['村主','友達']);
  const approve={type:'approve',turn:state.turn,requestId:candidate.id};
  assert.match((await request(friend.ws,approve,type('error'))).message,/村主/);
  const keys=await owner.endpoint.link(owner.code,'友達',friend.endpoint.peer);
  const audio=waitFor(friend.ws,Buffer.isBuffer);
  owner.ws.send(await sealFrame(header(state.turn,1),state.me,[[2,keys.send]],new Uint8Array(1280)));
  await audio;
  const handover=waitFor(friend.ws,m=>m.state?.host===m.state?.me && m.state?.joinRequests?.length===1);
  await request(owner.ws,{type:'leave'},type('left'));
  assert.equal((await handover).state.joinRequests[0].id,candidate.id);
  assert(observed.every(m=>m.state?.me===m.state?.host || !m.state?.joinRequests));
  assert.deepEqual(messages,[]);
  const denied=waitFor(guest.ws,type('denied'));
  friend.ws.send(JSON.stringify({...approve,type:'decline'}));
  await denied;
  assert.match((await request(friend.ws,approve,type('error'))).message,/終了/);
  const pending=await login(server,'join','申請者',secret,owner.code,null,'waiting');
  const cleared=waitFor(friend.ws,m=>m.state?.joinRequests?.length===0);
  pending.ws.close();await cleared;
});

test('an unanswered application expires and cannot be approved after a new application',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()});
  const server=memoryVillage(t), secret=newSecret();
  const owner=await login(server,'create','村主',secret);
  const listed=waitFor(owner.ws,m=>m.state?.joinRequests?.length===1);
  const guest=await login(server,'join','旅人',secret,owner.code,null,'waiting');
  assert.equal(guest.response.expiresAt, Date.now()+180_000);
  const old=(await listed).state.joinRequests[0].id;
  const denied=waitFor(guest.ws,type('denied'),181_000);
  t.mock.timers.tick(180_000);
  assert.match((await denied).message,/時間/);
  const listedAgain=waitFor(owner.ws,m=>m.state?.joinRequests?.some(q=>q.id!==old));
  await login(server,'join','旅人',secret,owner.code,null,'waiting');
  await listedAgain;
  assert.match((await request(owner.ws,{type:'approve',turn:0,requestId:old},type('error'))).message,/終了/);
});

test('starting a match clears outstanding applications and closing the last seat closes its queue',async t=>{
  const server=memoryVillage(t), secret=newSecret();
  const owner=await login(server,'create','村主',secret);
  for(let i=2;i<=5;i++) await join(server,owner,'参加'+i,secret);
  await saveLineup(owner.ws, {wolf:1,citizen:4});
  const pending=await login(server,'join','未承認',secret,owner.code,null,'waiting');
  const refusal=waitFor(pending.ws,type('denied'));
  const {state}=await request(owner.ws,{type:'start',turn:0},m=>m.state?.phase==='night');
  assert.equal(state.players.length,5);
  await refusal;
  const host=await login(server,'create','別の村主',secret);
  const waiting=await login(server,'join','旅人',secret,host.code,null,'waiting');
  const closed=waitFor(waiting.ws,type('denied'));
  await request(host.ws,{type:'leave'},type('left'));
  await closed;
});

test('a host unseats a lobby seat whose tab was closed; its key expires and the same name can apply again',async t=>{
  const server=memoryVillage(t),secret=newSecret();
  const host=await login(server,'create','村主',secret),seats=[host];
  for(let i=2;i<=6;i++)seats.push(await join(server,host,'席'+i,secret));
  await saveLineup(host.ws,{wolf:1,citizen:4});
  const gone=seats[5];
  const away=waitFor(host.ws,m=>m.state?.players.some(p=>p.name==='席6' && !p.connected));
  gone.ws.close();
  const lobby=(await away).state;
  assert.equal(lobby.phase,'lobby');
  assert.match((await request(host.ws,{type:'start',turn:lobby.turn},type('error'))).message,/全員が接続/);
  assert.match((await request(seats[1].ws,{type:'unseat',turn:lobby.turn,target:6},type('error'))).message,/村主/);
  assert.match((await request(host.ws,{type:'unseat',turn:lobby.turn,target:2},type('error'))).message,/接続中/);
  const others=seats.slice(1,5).map(s=>waitFor(s.ws,m=>m.state?.players.length===5));
  const {state}=await request(host.ws,{type:'unseat',turn:lobby.turn,target:6},m=>m.state?.players.length===5);
  assert.deepEqual(state.players.map(p=>p.name),['村主','席2','席3','席4','席5']);
  assert(state.players.every(p=>p.connected));
  await Promise.all(others);
  await login(server,'resume','席6',secret,host.code,gone,'expired');
  const back=await join(server,host,'席6',secret);
  assert.notEqual(back.token,gone.token);
  await request(host.ws,{type:'unseat',turn:lobby.turn,target:6},type('error'));
  const left=waitFor(host.ws,m=>m.state?.players.length===5);
  await request(back.ws,{type:'leave'},type('left'));await left;
  const started=await request(host.ws,{type:'start',turn:lobby.turn},m=>m.state?.phase==='night');
  assert.equal(started.state.players.length,5);
});

test('a mobile seat resumes with its identity, role and private results after more than two minutes offline',async t=>{
  const server=memoryVillage(t),secret=newSecret();
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const host=await login(server,'create','村主',secret),seats=[host];
  for(let i=2;i<=5;i++)seats.push(await join(server,host,'席'+i,secret));
  await saveLineup(host.ws,{wolf:1,seer:1,citizen:3});
  await request(host.ws,{type:'moderation',turn:0,appeals:'off',seconds:60,discussion:4,firstWhite:false},m=>m.state?.moderation.firstWhite===false);
  const started=seats.map(s=>waitFor(s.ws,m=>m.state?.phase==='night'));
  host.ws.send(JSON.stringify({type:'start',turn:0}));
  const states=(await Promise.all(started)).map(m=>m.state);
  const index=states.findIndex(s=>s.role==='seer'), saved=seats[index], wolf=states.find(s=>s.role==='wolf');
  const before=(await request(saved.ws,{type:'power',turn:states[index].turn,ability:'scan',ids:[wolf.me]},m=>m.state?.readings.length===1)).state;
  assert.equal(before.phase,'night');assert.match(before.readings[0],/黒/);
  assert.deepEqual((await request(seats[wolf.me-1].ws,{type:'refresh'},type('state'))).state.readings,[]);
  const close=once(saved.ws,'close');saved.ws.close();await close;
  now+=125_000;
  await new Promise(resolve=>setTimeout(resolve,350));
  const back=await login(server,'resume',before.players[index].name,secret,host.code,saved);
  const after=(await request(back.ws,{type:'refresh'},m=>m.state?.me===before.me)).state;
  assert.equal(after.role,'seer');assert(after.players[index].alive);
  assert.deepEqual(after.readings,before.readings);assert(after.readings.length);
});

test('a returning window can distinguish a fresh snapshot from queued updates', async t => {
  const server = memoryVillage(t), owner = await login(server,'create','村主',newSecret());
  const snapshot = await request(owner.ws,{type:'refresh',refreshId:12},m=>m.type==='state' && m.refreshId===12);
  const ordinary = await request(owner.ws,{type:'refresh'},type('state'));
  assert.equal(ordinary.refreshId,undefined);
  assert.deepEqual(snapshot.state,ordinary.state);
});

// 募集している村へ入ろうとした結果を、席が取れたか断られたかにかかわらず受け取る。
async function arrive(server,name,secret,code) {
  const {ws,nonce}=await server.open();
  const identity=await newIdentity(), endpoint=await newEndpoint(secret,name,identity);
  const msg={type:'join',name,code,peer:endpoint.peer,admission:endpoint.admission,token:''};
  msg.proof=await signChallenge(identity,nonce,msg);
  const response=await request(ws,msg,m=>['session','error','waiting'].includes(m.type));
  return {ws,identity,endpoint,token:response.token,code:response.code,response};
}

test('a recruiting village is listed without its key, seats strangers without approval, and gives its last seat to one arrival',async t=>{
  const server=memoryVillage(t), secret=newSecret();
  const host=await login(server,'create','村主',secret), code=host.code;
  const friend=await join(server,host,'友達',secret);
  assert.deepEqual(server.villages(),[]);assert.equal(server.village(code),null);
  // 配役が空のままでは募集できない。村主以外や、別の鍵でも開けない。
  assert.match((await request(host.ws,{type:'recruit',turn:0,open:true,key:secret},type('error'))).message,/配役を決めて/);
  const counts=recommended('standard',5);
  await saveLineup(host.ws,counts);
  assert.match((await request(friend.ws,{type:'recruit',turn:0,open:true,key:secret},type('error'))).message,/村主/);
  for(const key of [newSecret(),secret.slice(0,42),undefined]){
    assert.match((await request(host.ws,{type:'recruit',turn:0,open:true,key},type('error'))).message,/鍵を確認できません/);
  }
  assert.deepEqual(server.villages(),[]);
  const seen=waitFor(friend.ws,m=>m.state?.open===true);
  const opened=(await request(host.ws,{type:'recruit',turn:0,open:true,key:secret},m=>m.state?.open===true)).state;
  assert.deepEqual([opened.public,opened.moderation.appeals],[true,'first']);
  assert.equal((await seen).state.public,true);
  // 一覧には村の外に出してよい物だけが載る。鍵は入る時の案内でだけ渡す。
  const [card]=server.villages();
  assert.deepEqual(card,{code,host:'村主',players:2,seats:5,counts:{citizen:3,wolf:1,seer:1},voice:true,
    appeals:'first',minPlayers:5,seconds:60,discussion:4,voteSeconds:100,nightSeconds:120});
  assert(!JSON.stringify(server.villages()).includes(secret));
  assert.deepEqual(server.village(code),{...card,key:secret});
  // 知らない人は承認を待たずに席を得る。村主に入村申請は届かない。
  const requests=[];
  host.ws.on('message',(data,binary)=>{if(!binary){const m=JSON.parse(data);if(m.state?.joinRequests?.length)requests.push(m);}});
  const third=await arrive(server,'三人目',secret,code), fourth=await arrive(server,'四人目',secret,code);
  assert.deepEqual([third.response.type,fourth.response.type],['session','session']);
  assert.equal(server.villages()[0].players,4);
  assert.match((await arrive(server,'鍵ちがい',newSecret(),code)).response.message,/招待リンク/);
  assert.match((await arrive(server,'三人目',secret,code)).response.message,/同じ名前/);
  // 最後の一席に二人が同時に来ても、座れるのは一人だけ。もう一人には満員と伝える。
  const rivals=await Promise.all([arrive(server,'五人目',secret,code),arrive(server,'六人目',secret,code)]);
  assert.deepEqual(rivals.map(r=>r.response.type).sort(),['error','session']);
  assert.match(rivals.find(r=>r.response.type==='error').response.message,/満員/);
  const full=(await request(host.ws,{type:'refresh'},m=>m.state?.players.length===5)).state;
  assert.equal(full.capacity,20);assert.deepEqual(requests,[]);
  // 満員・開始のあとは一覧にも入口にも出ない。
  assert.deepEqual(server.villages(),[]);assert.equal(server.village(code),null);
  await request(host.ws,{type:'start',turn:full.turn},m=>m.state?.phase==='night');
  assert.deepEqual(server.villages(),[]);
  assert.match((await arrive(server,'遅刻',secret,code)).response.message,/始まっています/);
});

test('a recruited village lets the host unseat a connected stranger, and stopping recruitment restores approval',async t=>{
  const server=memoryVillage(t), secret=newSecret();
  const host=await login(server,'create','村主',secret), code=host.code;
  await saveLineup(host.ws,recommended('standard',5));
  await request(host.ws,{type:'recruit',turn:0,open:true,key:secret},m=>m.state?.open===true);
  const stranger=await arrive(server,'迷惑な人',secret,code), other=await arrive(server,'ふつうの人',secret,code);
  assert.match((await request(other.ws,{type:'unseat',turn:0,target:2},type('error'))).message,/村主/);
  // 席を外された人には理由が届き、接続が閉じ、同じ席には戻れない。
  const told=waitFor(stranger.ws,type('expired')), closed=once(stranger.ws,'close');
  const after=(await request(host.ws,{type:'unseat',turn:0,target:2},m=>m.state?.players.length===2)).state;
  assert.match((await told).message,/席を外しました/);await closed;
  assert.deepEqual(after.players.map(p=>p.name),['村主','ふつうの人']);
  await login(server,'resume','迷惑な人',secret,code,stranger,'expired');
  assert.equal(server.villages()[0].players,2);
  // 募集を止めると一覧から消え、あとから来た人は村主の承認が要る形に戻る。
  const stopped=(await request(host.ws,{type:'recruit',turn:0,open:false},m=>m.state?.open===false)).state;
  assert.equal(stopped.public,true);
  assert.deepEqual(server.villages(),[]);assert.equal(server.village(code),null);
  const listed=waitFor(host.ws,m=>m.state?.joinRequests?.length===1);
  const late=await arrive(server,'あとから',secret,code);
  assert.equal(late.response.type,'waiting');
  const pending=(await listed).state.joinRequests[0];
  // 開き直す時は鍵を送り直さなくてよい。待っていた人は村主の承認で入れる。
  await request(host.ws,{type:'recruit',turn:0,open:true},m=>m.state?.open===true);
  assert.equal(server.village(code).key,secret);
  const admitted=waitFor(late.ws,type('session'));
  host.ws.send(JSON.stringify({type:'approve',turn:0,requestId:pending.id}));await admitted;
  assert.equal(server.villages()[0].players,3);
  // 友達だけの村は今までどおり、一覧に出ず、接続中の席は外せない。
  const privateHost=await login(server,'create','友達の村',newSecret());
  assert.equal(server.villages().length,1);
  assert.equal((await request(privateHost.ws,{type:'refresh'},type('state'))).state.public,false);
});

test('a burst after a stalled line never costs a seated player the seat',async t=>{
  const server=memoryVillage(t), secret=newSecret(), host=await login(server,'create','村主',secret);
  // 回線が詰まったあとは、たまっていた声が一度に届く。多すぎる分は捨てるだけで、席は残り、続けて操作できる。
  for(let i=0;i<130;i++)host.ws.send(Buffer.concat([Buffer.from([VERSION]),Buffer.alloc(HEADER-1+PART)]));
  assert.equal((await request(host.ws,{type:'refresh'},type('state'))).state.me,1);
  // 休止を防ぐ小さな合図には、何も返さない（エラーも出さない）。
  const replies=[], listen=(data,binary)=>{if(!binary)replies.push(JSON.parse(data).type);};
  host.ws.on('message',listen);
  host.ws.send(JSON.stringify({type:'ping'}));
  await request(host.ws,{type:'refresh'},type('state'));
  host.ws.off('message',listen);
  assert.deepEqual(replies,['state']);
  // 操作が多すぎる時は 1013 で閉じ、同じ席へつなぎ直せる。
  const closed=once(host.ws,'close');
  for(let i=0;i<45;i++)host.ws.send(JSON.stringify({type:'ping'}));
  assert.equal((await closed)[0],1013);
  const back=await login(server,'resume','村主',secret,host.code,host);
  assert.equal(back.code,host.code);
  // 席に着く前の接続は、今までどおり 1008 で断る。
  const stranger=await server.open(), refused=once(stranger.ws,'close');
  for(let i=0;i<45;i++)stranger.ws.send(JSON.stringify({type:'ping'}));
  assert.equal((await refused)[0],1008);
});
