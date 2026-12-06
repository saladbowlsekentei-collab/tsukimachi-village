import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { Writable } from 'node:stream';
import { act, addPlayer, advance, newRoom, view } from '../game.mjs';
import { makeServer } from '../server.mjs';
import { AFTER_CUE, Announcer, VOICE_LINES, discussionWarning, rememberScene, voiceLines } from '../public/voice.js';
import { sceneCue } from '../public/sfx.js';

const mk = (phase, extra = {}) => ({ code: 'MOON23', me: 1, turn: 1, day: 1, phase, runoff: false, appealQueue: [], powers: [], winner: '', ...extra });

test('every line is short, unique and free of names, and each scene change maps to its own line', () => {
  const ids = VOICE_LINES.map(([id]) => id);
  assert.equal(new Set(ids).size, ids.length);
  for (const [id, label, line] of VOICE_LINES) {
    assert.match(id, /^[A-Za-z]+$/);
    assert(label && line.endsWith('。') && [...line].length <= 24, line);
    assert.doesNotMatch(line, /さん|席|[0-9０-９]/);
  }
  assert.deepEqual(voiceLines(null, mk('lobby')), []);
  assert.deepEqual(voiceLines(mk('lobby', { code: 'OTHER1' }), mk('day')), []);
  assert.deepEqual(voiceLines(mk('day'), mk('day', { turn: 2 })), []);

  // ゲーム開始
  assert.deepEqual(voiceLines(mk('lobby', { day: 0 }), mk('opening', { day: 0 })), ['openingNight']);
  assert.deepEqual(voiceLines(mk('lobby', { day: 0 }), mk('day')), ['start', 'dawnTalk']);
  assert.deepEqual(voiceLines(mk('lobby', { day: 0 }), mk('appeal', { appealQueue: [2, 1] })), ['start', 'dawnAppeal']);
  assert.deepEqual(voiceLines(mk('lobby', { day: 0 }), mk('appeal', { appealQueue: [1, 2] })), ['start', 'dawnAppeal', 'yourTurn']);

  // 朝・アピール・自由討論
  assert.deepEqual(voiceLines(mk('opening', { day: 0 }), mk('day')), ['dawnTalk']);
  assert.deepEqual(voiceLines(mk('night'), mk('day', { day: 2 })), ['dawnTalk']);
  assert.deepEqual(voiceLines(mk('night'), mk('appeal', { day: 2, appealQueue: [3, 1] })), ['dawnAppeal']);
  assert.deepEqual(voiceLines(mk('night'), mk('appeal', { day: 2, appealQueue: [1, 3] })), ['dawnAppeal', 'yourTurn']);
  assert.deepEqual(voiceLines(mk('appeal', { appealQueue: [3, 1] }), mk('appeal', { appealQueue: [1] })), ['yourTurn']);
  assert.deepEqual(voiceLines(mk('appeal', { appealQueue: [3, 2] }), mk('appeal', { appealQueue: [2] })), ['nextSpeaker']);
  assert.deepEqual(voiceLines(mk('appeal', { appealQueue: [2] }), mk('day')), ['discussion']);
  assert.deepEqual(voiceLines(mk('vote'), mk('day')), ['discussion']);

  // 投票・弁明・決選・夜・決着
  assert.deepEqual(voiceLines(mk('day'), mk('vote')), ['vote']);
  assert.deepEqual(voiceLines(mk('vote'), mk('defense', { appealQueue: [2, 3] })), ['tie']);
  assert.deepEqual(voiceLines(mk('vote'), mk('defense', { appealQueue: [1, 3] })), ['tie', 'yourTurn']);
  assert.deepEqual(voiceLines(mk('defense', { appealQueue: [2, 3] }), mk('defense', { appealQueue: [3] })), ['nextSpeaker']);
  assert.deepEqual(voiceLines(mk('defense', { appealQueue: [3] }), mk('vote', { runoff: true })), ['runoff']);
  assert.deepEqual(voiceLines(mk('vote'), mk('vote', { turn: 2, runoff: true })), ['runoff']);
  assert.deepEqual(voiceLines(mk('vote'), mk('night')), ['night']);
  assert.deepEqual(voiceLines(mk('day'), mk('night')), ['night']);
  assert.deepEqual(voiceLines(mk('night'), mk('ended', { winner: '市民陣営' })), ['ended']);
  assert.deepEqual(voiceLines(mk('ended'), mk('lobby', { day: 0 })), []);
});

