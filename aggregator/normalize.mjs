// Pure normalization helpers for the Waziftak (وظيفتك) job aggregator.
// No network, no dependencies — unit-tested in tests/aggregator.test.mjs.
import crypto from 'node:crypto';

export const SOURCE_LABELS = {
  remoteok: 'RemoteOK',
  remotive: 'Remotive',
  arbeitnow: 'Arbeitnow',
  jobicy: 'Jobicy',
  himalayas: 'Himalayas',
  weworkremotely: 'We Work Remotely',
  jobspresso: 'Jobspresso',
  workingnomads: 'Working Nomads',
  cryptojobslist: 'CryptoJobsList',
  mostaql: 'مستقل Mostaql',
  khamsat: 'خمسات Khamsat',
  globaljobs: 'GlobalJobs',
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  smartrecruiters: 'SmartRecruiters',
  workable: 'Workable',
  browser: 'Company site',
  'browser-nodesk': 'NoDesk',
  'browser-authenticjobs': 'Authentic Jobs',
  'browser-vuejobs': 'VueJobs',
  'browser-elixirjobs': 'Elixir Jobs',
  'browser-jobspresso': 'Jobspresso',
  'browser-djangojobs': 'Django Jobs',
  'browser-pythonjobs': 'Python Job Board',
  telegram: 'Telegram',
  facebook: 'Facebook',
};

const TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];

const NAMED_ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', bull: '•', middot: '·', copy: '©', reg: '®',
  trade: '™', deg: '°', euro: '€', pound: '£', yen: '¥', cent: '¢',
  eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ntilde: 'ñ',
  ouml: 'ö', uuml: 'ü', auml: 'ä', szlig: 'ß',
};
/** Single-pass entity decode: `&amp;lt;` stays the literal text `&lt;`. */
export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (m, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code) : m;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? m;
  });
}

