"use client";

import { useEffect, useRef, useState } from "react";
import { speechToText } from "@/lib/api";
import { recordVoice, type Recording } from "@/lib/recordVoice";

// The server takes two minutes at most (autofill.MaxVoiceBytes).
const maxSeconds = 120;

/**
 * VoiceButton records one spoken note and gives back its text, so it is read and corrected before anything uses it.
 * english turns any language into English, for a box customers read.
 */
export function VoiceButton({ english = false, disabled = false, onText, onActive }: {
  english?: boolean;
  disabled?: boolean;
  onText: (text: string) => void;
  /** onActive says when a note is being spoken or written down, so the page can wait for its text. */
  onActive?: (active: boolean) => void;
}) {
  const [state, setState] = useState<"off" | "starting" | "recording" | "writing">("off");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const recording = useRef<Recording | null>(null);
  const gone = useRef(false);

  // Leaving the page must turn the microphone off.
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; recording.current?.cancel(); };
  }, []);

  // The clock runs only while recording, and stops the note at the limit instead of losing it.
  useEffect(() => {
    if (state !== "recording") return;
    const timer = setInterval(() => setSeconds((now) => now + 1), 1000);
    return () => clearInterval(timer);
  }, [state]);
  useEffect(() => {
    if (state === "recording" && seconds >= maxSeconds) void stop();
  });

  /** start asks for the microphone and begins. */
  async function start() {
    setError("");
    setSeconds(0);
    setState("starting");
    onActive?.(true);
    try {
      const started = await recordVoice();
      if (gone.current) return started.cancel();
      recording.current = started;
      setState("recording");
    } catch (err) {
      finish(err instanceof Error ? err.message : "The microphone did not start.");
    }
  }

  /** stop sends the recording and hands over its text. */
  async function stop() {
    const current = recording.current;
    if (!current) return;
    recording.current = null;
    setState("writing");
    try {
      const file = await current.stop();
      const text = file ? (await speechToText(file, english)).text : "";
      if (text) onText(text);
      finish(text ? "" : "I heard nothing. Check the microphone and try again.");
    } catch (err) {
      finish(err instanceof Error ? err.message : "The recording could not be read.");
    }
  }

  /** finish makes the button ready again and shows what went wrong, if anything. */
  function finish(problem: string) {
    setError(problem);
    setState("off");
    onActive?.(false);
  }

  const on = state === "recording";
  return (
    <span className="flex flex-wrap items-center gap-3 text-sm">
      <button type="button" disabled={disabled || state === "starting" || state === "writing"} onClick={() => void (on ? stop() : start())}
        className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 font-bold disabled:opacity-50 ${on ? "border-red-700 text-red-700" : ""}`}>
        {on ? <span aria-hidden className="size-3 animate-pulse rounded-full bg-red-600 motion-reduce:animate-none" /> : (
          <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
        )}
        {on ? "Stop" : state === "writing" ? "Writing your words…" : "Speak"}
      </button>
      {on ? <span className="tabular-nums">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} of 2:00</span> : null}
      {error ? <span role="alert" className="font-bold text-red-700">{error}</span> : null}
    </span>
  );
}
