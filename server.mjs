import http from 'node:http';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { act, addPlayer, advance, canHear, changeHost, checkNewPlayer, leave, newRoom, seatLimit, view } from './game.mjs';
import { MAX_PLAYERS, customProblem, seatsIn } from './public/rules.js';
import { chatIds } from './role-world.mjs';
import { HEADER, PART, VERSION, admissionText, frameMedia, safetyNumber, verifyChallenge } from './public/secure.js';
import { SAMPLE_FILES } from './public/sfx.js';
import { VOICE_LINES } from './public/voice.js';

const assets = new Map(Object.entries({
  '/': ['index.html','text/html'], '/app.js': ['app.js','text/javascript'], '/style.css': ['style.css','text/css'],
  '/bulletin.css': ['bulletin.css','text/css'], '/play-controls.css': ['play-controls.css','text/css'],
  '/declarations.js': ['declarations.js','text/javascript'],
  '/role-results.js': ['role-results.js','text/javascript'],
  '/broadcast': ['broadcast.html','text/html'], '/broadcast.js': ['broadcast.js','text/javascript'], '/board.js': ['board.js','text/javascript'],
  '/audio.js': ['audio.js','text/javascript'], '/sfx.js': ['sfx.js','text/javascript'], '/mic.js': ['mic.js','text/javascript'],
  '/voice.js': ['voice.js','text/javascript'],
  '/rules.js': ['rules.js','text/javascript'], '/village.js': ['village.js','text/javascript'],
  '/role-guide.js': ['role-guide.js','text/javascript'],
  '/secure.js': ['secure.js','text/javascript'], '/seat.js': ['seat.js','text/javascript'],
  '/private-call.js': ['private-call.js','text/javascript'],
  '/mic-toggle.js': ['mic-toggle.js','text/javascript'],
  '/captions.js': ['captions.js','text/javascript'],
  '/speech-license.txt': ['speech-license.txt','text/plain'],
  '/speech/worker.js': ['../node_modules/@lichess-org/vosk-browser/dist/vosk.worker.js','text/javascript'],
  '/speech/vosk.wasm': ['../node_modules/@lichess-org/vosk-browser/dist/vosk.wasm','application/wasm'],
  '/speech/ja-0.22.tar.gz': ['../.speech-model/ja-0.22.tar.gz','application/gzip'],
}));
// 案内の声は先に作っておいた音声ファイル。読み上げる文の一覧にある物だけを配る。
for (const [id] of VOICE_LINES) assets.set('/voice/' + id + '.mp3', ['voice/' + id + '.mp3','audio/mpeg']);
// 録音した効果音（オオカミの遠吠え）も、一覧にある物だけを配る。
for (const name of Object.values(SAMPLE_FILES)) assets.set('/sfx/' + name + '.mp3', ['sfx/' + name + '.mp3','audio/mpeg']);
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
const send = (ws, message) => ws.send(JSON.stringify(message));
const allowedHost = host => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host || '');
const tokenShape = s => typeof s==='string' && /^[\w-]{43}$/.test(s);
// 募集する村で預かる鍵が、その村を作った時の入村の資格と同じ鍵かを確かめる。
function keyOpens(room, key) {
  if (!tokenShape(key)) return false;
  const raw = Buffer.from(key,'base64url');
  if (raw.length !== 32 || raw.toString('base64url') !== key) return false;
  return timingSafeEqual(room.admission, Buffer.from(createHmac('sha256',raw).update(admissionText()).digest('base64url')));
}
// いま一覧に出してよい村：募集中・待合室・空席あり・始められる配役・鍵を預かっている。
const recruiting = r => r.open && r.publicKey && r.phase === 'lobby' && r.players.length > 0 &&
  r.players.length < seatLimit(r) && !customProblem(r.customCounts);
// 一覧に出す内容。村の中の情報（参加者の名前や端末の鍵）は入れない。
function villageCard(r) {
  const m = r.moderation;
  return {code:r.code, host:r.players.find(p => p.id === r.host)?.name ?? '', players:r.players.length, seats:seatsIn(r.customCounts),
    counts:Object.fromEntries(Object.entries(r.customCounts).filter(([,n]) => n > 0)), voice:r.voiceEnabled,
    appeals:m.appeals, minPlayers:m.minPlayers, seconds:m.seconds, discussion:m.discussion, voteSeconds:m.voteSeconds, nightSeconds:m.nightSeconds};
}
function validLogin(msg) {
  const p=msg.peer;
  return ['create','join','resume'].includes(msg.type) && typeof msg.name==='string' && msg.name.length<=32 &&
    tokenShape(msg.admission) && p && Object.keys(p).length===4 && [p.identity,p.voice].every(v=>typeof v==='string' && /^[\w-]{87}$/.test(v)) &&
    tokenShape(p.tag) && [msg.proof,p.signature].every(v=>typeof v==='string' && /^[\w-]{86}$/.test(v));
}

