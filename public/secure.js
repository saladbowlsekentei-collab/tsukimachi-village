// Only public announcements, a separate admission credential, and sealed audio leave the endpoint.
const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();
const text = (...parts) => encoder.encode(JSON.stringify(parts));
const curve = {name:'ECDH', namedCurve:'P-256'};
const signing = {name:'ECDSA', namedCurve:'P-256'};
const signatureAlgorithm = {name:'ECDSA', hash:'SHA-256'};
const keySize = {name:'AES-GCM', length:256};
export const HEADER = 9, PCM_BYTES = 1280, SEALED = PCM_BYTES + 16, PART = 1 + SEALED, VERSION = 0xa1;
export const CHAT_VERSION = 0xa2;
export const PACK_CHAT_VERSION = 0xa3;
export const privateChatVersions = Object.freeze({pack:PACK_CHAT_VERSION,foxes:0xa4,zombies:0xa5,lovers:0xa6,twins:0xa7,tele:0xa8,afterlife:0xa9});
export const frameMedia = Object.freeze({
  [VERSION]:'voice', [CHAT_VERSION]:'text',
  ...Object.fromEntries(Object.entries(privateChatVersions).map(([medium, version])=>[version,medium])),
});
export function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export function decode(s) {
  return Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0));
}
export const newSecret = () => encode(crypto.getRandomValues(new Uint8Array(32)));
export const newIdentity = () => subtle.generateKey(signing,false,['sign','verify']);
const publicText = async key => encode(await subtle.exportKey('raw',key));
const statement = (name,peer) => text('tsukimachi/person/1',name,peer.identity,peer.voice);
export function challengeText(nonce,msg) {
  const fields=['tsukimachi/login/1',nonce,msg.type,msg.code || '',msg.name,msg.token || '',msg.admission,msg.peer];
  if(msg.type==='create' && msg.voiceEnabled!==undefined)fields.push(msg.voiceEnabled);
  if(msg.type==='create' && (msg.capacity!==undefined || msg.counts!==undefined))fields.push({capacity:msg.capacity,counts:msg.counts});
  return text(...fields);
}
export const signChallenge = async (identity,nonce,msg) => encode(await subtle.sign(signatureAlgorithm,identity.privateKey,challengeText(nonce,msg)));
export async function verifyChallenge(nonce,msg) {
  const key = await subtle.importKey('raw',decode(msg.peer.identity),signing,false,['verify']);
  return subtle.verify(signatureAlgorithm,key,decode(msg.proof),challengeText(nonce,msg));
}
export async function safetyNumber(identity) {
  const hash = new Uint8Array(await subtle.digest('SHA-256',decode(identity)));
  return Array.from(hash.slice(0,12),v => v.toString(16).padStart(2,'0')).join('').toUpperCase().match(/.{4}/g).join(' ');
}
const macAlgorithm = {name:'HMAC',hash:'SHA-256'};
// 村の鍵から入村の資格を作る時に署名する文。募集する村では、サーバーも預かった鍵をこの文で確かめる。
export const admissionText = () => text('tsukimachi/admission/1');

export async function newEndpoint(secret,name,identity) {
  if (!/^[\w-]{43}$/.test(secret)) throw Error('招待リンクを確認してください。');
  const raw = decode(secret);
  if (raw.length !== 32 || encode(raw) !== secret) throw Error('招待リンクを確認してください。');
  const membership = await subtle.importKey('raw',raw,macAlgorithm,false,['sign','verify']);
  const admission = encode(await subtle.sign('HMAC',membership,admissionText()));
  const dh = await subtle.generateKey(curve,false,['deriveBits']);
  const peer = {identity:await publicText(identity.publicKey),voice:await publicText(dh.publicKey)};
  const signed = statement(name,peer);
  peer.signature = encode(await subtle.sign(signatureAlgorithm,identity.privateKey,signed));
  peer.tag = encode(await subtle.sign('HMAC',membership,signed));
  return {
    peer, admission,
    async link(code,otherName,other) {
      const signed = statement(otherName,other);
      if (!await subtle.verify('HMAC',membership,decode(other.tag),signed)) throw Error('参加者の鍵を確認できません。');
      const verifier = await subtle.importKey('raw',decode(other.identity),signing,false,['verify']);
      if (!await subtle.verify(signatureAlgorithm,verifier,decode(other.signature),signed)) throw Error('参加者の署名を確認できません。');
      if (other.voice === peer.voice || other.identity === peer.identity) throw Error('端末の鍵が重複しています。');
      const remote = await subtle.importKey('raw',decode(other.voice),curve,false,[]);
      const shared = await subtle.deriveBits({name:'ECDH',public:remote},dh.privateKey,256);
      const material = await subtle.importKey('raw',shared,'HKDF',false,['deriveKey']);
      const derive = (from,to,use) => subtle.deriveKey({
        name:'HKDF',hash:'SHA-256',salt:raw,info:text('tsukimachi/audio/1',code,from,to),
      },material,keySize,false,[use]);
      const [send,receive] = await Promise.all([derive(peer.voice,other.voice,'encrypt'),derive(other.voice,peer.voice,'decrypt')]);
      return {send,receive};
    },
  };
}
export function header(turn,seq,version=VERSION) {
  const bytes = new Uint8Array(HEADER), view = new DataView(bytes.buffer);
  bytes[0] = version; view.setUint32(1,turn); view.setUint32(5,seq);
  return bytes;
}
function frameAlgorithm(head,from,to) {
  // Unique sequence for the lifetime of this ephemeral directional key. Turn and both seats are authenticated.
  const iv = new Uint8Array(12);
  iv.set(head); iv[9] = from; iv[10] = to;
  return {name:'AES-GCM',iv,additionalData:iv,tagLength:128};
}
export async function sealFrame(head,from,recipients,pcm) {
  if (pcm.byteLength !== PCM_BYTES || !recipients.length) return null;
  const bundle = new Uint8Array(HEADER + PART*recipients.length);
  bundle.set(head);
  await Promise.all(recipients.map(async ([to,key],i) => {
    const encrypted = await subtle.encrypt(frameAlgorithm(head,from,to),key,pcm);
    const pos = HEADER+i*PART; bundle[pos]=to; bundle.set(new Uint8Array(encrypted),pos+1);
  }));
  return bundle;
}
export async function openFrame(bytes,to,key) {
  if (bytes.length !== HEADER+PART || !Object.hasOwn(frameMedia,bytes[0])) throw Error('通話データの形式が不正です。');
  return subtle.decrypt(frameAlgorithm(bytes.subarray(0,HEADER),bytes[HEADER],to),key,bytes.subarray(HEADER+1));
}
