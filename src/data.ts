export type Role = 'admin' | 'company' | 'seeker';
export type JobStatus = 'open' | 'pending' | 'closed';

export interface User { name: string; email: string; password: string; role: Role; company?: string; skills?: string[] }
export interface Company { id: string; name: string; tagline: string; industry: string; size: string; hq: string; hue: string; about: string; perks: string[] }
export interface Job {
  id: string; title: string; company: string; category: string; location: string; type: string;
  remote: boolean; salaryMin: number; salaryMax: number; skills: string[]; description: string;
  postedDaysAgo: number; applicants: number; featured?: boolean; status: JobStatus; ownerEmail: string;
}
export interface Application { id: string; jobId: string; seekerEmail: string; seekerName: string; cover: string; stage: string; appliedDaysAgo: number }
export interface Alert { id: string; keyword: string; category: string; location: string; remoteOnly: boolean; email: string }

export const CATEGORIES = ['Engineering', 'Design', 'Data', 'Product', 'Marketing', 'Operations'];
export const LOCATIONS = ['Remote', 'Cairo', 'Dubai', 'Riyadh', 'Berlin', 'London'];
export const TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];
export const ALL_SKILLS = ['React', 'TypeScript', 'Node.js', 'JavaScript', 'Python', 'PostgreSQL', 'Docker', 'Figma', 'SQL', 'Next.js', 'Vue', 'CSS', 'Git', 'Linux', 'SEO', 'Analytics'];

/** Demo accounts — clearly labelled demo data, no real people. */
export const DEMO_USERS: User[] = [
  { name: 'Demo Admin', email: 'admin@demo.dev', password: 'admin123', role: 'admin' },
  { name: 'Demo Recruiter', email: 'company@demo.dev', password: 'company123', role: 'company', company: 'Northwind Labs' },
  { name: 'Demo Seeker', email: 'seeker@demo.dev', password: 'seeker123', role: 'seeker', skills: ['React', 'TypeScript', 'Node.js', 'JavaScript', 'CSS', 'Git'] },
];

export const COMPANIES: Company[] = [
  { id: 'northwind', name: 'Northwind Labs', tagline: 'Developer tools that feel like magic', industry: 'SaaS', size: '51–200', hq: 'Remote', hue: '#0c2b2e', about: 'Fictional demo company building CI dashboards for small teams. Remote-first, async by default, salary bands published for every role.', perks: ['Remote-first', '4-day summer weeks', 'Learning budget', 'Equity'] },
  { id: 'pixelforge', name: 'PixelForge', tagline: 'Design systems for fintech', industry: 'Design agency', size: '11–50', hq: 'Berlin', hue: '#7a2e0e', about: 'Fictional demo studio crafting product design and front-end for banks that want to feel human.', perks: ['Hybrid', 'Design conferences', 'Home-office stipend'] },
  { id: 'medbridge', name: 'MedBridge', tagline: 'Care coordination, simplified', industry: 'Healthtech', size: '201–500', hq: 'Cairo', hue: '#14532d', about: 'Fictional demo healthtech connecting clinics and patients across the region with appointment and records tooling.', perks: ['Health insurance', 'Hybrid Cairo office', 'Annual bonus'] },
  { id: 'finchpay', name: 'FinchPay', tagline: 'Payments for the next billion', industry: 'Fintech', size: '51–200', hq: 'Dubai', hue: '#3b2a6d', about: 'Fictional demo payments platform for freelancers and SMBs in MENA — instant payouts, transparent fees.', perks: ['Remote MENA', 'Equity', 'Gym allowance'] },
  { id: 'greengrid', name: 'GreenGrid', tagline: 'Software for a cooler planet', industry: 'Climate tech', size: '11–50', hq: 'London', hue: '#1d4e2e', about: 'Fictional demo climate startup optimising building energy use with sensor data and ML forecasts.', perks: ['Remote EU', 'Climate days off', 'Pension match'] },
  { id: 'eduspark', name: 'EduSpark', tagline: 'Learning paths that adapt', industry: 'Edtech', size: '51–200', hq: 'Riyadh', hue: '#8a5a00', about: 'Fictional demo edtech building adaptive Arabic-first learning paths for school students.', perks: ['Hybrid Riyadh', 'Course budget', 'Flexible hours'] },
];

const J = (j: Partial<Job> & Pick<Job, 'id' | 'title' | 'company'>): Job => ({
  category: 'Engineering', location: 'Remote', type: 'Full-time', remote: true,
  salaryMin: 2000, salaryMax: 3500, skills: ['React'], description: '',
  postedDaysAgo: 1, applicants: 12, status: 'open', ownerEmail: 'company@demo.dev', ...j,
});

