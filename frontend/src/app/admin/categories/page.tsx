"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { adminRequest, fetchCategories, type Category } from "@/lib/api";
import { useSave } from "@/lib/useSave";

const input = "w-full rounded-md border border-neutral-300 px-3 py-2 font-normal";

/** AdminCategoriesPage lets the owner add, rename and delete the product groups. */
export default function AdminCategoriesPage() {
  return <AdminGuard ownerOnly><section className="mx-auto max-w-5xl px-4 py-8 md:px-6"><AdminNav /><CategoryList /></section></AdminGuard>;
}

/** CategoryList has one form to add a category and one per category to edit it. */
function CategoryList() {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [editing, setEditing] = useState(0);
  const { busy, done, error, save } = useSave();
  const [loadError, setLoadError] = useState("");
  useEffect(() => { fetchCategories().then(setCategories).catch((problem: Error) => setLoadError(problem.message)); }, []);

  /** submit adds a category, or saves the given one. Its web address stays, so links to it keep working. */
  async function submit(event: FormEvent<HTMLFormElement>, category?: Category) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = JSON.stringify({ name: data.get("name"), description: data.get("description"), slug: category?.slug ?? "" });
    const saved = await save(category ? "Category saved." : "Category added.", async () =>
      setCategories(await adminRequest<Category[]>(category ? `/api/admin/categories/${category.id}` : "/api/admin/categories", { method: category ? "PUT" : "POST", body })));
    if (saved && category) setEditing(0);
    if (saved && !category) form.reset();
  }

  /** remove deletes an empty category after the owner confirms it; the server refuses one that still has products. */
  function remove(category: Category) {
    if (!window.confirm(`Delete the category "${category.name}"? This cannot be undone.`)) return;
    void save("Category deleted.", async () => {
      await adminRequest(`/api/admin/categories/${category.id}`, { method: "DELETE" });
      setCategories((current) => current?.filter((item) => item.id !== category.id) ?? null);
    });
  }

  return (
    <div className="rounded-xl bg-white p-6 shadow-sm">
      <h1 className="text-3xl font-black">Categories</h1>
      <form className="mt-5 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(event) => void submit(event)}>
        <label className="grid gap-1 text-sm font-bold">Category name<input name="name" required maxLength={80} className={input} /></label>
        <label className="grid gap-1 text-sm font-bold">Description<input name="description" maxLength={300} className={input} /></label>
        <button disabled={busy} className="site-button button-primary disabled:opacity-50">Add</button>
      </form>
      {done ? <p role="status" className="mt-3 text-sm font-bold">{done}</p> : null}
      {error || loadError ? <p role="alert" className="mt-3 text-sm font-bold text-red-700">{error || loadError}</p> : null}
      {!categories && !loadError ? <p className="mt-5 text-sm">Loading…</p> : null}
      <ul className="mt-6 grid gap-3">
        {categories?.map((category) => (
          <li key={category.id} className="rounded-md border border-black/10 p-4">
            {editing === category.id ? (
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void submit(event, category)}>
                <label className="grid gap-1 text-sm font-bold">Category name<input name="name" required maxLength={80} defaultValue={category.name} className={input} autoFocus /></label>
                <label className="grid gap-1 text-sm font-bold">Description<input name="description" maxLength={300} defaultValue={category.description} className={input} /></label>
                <div className="flex gap-3"><button disabled={busy} className="site-button button-primary disabled:opacity-50">Save</button><button type="button" className="min-h-11 px-2 text-sm font-bold underline" onClick={() => setEditing(0)}>Cancel</button></div>
              </form>
            ) : (
              <div className="flex flex-wrap items-center gap-x-4">
                <span className="min-w-40 flex-1"><strong>{category.name}</strong>{category.description ? <span className="block text-sm text-neutral-600">{category.description}</span> : null}</span>
                <button type="button" className="min-h-11 px-2 text-sm font-bold underline" aria-label={`Edit ${category.name}`} onClick={() => setEditing(category.id)}>Edit</button>
                <button type="button" disabled={busy} className="min-h-11 px-2 text-sm font-bold text-red-700" aria-label={`Delete ${category.name}`} onClick={() => remove(category)}>Delete</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
