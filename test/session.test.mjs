import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { makeServer } from '../server.mjs';
import { sessionTests } from './room-flow.mjs';

async function local(t,origin='') {
  const server=makeServer(origin);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const host='127.0.0.1:'+server.address().port, clients=[];
  t.after(async()=>{for(const ws of clients)ws.terminate();await new Promise(r=>server.close(r));});
  return {host,async open() {
    const ws=new WebSocket('ws://'+host+'/live',{origin:'http://'+host});
    clients.push(ws);
    const first=await once(ws,'message');const msg=JSON.parse(first[0]);
    assert.equal(msg.type,'challenge');return {ws,nonce:msg.nonce};
  }};
}
sessionTests(local);
test('the HTTPS origin limits both the Host header and WebSocket origin',async t=>{
  assert.throws(()=>makeServer('http://example.invalid'));
  const {host}=await local(t,'https://village.example.invalid');
  assert.equal((await fetch('http://'+host)).status,403);
  const good=new WebSocket('ws://'+host+'/live',{headers:{Host:'village.example.invalid'},origin:'https://village.example.invalid'});
  await once(good,'open');good.terminate();
  const bad=new WebSocket('ws://'+host+'/live',{headers:{Host:'village.example.invalid'},origin:'https://other.example.invalid'});
  await once(bad,'error');
});
