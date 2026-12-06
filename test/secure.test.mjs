import test from 'node:test';
import assert from 'node:assert/strict';
import {newEndpoint,newSecret,newIdentity,header,sealFrame,openFrame,HEADER,PART,PACK_CHAT_VERSION,privateChatVersions,safetyNumber} from '../public/secure.js';
import {audienceChanged} from '../public/private-call.js';
import {bindPushToTalk} from '../public/push-to-talk.js';
import {Voice} from '../public/audio.js';
import {LocalCaptions} from '../public/captions.js';

test('membership and peer signatures bind the name and keys; receiver, turn and payload are authenticated',async()=>{
  const secret=newSecret(), ids=await Promise.all([newIdentity(),newIdentity(),newIdentity()]);
  assert.equal(ids[0].privateKey.extractable,false);
  const [a,b,c]=await Promise.all(ids.map((id,i)=>newEndpoint(secret,'村人'+i,id)));
  const outsider=await newEndpoint(newSecret(),'別の村',await newIdentity());
  await assert.rejects(a.link('ROOM','別の村',outsider.peer));
  await assert.rejects(a.link('ROOM','別名',b.peer));
  await assert.rejects(a.link('ROOM','村人1',{...b.peer,voice:c.peer.voice}));
  const ab=await a.link('ROOM','村人1',b.peer), ba=await b.link('ROOM','村人0',a.peer),ca=await c.link('ROOM','村人0',a.peer);
  const plain=crypto.getRandomValues(new Uint8Array(1280));
  const wire=await sealFrame(header(6,1),1,[[2,ab.send]],plain);wire[HEADER]=1;
  assert.deepEqual(new Uint8Array(await openFrame(wire,2,ba.receive)),plain);
  await assert.rejects(openFrame(wire,3,ca.receive));
  await assert.rejects(openFrame(wire,3,ba.receive));
  wire[4]^=1;await assert.rejects(openFrame(wire,2,ba.receive));wire[4]^=1;
  wire[wire.length-1]^=1;await assert.rejects(openFrame(wire,2,ba.receive));
  assert.notEqual(await safetyNumber(a.peer.identity),await safetyNumber(b.peer.identity));
});

test('speaking consent expires when a listener joins, returns, changes device or enters a private group',()=>{
  const players=['狼','仲間','村人'].map((name,i)=>({id:i+1,name,alive:true,connected:true,peer:{identity:name,voice:name}}));
  const day={me:1,turn:2,phase:'day',channel:'village',players};
  assert(!audienceChanged(day,structuredClone(day)));
  const smaller={...day,players:players.slice(0,2)};
  assert(audienceChanged(smaller,day));
  const offline={...day,players:[...players.slice(0,2),{...players[2],connected:false}]};
  assert(audienceChanged(offline,day));
  for (const field of ['voice','identity']) {
    assert(audienceChanged(day,{...day,players:[players[0],{...players[1],peer:{...players[1].peer,[field]:'別端末'}},players[2]]}));
  }
  const night={...day,turn:1,phase:'night',channel:'wolves',voicePeers:[2]};
  assert(audienceChanged(night,day));
  assert(audienceChanged(night,{...night,voicePeers:[2,3]}));
  assert(audienceChanged(night,{...night,channel:'tele-2'}));
  assert(!audienceChanged(night,{...night,players:players.slice(0,2)}));
});

test('a held pointer or key must be pressed again after release, blur, audience changes or hiding',t=>{
  const button=new EventTarget(), win=new EventTarget(), doc=new EventTarget();
  for (const [key,value] of [['window',win],['document',doc]]) {
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{delete globalThis[key];});
  }
  button.focus=()=>{};button.setPointerCapture=()=>{};
  const events=[];
  const release=bindPushToTalk(button,()=>events.push('on'),()=>events.push('off'));
  const fire=(type,fields={})=>button.dispatchEvent(Object.assign(new Event(type),fields));
  const press=()=>fire('pointerdown',{button:0,isPrimary:true,pointerId:1});
  press();fire('pointerup',{pointerId:2});fire('pointerup',{pointerId:1});
  press();release();fire('pointerup',{pointerId:1});
  press();fire('pointercancel',{pointerId:1});
  press();fire('lostpointercapture',{pointerId:1});
  press();win.dispatchEvent(new Event('blur'));
  press();doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));doc.hidden=false;
  fire('keydown',{code:'Space'});release();fire('keydown',{code:'Space',repeat:true});fire('keyup',{code:'Space'});
  fire('keydown',{code:'Enter'});fire('keyup',{code:'Enter'});
  button.disabled=true;press();fire('keydown',{code:'Space'});
  assert.deepEqual(events,Array.from({length:8},()=>['on','off']).flat());
});

