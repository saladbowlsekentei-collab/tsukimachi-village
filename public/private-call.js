import { HEADER, PART, PCM_BYTES, VERSION, CHAT_VERSION, PACK_CHAT_VERSION, header, sealFrame, openFrame } from './secure.js';

function route(state,version){
  if(version===PACK_CHAT_VERSION)return state?.pack?.includes(state.me)?'pack':null;
  return version===CHAT_VERSION && state && Object.hasOwn(state,'chatChannel')?state.chatChannel:state?.channel;
}
function audible(state,from,to,version=VERSION) {
  if (!from?.connected || !to?.connected || from.id === to.id) return false;
  if(version===PACK_CHAT_VERSION)return from.alive && to.alive && !!state.pack?.includes(from.id) && state.pack.includes(to.id);
  if(version===VERSION && state.voiceEnabled===false)return false;
  if (state.phase === 'day') return from.alive;
  if (state.phase === 'appeal'||state.phase === 'defense') return from.alive && from.id===state.appealQueue[0];
  const peers=version===CHAT_VERSION?(state.chatPeers??state.voicePeers):state.voicePeers;
  if (['opening','night'].includes(state.phase) && Array.isArray(peers)) {
    const ch=route(state,version);
    if(!ch || (ch==='afterlife'?(from.alive||to.alive):(!from.alive||!to.alive)))return false;
    return peers.includes(from.id===state.me?to.id:from.id);
  }
  if (state.phase === 'night') return from.alive && to.alive && from.role === 'wolf' && to.role === 'wolf';
  return state.phase === 'lobby' || state.phase === 'ended';
}
export function audienceChanged(previous, next) {
  if (!previous || previous.turn !== next.turn || previous.channel !== next.channel || previous.chatChannel!==next.chatChannel) return true;
  const listeners = state => {
    const me = state.players.find(p => p.id === state.me);
    return state.players.filter(p => p.peer && (audible(state,me,p)||audible(state,me,p,CHAT_VERSION)));
  };
  const before = new Map(listeners(previous).map(p => [p.id,p.peer]));
  const after = listeners(next);
  return after.length !== before.size || after.some(p => {
    const peer = before.get(p.id);
    return peer?.identity !== p.peer.identity || peer?.voice !== p.peer.voice;
  });
}
export class PrivateCall {
  constructor(endpoint,onError,pins=new Map()) {
    this.endpoint=endpoint; this.onError=onError;
    this.peers=new Map(); this.pins=pins; this.seq=0; this.sending=false;
    this.chatSeq=0; this.chatOut=Promise.resolve(); this.chatIn=Promise.resolve();
  }
  update(state) {
    this.state=state;
    this.me = state.players.find(p => p.id === state.me);
    if (state.phase==='lobby') {
      const seated=new Set(state.players.map(p=>p.id));
      for (const id of this.pins.keys()) if (!seated.has(id)) this.pins.delete(id);
    }
    const present = new Set();
    for (const p of state.players) {
      if (p.id===state.me || !p.connected || !p.peer) continue;
      present.add(p.id);
      const previous=this.peers.get(p.id), descriptor=JSON.stringify([p.name,p.peer]);
      if (previous?.descriptor===descriptor) continue;
      const entry={descriptor,keys:null,seq:0,chatSeq:0};
      this.peers.set(p.id,entry);
      const pin=this.pins.get(p.id);
      if (pin && pin!==p.peer.identity) {
        this.onError('同じ席の端末が変わったため、その相手との通話を停止しました。');
        continue;
      }
      this.endpoint.link(state.code,p.name,p.peer).then(keys => {
        if (this.peers.get(p.id)!==entry) return;
        this.pins.set(p.id,p.peer.identity);entry.keys=keys;
      }).catch(() => {
        if(this.peers.get(p.id)===entry) this.onError('参加者の鍵を確認できないため、その相手との通話を停止しました。');
      });
    }
    for (const id of this.peers.keys()) if (!present.has(id)) this.peers.delete(id);
  }
  async transmitPayload(pcm,turn,version,write) {
    const state=this.state;
    const counter=version===VERSION?'seq':'chatSeq';
    if (!state || state.turn!==turn || !route(state,version) || this[counter]===0xffffffff) return false;
    const recipients=state.players.filter(p=>audible(state,this.me,p,version) && this.peers.get(p.id)?.keys);
    if (!recipients.length) return false;
    const entries=recipients.map(p=>this.peers.get(p.id));
    if(version!==VERSION && state.players.some(p=>audible(state,this.me,p,version) && !this.peers.get(p.id)?.keys))return false;
    const bytes=await sealFrame(header(turn,++this[counter],version),state.me,recipients.map((p,i)=>[p.id,entries[i].keys.send]),pcm);
    if (this.state?.turn!==turn || route(this.state,version)!==route(state,version) || !recipients.every((p,i)=>this.peers.get(p.id)===entries[i] && audible(this.state,this.me,this.state.players.find(o=>o.id===p.id),version))) return false;
    return write(bytes)!==false;
  }
  hasChatListeners(version=CHAT_VERSION){
    return !!this.state?.players.some(p=>audible(this.state,this.me,p,version));
  }
  async transmit(samples,turn,write) {
    if(this.sending)return;
    this.sending=true;
    try {
      const pcm=new DataView(new ArrayBuffer(samples.length*2));
      for(let i=0;i<samples.length;i++)pcm.setInt16(i*2,samples[i],true);
      await this.transmitPayload(pcm,turn,VERSION,write);
    } finally {this.sending=false;}
  }
  sendChat(kind,text,valid,write,version=CHAT_VERSION){
    const state=this.state;
    const ch=route(state,version);
    const bytes=new TextEncoder().encode(JSON.stringify([ch,kind,text]));
    if(!ch || (kind==='caption' && state.channel!==ch) || bytes.length>PCM_BYTES-2 || !validMessage(kind,text))return Promise.resolve(false);
    const padded=new Uint8Array(PCM_BYTES);
    new DataView(padded.buffer).setUint16(0,bytes.length);padded.set(bytes,2);
    const task=this.chatOut.then(()=>valid() && route(this.state,version)===ch && this.transmitPayload(padded,state.turn,version,wire=>valid() && write(wire)));
    this.chatOut=task.catch(()=>{});
    return task;
  }
  receive(buffer,play,onChat){
    if(new Uint8Array(buffer)[0]===VERSION)return this.receivePacket(buffer,play,onChat);
    const task=this.chatIn.then(()=>this.receivePacket(buffer,play,onChat));
    this.chatIn=task.catch(()=>{});
    return task;
  }
  async receivePacket(buffer,play,onChat) {
    if (buffer.byteLength!==HEADER+PART) return;
    const bytes=new Uint8Array(buffer), dv=new DataView(buffer), state=this.state;
    const pack=bytes[0]===PACK_CHAT_VERSION, chat=pack || bytes[0]===CHAT_VERSION, counter=chat?'chatSeq':'seq';
    if (!state || (!chat && bytes[0]!==VERSION) || dv.getUint32(1)!==state.turn) return;
    const from=bytes[HEADER], seq=dv.getUint32(5), entry=this.peers.get(from);
    if (!entry?.keys || seq<=entry[counter] || !audible(state,state.players.find(p=>p.id===from),this.me,bytes[0])) return;
    let pcm;
    try { pcm=await openFrame(bytes,state.me,entry.keys.receive); } catch { return; }
    if (this.state?.turn!==state.turn || route(this.state,bytes[0])!==route(state,bytes[0]) || this.peers.get(from)!==entry || seq<=entry[counter] || !audible(this.state,this.state.players.find(p=>p.id===from),this.me,bytes[0])) return;
    entry[counter]=seq;
    if(!chat){play(from,new DataView(pcm));return;}
    try {
      const length=new DataView(pcm).getUint16(0);
      const [channel,kind,text]=JSON.parse(new TextDecoder().decode(new Uint8Array(pcm,2,length)));
      const expected=pack?'pack':['opening','night'].includes(state.phase)?route(state,CHAT_VERSION):'village';
      const sender=state.players.find(p=>p.id===from);
      if(channel===expected && validMessage(kind,text) && (kind!=='caption'||!pack && audible(state,sender,this.me))){
        if(pack)onChat?.(from,'pack',text);
        else onChat?.(from,kind,text);
      }
    } catch { /* Ignore malformed text from a peer. */ }
  }
  close() { this.state=null;this.me=null;this.peers.clear(); }
}
function validMessage(kind,text){
  return ['caption','typed'].includes(kind) && typeof text==='string' && text.length<=240 && !!text.trim() && !/[\p{Cc}\p{Cf}]/u.test(text);
}
