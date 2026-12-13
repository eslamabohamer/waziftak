// Social job-post extraction (Telegram public channel previews).
//
// Telegram channels that are public expose a no-login preview at
// https://t.me/s/<channel>. We read only that public preview, attribute
// every job to its channel, and link back to the original post / apply
// link. No login, no private groups, no protection bypass.
//
// Facebook has no equivalent public, terms-compliant feed: pages/groups
// require login and Meta's terms forbid automated scraping, so Facebook
// is documented as unavailable in README and only an official-feed/manual
// source id (`facebook`) exists for future permitted integrations.
//
// Posts are unstructured, so extraction is rule-based (Arabic + English)
// with conservative rejection: non-job posts (lessons, ads, channel
// promos), scam patterns (crypto giveaways, guaranteed income, upfront
// fees), stale posts and duplicates never reach ingest.
import { finalizeJob, parseSalaryText } from './normalize.mjs';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(\w+);/g, (m, name) => ENTITIES[name] ?? m);
}

/** Parse t.me/s/<channel> preview HTML into raw posts. */
export function parseTelegramPreview(html, channel) {
  const posts = [];
  const blocks = String(html).split('tgme_widget_message_wrap').slice(1);
  for (const block of blocks) {
    const post = block.match(/data-post="([^"]+)"/)?.[1];
    if (!post) continue;
    const textHtml = block.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)?.[1] || '';
    const links = [...textHtml.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => decodeEntities(m[1]));
    // Inline apply buttons render outside the text div.
    const buttons = [...block.matchAll(/tgme_widget_message_inline_button[^>]*href="(https?:\/\/[^"]+)"/g)]
      .map((m) => decodeEntities(m[1]));
    const text = decodeEntities(
      textHtml.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '),
    ).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
    if (!text) continue; // service messages (channel created, photo only…)
    posts.push({
      channel,
      postId: post,
      url: `https://t.me/${post}`,
      text,
      links: [...new Set([...links, ...buttons])],
      publishedAt: block.match(/datetime="([^"]+)"/)?.[1] || null,
    });
  }
  return posts;
}

const SKILL_WORDS = [
  'React', 'TypeScript', 'JavaScript', 'Node.js', 'Python', 'Java', 'PHP', 'Laravel',
  'Vue', 'Angular', 'Next.js', 'SQL', 'PostgreSQL', 'MySQL', 'Docker', 'AWS', 'Excel',
  'Figma', 'Photoshop', 'Illustrator', 'SEO', 'WordPress', 'Flutter', 'Kotlin', 'Swift',
  'Go', 'Rust', 'C#', '.NET', 'Django', 'FastAPI', 'Kubernetes', 'Linux', 'Git',
  'تسويق', 'مبيعات', 'محاسبة', 'تصميم', 'برمجة', 'ترجمة', 'كتابة محتوى', 'خدمة عملاء',
];
const LOCATION_WORDS = [
  'Cairo', 'Giza', 'Alexandria', 'Maadi', 'Nasr City', 'New Cairo', 'Egypt', 'Dubai',
  'Abu Dhabi', 'Riyadh', 'Jeddah', 'Saudi', 'Qatar', 'Doha', 'Kuwait', 'Amman', 'Jordan',
  'القاهرة', 'الجيزة', 'الإسكندرية', 'المعادي', 'مدينة نصر', 'التجمع', 'مصر', 'دبي',
  'أبوظبي', 'الرياض', 'جدة', 'السعودية', 'قطر', 'الدوحة', 'الكويت', 'عمّان', 'عمان',
  'الأردن', 'الإمارات', 'المنصورة', 'طنطا', 'أسيوط', 'بغداد', 'العراق', 'بورسعيد', 'الشارقة', 'المقطم', 'مدينة بدر', 'الخبر', 'الدمام', 'مسقط', 'عُمان', 'البحرين', 'المنامة',
];
const JOB_HINTS = /(hiring|vacancy|job opportunity|we are looking|apply|send your cv|مطلوب|وظيفة|وظائف|فرصة عمل|شاغر|للتقديم|إرسال السيرة|ارسال السيرة|نبحث عن|تعيين|توظيف)/i;
const NON_JOB = /(درس|دليل القبول|دليل القالب|cover letter|اشترك في قناتنا|فعّل الإشعارات|channel created|giveaway|airdrop|guaranteed income|earn \$\d+ per day|investment opportunity|double your|رسوم تسجيل|ادفع أولاً|ربح مضمون|استثمار مضمون|كورس مجاني|دورة تدريبية مجانية|أكتر الوظايف مشاهدة|الأكثر مشاهدة|top viewed)/i;
const PROMO_ONLY = /(اشترك|subscribe|follow us|تابعنا).{0,40}(قناة|channel|واتساب|whatsapp)/i;

