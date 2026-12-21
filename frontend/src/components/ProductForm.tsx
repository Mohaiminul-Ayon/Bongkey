"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { OwnerOnly, useAdmin } from "@/components/AdminGuard";
import { ProductQuickFill } from "@/components/ProductQuickFill";
import { VoiceButton } from "@/components/VoiceButton";
import { assetUrl, adminRequest, adminUpload, fetchAutofillStatus, fetchCategories, fetchFrameShapes, type Category, type FrameShape } from "@/lib/api";
import type { Product } from "@/lib/products";
import { shrinkPhoto } from "@/lib/shrinkPhoto";

// The server allows the same number (catalog.MaxGalleryPhotos).
const maxGalleryPhotos = 6;
const imageAccept = ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";

type ProductFormProps = {
  product?: Product;
};

// ownPhoto tells our uploads from outside addresses; galleries and the AI accept only our own.
const ownPhoto = (url: string) => url.startsWith("/uploads/products/");

/** ProductForm adds or edits one product; a product without an id is a copy to add. It sends the loaded stock count, so
 * an old form cannot overwrite a sale. */
export function ProductForm({ product }: ProductFormProps) {
  const router = useRouter();
  const isOwner = useAdmin()?.role === "owner";
  const formRef = useRef<HTMLFormElement>(null);
  // The AI answer this product started from; sending it back lets the server learn from the changes.
  const [suggestionId, setSuggestionId] = useState(0);
  const [aiOn, setAiOn] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [shapeOptions, setShapeOptions] = useState<FrameShape[]>([]);
  const [error, setError] = useState("");
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? "");
  const [tryOnImageUrl, setTryOnImageUrl] = useState(product?.tryOnImageUrl ?? "");
  const [gallery, setGallery] = useState<string[]>(product?.galleryUrls ?? []);
  const [uploading, setUploading] = useState<"product" | "try-on" | "gallery" | "">("");
  const [uploadMessage, setUploadMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => setCategories([]));
    fetchFrameShapes().then(setShapeOptions).catch(() => setShapeOptions([]));
    fetchAutofillStatus().then((status) => setAiOn(status.enabled)).catch(() => setAiOn(false));
  }, []);

  useEffect(() => {
    setImageUrl(product?.imageUrl ?? "");
    setTryOnImageUrl(product?.tryOnImageUrl ?? "");
    setGallery(product?.galleryUrls ?? []);
  }, [product?.imageUrl, product?.tryOnImageUrl, product?.galleryUrls]);

  async function uploadImage(file: File | undefined, type: "product" | "try-on") {
    if (!file) return;
    setError("");
    setUploadMessage("");
    setUploading(type);
    try {
      const path = type === "product" ? "/api/admin/uploads/product-image" : "/api/admin/uploads/try-on-mockup";
      // A try-on picture needs its transparent background, so it is never redrawn as a JPEG.
      const result = await adminUpload(path, type === "product" ? await shrinkPhoto(file) : file);
      if (type === "product") {
        setImageUrl(result.url);
        setUploadMessage("Photo uploaded. Save the product to keep it.");
      } else {
        setTryOnImageUrl(result.url);
        setUploadMessage("Try-on photo uploaded. Save the product to keep it.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload image");
    } finally {
      setUploading("");
    }
  }

  // uploadGallery uploads the chosen extra photos one by one, keeping those that finished if a later one fails.
  async function uploadGallery(files: File[]) {
    if (files.length === 0) return;
    const room = maxGalleryPhotos - gallery.length;
    if (files.length > room) {
      setError(`You can add ${room} more photo${room === 1 ? "" : "s"} (${maxGalleryPhotos} at most).`);
      return;
    }
    setError("");
    setUploadMessage("");
    setUploading("gallery");
    try {
      for (const file of files) {
        const result = await adminUpload("/api/admin/uploads/product-image", await shrinkPhoto(file));
        setGallery((current) => [...current, result.url]);
      }
      setUploadMessage("Extra photos uploaded. Save the product to keep them.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload photo");
    } finally {
      setUploading("");
    }
  }

  /** addPhotos uploads a new product's photos together and returns all of them: the first empty place is the main photo,
   * the rest are extra photos. A failure is thrown for the panel that asked, and photos that finished are kept. */
  async function addPhotos(files: File[]) {
    const room = maxGalleryPhotos - gallery.length + (imageUrl ? 0 : 1);
    if (files.length > room) throw new Error(`You can add ${room} more photo${room === 1 ? "" : "s"}.`);
    setUploading("gallery");
    let cover = imageUrl;
    const extra = [...gallery];
    try {
      for (const file of files) {
        const { url } = await adminUpload("/api/admin/uploads/product-image", await shrinkPhoto(file));
        if (cover) extra.push(url);
        else cover = url;
      }
      return [cover, ...extra].filter(ownPhoto);
    } finally {
      setImageUrl(cover);
      setGallery(extra);
      setUploading("");
    }
  }

  /** addToDescription puts spoken words after the text that is there, and marks the box as changed by a person. */
  function addToDescription(text: string) {
    const area = formRef.current?.elements.namedItem("description") as HTMLTextAreaElement | null;
    if (!area) return;
    area.value = [area.value.trim(), text].filter(Boolean).join(" ");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  }

  /** submit saves the whole form and returns to the list. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const categoryId = Number(form.get("category_id"));
    if (!categoryId) {
      setError("Please select a category.");
      return;
    }
    const body = {
      category_id: categoryId,
      name: formString(form, "name"),
      sku: formString(form, "sku"),
      slug: formString(form, "slug"),
      description: formString(form, "description"),
      price: formNumber(form, "price"),
      old_price: formNumber(form, "old_price"),
      stock_quantity: formNumber(form, "stock_quantity"),
      expected_stock_quantity: product?.id ? (product.stockQuantity ?? 0) : undefined,
      low_stock_threshold: formNumber(form, "low_stock_threshold"),
      brand_tier: formString(form, "brand_tier"),
      frame_type: formString(form, "frame_type"),
      gender: formString(form, "gender"),
      material: formString(form, "material"),
      color: formString(form, "color"),
      size: formString(form, "size"),
      lens_width: formString(form, "lens_width"),
      bridge_width: formString(form, "bridge_width"),
      temple_length: formString(form, "temple_length"),
      image_url: imageUrl,
      try_on_image_url: tryOnImageUrl,
      gallery_urls: gallery,
      // A colour option is listed under its main frame, so it keeps its saved shapes and shows no boxes.
      shapes: product?.parentProductId ? (product.shapes ?? []) : form.getAll("shapes").map(String),
      is_featured: form.get("is_featured") === "on",
      is_active: form.get("is_active") === "on",
      suggestion_id: suggestionId,
    };
    setSaving(true);
    try {
      await adminRequest(product?.id ? `/api/admin/products/${product.id}` : "/api/admin/products", {
        method: product?.id ? "PUT" : "POST",
        body: JSON.stringify(body),
      });
      router.push("/admin/products");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save product");
      setSaving(false);
    }
  }

  return (
    <>
    {product?.id ? null : <ProductQuickFill formRef={formRef} enabled={aiOn} copied={Boolean(product)} photos={[imageUrl, ...gallery].filter(ownPhoto)} uploading={uploading !== ""} onAddPhotos={addPhotos} onSuggestion={setSuggestionId} />}
    {/* data-ai marks a box the AI filled, data-mine one a person decided; only a person's
        note may change the second. */}
    <form ref={formRef} onSubmit={submit} onInput={(event) => { const { dataset } = event.target as HTMLElement; delete dataset.ai; dataset.mine = "1"; }}
      className="grid gap-6 rounded-xl bg-white p-6 shadow-sm [&_[data-ai]]:outline-2 [&_[data-ai]]:outline-dashed [&_[data-ai]]:outline-amber-600">
      <div className="grid items-start gap-4 md:grid-cols-2">
        <Field name="name" label="Product name" value={product?.name} required />
        <Select name="category_id" label="Category" value={product?.categoryId} required options={categories.map((c) => [String(c.id), c.name])} />
        <Field name="price" label="Price (৳)" type="number" min={1} value={product?.price} required />
        <Field name="old_price" label="Old price (৳), crossed out in the shop. 0 = no sale" type="number" min={0} value={product?.oldPrice ?? 0} />
        <Field name="stock_quantity" label="Pairs in stock" type="number" min={0} value={product?.stockQuantity ?? 0} required />
        <Select name="frame_type" label="Kind" value={frameTypeValue(product?.frameType)} options={[["prescription_ready", "Eyeglasses"], ["blue_cut", "Eyeglasses, blue-cut"], ["premium_frame", "Eyeglasses, premium"], ["sunglass", "Sunglasses"]]} />
        <Select name="gender" label="For" value={product?.gender?.toLowerCase() ?? "unisex"} options={[["unisex", "Everyone"], ["men", "Men"], ["women", "Women"]]} />
        <Field name="color" label="Colour" value={product?.color} />
        <Field name="material" label="Material" value={product?.material} />
        <Field name="size" label="Size (Small, Medium or Large)" value={product?.size} />
      </div>
      {product?.parentProductId ? null : <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-bold">Shapes: tick every one that fits. The frame shows under each.</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {shapeOptions.map((shape) => (
            <label key={shape.key} className="flex min-h-8 items-center gap-2 text-sm">
              <input type="checkbox" name="shapes" value={shape.key} defaultChecked={product?.shapes?.includes(shape.key)} />
              {shape.name}
            </label>
          ))}
        </div>
      </fieldset>}
      <ImageUpload
        label="Main photo"
        helper="Shows on the cards and first on the product page. Best: a sideways photo (about 1600×1200) with the frame in the middle of a plain background."
        url={imageUrl}
        uploading={uploading === "product"}
        inputId="product-image-upload"
        onRemove={() => setImageUrl("")}
        onUpload={(file) => uploadImage(file, "product")}
      />
      <GalleryEditor urls={gallery} uploading={uploading === "gallery"} onChange={setGallery} onUpload={(files) => void uploadGallery(files)} />
      <div className="grid gap-2">
        <label className="grid gap-2 text-sm font-black">Description<textarea name="description" className="min-h-28 rounded-md border px-4 py-3 font-normal" defaultValue={product?.description} /></label>
        {aiOn ? <VoiceButton english onText={addToDescription} /> : null}
      </div>
      <details className="rounded-lg border border-black/10 p-4">
        <summary className="cursor-pointer font-bold">More details: measurements, SKU, low-stock alert, try-on photo</summary>
        <div className="mt-4 grid items-start gap-4 md:grid-cols-2">
          <Field name="lens_width" label="Lens width" value={product?.lensWidth} placeholder="52 mm" />
          <Field name="bridge_width" label="Bridge width" value={product?.bridgeWidth} placeholder="18 mm" />
          <Field name="temple_length" label="Temple length" value={product?.templeLength} placeholder="140 mm" />
          <Select name="brand_tier" label="Price group" value={product?.brandTier === "Mid-range" ? "mid_range" : product?.brandTier?.toLowerCase() ?? "budget"} options={[["budget", "Budget"], ["mid_range", "Mid-range"], ["premium", "Premium"]]} />
          <Field name="low_stock_threshold" label="Warn me when this many are left (0 = never)" type="number" min={0} value={product?.lowStockThreshold ?? 0} />
          <Field name="sku" label="SKU (your own code; empty = made for you)" value={product?.sku} />
          <Field name="slug" label="Web address (empty = made from the name)" value={product?.slug} />
        </div>
        {/* The server takes try-on photos from the owner only. */}
        <OwnerOnly><div className="mt-4">
          <ImageUpload
            label="Try-on photo"
            helper="A front photo of the frame with a transparent background."
            url={tryOnImageUrl}
            uploading={uploading === "try-on"}
            inputId="try-on-mockup-upload"
            onRemove={() => setTryOnImageUrl("")}
            onUpload={(file) => uploadImage(file, "try-on")}
          />
        </div></OwnerOnly>
      </details>
      {isOwner ? <div className="flex flex-wrap gap-x-6 gap-y-2">
        <label className="flex min-h-11 items-center gap-2 font-bold"><input name="is_active" type="checkbox" className="size-5" defaultChecked={product?.isActive ?? true} />Show in the shop</label>
        <label className="flex min-h-11 items-center gap-2 font-bold"><input name="is_featured" type="checkbox" className="size-5" defaultChecked={product?.isFeatured} />Featured: comes first on the home page</label>
      </div> : <p className="text-sm text-neutral-600">After you save, the product is hidden until the owner checks the price and shows it in the shop.</p>}
      {/* Messages sit beside the button, so they are in view when it is pressed. */}
      {uploadMessage ? <p role="status" className="rounded-md bg-[#f0f7f4] p-3 text-sm font-bold text-[#173c34]">{uploadMessage}</p> : null}
      {error ? <p role="alert" className="rounded-md bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}
      <button className="site-button button-primary disabled:opacity-50" type="submit" disabled={saving || uploading !== ""}>{saving ? "Saving…" : "Save product"}</button>
    </form>
    </>
  );
}

