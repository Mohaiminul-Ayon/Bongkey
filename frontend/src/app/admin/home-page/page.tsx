"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { SaveRow } from "@/components/settings/SaveRow";
import { SectionFields, sectionKinds } from "@/components/settings/SectionFields";
import { fetchFrameShapes, fetchSettings, saveSettings, type FrameShape, type ShopSection } from "@/lib/api";
import { forgetShop } from "@/lib/shop";
import { useSave } from "@/lib/useSave";

/** AdminHomePage lets the owner arrange the shop's front page under the big slides. */
export default function AdminHomePage() {
  return <AdminGuard ownerOnly><section className="mx-auto max-w-5xl px-4 py-8 md:px-6"><AdminNav /><HomeEditor /></section></AdminGuard>;
}

/** HomeEditor holds every section in order; nothing reaches the shop before Save. */
function HomeEditor() {
  const [home, setHome] = useState<ShopSection[] | null>(null);
  const [shapes, setShapes] = useState<FrameShape[]>([]);
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  const state = useSave();
  useEffect(() => {
    fetchSettings().then((settings) => setHome(settings.home)).catch((problem: Error) => setError(problem.message));
    fetchFrameShapes("reload").then(setShapes).catch(() => undefined);
  }, []);
  // Closing or reloading the tab with unsaved changes asks first.
  useEffect(() => {
    if (!changed) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [changed]);

  /** edit replaces one section of the draft and marks the page unsaved. */
  function edit(key: string, part: Partial<ShopSection>) {
    setHome((current) => current?.map((section) => (section.key === key ? { ...section, ...part } : section)) ?? null);
    setChanged(true);
  }

  /** move swaps a section with the one above or below it. */
  function move(index: number, step: 1 | -1) {
    if (!home) return;
    const next = [...home];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    setHome(next);
    setChanged(true);
  }

  /** submit saves the whole page at once, so its order and words always belong together. */
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!home) return;
    void state.save("Saved. The front page shows it now.", async () => {
      setHome((await saveSettings("home", home)).home);
      setChanged(false);
      forgetShop();
    });
  }

  return (
    <div className="rounded-xl bg-white p-6 shadow-sm">
      <h1 className="text-3xl font-black">Home page</h1>
      <p className="mt-2 text-sm text-neutral-600">The big slides at the top are on <Link className="underline" href="/admin/banners">Banners</Link>. Below them the front page shows these parts, first to last. Move them, hide them, or change their words and photos.</p>
      {error ? <p role="alert" className="mt-4 text-red-700">{error}</p> : null}
      {!home && !error ? <p className="mt-4 text-sm">Loading…</p> : null}
      {home ? (
        <form className="mt-6 grid gap-3" onSubmit={submit}>
          {home.map((section, index) => {
            const kind = sectionKinds[section.key];
            const editable = kind.words.length > 0 || Boolean(kind.items);
            return (
              <div key={section.key} className="rounded-lg border border-black/10 p-3 sm:p-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="flex">
                    <button type="button" className="grid size-10 place-items-center disabled:opacity-25" aria-label={`Move ${kind.name} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" size={18} /></button>
                    <button type="button" className="grid size-10 place-items-center disabled:opacity-25" aria-label={`Move ${kind.name} down`} disabled={index === home.length - 1} onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" size={18} /></button>
                  </span>
                  <strong className={`flex-1 ${section.show ? "" : "text-neutral-600 line-through"}`}>{kind.name}</strong>
                  <label className="flex min-h-11 items-center gap-2 text-sm font-bold"><input type="checkbox" className="size-5" aria-label={`Show ${kind.name}`} checked={section.show} onChange={(event) => edit(section.key, { show: event.target.checked })} />Show</label>
                  {editable ? <button type="button" className="min-h-11 px-2 text-sm font-bold underline" aria-expanded={open === section.key} aria-label={`Edit ${kind.name}`} onClick={() => setOpen(open === section.key ? "" : section.key)}>{open === section.key ? "Close" : "Edit"}</button> : null}
                </div>
                {open === section.key || !editable ? <p className="mt-1 text-sm text-neutral-600">{kind.help}</p> : null}
                {open === section.key ? <SectionFields section={section} shapes={shapes} onChange={(part) => edit(section.key, part)} /> : null}
              </div>
            );
          })}
          <div className="sticky bottom-0 flex flex-wrap items-center gap-4 border-t bg-white py-4">
            <SaveRow state={state} label="Save home page" />
            {changed && !state.busy ? <span className="text-sm text-neutral-600">Not saved yet</span> : null}
            <a className="ml-auto text-sm font-bold underline" href="/" target="_blank">Open the shop ↗</a>
          </div>
        </form>
      ) : null}
    </div>
  );
}
