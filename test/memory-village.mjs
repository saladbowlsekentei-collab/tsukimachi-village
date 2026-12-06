import {EventEmitter} from 'node:events';
import {WebSocket} from 'ws';
import {attachVillageSessions} from '../server.mjs';
import {type, waitFor} from './room-flow.mjs';

// Use the production message handlers with two in-memory event queues per seat.
// This fixture never creates an HTTP server, network socket, or listener.
export function memoryVillage(t) {
  const hub = new EventEmitter();
  hub.clients = new Set();
  const stop = attachVillageSessions(hub);
  t.after(() => { for (const ws of hub.clients) ws.close(); stop(); });
  return {villages:stop.villages, village:stop.village, async open() {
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
