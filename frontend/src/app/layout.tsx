import type { Metadata } from "next";
import { Anek_Bangla, Anek_Latin } from "next/font/google";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { CartProvider } from "@/lib/cart";
import { BagPanel } from "@/components/BagPanel";
import { AssistantGirl } from "@/components/assistant/AssistantGirl";
import { AssistantProvider } from "@/components/assistant/AssistantProvider";
import { ScrollEffects } from "@/components/ScrollEffects";
import { CustomerProvider } from "@/lib/customer";
import { WishlistProvider } from "@/lib/wishlist";
import "./globals.css";

// Anek Latin and Anek Bangla are one design for both scripts; the width axis gives the narrow headings. Both are SIL Open
// Font License: free for commercial use. Bangla is not preloaded: only the ৳ sign and Bangla text use it.
const latin = Anek_Latin({ subsets: ["latin"], axes: ["wdth"], variable: "--font-latin" });
const bangla = Anek_Bangla({ subsets: ["bengali"], axes: ["wdth"], variable: "--font-bangla", preload: false });

export const metadata: Metadata = {
  title: "Bongkey Eyewear",
  description: "Budget to premium eyewear in Bangladesh.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${latin.variable} ${bangla.variable}`} suppressHydrationWarning>
      <head>
        {/* Runs before paint: the visitor's saved choice wins; with none, follow the phone or computer setting. */}
        <script dangerouslySetInnerHTML={{ __html: "(function(){var t;try{t=localStorage.getItem('bongkey-theme')}catch(e){}if(t!=='dark'&&t!=='light'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t})()" }} />
      </head>
      <body>
        <CartProvider>
          <WishlistProvider>
            <CustomerProvider>
              <AssistantProvider>
                <Header />
                <main className="min-h-screen">{children}</main>
                <Footer />
                <BagPanel />
                <AssistantGirl />
                <ScrollEffects />
              </AssistantProvider>
            </CustomerProvider>
          </WishlistProvider>
        </CartProvider>
      </body>
    </html>
  );
}
