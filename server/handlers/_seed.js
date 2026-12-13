// Starter content seeded once. Starter accounts are LOCKED by default
// (random unguessable password hashes); see seed() in _lib.js. No usable
// credential is ever committed to this repository. into PostgreSQL (schema `hireloom`) on first
// request. It is real, editable product content: admins/companies can edit,
// close or delete every row, and registered users' data lives alongside it.

export const STARTER_ACCOUNTS = [
  { id: 'u-admin', name: 'Waziftak Admin', email: 'admin@hireloom.app', role: 'admin', companyId: null, skills: [] },
  { id: 'u-company', name: 'Sara Nasser', email: 'company@hireloom.app', role: 'company', companyId: 'northwind', skills: [] },
  { id: 'u-seeker', name: 'Omar Adel', email: 'seeker@hireloom.app', role: 'seeker', companyId: null, skills: ['React', 'TypeScript', 'Node.js', 'JavaScript', 'CSS', 'Git'] },
];

export const SEED_COMPANIES = [
  { id: 'northwind', name: 'Northwind Labs', tagline: 'Developer tools that feel like magic', industry: 'SaaS', size: '51–200', hq: 'Remote', hue: '#0c2b2e', about: 'Building CI dashboards for small teams. Remote-first, async by default, salary bands published for every role.', perks: ['Remote-first', '4-day summer weeks', 'Learning budget', 'Equity'] },
  { id: 'pixelforge', name: 'PixelForge', tagline: 'Design systems for fintech', industry: 'Design agency', size: '11–50', hq: 'Berlin', hue: '#7a2e0e', about: 'Product design and front-end studio for banks that want to feel human.', perks: ['Hybrid', 'Design conferences', 'Home-office stipend'] },
  { id: 'medbridge', name: 'MedBridge', tagline: 'Care coordination, simplified', industry: 'Healthtech', size: '201–500', hq: 'Cairo', hue: '#14532d', about: 'Connecting clinics and patients across the region with appointment and records tooling.', perks: ['Health insurance', 'Hybrid Cairo office', 'Annual bonus'] },
  { id: 'finchpay', name: 'FinchPay', tagline: 'Payments for the next billion', industry: 'Fintech', size: '51–200', hq: 'Dubai', hue: '#3b2a6d', about: 'Payments platform for freelancers and SMBs in MENA — instant payouts, transparent fees.', perks: ['Remote MENA', 'Equity', 'Gym allowance'] },
  { id: 'greengrid', name: 'GreenGrid', tagline: 'Software for a cooler planet', industry: 'Climate tech', size: '11–50', hq: 'London', hue: '#1d4e2e', about: 'Optimising building energy use with sensor data and ML forecasts.', perks: ['Remote EU', 'Climate days off', 'Pension match'] },
  { id: 'eduspark', name: 'EduSpark', tagline: 'Learning paths that adapt', industry: 'Edtech', size: '51–200', hq: 'Riyadh', hue: '#8a5a00', about: 'Adaptive Arabic-first learning paths for school students.', perks: ['Hybrid Riyadh', 'Course budget', 'Flexible hours'] },
];

// One recruiter account per seeded company so every job has a real owner.
export const SEED_RECRUITERS = [
  { id: 'u-rec-pixelforge', name: 'Marta Klein', email: 'hiring@pixelforge.example.com', role: 'company', companyId: 'pixelforge' },
  { id: 'u-rec-medbridge', name: 'Karim Samy', email: 'hiring@medbridge.example.com', role: 'company', companyId: 'medbridge' },
  { id: 'u-rec-finchpay', name: 'Lina Haddad', email: 'hiring@finchpay.example.com', role: 'company', companyId: 'finchpay' },
  { id: 'u-rec-greengrid', name: 'Tom Avery', email: 'hiring@greengrid.example.com', role: 'company', companyId: 'greengrid' },
  { id: 'u-rec-eduspark', name: 'Noura Alotaibi', email: 'hiring@eduspark.example.com', role: 'company', companyId: 'eduspark' },
];

const J = (j) => ({
  category: 'Engineering', location: 'Remote', type: 'Full-time', remote: true,
  salaryMin: 2000, salaryMax: 3500, skills: ['React'], description: '',
  postedDaysAgo: 1, status: 'open', featured: false, ...j,
});

