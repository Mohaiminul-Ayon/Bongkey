/** SaveRow is the button under a settings form with the result of the last save beside it. */
export function SaveRow({ state, label = "Save" }: { state: { busy: boolean; done: string; error: string }; label?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="submit" disabled={state.busy} className="site-button button-primary disabled:opacity-50">{state.busy ? "Saving…" : label}</button>
      {state.done ? <span role="status" className="text-sm font-bold">{state.done}</span> : null}
      {state.error ? <span role="alert" className="text-sm font-bold text-red-700">{state.error}</span> : null}
    </div>
  );
}
