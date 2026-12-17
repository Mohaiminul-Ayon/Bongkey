"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import styles from "./AssistantPill.module.css";

type Line = { from: "customer" | "assistant"; text: string };
type Mode = "closed" | "voice" | "chat";

const GREETING: Line = { from: "assistant", text: "Hi! I'm the Bongkey assistant. Ask me about frames, lenses or your order." };
// shortcut: canned reply until the Gemini connection lands; replace it with the live assistant's answer.
const NOT_CONNECTED = "Thanks! I can't answer here yet. For help now, message us on WhatsApp.";

/** AssistantPill is the "Talk to Bongkey" button. A tap starts voice straight away, like a phone voice assistant;
 * the chat panel opens only when the customer picks the keyboard. The floating copy shows on every shop page but home;
 * on home the hero renders an inline copy under the face, which is the assistant there. */
export function AssistantPill({ inline = false, onOpenChange }: { inline?: boolean; onOpenChange?: (open: boolean) => void }) {
  const pathname = usePathname();
  const [mode, setMode] = useState<Mode>("closed");
  const [micError, setMicError] = useState("");
  const [lines, setLines] = useState<Line[]>([GREETING]);
  const [draft, setDraft] = useState("");
  // The live mic stream, and the mode a pending permission prompt must still find when it resolves.
  const stream = useRef<MediaStream | null>(null);
  const modeRef = useRef<Mode>("closed");

  // Leaving the page must turn the mic off; the browser keeps its red recording dot otherwise.
  useEffect(() => () => stopMic(), []);

  if (!inline && (pathname === "/" || pathname.startsWith("/admin"))) return null;

  /** stopMic releases the microphone, if it is on. */
  function stopMic() {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }

  /** go switches mode, turns the mic off outside voice, and tells the owner so the hero face can listen. */
  function go(next: Mode) {
    if (next !== "voice") stopMic();
    modeRef.current = next;
    setMode(next);
    onOpenChange?.(next !== "closed");
  }

  /** startVoice asks for the mic and enters voice mode; a refused or missing mic shows a message with typing as the way out. */
  async function startVoice() {
    setMicError("");
    go("voice");
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError("Voice doesn't work in this browser.");
      return;
    }
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      // The customer may have pressed stop or the keyboard while the permission prompt was open.
      if (modeRef.current === "voice") stream.current = mic;
      else mic.getTracks().forEach((track) => track.stop());
    } catch {
      setMicError("Your mic is off. Allow it in the browser, or type instead.");
    }
  }

  /** send adds the customer's message and the assistant's reply to the panel. */
  function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setLines((current) => [...current, { from: "customer", text }, { from: "assistant", text: NOT_CONNECTED }]);
    setDraft("");
  }

  return (
    <div className={inline ? styles.inline : styles.dock} data-checkout={pathname === "/checkout" || undefined}>
      {mode === "chat" && (
        <section className={styles.panel} aria-label="Chat with the Bongkey assistant">
          <ol className={styles.lines} aria-live="polite">
            {lines.map((line, index) => (
              <li key={index} className={styles.line} data-from={line.from}>{line.text}</li>
            ))}
          </ol>
          <form className={styles.form} onSubmit={send}>
            <input className={styles.input} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Type a message" aria-label="Message the assistant" maxLength={500} autoFocus />
            <button className={styles.send} type="submit">Send</button>
          </form>
        </section>
      )}
      {mode === "voice" ? (
        <div className={styles.voice} role="group" aria-label="Voice assistant">
          <span className={styles.mark} data-live={!micError || undefined} aria-hidden="true">b</span>
          <span className={styles.status} aria-live="polite">{micError || "Listening…"}</span>
          <button className={styles.icon} type="button" aria-label="Type instead" title="Type instead" onClick={() => go("chat")}>⌨</button>
          <button className={styles.icon} type="button" aria-label="Stop talking" title="Stop" onClick={() => go("closed")}>✕</button>
        </div>
      ) : (
        <button className={styles.pill} type="button" onClick={() => (mode === "chat" ? go("closed") : startVoice())}>
          <span className={styles.mark} aria-hidden="true">b</span>
          <span>{mode === "chat" ? "Close" : "Talk to Bongkey"}</span>
        </button>
      )}
    </div>
  );
}
