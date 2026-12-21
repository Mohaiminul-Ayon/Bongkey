"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";
import { assetUrl, fetchFrameShapes, fetchProducts, shapePicture, type FrameShape, type ShapeKind, type ShopItem } from "@/lib/api";
import { useShop } from "@/lib/shop";
import { formatPrice, matchesGender, matchesType, type Product } from "@/lib/products";

export type MenuKey = "eyeglasses" | "sunglasses" | "men" | "women" | "new" | "shapes";

/** menus are the header's links, in order. Each works as a plain link too, for touch screens. */
export const menus: { key: MenuKey; label: string; href: string }[] = [
  { key: "eyeglasses", label: "Eyeglasses", href: "/products?type=eyeglasses" },
  { key: "sunglasses", label: "Sunglasses", href: "/products?type=sunglasses" },
  { key: "men", label: "Men", href: "/products?gender=men" },
  { key: "women", label: "Women", href: "/products?gender=women" },
  { key: "new", label: "New", href: "/products" },
  { key: "shapes", label: "Shapes", href: "/#shapes" },
];

type Tile = { href: string; image?: string; name: string; note: string };
type Row = { label: string; tiles: Tile[] };
type Filter = { type?: ShapeKind; gender?: "men" | "women"; shape?: string; min?: number; max?: number };

/** priceSteps splits today's prices into up to three groups of about the same size, at round numbers. */
function priceSteps(products: Product[]): { name: string; min?: number; max?: number }[] {
  const prices = products.map((product) => product.price).sort((a, b) => a - b);
  const [low, high] = [1 / 3, 2 / 3].map((part) => Math.round((prices[Math.floor(prices.length * part)] ?? 0) / 500) * 500);
  if (!low) return [];
  if (low === high) return [{ name: `Up to ${formatPrice(low)}`, max: low }, { name: `From ${formatPrice(low)}`, min: low }];
  return [{ name: `Up to ${formatPrice(low)}`, max: low }, { name: `${formatPrice(low)} to ${formatPrice(high)}`, min: low, max: high }, { name: `From ${formatPrice(high)}`, min: high }];
}

/** rowsFor builds one menu's rows from the live catalog. A filter without frames gets no tile, so none leads to an empty page. */
function rowsFor(menu: MenuKey, products: Product[], shapes: FrameShape[], people: ShopItem[]): Row[] {
  const find = (filter: Filter) => products.filter((product) => matchesType(product, filter.type ?? "") && matchesGender(product, filter.gender ?? "")
    && (!filter.shape || product.shapes?.includes(filter.shape)) && product.price >= (filter.min ?? 0) && product.price <= (filter.max ?? Infinity));

  // group is a tile that opens the shop with a filter and says how many frames it holds.
  const group = (name: string, filter: Filter, image?: string): Tile[] => {
    const found = find(filter);
    if (!found.length) return [];
    const query = new URLSearchParams(Object.entries(filter).map(([key, value]) => [key, String(value)]));
    return [{ href: `/products?${query}`, image: image ?? assetUrl(found.find((product) => product.imageUrl)?.imageUrl), name, note: `${found.length} ${found.length === 1 ? "frame" : "frames"}` }];
  };
  const byShape = (type: ShapeKind, gender?: Filter["gender"]): Row => ({
    label: gender ? (type === "sunglasses" ? "Sunglasses" : "Eyeglasses") : "By shape",
    tiles: shapes.flatMap((shape) => {
      const picture = shapePicture(shape, type);
      // Until the owner uploads a shape's photo, a real frame of that shape says more than the line drawing.
      return group(shape.name, { type, ...(gender ? { gender } : {}), shape: shape.key }, picture.endsWith(".svg") ? undefined : picture)
        .map((tile) => ({ ...tile, image: tile.image || picture }));
    }),
  });
  const frames = (label: string, list: Product[]): Row => ({
    label,
    tiles: list.slice(0, 4).map((product) => ({ href: `/products/${product.slug}`, image: assetUrl(product.imageUrl), name: product.name, note: formatPrice(product.price) })),
  });
  // picks are the owner's featured frames first, then the newest.
  const picks = (filter: Filter) => frames("Our picks", find(filter).sort((a, b) => Number(b.isFeatured ?? false) - Number(a.isFeatured ?? false)));

  const rows: Record<MenuKey, () => Row[]> = {
    eyeglasses: () => kind("eyeglasses"),
    sunglasses: () => kind("sunglasses"),
    men: () => [byShape("eyeglasses", "men"), byShape("sunglasses", "men"), picks({ gender: "men" })],
    women: () => [byShape("eyeglasses", "women"), byShape("sunglasses", "women"), picks({ gender: "women" })],
    new: () => [frames("Just in", products), frames("New eyeglasses", find({ type: "eyeglasses" })), frames("New sunglasses", find({ type: "sunglasses" }))],
    shapes: () => [{ ...byShape("eyeglasses"), label: "Eyeglasses" }, { ...byShape("sunglasses"), label: "Sunglasses" }],
  };
  /** kind is the menu of one frame type. */
  function kind(type: ShapeKind): Row[] {
    return [
      { label: "Buying for", tiles: [...people.flatMap((item) => group(item.title, { type, ...(item.gender ? { gender: item.gender } : {}) }, assetUrl(item.image_url))), ...group("Everyone", { type })] },
      byShape(type),
      { label: "By price", tiles: priceSteps(find({ type })).flatMap(({ name, ...range }) => group(name, { type, ...range })) },
      picks({ type }),
    ];
  }
  return rows[menu]().filter((row) => row.tiles.length > 0);
}

// The last answer shows at once when a menu opens again; every opening still asks for the current frames and prices.
let last: { products: Product[]; shapes: FrameShape[] } = { products: [], shapes: [] };

/** MegaMenu is the see-through panel under a header link: rows on the left, photo tiles on the right. */
export function MegaMenu({ menu }: { menu: MenuKey }) {
  const [catalog, setCatalog] = useState(last);
  const [picked, setPicked] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([fetchProducts(), fetchFrameShapes()])
      .then(([products, shapes]) => {
        last = { products, shapes };
        if (active) setCatalog(last);
      })
      // The header's links still work without the panel's tiles.
      .catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => setPicked(0), [menu]);

  // The same photos as the home page's men and women tiles.
  const people = useShop()?.home.find((section) => section.key === "people")?.items ?? [];
  const rows = rowsFor(menu, catalog.products, catalog.shapes, people);
  if (!rows.length) return null;
  const row = rows[picked] ?? rows[0];
  return (
    <div className="mega" id="shop-menu">
      <div className="mega-rows">
        {rows.map((item, index) => (
          <button key={item.label} type="button" aria-pressed={item === row} onPointerEnter={(event) => { if (event.pointerType === "mouse") setPicked(index); }} onClick={() => setPicked(index)}>{item.label}</button>
        ))}
        <Link className="site-button button-secondary" href={menus.find((item) => item.key === menu)?.href ?? "/products"}>See all</Link>
      </div>
      {/* The key replays the entrance when the row changes. */}
      <div key={`${menu}-${row.label}`} className="mega-tiles" data-many={row.tiles.length > 4 || undefined}>
        {row.tiles.map((tile, index) => (
          <Link key={tile.href + tile.name} className="mega-tile" href={tile.href} style={{ "--i": index } as CSSProperties}>
            <span>{tile.image ? <img alt="" src={tile.image} draggable={false} /> : null}</span>
            <b>{tile.name}</b><small>{tile.note}</small>
          </Link>
        ))}
      </div>
    </div>
  );
}
