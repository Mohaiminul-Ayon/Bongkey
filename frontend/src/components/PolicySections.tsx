"use client";

import { useShop, withDays } from "@/lib/shop";

/** PolicySections shows the owner's policy text with the limits the server enforces. */
export function PolicySections() {
  const policy = useShop()?.policy;
  if (!policy) return <p role="status">Loading the policy…</p>;
  if (!policy.sections.length) return <p role="alert">The policy could not load. Please reload the page.</p>;
  return policy.sections.map((section, index) => (
    <div key={index} className="grid gap-2 border-t border-[var(--border)] pt-6">
      <h2 className="text-lg font-semibold">{withDays(section.title, policy)}</h2>
      <ul className="grid list-disc gap-1.5 pl-5 leading-7">
        {section.points.map((point, line) => <li key={line}>{withDays(point, policy)}</li>)}
      </ul>
    </div>
  ));
}
