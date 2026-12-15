export type UrlMode = 'read' | 'plain';

export interface AnalyzedUrl {
  url: string;
  rawText: string;
  start: number;
  end: number;
  isGoogleDoc: boolean;
  isNonReadable: boolean;
  recommendedMode: UrlMode;
}

const NON_PAGE_EXTENSIONS =
  /\.(?:png|jpe?g|gif|webp|svg|ico|bmp|avif|mp4|mov|webm|mp3|wav|pdf|zip|tar|gz|woff2?|ttf|eot|css|js|mjs|json|xml|rss)$/i;

/**
 * Domains that are typically link destinations (scheduling, meetings, forms,
 * shorteners, social profiles, checkout) or block automated reading anyway.
 * Automatic reading skips these by default; users can still click "Read"
 * explicitly if they want to try fetching one.
 */
const NON_READABLE_DOMAINS = [
  // Booking / scheduling / calendar
  'calendly.com',
  'cal.com',
  'acuityscheduling.com',
  'savvycal.com',
  'tidycal.com',
  'oncehub.com',
  'scheduleonce.com',
  'chilipiper.com',
  'koalendar.com',
  'youcanbook.me',
  'doodle.com',
  'zcal.co',
  'calendar.app.google',
  'calendar.google.com',
  // Video / meeting rooms
  'zoom.us',
  'meet.google.com',
  'teams.microsoft.com',
  'teams.live.com',
  'whereby.com',
  'around.co',
  // Link shorteners & link-in-bio
  'bit.ly',
  'tinyurl.com',
  't.co',
  'ow.ly',
  'rb.gy',
  'is.gd',
  'buff.ly',
  'shorturl.at',
  'lnkd.in',
  'goo.gl',
  'rebrand.ly',
  'cutt.ly',
  'linktr.ee',
  'beacons.ai',
  'bio.link',
  'linkin.bio',
  'dub.sh',
  'dub.co',
  // Social & messaging profiles/invites (also typically login-gated or JS-blocked)
  'instagram.com',
  'facebook.com',
  'fb.me',
  'linkedin.com',
  'twitter.com',
  'x.com',
  'tiktok.com',
  'threads.net',
  'youtube.com',
  'youtu.be',
  'discord.gg',
  'discord.com',
  'wa.me',
  'chat.whatsapp.com',
  't.me',
  // Forms, checkout, payments, app stores
  'forms.gle',
  'typeform.com',
  'tally.so',
  'surveymonkey.com',
  'jotform.com',
  'checkout.stripe.com',
  'buy.stripe.com',
  'billing.stripe.com',
  'pay.stripe.com',
  'book.stripe.com',
  'paypal.me',
  'venmo.com',
  'apps.apple.com',
  'play.google.com',
  // Google utility hosts (note: docs.google.com is intentionally NOT here)
  'accounts.google.com',
  'policies.google.com',
  'support.google.com',
  'mail.google.com',
  'drive.google.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
];

const NON_READABLE_HOST_PATTERNS = [
  /^meetings(?:-[a-z0-9]+)?\.hubspot\.com$/i,
  /^meetings\./i,
  /^calendar\./i,
];

function hostMatchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function isGoogleDocUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() !== 'docs.google.com') return false;
    return /^\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function isNonReadableLinkUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return true;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return true;
  }

  const host = parsed.hostname.toLowerCase();
  if (NON_PAGE_EXTENSIONS.test(parsed.pathname)) {
    return true;
  }

  if (host === 'docs.google.com' && /^\/forms\//i.test(parsed.pathname)) {
    return true;
  }

  if (NON_READABLE_DOMAINS.some((domain) => hostMatchesDomain(host, domain))) {
    return true;
  }

  if (NON_READABLE_HOST_PATTERNS.some((pattern) => pattern.test(host))) {
    return true;
  }

  return false;
}

export function formatShortUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '');
    const query = parsed.search ? parsed.search : '';
    return `${host}${path}${query}`;
  } catch {
    return rawUrl.replace(/^https?:\/\/(www\.)?/i, '');
  }
}

function getSentenceBefore(text: string, start: number): string {
  const window = text.slice(Math.max(0, start - 200), start);
  // Split on newline, ?, !, ; or period followed by whitespace (so domains aren't split)
  const parts = window.split(/(?:\n|[!?;]|\.\s+)/);
  return parts[parts.length - 1] ?? '';
}

function getClauseBefore(text: string, start: number): string {
  const sentence = getSentenceBefore(text, start);
  // Split at coordinating conjunctions so mixed prompts like
  // "Use https://docs.google.com/... for copy and replace CTA with https://..."
  // evaluate each URL in its own clause.
  const parts = sentence.split(/\b(?:and|but|also|then)\b/i);
  return parts[parts.length - 1] ?? sentence;
}

function getClauseAfter(text: string, end: number): string {
  const window = text.slice(end, Math.min(text.length, end + 140));
  const match = window.match(/^[\s\S]*?(?=\n|[!?;]|\.\s+|\b(?:and|but|also)\b|$)/i);
  return match ? match[0] : window;
}