/** GalleryEditor lists a frame's extra photos with move and remove buttons; the first one shows right after the cover. */
function GalleryEditor({ urls, uploading, onChange, onUpload }: {
  urls: string[];
  uploading: boolean;
  onChange: (urls: string[]) => void;
  onUpload: (files: File[]) => void;
}) {
  // move swaps a photo with its neighbour so the owner can set the display order.
  function move(index: number, step: -1 | 1) {
    const next = [...urls];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    onChange(next);
  }
  const full = urls.length >= maxGalleryPhotos;

  return (
    <div className="grid gap-3 rounded-lg border border-black/10 bg-neutral-50 p-4">
      <div>
        <p className="text-sm font-black text-neutral-950">More photos ({urls.length}/{maxGalleryPhotos})</p>
        <p className="mt-1 text-xs font-semibold leading-5 text-neutral-600">Side, angle, folded or on-face photos of this colour. Shown after the display image on the product page. Each colour has its own photos.</p>
      </div>
      {urls.length > 0 ? (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-6">
          {urls.map((url, index) => (
            <li key={`${url}-${index}`} className="grid gap-1 rounded-md border border-neutral-200 bg-white p-2">
              <img alt={`Extra photo ${index + 1}`} className="aspect-square w-full object-contain" src={assetUrl(url)} />
              <div className="flex justify-between gap-1 text-sm font-black">
                <button type="button" aria-label={`Move photo ${index + 1} left`} disabled={index === 0} onClick={() => move(index, -1)} className="rounded border px-2 disabled:opacity-30">←</button>
                <button type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => onChange(urls.filter((_, i) => i !== index))} className="rounded border px-2 text-red-700">×</button>
                <button type="button" aria-label={`Move photo ${index + 1} right`} disabled={index === urls.length - 1} onClick={() => move(index, 1)} className="rounded border px-2 disabled:opacity-30">→</button>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      <label htmlFor="gallery-upload" className={`rounded-md px-4 py-3 text-center text-sm font-black text-white ${uploading || full ? "bg-neutral-500" : "cursor-pointer bg-neutral-950"}`}>
        {uploading ? "Uploading..." : full ? "6 photos added" : "Upload more photos"}
        <input id="gallery-upload" className="hidden" type="file" multiple accept={imageAccept} disabled={uploading || full}
          onChange={(event) => { onUpload(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
      </label>
    </div>
  );
}

/** ImageUpload shows one photo with upload and remove. */
function ImageUpload({ label, helper, url, uploading, inputId, onRemove, onUpload }: {
  label: string;
  helper: string;
  url: string;
  uploading: boolean;
  inputId: string;
  onRemove: () => void;
  onUpload: (file?: File) => void;
}) {
  return (
    <div className="grid gap-3 rounded-lg border border-black/10 bg-neutral-50 p-4">
      <div>
        <p className="text-sm font-black text-neutral-950">{label}</p>
        <p className="mt-1 text-xs font-semibold leading-5 text-neutral-600">{helper}</p>
      </div>
      {url ? <img alt={`${label} preview`} className="max-h-56 w-full rounded-md bg-white object-contain p-3" src={assetUrl(url)} /> : null}
      <div className="flex gap-2">
        <label htmlFor={inputId} className={`flex-1 cursor-pointer rounded-md px-4 py-3 text-center text-sm font-black text-white ${uploading ? "bg-neutral-500" : "bg-neutral-950"}`}>
          {uploading ? "Uploading..." : url ? "Change photo" : "Upload photo"}
          <input id={inputId} className="hidden" type="file" accept={imageAccept} disabled={uploading} onChange={(event) => { onUpload(event.target.files?.[0]); event.target.value = ""; }} />
        </label>
        {url ? <button type="button" className="min-h-11 px-3 text-sm font-bold text-red-700" onClick={onRemove}>Remove</button> : null}
      </div>
    </div>
  );
}

type FieldProps = { name: string; label: string; value?: string | number; type?: string; min?: number; placeholder?: string; required?: boolean };

/** Field is one labelled input. */
function Field({ label, value, type = "text", ...input }: FieldProps) {
  return <label className="grid gap-2 text-sm font-black">{label}<input type={type} className="rounded-md border px-4 py-3 font-normal" defaultValue={value} {...input} /></label>;
}

/** Select is one labelled choice; required ones start empty, so nothing is chosen by accident. */
function Select({ name, label, value, options, required }: { name: string; label: string; value?: string | number; options: Array<[string, string]>; required?: boolean }) {
  return (
    <label className="grid gap-2 text-sm font-black">{label}
      <select key={`${name}-${value ?? ""}-${options.length}`} name={name} required={required} className="rounded-md border px-4 py-3 font-normal" defaultValue={value || ""}>
        {required ? <option value="">Choose</option> : null}
        {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </select>
    </label>
  );
}

function formString(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

function formNumber(form: FormData, name: string) {
  const value = Number(form.get(name));
  return Number.isFinite(value) ? value : 0;
}

function frameTypeValue(value?: string) {
  const normalized = value?.toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  if (normalized === "blue_cut" || normalized === "sunglass" || normalized === "premium_frame" || normalized === "prescription_ready") {
    return normalized;
  }
  return "prescription_ready";
}
