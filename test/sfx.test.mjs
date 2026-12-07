import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { Writable } from 'node:stream';
import { act, addPlayer, advance, newRoom, view } from '../game.mjs';
import { makeServer } from '../server.mjs';
import { CUE_LIST, SAMPLE_FILES, SoundEffects, sceneCue } from '../public/sfx.js';
import { sceneMood } from '../public/village.js';

function createMockAudioContext(initialState = 'running') {
  const nodes = [];
  class MockParam {
    constructor(name, value = 0) {
      this.name = name;
      this.value = value;
      this.events = [];
    }
    setValueAtTime(v, t) {
      assert(Number.isFinite(v) && Number.isFinite(t), `Invalid setValueAtTime(${v}, ${t}) on ${this.name}`);
      this.events.push(['set', v, t]);
    }
    linearRampToValueAtTime(v, t) {
      assert(Number.isFinite(v) && Number.isFinite(t), `Invalid linearRamp(${v}, ${t}) on ${this.name}`);
      this.events.push(['linear', v, t]);
    }
    exponentialRampToValueAtTime(v, t) {
      assert(Number.isFinite(v) && v > 0 && Number.isFinite(t), `Invalid expRamp(${v}, ${t}) on ${this.name}`);
      this.events.push(['exp', v, t]);
    }
    setTargetAtTime(v, t, tc) {
      assert(Number.isFinite(v) && Number.isFinite(t) && tc > 0);
      this.events.push(['target', v, t, tc]);
    }
  }
  class MockNode {
    constructor(kind) {
      this.kind = kind;
      this.connections = [];
      nodes.push(this);
    }
    connect(target) {
      assert(target, `connect() missing target on ${this.kind}`);
      this.connections.push(target);
      return target;
    }
  }
  return class MockAudioContext {
    constructor() {
      this.sampleRate = 44100;
      this.currentTime = 1.0;
      this.state = initialState;
      this.destination = new MockNode('destination');
      this._nodes = nodes;
      this.resumeCalls = 0;
    }
    async resume() {
      this.resumeCalls++;
      this.state = 'running';
    }
    createGain() {
      const n = new MockNode('gain');
      n.gain = new MockParam('gain', 1);
      return n;
    }
    createOscillator() {
      const n = new MockNode('oscillator');
      n.type = 'sine';
      n.frequency = new MockParam('frequency', 440);
      n.setPeriodicWave = wave => { n.wave = wave; };
      n.start = t => { n.startedAt = t; };
      n.stop = t => {
        assert(Number.isFinite(t) && t > n.startedAt, 'oscillator stop must follow start');
        n.stoppedAt = t;
      };
      return n;
    }
    createBiquadFilter() {
      const n = new MockNode('biquad');
      n.type = 'lowpass';
      n.frequency = new MockParam('frequency', 350);
      n.Q = new MockParam('Q', 1);
      return n;
    }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData(ch) { return data[ch]; },
      };
    }
    createBufferSource() {
      const n = new MockNode('bufferSource');
      n.buffer = null;
      n.start = t => { n.startedAt = t; };
      n.stop = t => {
        assert(Number.isFinite(t) && t > n.startedAt, 'bufferSource stop must follow start');
        n.stoppedAt = t;
      };
      return n;
    }
    decodeAudioData(bytes) {
      return Promise.resolve({ decodedFrom: bytes.name, duration: 5.1 });
    }
    createConvolver() {
      const n = new MockNode('convolver');
      n.buffer = null;
      return n;
    }
    createPeriodicWave(real, imag) {
      assert.equal(real.length, imag.length);
      return { real, imag };
    }
  };
}

