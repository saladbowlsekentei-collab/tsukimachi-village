import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { newSecret, newIdentity, newEndpoint, signChallenge, header, sealFrame, openFrame, HEADER, CHAT_VERSION, PACK_CHAT_VERSION } from '../public/secure.js';

export function waitFor(ws, match, ms=3000) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{ws.off('message',onMessage);reject(Error('Timed out waiting for message'));},ms);
    function onMessage(data,binary) {
      const value=binary ? data : JSON.parse(data);
      if (!match(value)) return;
      clearTimeout(timer);ws.off('message',onMessage);resolve(value);
    }
    ws.on('message',onMessage);
  });
}
export function request(ws,msg,match) {
  const response=waitFor(ws,match);ws.send(JSON.stringify(msg));return response;
}
export const type=t=>msg=>msg.type===t;
export function saveLineup(ws, counts) {
  return request(ws, {type:'preset', turn:0, preset:'custom', counts},
    m=>m.state?.preset==='custom' && Object.entries(counts).every(([id,n])=>m.state.customCounts[id]===n));
}
export async function login(server,kind,name,secret,code='',saved=null,expect='session') {
  const {ws,nonce}=await server.open();
  const identity=saved?.identity || await newIdentity(), endpoint=await newEndpoint(secret,name,identity);
  const msg={type:kind,name,code,peer:endpoint.peer,admission:endpoint.admission,token:saved?.token || ''};
  msg.proof=await signChallenge(identity,nonce,msg);
  const response=await request(ws,msg,type(expect));
  return {ws,identity,endpoint,token:response.token,code:response.code,response,msg};
}

export async function join(server,owner,name,secret) {
  const listed = waitFor(owner.ws,m=>m.state?.joinRequests?.some(q=>q.name===name));
  const guest = await login(server,'join',name,secret,owner.code,null,'waiting');
  const state = (await listed).state;
  const requestId = state.joinRequests.find(q=>q.name===name).id;
  const admitted = waitFor(guest.ws,type('session'));
  owner.ws.send(JSON.stringify({type:'approve',turn:state.turn,requestId}));
  const session = await admitted;
  return {...guest,token:session.token,code:session.code};
}

