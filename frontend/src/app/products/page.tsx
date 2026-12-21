"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ProductCard } from "@/components/ProductCard";
import { ProductGridSkeleton } from "@/components/ProductGridSkeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { WideBanner } from "@/components/WideBanner";
import { fetchFrameShapes, fetchProducts, shapePicture, type Banner, type CatalogFilter, type FrameShape, type ShapeKind } from "@/lib/api";
import { formatPrice, matchesGender, matchesType, type Product } from "@/lib/products";

const frameTypes: { key: ShapeKind | ""; label: string }[] = [
  { key: "", label: "All frames" },
  { key: "eyeglasses", label: "Eyeglasses" },
  { key: "sunglasses", label: "Sunglasses" },
];
// Men's and women's views both keep unisex frames; any other gender value shows everything.
const genders: { key: "men" | "women"; label: string }[] = [{ key: "men", label: "Men" }, { key: "women", label: "Women" }];

// The menu needs a non-empty value for every option, so "newest" stands for "no sort in the URL".
const sortOptions = [
  { value: "newest", label: "Newest" },
  { value: "price_asc", label: "Price: low to high" },
  { value: "price_desc", label: "Price: high to low" },
];

/** wholeTaka reads a positive whole-taka URL value; anything else means "no limit". */
function wholeTaka(value: string | null) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

// The slider moves in ৳100 steps; its top end is the dearest frame on the site right now, rounded up to a step.
const priceStep = 100;
const toStep = (value: number) => Math.max(priceStep, Math.ceil(value / priceStep) * priceStep);

/** ProductsPage waits for the URL's filters before rendering the catalog. */
export default function ProductsPage() {
  return <Suspense fallback={<section className="catalog-page" />}><Catalog /></Suspense>;
}