export function makeServer(publicOrigin = '') {
  const external = publicOrigin ? new URL(publicOrigin) : null;
  if (external && (external.protocol !== 'https:' || external.origin !== publicOrigin)) {
    throw Error('PUBLIC_ORIGIN には https:// で始まるオリジンを指定してください。');
  }
  const acceptsHost = host => external ? host === external.host : allowedHost(host);
  let hub;
  const server = http.createServer(async (req, res) => {
    if (!acceptsHost(req.headers.host) || req.method !== 'GET') { res.writeHead(403).end(); return; }
    const path = req.url.split('?')[0];
    if (path === '/villages' || path === '/village') {
      // 募集している村の一覧と、入る時に受け取る一村分の案内（通話の鍵つき）。
      const found = path === '/villages' ? {villages:hub.villages()} : hub.village(new URLSearchParams(req.url.split('?')[1] || '').get('v'));
      const body = Buffer.from(JSON.stringify(found ?? {message:'この村は、いま参加者を募集していません。'}));
      res.writeHead(found ? 200 : 404, {
        'Content-Type':'application/json; charset=utf-8', 'Content-Length':body.length, 'Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer', 'Cross-Origin-Resource-Policy':'same-origin',
        'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
        ...(external ? {'Strict-Transport-Security':'max-age=31536000'} : {}),
      });
      res.end(body);
      return;
    }
    const asset = assets.get(path);
    if (!asset) { res.writeHead(404).end(); return; }
    let file;
    try {
      file = await open(new URL('./public/' + asset[0], import.meta.url));
      const {size}=await file.stat();
      res.writeHead(200, {
        'Content-Type': asset[1] + (asset[1].startsWith('text/')?'; charset=utf-8':''), 'Content-Length':size,
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), display-capture=()',
        'Cross-Origin-Opener-Policy':'same-origin', 'Cross-Origin-Resource-Policy':'same-origin',
        ...(external ? {'Strict-Transport-Security':'max-age=31536000'} : {}),
        'Content-Security-Policy': req.url.split('?')[0]==='/speech/worker.js'
          ? "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"
          : "default-src 'self'; connect-src 'self' " + (external ? 'wss://' + external.host : 'ws://' + req.headers.host) + "; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      });
      await pipeline(file.createReadStream(),res);
    } catch { if(!res.headersSent && !res.destroyed)res.writeHead(500).end(); }
    finally {await file?.close();}
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: HEADER+(MAX_PLAYERS-1)*PART, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    const origin = external?.origin ?? 'http://' + req.headers.host;
    if (req.url !== '/live' || !acceptsHost(req.headers.host) || req.headers.origin !== origin || wss.clients.size >= 256) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });
  hub = attachVillageSessions(wss);
  server.on('close', () => { hub(); wss.close(); });
  return server;
}

export function attachVillageSessions(wss) {
  const rooms = new Map(), sessions = new Map(), sockets = new Map();
  function sendState(room, player, refreshId) {
    // Keep membership changes even while this seat is offline. A revived player may
    // return to the same faction chat after having lost access to its old history.
    const memberships = player.chatMemberships ??= new Map();
    const ids = chatIds(room, player);
    for (const id of memberships.keys()) if (!ids.includes(id)) memberships.delete(id);
    for (const id of ids) if (!memberships.has(id)) {
      player.membershipSerial = (player.membershipSerial || 0) + 1;
      memberships.set(id, player.membershipSerial);
    }
    const ws = sockets.get(player);
    if (ws?.readyState !== WebSocket.OPEN) return;
    const state = view(room, player);
    state.chatMemberships = Object.fromEntries(memberships);
    if (room.phase === 'lobby' && player.id === room.host) {
      state.joinRequests = [...room.joinRequests.values()].map(({id,name,number}) => ({id,name,number}));
    }
    send(ws, {type:'state', state, refreshId});
  }
  function updateHost(room) {
    const host = room.players.find(p => p.id === room.host);
    if (host) sendState(room, host);
  }
  function push(room) {
    if (room.phase !== 'lobby' || room.players.length >= seatLimit(room) || !room.players.length) {
      for (const request of room.joinRequests.values()) request.reject('この村の入村受付は終了しました。');
    }
    for (const p of room.players) sendState(room, p);
  }
  function expire(room,p,now) {
    sessions.delete(p.token);
    leave(room,p,now);
    sockets.delete(p);
    if (!room.players.some(other => !other.left)) rooms.delete(room.code);
  }
  wss.on('connection', ws => {
    let room, player, waiting, waitTimer;
    const nonce=randomBytes(32).toString('base64url');
    let authenticating=false;
    const lastSeq={};
    let commands = 0, frames = 0, windowStart = 0;
    ws.heartbeat = true;
    ws.on('pong', () => { ws.heartbeat = true; });
    ws.on('error', () => ws.terminate());
    const authTimer = setTimeout(() => { if (!player) ws.close(1013); }, 15_000);
    function removeRequest() {
      if (!waiting) return;
      clearTimeout(waitTimer);
      waiting.room.joinRequests.delete(waiting.id);
      waiting = null;
    }
    function enter(r, p, msg) {
      clearTimeout(authTimer);
      room = r; player = p; player.connected = true; player.peer = msg.peer; room.host ??= p.id;
      const previous = sockets.get(p);
      sockets.set(p,ws);
      previous?.close(4001, 'replaced');
      send(ws,{type:'session', code:r.code, token:p.token, refreshAck:true});
      advance(r,Date.now());
      push(r);
    }
    function seatNewPlayer(r, msg) {
      const p = addPlayer(r, msg.name);
      p.token = randomBytes(32).toString('base64url');
      sessions.set(p.token, {room:r, player:p});
      enter(r,p,msg);
    }
    function requestSeat(r, msg, number) {
      const name = checkNewPlayer(r,msg.name);
      if (name !== msg.name) throw Error('名前の前後の空白を取り除いてください。');
      const requests = [...r.joinRequests.values()];
      if (requests.length >= MAX_PLAYERS) throw Error('入村申請が混み合っています。時間をおいてください。');
      if (requests.some(q => q.name === name || q.identity === msg.peer.identity || q.voice === msg.peer.voice)) throw Error('同じ名前か端末からの入村申請があります。');
      const id = randomBytes(16).toString('base64url');
      const request = {
        id, name, number, identity:msg.peer.identity, voice:msg.peer.voice,
        approve() {
          removeRequest();
          if (ws.readyState === WebSocket.OPEN) seatNewPlayer(r,msg);
          else updateHost(r);
        },
        reject(message) {
          removeRequest();
          if (ws.readyState === WebSocket.OPEN) { send(ws,{type:'denied',message}); ws.close(); }
        },
      };
      clearTimeout(authTimer);
      waiting = {room:r,id};
      r.joinRequests.set(id,request);
      const approvalWindow = 180_000;
      waitTimer = setTimeout(() => {
        request.reject('入村申請の時間が切れました。もう一度申請してください。'); updateHost(r);
      }, approvalWindow);
      send(ws,{type:'waiting',expiresAt:Date.now()+approvalWindow});
      updateHost(r);
    }
    send(ws,{type:'challenge',nonce});
    ws.on('message', async (data, binary) => {
      const now = Date.now();
      if (now - windowStart >= 1000) { commands = 0; frames = 0; windowStart = now; }
      if (ws.readyState !== WebSocket.OPEN || (player && sockets.get(player) !== ws)) { ws.close(1008); return; }
      // 回線が数秒詰まると、たまっていた声や操作が一度に届く。席のある人をそれで締め出さない。
      // 声は多すぎる分を捨てるだけにし、それでも桁違いに多い時と、操作が多すぎる時は 1013 で閉じる
      // （1013 は同じ席への再接続を促す）。
      if (binary ? ++frames > 40 : ++commands > 20) {
        if (binary && frames <= (player ? 2000 : 120)) return;
        ws.close(player ? 1013 : 1008); return;
      }
      if (room && advance(room, now)) push(room);
      if (binary) {
        const medium=frameMedia[data[0]];
        if (!player || !medium || data.length < HEADER+PART || (data.length-HEADER)%PART ||
            data.readUInt32BE(1)!==room.turn || data.readUInt32BE(5)<=(lastSeq[data[0]]??0)) return;
        lastSeq[data[0]]=data.readUInt32BE(5);
        const seen=new Set();
        for (let i=HEADER;i<data.length;i+=PART) {
          const id=data[i], dest=room.players.find(p=>p.id===id);
          if (!dest || seen.has(id) || !canHear(room,player,dest,medium)) continue;
          seen.add(id);
          const peer = sockets.get(dest);
          if (peer?.readyState === WebSocket.OPEN && peer.bufferedAmount < (data[0]===VERSION?32_768:262_144)) {
            const packet=Buffer.concat([data.subarray(0,HEADER),Buffer.from([player.id]),data.subarray(i+1,i+PART)]);
            peer.send(packet);
          }
        }
        return;
      }
      let msg;
      try {
        if (data.length>4096) { ws.close(1009); return; }
        msg = JSON.parse(data.toString());
        if (!msg || typeof msg !== 'object') throw Error();
        if (!player) {
          if (authenticating || !validLogin(msg)) { ws.close(1008); return; }
          authenticating=true;
          if (!await verifyChallenge(nonce,msg).catch(()=>false)) { ws.close(1008); return; }
          const number = msg.type === 'join' ? await safetyNumber(msg.peer.identity) : null;
          if (ws.readyState!==WebSocket.OPEN) return;
          if (msg.type === 'resume') {
            const saved = sessions.get(msg.token);
            if (!saved || saved.room.code !== msg.code || saved.player.left || saved.player.peer.identity!==msg.peer.identity || saved.player.name!==msg.name ||
                !timingSafeEqual(saved.room.admission,Buffer.from(msg.admission))) {
              send(ws,{ type: 'expired', message: 'この端末の参加情報を確認できません。招待リンクから入村してください。' }); ws.close(1008); return;
            }
            enter(saved.room,saved.player,msg);
          } else if (msg.type === 'join') {
            const r = rooms.get(msg.code);
            if (!r || !timingSafeEqual(r.admission,Buffer.from(msg.admission))) throw Error('招待リンクを確認してください。');
            if (r.players.some(other=>other.peer.identity===msg.peer.identity || other.peer.voice===msg.peer.voice)) throw Error('この端末はすでに入村しています。');
            if (r.open) {
              // 募集している村は、村主の承認を待たずに待合室へ入る。最後の一席は先に着いた人のもの。
              if (checkNewPlayer(r,msg.name) !== msg.name) throw Error('名前の前後の空白を取り除いてください。');
              seatNewPlayer(r,msg);
            } else requestSeat(r,msg,number);
          } else {
            if (rooms.size >= 100) throw Error('現在村がいっぱいです。時間をおいてお試しください。');
            let code = makeCode(); while (rooms.has(code)) code = makeCode();
            const r = newRoom(code,msg.voiceEnabled,{capacity:msg.capacity});
            r.admission=Buffer.from(msg.admission);
            r.joinRequests=new Map();
            seatNewPlayer(r,msg);
            rooms.set(r.code, r);
          }
          return;
        }
        // 待合室や感想戦でだれも操作しない時間が続いても、開いている画面からの合図でサーバーを休止させない。
        if(msg.type==='ping')return;
        if(msg.type==='refresh'){sendState(room,player,Number.isSafeInteger(msg.refreshId)?msg.refreshId:undefined);return;}
        if (msg.type === 'approve' || msg.type === 'decline') {
          if (player.id !== room.host) throw Error('村主だけが操作できます。');
          const request = room.joinRequests.get(msg.requestId);
          if (room.phase !== 'lobby' || msg.turn !== room.turn || !request) throw Error('この入村申請は終了しました。');
          if (msg.type === 'approve') request.approve();
          else { request.reject('入村申請が見送られました。'); updateHost(room); }
          return;
        }
        if (msg.type === 'leave') {
          expire(room, player, now); push(room); send(ws,{type:'left'}); ws.close(); return;
        }
        // Night submissions acknowledge only the actor, including their timing.
        const oldTurn = room.turn;
        // Living players switch one shared destination for typed messages and (when enabled) voice.
        const oldListeners = msg.type==='talkChannel' ? room.players.filter(p=>canHear(room,player,p,'text')) : [];
        const oldPlayers = room.players;
        // 募集を始める時は、入る人に渡す通話の鍵を村主の端末から預かる。村を作った時の鍵と同じ物だけ受け取る。
        const opening = msg.type === 'recruit' && msg.open === true && !room.publicKey;
        if (opening) {
          if (player.id !== room.host) throw Error('村主だけが操作できます。');
          if (!keyOpens(room, msg.key)) throw Error('この村の鍵を確認できません。村を作り直してください。');
        }
        act(room, player, msg, now);
        if (opening) room.publicKey = msg.key;
        if (msg.type === 'again' || msg.type === 'unseat') {
          for (const previous of oldPlayers) {
            if (room.players.includes(previous)) continue;
            sessions.delete(previous.token);
            // 接続したまま席を外された人には、理由を伝えてから接続を閉じる。
            const seated = sockets.get(previous);
            if (!seated) continue;
            sockets.delete(previous);
            if (seated.readyState === WebSocket.OPEN) { send(seated,{type:'expired',message:'村主がこの席を外しました。'}); seated.close(); }
          }
        }
        if (msg.type==='talkChannel') {
          for(const p of room.players.filter(p=>p===player || oldListeners.includes(p) || canHear(room,player,p,'text'))){
            sendState(room,p);
          }
        } else if (['choose','power','cancelPower'].includes(msg.type) && oldTurn === room.turn) {
          sendState(room,player);
          if(room.phase==='night' && (msg.type==='choose' || ['attack','pierce','spare','stockAttack'].includes(msg.ability))){
            for(const mate of room.players.filter(o=>canHear(room,player,o,'pack')))sendState(room,mate);
          }
        }
        else push(room);
      } catch (e) {
        send(ws, { type: 'error', ...(['talkChannel','roomVoice','choose','say'].includes(msg?.type)?{command:msg.type}:{}), message: e instanceof SyntaxError || !e.message || !/[ぁ-んァ-ン一-龥]/u.test(e.message) ? '入力を確認してください。' : e.message });
        if (!player) ws.close(1008);
      }
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      if (waiting) { const r = waiting.room; removeRequest(); updateHost(r); }
      if (!player || sockets.get(player) !== ws) return;
      sockets.delete(player); player.connected = false; player.offlineSince = Date.now(); push(room);
    });
  });
  const tick = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      let changed = advance(room,now);
      const activeGame=room.phase!=='lobby' && room.phase!=='ended';
      const occupied=room.players.some(p=>p.connected);
      const abandoned=!occupied && room.players.every(p=>p.left || now-p.offlineSince>=15*60_000);
      for (const p of [...room.players]) {
        if (p.connected || p.left) continue;
        const away = now - p.offlineSince;
        if (abandoned || !activeGame && away>=15*60_000) { expire(room,p,now); changed = true; }
        else if (room.host === p.id && away >= 15_000 && room.players.some(o => o.connected)) { changeHost(room); changed = true; }
      }
      if (changed) push(room);
    }
  }, 300);
  const ping = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.heartbeat) { ws.terminate(); continue; }
      ws.heartbeat = false; ws.ping();
    }
  }, 20_000);
  tick.unref(); ping.unref();
  const stop = () => { clearInterval(tick); clearInterval(ping); };
  // 止める関数に、村の一覧（鍵なし）と、入る時の一村分の案内（鍵つき）を持たせる。
  return Object.assign(stop, {
    villages: () => [...rooms.values()].filter(recruiting).map(villageCard).sort((a,b) => (a.seats-a.players) - (b.seats-b.players)).slice(0,50),
    village: code => { const r = rooms.get(code); return r && recruiting(r) ? {...villageCard(r), key:r.publicKey} : null; },
  });
}

export function startHostedServer(env) {
  const render = env.RENDER === 'true' && env.RENDER_SERVICE_TYPE === 'web';
  const origin = env.PUBLIC_ORIGIN || (render && env.RENDER_EXTERNAL_URL);
  if (!origin) throw Error('月待ち村は外部サーバー用です。ホスティング先で PUBLIC_ORIGIN に公開用の HTTPS オリジンを設定してください。');
  const server = makeServer(origin);
  server.on('error', e => { console.error('起動できませんでした。', e.code); process.exitCode = 1; server.close(); });
  return server.listen(Number(env.PORT || 4187), render ? '0.0.0.0' : '127.0.0.1', () => console.log('月待ち村  ' + origin));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // 2026-12-25 に開発を終えた。記録として残しているので、起動しても遊べないようにしてある。
  console.error('月待ち村は 2026年12月25日に開発を終えました。記録として残しているもので、ゲームは起動しません。');
  process.exitCode = 1;
}
