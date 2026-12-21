"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AdminGuard, OwnerOnly, useAdmin } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { adminRequest, assetUrl, toProduct, type ApiProduct } from "@/lib/api";
import { formatPrice, type Product } from "@/lib/products";

/** AdminProductsPage lists every base product and variant with its photo, stock and actions. */
export default function AdminProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  // Every word must appear somewhere, so "noor black" finds one colour of one frame.
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = products.filter((product) => {
    const text = [product.name, product.sku, product.color, product.category, product.material].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });

  function load() {
    adminRequest<ApiProduct[]>("/api/admin/products").then((items) => setProducts(items.map(toProduct))).catch((err) => setError(err.message));
  }

  useEffect(load, []);

  // remove asks first: deleting a product cannot be undone from the admin panel.
  async function remove(product: Product) {
    if (!product.id || !window.confirm(`Delete ${product.name} (${product.sku})? This cannot be undone. To hide it from the shop instead, switch off Show.`)) return;
    setError("");
    try {
      await adminRequest(`/api/admin/products/${product.id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the product.");
    }
  }

  /** setActive shows a product in the shop or hides it, without opening the form. */
  async function setActive(product: Product, active: boolean) {
    setError("");
    try {
      await adminRequest(`/api/admin/products/${product.id}/status`, { method: "PATCH", body: JSON.stringify({ is_active: active }) });
      setProducts((current) => current.map((item) => (item.id === product.id ? { ...item, isActive: active } : item)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the product.");
    }
  }

  return (
    <AdminGuard>
      <section className="mx-auto max-w-7xl px-4 py-8 md:px-6">
        <AdminNav />
        <div className="mb-6 flex items-center justify-between rounded-xl bg-white p-6 shadow-sm">
          <div><h1 className="text-3xl font-black">Products</h1><p className="mt-2 text-sm text-neutral-600">Manage Bongkey product catalog.</p></div>
          <OwnerOnly><Link className="rounded-md bg-neutral-950 px-5 py-3 font-black text-white" href="/admin/products/new">Add Product</Link></OwnerOnly>
        </div>
        <label className="mb-4 grid max-w-md gap-1 text-sm font-bold">Find a product
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, SKU, colour or category" className="rounded-md border border-neutral-300 bg-white px-3 py-2 font-normal" />
        </label>
        {error ? <p role="alert" className="mb-4 rounded-md bg-red-50 p-3 text-red-700">{error}</p> : null}
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
          <table className="w-full text-left text-sm sm:min-w-[760px]">
            <thead><tr className="border-b"><th className="p-4">Name</th><th className="hidden sm:table-cell">Price</th><th className="hidden sm:table-cell">Category</th><th className="hidden sm:table-cell">Stock</th><th className="hidden sm:table-cell">In the shop</th><th>Actions</th></tr></thead>
            <tbody>
              {shown.map((product) => (
                <tr key={product.slug} className="border-b">
                  <td className="p-4"><div className="flex items-center gap-3"><div className="admin-thumb">{product.imageUrl ? <img alt="" loading="lazy" src={assetUrl(product.imageUrl)} /> : null}</div><div className="font-black">{product.name}<span className="mt-1 block text-xs font-normal text-neutral-600">{product.parentProductId ? "Variant · " : "Base SKU · "}{product.sku} · {product.color} · {product.size}</span>{/* Phones hide the price, stock and status columns, so they show here instead. */}<span className="mt-1 block text-xs font-normal text-neutral-600 sm:hidden">{formatPrice(product.price)} · {product.stockQuantity} in stock</span><span className="sm:hidden"><ShowSwitch product={product} onChange={setActive} /></span></div></div></td>
                  <td className="hidden sm:table-cell">{formatPrice(product.price)}</td>
                  <td className="hidden sm:table-cell">{product.category}</td>
                  <td className="hidden sm:table-cell">{product.stockQuantity} · {product.stockStatus}</td>
                  <td className="hidden sm:table-cell"><ShowSwitch product={product} onChange={setActive} /></td>
                  <td className="whitespace-nowrap pr-2">
                    <Link className="inline-flex min-h-11 items-center px-2 font-black text-[#173c34]" href={`/admin/products/${product.id}/edit`}><EditLabel /></Link>
                    {product.parentProductId ? null : <OwnerOnly><Link className="inline-flex min-h-11 items-center px-2 font-black text-[#173c34]" href={`/admin/products/new?copy=${product.id}`}>Copy</Link></OwnerOnly>}
                    <OwnerOnly><button className="inline-flex min-h-11 items-center px-2 font-black text-red-600" onClick={() => void remove(product)}>Delete</button></OwnerOnly>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {words.length && !shown.length ? <p className="p-5 text-sm text-neutral-600">No product matches this search.</p> : null}
        </div>
      </section>
    </AdminGuard>
  );
}

/** ShowSwitch is the owner's on/off for the shop; a moderator only reads it. */
function ShowSwitch({ product, onChange }: { product: Product; onChange: (product: Product, active: boolean) => void }) {
  if (useAdmin()?.role !== "owner") return <>{product.isActive ? "Shown" : "Hidden"}</>;
  return (
    <label className="inline-flex min-h-11 items-center gap-2 text-sm font-normal">
      <input type="checkbox" role="switch" className="size-5" checked={Boolean(product.isActive)} aria-label={`Show ${product.name} (${product.sku}) in the shop`} onChange={(event) => onChange(product, event.target.checked)} />{product.isActive ? "Shown" : "Hidden"}
    </label>
  );
}

/** EditLabel names what this role can change on the product page. */
function EditLabel() {
  return useAdmin()?.role === "owner" ? "Edit" : "Stock";
}
