import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJob } from '@/server/seo-data';
import { Badge, DeveloperCredit, GhostLink, PrimaryLink } from '@/components/ui';

export const runtime = 'nodejs';
export const revalidate = 900;

const SITE = 'https://waziftak-jobs.vercel.app';
const fmt = (n: number) => new Intl.NumberFormat('en-US').format(n);

export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> },
): Promise<Metadata> {
  const { id } = await params;
  const job: any = await getJob(decodeURIComponent(id));
  if (!job) return { title: 'وظيفة غير متاحة' };
  const title = `${job.title} — ${job.company}`;
  const description = String(job.description || '').replace(/\s+/g, ' ').slice(0, 180);
  return {
    title,
    description,
    alternates: { canonical: `/jobs/${encodeURIComponent(job.id)}` },
    openGraph: {
      type: 'article',
      title: `${title} | وظيفتك Waziftak`,
      description,
      url: `${SITE}/jobs/${encodeURIComponent(job.id)}`,
      images: [{ url: '/og-image.jpg', width: 1200, height: 630, alt: 'وظيفتك | Waziftak' }],
    },
  };
}

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job: any = await getJob(decodeURIComponent(id));
  if (!job) notFound();

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: job.title,
    description: job.description,
    datePosted: job.publishedAt || job.createdAt,
    employmentType: String(job.type || '').toUpperCase().replace('-', '_'),
    hiringOrganization: { '@type': 'Organization', name: job.company },
    jobLocation: {
      '@type': 'Place',
      address: { '@type': 'PostalAddress', addressLocality: job.city || job.location },
    },
    ...(job.remote ? { jobLocationType: 'TELECOMMUTE' } : {}),
    ...(job.salaryMin
      ? {
          baseSalary: {
            '@type': 'MonetaryAmount',
            currency: 'USD',
            value: {
              '@type': 'QuantitativeValue',
              minValue: job.salaryMin,
              maxValue: job.salaryMax,
              unitText: 'MONTH',
            },
          },
        }
      : {}),
  };

  return (
    <main className="seo-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <p className="mb-4">
        <GhostLink href="/">← كل الوظائف</GhostLink>
      </p>
      <article className="seo-card">
        <div className="mb-4 flex flex-wrap gap-2">
          {job.featured ? <Badge tone="coral">مميزة</Badge> : null}
          {job.isExternal ? <Badge tone="dark">عبر {job.source}</Badge> : null}
          <Badge>{job.category}</Badge>
          {job.remote ? <Badge tone="lime">عن بُعد</Badge> : null}
        </div>
        <h1>
          <bdi>{job.title}</bdi>
        </h1>
        <p className="meta big">
          <bdi>{job.company}</bdi> · <bdi>{job.location}</bdi> · {job.type}
        </p>
        {job.salaryMin ? (
          <p className="salary big" dir="ltr">
            ${fmt(job.salaryMin)}–${fmt(job.salaryMax)}
            <span> / month</span>
          </p>
        ) : null}
        {job.skills?.length ? (
          <ul className="chips" aria-label="المهارات">
            {job.skills.map((s: string) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        ) : null}
        <div className="seo-desc mt-5">{job.description}</div>
        <div className="row wrap" style={{ marginTop: '1.6rem' }}>
          {job.applyUrl ? (
            <a className="btn solid big" href={job.applyUrl} target="_blank" rel="noreferrer">
              التقديم من المصدر ↗
            </a>
          ) : null}
          <PrimaryLink href={`/?q=${encodeURIComponent(job.title)}`}>
            وظائف مشابهة على وظيفتك
          </PrimaryLink>
          <GhostLink href={`/companies/${encodeURIComponent(job.companyId)}`}>
            صفحة الشركة
          </GhostLink>
        </div>
      </article>
      <section className="about-platform" aria-label="عن وظيفتك">
        <h2>وظيفتك | Waziftak</h2>
        <p>منصة وظائف حقيقية متجددة على مدار اليوم، بالعربية والإنجليزية.</p>
        <DeveloperCredit />
      </section>
    </main>
  );
}
