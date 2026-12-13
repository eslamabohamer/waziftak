// Shared types + constants. All jobs, companies, users, applications, saved
// jobs and alerts come from the PostgreSQL-backed API (/api/*) — nothing
// product-shaped is hard-coded or stored in localStorage any more.

export type Role = 'admin' | 'company' | 'seeker';
export type JobStatus = 'open' | 'pending' | 'closed' | 'expired';

export interface User {
  id: string; name: string; email: string; role: Role;
  company?: string | null; companyId?: string | null; skills?: string[];
  headline?: string; location?: string; website?: string;
  emailVerified?: boolean; emailVerifiedAt?: string | null;
}
export interface Company {
  id: string; name: string; tagline: string; industry: string; size: string;
  hq: string; hue: string; about: string; perks: string[]; openRoles?: number;
  followers?: number; following?: boolean; followedAt?: string;
}
export interface Job {
  id: string; title: string; company: string; companyId?: string;
  category: string; location: string; type: string; remote: boolean;
  salaryMin: number | null; salaryMax: number | null; skills: string[]; description: string;
  postedDaysAgo: number; applicants: number; featured?: boolean;
  status: JobStatus; ownerId?: string; ownerEmail?: string; // owner/admin only, omitted publicly
  /** Aggregated external listings: attributed source + original apply URL. */
  source?: string; externalId?: string | null; applyUrl?: string | null;
  isExternal?: boolean; publishedAt?: string | null;
  /** Inferred server-side (stored generated columns): see api/_lib.js. */
  workMode?: 'remote' | 'hybrid' | 'onsite';
  level?: 'intern' | 'junior' | 'mid' | 'senior' | 'lead' | 'manager';
  language?: 'ar' | 'en'; currency?: string;
}

export const SOURCE_LABELS: Record<string, string> = {
  remoteok: 'RemoteOK', remotive: 'Remotive', arbeitnow: 'Arbeitnow',
  jobicy: 'Jobicy', himalayas: 'Himalayas',
  weworkremotely: 'We Work Remotely', jobspresso: 'Jobspresso',
  workingnomads: 'Working Nomads', cryptojobslist: 'CryptoJobsList',
  mostaql: 'مستقل Mostaql', khamsat: 'خمسات Khamsat', globaljobs: 'GlobalJobs',
  hackernews: 'Hacker News',
  greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby',
  smartrecruiters: 'SmartRecruiters', workable: 'Workable',
  browser: 'Company site', telegram: 'Telegram', facebook: 'Facebook',
  'browser-nodesk': 'NoDesk', 'browser-authenticjobs': 'Authentic Jobs',
  'browser-vuejobs': 'VueJobs', 'browser-elixirjobs': 'Elixir Jobs',
  'browser-jobspresso': 'Jobspresso', 'browser-djangojobs': 'Django Jobs',
  'browser-pythonjobs': 'Python Job Board',
};

/** Human label for any source id, incl. future browser-<site> sources. */
export function sourceLabel(source?: string | null): string {
  if (!source || source === 'hireloom') return 'وظيفتك | Waziftak';
  if (SOURCE_LABELS[source]) return SOURCE_LABELS[source];
  const site = source.replace(/^browser-/, '');
  return site.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
export interface Application {
  id: string; jobId: string; seekerId?: string; seekerEmail: string;
  seekerName: string; cover: string; stage: string; appliedDaysAgo: number;
  previousStage?: string;
  job?: { id: string; title: string; company: string; status: JobStatus };
  events?: { stage: string; createdAt: string }[];
}
export interface AppNotification {
  id: string; type: string; title: string; body: string;
  jobId: string | null; read: boolean; createdAt: string;
}
export interface Alert {
  id: string; keyword: string; category: string; location: string;
  remoteOnly: boolean; email: string;
}

export const CATEGORIES = ['Engineering', 'Design', 'Data', 'Product', 'Marketing', 'Operations'];
export const LOCATIONS = ['Remote', 'Cairo', 'Dubai', 'Riyadh', 'Berlin', 'London'];
export const TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];
export const ALL_SKILLS = ['React', 'TypeScript', 'Node.js', 'JavaScript', 'Python', 'PostgreSQL', 'Docker', 'Figma', 'SQL', 'Next.js', 'Vue', 'CSS', 'Git', 'Linux', 'SEO', 'Analytics'];

/**
 * Seeded starter accounts (created in PostgreSQL on first boot, documented in
 * the README). They are ordinary accounts: change/remove them in production.
 * Anyone can also register a real seeker/company account.
 */
export const STARTER_ACCOUNTS: { role: Role; email: string; password: string }[] = [
  { role: 'admin', email: 'admin@hireloom.app', password: 'Admin123!' },
  { role: 'company', email: 'company@hireloom.app', password: 'Company123!' },
  { role: 'seeker', email: 'seeker@hireloom.app', password: 'Seeker123!' },
];
