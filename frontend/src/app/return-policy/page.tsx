import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Return & exchange policy · Bongkey" };

// The rules here must match the server's returns package (problems 7 days, exchange 15 days, refunds for problems only).
const sections: { title: string; points: string[] }[] = [
  {
    title: "Check your parcel at delivery",
    points: [
      "Please open the parcel in front of the delivery person.",
      "If something is wrong, hand it back right away. You pay nothing more, because you already paid for delivery once.",
    ],
  },
  {
    title: "If you refuse a good parcel",
    points: ["If nothing is wrong and you refuse the parcel, the delivery charge you paid is not refunded."],
  },
  {
    title: "If your frame is out of stock",
    points: ["If we can't find your frame after you order, you can wait for it or cancel. If you cancel, we refund everything you paid, delivery charge included."],
  },
  {
    title: "Exchange a frame (change of mind)",
    points: [
      "You can exchange sunglasses or a frame without lenses for another one. Ask within 15 days of delivery and tell us why you want to change it.",
      "Each order can be exchanged once.",
      "Send your frame back to us first. We check that it is clean, with no scratches or damage, then call you to choose the new one.",
      "The new frame reaches you 5 to 7 days after that.",
      "A pricier frame: you pay the difference. A cheaper frame: the difference is not given back.",
      "A change of mind is an exchange only. We don't give the money back.",
    ],
  },
  {
    title: "Defect, wrong colour or wrong item",
    points: [
      "Tell us within 7 days of delivery what happened, with at least one photo. We replace the frame, or refund it if we can't.",
      "After 7 days we can still exchange a frame without lenses, but not refund it.",
      "A refund is paid by bKash within 15 days of your request.",
    ],
  },
  {
    title: "Wrong lens power",
    points: [
      "If you think the power doesn't match your prescription, tell us within 7 days of delivery and send the glasses to us.",
      "We check them against the prescription on your order. If the mistake is ours, we remake the lenses free and pay the courier both ways.",
      "If the power matches your prescription, we send the same glasses back and you pay the courier both ways.",
    ],
  },
  {
    title: "Glasses with lenses",
    points: [
      "Glasses with lenses are made for you, so they can't be exchanged for a change of mind.",
      "If the frame has a defect or is the wrong one, tell us within 7 days. The lens price is taken off a refund.",
    ],
  },
  {
    title: "Courier charge",
    points: [
      "If the mistake is ours (a defect, the wrong item or the wrong power), we pay the courier both ways.",
      "For a change of mind, you pay the courier both ways: sending your frame back and sending you the new one.",
      "The delivery charge you paid for the original order is not refunded, unless we had no stock.",
    ],
  },
  {
    title: "How to ask",
    points: [
      "Open the return request page, enter your order number and the phone you ordered with, and tell us what you need.",
      "Tell us what happened and add photos. We call you to agree a solution, and you can chat with us on WhatsApp.",
    ],
  },
];

/** ReturnPolicyPage is the plain-language return, exchange and refund policy linked from the footer, account,
 * checkout and payment pages. */
export default function ReturnPolicyPage() {
  return (
    <section className="mx-auto grid max-w-3xl gap-8 px-4 py-12 md:px-6">
      <div className="grid gap-3">
        <p className="kicker">Help</p>
        <h1 className="display text-4xl">Return &amp; exchange policy</h1>
        <p className="text-[var(--muted)]">Short and simple: what you can exchange or return, for how long, and who pays the courier.</p>
      </div>
      {sections.map((section) => (
        <div key={section.title} className="grid gap-2 border-t border-[var(--border)] pt-6">
          <h2 className="text-lg font-semibold">{section.title}</h2>
          <ul className="grid list-disc gap-1.5 pl-5 text-[15px] leading-7">
            {section.points.map((point) => <li key={point}>{point}</li>)}
          </ul>
        </div>
      ))}
      <div className="border-t border-[var(--border)] pt-6">
        <Link href="/return-request" className="site-button button-primary">Request a return or exchange</Link>
      </div>
    </section>
  );
}
