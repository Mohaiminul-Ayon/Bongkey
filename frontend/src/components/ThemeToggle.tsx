"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { Moon, Sun } from "lucide-react";

/** ThemeToggle persists the visitor's light or dark display choice. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  }, []);

  /** toggleTheme updates the live palette and saves the choice when storage is available. The new colours spread out as
   * a circle from the button, where the browser can do it and the visitor allows motion. */
  function toggleTheme(event: MouseEvent<HTMLButtonElement>) {
    const next = theme === "light" ? "dark" : "light";
    const apply = () => { document.documentElement.dataset.theme = next; };
    if (document.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const button = event.currentTarget.getBoundingClientRect();
      const [x, y] = [button.left + button.width / 2, button.top + button.height / 2];
      const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      document.startViewTransition(apply).ready.then(() => document.documentElement.animate(
        { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 600, easing: "cubic-bezier(.6, 0, .2, 1)", pseudoElement: "::view-transition-new(root)" },
      // The browser skips the circle when another change interrupts it; the colours are applied either way.
      )).catch(() => undefined);
    } else apply();
    setTheme(next);
    try {
      localStorage.setItem("bongkey-theme", next);
    } catch {
      // Theme switching still works when browser storage is disabled.
    }
  }

  return (
    <button aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`} className="icon-link theme-toggle" onClick={toggleTheme} type="button">
      {theme === "light" ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
    </button>
  );
}