/** Catalog keeps type, price range and sort in the URL so the view can be shared and survives a reload. */
function Catalog() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const type = searchParams.get("type") ?? "";
  const current = frameTypes.find((item) => item.key === type) ?? frameTypes[0];
  const shapeKey = searchParams.get("shape") ?? "";
  const gender = genders.find((item) => item.key === searchParams.get("gender"));
  const minPrice = wholeTaka(searchParams.get("min"));
  const maxPrice = wholeTaka(searchParams.get("max"));
  const sortParam = searchParams.get("sort");
  const sort = sortParam === "price_asc" || sortParam === "price_desc" ? sortParam : undefined;

  const [products, setProducts] = useState<Product[]>([]);
  const [shapes, setShapes] = useState<FrameShape[]>([]);
  const [error, setError] = useState("");
  // True while a fetch is in flight: the first load shows skeleton cards, later refilters dim the current cards.
  const [loading, setLoading] = useState(true);
  // topPrice is read once from the whole catalog, so the scale does not shrink as the list filters; a shared
  // link with a higher max still fits.
  const [topPrice, setTopPrice] = useState<number | null>(null);
  const ceiling = toStep(Math.max(topPrice ?? 0, maxPrice ?? 0));
  // The handles' positions while dragging; the URL (and the list) changes only when a handle is let go.
  const [range, setRange] = useState<[number, number]>([minPrice ?? 0, maxPrice ?? ceiling]);

  useEffect(() => {
    fetchProducts().then((items) => setTopPrice(Math.max(0, ...items.map((item) => item.price)))).catch(() => setTopPrice(0));
    fetchFrameShapes().then(setShapes).catch(() => setShapes([]));
  }, []);

  // Keep the handles in step when the URL changes from outside the slider (header links, back button, reset).
  useEffect(() => { setRange([minPrice ?? 0, maxPrice ?? ceiling]); }, [minPrice, maxPrice, ceiling]);

  useEffect(() => {
    let active = true;
    const filter: CatalogFilter = { minPrice, maxPrice, sort };
    setError("");
    setLoading(true);
    fetchProducts(filter)
      .then((items) => { if (active) setProducts(items); })
      .catch(() => { if (active) setError("Products are unavailable right now. Please try again later."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [minPrice, maxPrice, sort]);

  /** go rewrites the URL with the given changes; the effect above then refetches. */
  function go(changes: Record<string, string | undefined>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    const query = params.toString();
    router.push(query ? `/products?${query}` : "/products", { scroll: false });
  }

  /** applyPrice filters by the released handles; a handle at either end means no limit on that side. */
  function applyPrice([low, high]: number[]) {
    go({ min: low > 0 ? String(low) : undefined, max: high < ceiling ? String(high) : undefined });
  }

  /** resetFilters clears shape, price and sort but keeps the chosen frame type and gender. */
  function resetFilters() {
    go({ shape: undefined, min: undefined, max: undefined, sort: undefined });
  }

  const shape = shapes.find((item) => item.key === shapeKey);
  const shown = products.filter((product) => matchesType(product, current.key) && matchesGender(product, gender?.key ?? "") && (!shape || product.shapes?.includes(shape.key)));
  const filtered = Boolean(shape || minPrice || maxPrice || sort);
  // "Men's round sunglasses", "Round frames", "Women": the filters read as one name.
  const words = [gender ? `${gender.label}’s` : "", shape?.name ?? "", current.key || "frames"].filter(Boolean).join(" ").toLowerCase();
  const title = !shape && !current.key ? gender?.label ?? "All frames" : words.charAt(0).toUpperCase() + words.slice(1);
  // Each plain view has its own banner place; a view narrowed further shows none, so the frames come first.
  const place: Banner["place"] | null = shape || (gender && current.key) ? null : gender?.key ?? (current.key || "all");
  // hrefWith is this view's link with one filter changed, for the type tabs, men and women, and the shape chips.
  const hrefWith = (name: "type" | "shape" | "gender", value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(name, value);
    else params.delete(name);
    const query = params.toString();
    return query ? `/products?${query}` : "/products";
  };

  return (
    <>
    {place ? <WideBanner place={place} /> : null}
    <section className="catalog-page">
      <div className="catalog-head">
        <h1 className="display">{title}</h1>
        <span className="catalog-count" aria-live="polite">{shown.length} {shown.length === 1 ? "frame" : "frames"}</span>
      </div>
      <nav aria-label="Frame type" className="tab-pills">
        {frameTypes.map((item) => (
          <Link key={item.key} aria-current={item.key === current.key ? "page" : undefined} href={hrefWith("type", item.key)}>{item.label}</Link>
        ))}
        {/* A second press on Men or Women shows everyone's frames again. */}
        {genders.map((item) => (
          <Link key={item.key} aria-current={item.key === gender?.key ? "page" : undefined} href={hrefWith("gender", item.key === gender?.key ? "" : item.key)}>{item.label}</Link>
        ))}
      </nav>

      <div className="catalog-tools">
      {shapes.length > 0 ? (
        <nav aria-label="Frame shape" className="shape-chips">
          {/* A second press on the chosen shape clears it. */}
          {shapes.map((item) => (
            <Link key={item.key} scroll={false} aria-current={item.key === shape?.key ? "page" : undefined} className="shape-chip" href={hrefWith("shape", item.key === shape?.key ? "" : item.key)}>
              <span><img alt="" src={shapePicture(item, current.key || "eyeglasses")} loading="lazy" /></span>{item.name}
            </Link>
          ))}
        </nav>
      ) : <span />}

        <div role="group" aria-labelledby="price-range-label" className="price-filter">
          <div className="price-filter-head">
            <span id="price-range-label">Price</span>
            <output aria-live="polite">{formatPrice(range[0])} – {formatPrice(range[1])}</output>
          </div>
          {topPrice === null ? <div className="h-5" aria-hidden="true" /> : (
            <Slider min={0} max={ceiling} step={priceStep} minStepsBetweenThumbs={1} value={range} thumbLabels={["Minimum price", "Maximum price"]}
              onValueChange={(value) => setRange([value[0], value[1]])} onValueCommit={applyPrice} />
          )}
          <div className="price-tools">
          <Select value={sort ?? "newest"} onValueChange={(value) => go({ sort: value === "newest" ? undefined : value })}>
            <SelectTrigger aria-label="Sort by" className="w-[200px] rounded-full bg-[var(--surface)] px-4 text-base text-foreground shadow-none data-[size=default]:h-[44px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="start" className="rounded-xl">
              {sortOptions.map((option) => <SelectItem key={option.value} value={option.value} className="rounded-lg py-2 text-base">{option.label}</SelectItem>)}
            </SelectContent>
          </Select>
          {filtered ? <button className="price-reset" type="button" onClick={resetFilters}>Reset filters</button> : null}
          </div>
        </div>
      </div>

      {error ? <p role="alert" className="empty-note">{error}</p> : null}
      {!error && !loading && shown.length === 0 && (products.length > 0 || filtered) ? (
        <div className="empty-note">
          {minPrice || maxPrice
            ? `No ${words} between ${formatPrice(minPrice ?? 0)} and ${maxPrice ? formatPrice(maxPrice) : "any price"}.`
            : `No ${words} yet.`}
          {filtered ? <> <button className="price-reset" type="button" onClick={resetFilters}>Reset filters</button></> : null}
        </div>
      ) : null}
      {loading && products.length === 0 && !error ? <ProductGridSkeleton /> : (
        <div className="product-grid" aria-busy={loading} data-refreshing={loading || undefined}>
          {shown.map((product) => <ProductCard key={product.slug} product={product} />)}
        </div>
      )}
    </section>
    </>
  );
}
