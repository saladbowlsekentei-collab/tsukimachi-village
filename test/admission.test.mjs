import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {WebSocket} from 'ws';
import {attachVillageSessions} from '../server.mjs';
import {CHAT_VERSION, HEADER, VERSION, header, newEndpoint, newIdentity, newSecret, openFrame, privateChatVersions, safetyNumber, sealFrame, signChallenge, verifyChallenge} from '../public/secure.js';
import {join, login, request, saveLineup, sessionTests, type, waitFor} from './room-flow.mjs';

// Use the production message handlers with two in-memory event queues per seat.
// This fixture never creates an HTTP server, network socket, or listener.
function memoryVillage(t) {
  const hub = new EventEmitter();
  hub.clients = new Set();
  const stop = attachVillageSessions(hub);
  t.after(() => { for (const ws of hub.clients) ws.close(); stop(); });
  return {async open() {
    const ws = new EventEmitter(), peer = new EventEmitter();
    ws.send = data => setImmediate(() => peer.emit('message',Buffer.from(data),typeof data !== 'string'));
    peer.send = data => setImmediate(() => ws.emit('message',Buffer.from(data),typeof data !== 'string'));
    ws.ping = () => setImmediate(() => ws.emit('pong'));
    peer.ping = () => setImmediate(() => peer.emit('pong'));
    ws.close = peer.close = (code=1000) => {
      if (peer.readyState !== WebSocket.OPEN) return;
      peer.readyState = WebSocket.CLOSING;
      setImmediate(() => { peer.emit('close',code); ws.emit('close',code); });
      hub.clients.delete(peer);
    };
    peer.readyState = WebSocket.OPEN;
    peer.bufferedAmount = 0;
    hub.clients.add(peer);
    const challenge = waitFor(ws,type('challenge'));
    hub.emit('connection',peer);
    return {ws,nonce:(await challenge).nonce};
  }};
}

sessionTests(memoryVillage);

test('a daytime faction text frame reaches only the eligible endpoint through the relay',async t=>{
  const server=memoryVillage(t), secret=newSecret(), host=await login(server,'create','村主',secret), seats=[host];
  await saveLineup(host.ws,{wolf:1,fox:1,'ささやく背教者':1,'背徳者':1,citizen:1});
  for(let i=2;i<=5;i++)seats.push(await join(server,host,'席'+i,secret));
  const started=seats.map(p=>waitFor(p.ws,m=>m.state?.phase==='day'));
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
  const started=seats.map(s=>waitFor(s.ws,m=>m.state?.phase==='day'));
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
  const firstNight=await vote(states[0],first.me);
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
  await next(night,'day');await sendPacket(CHAT_VERSION,2);
  await request(sender.ws,{type:'say',turn:night.turn,text:'翌朝'},type('error'));assert.equal(heard.length,1);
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
  t.mock.timers.enable({apis:['setTimeout']});
  const server=memoryVillage(t), secret=newSecret();
  const owner=await login(server,'create','村主',secret);
  const listed=waitFor(owner.ws,m=>m.state?.joinRequests?.length===1);
  const guest=await login(server,'join','旅人',secret,owner.code,null,'waiting');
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
  const {state}=await request(owner.ws,{type:'start',turn:0},m=>m.state?.phase==='day');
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
  const started=await request(host.ws,{type:'start',turn:lobby.turn},m=>m.state?.phase==='day');
  assert.equal(started.state.players.length,5);
});

test('a mobile seat resumes with its identity, role and private results after more than two minutes offline',async t=>{
  const server=memoryVillage(t),secret=newSecret();
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const host=await login(server,'create','村主',secret),seats=[host];
  for(let i=2;i<=5;i++)seats.push(await join(server,host,'席'+i,secret));
  await saveLineup(host.ws,{wolf:1,seer:1,citizen:3});
  const started=seats.map(s=>waitFor(s.ws,m=>m.state?.phase==='day'));
  host.ws.send(JSON.stringify({type:'start',turn:0}));
  const states=(await Promise.all(started)).map(m=>m.state);
  const index=states.findIndex(s=>s.role==='seer'), saved=seats[index], before=states[index];
  const close=once(saved.ws,'close');saved.ws.close();await close;
  now+=125_000;
  await new Promise(resolve=>setTimeout(resolve,350));
  const back=await login(server,'resume',before.players[index].name,secret,host.code,saved);
  const after=(await request(back.ws,{type:'refresh'},m=>m.state?.me===before.me)).state;
  assert.equal(after.role,'seer');assert(after.players[index].alive);
  assert.deepEqual(after.readings,before.readings);assert(after.readings.length);
});
