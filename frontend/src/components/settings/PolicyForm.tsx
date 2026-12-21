import { type FormEvent, useState } from "react";
import { SaveRow } from "@/components/settings/SaveRow";
import { saveSettings, type AdminSettings } from "@/lib/api";
import { useSave } from "@/lib/useSave";

const input = "w-full rounded-md border border-neutral-300 px-3 py-2 font-normal";

/** PolicyForm edits the two return limits, which the server enforces, and the words of the policy page. */
export function PolicyForm({ policy, onSaved }: { policy: AdminSettings["policy"]; onSaved: (settings: AdminSettings) => void }) {
  const [days, setDays] = useState({ exchange_days: policy.exchange_days, problem_days: policy.problem_days });
  // One box per heading with one line per point; it is split again on save, so typing an empty line works.
  const [sections, setSections] = useState(policy.sections.map((section) => ({ title: section.title, text: section.points.join("\n") })));
  const state = useSave();
  /** edit changes one heading or its lines. */
  const edit = (index: number, part: Partial<{ title: string; text: string }>) => setSections(sections.map((section, i) => (i === index ? { ...section, ...part } : section)));

  /** submit saves the limits and the words together, so the page never promises other days than the server allows. */
  function submit(event: FormEvent) {
    event.preventDefault();
    const next = { ...days, sections: sections.map(({ title, text }) => ({ title, points: text.split("\n").map((line) => line.trim()).filter(Boolean) })) };
    void state.save("Policy saved. The shop shows it now.", async () => onSaved(await saveSettings("policy", next)));
  }

  return (
    <form className="grid gap-5" onSubmit={submit}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid content-start gap-1 text-sm font-bold">Days to exchange a frame (change of mind)
          <input type="number" min={1} max={60} required className={input} value={days.exchange_days || ""} onChange={(event) => setDays({ ...days, exchange_days: Number(event.target.value) })} />
        </label>
        <label className="grid content-start gap-1 text-sm font-bold">Days to report a problem (defect, wrong item, wrong power)
          <input type="number" min={1} max={60} required className={input} value={days.problem_days || ""} onChange={(event) => setDays({ ...days, problem_days: Number(event.target.value) })} />
        </label>
      </div>
      <p className="text-sm text-neutral-600">The website refuses later requests by itself, and the bag, product page, new invoices and policy page show these numbers. Each order keeps the numbers it was sold with, so a change counts for new orders only. In the text below, <code>{"{exchange_days}"}</code> and <code>{"{problem_days}"}</code> turn into the numbers. Other rules in the text are only words: the website does not change with them.</p>
      {sections.map((section, index) => (
        <fieldset key={index} className="grid gap-2 rounded-lg border border-black/10 p-4">
          <legend className="sr-only">Policy heading {index + 1}</legend>
          <div className="flex items-end gap-2">
            <label className="grid flex-1 gap-1 text-sm font-bold">Heading<input className={input} maxLength={80} required value={section.title} onChange={(event) => edit(index, { title: event.target.value })} /></label>
            {sections.length > 1 ? <button type="button" className="min-h-11 px-2 text-sm font-bold text-red-700" aria-label={`Remove heading ${section.title}`} onClick={() => setSections(sections.filter((_, i) => i !== index))}>Remove</button> : null}
          </div>
          <label className="grid gap-1 text-sm font-bold">Lines, one per row<textarea className={input} required rows={section.text.split("\n").length + 1} value={section.text} onChange={(event) => edit(index, { text: event.target.value })} /></label>
        </fieldset>
      ))}
      {sections.length < 20 ? <button type="button" className="site-button button-secondary w-fit" onClick={() => setSections([...sections, { title: "", text: "" }])}>Add a heading</button> : null}
      <SaveRow state={state} label="Save policy" />
    </form>
  );
}