export const SEED_JOBS = [
  J({ id: 'j1', title: 'Senior React Engineer', companyId: 'northwind', ownerId: 'u-company', featured: true, salaryMin: 4500, salaryMax: 6500, skills: ['React', 'TypeScript', 'Node.js', 'CSS', 'Git'], postedDaysAgo: 1, description: 'Own our dashboard front-end end to end: design system, data-viz, performance budgets. You will pair with product, ship weekly, and mentor two mid-level engineers. Async-first team across 6 time zones.' }),
  J({ id: 'j2', title: 'Full-Stack Developer (Node + PostgreSQL)', companyId: 'northwind', ownerId: 'u-company', salaryMin: 3500, salaryMax: 5200, skills: ['Node.js', 'PostgreSQL', 'TypeScript', 'Docker', 'Linux'], postedDaysAgo: 2, description: 'Build APIs and background jobs powering build analytics for thousands of teams. Strong SQL, sane testing habits and curiosity about developer experience required.' }),
  J({ id: 'j3', title: 'Product Designer', companyId: 'pixelforge', ownerId: 'u-rec-pixelforge', category: 'Design', location: 'Berlin', remote: false, salaryMin: 3800, salaryMax: 5400, skills: ['Figma', 'CSS', 'Analytics'], postedDaysAgo: 3, description: 'Lead discovery-to-delivery design for two fintech clients. Portfolio of shipped product work, systems thinking and comfort presenting to stakeholders.' }),
  J({ id: 'j4', title: 'Frontend Developer (Vue)', companyId: 'medbridge', ownerId: 'u-rec-medbridge', location: 'Cairo', remote: false, salaryMin: 1500, salaryMax: 2400, skills: ['Vue', 'JavaScript', 'CSS', 'Git'], postedDaysAgo: 4, description: 'Build clinic-facing scheduling screens used daily by reception teams. Arabic/English RTL experience is a big plus. Hybrid from our Cairo office.' }),
  J({ id: 'j5', title: 'Data Analyst', companyId: 'finchpay', ownerId: 'u-rec-finchpay', category: 'Data', location: 'Dubai', salaryMin: 2800, salaryMax: 4200, skills: ['SQL', 'Python', 'Analytics'], postedDaysAgo: 2, description: 'Turn payment flows into decisions: funnel analysis, cohort retention, fraud signals. You will own dashboards the whole company reads every Monday.' }),
  J({ id: 'j6', title: 'Machine Learning Engineer', companyId: 'greengrid', ownerId: 'u-rec-greengrid', category: 'Data', location: 'London', salaryMin: 5500, salaryMax: 7800, skills: ['Python', 'SQL', 'Docker', 'Linux'], postedDaysAgo: 5, description: 'Forecast building energy demand from sensor streams. Production ML experience, pragmatic modelling, and clear communication with non-ML teammates.' }),
  J({ id: 'j7', title: 'Next.js Developer (Contract)', companyId: 'eduspark', ownerId: 'u-rec-eduspark', type: 'Contract', location: 'Riyadh', salaryMin: 3000, salaryMax: 4500, skills: ['Next.js', 'React', 'TypeScript', 'CSS'], postedDaysAgo: 1, description: 'Six-month contract to rebuild our student learning-path player in Next.js with offline support and Arabic RTL. Possible conversion to full-time.' }),
  J({ id: 'j8', title: 'Growth Marketer', companyId: 'finchpay', ownerId: 'u-rec-finchpay', category: 'Marketing', salaryMin: 2200, salaryMax: 3400, skills: ['SEO', 'Analytics'], postedDaysAgo: 6, description: 'Own SEO and lifecycle email for freelancer acquisition across MENA. Data-driven, writes crisp Arabic and English copy, tests fast.' }),
  J({ id: 'j9', title: 'Product Manager', companyId: 'medbridge', ownerId: 'u-rec-medbridge', category: 'Product', location: 'Cairo', remote: false, salaryMin: 3200, salaryMax: 4800, skills: ['Analytics', 'SQL'], postedDaysAgo: 7, description: 'Own the clinic onboarding roadmap. Talk to doctors weekly, prioritise ruthlessly, measure everything. Healthcare experience welcome but not required.' }),
  J({ id: 'j10', title: 'DevOps Engineer', companyId: 'northwind', ownerId: 'u-company', salaryMin: 4200, salaryMax: 6000, skills: ['Docker', 'Linux', 'Python', 'Git'], postedDaysAgo: 3, description: 'Keep our build fleet fast and boring: containers, observability, incident reviews without blame. On-call is compensated and capped.' }),
  J({ id: 'j11', title: 'Junior Frontend Intern', companyId: 'pixelforge', ownerId: 'u-rec-pixelforge', type: 'Internship', location: 'Berlin', remote: false, salaryMin: 900, salaryMax: 1200, skills: ['JavaScript', 'CSS', 'Git'], postedDaysAgo: 2, description: 'Three-month paid internship pairing with senior designers and engineers. Ship real client work, get a mentor and a portfolio review at the end.' }),
  J({ id: 'j12', title: 'Operations Coordinator', companyId: 'eduspark', ownerId: 'u-rec-eduspark', category: 'Operations', type: 'Part-time', location: 'Riyadh', remote: false, salaryMin: 1200, salaryMax: 1800, skills: ['Analytics'], postedDaysAgo: 8, description: 'Coordinate school onboarding schedules and support queues, 25h/week. Organised, friendly, fluent Arabic and English.' }),
  J({ id: 'j13', title: 'React Native Developer', companyId: 'medbridge', ownerId: 'u-rec-medbridge', status: 'pending', salaryMin: 2600, salaryMax: 4000, skills: ['React', 'TypeScript', 'JavaScript'], postedDaysAgo: 0, description: 'Patient app for appointments and reminders, built with React Native and shared TypeScript models with our web platform. This listing is awaiting admin moderation before it goes live.' }),
];