test('local speaker mute flushes queued voice and leaves microphone capture independent', async () => {
  const voice = new Voice(()=>{},()=>{},()=>{});
  let stops = 0, buffers = 0;
  const microphone = {getAudioTracks:()=>[], getTracks:()=>[]};
  voice.stream = microphone;
  voice.context = {state:'suspended',async resume(){this.state='running';},
    currentTime:0, createBuffer(){buffers++;return {duration:0.04,getChannelData:()=>new Float32Array(640)};},
    createBufferSource(){return {start(){},connect(){},stop(){stops++;}};}};
  const frame = new DataView(new ArrayBuffer(1280));
  await voice.listen();
  voice.receive(1, frame);
  voice.setPlaybackMuted(true);
  assert.equal(stops, 1);
  assert.equal(voice.next.size, 0);
  await voice.listen();
  voice.receive(1, frame);
  assert.equal(buffers, 1);
  assert.equal(voice.stream, microphone);
  voice.setPlaybackMuted(false);
  voice.receive(1, frame);
  assert.equal(buffers, 2);
});

test('releasing while permission is pending stops the late microphone stream before capture',async t=>{
  const voice=new Voice(()=>assert.fail('unexpected frame'),()=>{},()=>{});
  let resolvePermission, signalRequest;
  const requested=new Promise(resolve=>{signalRequest=resolve;});
  const stream= new Promise(resolve=>{resolvePermission=resolve;});
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia(){signalRequest();return stream;}}});
  t.after(()=>{delete navigator.mediaDevices;});
  voice.context={state:'running',audioWorklet:{addModule:async()=>{}}};
  const enabling=voice.enable();
  await requested;voice.disable();
  let stopped=false;
  resolvePermission({getTracks:()=>[{stop(){stopped=true;}}]});
  await enabling;
  assert(stopped);
  assert.equal(voice.stream,null);
});

test('listeners drop replays, plaintext, private night traffic and replacement identities in occupied seats',async()=>{
  const {PrivateCall}=await import('../public/private-call.js');
  const secret=newSecret(), alice=await newEndpoint(secret,'葵',await newIdentity()), bob=await newEndpoint(secret,'凛',await newIdentity());
  const changed=await newEndpoint(secret,'葵',await newIdentity());
  const players=[{id:1,name:'葵',connected:true,alive:true,role:null,peer:alice.peer},
    {id:2,name:'凛',connected:true,alive:true,role:null,peer:bob.peer}];
  const errors=[], client=new PrivateCall(bob,m=>errors.push(m));
  const state={code:'ROOM',me:2,phase:'day',turn:1,players,channel:'village'};
  client.update(state);
  for(let n=0;n<100 && !client.peers.get(1)?.keys;n++) await new Promise(r=>setTimeout(r,5));
  assert(client.peers.get(1).keys);
  const ab=await alice.link('ROOM','凛',bob.peer);
  const played=[], receive=wire=>client.receive(wire.buffer,id=>played.push(id));
  async function relay(turn,seq) {
    const wire=await sealFrame(header(turn,seq),1,[[2,ab.send]],new Uint8Array(1280));
    wire[HEADER]=1;return wire;
  }
  const good=await relay(1,1);
  await receive(good);await receive(good);await receive(new Uint8Array(1285));
  assert.deepEqual(played,[1]);
  client.update({...state,voiceEnabled:false,channel:null,chatChannel:'village'});
  await receive(await relay(1,2));assert.deepEqual(played,[1]);
  client.update({...state,phase:'night',turn:2,channel:null});
  await receive(good);await receive(await relay(2,2));assert.deepEqual(played,[1]);
  client.update({...state,players:[{...players[0],peer:changed.peer},players[1]]});
  assert.equal(client.peers.get(1).keys,null);assert.equal(errors.length,1);
  client.close();
});

