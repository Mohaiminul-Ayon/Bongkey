import { floatToPcm16 } from "@/lib/assistant/liveSession";

// The sample rate speech models work at; more would only make the upload larger.
const RATE = 16000;
// Below this peak level the microphone picked up no voice.
const SILENCE = 0.01;

export type Recording = {
  /** stop ends the recording and returns it as a WAV file, or null when nobody spoke. */
  stop: () => Promise<File | null>;
  /** cancel turns the microphone off and throws the recording away. */
  cancel: () => void;
};

/** recordVoice turns the microphone on. The error it throws is written for staff. */
export async function recordVoice(): Promise<Recording> {
  if (!navigator.mediaDevices) throw new Error("This browser cannot use the microphone here. Please type instead.");
  const mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((err: DOMException) => {
    throw new Error(err.name === "NotFoundError" ? "No microphone was found. Please type instead." : "The microphone is blocked. Allow it in the browser, or type instead.");
  });
  const recorder = new MediaRecorder(mic);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => chunks.push(event.data);
  const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start();

  /** end stops the recorder and frees the microphone, so the browser's red dot goes away. */
  function end() {
    if (recorder.state !== "inactive") recorder.stop();
    mic.getTracks().forEach((track) => track.stop());
  }
  return {
    cancel: end,
    async stop() {
      end();
      await stopped;
      const data = await new Blob(chunks).arrayBuffer();
      if (!data.byteLength) return null;
      // Browsers record different formats, so every one is decoded and sent as the same plain WAV.
      const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data).catch(() => null);
      // A tap too short to hold any sound cannot be decoded; that is silence too.
      const samples = audio?.getChannelData(0);
      return samples?.some((sample) => Math.abs(sample) > SILENCE) ? toWav(samples) : null;
    },
  };
}

/** toWav puts the 44-byte WAV header before 16-bit mono samples. */
function toWav(samples: Float32Array) {
  const pcm = floatToPcm16(samples);
  const header = new DataView(new ArrayBuffer(44));
  const text = (at: number, value: string) => [...value].forEach((letter, i) => header.setUint8(at + i, letter.charCodeAt(0)));
  text(0, "RIFF");
  header.setUint32(4, 36 + pcm.length, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true); // length of the format block
  header.setUint16(20, 1, true); // plain PCM
  header.setUint16(22, 1, true); // one channel
  header.setUint32(24, RATE, true);
  header.setUint32(28, RATE * 2, true); // bytes per second
  header.setUint16(32, 2, true); // bytes per sample
  header.setUint16(34, 16, true); // bits per sample
  text(36, "data");
  header.setUint32(40, pcm.length, true);
  return new File([header.buffer, pcm], "note.wav", { type: "audio/wav" });
}
