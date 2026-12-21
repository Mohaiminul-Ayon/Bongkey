"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { preconnect } from "react-dom";
import { fetchAssistantStatus, startAssistantSession } from "@/lib/api";
import { PageBridge, type CheckoutControl, type LensControl } from "@/lib/assistant/pageBridge";
import { startLiveSession } from "@/lib/assistant/liveSession";
import { useShopTools } from "@/lib/assistant/useShopTools";

export type AssistantMode = "closed" | "voice" | "chat";
export type AssistantMood = "idle" | "listening" | "talking";
export type ChatLine = { from: "customer" | "assistant"; text: string };

type AssistantState = {
  /** available is false until the server says the owner has the voice helper switched on. */
  available: boolean;
  mode: AssistantMode;
  mood: AssistantMood;
  /** live is true while the call is open and the mic is on. */
  live: boolean;
  /** status is the voice bar's text: connecting, listening, or a problem the customer can act on. After a call it says
   * for a few seconds why the call ended. */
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

const AssistantContext = createContext<AssistantState | null>(null);

/** useAssistant reads the one shared assistant; the floating girl and the home page both use it. */
export function useAssistant() {
  const state = useContext(AssistantContext);
  if (!state) throw new Error("useAssistant needs AssistantProvider");
  return state;
}

/** AssistantProvider owns the voice conversation for the whole site, so it keeps talking while pages change. */
export function AssistantProvider({ children }: { children: ReactNode }) {
  const [available, setAvailable] = useState(false);
  useEffect(() => { fetchAssistantStatus().then((status) => setAvailable(status.enabled)).catch(() => undefined); }, []);
  const [mode, setMode] = useState<AssistantMode>("closed");
  const [speaking, setSpeaking] = useState(false);
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState("");
  const [lines, setLines] = useState<ChatLine[]>([GREETING]);
  // The mic, the live session's stop(), and the mode an in-flight start must still find when it resumes.
  const mic = useRef<MediaStream | null>(null);
  const live = useRef<{ stop: () => void; note: (text: string) => void } | null>(null);
  // The open lens panel and the checkout form register themselves here, so tools can act on them and their events
  // reach the conversation.
  const lensControl = useRef<LensControl | null>(null);
  const checkoutControl = useRef<CheckoutControl | null>(null);
  const bridge = useRef({ lens: lensControl, checkout: checkoutControl, notify: (text: string) => live.current?.note(text) }).current;
  const modeRef = useRef<AssistantMode>("closed");
  // The greeting is recorded in the assistant's own voice, so it plays the moment she is tapped while the live call
  // connects behind it (two to three seconds); the call itself would only greet after connecting.
  const greeting = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const audio = new Audio("/assistant/greeting.mp3");
    audio.preload = "auto";
    audio.onplaying = () => setSpeaking(true);
    audio.onended = () => setSpeaking(false);
    greeting.current = audio;
  }, []);

  // Read through a ref, so a long conversation always acts on the current page, bag and wishlist.
  const shop = useShopTools(bridge);
  const router = useRouter();
  const toolRef = useRef(shop);
  toolRef.current = shop;
  // Development only: lets the tool check script run every assistant tool from the browser console without a voice.
  if (process.env.NODE_ENV === "development" && typeof window !== "undefined") {
    (window as unknown as { __assistantTool?: unknown }).__assistantTool = (name: string, args: Record<string, unknown> = {}) => toolRef.current.run(name, args);
    // Plays the assistant's words, as the transcript streams them, so the check can test that the screen follows them.
    (window as unknown as { __assistantSays?: unknown }).__assistantSays = (text: string, endTurn = false) => (endTurn ? toolRef.current.turnEnd() : toolRef.current.said(text));
  }

  /** endVoice frees the mic and the session; safe to call twice. */
  function endVoice() {
    const session = live.current;
    live.current = null;
    session?.stop();
    mic.current?.getTracks().forEach((track) => track.stop());
    mic.current = null;
    greeting.current?.pause();
    setSpeaking(false);
    setConnected(false);
    document.documentElement.style.removeProperty("--voice");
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
    // Opens the connection to the voice service while our server makes the token, so the call starts sooner. Only on a
    // tap, never on page load: visitors who don't talk to the assistant never contact the voice service.
    preconnect("https://generativelanguage.googleapis.com");
    const hello = greeting.current;
    if (hello) {
      hello.currentTime = 0;
      void hello.play().catch(() => undefined);
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("Voice doesn't work in this browser. You can type instead.");
      return;
    }
    // The token request runs while the browser asks for the mic, so the customer waits for the slower of the two,
    // not both. A refused mic wastes one token, which expires unused within a minute.
    const session = startAssistantSession();
    session.catch(() => undefined);
    // Load the shop page's code now, so the first page the assistant opens appears without a pause.
    router.prefetch("/products");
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
      const { token } = await session;
      if (modeRef.current !== "voice") return endVoice();
      live.current = await startLiveSession(token, stream, (name, args) => toolRef.current.run(name, args), {
        onSpeaking: setSpeaking,
        onSaid: (text) => toolRef.current.said(text),
        onTurnEnd: () => toolRef.current.turnEnd(),
        canHear: () => greeting.current?.paused ?? true,
        onEnd: (reason) => {
          live.current = null;
          endVoice();
          if (modeRef.current !== "voice") return;
          go("closed");
          setStatus(reason);
          setTimeout(() => setStatus((current) => (current === reason ? "" : current)), 6000);
        },
        // A CSS variable, not state: it changes ten times a second and only the light around the girl and her lips use it.
        onLevel: (level) => document.documentElement.style.setProperty("--voice", level.toFixed(2)),
        onQuiet: (quiet) => setStatus(quiet ? "Still there? Ending soon…" : "Listening…"),
      });
      if (modeRef.current === "voice") {
        setConnected(true);
        setStatus("Listening…");
      }
    } catch (error) {
      endVoice();
      setStatus(error instanceof Error ? error.message : "Could not start the assistant. Please try again.");
    }
  }

  /** sendText adds a typed message and the assistant's reply to the chat. */
  function sendText(text: string) {
    setLines((current) => [...current, { from: "customer", text }, { from: "assistant", text: NOT_CONNECTED }]);
  }

  // Every drawing of the Bongkey girl moves her lips while this is set (see Girl).
  useEffect(() => { document.documentElement.toggleAttribute("data-assistant-talking", mode === "voice" && speaking); }, [mode, speaking]);

  const mood: AssistantMood = mode === "closed" ? "idle" : speaking ? "talking" : "listening";
  const value: AssistantState = {
    available, mode, mood, live: connected, status, lines, sendText,
    startVoice: () => void startVoice(),
    openChat: () => go("chat"),
    close: () => go("closed"),
  };
  return (
    <AssistantContext.Provider value={value}>
      <PageBridge.Provider value={bridge}>{children}</PageBridge.Provider>
    </AssistantContext.Provider>
  );
}
