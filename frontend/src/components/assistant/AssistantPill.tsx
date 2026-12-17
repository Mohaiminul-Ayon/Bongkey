"use client";

import { useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { useAssistant } from "./AssistantProvider";
import styles from "./AssistantPill.module.css";

/** AssistantPill is the "Talk to Bongkey" button. A tap starts voice straight away, like a phone voice assistant;
 * the chat panel opens only when the customer picks the keyboard. The floating copy shows on every shop page but home;
 * on home the hero renders an inline copy under the face, which is the assistant there. Both show the same conversation. */
export function AssistantPill({ inline = false }: { inline?: boolean }) {
  const pathname = usePathname();
  const { mode, status, lines, startVoice, openChat, close, sendText } = useAssistant();
  const [draft, setDraft] = useState("");

  if (!inline && (pathname === "/" || pathname.startsWith("/admin"))) return null;

  /** send hands a typed message to the assistant. */
  function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    sendText(text);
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
          <span className={styles.mark} data-live={status === "Listening…" || undefined} aria-hidden="true">b</span>
          <span className={styles.status} aria-live="polite">{status}</span>
          <button className={styles.icon} type="button" aria-label="Type instead" title="Type instead" onClick={openChat}>⌨</button>
          <button className={styles.icon} type="button" aria-label="Stop talking" title="Stop" onClick={close}>✕</button>
        </div>
      ) : (
        <button className={styles.pill} type="button" onClick={mode === "chat" ? close : startVoice}>
          <span className={styles.mark} aria-hidden="true">b</span>
          <span>{mode === "chat" ? "Close" : "Talk to Bongkey"}</span>
        </button>
      )}
    </div>
  );
}
