// Waziftak design-system primitives (Tailwind). Reused by the SSR job /
// company pages; the interactive board shares the same tokens in
// app/globals.css so both surfaces look like one product.
import Link from 'next/link';
import type { ReactNode } from 'react';

export function Badge({ children, tone = 'soft' }: { children: ReactNode; tone?: 'soft' | 'lime' | 'dark' | 'coral' }) {
  const tones = {
    soft: 'bg-[#fff8ea] text-ink border-[#e3d5bd]',
    lime: 'bg-lime-brand text-ink border-ink',
    dark: 'bg-ink text-white border-ink',
    coral: 'bg-coral text-white border-coral',
  } as const;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm font-bold ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-[26px] border border-[#e3d5bd] bg-card p-6 shadow-[0_2px_10px_#0c2b2e14] ${className}`}>
      {children}
    </div>
  );
}

export function SectionHeading({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="mb-5">
      <h2 className="flex items-center gap-3 text-2xl font-black text-ink sm:text-3xl">
        <span aria-hidden="true" className="h-[1.4em] w-2.5 shrink-0 rounded-full bg-gradient-to-b from-lime-brand to-coral" />
        {title}
      </h2>
      {sub ? <p className="mt-2 max-w-3xl leading-8 text-[#4c5b58]">{sub}</p> : null}
    </div>
  );
}

export function PrimaryLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border-2 border-ink bg-ink px-6 py-2.5 font-bold text-lime-brand shadow-sm transition hover:-translate-y-px hover:bg-ink-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-coral-dark"
    >
      {children}
    </Link>
  );
}

export function GhostLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border-2 border-ink bg-transparent px-6 py-2.5 font-bold text-ink transition hover:-translate-y-px hover:bg-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-coral-dark"
    >
      {children}
    </Link>
  );
}

export function DeveloperCredit() {
  return (
    <p className="developer-credit">
      <span lang="ar">تطوير: إسلام أبو حمر</span> · <span lang="en">Developed by Eslam Abuhamer</span> ·{' '}
      <a href="https://github.com/eslamabohamer" target="_blank" rel="noreferrer">
        github.com/eslamabohamer
      </a>
    </p>
  );
}
