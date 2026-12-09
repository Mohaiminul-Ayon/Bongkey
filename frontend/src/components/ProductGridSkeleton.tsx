/** ProductGridSkeleton holds the grid's shape while products load, so the page does not jump when the cards arrive.
 * It is decorative; the grid's container carries aria-busy for assistive tech. */
export function ProductGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="product-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="card-skeleton">
          <span className="card-skeleton-photo" />
          <span className="card-skeleton-line" />
          <span className="card-skeleton-line card-skeleton-line--short" />
          <span className="card-skeleton-button" />
        </div>
      ))}
    </div>
  );
}
