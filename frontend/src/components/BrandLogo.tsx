import { useId } from "react";

type BrandLogoProps = {
  size?: "sm" | "lg";
};

/** BrandLogo draws the Bongkey monogram and wordmark in the current text color so it follows light and dark mode.
 * A champagne copy of the wordmark shows only through a moving band, which reads as a slow metallic shine. */
export function BrandLogo({ size = "sm" }: BrandLogoProps) {
  // Unique per logo (header and footer both draw one); React's id characters are not valid inside url(#...).
  const id = `bk-shine-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
  return (
    <svg aria-label="Bongkey — see life clearly" className={`brand-logo brand-logo--${size}`} role="img" viewBox="0 0 220 64">
      <defs>
        <linearGradient id={`${id}-band`} x1="0" x2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="220" height="64">
          <rect className="brand-logo-shine" x="0" y="0" width="40" height="64" fill={`url(#${id}-band)`} />
        </mask>
      </defs>
      <circle cx="30" cy="32" r="26" fill="currentColor" />
      <text className="brand-logo-mark" x="30" y="43" textAnchor="middle">b</text>
      <text className="brand-logo-name" x="66" y="32">BONGKEY</text>
      <text className="brand-logo-name brand-logo-name--shine" x="66" y="32" mask={`url(#${id})`} aria-hidden="true">BONGKEY</text>
      <text className="brand-logo-tagline" x="67" y="50">see life clearly</text>
    </svg>
  );
}