test('only current group peers can send or play ciphertext in a private role channel',async()=>{
  const {PrivateCall}=await import('../public/private-call.js');
  const secret=newSecret(), names=['双子一','双子二','第三者'];
  const endpoints=await Promise.all(names.map(async n=>newEndpoint(secret,n,await newIdentity())));
  const players=names.map((name,i)=>({id:i+1,name,connected:true,alive:true,role:null,peer:endpoints[i].peer}));
  const clients=endpoints.map(e=>new PrivateCall(e,m=>assert.fail(m)));
  const state=(i,peers)=>({code:'ROLE23',turn:5,phase:'night',me:i+1,channel:peers.length?'twins-1':null,players,voicePeers:peers});
  clients.forEach((c,i)=>c.update(state(i,[[2],[1],[]][i])));
  for(let i=0;i<100&&!clients.every(c=>[...c.peers.values()].every(p=>p.keys));i++)await new Promise(r=>setTimeout(r,5));
  let frame;
  await clients[0].transmit(new Int16Array(640),5,wire=>frame=wire);
  assert.equal(frame[HEADER],2);
  const relay=Uint8Array.from(frame);relay[HEADER]=1;
  const played=[];await clients[1].receive(relay.buffer,id=>played.push(id));
  await clients[2].receive(relay.buffer,id=>played.push(id));assert.deepEqual(played,[1]);
  for(const kind of ['typed','caption']){
    let chatWire;
    assert(await clients[0].sendChat(kind,'二人だけの話',()=>true,wire=>{chatWire=wire;}));
    assert.equal(chatWire[HEADER],2);assert(!Buffer.from(chatWire).includes(Buffer.from('二人だけの話')));
    chatWire[HEADER]=1;
    const messages=[], read=client=>client.receive(chatWire.buffer,()=>assert.fail('text played as audio'),(...args)=>messages.push(args));
    await read(clients[2]);assert.deepEqual(messages,[]);
    await read(clients[1]);await read(clients[1]);
    assert.deepEqual(messages,[[1,kind,'二人だけの話']]);
  }
  let permitted=true;
  const late=clients[0].sendChat('caption','前の話',()=>permitted,()=>assert.fail('late caption sent'));
  permitted=false;assert.equal(await late,false);
  const pending=clients[0].transmit(new Int16Array(640),5,()=>assert.fail('membership changed during encryption'));
  clients[0].update(state(0,[]));await pending;
  for (const [i,c] of clients.entries()) c.update({...state(i,[]),phase:'vote',turn:6,channel:null,
    chatChannel:null,pack:i<2?[1,2]:[]});
  let secretWire;
  assert(await clients[0].sendChat('typed','投票中の人狼専用',()=>true,wire=>{secretWire=wire;},PACK_CHAT_VERSION));
  assert.equal(secretWire[0],PACK_CHAT_VERSION);assert.equal(secretWire[HEADER],2);
  secretWire[HEADER]=1;
  const heard=[];
  for(const c of clients.slice(1))await c.receive(secretWire.buffer,()=>assert.fail(),(...m)=>heard.push(m));
  assert.deepEqual(heard,[[1,'pack','投票中の人狼専用']]);
  for(const c of clients)c.close();
});

test('afterlife clients encrypt text and voice independently and stop accepting private packets at dawn',async()=>{
  const {PrivateCall}=await import('../public/private-call.js');
  const secret=newSecret(),names=['幽霊一','幽霊二','生存者'];
  const endpoints=await Promise.all(names.map(async n=>newEndpoint(secret,n,await newIdentity())));
  const players=names.map((name,i)=>({id:i+1,name,connected:true,alive:i===2,peer:endpoints[i].peer}));
  const clients=endpoints.map(e=>new PrivateCall(e,m=>assert.fail(m)));
  function update(text,voice){
    clients.forEach((c,i)=>{
      const others=i===0?[2]:i===1?[1]:[];
      c.update({code:'GHOST2',phase:'night',turn:7,players,me:i+1,
        channel:voice&&i<2?'afterlife':null,chatChannel:text&&i<2?'afterlife':null,
        chatPeers:text?others:[],voicePeers:voice?others:[]});
    });
  }
  update(true,false);
  for(let i=0;i<100 && !clients.every(c=>[...c.peers.values()].every(p=>p.keys));i++)await new Promise(r=>setTimeout(r,5));
  const [a,b,alive]=clients,never=()=>assert.fail('unexpected delivery');
  let packet;
  await a.transmit(new Int16Array(640),7,never);
  assert(!await a.sendChat('caption','一言',()=>true,never));
  assert(await a.sendChat('typed','夜の会話',()=>true,wire=>{packet=wire;}));
  assert.equal(packet[HEADER],2);packet[HEADER]=1;
  await alive.receive(packet.buffer,never,never);
  const seen=[];await b.receive(packet.buffer,never,(...m)=>seen.push(m));
  assert.deepEqual(seen,[[1,'typed','夜の会話']]);
  update(false,true);
  assert(!await a.sendChat('typed','夜の会話',()=>true,never));
  await a.transmit(new Int16Array(640),7,wire=>{packet=wire;});
  assert.equal(packet[HEADER],2);packet[HEADER]=1;
  await alive.receive(packet.buffer,never,never);
  await b.receive(packet.buffer,id=>seen.push(id),never);assert.equal(seen.at(-1),1);
  b.update({...b.state,turn:8,phase:'day',channel:null,chatChannel:null,voicePeers:[],chatPeers:[]});
  await b.receive(packet.buffer,never,never);
  // 仮死の蘇る人狼と生存中の人狼には同じ夜の声が届き、墓場の席は宛先から外れる。
  clients.forEach((c,i)=>{
    const pack=i===1?[]:[1,3],peers=i===0?[3]:i===2?[1]:[];
    c.update({...c.state,players,turn:9,phase:'night',pack,channel:i===1?'afterlife':'wolves',voicePeers:peers});
  });
  await a.transmit(new Int16Array(640),9,wire=>{packet=wire;});
  assert.equal(packet[HEADER],3);packet[HEADER]=1;
  await b.receive(packet.buffer,never,never);
  const heard=[];await alive.receive(packet.buffer,id=>heard.push(id),never);
  assert.deepEqual(heard,[1]);
  clients.forEach(c=>c.close());
});