export function sessionTests(local) {
  test('admission and recovery verify the original credentials and a rematch keeps disconnected seats',async t=>{
    const server=await local(t), secret=newSecret();
    const owner=await login(server,'create','村主',secret), code=owner.code;
    await login(server,'join','番号だけ',newSecret(),code,null,'error');
    const guest=await join(server,owner,'旅人',secret);
    await login(server,'resume','旅人',secret,code,{token:guest.token},'expired');
    await login(server,'resume','旅人',secret,'ZZZZ22',guest,'expired');
    const oldClosed=once(guest.ws,'close');
    const back=await login(server,'resume','旅人',secret,code,guest);
    assert.equal((await oldClosed)[0],4001);
    assert.notEqual(guest.endpoint.peer.voice,back.endpoint.peer.voice);
    const stale=await server.open(), staleClosed=once(stale.ws,'close');
    stale.ws.send(JSON.stringify(back.msg));assert.equal((await staleClosed)[0],1008);
    assert.match((await request(back.ws,{type:'start',turn:0},type('error'))).message,/村主/);
    const absent=await join(server,owner,'離席者',secret);
    const three=await join(server,owner,'参加三',secret);
    const four=await join(server,owner,'参加四',secret);
    await saveLineup(owner.ws, {wolf:1,citizen:4});
    const started=(await request(owner.ws,{type:'start',turn:0},m=>m.state?.phase==='night')).state;
    assert(!JSON.stringify(started).includes(owner.token));
    assert(!JSON.stringify(started).includes(owner.endpoint.admission));
    const gone=once(absent.ws,'close');absent.ws.close();await gone;
    for (const p of [back,three,four]) await request(p.ws,{type:'leave'},type('left'));
    const reset=await request(owner.ws,{type:'again',turn:started.turn+1},m=>m.state?.turn>started.turn+1);
    assert.deepEqual(reset.state.players.map(p=>[p.name,p.connected]),[['村主',true],['離席者',false]]);
    const returned=await login(server,'resume','離席者',secret,code,absent);
    const lobby=(await request(returned.ws,{type:'refresh'},type('state'))).state;
    assert.equal(returned.token,absent.token);
    assert.equal(lobby.me,3);
    assert.equal(lobby.role,null);
    await login(server,'resume','旅人',secret,code,back,'expired');
  });
  test('twenty seats receive only ciphertext for their own endpoint, then vote and switch to wolf-only audio',async t=>{
    const server=await local(t),secret=newSecret();
    const owner=await login(server,'create','参加1',secret), seats=[owner];
    await saveLineup(owner.ws, {wolf:4,citizen:16});
    for(let n=2;n<=20;n++) {
      if (n===12) await new Promise(resolve=>setTimeout(resolve,1010));
      seats.push(await join(server,owner,'参加'+n,secret));
    }
    const refused=await login(server,'join','満員確認',secret,owner.code,null,'error');
    assert.match(refused.response.message,/満員/);
    const started=seats.map(p=>waitFor(p.ws,m=>m.state?.phase==='day'));
    const firstNight=await request(owner.ws,{type:'start',turn:0},m=>m.state?.phase==='night');
    owner.ws.send(JSON.stringify({type:'cut',turn:firstNight.state.turn}));
    const states=(await Promise.all(started)).map(m=>m.state);
    assert(states.every(s=>s.players.length===20));
    const wolf=states.findIndex(s=>s.role==='wolf'), speaker=seats[wolf], source=wolf+1;
    const links=await Promise.all(seats.map(async (p,i)=>{
      if(i===wolf)return null;
      const to=i+1;
      const [tx,rx]=await Promise.all([speaker.endpoint.link(owner.code,'参加'+to,p.endpoint.peer),p.endpoint.link(owner.code,'参加'+source,speaker.endpoint.peer)]);
      return {to,tx:tx.send,rx:rx.receive};
    }));
    const recipients=links.filter(Boolean);
    const pcm=crypto.getRandomValues(new Uint8Array(1280));
    async function route(turn,seq,allowed,version) {
      const bundle=await sealFrame(header(turn,seq,version),source,recipients.map(l=>[l.to,l.tx]),pcm);
      assert(!Buffer.from(bundle).includes(Buffer.from(pcm)));
      const seen=[];
      const collect=seats.map((p,i)=>{
        const fn=(b,binary)=>{if(binary)seen.push(i+1);};p.ws.on('message',fn);return fn;
      });
      const expected=allowed.map(async id=>{
        const wire=await waitFor(seats[id-1].ws,Buffer.isBuffer);
        assert.equal(wire[HEADER],source);
        assert.deepEqual(new Uint8Array(await openFrame(wire,id,links[id-1].rx)),pcm);
      });
      speaker.ws.send(bundle);await Promise.all(expected);
      // Ping/pong follows the queued relay writes on each ordered socket.
      await Promise.all(seats.map(async p=>{const pong=once(p.ws,'pong');p.ws.ping();await pong;}));
      seats.forEach((p,i)=>p.ws.off('message',collect[i]));
      assert.deepEqual(seen.sort((a,b)=>a-b),allowed.sort((a,b)=>a-b));
    }
    const wolves=states.filter(s=>s.role==='wolf' && s.me!==source).map(s=>s.me);
    await route(states[0].turn,1,recipients.map(l=>l.to));
    await route(states[0].turn,1,wolves,PACK_CHAT_VERSION);
    const vote=(await request(owner.ws,{type:'vote',turn:states[0].turn},m=>m.state?.phase==='vote')).state;
    await route(vote.turn,2,wolves,PACK_CHAT_VERSION);
    const eliminated=states.findIndex(s=>s.role==='citizen')+1;
    const night=waitFor(speaker.ws,m=>m.state?.phase==='night');
    seats.forEach((p,i)=>p.ws.send(JSON.stringify({type:'choose',turn:vote.turn,target:i+1===eliminated?source:eliminated})));
    const next=(await night).state;
    await route(next.turn,3,wolves,PACK_CHAT_VERSION);
    assert.equal(wolves.length,3);
    await route(next.turn,2,wolves);
    await route(next.turn,1,wolves,CHAT_VERSION);
  });
}
