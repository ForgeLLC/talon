import { pauseFrames, type Voice } from "./voice";
function wave(frames: Float32Array[]) {
  const n = frames.length * 512;
  const bytes = new Uint8Array(44 + n * 2),
    view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) =>
    bytes.set(new TextEncoder().encode(text), offset);
  ascii(0, "RIFF");
  ascii(8, "WAVEfmt ");
  ascii(36, "data");
  for (const [offset, value] of [
    [4, 36 + n * 2],
    [16, 16],
    [24, 16000],
    [28, 32000],
    [40, n * 2],
  ])
    view.setUint32(offset, value, true);
  for (const [offset, value] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    view.setUint16(offset, value, true);
  let offset = 44;
  for (const frame of frames)
    for (const value of frame) {
      view.setInt16(offset, Math.max(-1, Math.min(1, value)) * 32767, true);
      offset += 2;
    }
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192)
    raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}
interface Listener {
  segment: (wav: string, quietMs: number) => void;
  meter: (level: number) => void;
  lost: () => void;
  playing: () => boolean;
  audioGraph: (context: AudioContext | null) => void;
  echo: (frame: Float32Array) => boolean;
  interrupt: () => void;
  preview: (audio: string) => void;
  options: Voice;
  dropped: () => void;
}
export async function listen({
  segment,
  meter,
  lost,
  playing,
  audioGraph,
  echo,
  interrupt,
  preview,
  options,
  dropped,
}: Listener) {
  const mic = options[options.profile];
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: mic.device ? { exact: mic.device } : undefined,
      channelCount: 1,
      autoGainControl: true,
      noiseSuppression: true,
      echoCancellation: true,
    },
  });
  let ctx: AudioContext | undefined,
    node: AudioWorkletNode | undefined,
    closed = false;
  let frames: Float32Array[] = [],
    voice = 0,
    quiet = 0,
    noise = mic.threshold / 3,
    longest = 0,
    barge = 0;
  function stop() {
    if (closed) return;
    closed = true;
    node?.disconnect();
    node?.port.close();
    stream.getTracks().forEach((t) => t.stop());
    audioGraph(null);
    void ctx?.close();
    frames = [];
  }
  try {
    ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.audioWorklet.addModule(
      new URL("listen.js", document.baseURI).href,
    );
    await ctx.resume();
    audioGraph(ctx);
    node = new AudioWorkletNode(ctx, "speech-frames");
    ctx.createMediaStreamSource(stream).connect(node);
    node.connect(ctx.destination);
    const abort = () => {
      if (!closed) {
        stop();
        lost();
      }
    };
    stream.getAudioTracks()[0].onended = abort;
    stream.getAudioTracks()[0].onmute = () => {
      if (!closed) {
        dropped();
        frames = [];
        voice = quiet = 0;
        preview("");
      }
    };
    node.onprocessorerror = abort;
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      if (closed) return;
      let energy = 0;
      for (const sample of data) energy += sample * sample;
      const rms = Math.sqrt(energy / data.length);
      meter(Math.min(1, rms * 14));
      const threshold = Math.max(mic.threshold, noise * 3);
      const voiced = rms > threshold;
      if (playing() && voiced && echo(data)) {
        barge = voice = quiet = 0;
        frames = [];
        return;
      }
      frames.push(data);
      if (playing()) {
        barge =
          options.interrupt && rms > Math.max(0.019, threshold * 1.6)
            ? barge + 1
            : 0;
        if (barge < 4) {
          if (frames.length > 12) frames.shift();
          voice = quiet = 0;
          return;
        }
        interrupt();
        voice = barge - 1;
      }
      barge = 0;
      if (voiced) {
        if (voice > 5) longest = Math.max(longest, quiet);
        voice++;
        quiet = 0;
      } else if (!voice) {
        noise = noise * 0.94 + 0.06 * rms;
        if (frames.length > 13) frames.shift();
      } else quiet++;
      if (
        options.partial &&
        voice >= 8 &&
        frames.length % 40 === 0 &&
        quiet < 5
      )
        preview(wave(frames));
      if (
        quiet >= pauseFrames(options.pause, longest) ||
        frames.length >= 625
      ) {
        if (voice >= 6) segment(wave(frames), quiet * 32);
        preview("");
        longest = Math.floor(longest * 0.8);
        frames = [];
        voice = quiet = 0;
      }
    };
    return Object.assign(stop, {
      finish() {
        if (!closed && voice >= 3) segment(wave(frames), quiet * 32);
        stop();
      },
    });
  } catch (e) {
    stop();
    throw e;
  }
}
