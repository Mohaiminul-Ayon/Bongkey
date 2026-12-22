"use client";

import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { assetUrl, deleteBanner, fetchAdminBanners, fetchFrameShapes, fetchProducts, saveBanner, saveBannerOrder, saveNotice, type Banner } from "@/lib/api";
import { forgetBanners } from "@/lib/banners";
import { uploadBannerFile } from "@/lib/bannerUpload";

const places: Record<Banner["place"], string> = {
  home: "Front page, first", mid: "Front page, lower down", all: "All frames page", eyeglasses: "Eyeglasses page", sunglasses: "Sunglasses page", men: "Men page", women: "Women page",
};
const pages: [string, string][] = [
  ["/products", "All frames"], ["/products?type=eyeglasses", "Eyeglasses"], ["/products?type=sunglasses", "Sunglasses"],
  ["/products?gender=men", "Men"], ["/products?gender=women", "Women"], ["/track", "Track order"], ["/return-policy", "Return policy"],
];
const blank: Banner = {
  id: 0, place: "home", image_url: "", video_url: "", tall_image_url: "", tall_video_url: "", focus_x: 50, focus_y: 50,
  title: "", text: "", button: "Shop now", link: "/products", starts_on: "", ends_on: "", active: true,
};
const accept = "image/jpeg,image/png,image/webp,video/mp4,video/webm";
const input = "w-full rounded-md border border-neutral-300 px-3 py-2 font-normal";
const small = "cursor-pointer rounded-md border border-black/10 px-3 py-2 text-center text-sm font-bold";

/** todayInDhaka is the date the server compares a banner's first and last day with. */
const todayInDhaka = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });

/** stateOf says in one word whether customers see a banner today. */
function stateOf(banner: Banner) {
  const today = todayInDhaka();
  if (!banner.active) return "Hidden";
  if (banner.starts_on && banner.starts_on > today) return `Starts ${banner.starts_on}`;
  return banner.ends_on && banner.ends_on < today ? "Ended" : "Showing";
}

/** AdminBannersPage lets the owner change the shop's slide banners, their order, and the line above the menu. */
export default function AdminBannersPage() {
  return <AdminGuard ownerOnly><section className="mx-auto max-w-7xl px-4 py-8 md:px-6"><AdminNav /><BannerEditor /></section></AdminGuard>;
}