export const SEED_CANDIDATES = [
  ['Layla Hassan', ['React', 'TypeScript', 'CSS']],
  ['Youssef Nabil', ['Node.js', 'PostgreSQL', 'Docker']],
  ['Maya Chen', ['Figma', 'CSS', 'Analytics']],
  ['Ahmed Farouk', ['Vue', 'JavaScript', 'Git']],
  ['Priya Sharma', ['SQL', 'Python', 'Analytics']],
  ['Jonas Weber', ['Python', 'Docker', 'Linux']],
  ['Hana Khalil', ['Next.js', 'React', 'TypeScript']],
  ['Diego Ramos', ['SEO', 'Analytics']],
  ['Fatima Zahra', ['Analytics', 'SQL']],
  ['Ivan Petrov', ['Docker', 'Linux', 'Git']],
  ['Grace Osei', ['JavaScript', 'CSS', 'React']],
  ['Karim Adel', ['React', 'JavaScript', 'Node.js']],
].map(([name, skills], i) => ({
  id: `u-cand-${i + 1}`, name, skills, role: 'seeker', companyId: null,
  email: `candidate${i + 1}@example.com`,
}));

// [seekerId, jobId, stage, appliedDaysAgo, cover]
export const SEED_APPLICATIONS = [
  ['u-seeker', 'j1', 'Interview', 4, 'I build React/TypeScript products end to end and would love to own your dashboard front-end.'],
  ['u-seeker', 'j7', 'Screening', 2, 'Next.js and RTL experience from Arabic-first products; available to start immediately.'],
  ['u-cand-1', 'j1', 'Applied', 1, 'Five years of React, design systems and performance work on data-heavy dashboards.'],
  ['u-cand-12', 'j1', 'Screening', 3, 'React and Node engineer who has shipped design-system components used by four product teams.'],
  ['u-cand-7', 'j1', 'Applied', 2, 'TypeScript front-end specialist with a focus on accessible, tested component libraries.'],
  ['u-cand-2', 'j2', 'Screening', 3, 'Node and PostgreSQL specialist with Docker-based CI experience and strong SQL tuning skills.'],
  ['u-cand-6', 'j2', 'Applied', 1, 'Backend developer comfortable owning APIs, background jobs and Linux deployment pipelines.'],
  ['u-cand-3', 'j3', 'Interview', 5, 'Product designer with shipped fintech work, from discovery research to design-system delivery.'],
  ['u-cand-11', 'j3', 'Applied', 2, 'Designer-engineer hybrid: Figma systems plus production CSS for banking clients.'],
  ['u-cand-4', 'j4', 'Applied', 2, 'Vue developer in Cairo with Arabic RTL experience on healthcare scheduling tools.'],
  ['u-cand-11', 'j4', 'Screening', 4, 'Front-end developer who has built bilingual clinic-facing interfaces used daily by reception teams.'],
  ['u-cand-5', 'j5', 'Screening', 2, 'Data analyst turning payment funnels into decisions; SQL and Python every day.'],
  ['u-cand-9', 'j5', 'Applied', 1, 'Analytics specialist with cohort retention and fraud-signal dashboard experience.'],
  ['u-cand-6', 'j6', 'Applied', 3, 'ML engineer forecasting time-series demand from sensor streams in production.'],
  ['u-cand-5', 'j6', 'Screening', 4, 'Python data scientist moving models from notebooks into monitored production services.'],
  ['u-cand-7', 'j7', 'Applied', 1, 'Next.js developer who rebuilt an Arabic learning player with offline support.'],
  ['u-cand-1', 'j7', 'Screening', 2, 'React/TypeScript engineer with RTL layout experience across education products.'],
  ['u-cand-8', 'j8', 'Applied', 2, 'Growth marketer owning SEO and lifecycle email for freelancer acquisition in MENA.'],
  ['u-cand-9', 'j9', 'Interview', 6, 'Product manager who talks to clinic staff weekly and prioritises with data.'],
  ['u-cand-10', 'j10', 'Screening', 2, 'DevOps engineer keeping container fleets fast, observable and boring.'],
  ['u-cand-2', 'j10', 'Applied', 3, 'Platform-minded backend developer with Docker, Linux and incident-review experience.'],
  ['u-cand-11', 'j11', 'Applied', 1, 'Junior front-end developer eager to pair with senior designers and ship client work.'],
  ['u-cand-4', 'j11', 'Applied', 2, 'Self-taught JavaScript developer with a portfolio of accessible CSS layouts.'],
  ['u-cand-8', 'j12', 'Applied', 3, 'Organised operations coordinator, fluent Arabic and English, happy with support queues.'],
];
