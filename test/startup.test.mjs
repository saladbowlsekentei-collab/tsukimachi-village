import test from 'node:test';
import assert from 'node:assert/strict';
import {Server} from 'node:net';
import {Writable} from 'node:stream';
import {makeServer,startHostedServer} from '../server.mjs';

test('the offline speech worker is same-origin and only its response permits WebAssembly',async t=>{
  const server=makeServer('https://village.example.invalid');
  t.after(()=>server.close());
  async function asset(path){
    let status, headers, size=0;
    const response=new Writable({write(chunk,encoding,done){size+=chunk.length;done();}});
    response.writeHead=(code,values)=>{status=code;headers=values;return response;};
    const handler=server.listeners('request')[0];
    await handler({url:path,headers:{host:'village.example.invalid'},method:'GET'},response);
    assert.equal(status,200);assert.equal(size,headers['Content-Length']);
    return headers;
  }
  assert.doesNotMatch((await asset('/'))['Content-Security-Policy'],/unsafe-eval/);
  assert.match((await asset('/role-guide.js'))['Content-Type'],/javascript/);
  assert.match((await asset('/role-results.js'))['Content-Type'],/javascript/);
  assert.match((await asset('/speech/worker.js'))['Content-Security-Policy'],/wasm-unsafe-eval/);
  assert.equal((await asset('/speech/vosk.wasm'))['Content-Type'],'application/wasm');
});

test('startup without a hosting origin exits before listening', t => {
  const listen = t.mock.method(Server.prototype, 'listen', () => assert.fail('unexpected listener'));
  assert.throws(() => startHostedServer({PORT: '4187'}), /PUBLIC_ORIGIN/);
  assert.equal(listen.mock.callCount(), 0);
});

test('a configured HTTPS reverse proxy uses its internal loopback listener', t => {
  const listen = t.mock.method(Server.prototype, 'listen', function () { return this; });
  const server = startHostedServer({PUBLIC_ORIGIN: 'https://game.example.invalid', PORT: '4187'});
  assert.deepEqual(listen.mock.calls[0].arguments.slice(0, 2), [4187, '127.0.0.1']);
  server.close();
});

test('Render web services use the assigned public origin and port', t => {
  const listen = t.mock.method(Server.prototype, 'listen', function () { return this; });
  const env = {RENDER:'true', RENDER_SERVICE_TYPE:'web', PORT:'10000'};
  assert.throws(() => startHostedServer(env), /PUBLIC_ORIGIN/);
  assert.throws(() => startHostedServer({...env, RENDER_EXTERNAL_URL:'http://example.invalid'}), /https:/);
  const server = startHostedServer({...env, RENDER_EXTERNAL_URL:'https://tsukimachi.example.invalid'});
  assert.deepEqual(listen.mock.calls[0].arguments.slice(0,2), [10000,'0.0.0.0']);
  server.close();
});

test('the village list and a single village are served as uncached JSON, and an unknown village is not found',async t=>{
  const server=makeServer('https://village.example.invalid');
  t.after(()=>server.close());
  async function get(path,host='village.example.invalid',method='GET'){
    let status, headers, body=Buffer.alloc(0);
    const response=new Writable({write(chunk,encoding,done){body=Buffer.concat([body,chunk]);done();}});
    response.writeHead=(code,values)=>{status=code;headers=values;return response;};
    await server.listeners('request')[0]({url:path,headers:{host},method},response);
    return {status,headers,body};
  }
  const list=await get('/villages');
  assert.equal(list.status,200);
  assert.match(list.headers['Content-Type'],/^application\/json/);
  assert.equal(list.headers['Cache-Control'],'no-store');
  assert.equal(list.headers['Content-Length'],list.body.length);
  assert.deepEqual(JSON.parse(list.body),{villages:[]});
  for(const path of ['/village','/village?v=ZZZZ22','/village?v=']){
    const missing=await get(path);
    assert.equal(missing.status,404);
    assert.match(JSON.parse(missing.body).message,/募集していません/);
  }
  assert.equal((await get('/villages','other.example.invalid')).status,403);
  assert.equal((await get('/villages','village.example.invalid','POST')).status,403);
});