export function stripHtml(html) {
  // Greenhouse returns entity-encoded HTML (`&lt;div&gt;…&amp;amp;…`), so
  // decode entities first (single pass), strip the real tags, then
  // resolve the text-level entities that were double-encoded inside
  // the markup — but never &lt;/&gt;, so literal angle brackets in
  // prose survive as text.
  return decodeEntities(String(html ?? ''))
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanText(value, max = 300) {
  return stripHtml(value).slice(0, max).trim();
}

export function normalizeType(raw) {
  const t = String(raw ?? '').toLowerCase().replace(/[_-]+/g, ' ');
  if (t.includes('part')) return 'Part-time';
  if (t.includes('contract') || t.includes('freelance')) return 'Contract';
  if (t.includes('intern')) return 'Internship';
  return 'Full-time';
}

const CATEGORY_RULES = [
  ['Legal', /(lawyer|legal|attorney|paralegal|محامي|قانون|استشارة قانونية)/i],
  ['Healthcare', /(doctor|nurse|medical|healthcare|clinic|pharmac|طبيب|تمريض|صيدل)/i],
  ['Education', /(teacher|tutor|education|instructor|معلم|مدرس|تعليم)/i],
  ['Writing', /(writer|writing|translator|translation|proofread|كتابة|ترجمة|تحرير)/i],
  ['Design', /(design|ux|ui|product designer|graphic|figma|تصميم|مصمم)/i],
  ['Data', /(data|analytics|machine learning|ml engineer|ai engineer|scientist|بيانات|تحليل)/i],
  ['Product', /\b(product manager|product owner|program manager|project manager)\b/i],
  ['Marketing', /(marketing|seo|content|growth|social media|copywriter|تسويق|محتوى)/i],
  ['Operations', /(operations|support|success|recruit|finance|accounting|sales|business development|محاسب|مبيعات|خدمة عملاء|موارد بشرية|إداري)/i],
  ['Engineering', /(engineer|developer|software|devops|sre|frontend|backend|full.?stack|mobile|ios|android|architect|programmer|مهندس|مطور|برمجة)/i],
];

export function normalizeCategory(raw, title = '') {
  const text = `${raw ?? ''} ${title}`;
  for (const [category, re] of CATEGORY_RULES) if (re.test(text)) return category;
  return 'Other';
}

/** Parse a salary figure that may be annual or monthly into USD/month. */
export function toMonthly(value) {
  const n = Number(String(value ?? '').replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  // Annual salaries from these feeds are >= 12000; monthly bands are below.
  const monthly = n >= 12000 ? n / 12 : n;
  return Math.round(monthly);
}

/** Reject implausible USD/month bands instead of publishing source typos
 * (for example "$95,000-$1,150,000") or merged base+OTE figures. A real
 * published band can be wide across locations/levels, but not >3x, and
 * $60k/month ($720k/year) is already far above ordinary job-board pay. */
export function sanitizeSalaryBand(salaryMin, salaryMax) {
  const min = Number(salaryMin); const max = Number(salaryMax ?? salaryMin);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 50 || max < min
      || max > 60000 || max / min > 3) {
    return { salaryMin: null, salaryMax: null };
  }
  return { salaryMin: Math.round(min), salaryMax: Math.round(max) };
}

export function parseSalaryText(text) {
  const nums = String(text ?? '').match(/\d[\d,]*\.?\d*\s*k?/gi) || [];
  const values = nums
    .map((s) => {
      const mult = /k$/i.test(s.trim()) ? 1000 : 1;
      return toMonthly(Number(s.replace(/[^0-9.]/g, '')) * mult);
    })
    .filter((v) => v && v >= 100);
  if (!values.length) return { salaryMin: null, salaryMax: null };
  // Do not silently drop only the implausible end and publish the other.
  return sanitizeSalaryBand(Math.min(...values), Math.max(...values));
}

export function cleanSkills(skills) {
  const list = Array.isArray(skills) ? skills : String(skills ?? '').split(/[,;|]/);
  const seen = new Set();
  const out = [];
  for (const s of list) {
    const v = cleanText(s, 40);
    const key = v.toLowerCase();
    if (v && !seen.has(key)) { seen.add(key); out.push(v); }
    if (out.length >= 15) break;
  }
  return out;
}

/**
 * Cross-source fingerprint: same role at the same company fingerprints
 * identically no matter which board/API/browser site carried it, so the
 * ingest layer can refuse duplicate copies from a second source (the
 * first copy stays; if it later expires, the next run of the other
 * source inserts its copy then).
 */
export function fingerprint(job) {
  const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const basis = [norm(job.title), norm(job.company)].join('|');
  return crypto.createHash('sha256').update(basis).digest('hex');
}
export const crossSourceFingerprint = fingerprint;

// ---------- intelligence: skills / language / country / level / quality ----------
const SKILL_DICTIONARY = [
  'React', 'TypeScript', 'JavaScript', 'Node.js', 'Python', 'Java', 'Go', 'Rust',
  'PHP', 'Laravel', 'Django', 'Vue', 'Angular', 'Next.js', 'Nuxt', 'HTML', 'CSS',
  'Tailwind', 'SQL', 'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Docker',
  'Kubernetes', 'AWS', 'Azure', 'GCP', 'Linux', 'Git', 'CI/CD', 'GraphQL',
  'REST', 'Figma', 'UI/UX', 'Flutter', 'React Native', 'Swift', 'Kotlin',
  'Android', 'iOS', 'Machine Learning', 'Data Analysis', 'Excel', 'SEO',
  'Marketing', 'Sales', 'Accounting', 'Customer Support', 'Elixir', 'Phoenix',
  'Ruby', 'Rails', 'C#', '.NET', 'C++', 'WordPress', 'Shopify', 'Salesforce',
  'Spark', 'Kafka', 'Terraform', 'Snowflake', 'dbt', 'Tableau', 'Power BI',
  'FastAPI', 'Flask', 'Spring Boot', 'Scala', 'Hadoop', 'Airflow', 'Pandas',
  'TensorFlow', 'PyTorch', 'LLM', 'NLP', 'Computer Vision', 'Cybersecurity',
  'HubSpot', 'Zendesk', 'Jira', 'Agile', 'Scrum', 'Product Management',
  'Copywriting', 'Recruiting', 'Financial Modeling', 'Risk Management',
  'رياكت', 'بايثون', 'تسويق', 'مبيعات', 'محاسبة', 'تصميم', 'خدمة عملاء',
];
// Generic business words appear in almost every long ATS description
// ("our sales team…", "marketing department") — as description matches
// they flooded the skill facets (Sales in 2713/7228 jobs) and poisoned
// match ranking. They only count when the title itself names them.
const TITLE_ONLY_SKILLS = new Set([
  'Sales', 'Marketing', 'Accounting', 'Customer Support', 'SEO',
  'Recruiting', 'Copywriting', 'Product Management', 'Financial Modeling',
  'Risk Management', 'تسويق', 'مبيعات', 'محاسبة', 'تصميم', 'خدمة عملاء',
]);
// Ambiguous names need a technical context: "go" the verb matched
// 1971 jobs, "rest" and "spark"/"phoenix"/"rails" are ordinary words.
const SKILL_PATTERNS = {
  Go: /\b(golang|go (programming|language|developer|engineer|microservices|services|backend|apis?)|in go\b|go,|\(go\))/i,
  REST: /\brest(ful)? (apis?|services?|endpoints?)\b|\brestful\b/i,
  Spark: /\b(apache spark|pyspark|spark (sql|streaming|jobs?|clusters?))\b/i,
  Phoenix: /\b(phoenix framework|elixir\/phoenix|phoenix liveview)\b/i,
  Rails: /\b(ruby on rails|rails (developer|engineer|apps?|applications?))\b/i,
  Excel: /\b(microsoft excel|ms excel|excel (skills|proficiency|spreadsheets?|models?|pivot|vlookup))\b/i,
};

/** Extract known skills from a job. `text` is the description (full,
 *  pre-truncation); `title` additionally unlocks the generic business
 *  skills above. Plain substring search with boundary checks — fast
 *  enough to run on every job of a multi-thousand-job ATS batch. */
export function extractSkills(text, title = '') {
  const haystack = ` ${String(text ?? '').toLowerCase()} `;
  const titleHaystack = ` ${String(title ?? '').toLowerCase()} `;
  const isWordChar = (ch) => /[\p{L}\p{N}]/u.test(ch || ' ');
  const mentions = (hay, skill) => {
    const needle = skill.toLowerCase();
    let i = hay.indexOf(needle);
    while (i >= 0) {
      if (!isWordChar(hay[i - 1]) && !isWordChar(hay[i + needle.length])) return true;
      i = hay.indexOf(needle, i + 1);
    }
    return false;
  };
  return SKILL_DICTIONARY.filter((skill) => {
    // Ambiguous names need their technical context even in the title
    // ("Go To Market Manager" is not a Go role).
    if (SKILL_PATTERNS[skill]) {
      return SKILL_PATTERNS[skill].test(titleHaystack) || SKILL_PATTERNS[skill].test(haystack);
    }
    if (mentions(titleHaystack, skill)) return true;
    if (TITLE_ONLY_SKILLS.has(skill)) return false;
    return mentions(haystack, skill);
  });
}

/** 'ar' when Arabic letters dominate, 'mixed' when both are substantial. */
export function detectLanguage(text) {
  const s = String(text ?? '');
  const arabic = (s.match(/[\u0600-\u06FF]/g) || []).length;
  const latin = (s.match(/[a-zA-Z]/g) || []).length;
  if (arabic >= 20 && latin >= 20) return 'mixed';
  if (arabic >= 10 && arabic > latin) return 'ar';
  return 'en';
}

const COUNTRY_RULES = [
  ['Egypt', /(egypt|cairo|alexandria|giza|مصر|القاهرة|الجيزة|الإسكندرية)/i],
  ['Saudi Arabia', /(saudi|riyadh|jeddah|السعودية|الرياض|جدة)/i],
  ['UAE', /(uae|dubai|abu dhabi|الإمارات|دبي)/i],
  ['Qatar', /(qatar|doha|قطر|الدوحة)/i],
  ['Kuwait', /(kuwait|الكويت)/i],
  ['Jordan', /(jordan|amman|الأردن|عمان)/i],
  ['Morocco', /(morocco|casablanca|المغرب)/i],
  ['United States', /(united states|usa|\bus\b|new york|san francisco|seattle)/i],
  ['United Kingdom', /(united kingdom|\buk\b|london)/i],
  ['Germany', /(germany|berlin|munich)/i],
  ['Canada', /(canada|toronto|vancouver)/i],
  ['Worldwide', /(worldwide|anywhere|global|remote)/i],
];
export function detectCountry(location, text = '') {
  const haystack = `${location ?? ''} ${text}`;
  for (const [country, re] of COUNTRY_RULES) if (re.test(haystack)) return country;
  return null;
}

export function detectLevel(title) {
  const t = String(title ?? '').toLowerCase();
  if (/(intern|internship|تدريب|متدرب)/.test(t)) return 'intern';
  if (/(junior|entry|associate|مبتدئ|حديث التخرج)/.test(t)) return 'junior';
  if (/(principal|staff|architect|head of|director|vp |chief)/.test(t)) return 'lead';
  if (/(senior|lead|manager|خبير|أول)/.test(t)) return 'senior';
  return 'mid';
}

export function detectWorkMode(job) {
  const text = `${job.location ?? ''} ${job.title ?? ''} ${String(job.description ?? '').slice(0, 500)}`;
  if (/(hybrid|هجين)/i.test(text)) return 'hybrid';
  if (job.remote || /remote|عن بعد|عن بُعد/i.test(text)) return 'remote';
  return 'onsite';
}

// Approximate USD rates for salary normalization only (documented, not FX).
const CURRENCY_USD = { USD: 1, EUR: 1.08, GBP: 1.27, EGP: 0.021, SAR: 0.266, AED: 0.272, KWD: 3.25, QAR: 0.274 };
const CURRENCY_RES = [
  ['EGP', /(EGP|جنيه|ج\.م)/i], ['SAR', /(SAR|ريال سعودي|ر\.س)/i],
  ['AED', /(AED|درهم)/i], ['KWD', /(KWD|دينار كويتي)/i], ['QAR', /(QAR|ريال قطري)/i],
  ['EUR', /(€|EUR)/i], ['GBP', /(£|GBP)/i], ['USD', /(\$|USD|دولار)/i],
];
/** Salary text -> {salaryMin, salaryMax} in USD/month + detected currency. */
export function parseSalaryDetailed(text) {
  const s = String(text ?? '');
  const currency = (CURRENCY_RES.find(([, re]) => re.test(s)) || ['USD'])[0];
  const nums = (s.match(/\d[\d,]*\.?\d*\s*k?/gi) || [])
    .map((v) => Number(v.replace(/[^0-9.]/g, '')) * (/k$/i.test(v.trim()) ? 1000 : 1))
    .filter((v) => v > 0);
  if (!nums.length) return { salaryMin: null, salaryMax: null, currency };
  const monthlyHint = /(\/\s*(mo|month)|per month|monthly|شهري)/i.test(s);
  const annualHint = /(\/\s*(yr|year)|per year|annually|per annum|سنوي)/i.test(s);
  const toUsdMonthly = (v) => {
    let monthly = v;
    if (annualHint || (!monthlyHint && v >= 12000 && currency === 'USD')) monthly = v / 12;
    else if (!monthlyHint && v >= 200000) monthly = v / 12;
    return Math.round(monthly * (CURRENCY_USD[currency] || 1));
  };
  const values = nums.map(toUsdMonthly).filter((v) => v >= 50);
  if (!values.length) return { salaryMin: null, salaryMax: null, currency };
  return { ...sanitizeSalaryBand(Math.min(...values), Math.max(...values)), currency };
}

/**
 * Explicit pay range stated in a job description -> USD/month band.
 * US ATS postings (Greenhouse/Ashby) publish ranges like
 * "$150,000 — $200,000 USD" (often one per location zone); ~73% of a
 * sampled Greenhouse board carries one. Only $-anchored ranges count,
 * so figures like "$124 trillion market" never become a salary.
 * Multiple zone ranges widen to the overall min–max band.
 */
export function extractSalaryRange(text) {
  const s = String(text ?? '');
  const re = /\$\s?(\d[\d,]*\.?\d*)\s?(k)?\s?(?:-|–|—|to)\s?\$?\s?(\d[\d,]*\.?\d*)\s?(k)?\b/gi;
  const bands = [];
  for (const m of s.matchAll(re)) {
    const lo = Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1);
    const hi = Number(m[3].replace(/,/g, '')) * (m[4] ? 1000 : 1);
    if (!(lo > 0) || !(hi >= lo) || hi / lo > 3) continue;
    // Annual bands (>= 12k) normalise to monthly; small bands are
    // already monthly. Anything implausible for either is dropped.
    if (lo >= 12000 && hi <= 720000) bands.push([lo / 12, hi / 12]);
    else if (lo >= 300 && hi < 12000) bands.push([lo, hi]);
    if (bands.length >= 6) break;
  }
  if (!bands.length) return { salaryMin: null, salaryMax: null };
  return sanitizeSalaryBand(
    Math.min(...bands.map((b) => b[0])),
    Math.max(...bands.map((b) => b[1])),
  );
}

