export class Voice {
  constructor(onFrame, onSpeak, onChange) {
    this.onFrame = onFrame;
    this.onSpeak = onSpeak;
    this.onChange = onChange;
    this.next = new Map();
    this.playing = new Set();
    this.playbackMuted = false;
    this.generation = 0;
  }
  async listen() {
    if (!this.context || this.context.state === 'closed') {
      this.flush();
      this.context = new AudioContext();
      this.worklet = null;
      this.context.onstatechange = this.onChange;
    }
    if (this.context.state !== 'running') await this.context.resume();
  }
  async enable() {
    const generation = ++this.generation;
    await this.listen();
    if (generation !== this.generation) return;
    if (!navigator.mediaDevices?.getUserMedia || !this.context.audioWorklet) throw Error('このブラウザではマイクが使えません。');
    this.worklet ??= this.context.audioWorklet.addModule('/mic.js').catch(e => { this.worklet = null; throw e; });
    await this.worklet;
    if (generation !== this.generation) return;
    const stream = await navigator.mediaDevices.getUserMedia({audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false});
    if (generation !== this.generation) { stream.getTracks().forEach(t => t.stop()); return; }
    this.stream = stream;
    try {
      this.source = this.context.createMediaStreamSource(stream);
      this.node = new AudioWorkletNode(this.context, 'voice-capture', {numberOfOutputs: 0, processorOptions: {turn:this.turn}});
      this.node.port.onmessage = e => {
        if (generation === this.generation && this.context.currentTime - e.data.time < 0.25) this.onFrame(e.data.samples, e.data.turn, e.data.voiced);
      };
      this.source.connect(this.node);
      stream.getAudioTracks()[0].onended = () => {
        if (generation === this.generation) { this.disable(); this.onChange(); }
      };
    } catch (error) { this.disable(); throw error; }
    this.setAllowed(this.allowed);
  }
  setAllowed(yes) {
    this.allowed = yes;
    this.stream?.getAudioTracks().forEach(t => { t.enabled = !!yes; });
  }
  setTurn(turn) {
    if (turn !== this.turn) this.node?.port.postMessage(turn);
    this.turn = turn;
  }
  disable() {
    this.generation++;
    this.stream?.getTracks().forEach(t => t.stop());
    this.source?.disconnect(); this.node?.disconnect(); this.node?.port.close();
    this.stream = this.source = this.node = null;
  }
  flush() {
    for (const src of this.playing) { try { src.stop(); } catch {} }
    this.playing.clear(); this.next.clear();
  }
  setPlaybackMuted(muted) {
    this.playbackMuted = muted;
    if (muted) this.flush();
  }
  receive(id,pcm) {
    const ctx = this.context;
    if (this.playbackMuted) { this.onSpeak(id); return; }
    if (ctx?.state !== 'running') return;
    const start = Math.max(ctx.currentTime + 0.015, this.next.get(id) || 0);
    if (start > ctx.currentTime + 0.22) return;
    const buf = ctx.createBuffer(1,640,16000), samples = buf.getChannelData(0);
    for (let i=0; i<640; i++) samples[i] = pcm.getInt16(i*2,true) / 32768;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(ctx.destination);
    src.onended = () => { this.playing.delete(src); src.disconnect(); };
    this.playing.add(src); src.start(start); this.next.set(id, start + buf.duration);
    this.onSpeak(id);
  }
}