test('sceneCue detects wolf howl from evening to night and distinct cues for every scene change', () => {
  const mk = (phase, extra = {}) => ({ code: 'MOON23', turn: 1, day: 1, phase, runoff: false, appealQueue: [], winner: '', ...extra });

  assert.equal(sceneCue(null, mk('lobby')), null);
  assert.equal(sceneCue(mk('lobby', { code: 'OTHER1' }), mk('day')), null);
  assert.equal(sceneCue(mk('day'), mk('day', { turn: 2 })), null);

  // Evening (vote) -> Night triggers the wolf howl!
  assert.equal(sceneCue(mk('vote'), mk('night', { turn: 2 })), 'wolfHowl');
  assert.equal(sceneCue(mk('judgment'), mk('night', { turn: 2 })), 'wolfHowl');
  assert.equal(sceneCue(mk('day'), mk('night', { turn: 2 })), 'wolfHowl');
  assert.equal(sceneCue(mk('lobby', { day: 0 }), mk('opening', { day: 0, turn: 1 })), 'wolfHowl');

  // Morning / discussion / evening / runoff / speaker / judgment / end / lobby
  assert.equal(sceneCue(mk('night', { day: 1 }), mk('day', { day: 2, turn: 3 })), 'dawn');
  assert.equal(sceneCue(mk('night', { day: 1 }), mk('appeal', { day: 2, turn: 3, appealQueue: [1, 2] })), 'dawn');
  assert.equal(sceneCue(mk('opening', { day: 0 }), mk('day', { day: 1, turn: 2 })), 'dawn');
  assert.equal(sceneCue(mk('appeal', { appealQueue: [1, 2] }), mk('appeal', { turn: 2, appealQueue: [2] })), 'turn');
  assert.equal(sceneCue(mk('appeal', { appealQueue: [2] }), mk('day', { turn: 3 })), 'discussion');
  assert.equal(sceneCue(mk('day'), mk('vote', { turn: 2 })), 'dusk');
  assert.equal(sceneCue(mk('vote'), mk('vote', { turn: 2, runoff: true })), 'runoff');
  assert.equal(sceneCue(mk('vote'), mk('defense', { turn: 2, appealQueue: [2, 3] })), 'runoff');
  assert.equal(sceneCue(mk('defense', { appealQueue: [2, 3] }), mk('defense', { turn: 3, appealQueue: [3] })), 'turn');
  assert.equal(sceneCue(mk('defense', { appealQueue: [3] }), mk('vote', { turn: 4, runoff: true })), 'runoff');
  assert.equal(sceneCue(mk('vote'), mk('judgment', { turn: 2 })), 'judgment');
  assert.equal(sceneCue(mk('judgment', { day: 1 }), mk('day', { day: 1, turn: 3 })), 'discussion');
  assert.equal(sceneCue(mk('judgment', { day: 1 }), mk('day', { day: 2, turn: 3 })), 'dawn');
  assert.equal(sceneCue(mk('night'), mk('ended', { turn: 4, winner: '市民陣営' })), 'ended');
  assert.equal(sceneCue(mk('night'), mk('ended', { turn: 4, winner: '全滅' })), 'endedDraw');
  assert.equal(sceneCue(mk('ended', { winner: '人狼陣営' }), mk('lobby', { day: 0, turn: 5 })), 'lobby');
});

