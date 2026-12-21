"use client";

import { useEffect, useState, type RefObject } from "react";
import { OwnerOnly } from "@/components/AdminGuard";
import { VoiceButton } from "@/components/VoiceButton";
import {
  assetUrl, deleteProductPreset, fetchProductPresets, saveProductPreset, suggestProduct,
  type ProductPreset, type ProductPresetBoxes, type ProductSuggestion,
} from "@/lib/api";

// The server reads at most this many photos (autofill.maxPhotos).
const photosForAi = 4;
const presetTextBoxes = ["gender", "brand_tier", "frame_type", "material", "size", "lens_width", "bridge_width", "temple_length"] as const;

// toFinish are the boxes a person must see through; the message after filling lists those still empty.
const toFinish = ["name", "category_id", "price", "stock_quantity", "color", "material", "size", "description", "lens_width", "bridge_width", "temple_length"];

/** box finds one text box, list or text area of the form. */
function box(form: HTMLFormElement, name: string) {
  return form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
}

/** labelOf reads a box's own label, without the hint in brackets. */
function labelOf(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) {
  return (element.labels?.[0]?.firstChild?.textContent ?? element.name).replace(/ \(.*/, "");
}

/** applyPreset puts the chosen preset's values in the form; boxes the preset leaves empty stay as they are. */
function applyPreset(form: HTMLFormElement, boxes: Partial<ProductPresetBoxes>) {
  for (const [name, value] of Object.entries(boxes)) {
    const element = box(form, name);
    if (!element || !value) continue;
    element.value = String(value);
    delete element.dataset.ai;
    element.dataset.mine = "1";
  }
}

/**
 * applySuggestion writes the AI's answer and marks each box with data-ai so the form can show what needs a check.
 * A box a person or a preset filled (data-mine) is never overwritten. In a copy the lists stay too, but the name, colour,
 * shapes and description described the other frame, so the photos replace them. It returns the lists where the AI would
 * have chosen something else, so a wrong preset is noticed.
 *
 * Boxes the staff note decided (told) are a person's words, so they replace anything and later answers keep them. They
 * still get the dashed line, because the AI can mishear a price. onlyTold leaves every other box alone.
 */
function applySuggestion(form: HTMLFormElement, { fields, said, told }: ProductSuggestion, copied: boolean, onlyTold: boolean) {
  const differs: string[] = [];
  for (const [name, value] of Object.entries({ ...fields, ...said })) {
    if (told.includes(name)) {
      applyTold(form, name, value);
      continue;
    }
    if (onlyTold || name in said) continue;
    if (Array.isArray(value)) {
      const ticks = [...form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)];
      if (ticks.some((tick) => tick.dataset.mine)) continue;
      for (const tick of ticks) {
        tick.checked = value.includes(tick.value);
        if (tick.checked) tick.dataset.ai = "1";
        else delete tick.dataset.ai;
      }
      continue;
    }
    const element = box(form, name);
    if (!element) continue;
    // An empty answer means the photos do not show it, which is no reason to clear a copied value.
    if (element.dataset.mine || (!element.dataset.ai && (!value || (copied && element instanceof HTMLSelectElement)))) {
      const other = element instanceof HTMLSelectElement && value ? [...element.options].find((option) => option.value === String(value)) : undefined;
      if (other && !other.selected) differs.push(`${labelOf(element)}: ${other.text}`);
      continue;
    }
    element.value = String(value || "");
    if (value) {
      element.dataset.ai = "1";
      // Measurements sit in a closed part of the form, which must open so they are checked too.
      element.closest("details")?.setAttribute("open", "");
    }
    else delete element.dataset.ai;
  }
  return differs;
}

/** applyTold writes one box the note decided. */
function applyTold(form: HTMLFormElement, name: string, value: string | number | string[]) {
  if (Array.isArray(value)) {
    for (const tick of form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)) {
      tick.checked = value.includes(tick.value);
      tick.dataset.mine = "1";
      if (tick.checked) tick.dataset.ai = "1";
      else delete tick.dataset.ai;
    }
    return;
  }
  const element = box(form, name);
  // A list has no empty choice to go back to.
  if (!element || (element instanceof HTMLSelectElement && !value)) return;
  element.value = String(value);
  element.dataset.ai = "1";
  element.dataset.mine = "1";
  element.closest("details")?.setAttribute("open", "");
}

