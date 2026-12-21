// Browser side of one Gemini Live voice conversation: the mic goes up as 16 kHz PCM, the reply comes back as
// 24 kHz PCM and plays in order, and tool calls are answered by the shop page. The server locked the model,
// instructions and tools inside the single-use token, so nothing the browser sends here can change them.

import { saysGoodbye } from "./goodbye";
import { replyLanguage, type ReplyLanguage } from "./replyLanguage";

export type ToolRunner = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

export type LiveEvents = {
  /** onSpeaking reports whether the assistant's voice is playing, so the face can move its mouth. */
  onSpeaking: (speaking: boolean) => void;
  /** onEnd reports that the conversation is over; reason is safe to show the customer. */
  onEnd: (reason: string) => void;
  /** onSaid streams the text of what the assistant is saying; onTurnEnd marks the end of each answer. */
  onSaid?: (text: string) => void;
  onTurnEnd?: () => void;
  /** canHear is false while the page plays its own greeting, so the mic never sends the greeting back to her. */
  canHear?: () => boolean;
  /** onLevel streams how loud the voice is right now, 0 to 1: the customer's, or the assistant's while she speaks. */
  onLevel?: (level: number) => void;
  /** onQuiet(true) warns that the call is about to end because nobody is speaking; false means someone spoke again. */
  onQuiet?: (quiet: boolean) => void;
};

// Ephemeral tokens only work with the constrained endpoint. Google's protocol puts the token in the URL; it is
// single-use and expires in a minute if unused, so it is worthless once the socket opens.
const LIVE_URL = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
// Matches the server's locked model; the token ignores it, but the first message must still name one.
const MODEL = "models/gemini-4-live";
// The shop caps a conversation at 5 minutes and ends it when the customer is quiet for 15 seconds (owner rule), so a
// forgotten tab does not keep paying. The last 5 seconds show a warning.
const MAX_TALK_MS = 5 * 60_000;
const QUIET_MS = 15_000;
const QUIET_WARNING_MS = 10_000;
// After a goodbye the call closes when her last words have played; this is the limit if she says nothing more.
const GOODBYE_MS = 4_000;
// Mic loudness (RMS) that counts as someone speaking.
const SPEECH_LEVEL = 0.02;
const GOODBYE = "Call ended. Talk to you soon!";
// About 100 ms of 16 kHz audio per message: small enough to feel live, large enough not to flood the socket.
const CHUNK_SAMPLES = 1600;

// The worklet copies each mic frame out of the audio thread; conversion happens on the page.
const CAPTURE_WORKLET = `class Capture extends AudioWorkletProcessor {
  process(inputs) { const channel = inputs[0] && inputs[0][0]; if (channel) this.port.postMessage(channel.slice(0)); return true; }
}
registerProcessor("capture", Capture);`;

/** toBase64 encodes bytes for a JSON message, in slices so a long buffer does not overflow the call stack. */
function toBase64(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** floatToPcm16 turns Web Audio samples (-1..1) into the 16-bit PCM Gemini expects. */
export function floatToPcm16(samples: Float32Array) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-1, Math.min(1, samples[i])) * 0x7fff;
  return new Uint8Array(pcm.buffer);
}

