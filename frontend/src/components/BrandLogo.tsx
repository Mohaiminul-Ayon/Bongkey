/** BrandLogo is the round "b" (the whole logo, owner's choice). It is a mask filled with the text colour, so it follows
 * bright and dark mode and the photo behind the menu. */
export function BrandLogo({ size = "sm" }: { size?: "sm" | "lg" }) {
  return <span role="img" aria-label="Bongkey" className={`brand-logo brand-logo--${size}`} />;
}
