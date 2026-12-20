export function checkAudio(audio: Buffer) {
  if (
    audio.length <= 44 ||
    audio.length > 1440044 ||
    audio.length % 2 ||
    audio.toString("latin1", 0, 4) !== "RIFF" ||
    audio.toString("latin1", 8, 16) !== "WAVEfmt " ||
    audio.toString("latin1", 36, 40) !== "data" ||
    audio.readUInt32LE(4) !== audio.length - 8 ||
    audio.readUInt32LE(16) !== 16 ||
    audio.readUInt16LE(20) !== 1 ||
    audio.readUInt16LE(22) !== 1 ||
    audio.readUInt32LE(24) !== 16000 ||
    audio.readUInt32LE(28) !== 32000 ||
    audio.readUInt16LE(32) !== 2 ||
    audio.readUInt16LE(34) !== 16 ||
    audio.readUInt32LE(40) !== audio.length - 44
  )
    throw Error("audio");
}
