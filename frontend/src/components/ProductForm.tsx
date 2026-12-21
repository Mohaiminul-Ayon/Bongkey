"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { OwnerOnly, useAdmin } from "@/components/AdminGuard";
import { ProductQuickFill } from "@/components/ProductQuickFill";
import { assetUrl, adminRequest, adminUpload, fetchCategories, fetchFrameShapes, type Category, type FrameShape } from "@/lib/api";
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

// ProductForm sends the loaded stock count so stale admin edits cannot overwrite a sale.
export function ProductForm({ product }: ProductFormProps) {
  const router = useRouter();
  const isOwner = useAdmin()?.role === "owner";
  const formRef = useRef<HTMLFormElement>(null);
  // The AI answer this product started from; sending it back lets the server learn from the changes.
  const [suggestionId, setSuggestionId] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [shapeOptions, setShapeOptions] = useState<FrameShape[]>([]);
  const [error, setError] = useState("");
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? "");
  const [tryOnImageUrl, setTryOnImageUrl] = useState(product?.tryOnImageUrl ?? "");
  const [gallery, setGallery] = useState<string[]>(product?.galleryUrls ?? []);
  const [uploading, setUploading] = useState<"product" | "try-on" | "gallery" | "">("");
  const [uploadMessage, setUploadMessage] = useState("");

  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => setCategories([]));
    fetchFrameShapes().then(setShapeOptions).catch(() => setShapeOptions([]));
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
        setUploadMessage("Product image uploaded successfully.");
      } else {
        setTryOnImageUrl(result.url);
        setUploadMessage("Try-on mockup uploaded successfully.");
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

  /** addPhotos uploads a new product's photos together: the first empty place is the cover, the rest are extra photos. */
  async function addPhotos(files: File[]) {
    const room = maxGalleryPhotos - gallery.length + (imageUrl ? 0 : 1);
    if (files.length > room) {
      setError(`You can add ${room} more photo${room === 1 ? "" : "s"}.`);
      return null;
    }
    setError("");
    setUploadMessage("");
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload photo");
      return null;
    } finally {
      // Photos that finished before a failure are kept.
      setImageUrl(cover);
      setGallery(extra);
      setUploading("");
    }
  }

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
    try {
      await adminRequest(product?.id ? `/api/admin/products/${product.id}` : "/api/admin/products", {
        method: product?.id ? "PUT" : "POST",
        body: JSON.stringify(body),
      });
      router.push("/admin/products");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save product");
    }
  }

  return (
    <>
    {product ? null : <ProductQuickFill formRef={formRef} photos={[imageUrl, ...gallery].filter(ownPhoto)} uploading={uploading !== ""} onAddPhotos={addPhotos} onSuggestion={setSuggestionId} />}
    {/* data-ai marks a box the AI filled; it goes away when a person changes that box. */}
    <form ref={formRef} onInput={(event) => { delete (event.target as HTMLElement).dataset.ai; }} onSubmit={submit}
      className="grid gap-5 rounded-xl bg-white p-6 shadow-sm [&_[data-ai]]:outline-2 [&_[data-ai]]:outline-dashed [&_[data-ai]]:outline-amber-600">
      {error ? <p className="rounded-md bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Field name="name" label="Product name" value={product?.name} />
        <Field name="sku" label="SKU (optional for new product)" value={product?.sku} />
        <Field name="slug" label="Slug" value={product?.slug} />
        <Field name="price" label="Price" type="number" value={product?.price} />
        <Field name="old_price" label="Old price" type="number" value={product?.oldPrice ?? 0} />
        <Field name="stock_quantity" label="Stock quantity" type="number" value={product?.stockQuantity ?? 0} />
        <Field name="low_stock_threshold" label="Low-stock alert at (0 = off)" type="number" value={product?.lowStockThreshold ?? 0} />
        <Select name="category_id" label="Category" value={product?.categoryId} options={categories.map((c) => [String(c.id), c.name])} />
        <Select name="gender" label="Gender" value={product?.gender?.toLowerCase()} options={[["men", "Men"], ["women", "Women"], ["unisex", "Unisex"]]} />
        <Select name="brand_tier" label="Brand tier" value={product?.brandTier === "Mid-range" ? "mid_range" : product?.brandTier?.toLowerCase()} options={[["budget", "Budget"], ["mid_range", "Mid-range"], ["premium", "Premium"]]} />
        <Select name="frame_type" label="Frame type" value={product ? frameTypeValue(product.frameType) : undefined} options={[["blue_cut", "Blue-cut"], ["sunglass", "Sunglass"], ["prescription_ready", "Prescription-ready"], ["premium_frame", "Premium frame"]]} />
        <Field name="material" label="Material" value={product?.material} />
        <Field name="color" label="Color" value={product?.color} />
        <Field name="size" label="Size" value={product?.size} />
        <Field name="lens_width" label="Lens width" value={product?.lensWidth} />
        <Field name="bridge_width" label="Bridge width" value={product?.bridgeWidth} />
        <Field name="temple_length" label="Temple length" value={product?.templeLength} />
      </div>
      {product?.parentProductId ? null : <fieldset className="grid gap-2">
        <legend className="text-sm font-bold">Shapes (tick every shape that fits; the frame shows under each one)</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {shapeOptions.map((shape) => (
            <label key={shape.key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="shapes" value={shape.key} defaultChecked={product?.shapes?.includes(shape.key)} />
              {shape.name}
            </label>
          ))}
        </div>
      </fieldset>}
      {uploadMessage ? <p className="rounded-md bg-[#f0f7f4] p-3 text-sm font-bold text-[#173c34]">{uploadMessage}</p> : null}
      <div className="grid gap-4 md:grid-cols-2">
        <ImageUpload
          label="Product Display Image"
          helper="Shown on product cards and the product page. Best: a landscape photo (about 4:3, e.g. 1600×1200) with the frame centred on a plain background, so nothing is cut off."
          url={imageUrl}
          uploading={uploading === "product"}
          buttonLabel="Upload Product Image"
          inputId="product-image-upload"
          onUrlChange={setImageUrl}
          onUpload={(file) => uploadImage(file, "product")}
        />
        {/* The server takes try-on pictures from the owner only. */}
        <OwnerOnly><ImageUpload
          label="Try-On Mockup Image"
          helper="Upload a front-facing transparent eyewear mockup image for best try-on result."
          url={tryOnImageUrl}
          uploading={uploading === "try-on"}
          buttonLabel="Upload Try-On Mockup Image"
          inputId="try-on-mockup-upload"
          onUrlChange={setTryOnImageUrl}
          onUpload={(file) => uploadImage(file, "try-on")}
        /></OwnerOnly>
      </div>
      <GalleryEditor urls={gallery} uploading={uploading === "gallery"} onChange={setGallery} onUpload={(files) => void uploadGallery(files)} />
      <label className="grid gap-2 text-sm font-black">Description<textarea name="description" className="min-h-28 rounded-md border px-4 py-3 font-normal" defaultValue={product?.description} /></label>
      {isOwner ? <div className="flex flex-wrap gap-5">
        <label className="font-bold"><input name="is_featured" type="checkbox" defaultChecked={product?.isFeatured} /> Featured</label>
        <label className="font-bold"><input name="is_active" type="checkbox" defaultChecked={product?.isActive ?? true} /> Active</label>
      </div> : <p className="text-sm text-neutral-600">After you save, the product stays hidden until the owner checks the price and shows it in the shop.</p>}
      <button className="rounded-md bg-neutral-950 px-5 py-3 font-black text-white" type="submit">Save Product</button>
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

function ImageUpload({
  label,
  helper,
  url,
  uploading,
  buttonLabel,
  inputId,
  onUrlChange,
  onUpload,
}: {
  label: string;
  helper: string;
  url: string;
  uploading: boolean;
  buttonLabel: string;
  inputId: string;
  onUrlChange: (url: string) => void;
  onUpload: (file?: File) => void;
}) {
  return (
    <div className="grid gap-3 rounded-lg border border-black/10 bg-neutral-50 p-4">
      <div>
        <p className="text-sm font-black text-neutral-950">{label}</p>
        <p className="mt-1 text-xs font-semibold leading-5 text-neutral-600">{helper}</p>
      </div>
      <div className="flex min-h-44 items-center justify-center overflow-hidden rounded-md border border-dashed border-neutral-300 bg-white">
        {url ? (
          <img alt={`${label} preview`} className="max-h-56 w-full object-contain p-3" src={assetUrl(url)} />
        ) : (
          <span className="px-4 text-center text-sm font-bold text-neutral-400">No image uploaded</span>
        )}
      </div>
      <label htmlFor={inputId} className={`cursor-pointer rounded-md px-4 py-3 text-center text-sm font-black text-white ${uploading ? "bg-neutral-500" : "bg-neutral-950"}`}>
        {uploading ? "Uploading..." : buttonLabel}
        <input id={inputId} className="hidden" type="file" accept={imageAccept} disabled={uploading} onChange={(event) => onUpload(event.target.files?.[0])} />
      </label>
      <label className="grid gap-2 text-xs font-black text-neutral-700">
        Image URL
        <input className="rounded-md border bg-white px-3 py-2 font-normal" value={url} onChange={(event) => onUrlChange(event.target.value)} placeholder="Optional image URL" />
      </label>
    </div>
  );
}


function Field({ name, label, value, type = "text" }: { name: string; label: string; value?: string | number; type?: string }) {
  return <label className="grid gap-2 text-sm font-black">{label}<input name={name} type={type} className="rounded-md border px-4 py-3 font-normal" defaultValue={value} /></label>;
}

function Select({ name, label, value, options }: { name: string; label: string; value?: string | number; options: Array<[string, string]> }) {
  return (
    <label className="grid gap-2 text-sm font-black">{label}
      <select key={`${name}-${value ?? ""}-${options.length}`} name={name} className="rounded-md border px-4 py-3 font-normal" defaultValue={value ?? ""}>
        <option value="">Select</option>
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

// frameTypeValue maps a saved frame type to its option; a new product starts empty so a preset or the AI can fill it.
function frameTypeValue(value?: string) {
  const normalized = value?.toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  if (normalized === "blue_cut" || normalized === "sunglass" || normalized === "premium_frame" || normalized === "prescription_ready") {
    return normalized;
  }
  return "prescription_ready";
}