test('a full game.mjs progression emits dawn, dusk, wolfHowl, dawn, ended, and lobby in order', () => {
  let now = 1_000_000;
  const room = newRoom('HOWL23');
  for (let i = 1; i <= 5; i++) addPlayer(room, '村人' + i);
  const host = room.players[0];
  act(room, host, {type:'preset', turn:0, preset:'custom', counts:{citizen:4,wolf:1}}, now);
  let prev = view(room, host);
  const cues = [];
  const track = () => {
    const next = view(room, host);
    const cue = sceneCue(prev, next);
    if (cue) cues.push(cue);
    prev = next;
    return next;
  };

  act(room, host, { type: 'start', turn: room.turn }, now);
  track(); // lobby -> first night
  now = room.deadline;
  advance(room, now);
  track(); // first night -> day

  act(room, host, { type: 'vote', turn: room.turn }, now);
  track(); // day -> vote => dusk

  // Vote out a non-host citizen so game continues into night and host remains alive
  const citizen = room.players.find(p => p.role !== 'wolf' && p !== host);
  const wolf = room.players.find(p => p.role === 'wolf');
  for (const p of room.players) {
    const target = p === citizen ? wolf.id : citizen.id;
    act(room, p, { type: 'choose', turn: room.turn, target }, now);
  }
  track(); // vote -> night => wolfHowl!

  // Advance night to dawn (no target was chosen, so the attack falls on one villager by lot; three stay alive)
  now = room.deadline + 1;
  advance(room, now);
  track(); // night -> day => dawn

  // Advance day to vote via timer (works even if host was attacked in other scenarios)
  now = room.deadline + 1;
  advance(room, now);
  track(); // day -> vote => dusk
  const alive = room.players.filter(p => p.alive);
  for (const p of alive) {
    const target = p === wolf ? alive.find(o => o !== wolf).id : wolf.id;
    act(room, p, { type: 'choose', turn: room.turn, target }, now);
  }
  track(); // vote -> ended => ended

  act(room, host, { type: 'again', turn: room.turn }, now);
  track(); // ended -> lobby => lobby

  assert.deepEqual(cues, ['wolfHowl', 'dawn', 'dusk', 'wolfHowl', 'dawn', 'dusk', 'ended', 'lobby']);
});

const settle = () => new Promise(resolve => setImmediate(resolve));

test('the declaration chime has two short notes, works offline and respects the effect switch', async () => {
  const asked = [];
  const sfx = new SoundEffects(createMockAudioContext('running'), {load:async name=>{asked.push(name);return {name};}});
  sfx.unlock({preload:false});
  assert(sfx.play('declaration'));
  await settle();
  assert.deepEqual(asked,[]);
  const notes = sfx.context._nodes.filter(n=>n.kind==='oscillator');
  assert.equal(new Set(notes.map(n=>n.startedAt)).size,2);
  assert(Math.max(...notes.map(n=>n.stoppedAt))-Math.min(...notes.map(n=>n.startedAt))<0.5);
  sfx.setEnabled(false);
  assert.equal(sfx.play('declaration'),false);
});