const EXPLICIT_READ_BEFORE_RE =
  /\b(?:read|reading|fetch|fetching|scrape|scraping|summarize|summarise|extract|inspect|analyze|analyse|review|parse|import|based\s+on|inspired\s+by|inspiration\s+from|copy\s+from|content\s+from|text\s+from|info\s+from|details\s+from|match(?:ing)?\s+(?:the\s+)?(?:brand|style|design|theme|look|vibe|colors?))\b|\b(?:turn|convert)\s+(?:this\s+)?(?:doc|google\s+doc|page|article|post|blog)?\s*$/i;

const EXPLICIT_READ_AFTER_RE =
  /^\s*["'`)\]]*\s*(?:for\s+(?:copy|content|inspiration|brand|design|reference|style|context|info|details)|as\s+(?:inspiration|reference)|into\s+(?:a|an|the)\s+(?:newsletter|blog|article|page|email|case\s+study|landing\s+page))/i;

const LINK_NOUN =
  '(?:link|links|url|urls|href|hrefs|cta|ctas|button|buttons|btn|anchor|anchors|destination|redirect|booking|calendly|calendar|scheduling|checkout)';

const VERB_WITH_LINK_NOUN_BEFORE_RE = new RegExp(
  `\\b(?:replace|replacing|swap|swapping|substitute|switch|switching|change|changing|update|updating|set|setting|fix|fixing|edit|editing|put|putting|add|adding|use|using|insert|inserting|assign|assigning|map|mapping|wire|wiring|connect|connecting|attach|attaching)\\b[^.!?\\n]{0,80}\\b${LINK_NOUN}\\b(?:[^.!?\\n]{0,40}\\b(?:with|to|for|at|into|as|is|=|:))?\\s*["'\`(\\[]*$`,
  'i'
);

const HYPERLINK_VERB_BEFORE_RE =
  /\b(?:point|pointing|repoint|repointing|relink|relinking|hyperlink|hyperlinking|redirect|redirecting)\b[^.!?\n]{0,70}\b(?:to|at|with)\s*["'`(\[]*$/i;

const VERB_LINK_TO_BEFORE_RE =
  /(?:^|\b(?:make|have|let|add\s+a|please|now|can\s+you|could\s+you|want\s+to|should|will|to)\s+(?:the\s+|this\s+|that\s+|it\s+)?(?:[a-z0-9'"-]+\s+){0,4})\blink(?:s|ed|ing)?\b[^.!?\n]{0,50}\b(?:to|with)\s*["'`(\[]*$/i;

const START_LINK_TO_BEFORE_RE =
  /^\s*link\s+(?:the\s+|this\s+|that\s+|all\s+|our\s+|my\s+)?[^.!?\n]{1,50}\bto\s*["'`(\[]*$/i;

const ELEMENT_GO_TO_BEFORE_RE =
  /\b(?:button|buttons|btn|cta|ctas|anchor|logo|banner|badge|card|image|icon|heading)\b[^.!?\n]{0,40}\b(?:go|goes|going|open|opens|navigate|navigates|lead|leads|send|sends|take|takes)\s+(?:users\s+|them\s+|visitors\s+|readers\s+)?to\s*["'`(\[]*$/i;

const BARE_REPLACE_BEFORE_RE =
  /\b(?:replace|replacing|swap|swapping|substitute)\s+(?:it\s+|this\s+|that\s+|the\s+old\s+(?:one|link|url)\s+)?(?:with|to|for|in)\s*["'`(\[]*$/i;

const REMOVE_OR_DIRECT_REPLACE_URL_BEFORE_RE =
  /\b(?:replace|replacing|swap|swapping|remove|removing|delete|deleting|unlink|unlinking)\s+(?:the\s+|this\s+|that\s+)?(?:(?:old|current|existing|broken|dead)\s+)?(?:link\s+|url\s+)?["'`(\[]*$/i;

const LINK_LABEL_BEFORE_RE =
  /\b(?:new|updated|replacement|cta|button|booking|calendly|calendar|demo|meeting|call|signup|sign-up|register|checkout|footer|header|nav|hero|social|external|target|destination)\s+(?:link|url|href)\s*(?:is|to|with|=|:)?\s*["'`(\[]*$|\b(?:href|cta\s+url|button\s+url|booking\s+url|destination\s+url)\s*(?:is|to|with|=|:)?\s*["'`(\[]*$/i;

const URL_SWAP_SECOND_BEFORE_RE =
  /\b(?:replace|replacing|swap|swapping|switch|switching|change|changing|update|updating)\s+https?:\/\/\S+\s+(?:with|to|for|into|and)\s*["'`(\[]*$/i;

const URL_SWAP_FIRST_BEFORE_RE =
  /\b(?:replace|replacing|swap|swapping|switch|switching|change|changing|update|updating|remove|removing)\s*["'`(\[]*$/i;

const URL_SWAP_FIRST_AFTER_RE =
  /^\s*["'`)\]]*\s*(?:with|to|for|into|and)\s+https?:\/\//i;

const LINK_PURPOSE_AFTER_RE = new RegExp(
  `^\\s*["'\`)\\]]*\\s*(?:for|as|on|in|to)\\s+(?:the\\s+|our\\s+|my\\s+|that\\s+|this\\s+|all\\s+)?(?:[a-z0-9'-]+\\s+){0,3}${LINK_NOUN}\\b`,
  'i'
);

const LINK_INSTRUCTION_AFTER_RE = new RegExp(
  `^\\s*["'\`)\\]]*[\\s,–—:-]*(?:(?:replace|swap|change|update|set|point|relink|repoint|use|put|add|make)\\b[^.!?\\n]{0,60}\\b${LINK_NOUN}\\b|(?:to\\s+replace|instead\\s+of)\\b|\\(\\s*(?:(?:new|updated|replacement|cta|button|booking|calendly|demo|meeting|call|signup|checkout)\\s+){0,3}(?:link|url|href|cta)\\s*\\))`,
  'i'
);

export function recommendUrlMode(
  fullText: string,
  start: number,
  end: number,
  normalizedUrl: string
): UrlMode {
  // 1. Booking, scheduling, social, shortener, asset, and non-content URLs default to plain link
  if (isNonReadableLinkUrl(normalizedUrl)) {
    return 'plain';
  }

  // 2. Inside HTML/CSS attribute syntax (e.g. href="https://...", src="https://...")
  const immediatePrefix = fullText.slice(Math.max(0, start - 24), start);
  if (/(?:\b(?:href|src|action|poster)\s*=\s*["']?|url\(\s*["']?)$/i.test(immediatePrefix)) {
    return 'plain';
  }

  const sentenceBefore = getSentenceBefore(fullText, start);
  const clauseBefore = getClauseBefore(fullText, start);
  const clauseAfter = getClauseAfter(fullText, end);
  const sentenceHasPriorUrl = /https?:\/\//i.test(sentenceBefore);

  // 3. Arrow / URL-to-URL replacement (e.g. "https://old.com -> https://new.com", "replace X with Y")
  if (/(?:->|=>|→)\s*["'`(\[]*$/.test(clauseBefore)) return 'plain';
  if (/^\s*["'`)\]]*\s*(?:->|=>|→)/.test(clauseAfter)) return 'plain';
  if (URL_SWAP_SECOND_BEFORE_RE.test(sentenceBefore)) return 'plain';
  if (URL_SWAP_FIRST_BEFORE_RE.test(clauseBefore) && URL_SWAP_FIRST_AFTER_RE.test(clauseAfter)) {
    return 'plain';
  }

  // 4. Explicit read / content-extraction phrasing in the same clause
  if (EXPLICIT_READ_BEFORE_RE.test(clauseBefore) || EXPLICIT_READ_AFTER_RE.test(clauseAfter)) {
    return 'read';
  }

  // 5. Link replacement / hyperlink assignment phrasing before the URL
  if (
    VERB_WITH_LINK_NOUN_BEFORE_RE.test(clauseBefore) ||
    (!sentenceHasPriorUrl && VERB_WITH_LINK_NOUN_BEFORE_RE.test(sentenceBefore)) ||
    HYPERLINK_VERB_BEFORE_RE.test(clauseBefore) ||
    VERB_LINK_TO_BEFORE_RE.test(clauseBefore) ||
    START_LINK_TO_BEFORE_RE.test(clauseBefore) ||
    ELEMENT_GO_TO_BEFORE_RE.test(clauseBefore) ||
    BARE_REPLACE_BEFORE_RE.test(clauseBefore) ||
    REMOVE_OR_DIRECT_REPLACE_URL_BEFORE_RE.test(clauseBefore) ||
    LINK_LABEL_BEFORE_RE.test(clauseBefore)
  ) {
    return 'plain';
  }

  // 6. Link replacement / hyperlink assignment phrasing after the URL
  if (LINK_PURPOSE_AFTER_RE.test(clauseAfter) || LINK_INSTRUCTION_AFTER_RE.test(clauseAfter)) {
    return 'plain';
  }

  return 'read';
}

export function analyzeUrlsInText(text: string): AnalyzedUrl[] {
  const results: AnalyzedUrl[] = [];
  const seen = new Set<string>();
  const regex = /https?:\/\/[^\s<>()[\]"']+/gi;

  for (const match of text.matchAll(regex)) {
    const raw = match[0];
    const start = match.index ?? 0;
    const cleaned = raw.replace(/[),.;:!?\]>'"]+$/, '');
    if (!cleaned) continue;

    let normalized: string;
    try {
      normalized = new URL(cleaned).toString();
    } catch {
      continue;
    }

    if (seen.has(normalized)) continue;
    seen.add(normalized);

    const end = start + cleaned.length;
    const isGoogleDoc = isGoogleDocUrl(normalized);
    const isNonReadable = isNonReadableLinkUrl(normalized);
    const recommendedMode = recommendUrlMode(text, start, end, normalized);

    results.push({
      url: normalized,
      rawText: cleaned,
      start,
      end,
      isGoogleDoc,
      isNonReadable,
      recommendedMode,
    });
  }

  return results;
}