test('the pause for extra choices says "wait" to onlookers only and never repeats a scene on return', () => {
  const vote = mk('vote'), pause = mk('judgment');
  assert.deepEqual(voiceLines(vote, pause), ['wait']);
  assert.deepEqual(voiceLines(vote, mk('judgment', { powers: [{ id: 'revenge' }] })), []);

  let scene = rememberScene(null, vote);
  scene = rememberScene(scene, pause);
  assert.equal(scene.phase, 'vote');
  // 同じ投票へ戻っただけなら黙る。夜へ進んだ時は夜を案内する。
  assert.deepEqual(voiceLines(pause, mk('vote'), scene), []);
  assert.deepEqual(voiceLines(pause, mk('night'), scene), ['night']);
  // 昼から投票へ移る途中に待ち時間が挟まった時は、投票を初めて案内する。
  assert.deepEqual(voiceLines(pause, mk('vote'), rememberScene(null, mk('day'))), ['vote']);
  // 夜明けの前に待ち時間が挟まっても、朝は朝として案内する。
  const night = rememberScene(null, mk('night'));
  assert.deepEqual(voiceLines(mk('judgment'), mk('day', { day: 2 }), night), ['dawnTalk']);
  assert.deepEqual(voiceLines(mk('judgment'), mk('appeal', { day: 2, appealQueue: [1] }), night), ['dawnAppeal', 'yourTurn']);
  // 発言中に待ち時間が挟まり、戻った時に発言者が替わっていれば交代だけ伝える。
  const speaking = rememberScene(null, mk('appeal', { appealQueue: [2, 3] }));
  assert.deepEqual(voiceLines(pause, mk('appeal', { appealQueue: [2, 3] }), speaking), []);
  assert.deepEqual(voiceLines(pause, mk('appeal', { appealQueue: [3] }), speaking), ['nextSpeaker']);
  // 途中から見始めた席は、日付で朝か討論かを決める。
  assert.deepEqual(voiceLines(mk('judgment'), mk('day')), ['discussion']);
  assert.deepEqual(voiceLines(mk('judgment'), mk('day', { day: 2 })), ['dawnTalk']);
  assert.equal(rememberScene(scene, mk('judgment', { code: 'OTHER1' })), null);
  assert.equal(rememberScene(scene, null), null);
});

