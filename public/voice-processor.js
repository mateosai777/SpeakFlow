/**
 * AudioWorklet source for SpeakFlow voice capture.
 *
 * Runs on the audio thread instead of the UI thread (ScriptProcessorNode ran the
 * whole VAD pipeline on the main thread, which caused dropped frames and jank on
 * Android). It only forwards 4096-sample copies; VAD still lives in
 * voiceCapture.ts so both paths share identical logic.
 */
class VoiceProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frameSize = 4096;
    this.buffer = new Float32Array(this.frameSize);
    this.offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;

    const channel = input[0];
    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.offset++] = channel[i];
      if (this.offset === this.frameSize) {
        const frame = this.buffer;
        this.port.postMessage({ frame, sampleRate: sampleRate }, [frame.buffer]);
        this.buffer = new Float32Array(this.frameSize);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('speakflow-voice-processor', VoiceProcessor);
