export async function record(
  done: (wav: string) => void,
  fail: () => void,
  level?: (value: number) => void,
  deviceId?: string,
) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      noiseSuppression: true,
      channelCount: 1,
      echoCancellation: true,
    },
  });
  let context: AudioContext | undefined,
    raf = 0;
  const close = () => {
    cancelAnimationFrame(raf);
    void context?.close();
    context = undefined;
    stream.getTracks().forEach((t) => t.stop());
  };
  try {
    if (level) {
      context = new AudioContext();
      const meter = context.createAnalyser();
      meter.fftSize = 512;
      context.createMediaStreamSource(stream).connect(meter);
      const data = new Float32Array(meter.fftSize);
      const frame = () => {
        meter.getFloatTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += v * v;
        level(Math.min(1, Math.sqrt(sum / data.length) * 12));
        raf = requestAnimationFrame(frame);
      };
      frame();
    }
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      close();
      try {
        const ctx = new OfflineAudioContext(1, 1, 16000);
        const pcm = (
          await ctx.decodeAudioData(await new Blob(chunks).arrayBuffer())
        ).getChannelData(0);
        const n = Math.min(pcm.length, 16000 * 45);
        const buf = new ArrayBuffer(44 + 2 * n),
          v = new DataView(buf);
        for (const [s, offset] of [
          ["RIFF", 0],
          ["WAVEfmt ", 8],
          ["data", 36],
        ] as const)
          for (let i = 0; i < s.length; i++)
            v.setUint8(offset + i, s.charCodeAt(i));
        for (const [o, val] of [
          [4, 36 + 2 * n],
          [16, 16],
          [24, 16000],
          [28, 32000],
          [40, n * 2],
        ])
          v.setUint32(o, val, true);
        for (const [o, val] of [
          [20, 1],
          [22, 1],
          [32, 2],
          [34, 16],
        ])
          v.setUint16(o, val, true);
        for (let i = 0; i < n; i++)
          v.setInt16(
            44 + i * 2,
            Math.max(-1, Math.min(1, pcm[i])) * 32767,
            true,
          );
        let raw = "";
        for (let i = 0; i < buf.byteLength; i += 8192)
          raw += String.fromCharCode(...new Uint8Array(buf.slice(i, i + 8192)));
        done(btoa(raw));
      } catch {
        fail();
      }
    };
    recorder.start();
    const timer = setTimeout(() => stop(), 45000);
    function stop() {
      clearTimeout(timer);
      if (recorder.state !== "inactive") recorder.stop();
      close();
    }
    return stop;
  } catch (e) {
    close();
    throw e;
  }
}