test('SoundEffects synthesizes the bells safely, plays the recorded wolf howl, and honors mute', async () => {
  const MockCtx = createMockAudioContext('running');
  const asked = [];
  const load = async name => { asked.push(name); return { name }; };
  const sfx = new SoundEffects(MockCtx, { load });
  assert.equal(sfx.isEnabled(), true);

  // 最初の操作で録音を先に取り寄せておく。
  sfx.unlock();
  await settle();
  assert.deepEqual(asked, ['wolf-howl']);

  for (const [cue] of [...CUE_LIST, ['turn', ''], ['endedDraw', ''], ['lobby', '']]) {
    assert.equal(sfx.play(cue), true, `Expected cue ${cue} to play`);
  }
  await settle();
  const nodes = sfx.context._nodes;
  const oscillators = nodes.filter(n => n.kind === 'oscillator');
  const convolvers = nodes.filter(n => n.kind === 'convolver');
  assert(oscillators.length > 10, 'Expected synthesized oscillators');
  assert(oscillators.every(n => !n.wave), 'The howl is no longer synthesized');
  assert.equal(convolvers.length, 1, 'Expected one cached forest reverb convolver');
  // Verify impulse response contains finite bounded values
  const ir = convolvers[0].buffer.getChannelData(0);
  assert(ir.length > 1000 && ir.every(v => Number.isFinite(v) && Math.abs(v) <= 1));

  // 遠吠えは録音をそのまま流す。同じ録音は取り直さない。
  const howls = () => nodes.filter(n => n.kind === 'bufferSource' && n.buffer?.decodedFrom === 'wolf-howl');
  assert.equal(howls().length, 1);
  assert(Number.isFinite(howls()[0].startedAt));
  assert.equal(asked.length, 1);
  // 鳴っている途中で次の場面の音が来たら、遠吠えを絞って止める。
  assert.equal(howls()[0].stoppedAt, undefined);
  assert.equal(sfx.play('dawn'), true);
  assert(howls()[0].stoppedAt > howls()[0].startedAt);

  // Mute suppresses normal playback but allows explicit force preview
  sfx.setEnabled(false);
  assert.equal(sfx.play('wolfHowl'), false);
  assert.equal(sfx.play('wolfHowl', { force: true }), true);
  await settle();
  assert.equal(howls().length, 2);
  sfx.setEnabled(true);

  // Suspended AudioContext resumes cleanly
  const SuspendedCtx = createMockAudioContext('suspended');
  const lazy = new SoundEffects(SuspendedCtx, { load });
  assert.equal(lazy.play('wolfHowl'), true);
  await settle();
  assert.equal(lazy.context.resumeCalls, 1);
  assert.equal(lazy.context._nodes.filter(n => n.kind === 'bufferSource' && n.buffer?.decodedFrom === 'wolf-howl').length, 1);

  // 録音が取れない時も進行を止めず、次の機会に取り直す。
  let attempts = 0;
  const flaky = new SoundEffects(createMockAudioContext('running'), { load: async name => { if (++attempts === 1) throw Error('offline'); return { name }; } });
  assert.equal(flaky.play('wolfHowl'), true);
  await settle();
  assert.equal(flaky.context._nodes.filter(n => n.kind === 'bufferSource').length, 0);
  assert.equal(flaky.play('wolfHowl'), true);
  await settle();
  assert.equal(attempts, 2);
  assert.equal(flaky.context._nodes.filter(n => n.kind === 'bufferSource').length, 1);

  // 読み込みが間に合わなかった録音は、後から鳴らさない（案内の声に重ねない）。
  let release;
  const slow = new SoundEffects(createMockAudioContext('running'), { load: name => new Promise(resolve => { release = () => resolve({ name }); }) });
  const realNow = Date.now;
  try {
    assert.equal(slow.play('wolfHowl'), true);
    await settle();
    const started = realNow();
    Date.now = () => started + 1600;
    release();
    await settle();
    assert.equal(slow.context._nodes.filter(n => n.kind === 'bufferSource').length, 0);
  } finally {
    Date.now = realNow;
  }

  // Missing AudioContext fails gracefully without throwing
  const silent = new SoundEffects(undefined);
  assert.equal(silent.play('wolfHowl'), false);
  silent.unlock();
});

test('the server offers one recording per sampled cue and nothing else under /sfx/', async t => {
  const server = makeServer('https://village.example.invalid');
  t.after(() => server.close());
  async function request(url) {
    let status, headers;
    const response = new Writable({ write(_chunk, _enc, done) { done(); } });
    response.writeHead = (code, values) => { status = code; headers = values; return response; };
    await server.listeners('request')[0]({ url, headers: { host: 'village.example.invalid' }, method: 'GET' }, response);
    return { status, headers };
  }
  assert.deepEqual(Object.keys(SAMPLE_FILES), ['wolfHowl']);
  const folder = new URL('../public/sfx/', import.meta.url);
  assert.deepEqual(readdirSync(folder).sort(), Object.values(SAMPLE_FILES).map(name => name + '.mp3').sort());
  for (const name of Object.values(SAMPLE_FILES)) {
    const bytes = readFileSync(new URL(name + '.mp3', folder));
    // 数秒の効果音なので 20KB〜200KB。先頭が MP3 の印（ID3 か同期ビット）で始まる。
    assert(bytes.length > 20_000 && bytes.length < 200_000, name + ' ' + bytes.length);
    assert(bytes.subarray(0, 3).toString('latin1') === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0), name);
    const served = await request('/sfx/' + name + '.mp3');
    assert.equal(served.status, 200, name);
    assert.equal(served.headers['Content-Type'], 'audio/mpeg');
    assert.equal(served.headers['Content-Length'], bytes.length);
  }
  assert.equal((await request('/sfx/unknown.mp3')).status, 404);
  assert.equal((await request('/sfx/../app.js')).status, 404);
});

