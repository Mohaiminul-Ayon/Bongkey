"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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
        className="wish-button"
        aria-pressed={saved}
        aria-label={saved ? `Remove ${product.name} from saved` : `Save ${product.name}`}
        onClick={() => wishlist.toggle(product.slug)}
      >
        <span aria-hidden="true">{saved ? "♥" : "♡"}</span>
      </button>
      <Link className="product-card-link" href={`/products/${product.slug}`}>
        <ProductVisual compact product={product} badge={sellable ? undefined : "Sold out"} />
        <div className="product-card-body">
          <div className="product-card-row">
            <h3 className="product-card-name">{product.name}</h3>
            <p className={`product-card-price${off ? " on-sale" : ""}`}>
              <strong>{formatPrice(product.price)}</strong>
              {product.oldPrice && off ? (
                <span className="product-card-was">
                  <del>{formatPrice(product.oldPrice)}</del>
                  <span className="sale-badge">-{off}%</span>
                </span>
              ) : null}
            </p>
          </div>
          <p className="product-card-detail">{product.material} · {product.color}</p>
        </div>
      </Link>
      {/* On mouse screens the buttons rise over the photo on hover; touch screens show them under the card. */}
      {!sellable ? <div className="card-actions"><button type="button" className="site-button button-secondary card-add" disabled>Out of stock</button></div> : (
        <div className="card-actions">
          <button
            type="button"
            className="site-button button-secondary card-add"
            data-added={added || undefined}
            disabled={atLimit}
            aria-label={`Add ${product.name} to bag`}
            onClick={() => {
              addItem(sellable);
              setAdded(true);
              openBag();
            }}
          >
            {atLimit ? "All in bag" : added ? <span className="added-note">Added ✓</span> : "Add to bag"}
          </button>
          {/* Still works when all stock is in the bag: buyNow adds nothing then and the bag opens. */}
          <button type="button" className="site-button button-secondary card-buy" aria-label={`Buy ${product.name} now`}
            onClick={() => { buyNow(sellable); router.push("/cart"); }}>Buy now</button>
        </div>
      )}
    </article>
  );
}
