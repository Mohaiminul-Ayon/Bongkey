"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Check, Heart, ShoppingBag } from "lucide-react";
import { ProductVisual } from "@/components/ProductVisual";
import { useCart } from "@/lib/cart";
import { discountPercent, formatPrice, type Product } from "@/lib/products";
import { useWishlist } from "@/lib/wishlist";

type ProductCardProps = { product: Product };

/** ProductCard leads with the photo and opens the product; Add to bag puts the frame straight in the bag and Buy now
 * takes it (frame only) to the bag page, the first step before checkout and payment.
 * Each colour is uploaded as its own product (owner decision 2026-11-12), so the card never asks to choose options. */
export function ProductCard({ product }: ProductCardProps) {
  const router = useRouter();
  const { items, addItem, buyNow, openBag } = useCart();
  const wishlist = useWishlist();
  const [added, setAdded] = useState(false);
  // The same default the product page uses: this frame if in stock, else its first in-stock option.
  const sellable = (product.stockQuantity ?? 0) > 0 ? product : product.variants?.find((option) => (option.stockQuantity ?? 0) > 0);
  // Every bag line of this frame (with or without lenses) uses the same stock.
  const inBag = items.filter((item) => item.product.slug === sellable?.slug).reduce((sum, item) => sum + item.quantity, 0);
  const atLimit = sellable !== undefined && inBag >= (sellable.stockQuantity ?? 0);
  const saved = wishlist.has(product.slug);
  const off = discountPercent(product.price, product.oldPrice);

  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(false), 2000);
    return () => window.clearTimeout(timer);
  }, [added]);

  return (
    <article className="product-card">
      <button
        type="button"
        className="card-round card-save"
        aria-pressed={saved}
        aria-label={saved ? `Remove ${product.name} from saved` : `Save ${product.name}`}
        onClick={() => wishlist.toggle(product.slug)}
      >
        <Heart aria-hidden="true" />
      </button>
      {/* The round bag button and Buy now slide in over the photo on mouse screens; touch screens always show them. */}
      {sellable ? (
        <button
          type="button"
          className="card-round card-add"
          data-added={added || undefined}
          disabled={atLimit}
          aria-label={atLimit ? `All ${product.name} frames in stock are in your bag` : `Add ${product.name} to bag`}
          title={atLimit ? "All in bag" : "Add to bag"}
          onClick={() => {
            addItem(sellable);
            setAdded(true);
            openBag();
          }}
        >
          {added ? <Check aria-hidden="true" /> : <ShoppingBag aria-hidden="true" />}
        </button>
      ) : null}
      <Link className="product-card-link" href={`/products/${product.slug}`}>
        {off ? <span className="sale-badge">-{off}%</span> : null}
        <ProductVisual product={product} badge={sellable ? undefined : "Sold out"} />
        <div className="product-card-body">
          <h3 className="product-card-name">{product.name}</h3>
          <p className="product-card-price">
            <strong>{formatPrice(product.price)}</strong>
            {product.oldPrice && off ? <del>{formatPrice(product.oldPrice)}</del> : null}
          </p>
          <p className="product-card-detail">{product.material} · {product.color}</p>
        </div>
      </Link>
      {/* Still works when all stock is in the bag: buyNow adds nothing then and the bag opens. */}
      {sellable ? (
        <div className="card-buy-place">
          <button type="button" className="site-button button-secondary card-buy" aria-label={`Buy ${product.name} now`}
            onClick={() => { buyNow(sellable); router.push("/cart"); }}>Buy now</button>
        </div>
      ) : null}
    </article>
  );
}
