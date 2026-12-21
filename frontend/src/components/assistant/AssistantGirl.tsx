"use client";

import { useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { Keyboard, Mic, X } from "lucide-react";
import { Girl } from "@/components/girl/Girl";
import { useAssistant } from "./AssistantProvider";
import styles from "./AssistantGirl.module.css";

/** AssistantGirl is the small Bongkey girl in the corner of every shop page. A tap starts voice straight away, like a
 * phone voice assistant; the chat panel opens only when the customer picks the keyboard. */
export function AssistantGirl() {
  const pathname = usePathname();
  const { available, mode, mood, live: connected, status, lines, startVoice, openChat, close, sendText } = useAssistant();
  const [draft, setDraft] = useState("");
  if (pathname.startsWith("/admin") || !available) return null;

  const voice = mode === "voice";
  // What the light around her shows; the text beside it says the same, so colour and motion are never the only sign.
  const glow = !voice ? undefined : mood === "talking" ? "talking" : connected ? "listening" : status === "Connecting…" ? "connecting" : undefined;
  const speaking = connected && mood === "talking";

  /** send hands a typed message to the assistant. */
  function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    sendText(text);
    setDraft("");
  }

  return (
    <div className={styles.dock} data-checkout={pathname === "/checkout" || undefined}>
      {mode === "chat" ? (
        <section className={styles.panel} aria-label="Chat with the Bongkey assistant">
          <ol className={styles.lines} aria-live="polite">
            {lines.map((line, index) => <li key={index} className={styles.line} data-from={line.from}>{line.text}</li>)}
          </ol>
          <form className={styles.form} onSubmit={send}>
            <input className={styles.input} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Type a message" aria-label="Message the assistant" maxLength={500} autoFocus />
            <button className={styles.send} type="submit">Send</button>
          </form>
        </section>
      ) : null}
      <div className={styles.row} role={voice ? "group" : undefined} aria-label={voice ? "Voice assistant" : undefined}>
        {/* The bubble stays mounted while empty, so a screen reader announces the text that appears in it. */}
        <div className={styles.bubble} data-empty={(!voice && !status) || undefined}>
          {/* "Speaking…" is only shown, not announced: a screen reader must not talk over the assistant. */}
          <span className={speaking ? "sr-only" : undefined} aria-live="polite">{status}</span>
          {speaking ? <span aria-hidden="true">Speaking…</span> : null}
          {voice ? <>
            <button className={styles.icon} type="button" aria-label="Type instead" title="Type instead" onClick={openChat}><Keyboard aria-hidden="true" size={19} /></button>
            <button className={styles.icon} type="button" aria-label="Stop talking" title="Stop" onClick={close}><X aria-hidden="true" size={19} /></button>
          </> : null}
        </div>
        <button className={styles.girl} type="button" data-glow={glow} title={mode === "closed" ? "Talk to Bongkey" : undefined}
          aria-label={mode === "closed" ? "Talk to Bongkey" : voice ? "Stop talking to Bongkey" : "Close the chat"} onClick={mode === "closed" ? startVoice : close}>
          <span className={styles.face}><Girl /></span>
          {mode === "closed" ? <span className={styles.badge} aria-hidden="true"><Mic size={15} /></span> : null}
        </button>
      </div>
    </div>
  );
}