/** BannerEditor holds the list on one side and the form of the chosen banner on the other. */
function BannerEditor() {
  const [list, setList] = useState<Banner[] | null>(null);
  const [draft, setDraft] = useState<Banner | null>(null);
  const [notice, setNotice] = useState("");
  const [links, setLinks] = useState(pages);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    fetchAdminBanners().then((shop) => {
      setList(shop.banners);
      setNotice(shop.notice);
      setDraft(shop.banners[0] ?? null);
    }).catch(() => setError("Could not load the banners. Reload to retry."));
    // The button can also open one shape or one frame; without these lists the fixed pages still work.
    Promise.all([fetchFrameShapes("reload"), fetchProducts({}, "reload")])
      .then(([shapes, products]) => setLinks([...pages, ...shapes.map((shape): [string, string] => [`/products?shape=${shape.key}`, `${shape.name} frames`]), ...products.map((product): [string, string] => [`/products/${product.slug}`, product.name])]))
      .catch(() => undefined);
  }, []);

  /** run does one save, shows its result, and makes the shop pages of this tab read the banners again. */
  async function run(name: string, done: string, work: () => Promise<void>) {
    setBusy(name);
    setMessage("");
    setError("");
    try {
      await work();
      forgetBanners();
      setMessage(done);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save. Please try again.");
    } finally {
      setBusy("");
    }
  }

  /** change edits the banner in the form; nothing reaches the shop before Save. */
  const change = (part: Partial<Banner>) => setDraft((current) => (current ? { ...current, ...part } : current));

  /** move swaps a banner with the one above or below it and saves the order. */
  function move(index: number, step: 1 | -1) {
    if (!list) return;
    const next = [...list];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    void run("order", "Order saved.", async () => {
      await saveBannerOrder(next.map((banner) => banner.id));
      setList(next);
    });
  }

  /** upload stores a chosen file and puts it in the form, as the wide picture or as the phone version. */
  function upload(file: File | undefined, tall: boolean) {
    if (!file) return;
    void run(tall ? "tall" : "wide", "Uploaded. Press Save banner to use it.", async () => {
      const { image, video } = await uploadBannerFile(file);
      change(tall ? { tall_image_url: image, tall_video_url: video } : { image_url: image, video_url: video, focus_x: 50, focus_y: 50 });
    });
  }

  /** save stores the form's banner and refreshes the list from the server's answer. */
  function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    if (!draft.image_url) return setError("Add a photo or video first.");
    void run("save", "Banner saved.", async () => {
      const saved = await saveBanner(draft);
      setList((current) => (draft.id ? (current ?? []).map((banner) => (banner.id === saved.id ? saved : banner)) : [...(current ?? []), saved]));
      setDraft(saved);
    });
  }

  /** remove deletes a saved banner after the owner confirms it. */
  function remove(banner: Banner) {
    if (!window.confirm("Delete this banner? This cannot be undone. To keep it for later, untick \"Show this banner\" instead.")) return;
    void run("delete", "Banner deleted.", async () => {
      await deleteBanner(banner.id);
      const rest = (list ?? []).filter((item) => item.id !== banner.id);
      setList(rest);
      setDraft(rest[0] ?? null);
    });
  }

  /** focus keeps the pressed spot of the photo in view on every screen size. */
  function focus(event: MouseEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    change({ focus_x: Math.round(((event.clientX - box.left) / box.width) * 100), focus_y: Math.round(((event.clientY - box.top) / box.height) * 100) });
  }

  return (
    <div className="rounded-xl bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black">Banners</h1>
        <button type="button" className="site-button button-secondary" onClick={() => { setDraft(blank); setMessage(""); setError(""); }}>Add a banner</button>
      </div>
      {message ? <p role="status" className="mt-3 text-sm font-bold">{message}</p> : null}
      {error ? <p role="alert" className="mt-3 text-sm font-bold text-red-700">{error}</p> : null}

      <form className="mt-5 flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void run("notice", "Line saved.", () => saveNotice(notice.trim()).then(() => undefined)); }}>
        <label className="grid min-w-0 flex-1 gap-1 text-sm font-bold">Line above the shop&apos;s menu (empty hides it)
          <input className={input} maxLength={70} value={notice} onChange={(event) => setNotice(event.target.value)} />
        </label>
        <button type="submit" className="site-button button-secondary" disabled={busy !== "" || !list}>Save line</button>
      </form>

      {!list && !error ? <p className="mt-5 text-sm">Loading banners…</p> : null}
      <div className="mt-6 grid items-start gap-8 xl:grid-cols-[320px_minmax(0,1fr)]">
        <ol className="grid gap-2" aria-label="Banners in order">
          {list?.map((banner, index) => (
            <li key={banner.id} className={`flex items-center gap-2 rounded-lg border p-2 ${draft?.id === banner.id ? "border-[var(--foreground)]" : "border-black/10"}`}>
              <button type="button" aria-pressed={draft?.id === banner.id} className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => { setDraft(banner); setMessage(""); setError(""); }}>
                <img alt="" src={assetUrl(banner.image_url)} className="h-14 w-20 shrink-0 rounded-md object-cover" style={{ objectPosition: `${banner.focus_x}% ${banner.focus_y}%` }} />
                <span className="grid min-w-0 text-sm"><strong className="truncate">{banner.title || (banner.video_url ? "Video" : "Photo")}</strong><span className="text-neutral-600">{places[banner.place]}</span><span className="text-neutral-600">{stateOf(banner)}</span></span>
              </button>
              <span className="grid">
                <button type="button" className="grid size-8 place-items-center disabled:opacity-25" aria-label="Move up" disabled={busy !== "" || index === 0} onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" size={17} /></button>
                <button type="button" className="grid size-8 place-items-center disabled:opacity-25" aria-label="Move down" disabled={busy !== "" || index === list.length - 1} onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" size={17} /></button>
              </span>
            </li>
          ))}
          {list?.length === 0 ? <li className="text-sm text-neutral-600">No banners yet. The front page plays the shop&apos;s film until you add one.</li> : null}
        </ol>

        {draft && list ? (
          <form className="grid gap-4" onSubmit={save}>
            <div className="flex flex-wrap gap-4">
              {draft.image_url ? <>
                {/* A mouse shortcut for the two numbers below, which the keyboard can set. */}
                <div className="relative min-w-0 flex-[1_1_320px] cursor-crosshair self-start overflow-hidden rounded-lg" onClick={focus}>
                  <img alt="The banner's photo" src={assetUrl(draft.image_url)} className="block w-full" draggable={false} />
                  <span aria-hidden="true" className="pointer-events-none absolute size-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-white bg-black/40 shadow" style={{ left: `${draft.focus_x}%`, top: `${draft.focus_y}%` }} />
                </div>
                <div className="w-28 shrink-0 text-center text-xs text-neutral-600">
                  <img alt="How a phone shows it" src={assetUrl(draft.tall_image_url || draft.image_url)} className="mb-1 aspect-[9/16] w-full rounded-lg object-cover" style={draft.tall_image_url ? undefined : { objectPosition: `${draft.focus_x}% ${draft.focus_y}%` }} />On a phone
                </div>
              </> : <p className="grid min-h-40 flex-1 place-items-center rounded-lg border border-dashed border-neutral-300 p-6 text-sm text-neutral-600">Add a photo or video to start.</p>}
            </div>
            {draft.image_url ? (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-neutral-600">Press the glasses in the photo: that spot stays in view on every screen.</span>
                {(["focus_x", "focus_y"] as const).map((key) => (
                  <label key={key} className="flex items-center gap-2">{key === "focus_x" ? "Across" : "Down"} %
                    <input className="w-20 rounded-md border border-neutral-300 px-2 py-1" type="number" min={0} max={100} value={draft[key]} onChange={(event) => change({ [key]: Math.min(100, Math.max(0, Math.round(Number(event.target.value)))) })} />
                  </label>
                ))}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <label className={small}>{busy === "wide" ? "Uploading…" : `${draft.image_url ? "Change" : "Add"} photo or video`}
                <input type="file" accept={accept} className="sr-only" disabled={busy !== ""} onChange={(event) => { upload(event.target.files?.[0], false); event.target.value = ""; }} />
              </label>
              <label className={small}>{busy === "tall" ? "Uploading…" : `${draft.tall_image_url ? "Change" : "Add"} phone version`}
                <input type="file" accept={accept} className="sr-only" disabled={busy !== ""} onChange={(event) => { upload(event.target.files?.[0], true); event.target.value = ""; }} />
              </label>
              {draft.tall_image_url ? <button type="button" className={small} disabled={busy !== ""} onClick={() => change({ tall_image_url: "", tall_video_url: "" })}>Remove phone version</button> : null}
            </div>
            <p className="text-sm text-neutral-600">Use a sideways photo, 2,000 pixels wide or more. A video should be 5 to 15 seconds, up to 20 MB, and plays without sound. The phone version is an upright one; without it, phones show part of the wide one.</p>

            <div className="grid gap-4 text-sm font-bold sm:grid-cols-2">
              <label className="grid gap-1">Where it shows
                <select className={input} value={draft.place} onChange={(event) => change({ place: event.target.value as Banner["place"] })}>
                  {Object.entries(places).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label className="grid gap-1">Title<input className={input} maxLength={34} value={draft.title} onChange={(event) => change({ title: event.target.value })} /></label>
              <label className="grid gap-1 sm:col-span-2">Sentence<input className={input} maxLength={90} value={draft.text} onChange={(event) => change({ text: event.target.value })} /></label>
              <label className="grid gap-1">Button<input className={input} maxLength={22} value={draft.button} onChange={(event) => change({ button: event.target.value })} /></label>
              <label className="grid gap-1">Button opens
                <select className={input} value={draft.link} onChange={(event) => change({ link: event.target.value })}>
                  <option value="">Nothing</option>
                  {links.some(([href]) => href === draft.link) || !draft.link ? null : <option value={draft.link}>{draft.link}</option>}
                  {links.map(([href, label]) => <option key={href} value={href}>{label}</option>)}
                </select>
              </label>
              <label className="grid gap-1">First day (optional)<input type="date" className={input} value={draft.starts_on} max={draft.ends_on || undefined} onChange={(event) => change({ starts_on: event.target.value })} /></label>
              <label className="grid gap-1">Last day (optional)<input type="date" className={input} value={draft.ends_on} min={draft.starts_on || undefined} onChange={(event) => change({ ends_on: event.target.value })} /></label>
            </div>
            <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" className="size-5" checked={draft.active} onChange={(event) => change({ active: event.target.checked })} />Show this banner</label>
            <div className="flex flex-wrap gap-3">
              <button type="submit" className="site-button button-primary" disabled={busy !== ""}>{busy === "save" ? "Saving…" : "Save banner"}</button>
              {draft.id ? <button type="button" className="site-button button-ghost" disabled={busy !== ""} onClick={() => remove(draft)}>Delete banner</button> : null}
            </div>
          </form>
        ) : null}
      </div>
    </div>
  );
}
