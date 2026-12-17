"use client";

import { useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import styles from "./AssistantPill.module.css";

type Line = { from: "customer" | "assistant"; text: string };

const GREETING: Line = { from: "assistant", text: "Hi! I'm the Bongkey assistant. Ask me about frames, lenses or your order." };
// shortcut: canned reply until the Gemini connection lands; replace it with the live assistant's answer.
const NOT_CONNECTED = "Thanks! I can't answer here yet. For help now, message us on WhatsApp.";

/** AssistantPill is the "Talk to Bongkey" button and the small chat panel it opens. The floating copy shows on every
 * shop page but home; on home the hero renders an inline copy under the face, which is the assistant there. */
export function AssistantPill({ inline = false, onOpenChange }: { inline?: boolean; onOpenChange?: (open: boolean) => void }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>([GREETING]);
  const [draft, setDraft] = useState("");

  if (!inline && (pathname === "/" || pathname.startsWith("/admin"))) return null;

  /** toggle opens or closes the panel and tells the owner, so the hero face can look like it is listening. */
  function toggle() {
    setOpen(!open);
    onOpenChange?.(!open);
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
      {open && (
        <section className={styles.panel} aria-label="Bongkey assistant">
          <ol className={styles.lines} aria-live="polite">
            {lines.map((line, index) => (
              <li key={index} className={styles.line} data-from={line.from}>{line.text}</li>
            ))}
          </ol>
          <form className={styles.form} onSubmit={send}>
            <input className={styles.input} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Type a message" aria-label="Message the assistant" maxLength={500} />
            <button className={styles.send} type="submit">Send</button>
          </form>
        </section>
      )}
      <button className={styles.pill} type="button" aria-expanded={open} onClick={toggle}>
        <span className={styles.mark} aria-hidden="true">b</span>
        <span>{open ? "Close" : "Talk to Bongkey"}</span>
      </button>
    </div>
  );
}