function cleanLine(line) {
  return line.replace(/^[\s\p{Extended_Pictographic}️•·\-–—*#>]+/u, '').replace(/\*+/g, '').trim();
}

function extractCompany(text, channelName) {
  const patterns = [
    /(?:الشركة|شركة|company)\s*[:：]\s*([^\n|،]{2,60})/i,
    /(?:hiring|looking for)[^\n]{0,60}?\bfor\s+([A-Z][\w&.' -]{2,50})/,
    /\bfor\s+([A-Z][\w&.' -]{2,50})\s+with the below/i,
    /فريق\s+([^\s\n]{2,40})\s+(?:يبحث|تبحث)/,
    /شركة\s+([^\s\n،]{2,40})\s+(?:تعلن|تبحث|تطلب|هي)/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const name = cleanLine(m[1]).replace(/\s*\(.*$/, '').trim();
      if (name && !/^(غير معلن|كبرى|undisclosed|confidential)$/i.test(name)) return name;
      if (name) return `${name} (via ${channelName})`;
    }
  }
  return `Telegram: ${channelName}`;
}

function extractTitle(text) {
  const lines = text.split('\n').map(cleanLine).filter(Boolean);
  for (const line of lines.slice(0, 6)) {
    if (/^(job opportunity|وظائف|فرص عمل عن بعد|hiring|we are hiring|مطلوب فوراً?)$/i.test(line)) continue;
    const m = line.match(/^(?:وظيفة جديدة|فرصة عمل|شاغر وظيفي|وظيفة|مطلوب|hiring|vacancy)\s*[:：\-–]?\s*(.+)$/i);
    const candidate = (m ? m[1] : line).replace(/[:：]\s*$/, '').trim();
    if (candidate.length >= 4 && candidate.length <= 120 && !/^https?:/i.test(candidate)
      && !/(اشترك|subscribe|درس|دليل)/i.test(candidate)) return candidate;
  }
  return null;
}

function extractApplyUrl(post) {
  const external = post.links.filter((u) =>
    !/^https?:\/\/t\.me\//i.test(u) && !/whatsapp\.com\/channel/i.test(u));
  if (external.length) return external[0];
  const email = post.text.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0];
  if (email) return post.url; // apply-by-email posts link back to the post
  return post.url;
}

/**
 * Turn one raw social post into zero or more normalized jobs.
 * Digest posts ("5 remote roles… Title — Company" sections) split into
 * one job per section. Returns [] for non-jobs / scams / stale posts.
 */
export function jobsFromSocialPost(post, { channelName = post.channel, maxAgeDays = 60, now = Date.now() } = {}) {
  const text = post.text || '';
  if (text.length < 40 || NON_JOB.test(text) || PROMO_ONLY.test(text)) return [];
  if (post.publishedAt) {
    const age = now - Date.parse(post.publishedAt);
    if (Number.isFinite(age) && age > maxAgeDays * 86400e3) return [];
  }
  const hasApply = post.links.some((u) => !/^https?:\/\/t\.me\//i.test(u))
    || /[\w.+-]+@[\w-]+\.[\w.]+/.test(text);
  const digestHeads = text.split('\n').filter((l) => /^.{4,90}?\s+[—–-]\s+[A-Z]/.test(cleanLine(l))).length;
  if (!JOB_HINTS.test(text) && !hasApply && digestHeads < 2) return [];

  // Digest split: sections headed "Title — Company".
  const sections = [];
  const lines = text.split('\n');
  let current = null;
  for (const line of lines) {
    const head = cleanLine(line).match(/^(.{4,90}?)\s+[—–-]\s+([A-Z][\w&.' -]{1,50})$/);
    if (head && !/^(remote|apply|note)/i.test(head[1])) {
      current = { title: head[1].trim(), company: head[2].trim(), body: [] };
      sections.push(current);
    } else if (current) current.body.push(line);
  }
  const remote = /(remote|عن بُعد|عن بعد|ريموتلي|work from home)/i.test(text);
  const type = /(part[- ]time|دوام جزئي)/i.test(text) ? 'Part-time'
    : /(intern|تدريب|متدرب)/i.test(text) ? 'Internship'
    : /(contract|freelance|عقد|مستقل)/i.test(text) ? 'Contract' : 'Full-time';
  const location = LOCATION_WORDS.find((w) => text.includes(w))
    || (remote ? 'Remote' : 'Egypt');
  const skills = SKILL_WORDS.filter((w) => new RegExp(`(^|[^\\w])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w]|$)`, 'i').test(text));
  const salary = /(\$|usd|دولار|راتب|salary)/i.test(text) ? parseSalaryText(text) : { salaryMin: null, salaryMax: null };
  const base = {
    source: 'telegram',
    category: text,
    location, type, remote,
    skills,
    salaryMin: salary.salaryMin, salaryMax: salary.salaryMax,
    publishedAt: post.publishedAt,
  };

  if (sections.length >= 2) {
    return sections.map((s, i) => finalizeJob({
      ...base,
      externalId: `${post.postId}#${i}`,
      title: s.title,
      company: s.company,
      description: `${s.title} at ${s.company}. ${s.body.join(' ')} (via Telegram channel ${channelName}: ${post.url})`,
      applyUrl: extractApplyUrl(post),
    })).filter(Boolean);
  }

  let title = extractTitle(text);
  if (!title || /^(مشروع من منصة|project from)/i.test(title)) {
    const slug = decodeURIComponent(extractApplyUrl(post)).split('/').filter(Boolean).pop() || '';
    const fromSlug = slug.replace(/^\d+-/, '').replace(/[-_]+/g, ' ').trim();
    if (fromSlug.length >= 8) title = fromSlug.slice(0, 120);
  }
  if (!title) return [];
  const job = finalizeJob({
    ...base,
    externalId: post.postId,
    title,
    company: extractCompany(text, channelName),
    description: `${text}\n\nSource: Telegram channel ${channelName} (${post.url})`,
    applyUrl: extractApplyUrl(post),
  });
  return job ? [job] : [];
}

/** Fetch one public Telegram channel preview and extract its jobs. */
export async function fetchTelegramChannel(channel, { fetchText, delayMs = 0 } = {}) {
  const html = await fetchText(`https://t.me/s/${channel.username}`, 'text/html');
  const posts = parseTelegramPreview(html, channel.username);
  const jobs = posts.flatMap((p) => jobsFromSocialPost(p, { channelName: channel.name || channel.username }));
  return { posts: posts.length, jobs };
}
