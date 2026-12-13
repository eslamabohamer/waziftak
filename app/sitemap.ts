import type { MetadataRoute } from 'next';
import { sitemapEntries } from '@/server/seo-data';

export const runtime = 'nodejs';
export const revalidate = 3600;

const SITE = 'https://waziftak-jobs.vercel.app';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { jobs, companies } = await sitemapEntries();
  return [
    { url: `${SITE}/`, changeFrequency: 'hourly', priority: 1 },
    ...jobs.map((j: any) => ({
      url: `${SITE}/jobs/${encodeURIComponent(j.id)}`,
      lastModified: j.updated_at ? new Date(j.updated_at) : undefined,
      changeFrequency: 'daily' as const,
      priority: 0.8,
    })),
    ...companies.map((c: any) => ({
      url: `${SITE}/companies/${encodeURIComponent(c.id)}`,
      lastModified: c.updated_at ? new Date(c.updated_at) : undefined,
      changeFrequency: 'daily' as const,
      priority: 0.6,
    })),
  ];
}