export const SEED_JOBS: Job[] = [
  J({ id: 'j1', title: 'Senior React Engineer', company: 'Northwind Labs', featured: true, salaryMin: 4500, salaryMax: 6500, skills: ['React', 'TypeScript', 'Node.js', 'CSS', 'Git'], postedDaysAgo: 1, applicants: 34, description: 'Own our dashboard front-end end to end: design system, data-viz, performance budgets. You will pair with product, ship weekly, and mentor two mid-level engineers. Async-first team across 6 time zones.' }),
  J({ id: 'j2', title: 'Full-Stack Developer (Node + PostgreSQL)', company: 'Northwind Labs', salaryMin: 3500, salaryMax: 5200, skills: ['Node.js', 'PostgreSQL', 'TypeScript', 'Docker', 'Linux'], postedDaysAgo: 2, applicants: 27, description: 'Build APIs and background jobs powering build analytics for thousands of teams. Strong SQL, sane testing habits and curiosity about developer experience required.' }),
  J({ id: 'j3', title: 'Product Designer', company: 'PixelForge', category: 'Design', location: 'Berlin', remote: false, salaryMin: 3800, salaryMax: 5400, skills: ['Figma', 'CSS', 'Analytics'], postedDaysAgo: 3, applicants: 41, description: 'Lead discovery-to-delivery design for two fintech clients. Portfolio of shipped product work, systems thinking and comfort presenting to stakeholders.' }),
  J({ id: 'j4', title: 'Frontend Developer (Vue)', company: 'MedBridge', location: 'Cairo', remote: false, salaryMin: 1500, salaryMax: 2400, skills: ['Vue', 'JavaScript', 'CSS', 'Git'], postedDaysAgo: 4, applicants: 58, description: 'Build clinic-facing scheduling screens used daily by reception teams. Arabic/English RTL experience is a big plus. Hybrid from our Cairo office.' }),
  J({ id: 'j5', title: 'Data Analyst', company: 'FinchPay', category: 'Data', location: 'Dubai', salaryMin: 2800, salaryMax: 4200, skills: ['SQL', 'Python', 'Analytics'], postedDaysAgo: 2, applicants: 22, description: 'Turn payment flows into decisions: funnel analysis, cohort retention, fraud signals. You will own dashboards the whole company reads every Monday.' }),
  J({ id: 'j6', title: 'Machine Learning Engineer', company: 'GreenGrid', category: 'Data', location: 'London', salaryMin: 5500, salaryMax: 7800, skills: ['Python', 'SQL', 'Docker', 'Linux'], postedDaysAgo: 5, applicants: 19, description: 'Forecast building energy demand from sensor streams. Production ML experience, pragmatic modelling, and clear communication with non-ML teammates.' }),
  J({ id: 'j7', title: 'Next.js Developer (Contract)', company: 'EduSpark', type: 'Contract', location: 'Riyadh', salaryMin: 3000, salaryMax: 4500, skills: ['Next.js', 'React', 'TypeScript', 'CSS'], postedDaysAgo: 1, applicants: 15, description: 'Six-month contract to rebuild our student learning-path player in Next.js with offline support and Arabic RTL. Possible conversion to full-time.' }),
  J({ id: 'j8', title: 'Growth Marketer', company: 'FinchPay', category: 'Marketing', salaryMin: 2200, salaryMax: 3400, skills: ['SEO', 'Analytics'], postedDaysAgo: 6, applicants: 30, description: 'Own SEO and lifecycle email for freelancer acquisition across MENA. Data-driven, writes crisp Arabic and English copy, tests fast.' }),
  J({ id: 'j9', title: 'Product Manager', company: 'MedBridge', category: 'Product', location: 'Cairo', remote: false, salaryMin: 3200, salaryMax: 4800, skills: ['Analytics', 'SQL'], postedDaysAgo: 7, applicants: 26, description: 'Own the clinic onboarding roadmap. Talk to doctors weekly, prioritise ruthlessly, measure everything. Healthcare experience welcome but not required.' }),
  J({ id: 'j10', title: 'DevOps Engineer', company: 'Northwind Labs', salaryMin: 4200, salaryMax: 6000, skills: ['Docker', 'Linux', 'Python', 'Git'], postedDaysAgo: 3, applicants: 14, description: 'Keep our build fleet fast and boring: containers, observability, incident reviews without blame. On-call is compensated and capped.' }),
  J({ id: 'j11', title: 'Junior Frontend Intern', company: 'PixelForge', type: 'Internship', location: 'Berlin', remote: false, salaryMin: 900, salaryMax: 1200, skills: ['JavaScript', 'CSS', 'Git'], postedDaysAgo: 2, applicants: 87, description: 'Three-month paid internship pairing with senior designers and engineers. Ship real client work, get a mentor and a portfolio review at the end.' }),
  J({ id: 'j12', title: 'Operations Coordinator', company: 'EduSpark', category: 'Operations', type: 'Part-time', location: 'Riyadh', remote: false, salaryMin: 1200, salaryMax: 1800, skills: ['Analytics'], postedDaysAgo: 8, applicants: 11, description: 'Coordinate school onboarding schedules and support queues, 25h/week. Organised, friendly, fluent Arabic and English.' }),
  J({ id: 'j13', title: 'React Native Developer', company: 'MedBridge', status: 'pending', salaryMin: 2600, salaryMax: 4000, skills: ['React', 'TypeScript', 'JavaScript'], postedDaysAgo: 0, applicants: 0, description: 'Patient app for appointments and reminders. (Demo listing awaiting admin moderation — sign in as admin to approve it.)' }),
];

export const SEED_APPLICATIONS: Application[] = [
  { id: 'a1', jobId: 'j1', seekerEmail: 'seeker@demo.dev', seekerName: 'Demo Seeker', cover: 'I build React/TypeScript products end to end and would love to own your dashboard front-end.', stage: 'Interview', appliedDaysAgo: 4 },
  { id: 'a2', jobId: 'j7', seekerEmail: 'seeker@demo.dev', seekerName: 'Demo Seeker', cover: 'Next.js and RTL experience from Arabic-first products; available to start immediately.', stage: 'Screening', appliedDaysAgo: 2 },
  { id: 'a3', jobId: 'j1', seekerEmail: 'candidate.one@example.com', seekerName: 'Candidate One (demo)', cover: 'Five years of React, design systems and performance work.', stage: 'Applied', appliedDaysAgo: 1 },
  { id: 'a4', jobId: 'j2', seekerEmail: 'candidate.two@example.com', seekerName: 'Candidate Two (demo)', cover: 'Node and PostgreSQL specialist with Docker-based CI experience.', stage: 'Screening', appliedDaysAgo: 3 },
];
