import { assetUrl, type FrameShape, type ShopItem, type ShopSection } from "@/lib/api";
import { uploadBannerFile } from "@/lib/bannerUpload";
import { useSave } from "@/lib/useSave";

type Kind = {
  name: string;
  help: string;
  words: ("title" | "accent" | "text" | "button" | "image_url")[];
  /** one names a repeated piece, label its main field; the server checks the same numbers. */
  items?: { one: string; label: string; min: number; max: number };
};

/** sectionKinds says what each part of the home page is called here and what can be changed in it. */
export const sectionKinds: Record<ShopSection["key"], Kind> = {
  frames: { name: "Frames with tabs", help: "Three rows of frames. Each tab shows the frames that match it. A tab without frames hides itself.", words: ["title", "accent"], items: { one: "tab", label: "Tab name", min: 1, max: 6 } },
  people: { name: "Men and women photos", help: "Two big photos. The menu under Eyeglasses and Sunglasses uses the same ones.", words: [], items: { one: "photo", label: "Word on the photo", min: 2, max: 2 } },
  lines: { name: "Moving lines", help: "Big text that drifts across the page.", words: [], items: { one: "line", label: "Line", min: 1, max: 3 } },
  spin: { name: "The girl who spins a frame", help: "She tries on random frames.", words: ["title", "accent", "text"] },
  shapes: { name: "Shapes", help: "The shape photos come from the Shapes page.", words: ["title", "accent"] },
  banner: { name: "Banner lower down", help: "Shows the banners you placed on \"Front page, lower down\" in Banners.", words: [] },
  sun: { name: "Sunglasses walk", help: "A photo and five sunglasses that move sideways.", words: ["title", "accent", "text", "button", "image_url"] },
  promises: { name: "Promises", help: "Short reasons to trust the shop. {exchange_days} turns into your exchange days.", words: [], items: { one: "promise", label: "Promise", min: 1, max: 4 } },
};

const wordLabels = { title: ["Title", 40], accent: ["Coloured end of the title", 24], text: ["Sentence", 160], button: ["Button", 22] } as const;
const input = "w-full rounded-md border border-neutral-300 px-3 py-2 font-normal";
const field = "grid content-start gap-1 text-sm font-bold";

/** SectionFields edits one section's words, photo and repeated pieces. */
export function SectionFields({ section, shapes, onChange }: { section: ShopSection; shapes: FrameShape[]; onChange: (part: Partial<ShopSection>) => void }) {
  const { words, items: repeat } = sectionKinds[section.key];
  const items = section.items ?? [];
  /** edit changes one repeated piece. */
  const edit = (index: number, part: Partial<ShopItem>) => onChange({ items: items.map((item, i) => (i === index ? { ...item, ...part } : item)) });
  return (
    <div className="mt-4 grid gap-4">
      {words.length ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {words.map((word) => word === "image_url" ? (
            <PhotoField key={word} url={section.image_url ?? ""} onChange={(image_url) => onChange({ image_url })} />
          ) : (
            <label key={word} className={`${field} ${word === "text" ? "sm:col-span-2" : ""}`}>{wordLabels[word][0]}
              <input className={input} maxLength={wordLabels[word][1]} value={section[word] ?? ""} onChange={(event) => onChange({ [word]: event.target.value })} />
            </label>
          ))}
        </div>
      ) : null}
      {repeat ? items.map((item, index) => (
        <fieldset key={index} className="grid gap-3 rounded-md border border-black/10 p-3 sm:grid-cols-2">
          <legend className="sr-only">{repeat.one} {index + 1}</legend>
          <label className={field}>{repeat.label}
            <input className={input} required maxLength={40} value={item.title} onChange={(event) => edit(index, { title: event.target.value })} />
          </label>
          {section.key === "promises" ? <label className={field}>Small text<input className={input} maxLength={90} value={item.text ?? ""} onChange={(event) => edit(index, { text: event.target.value })} /></label> : null}
          {section.key === "frames" || section.key === "people" ? (
            <label className={field}>For
              <select className={input} value={item.gender ?? ""} onChange={(event) => edit(index, { gender: event.target.value as ShopItem["gender"] })}><option value="">Everyone</option><option value="men">Men</option><option value="women">Women</option></select>
            </label>
          ) : null}
          {section.key === "people" ? <PhotoField url={item.image_url ?? ""} onChange={(image_url) => edit(index, { image_url })} /> : null}
          {section.key === "frames" ? <TabFields item={item} shapes={shapes} onChange={(part) => edit(index, part)} /> : null}
          {items.length > repeat.min ? <button type="button" className="min-h-11 w-fit text-sm font-bold text-red-700" onClick={() => onChange({ items: items.filter((_, i) => i !== index) })}>Remove this {repeat.one}</button> : null}
        </fieldset>
      )) : null}
      {repeat && items.length < repeat.max ? <button type="button" className="site-button button-secondary w-fit" onClick={() => onChange({ items: [...items, { title: "" }] })}>Add a {repeat.one}</button> : null}
    </div>
  );
}

/** TabFields chooses which frames a tab shows. */
function TabFields({ item, shapes, onChange }: { item: ShopItem; shapes: FrameShape[]; onChange: (part: Partial<ShopItem>) => void }) {
  return (
    <>
      <label className={field}>Kind
        <select className={input} value={item.type ?? ""} onChange={(event) => onChange({ type: event.target.value as ShopItem["type"] })}><option value="">Eyeglasses and sunglasses</option><option value="eyeglasses">Eyeglasses</option><option value="sunglasses">Sunglasses</option></select>
      </label>
      <label className={field}>Shape
        <select className={input} value={item.shape ?? ""} onChange={(event) => onChange({ shape: event.target.value })}><option value="">Any</option>{shapes.map((shape) => <option key={shape.key} value={shape.key}>{shape.name}</option>)}</select>
      </label>
      <label className={field}>Highest price in taka (empty = any)
        <input className={input} type="number" min={0} max={1000000} step={1} value={item.max_price || ""} onChange={(event) => onChange({ max_price: Math.round(Number(event.target.value)) || 0 })} />
      </label>
      <label className={field}>Materials, with commas (empty = any)
        <input className={input} maxLength={80} placeholder="metal, titanium" value={item.materials ?? ""} onChange={(event) => onChange({ materials: event.target.value })} />
      </label>
    </>
  );
}

/** PhotoField shows the photo in use and uploads another one. */
function PhotoField({ url, onChange }: { url: string; onChange: (url: string) => void }) {
  const state = useSave();
  /** upload stores a smaller copy of the chosen photo; the page still has to be saved. */
  function upload(file: File | undefined) {
    if (file) void state.save("Uploaded. Press Save home page to use it.", async () => onChange((await uploadBannerFile(file)).image));
  }
  return (
    <div className="grid content-start gap-2 text-sm">
      {url ? <img alt="The one in use" src={assetUrl(url)} className="h-36 w-full rounded-md object-cover" /> : null}
      <label className="cursor-pointer rounded-md border border-black/10 px-3 py-2 text-center font-bold focus-within:outline focus-within:outline-2">{state.busy ? "Uploading…" : url ? "Change photo" : "Add photo"}
        <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={state.busy} onChange={(event) => { upload(event.target.files?.[0]); event.target.value = ""; }} />
      </label>
      {state.done ? <span role="status">{state.done}</span> : null}
      {state.error ? <span role="alert" className="text-red-700">{state.error}</span> : null}
    </div>
  );
}
