import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { Writable } from 'node:stream';
import { act, addPlayer, advance, newRoom, view } from '../game.mjs';
import { makeServer } from '../server.mjs';
import { CUE_LIST, SoundEffects, sceneCue } from '../public/sfx.js';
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
  track(); // lobby -> day => dawn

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

  assert.deepEqual(cues, ['dawn', 'dusk', 'wolfHowl', 'dawn', 'dusk', 'ended', 'lobby']);
});

test('SoundEffects synthesizes all cues safely, uses formants for wolfHowl, and honors mute', async () => {
  const MockCtx = createMockAudioContext('running');
  const sfx = new SoundEffects(MockCtx);
  assert.equal(sfx.isEnabled(), true);

  for (const [cue] of [...CUE_LIST, ['turn', ''], ['endedDraw', ''], ['lobby', '']]) {
    assert.equal(sfx.play(cue), true, `Expected cue ${cue} to play`);
  }
  const oscillators = sfx.context._nodes.filter(n => n.kind === 'oscillator');
  const filters = sfx.context._nodes.filter(n => n.kind === 'biquad');
  const convolvers = sfx.context._nodes.filter(n => n.kind === 'convolver');
  assert(oscillators.length > 10, 'Expected synthesized oscillators');
  assert(filters.some(f => f.type === 'bandpass'), 'Expected formant bandpass filters for wolf howl');
  assert.equal(convolvers.length, 1, 'Expected one cached forest reverb convolver');
  // Verify impulse response contains finite bounded values
  const ir = convolvers[0].buffer.getChannelData(0);
  assert(ir.length > 1000 && ir.every(v => Number.isFinite(v) && Math.abs(v) <= 1));

  // Mute suppresses normal playback but allows explicit force preview
  sfx.setEnabled(false);
  assert.equal(sfx.play('wolfHowl'), false);
  assert.equal(sfx.play('wolfHowl', { force: true }), true);

  // Suspended AudioContext resumes cleanly
  const SuspendedCtx = createMockAudioContext('suspended');
  const lazy = new SoundEffects(SuspendedCtx);
  assert.equal(lazy.play('wolfHowl'), true);
  await Promise.resolve();
  assert.equal(lazy.context.resumeCalls, 1);

  // Missing AudioContext fails gracefully without throwing
  const silent = new SoundEffects(undefined);
  assert.equal(silent.play('wolfHowl'), false);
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
    calls, clearTimeout: log('clearTimeout'), clearPrivateChats: log('clearPrivateChats'), publishBoard: log('publishBoard'),
    releaseMic: log('releaseMic'), clearSound: log('clearSound'), render: log('render'),
    captions: { discard: log('captions.discard') }, voice: { disable: log('voice.disable') }, call: { close: log('call.close') },
    connect: first => { calls.push('connect:' + first.type + ':' + first.code); box.socket = { close: log('next.close') }; },
  });
  // The host changed the room voice and saved a lineup on a connection that had silently died.
  vm.runInContext(`
    var pendingLineup = { seer: 1 }, pendingVoice = false, pendingChannel = { channel: 'wolves', turn: 3 };
    var connected = true, audienceVersion = 0, boardKey = 'old', refreshTimer = 7;
    var localChat = [{ scope: 'day' }, { scope: 'lobby' }], state = {}, session = { code: 'TEST23', token: 't', name: '村主' };
    var socket = { close() { calls.push('previous.close'); } };
    ${source('dropConnection')}
    ${source('reconnectOnReturn')}
    reconnectOnReturn();
  `, box);
  assert.equal(box.pendingLineup, null);
  assert.equal(box.pendingVoice, null);
  assert.equal(box.pendingChannel, null);
  assert.equal(box.connected, false);
  assert.equal(box.localChat.length, 1);
  const at = name => calls.indexOf(name);
  for (const name of ['clearPrivateChats', 'render', 'connect:resume:TEST23', 'previous.close']) assert(at(name) >= 0, name);
  assert(at('clearPrivateChats') < at('render') && at('render') < at('connect:resume:TEST23') && at('connect:resume:TEST23') < at('previous.close'));
  assert(!calls.includes('next.close'));
});
