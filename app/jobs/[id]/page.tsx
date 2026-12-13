import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getJob } from '@/server/seo-data';
import App from '@/src/App';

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
    '@context': 'https://schema.org', '@type': 'JobPosting',
    title: job.title, description: job.description,
    datePosted: job.publishedAt || job.createdAt,
    employmentType: String(job.type || '').toUpperCase().replace('-', '_'),
    hiringOrganization: { '@type': 'Organization', name: job.company },
    jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: job.city || job.location } },
    ...(job.remote ? { jobLocationType: 'TELECOMMUTE' } : {}),
    ...(job.salaryMin ? { baseSalary: { '@type': 'MonetaryAmount', currency: 'USD',
      value: { '@type': 'QuantitativeValue', minValue: job.salaryMin, maxValue: job.salaryMax, unitText: 'MONTH' } } } : {}),
  };
  return (<>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
    <App initialJobId={job.id} />
  </>);
}
