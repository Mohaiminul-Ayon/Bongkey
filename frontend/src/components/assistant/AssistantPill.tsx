"use client";

import { useEffect, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { useAssistant } from "./AssistantProvider";
import styles from "./AssistantPill.module.css";

/** useHeroCopyInView says whether the hero's inline copy is on screen (false when there is none on this page). */
function useHeroCopyInView(pathname: string) {
  // Home starts at the top, where the hero copy is in view; this avoids a flash of the floating copy on load.
  const [inView, setInView] = useState(pathname === "/");
  // Bumped when the hero copy mounts, which can be after this hook first runs (the page streams in after a link).
  const [mounts, setMounts] = useState(0);
  useEffect(() => {
    const onMount = () => setMounts((count) => count + 1);
    window.addEventListener("assistant-inline-mounted", onMount);
    return () => window.removeEventListener("assistant-inline-mounted", onMount);
  }, []);
  useEffect(() => {
    const element = document.querySelector("[data-assistant-inline]");
    if (!element) return setInView(false);
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(element);
    return () => observer.disconnect();
  }, [pathname, mounts]);
  return inView;
}

/** AssistantPill is the "Talk to Bongkey" button. A tap starts voice straight away, like a phone voice assistant;
 * the chat panel opens only when the customer picks the keyboard. The floating copy shows on every shop page; on home
 * the hero's inline copy under the face is the assistant, and the floating copy takes over once the customer scrolls
 * past it. Only the copy on screen shows the conversation, so the chat box never appears twice. */
export function AssistantPill({ inline = false }: { inline?: boolean }) {
  const pathname = usePathname();
  const { mode, mood, live: connected, status, lines, startVoice, openChat, close, sendText } = useAssistant();
  const [draft, setDraft] = useState("");
  const heroInView = useHeroCopyInView(pathname);
  useEffect(() => {
    if (inline) window.dispatchEvent(new Event("assistant-inline-mounted"));
  }, [inline]);

  if (!inline && (pathname.startsWith("/admin") || (pathname === "/" && heroInView))) return null;
  // Scrolled past the hero: the floating copy is the live one, the inline copy stays a quiet button.
  const live = !inline || heroInView;

  // What the light in the logo shows; the text beside it says the same, so colour and motion are never the only sign.
  const glow = mode !== "voice" ? undefined : mood === "talking" ? "talking" : connected ? "listening" : status === "Connecting…" ? "connecting" : undefined;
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
    <div className={inline ? styles.inline : styles.dock} data-checkout={pathname === "/checkout" || undefined} data-assistant-inline={inline || undefined}>
      {live && mode === "chat" && (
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
      {live && mode === "voice" ? (
        <div className={styles.voice} role="group" aria-label="Voice assistant">
          <span className={styles.mark} data-glow={glow} aria-hidden="true">b</span>
          {/* "Speaking…" is only shown, not announced: a screen reader must not talk over the assistant. */}
          <span className={styles.status}>
            <span className={speaking ? "sr-only" : undefined} aria-live="polite">{status}</span>
            {speaking && <span aria-hidden="true">Speaking…</span>}
          </span>
          <button className={styles.icon} type="button" aria-label="Type instead" title="Type instead" onClick={openChat}>⌨</button>
          <button className={styles.icon} type="button" aria-label="Stop talking" title="Stop" onClick={close}>✕</button>
        </div>
      ) : (
        <button className={styles.pill} type="button" onClick={mode === "chat" ? close : startVoice}>
          <span className={styles.mark} aria-hidden="true">b</span>
          <span aria-live="polite">{mode === "chat" ? "Close" : status || "Talk to Bongkey"}</span>
        </button>
      )}
    </div>
  );
}
