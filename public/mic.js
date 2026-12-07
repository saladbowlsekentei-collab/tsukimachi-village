class VoiceCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.turn = options.processorOptions.turn;
    this.port.onmessage = e => {
      this.turn = e.data;
      this.position = this.phase = this.sum = this.count = 0;
    };
    this.block = new Int16Array(640);
    this.position = 0;
    this.phase = 0;
    this.sum = 0;
    this.count = 0;
  }
  process(inputs) {
    for (const sample of inputs[0][0] || []) {
      this.sum += sample;
      this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      const value = Math.max(-1, Math.min(1, this.sum / this.count));
      this.sum = 0; this.count = 0;
      this.block[this.position++] = Math.round(value * 32767);
      if (this.position === this.block.length) {
        const voiced = this.block.some(sample => sample !== 0);
        this.port.postMessage({turn:this.turn, time:currentTime, samples:this.block, voiced}, [this.block.buffer]);
        this.block = new Int16Array(640);
        this.position = 0;
      }
    }
    return true;
  }
}
registerProcessor('voice-capture', VoiceCapture);