test('a village with appeal time is announced in order for the first speaker and for a listener', () => {
  let now = 1_000_000;
  const room = newRoom('VOICE2');
  for (let i = 1; i <= 5; i++) addPlayer(room, '村人' + i);
  const [host, guest] = room.players;
  act(room, host, { type: 'moderation', turn: 0, appeals: 'first', minPlayers: 5, seconds: 60, discussion: 1 }, now);
  act(room, host, { type: 'preset', turn: 0, preset: 'custom', counts: { citizen: 4, wolf: 1 } }, now);
  // 画面には通信で届いた写しが渡る。サーバー側の配列をそのまま持たないよう、同じ形で写し取る。
  const seen = player => JSON.parse(JSON.stringify(view(room, player)));
  const seats = [host, guest].map(player => ({ player, prev: seen(player), scene: null, said: [] }));
  const track = () => {
    for (const seat of seats) {
      const next = seen(seat.player);
      const lines = voiceLines(seat.prev, next, seat.scene);
      // 効果音が鳴る場面では、声の待ち時間が決まっている。
      const cue = sceneCue(seat.prev, next);
      if (cue) assert(cue in AFTER_CUE, cue);
      seat.scene = rememberScene(seat.scene, next);
      seat.prev = next;
      if (lines.length) seat.said.push(lines.join('+'));
    }
  };
  const tick = () => { now = room.deadline; advance(room, now); track(); };
  act(room, host, { type: 'start', turn: room.turn }, now); track();
  tick();                                    // 初夜から初日の朝へ
  act(room, host, { type: 'nextSpeaker', turn: room.turn }, now); track();
  for (let i = 0; i < 3; i++) tick();        // 残りの発言者（3番・4番・5番）へ
  tick();                                    // 自由討論へ
  assert.equal(room.phase, 'day');
  tick();                                    // 投票へ
  const wolf = room.players.find(p => p.role === 'wolf'), other = room.players.find(p => p !== wolf && p !== host && p !== guest);
  act(room, host, { type: 'choose', turn: room.turn, target: other.id }, now);
  if (guest !== wolf) act(room, guest, { type: 'choose', turn: room.turn, target: wolf.id }, now);
  else act(room, guest, { type: 'choose', turn: room.turn, target: room.players.find(p => p !== wolf && p !== other).id }, now);
  tick();                                    // 同票で弁明へ
  assert.equal(room.phase, 'defense');
  while (room.phase === 'defense') tick();   // 弁明が終わり決選へ
  assert(room.phase === 'vote' && room.runoff.length);
  tick();                                    // 決選に票がなく、抽選で処刑して夜か決着へ
  const [first, listener] = seats.map(seat => seat.said);
  assert.deepEqual(first.slice(0, 7), ['openingNight', 'dawnAppeal+yourTurn', 'nextSpeaker', 'nextSpeaker', 'nextSpeaker', 'nextSpeaker', 'discussion']);
  assert.deepEqual(listener.slice(0, 7), ['openingNight', 'dawnAppeal', 'yourTurn', 'nextSpeaker', 'nextSpeaker', 'nextSpeaker', 'discussion']);
  for (const said of [first, listener]) {
    assert.equal(said[7], 'vote');
    assert.match(said[8], /^tie/);
    assert.equal(said.at(-2), 'runoff');
    assert.match(said.at(-1), /^(night|ended)$/);
  }
});

test('the 30-second warning fires once per deadline and is re-armed by a host extension', () => {
  const day = mk('day', { deadline: 100_000 });
  assert(!discussionWarning(day, 31_000, 0));
  assert(discussionWarning(day, 30_000, 0));
  assert(discussionWarning(day, 20_001, 0));
  assert(!discussionWarning(day, 20_000, 0));
  assert(!discussionWarning(day, 25_000, 100_000));
  assert(discussionWarning({ ...day, deadline: 160_000 }, 29_000, 100_000));
  assert(!discussionWarning(mk('vote', { deadline: 100_000 }), 25_000, 0));
  assert(!discussionWarning(mk('day', { deadline: 0 }), 25_000, 0));
  assert(!discussionWarning(null, 25_000, 0));
});

function mockContext(state = 'running') {
  const started = [];
  return {
    state, currentTime: 10, destination: {}, started, resumed: 0,
    async resume() { this.resumed++; this.state = 'running'; },
    createGain() { return { gain: { value: 1 }, connect() {} }; },
    createBufferSource() {
      const source = { buffer: null, connect() {}, start(at) { started.push({ id: source.buffer.id, at, source }); }, stop() { source.stopped = true; } };
      return source;
    },
    decodeAudioData(bytes) { return Promise.resolve({ id: bytes.id, duration: bytes.duration }); },
  };
}

