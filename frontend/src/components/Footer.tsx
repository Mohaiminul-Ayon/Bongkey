"use client";

import { Mail, MapPin, MessageCircle, Phone, Truck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import type { ShopSettings } from "@/lib/api";
import { useShop } from "@/lib/shop";
import { useWhatsApp } from "@/lib/whatsapp";

const columns = [
  { title: "Shop", links: [["All eyewear", "/products"], ["Eyeglasses", "/products?type=eyeglasses"], ["Sunglasses", "/products?type=sunglasses"], ["Men", "/products?gender=men"], ["Women", "/products?gender=women"]] },
  { title: "Shop by shape", links: [["Round", "/products?shape=round"], ["Cat-eye", "/products?shape=cat_eye"], ["Square", "/products?shape=square"], ["Rectangle", "/products?shape=rectangle"], ["Aviator", "/products?shape=aviator"]] },
  { title: "Help", links: [["Track your order", "/track"], ["Returns & exchanges", "/return-policy"], ["Make a return request", "/return-request"], ["Your bag", "/cart"], ["Wishlist", "/wishlist"]] },
];

const socials: { name: string; key: keyof ShopSettings["contact"]; icon: ReactNode }[] = [
  { name: "Facebook", key: "facebook", icon: <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" /> },
  { name: "Instagram", key: "instagram", icon: <><rect x="2" y="2" width="20" height="20" rx="5" /><circle cx="12" cy="12" r="4" /><path d="M17.5 6.5h.01" /></> },
  { name: "YouTube", key: "youtube", icon: <><rect x="2" y="5" width="20" height="14" rx="4" /><path d="m10 9 5 3-5 3z" /></> },
  { name: "TikTok", key: "tiktok", icon: <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" /> },
];

/** Footer lists the shop's pages, the owner's contact details (an empty one is not shown) and payment choices. It shows on shop pages only and never links to
 * the admin or to a customer's account. */
export function Footer() {
  const admin = usePathname().startsWith("/admin");
  const contact = useShop()?.contact;
  const chat = useWhatsApp();
  if (admin) return null;
  const follow = socials.filter((social) => contact?.[social.key]);
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <Link aria-label="Bongkey home" href="/"><BrandLogo /></Link>
          <p className="footer-description">{contact?.about}</p>
          {follow.length > 0 ? (
            <ul className="footer-social" aria-label="Follow us">
              {follow.map((social) => (
                <li key={social.name}><a aria-label={social.name} href={contact?.[social.key]} target="_blank" rel="noopener noreferrer">
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{social.icon}</svg>
                </a></li>
              ))}
            </ul>
          ) : null}
        </div>
        {columns.map((column) => (
          <nav key={column.title} aria-label={column.title}>
            <h2>{column.title}</h2>
            <ul className="footer-links">
              {column.links.map(([label, href]) => <li key={href}><Link href={href}>{label}</Link></li>)}
            </ul>
          </nav>
        ))}
        <div className="footer-contact">
          <h2>Need help?</h2>
          <ul className="footer-links">
            {contact?.phone ? <li><a href={`tel:${contact.phone}`}><Phone aria-hidden="true" size={16} />{contact.phone}</a></li> : null}
            {chat ? <li><a href={chat("Hi Bongkey, I need some help.")} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden="true" size={16} />WhatsApp</a></li> : null}
            {contact?.email ? <li><a href={`mailto:${contact.email}`}><Mail aria-hidden="true" size={16} />{contact.email}</a></li> : null}
            {contact?.address ? <li><span><MapPin aria-hidden="true" size={16} />{contact.address}</span></li> : null}
          </ul>
          <Link className="footer-track" href="/track"><Truck aria-hidden="true" size={18} />Track your order</Link>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} Bongkey. All rights reserved.</span>
        <span className="footer-pay">We accept <strong>Cash on delivery</strong> <strong>bKash</strong></span>
      </div>
    </footer>
  );
}
