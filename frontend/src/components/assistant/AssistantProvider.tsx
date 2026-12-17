"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { fetchProduct, searchAssistantFrames, startAssistantSession } from "@/lib/api";
import { startLiveSession, type ToolRunner } from "@/lib/assistant/liveSession";
import { useNavigator } from "@/lib/assistant/useNavigator";

export type AssistantMode = "closed" | "voice" | "chat";
export type AssistantMood = "idle" | "listening" | "talking";
export type ChatLine = { from: "customer" | "assistant"; text: string };

type AssistantState = {
  mode: AssistantMode;
  mood: AssistantMood;
  /** status is the voice bar's text: connecting, listening, or a problem the customer can act on. */
  status: string;
  lines: ChatLine[];
  startVoice: () => void;
  openChat: () => void;
  close: () => void;
  sendText: (text: string) => void;
};

const GREETING: ChatLine = { from: "assistant", text: "Hi! I'm the Bongkey assistant. Ask me about frames, lenses or your order." };
// shortcut: canned typed reply; typed chat joins the live session in a later step.
const NOT_CONNECTED = "Thanks! I can't answer typed messages yet. Tap the voice button to talk, or message us on WhatsApp.";
const NOT_READY = { status: "error", message: "This is not ready yet. Help with finding and opening frames, and offer WhatsApp for the rest." };

const AssistantContext = createContext<AssistantState | null>(null);

/** useAssistant reads the one shared assistant; the hero and the floating pill both show it. */
export function useAssistant() {
  const state = useContext(AssistantContext);
  if (!state) throw new Error("useAssistant needs AssistantProvider");
  return state;
}

/** AssistantProvider owns the voice conversation for the whole site, so it keeps talking while pages change. */
export function AssistantProvider({ children }: { children: ReactNode }) {
  const { openPage } = useNavigator();
  const [mode, setMode] = useState<AssistantMode>("closed");
  const [speaking, setSpeaking] = useState(false);
  const [status, setStatus] = useState("");
  const [lines, setLines] = useState<ChatLine[]>([GREETING]);
  // The mic, the live session's stop(), and the mode an in-flight start must still find when it resumes.
  const mic = useRef<MediaStream | null>(null);
  const stopLive = useRef<(() => void) | null>(null);
  const modeRef = useRef<AssistantMode>("closed");

  /** runTool answers Gemini's tool calls. It is read through a ref so a long conversation always uses the current page. */
  const runTool: ToolRunner = async (name, args) => {
    if (name === "open_page") return { ...(await openPage({ page: String(args.page ?? ""), slug: args.slug as string | undefined })) };
    if (name === "search_frames") return { status: "ok", result: await searchAssistantFrames(args) };
    if (name === "get_frame_details") {
      try {
        return { status: "ok", frame: await fetchProduct(String(args.slug ?? "")) };
      } catch (error) {
        if ((error as { status?: number }).status === 404) return { status: "not_found" };
        throw error;
      }
    }
    return NOT_READY;
  };
  const toolRef = useRef(runTool);
  toolRef.current = runTool;

  /** endVoice frees the mic and the session; safe to call twice. */
  function endVoice() {
    const stop = stopLive.current;
    stopLive.current = null;
    stop?.();
    mic.current?.getTracks().forEach((track) => track.stop());
    mic.current = null;
    setSpeaking(false);
  }

  // Closing the tab or a hot reload must not leave the mic recording.
  useEffect(() => endVoice, []);

  /** go switches mode; leaving voice ends the conversation. */
  function go(next: AssistantMode) {
    if (next !== "voice") endVoice();
    modeRef.current = next;
    setMode(next);
  }

  /** startVoice asks for the mic, gets a token from our server and opens the conversation. Each await checks that the
   * customer did not stop meanwhile, so a late answer never turns the mic back on. */
  async function startVoice() {
    go("voice");
    setStatus("Connecting…");
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("Voice doesn't work in this browser. You can type instead.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setStatus("Your mic is off. Allow it in the browser, or type instead.");
      return;
    }
    if (modeRef.current !== "voice") return stream.getTracks().forEach((track) => track.stop());
    mic.current = stream;
    try {
      const { token } = await startAssistantSession();
      if (modeRef.current !== "voice") return endVoice();
      stopLive.current = await startLiveSession(token, stream, (name, args) => toolRef.current(name, args), {
        onSpeaking: setSpeaking,
        onEnd: (reason) => {
          stopLive.current = null;
          endVoice();
          if (modeRef.current === "voice") {
            if (reason) setStatus(reason);
            else go("closed");
          }
        },
      });
      if (modeRef.current === "voice") setStatus("Listening…");
    } catch (error) {
      endVoice();
      setStatus(error instanceof Error ? error.message : "Could not start the assistant. Please try again.");
    }
  }

  /** sendText adds a typed message and the assistant's reply to the chat. */
  function sendText(text: string) {
    setLines((current) => [...current, { from: "customer", text }, { from: "assistant", text: NOT_CONNECTED }]);
  }

  const mood: AssistantMood = mode === "closed" ? "idle" : speaking ? "talking" : "listening";
  const value: AssistantState = {
    mode, mood, status, lines, sendText,
    startVoice: () => void startVoice(),
    openChat: () => go("chat"),
    close: () => go("closed"),
  };
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}
