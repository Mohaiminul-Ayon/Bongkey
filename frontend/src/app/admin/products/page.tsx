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

  function load() {
    adminRequest<ApiProduct[]>("/api/admin/products").then((items) => setProducts(items.map(toProduct))).catch((err) => setError(err.message));
  }

  useEffect(load, []);

  // remove asks first: deleting a product cannot be undone from the admin panel.
  async function remove(product: Product) {
    if (!product.id || !window.confirm(`Delete ${product.name} (${product.sku})? This cannot be undone. To hide it from the shop instead, edit it and untick Active.`)) return;
    setError("");
    try {
      await adminRequest(`/api/admin/products/${product.id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the product.");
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
        {error ? <p className="rounded-md bg-red-50 p-3 text-red-700">{error}</p> : null}
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
          <table className="w-full text-left text-sm sm:min-w-[760px]">
            <thead><tr className="border-b"><th className="p-4">Name</th><th className="hidden sm:table-cell">Price</th><th className="hidden sm:table-cell">Category</th><th className="hidden sm:table-cell">Stock</th><th className="hidden sm:table-cell">Status</th><th>Actions</th></tr></thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.slug} className="border-b">
                  <td className="p-4"><div className="flex items-center gap-3"><div className="admin-thumb">{product.imageUrl ? <img alt="" loading="lazy" src={assetUrl(product.imageUrl)} /> : null}</div><div className="font-black">{product.name}<span className="mt-1 block text-xs font-normal text-neutral-600">{product.parentProductId ? "Variant · " : "Base SKU · "}{product.sku} · {product.color} · {product.size}</span>{/* Phones hide the price, stock and status columns, so they show here instead. */}<span className="mt-1 block text-xs font-normal text-neutral-600 sm:hidden">{formatPrice(product.price)} · {product.stockQuantity} in stock · {product.isActive ? "Active" : "Inactive"}</span></div></div></td>
                  <td className="hidden sm:table-cell">{formatPrice(product.price)}</td>
                  <td className="hidden sm:table-cell">{product.category}</td>
                  <td className="hidden sm:table-cell">{product.stockQuantity} · {product.stockStatus}</td>
                  <td className="hidden sm:table-cell">{product.isActive ? "Active" : "Inactive"}</td>
                  <td className="whitespace-nowrap pr-2">
                    <Link className="inline-flex min-h-11 items-center px-2 font-black text-[#173c34]" href={`/admin/products/${product.id}/edit`}><EditLabel /></Link>
                    <OwnerOnly><button className="inline-flex min-h-11 items-center px-2 font-black text-red-600" onClick={() => void remove(product)}>Delete</button></OwnerOnly>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </AdminGuard>
  );
}

/** EditLabel names what this role can change on the product page. */
function EditLabel() {
  return useAdmin()?.role === "owner" ? "Edit" : "Stock";
}
