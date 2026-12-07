// The tour's fast-forward button supplies missing inputs for its seven example seats.
// Actions submitted through the actual participant UI go straight to game.mjs.
import {act, view} from '../game.mjs';

export function unpack(checkpoint) {
  return JSON.parse(checkpoint, (_, v) => v?.$map ? new Map(v.$map) : v?.$set ? new Set(v.$set) : v);
}

export function phaseIndex(r) {
  if(r.phase==='lobby') return 0;
  if(r.phase==='ended') return 10;
  if(r.phase==='night') return r.day===0?1:7;
  if(r.phase==='appeal') return 2;
  if(r.phase==='defense') return 5;
  if(r.phase==='vote') return r.runoff.length?6:r.day===1?4:9;
  return r.day<=1?3:8;
}

export function tourCommand(room, id, msg, now, fixedDeal) {
  const player=room.players.find(p=>p.id===id);
  act(room,player,{...msg,turn:room.turn},now);
  if(msg.type==='start' && fixedDeal) room.players.forEach((p,i)=>{p.role=fixedDeal[i];});
}

function fillNight(room, send) {
  // Only fill unplayed moves. A submitted scan already has its private result.
  for(const p of room.players.filter(p=>p.alive)){
    if(room.moves.get(p.id)?.main) continue;
    const action=view(room,p).powers.find(a=>['scan','guard','attack'].includes(a.id));
    if(!action) continue;
    if(action.id==='attack' && [...room.moves.values()].some(slots=>slots.main?.id==='attack')) continue;
    const preferred=room.day===0?{scan:2,guard:3,attack:0}:{scan:5,guard:1,attack:2};
    const target=action.targets.includes(preferred[action.id])?preferred[action.id]:action.targets[0];
    if(target!==undefined) send(p.id,'power',{ability:action.id,ids:[target]});
  }
}

function fillReports(room,send) {
  for(const p of room.players.filter(p=>p.alive && ['seer','medium'].includes(p.role))){
    // Missing example actions may be supplied. A participant's own declaration or report wins.
    const latestClaim=p.claims.at(-1);
    if(latestClaim && (latestClaim.role!==p.role || latestClaim.day===room.day)) continue;
    if(room.reports.some(r=>r.day===room.day && r.from===p.id)) continue;
    const reading=p.readings.at(-1)?.text;
    const target=room.players.find(o=>reading?.includes(o.name+' は'));
    if(!target) continue;
    const result=reading.includes('（黒）')?'black':'white';
    send(p.id,'claim',{role:p.role});
    send(p.id,'report',{kind:p.role,target:target.id,result,resultDay:p.readings.at(-1)?.day});
    send(p.id,'say',{text:target.name+'さんは'+(result==='black'?'黒':'白')+'でした。'});
  }
}

export function finishExamplePhase(room, send) {
  const phase=room.phase;
  if(phase==='lobby') return send(room.host,'start');
  if(phase==='night') fillNight(room,send);
  if(phase==='day') fillReports(room,send);
  if(phase==='appeal' || phase==='defense') {
    if(!room.chat.some(m=>m.day===room.day && m.from!=null) && room.appealQueue.length)
      send(room.appealQueue[0],'say',{text:'おはようございます。今日は占いの結果を話します。'});
    while(room.phase===phase) send(room.host,'nextSpeaker');
    return;
  }
  if(phase==='vote'){
    const turn=room.turn;
    for(const p of room.players){
      if(room.turn!==turn) return;
      if(room.choices.has(p.id)) continue;
      const candidates=view(room,p).targets;
      const example=room.runoff.length?[6,6,6,5,6,5,6]:room.day===1?[6,6,5,5,6,5,2]:[5,5,5,5,1,5,5];
      const target=candidates.includes(example[p.id-1])?example[p.id-1]:candidates[0];
      if(target!==undefined) send(p.id,'choose',{target});
    }
    if(room.turn!==turn) return;
  }
  send(room.host,'cut');
}
