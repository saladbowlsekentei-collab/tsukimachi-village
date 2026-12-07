// The worker accepts only PCM captured by this tab's active microphone.
// Each microphone session owns a recognizer, so delayed words can never move to another audience.
export class LocalCaptions {
  constructor(onChange,onError) {
    this.onChange=onChange;this.onError=onError;
    this.sessions=new Map();this.status='off';
  }
  enable() {
    if(this.worker)return;
    try {
      const worker=new Worker('/speech/worker.js',{type:'module'});
      this.worker=worker;this.status='loading';this.onChange();
      worker.onmessage=({data})=>{
        if(this.worker!==worker || !data)return;
        if(data.event==='load' && data.result){this.status='ready';this.onChange();return;}
        if(data.event==='error' || data.event==='load'){this.fail();return;}
        const session=this.sessions.get(data.recognizerId);
        if(!session || !['result','partialresult'].includes(data.event))return;
        session.pending--;
        const words=data.result?.text?.trim().replace(/([^\x00-\x7f]) +(?=[^\x00-\x7f])/g,'$1');
        if(data.event==='result' && words)session.deliver(words);
        if(session.closed && !session.pending)this.sessions.delete(data.recognizerId);
      };
      worker.onerror=()=>{if(this.worker===worker)this.fail();};
      worker.postMessage({action:'set',key:'logLevel',value:-2});
      worker.postMessage({action:'load',modelUrl:'/speech/ja-0.22.tar.gz',wasmUrl:'/speech/vosk.wasm'});
    } catch {this.fail();}
  }
  fail(){
    this.disable();
    this.onError('日本語の文字起こしを開始できません。空き容量と接続を確認してオンにし直してください。');
  }
  begin(deliver){
    if(this.status!=='ready')return;
    const id=crypto.randomUUID();
    this.active={id,deliver,pending:0,closed:false};
    this.sessions.set(id,this.active);
    this.worker.postMessage({action:'create',recognizerId:id,sampleRate:16000});
  }
  feed(samples){
    const session=this.active;
    if(!session)return;
    if(session.pending>=100){this.fail();return;}
    const data=Float32Array.from(samples);
    session.pending++;
    this.worker.postMessage({action:'audioChunk',recognizerId:session.id,sampleRate:16000,data},[data.buffer]);
  }
  end(){
    if(!this.active)return;
    const session=this.active;this.active=null;
    session.closed=true;session.pending++;
    this.worker.postMessage({action:'remove',recognizerId:session.id});
  }
  discard(){
    this.end();
    this.sessions.clear();
  }
  disable(){
    this.worker?.terminate();this.worker=null;this.active=null;
    this.sessions.clear();this.status='off';this.onChange();
  }
}