test('sceneMood maps every phase to a valid hero scene palette', () => {
  assert.equal(sceneMood('lobby'), 'lobby');
  assert.equal(sceneMood('appeal'), 'day');
  assert.equal(sceneMood('day'), 'day');
  assert.equal(sceneMood('ended'), 'day');
  assert.equal(sceneMood('vote'), 'evening');
  assert.equal(sceneMood('defense'), 'evening');
  assert.equal(sceneMood('night'), 'night');
  assert.equal(sceneMood('opening'), 'night');
  assert.equal(sceneMood('judgment'), 'night');
});

test('server serves /sfx.js under strict CSP and HTML matches all app.js IDs and 5 mockup tabs', async t => {
  const server = makeServer('https://village.example.invalid');
  t.after(() => server.close());
  let status, headers, size = 0;
  const response = new Writable({ write(chunk, _enc, done) { size += chunk.length; done(); } });
  response.writeHead = (code, values) => { status = code; headers = values; return response; };
  await server.listeners('request')[0]({ url: '/sfx.js', headers: { host: 'village.example.invalid' }, method: 'GET' }, response);
  assert.equal(status, 200);
  assert.equal(headers['Content-Type'], 'text/javascript; charset=utf-8');
  assert.equal(size, headers['Content-Length']);
  assert.doesNotMatch(headers['Content-Security-Policy'], /unsafe-eval/);

  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const broadcastHtml = readFileSync(new URL('../public/broadcast.html', import.meta.url), 'utf8');
  const broadcastJs = readFileSync(new URL('../public/broadcast.js', import.meta.url), 'utf8');

  // Verify broadcast screen remains strictly silent (no sfx import)
  assert.doesNotMatch(broadcastHtml, /sfx\.js/);
  assert.doesNotMatch(broadcastJs, /sfx\.js/);

  // Verify all 5 mockup tabpanels exist
  for (const key of ['all', 'stage', 'voice', 'chat', 'co']) {
    assert(html.includes(`id="view-${key}"`), `Missing tabpanel view-${key}`);
  }

  // Verify every static $('id') call in app.js refers to an existing id in index.html
  const rawIds = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  const htmlIds = new Set(rawIds);
  assert.equal(rawIds.length, htmlIds.size, 'index.html must not contain duplicate IDs');
  const dynamicIds = new Set(['roomVoice']);
  const missing = [];
  for (const match of app.matchAll(/\$\('([^']+)'\)/g)) {
    const id = match[1];
    if (!htmlIds.has(id) && !dynamicIds.has(id)) missing.push(id);
  }
  assert.deepEqual(missing, [], `app.js references missing HTML IDs: ${missing.join(', ')}`);
  assert.doesNotMatch(app, /\.innerHTML\b/, 'app.js must avoid innerHTML');

  // Verify all SVG symbol references exist in the icon sprite
  const symbols = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map(m => m[1]));
  for (const match of html.matchAll(/href="#([^"]+)"/g)) {
    assert(symbols.has(match[1]), `Missing SVG symbol #${match[1]} in index.html`);
  }
  for (const match of app.matchAll(/['"]#(i-[a-z-]+)['"]/g)) {
    assert(symbols.has(match[1]), `Missing SVG symbol #${match[1]} referenced by app.js`);
  }
  for (const icon of ['grid', 'stage', 'voice', 'chat', 'co']) {
    assert(symbols.has('i-' + icon), `Missing tab SVG symbol #i-${icon}`);
  }
});

