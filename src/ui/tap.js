// Passes the microphone on in pieces of 50 milliseconds.
registerProcessor('tap', class extends AudioWorkletProcessor {
  piece = new Float32Array(800);
  filled = 0;

  process([[samples]]) {
    for (let from = 0; samples && from < samples.length;) {
      const some = samples.subarray(from, from + this.piece.length - this.filled);
      this.piece.set(some, this.filled);
      this.filled += some.length;
      from += some.length;
      if (this.filled === this.piece.length) {
        this.port.postMessage(this.piece);
        this.filled = 0;
      }
    }
    return true;
  }
});