test('the announcer plays clips in order after the chime, yields to a newer line, and honors its switch', async () => {
  const ctx = mockContext('suspended'), asked = [];
  const load = async id => {
    asked.push(id);
    if (id === 'missing') throw Error('404');
    return { id, duration: 2 };
  };
  const voice = new Announcer({ getContext: () => ctx, load });
  assert.equal(voice.isEnabled(), true);
  assert.equal(await voice.say([]), false);

  // 鐘のあと 1.5 秒待ってから、2本を 0.18 秒あけて続ける。
  assert.equal(await voice.say(['start', 'dawnTalk'], { delay: 1.5 }), true);
  assert.equal(ctx.resumed, 1);
  assert.deepEqual(ctx.started.map(s => s.id), ['start', 'dawnTalk']);
  assert(Math.abs(ctx.started[0].at - 11.5) < 0.1);
  assert(Math.abs(ctx.started[1].at - ctx.started[0].at - 2.18) < 0.001);

  // 次の案内が来たら、前の声は止める。同じ音声は取り直さない。
  assert.equal(await voice.say(['start']), true);
  assert(ctx.started[0].source.stopped && ctx.started[1].source.stopped);
  assert.equal(asked.filter(id => id === 'start').length, 1);

  // 取れない音声は飛ばし、次の機会に取り直す。
  assert.equal(await voice.say(['missing']), false);
  assert.equal(await voice.say(['missing', 'vote']), true);
  assert.equal(asked.filter(id => id === 'missing').length, 2);
  assert.equal(ctx.started.at(-1).id, 'vote');

  // 同時に頼まれた時は、後の案内だけが流れる。
  const before = ctx.started.length;
  const [older, newer] = await Promise.all([voice.say(['night']), voice.say(['ended'])]);
  assert.deepEqual([older, newer], [false, true]);
  assert.deepEqual(ctx.started.slice(before).map(s => s.id), ['ended']);

  // 切っている間は流さない。試し聴きだけは流せる。
  voice.setEnabled(false);
  assert(ctx.started.at(-1).source.stopped);
  const silent = ctx.started.length;
  assert.equal(await voice.say(['vote']), false);
  assert.equal(ctx.started.length, silent);
  assert.equal(await voice.say(['vote'], { force: true }), true);
  voice.unlock();
  voice.setEnabled(true);
  voice.unlock();
  await Promise.all(VOICE_LINES.map(([id]) => voice.clip(id)));
  assert(VOICE_LINES.every(([id]) => asked.includes(id)));

  // 音の出ない環境でも進行を止めない。
  assert.equal(await new Announcer({ AudioCtx: null, load }).say(['vote']), false);
  assert.equal(await new Announcer({ getContext: () => { throw Error('no audio'); }, load }).say(['vote']), false);
});

test('the server offers the script and one clip per line, the settings exist, and the broadcast screen stays silent', async t => {
  const server = makeServer('https://village.example.invalid');
  t.after(() => server.close());
  async function request(url) {
    let status, headers;
    const response = new Writable({ write(_chunk, _enc, done) { done(); } });
    response.writeHead = (code, values) => { status = code; headers = values; return response; };
    await server.listeners('request')[0]({ url, headers: { host: 'village.example.invalid' }, method: 'GET' }, response);
    return { status, headers };
  }
  // 台本の1行ごとに音声ファイルが1本あり、余分なファイルも無い。
  const folder = new URL('../public/voice/', import.meta.url);
  assert.deepEqual(readdirSync(folder).sort(), VOICE_LINES.map(([id]) => id + '.mp3').sort());
  for (const [id] of VOICE_LINES) {
    const bytes = readFileSync(new URL(id + '.mp3', folder));
    // 短い一言なので 10KB〜200KB。先頭が MP3 の印（ID3 か同期ビット）で始まる。
    assert(bytes.length > 10_000 && bytes.length < 200_000, id + ' ' + bytes.length);
    assert(bytes.subarray(0, 3).toString('latin1') === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0), id);
    const served = await request('/voice/' + id + '.mp3');
    assert.equal(served.status, 200, id);
    assert.equal(served.headers['Content-Type'], 'audio/mpeg');
    assert.equal(served.headers['Content-Length'], bytes.length);
  }
  const script = await request('/voice.js');
  assert.equal(script.status, 200);
  assert.equal(script.headers['Content-Type'], 'text/javascript; charset=utf-8');
  assert.equal((await request('/voice/unknown.mp3')).status, 404);
  assert.equal((await request('/voice/../app.js')).status, 404);

  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  for (const id of ['voiceGuideSwitch', 'voiceGuideButtons']) assert(html.includes('id="' + id + '"'), id);
  assert.match(app, /from '\.\/voice\.js'/);
  for (const file of ['broadcast.html', 'broadcast.js']) {
    assert.doesNotMatch(readFileSync(new URL('../public/' + file, import.meta.url), 'utf8'), /voice\.js/);
  }
});
