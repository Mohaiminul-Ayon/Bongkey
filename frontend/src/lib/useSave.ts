import { useState } from "react";

/** useSave runs one admin save at a time and keeps what to tell the owner about it. */
export function useSave() {
  const [state, setState] = useState({ busy: false, done: "", error: "" });
  /** save reports whether the change was stored. */
  async function save(done: string, work: () => Promise<unknown>) {
    setState({ busy: true, done: "", error: "" });
    try {
      await work();
      setState({ busy: false, done, error: "" });
      return true;
    } catch (problem) {
      setState({ busy: false, done: "", error: problem instanceof Error ? problem.message : "Could not save. Please try again." });
      return false;
    }
  }
  return { ...state, save };
}