/** boxLabel names one box for a message. */
function boxLabel(form: HTMLFormElement, name: string) {
  const element = form.elements.namedItem(name);
  return name === "shapes" || !element || element instanceof RadioNodeList ? "Shapes" : labelOf(element as HTMLInputElement);
}

/** formNow reads the text boxes and lists as they are, so the AI can change one without losing the rest. */
function formNow(form: HTMLFormElement) {
  const data = new FormData(form);
  return Object.fromEntries([...new Set(data.keys())].map((name) => [name, data.getAll(name).join(", ")]));
}

/** emptyBoxes names what is still to be typed; a price or stock of 0 counts as empty. */
function emptyBoxes(form: HTMLFormElement) {
  return toFinish.map((name) => box(form, name)).filter((element) => element && ["", "0"].includes(element.value)).map((element) => labelOf(element!));
}

/**
 * ProductQuickFill sits above the new-product form: pick a preset, add photos, say or type what only the shop knows, and
 * let the AI fill the boxes. After that, one more note changes only what it names. It only writes into the form; the
 * product is saved by the form's own button.
 */
export function ProductQuickFill({ formRef, enabled, copied, photos, uploading, onAddPhotos, onSuggestion }: {
  formRef: RefObject<HTMLFormElement | null>;
  /** enabled is false while the AI is switched off; presets and photos still work. */
  enabled: boolean;
  /** copied is true when the form started from another product. */
  copied: boolean;
  /** photos are the product's own uploads, cover first. */
  photos: string[];
  uploading: boolean;
  /** onAddPhotos uploads the files and returns every photo of the product, or throws what went wrong. */
  onAddPhotos: (files: File[]) => Promise<string[]>;
  onSuggestion: (id: number) => void;
}) {
  const [presets, setPresets] = useState<ProductPreset[]>([]);
  const [chosen, setChosen] = useState("");
  const [presetName, setPresetName] = useState("");
  const [filling, setFilling] = useState(false);
  const [note, setNote] = useState("");
  const [talking, setTalking] = useState(false);
  // filled is true after the first answer; from then on a note is a change, not a fresh start.
  const [filled, setFilled] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetchProductPresets().then(setPresets).catch((err: Error) => setError(err.message));
  }, []);

  /** fill asks the AI about the photos and the note, and shows what is left to do. */
  async function fill() {
    const form = formRef.current;
    const words = note.trim();
    if (!form) return;
    setFilling(true);
    setError("");
    setMessage("");
    // A copy without its own photos is already filled too, so a note there changes only what it names.
    const change = words !== "" && (filled || (copied && photos.length === 0));
    try {
      const answer = await suggestProduct({ photos: photos.slice(0, photosForAi), note: words, form: change ? formNow(form) : undefined });
      const differs = applySuggestion(form, answer, copied, change);
      // A change is not a new first answer: the shop's edits are compared with the first one.
      if (!change) onSuggestion(answer.id);
      setFilled(true);
      setNote("");
      const left = emptyBoxes(form);
      const changed = answer.told.map((name) => boxLabel(form, name)).join(", ");
      setMessage([
        words ? `You said: "${words}"` : "",
        answer.warning ? `Please look: ${answer.warning}` : "",
        !change ? "Check the boxes with a dashed line; the AI filled them." : changed ? `Changed: ${changed}. Please check.` : "Nothing was changed. Say which box and what it should be.",
        differs.length ? `The AI would choose ${differs.join(", ")}.` : "",
        left.length ? `Still empty: ${left.join(", ")}.` : "",
      ].filter(Boolean).join("\n"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The AI could not answer.");
    } finally {
      setFilling(false);
    }
  }

  /** addPhotos uploads the chosen files; the AI reads them when Fill form is pressed. */
  async function addPhotos(files: File[]) {
    if (files.length === 0) return;
    setError("");
    try {
      await onAddPhotos(files);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload the photos.");
    }
  }

  /** choosePreset fills the form from one preset. */
  function choosePreset(id: string) {
    setChosen(id);
    const preset = presets.find((item) => String(item.id) === id);
    if (preset && formRef.current) applyPreset(formRef.current, preset.boxes);
  }

  /** changePresets runs a save or delete and shows the server's new list. */
  async function changePresets(change: () => Promise<ProductPreset[]>, done: string) {
    setError("");
    setMessage("");
    try {
      setPresets(await change());
      setChosen("");
      setPresetName("");
      setMessage(done);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the presets.");
    }
  }

  /** savePreset keeps the form's repeated boxes under the typed name; price and stock are never part of it. */
  function savePreset() {
    const form = formRef.current;
    if (!form) return;
    const boxes = Object.fromEntries(presetTextBoxes.map((name) => [name, box(form, name)?.value.trim() ?? ""])) as Omit<ProductPresetBoxes, "category_id" | "low_stock_threshold">;
    void changePresets(() => saveProductPreset(presetName, {
      ...boxes, category_id: Number(box(form, "category_id")?.value) || 0, low_stock_threshold: Number(box(form, "low_stock_threshold")?.value) || 0,
    }), `Preset "${presetName.trim()}" saved.`);
  }

  const busy = uploading || filling;
  const preset = presets.find((item) => String(item.id) === chosen);
  return (
    <section className="mb-5 grid gap-4 rounded-xl bg-white p-6 shadow-sm">
      <div>
        <h2 className="text-xl font-black">Fast start</h2>
        <p className="mt-1 text-sm text-neutral-600">
          {enabled ? "Add the photos of one pair of glasses, then say or type the rest: the price, how many pairs, who it is for. Bangla or English. The AI fills the boxes and you check them." : "Pick a preset and add the photos of one pair of glasses. The product helper is off, so type the other boxes by hand."}
        </p>
      </div>
      <label className="grid gap-2 text-sm font-black md:max-w-sm">Preset
        <select value={chosen} onChange={(event) => choosePreset(event.target.value)} className="rounded-md border px-4 py-3 font-normal">
          <option value="">No preset</option>
          {presets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <div className="grid gap-3 rounded-lg border p-3">
        <div className="flex flex-wrap items-center gap-3">
          {photos.map((url, index) => <img key={url} alt={`Photo ${index + 1}`} src={assetUrl(url)} className="size-16 rounded-md bg-white object-contain" />)}
          <label className={`relative inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-bold focus-within:outline-2 focus-within:outline-offset-2 ${busy ? "opacity-50" : "cursor-pointer"}`}>
            {uploading ? "Uploading photos…" : "+ Add photos"}
            <input className="sr-only" type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy}
              onChange={(event) => { void addPhotos(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
          </label>
        </div>
        {enabled ? <>
          <textarea aria-label="What the AI should know about these glasses" value={note} maxLength={2000} disabled={filling} onChange={(event) => setNote(event.target.value)}
            placeholder={filled ? "Change something: make the price 1500" : "For men, price 1950, old price 2400, 12 pairs, medium size"} className="min-h-20 rounded-md border px-4 py-3 text-sm" />
          <div className="flex flex-wrap items-start justify-between gap-3">
            <VoiceButton disabled={filling} onActive={setTalking} onText={(text) => setNote((now) => [now.trim(), text].filter(Boolean).join(" "))} />
            <button type="button" disabled={busy || talking || (photos.length === 0 && !note.trim())} onClick={() => void fill()} className="site-button button-primary disabled:opacity-50">
              {filling ? "The AI is filling the form…" : filled && note.trim() ? "Change the form" : filled ? "Fill again" : "Fill form"}
            </button>
          </div>
        </> : null}
      </div>
      <div aria-live="polite">
        {error ? <p role="alert" className="rounded-md bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}
        {message ? <p className="whitespace-pre-line rounded-md bg-[#f0f7f4] p-3 text-sm font-bold text-[#173c34]">{message}</p> : null}
      </div>
      <OwnerOnly>
        <details className="text-sm">
          <summary className="cursor-pointer font-bold">Change the presets</summary>
          <p className="mt-2 text-neutral-600">Fill the boxes below the way you want, then save them here under a name. An old name is replaced. Price and stock are not kept.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <input aria-label="Preset name" placeholder="Preset name" maxLength={60} value={presetName} onChange={(event) => setPresetName(event.target.value)} className="rounded-md border px-3 py-2" />
            <button type="button" disabled={!presetName.trim()} onClick={savePreset} className="rounded-md border px-4 py-2 font-bold disabled:opacity-50">Save preset</button>
            {preset ? <button type="button" onClick={() => { if (window.confirm(`Delete the preset "${preset.name}"?`)) void changePresets(() => deleteProductPreset(preset.id), "Preset deleted."); }} className="px-2 py-2 font-bold text-red-700">Delete "{preset.name}"</button> : null}
          </div>
        </details>
      </OwnerOnly>
    </section>
  );
}