const SPAM_RES = [
  /guaranteed (income|profit|returns)/i,
  /earn \$?\d+.*(per day|daily|a day).*(no experience|easy|from home)/i,
  /(upfront|registration|training) fee/i,
  /crypto (giveaway|doubling|investment opportunity)/i,
  /(send|pay).*(bitcoin|usdt).*(to apply|fee|deposit)/i,
  /دخل مضمون|ربح مضمون|ادفع رسوم|رسوم تسجيل.*للتقديم/,
];
export function isSpamJob(job) {
  const text = `${job.title ?? ''} ${job.description ?? ''}`;
  return SPAM_RES.some((re) => re.test(text));
}

/** 0-100 completeness/trust score; spam collapses to 0. */
export function qualityScore(job) {
  if (isSpamJob(job)) return 0;
  let score = 40;
  if ((job.description || '').length >= 300) score += 20;
  else if ((job.description || '').length >= 120) score += 10;
  if (job.salaryMin) score += 10;
  if ((job.skills || []).length >= 3) score += 10;
  else if ((job.skills || []).length >= 1) score += 5;
  if (job.location && job.location !== 'Remote') score += 5;
  if (job.publishedAt) score += 5;
  if (/^https:\/\//.test(job.applyUrl || '')) score += 10;
  return Math.min(100, score);
}

/** Freshness rank helper: newer publishedAt first, undated last. */
export function compareFreshness(a, b) {
  const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
  const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
  return tb - ta;
}

/** Cross-source duplicate key: same role at the same company. */
export function dedupeKey(job) {
  const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return `${norm(job.title)}::${norm(job.company)}`;
}

/**
 * Validate + shape one raw normalized job. Returns null when unusable
 * (missing title/company/apply URL), so bad feed rows never reach the API.
 */
export function finalizeJob(raw) {
  const title = cleanText(raw.title, 200);
  const company = cleanText(raw.company, 120);
  const applyUrl = String(raw.applyUrl ?? '').trim();
  if (title.length < 4 || !company || !/^https:\/\//i.test(applyUrl)) return null;
  // Skills and the stated pay range are extracted from the FULL text:
  // ATS descriptions run past the 6000-char storage cap and the pay
  // range sits at the very end, so truncating first would lose both.
  const fullText = stripHtml(raw.description);
  let description = cleanText(raw.description, 6000);
  if (description.length < 30) {
    description = `${title} at ${company}. Full details and application on the original listing via ${SOURCE_LABELS[raw.source] || raw.source}.`;
  }
  if (isSpamJob({ title, description })) return null;
  const detailed = raw.salaryText ? parseSalaryDetailed(raw.salaryText) : null;
  const stated = detailed?.salaryMin || raw.salaryMin ? null : extractSalaryRange(fullText);
  const rawSalaryMin = raw.salaryMin ? toMonthly(raw.salaryMin)
    : detailed?.salaryMin || stated?.salaryMin || null;
  let rawSalaryMax = raw.salaryMax ? toMonthly(raw.salaryMax)
    : detailed?.salaryMax || stated?.salaryMax || rawSalaryMin;
  if (rawSalaryMin && rawSalaryMax && rawSalaryMax < rawSalaryMin) rawSalaryMax = rawSalaryMin;
  const { salaryMin, salaryMax } = sanitizeSalaryBand(rawSalaryMin, rawSalaryMax);
  const publishedAt = raw.publishedAt && !Number.isNaN(Date.parse(raw.publishedAt))
    ? new Date(raw.publishedAt).toISOString() : null;
  const location = cleanText(raw.location, 120) || 'Remote';
  const skills = cleanSkills([...cleanSkills(raw.skills), ...extractSkills(fullText, title)]);
  const job = {
    source: raw.source,
    externalId: String(raw.externalId ?? applyUrl).slice(0, 300),
    title,
    company,
    category: normalizeCategory(raw.category, title),
    location,
    type: TYPES.includes(raw.type) ? raw.type : normalizeType(raw.type),
    remote: raw.remote !== false,
    salaryMin: salaryMin || null,
    salaryMax: salaryMax || null,
    currency: detailed?.currency || raw.currency || 'USD',
    skills,
    description,
    applyUrl: applyUrl.slice(0, 1000),
    publishedAt,
    level: detectLevel(title),
    language: detectLanguage(`${title} ${description}`),
    country: detectCountry(location, description.slice(0, 300)),
  };
  job.workMode = detectWorkMode(job);
  job.qualityScore = qualityScore(job);
  job.fingerprint = fingerprint(job);
  return job;
}

/** Dedupe within a batch: exact fingerprint first, then title+company. */
export function dedupeJobs(jobs) {
  const byFingerprint = new Set();
  const byKey = new Set();
  const out = [];
  for (const job of jobs) {
    if (!job) continue;
    const key = dedupeKey(job);
    if (byFingerprint.has(job.fingerprint) || byKey.has(key)) continue;
    byFingerprint.add(job.fingerprint);
    byKey.add(key);
    out.push(job);
  }
  return out;
}
