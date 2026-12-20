class SpeechFrames extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(512);
    this.index = 0;
    this.active = true;
    this.port.onmessage = () => {
      this.active = false;
    };
  }
  process(inputs) {
    if (!this.active) return false;
    const samples = inputs[0][0];
    if (samples)
      for (const sample of samples) {
        this.block[this.index++] = sample;
        if (this.index === 512) {
          this.port.postMessage(this.block);
          this.index = 0;
        }
      }
    return true;
  }
}
registerProcessor("speech-frames", SpeechFrames);