test('overlapping faction and lover chats address and decrypt only the selected thread',async()=>{
  const {PrivateCall}=await import('../public/private-call.js');
  const secret=newSecret(), names=['一','二','三','四'];
  const endpoints=await Promise.all(names.map(async n=>newEndpoint(secret,n,await newIdentity())));
  const players=names.map((name,i)=>({id:i+1,name,alive:true,connected:true,peer:endpoints[i].peer}));
  const rooms=[{id:'foxes',members:[1,2]},{id:'lovers-1-3',members:[1,3]},{id:'lovers-1-4',members:[1,4]},{id:'twins-1',members:[1,2]},{id:'tele-1',members:[1,2]},{id:'tele-2',members:[1,2]}];
  const states=players.map(p=>({code:'GROUP2',me:p.id,turn:8,phase:'vote',players,channel:null,chatChannel:null,
    factionChats:rooms.filter(r=>r.members.includes(p.id))}));
  const fail=()=>assert.fail('unexpected private delivery');
  const clients=endpoints.map((endpoint,i)=>{const c=new PrivateCall(endpoint,fail);c.update(states[i]);return c;});
  for(let i=0;i<100 && !clients.every(c=>[...c.peers.values()].every(p=>p.keys));i++)await new Promise(r=>setTimeout(r,5));
  const sender=clients[0];
  for(const room of rooms){
    const version=privateChatVersions[room.id.split('-')[0]], target=room.members[1];
    let packet;
    assert(await sender.sendChat('typed','相談',()=>true,wire=>{packet=wire;},version,room.id));
    assert.equal(packet.length,HEADER+PART);assert.equal(packet[0],version);assert.equal(packet[HEADER],target);
    assert(!Buffer.from(packet).includes(Buffer.from('相談')));packet[HEADER]=1;
    const seen=[];
    for(const [i,c] of clients.entries())await c.receive(packet.buffer,fail,(...args)=>seen.push([i+1,...args]));
    assert.deepEqual(seen,[[target,1,room.id,'相談']]);
    assert.equal(await sender.sendChat('caption','音声',()=>true,fail,version,room.id),false);
  }
  let late;
  const room=rooms[1], version=privateChatVersions.lovers;
  assert(await sender.sendChat('typed','次',()=>true,wire=>{late=wire;},version,room.id));
  late[HEADER]=1;
  clients[2].update({...states[2],factionChats:[]});
  await clients[2].receive(late.buffer,fail,fail);
  const queued=sender.sendChat('typed','旧宛先',()=>true,fail,version,room.id);
  sender.update({...states[0],factionChats:[rooms[2]]});assert.equal(await queued,false);
  for(const c of clients)c.close();
});

test('local captions process only opted-in presses and discard cancelled and switched-off results',t=>{
  const workers=[];
  class TestWorker {
    constructor(url,opts){assert.equal(url,'/speech/worker.js');assert.equal(opts.type,'module');this.calls=[];workers.push(this);}
    postMessage(message){this.calls.push(message);}
    terminate(){this.closed=true;}
    emit(data){this.onmessage({data});}
  }
  const old=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  Object.defineProperty(globalThis,'Worker',{value:TestWorker,configurable:true});
  t.after(()=>{if(old)Object.defineProperty(globalThis,'Worker',old);else delete globalThis.Worker;});
  const words=[], c=new LocalCaptions(()=>{},m=>assert.fail(m));
  c.begin(text=>words.push(text));assert.equal(workers.length,0);
  c.enable();const w=workers[0];assert.equal(c.status,'loading');
  c.begin(()=>assert.fail());assert.equal(c.active,undefined);
  w.emit({event:'load',result:true});
  c.begin(text=>words.push(text));const id=c.active.id;
  c.feed(new Int16Array([320,-22]));assert.deepEqual([...w.calls.at(-1).data],[320,-22]);
  c.end();assert.equal(w.calls.at(-1).action,'remove');
  w.emit({event:'partialresult',recognizerId:id,result:{partial:'今'}});
  w.emit({event:'result',recognizerId:id,result:{text:'今日 は'}});assert.deepEqual(words,['今日は']);
  assert.equal(c.sessions.size,0);
  for (const stop of ['discard','disable']){
    c.begin(text=>words.push(text));
    const stale=c.active.id;c[stop]();
    w.emit({event:'result',recognizerId:stale,result:{text:'遅延'}});
  }
  assert(w.closed);assert.deepEqual(words,['今日は']);
});
