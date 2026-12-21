"use client";

import { useEffect, useState } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { ProductForm } from "@/components/ProductForm";
import { adminRequest, toProduct, type ApiProduct } from "@/lib/api";
import type { Product } from "@/lib/products";

/** NewProductPage adds a product, empty or filled from another one (?copy=id). */
export default function NewProductPage() {
  return <AdminGuard ownerOnly><section className="mx-auto max-w-5xl px-4 py-8 md:px-6"><AdminNav /><NewProduct /></section></AdminGuard>;
}

/** NewProduct reads the product to copy first. Its photos, code and stock are its own, so they start empty. */
function NewProduct() {
  const [source, setSource] = useState<Product | null | undefined>(undefined);
  const [error, setError] = useState("");
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("copy");
    if (!id) return setSource(null);
    adminRequest<ApiProduct[]>("/api/admin/products").then((items) => {
      const item = items.find((product) => String(product.id) === id);
      if (!item) setError("The product to copy was not found. Fill in the form instead.");
      setSource(item ? { ...toProduct(item), id: undefined, sku: "", slug: "", imageUrl: "", tryOnImageUrl: "", galleryUrls: [], stockQuantity: 0 } : null);
    }).catch((problem: Error) => { setError(problem.message); setSource(null); });
  }, []);
  return (
    <div>
      <h1 className="text-3xl font-black">Add new product</h1>
      {source ? <p className="mt-2 text-sm text-neutral-600">Copied from {source.name}. Change the name, then add its own photos and stock.</p> : null}
      {error ? <p role="alert" className="mt-2 text-sm font-bold text-red-700">{error}</p> : null}
      <div className="mt-6">{source === undefined ? <p>Loading…</p> : <ProductForm product={source ?? undefined} />}</div>
    </div>
  );
}