/** loudness is the RMS of some samples: 0 is silence, normal speech is around 0.05 to 0.2. */
function loudness(samples: Float32Array) {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

/** pcm16ToFloat decodes a base64 16-bit PCM reply into Web Audio samples. */
function pcm16ToFloat(base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
  return Float32Array.from(pcm, (value) => value / 0x8000);
}

/** startLiveSession opens the conversation and returns stop(), which ends it and frees both audio contexts, and
 * note(), which tells the assistant about something the customer did on the page. The caller owns the mic stream. */
export async function startLiveSession(token: string, mic: MediaStream, runTool: ToolRunner, events: LiveEvents) {
  const input = new AudioContext({ sampleRate: 16000 });
  const output = new AudioContext({ sampleRate: 24000 });
  // Created after awaits, so the browser may start them paused; the tap that got here allows resuming.
  void input.resume();
  void output.resume();
  const workletUrl = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: "text/javascript" }));
  await input.audioWorklet.addModule(workletUrl);
  URL.revokeObjectURL(workletUrl);

  const socket = new WebSocket(`${LIVE_URL}?access_token=${encodeURIComponent(token)}`);
  // Sources still playing or queued; cleared when the customer interrupts or the session ends.
  const playing = new Set<AudioBufferSourceNode>();
  let playhead = 0;
  let ready = false;
  let ended = false;
  let pending: Float32Array[] = [];
  let pendingLength = 0;
  // The quiet clock: when the customer, the assistant or a tool last did something, and when the mic last heard a voice.
  let activeAt = performance.now();
  let loudAt = 0;
  let toolsRunning = 0;
  let warned = false;
  // ending is set by a goodbye; the call closes once the goodbye answer is complete and has played.
  let ending = false;
  let turnDone = false;

  // Her voice passes through the meter, so the light in the logo can follow it.
  const meter = output.createAnalyser();
  meter.fftSize = 1024;
  meter.connect(output.destination);
  const meterSamples = new Float32Array(meter.fftSize);

  const capture = new AudioWorkletNode(input, "capture", { numberOfOutputs: 0 });
  input.createMediaStreamSource(mic).connect(capture);
  capture.port.onmessage = (event: MessageEvent<Float32Array>) => {
    if (!ready || socket.readyState !== WebSocket.OPEN || events.canHear?.() === false) return;
    pending.push(event.data);
    pendingLength += event.data.length;
    if (pendingLength < CHUNK_SAMPLES) return;
    const chunk = new Float32Array(pendingLength);
    let offset = 0;
    for (const part of pending) { chunk.set(part, offset); offset += part.length; }
    pending = [];
    pendingLength = 0;
    const level = loudness(chunk);
    if (level > SPEECH_LEVEL) loudAt = performance.now();
    if (playing.size) meter.getFloatTimeDomainData(meterSamples);
    events.onLevel?.(Math.min(1, (playing.size ? loudness(meterSamples) : level) * 6));
    socket.send(JSON.stringify({ realtimeInput: { audio: { data: toBase64(floatToPcm16(chunk)), mimeType: "audio/pcm;rate=16000" } } }));
  };

  const maxTimer = setTimeout(() => stop("The conversation reached its 5 minute limit."), MAX_TALK_MS);

  /** active restarts the quiet clock and takes back its warning. */
  function active() {
    activeAt = performance.now();
    if (warned) events.onQuiet?.((warned = false));
  }

  // Ends the call after 15 quiet seconds. Her own speech, a running tool and the greeting are not the customer's silence.
  const quietClock = setInterval(() => {
    if (playing.size || toolsRunning || events.canHear?.() === false) return active();
    const now = performance.now();
    const quiet = now - activeAt;
    if (ending) return quiet > GOODBYE_MS ? stop(GOODBYE) : undefined;
    // Someone is speaking but the transcript is not here yet. Background noise can hold the call only once this long.
    if (now - loudAt < 1500 && quiet < 2 * QUIET_MS) return;
    if (quiet > QUIET_MS) return stop(ready ? "Call ended, because it was quiet. Tap to talk again." : "Could not connect to the assistant. Please try again.");
    if (ready && !warned && quiet > QUIET_WARNING_MS) events.onQuiet?.((warned = true));
  }, 500);
  // She asks the customer to type their address or choose a file, so typing is not silence.
  document.addEventListener("input", active);

  /** closeAfterGoodbye ends the call once the goodbye answer is complete and her last words have played. */
  function closeAfterGoodbye() {
    if (ending && turnDone && !playing.size) stop(GOODBYE);
  }

  /** stop ends the conversation once; later calls (socket close after a manual stop) do nothing. */
  function stop(reason = "") {
    if (ended) return;
    ended = true;
    clearTimeout(maxTimer);
    clearInterval(quietClock);
    document.removeEventListener("input", active);
    capture.port.onmessage = null;
    silence();
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
    void input.close();
    void output.close();
    events.onEnd(reason);
  }

  /** silence cuts the assistant off mid-sentence, which is what the customer expects when they talk over it. */
  function silence() {
    for (const source of playing) source.stop();
    playing.clear();
    playhead = 0;
    events.onSpeaking(false);
  }

  /** play queues one reply chunk right after the previous one, so the voice has no gaps or overlaps. */
  function play(base64: string) {
    const samples = pcm16ToFloat(base64);
    if (!samples.length) return;
    const buffer = output.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(samples, 0);
    const source = output.createBufferSource();
    source.buffer = buffer;
    source.connect(meter);
    playhead = Math.max(playhead, output.currentTime);
    source.start(playhead);
    playhead += buffer.duration;
    playing.add(source);
    events.onSpeaking(true);
    source.onended = () => {
      playing.delete(source);
      if (playing.size) return;
      events.onSpeaking(false);
      active();
      closeAfterGoodbye();
    };
  }

  // What the customer said since the assistant last finished, and the language they last spoke in. Tool answers carry
  // that language, because the assistant speaks right after them and otherwise drifts on short replies like "ok".
  let heard = "";
  let language: ReplyLanguage | undefined;

  /** answerTools runs each requested tool on the page and sends all results back in one message. */
  async function answerTools(calls: { id: string; name: string; args?: Record<string, unknown> }[]) {
    language = replyLanguage(heard, language);
    toolsRunning++;
    const functionResponses = await Promise.all(calls.map(async (call) => {
      let response: Record<string, unknown>;
      try {
        if (call.name === "end_call") {
          ending = true;
          turnDone = false;
          response = { status: "ok", next: "Say one short goodbye line now. The call closes after it." };
        } else response = await runTool(call.name, call.args ?? {});
      } catch (error) {
        response = { status: "error", message: error instanceof Error ? error.message : "The tool failed." };
      }
      return { id: call.id, name: call.name, response: language ? { ...response, reply_in: language } : response };
    }));
    toolsRunning--;
    active();
    if (!ended && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ toolResponse: { functionResponses } }));
  }

  socket.onopen = () => socket.send(JSON.stringify({ setup: { model: MODEL } }));
  socket.onmessage = async (event) => {
    const message = JSON.parse(typeof event.data === "string" ? event.data : await (event.data as Blob).text());
    // The page already played the recorded greeting, so the assistant waits for the customer instead of greeting.
    if (message.setupComplete) {
      ready = true;
      active();
    }
    if (message.serverContent?.interrupted) {
      silence();
      // Talking over her goodbye ("wait, one more thing") keeps the call.
      ending = false;
    }
    if (message.serverContent?.outputTranscription?.text) events.onSaid?.(message.serverContent.outputTranscription.text);
    if (message.serverContent?.inputTranscription?.text) {
      heard += message.serverContent.inputTranscription.text;
      active();
    }
    if (message.serverContent?.turnComplete || message.serverContent?.interrupted) {
      language = replyLanguage(heard, language);
      if (saysGoodbye(heard)) ending = true;
      heard = "";
      turnDone = Boolean(message.serverContent.turnComplete);
      events.onTurnEnd?.();
      closeAfterGoodbye();
    }
    for (const part of message.serverContent?.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) play(part.inlineData.data);
    }
    if (message.toolCall?.functionCalls) void answerTools(message.toolCall.functionCalls);
    if (message.goAway) stop("The conversation time is over.");
  };
  socket.onerror = () => stop("The voice connection failed. Please try again.");
  socket.onclose = () => stop(ready ? "" : "Could not connect to the assistant. Please try again.");

  /** note sends a shop event as a short text turn; the instructions tell the assistant these are not the customer's words. */
  function note(text: string) {
    active();
    if (ready && !ended && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: `[Shop event] ${text}` }] }], turnComplete: true } }));
    }
  }

  return { stop: () => stop(), note };
}
