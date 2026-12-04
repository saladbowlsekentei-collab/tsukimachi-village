// 案内の声の台本（public/voice.js の VOICE_LINES）を、eleven-voice batch 用の JSON にして出力する。
// 使い方：
//   node scripts/voice-lines.mjs > 台本.json
//   eleven-voice batch 台本.json 出力フォルダ --voice <声の名前かID> --lang ja
// できた <id>.mp3 を public/voice/ に置く。キーは道具が持っているので、ここでは読まない。
import { VOICE_LINES } from '../public/voice.js';

console.log(JSON.stringify(VOICE_LINES.map(([id, , say]) => ({ id, say })), null, 2));
