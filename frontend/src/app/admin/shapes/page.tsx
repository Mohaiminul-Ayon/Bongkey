"use client";

import { useEffect, useState } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { adminRequest, adminUpload, fetchFrameShapes, setFrameShapeImage, shapePicture, toProduct, type ApiProduct, type FrameShape, type ShapeKind } from "@/lib/api";
import type { Product } from "@/lib/products";

const imageAccept = ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";
const sections: { key: ShapeKind; title: string; note: string }[] = [
  { key: "eyeglasses", title: "Eyeglasses", note: "Pictures for the Eyeglasses tab on the home page." },
  { key: "sunglasses", title: "Sunglasses", note: "Pictures for the Sunglasses tab on the home page." },
];

/** AdminShapesPage shows one home page tab at a time (Eyeglasses or Sunglasses buttons); each shape's picture there
 * is set on its own (upload, frame photo, or the site's drawing). */
export default function AdminShapesPage() {
  const [shapes, setShapes] = useState<FrameShape[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState<ShapeKind>("eyeglasses");

  useEffect(() => {
    fetchFrameShapes("reload").then(setShapes).catch(() => setMessage("Could not load shapes. Reload to retry."));
    adminRequest<ApiProduct[]>("/api/admin/products").then((items) => setProducts(items.map(toProduct))).catch(() => setProducts([]));
  }, []);

  // save stores one picture and updates that card; "" goes back to the drawing.
  async function save(shape: FrameShape, kind: ShapeKind, imageUrl: string) {
    setBusy(`${kind}-${shape.key}`);
    setMessage("");
    try {
      await setFrameShapeImage(shape.key, kind, imageUrl);
      const field = kind === "sunglasses" ? "sunglass_image_url" : "image_url";
      setShapes((current) => current?.map((item) => item.key === shape.key ? { ...item, [field]: imageUrl } : item) ?? null);
      setMessage(`${shape.name} ${kind} picture saved.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save the picture.");
    } finally {
      setBusy("");
    }
  }

  // upload sends the file through the product photo upload, then uses its stored path as the picture.
  async function upload(shape: FrameShape, kind: ShapeKind, file: File | undefined) {
    if (!file) return;
    setBusy(`${kind}-${shape.key}`);
    setMessage("");
    try {
      const result = await adminUpload("/api/admin/uploads/product-image", file);
      await save(shape, kind, result.url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not upload the picture.");
      setBusy("");
    }
  }

  return (
    <AdminGuard ownerOnly>
      <section className="mx-auto max-w-7xl px-4 py-8 md:px-6">
        <AdminNav />
        <div className="rounded-xl bg-white p-6 shadow-sm">
          <h1 className="text-3xl font-black">Shapes</h1>
          <p className="mt-1 text-sm text-neutral-600">The home page always shows all eight shapes on both tabs. Tick shapes on each product&apos;s edit page.</p>
          {message ? <p role="status" className="mt-3 text-sm font-bold">{message}</p> : null}
          <div className="mt-5 flex gap-2" role="group" aria-label="Pictures for">
            {sections.map((item) => (
              <button key={item.key} type="button" aria-pressed={kind === item.key} onClick={() => setKind(item.key)}
                className={`rounded-full border border-black/10 px-4 py-2 text-sm font-bold ${kind === item.key ? "bg-[#173c34] text-white" : ""}`}>{item.title}</button>
            ))}
          </div>
          {!shapes ? <p className="mt-4 text-sm">Loading shapes…</p> : sections.filter((section) => section.key === kind).map((section) => (
            <section key={section.key} className="mt-4" aria-label={section.title}>
              <p className="text-sm text-neutral-600">{section.note}</p>
              <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {shapes.map((shape) => {
                  const frames = products.filter((product) => !product.parentProductId && product.shapes?.includes(shape.key) && (product.shape === "sunglass") === (section.key === "sunglasses"));
                  // Only our own uploads can be a picture (the server refuses outside addresses).
                  const photos = frames.filter((product) => product.imageUrl?.startsWith("/uploads/products/"));
                  const picture = shapePicture(shape, section.key);
                  return (
                    <li key={shape.key} className="grid min-w-0 grid-cols-1 content-start gap-3 rounded-lg border border-black/10 p-4">
                      {/* The picture is absolutely placed so its own size never widens the square box. */}
                      <div className="relative aspect-square w-full overflow-hidden bg-[#f4f1ea]">
                        <img alt={`${shape.name} ${section.key} picture`} src={picture} className={`absolute inset-0 h-full w-full ${picture.endsWith(".svg") ? "object-contain p-[10%]" : "object-cover"}`} />
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <strong>{shape.name}</strong>
                        <span className="text-xs text-neutral-600">{frames.length} {frames.length === 1 ? "frame" : "frames"}</span>
                      </div>
                      <label className="cursor-pointer rounded-md border border-black/10 px-3 py-2 text-center text-sm font-bold">
                        {busy === `${section.key}-${shape.key}` ? "Saving…" : "Upload picture"}
                        <input type="file" accept={imageAccept} className="sr-only" disabled={busy !== ""} onChange={(event) => { void upload(shape, section.key, event.target.files?.[0]); event.target.value = ""; }} />
                      </label>
                      {photos.length > 0 ? (
                        <select aria-label={`${shape.name} ${section.key}: use a frame photo`} className="w-full min-w-0 rounded-md border px-2 py-2 text-sm" disabled={busy !== ""} value="" onChange={(event) => { if (event.target.value) void save(shape, section.key, event.target.value); }}>
                          <option value="">Or use a frame photo…</option>
                          {photos.map((product) => <option key={product.id} value={product.imageUrl}>{product.name}</option>)}
                        </select>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </section>
    </AdminGuard>
  );
}