test('returning from another app clears unanswered lobby requests exactly like a dropped connection', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const source = name => app.match(new RegExp('^function ' + name + '\\(\\) \\{\\n[\\s\\S]*?\\n\\}', 'm'))?.[0];
  assert(source('dropConnection') && source('reconnectOnReturn'));
  assert.match(app, /ws\.onclose = e => \{\n    if \(ws !== socket\) return;\n    dropConnection\(\);/);
  const calls = [], log = name => () => { calls.push(name); };
  const box = vm.createContext({
    calls, clearTimeout: log('clearTimeout'), clearChatNotice: log('clearChatNotice'), publishBoard: log('publishBoard'),
    $: id=>id, resetDeclarations: log('resetDeclarations'),
    releaseMic: log('releaseMic'), clearSound: log('clearSound'), render: log('render'),
    captions: { discard: log('captions.discard') }, voice: { disable: log('voice.disable') }, call: { close: log('call.close') },
    connect: first => { calls.push('connect:' + first.type + ':' + first.code); box.socket = { close: log('next.close') }; },
  });
  // The host changed the room voice and saved a lineup on a connection that had silently died.
  vm.runInContext(`
    var pendingLineup = { seer: 1 }, pendingVoice = false, pendingChannel = { channel: 'wolves', turn: 3 };
    var connected = true, audienceVersion = 0, boardKey = 'old', refreshTimer = 7, pendingRefresh = 5;
    var roomChats = new Map([['pack',{messages:['残す'],draft:'送らない'}]]);
    var localChat = [{ scope: 'day' }, { scope: 'lobby' }], state = {}, session = { code: 'TEST23', token: 't', name: '村主' };
    var socket = { close() { calls.push('previous.close'); } };
    ${source('dropConnection')}
    ${source('reconnectOnReturn')}
    reconnectOnReturn();
  `, box);
  assert.equal(box.pendingLineup, null);
  assert.equal(box.pendingVoice, null);
  assert.equal(box.pendingChannel, null);
  assert.equal(box.pendingRefresh, null);
  assert.equal(box.connected, false);
  assert.equal(box.localChat.length, 2);
  assert.equal(box.roomChats.get('pack').messages[0], '残す');
  assert.equal(box.roomChats.get('pack').draft, '');
  const at = name => calls.indexOf(name);
  for (const name of ['resetDeclarations', 'clearChatNotice', 'render', 'connect:resume:TEST23', 'previous.close']) assert(at(name) >= 0, name);
  assert(at('clearChatNotice') < at('render') && at('render') < at('connect:resume:TEST23') && at('connect:resume:TEST23') < at('previous.close'));
  assert(!calls.includes('next.close'));
});

test('reload restores only this seat, this game, and chat memberships that continued while away', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const source = name => app.match(new RegExp('^function ' + name + '\\([^)]*\\) \\{\\n[\\s\\S]*?\\n\\}', 'm'))[0];
  const state = {code:'ROOM22', round:2, me:3, phase:'night', turn:8, chatChannel:'wolves'};
  const roomChats = new Map([['pack', {membership:4, messages:[]}]]);
  const message = text => ({text,name:'参加者',time:1000});
  const previousLine = message('前の参加時の発言');
  const history = {...state, scope:'7/afterlife', tab:'chat', selected:'foxes',
    local:[null, {...message('前夜の発言'),scope:'7/afterlife'}, {...message('昼の文字起こし'),scope:'day'}, {...message('壊れた時刻'),scope:'day',time:1e20}],
    rooms:[{id:'pack',membership:2,messages:[null,previousLine]},{id:'foxes',membership:1,messages:[message('以前の部屋')]},null]};
  const box = vm.createContext({state, roomChats, history, crypto, localChat:[], selectedChat:'main'});
  vm.runInContext(source('scopeOf') + '\n' + source('restoreHistory'),box);
  const restore = () => vm.runInContext('restoreHistory(history)',box);
  assert.equal(restore(),'chat');
  assert.equal(box.selectedChat,'main');
  assert.deepEqual(box.localChat.map(m=>m.text),['昼の文字起こし']);
  assert.deepEqual(roomChats.get('pack').messages,[]);
  history.rooms[0].membership = 4;
  restore();
  const restored = roomChats.get('pack').messages;
  assert.equal(restored.length,1);
  assert.equal(restored[0].text,previousLine.text);
  assert.match(restored[0].id,/^[a-f0-9-]{36}$/);
  for (const mismatch of [{code:'ELSE22'},{round:1},{me:2}]) {
    const saved = {...history}; Object.assign(history,mismatch);
    assert.equal(restore(),undefined);
    Object.assign(history,saved);
  }
});
