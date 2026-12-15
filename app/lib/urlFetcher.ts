import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { isNonReadableLinkUrl } from './linkIntent';

export interface LinkedPageSummary {
  url: string;
  title: string;
  kind: 'google-doc' | 'webpage';
  content: string;
  description?: string;
  brandHints?: {
    themeColor?: string;
    ogImage?: string;
    fonts?: string[];
    colors?: string[];
  };
}

export interface FailedLinkedPage {
  url: string;
  reason: string;
}

export interface FetchedUrlResult {
  url: string;
  finalUrl: string;
  title: string;
  kind: 'google-doc' | 'webpage';
  content: string;
  description?: string;
  brandHints?: LinkedPageSummary['brandHints'];
  linkedPages: LinkedPageSummary[];
  failedLinkedPages: FailedLinkedPage[];
  skippedLinksCount: number;
}

const MAX_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB
const PRIMARY_TIMEOUT_MS = 12_000;
const LINKED_TIMEOUT_MS = 7_000;
const MAX_PRIMARY_CHARS = 18_000;
const MAX_LINKED_CHARS = 6_000;
const MAX_LINKED_PAGES = 5;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const IGNORED_LINK_HOSTS = new Set([
  'accounts.google.com',
  'policies.google.com',
  'support.google.com',
  'mail.google.com',
  'calendar.google.com',
  'drive.google.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'schema.org',
  'www.w3.org',
  'w3.org',
  't.co',
  'bit.ly',
]);

const NON_PAGE_EXTENSIONS =
  /\.(?:png|jpe?g|gif|webp|svg|ico|bmp|avif|mp4|mov|webm|mp3|wav|pdf|zip|tar|gz|woff2?|ttf|eot|css|js|mjs|json|xml|rss)$/i;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIp(address: string): boolean {
  const clean = address.toLowerCase();
  if (net.isIPv4(clean)) {
    return isPrivateIpv4(clean);
  }
  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // unique local
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true; // link-local
    }
    if (clean.startsWith('ff')) return true; // multicast
    const mappedV4 = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedV4) {
      return isPrivateIpv4(mappedV4[1]);
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local or private URLs are not allowed.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Private IP addresses are not allowed.');
    }
    return parsed;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve host "${host}".`);
  }

  if (!addresses.length || addresses.some((a) => isPrivateIp(a.address))) {
    throw new Error('URL resolves to a private or blocked address.');
  }

  return parsed;
}

async function readTextLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;

      const remaining = maxBytes - totalBytes;
      if (remaining <= 0) break;

      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => {});
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
}

async function safeFetch(
  initialUrl: string,
  timeoutMs: number
): Promise<{ response: Response; finalUrl: string; redirectedToGoogleLogin: boolean }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertSafePublicUrl(currentUrl);

    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,text/markdown,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return { response, finalUrl: currentUrl, redirectedToGoogleLogin: false };
      }

      const nextUrl = new URL(location, currentUrl).toString();
      const nextHost = new URL(nextUrl).hostname.toLowerCase();
      if (nextHost === 'accounts.google.com') {
        return { response, finalUrl: nextUrl, redirectedToGoogleLogin: true };
      }

      currentUrl = nextUrl;
      continue;
    }

    return { response, finalUrl: currentUrl, redirectedToGoogleLogin: false };
  }

  throw new Error('Too many redirects while fetching URL.');
}

export function parseGoogleDocUrl(rawUrl: string): { docId: string; tab: string | null } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() !== 'docs.google.com') return null;
    const match = parsed.pathname.match(/^\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
    if (!match) return null;
    const tab = parsed.searchParams.get('tab');
    return { docId: match[1], tab: tab && tab.trim() ? tab.trim() : null };
  } catch {
    return null;
  }
}

function unwrapGoogleRedirectUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (
      (parsed.hostname === 'www.google.com' || parsed.hostname === 'google.com') &&
      parsed.pathname === '/url'
    ) {
      const target = parsed.searchParams.get('q') || parsed.searchParams.get('url');
      if (target && /^https?:\/\//i.test(target)) {
        return target;
      }
    }
  } catch {
    // ignore
  }
  return rawUrl;
}

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]).replace(/\.(?:md|txt|html)$/i, '').trim();
    } catch {
      // fall through
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].replace(/\.(?:md|txt|html)$/i, '').trim();
  }
  return null;
}

function cleanGoogleDocMarkdown(raw: string): string {
  // Remove giant base64 image reference definitions emitted by Google Docs md export
  let cleaned = raw.replace(/^\[[^\]]+\]:\s*<data:image\/[^>]+>\s*$/gim, '');
  // Unwrap google.com/url?q=... redirect wrappers in markdown links
  cleaned = cleaned.replace(
    /https?:\/\/(?:www\.)?google\.com\/url\?[^\s)>"]+/gi,
    (match) => unwrapGoogleRedirectUrl(match)
  );
  // Collapse excessive blank lines
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim();
  return cleaned;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function getMetaContent(html: string, attrName: string, attrValue: string): string | undefined {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern1 = new RegExp(
    `<meta[^>]*\\b${attrName}\\s*=\\s*["']${escaped}["'][^>]*\\bcontent\\s*=\\s*["']([^"']+)["'][^>]*>`,
    'i'
  );
  const pattern2 = new RegExp(
    `<meta[^>]*\\bcontent\\s*=\\s*["']([^"']+)["'][^>]*\\b${attrName}\\s*=\\s*["']${escaped}["'][^>]*>`,
    'i'
  );
  const match = html.match(pattern1) || html.match(pattern2);
  return match?.[1] ? decodeHtmlEntities(match[1].trim()) : undefined;
}

function extractBrandHints(html: string, baseUrl: string): LinkedPageSummary['brandHints'] {
  const themeColor = getMetaContent(html, 'name', 'theme-color');
  const rawOgImage =
    getMetaContent(html, 'property', 'og:image') ||
    getMetaContent(html, 'name', 'twitter:image');

  let ogImage: string | undefined;
  if (rawOgImage) {
    try {
      ogImage = new URL(rawOgImage, baseUrl).toString();
    } catch {
      ogImage = undefined;
    }
  }

  // Extract Google Font family names or @font-face font-family hints
  const fontSet = new Set<string>();
  const googleFontMatches = html.matchAll(/fonts\.googleapis\.com\/css2?\?[^"'>\s]+/gi);
  for (const m of googleFontMatches) {
    const famMatches = m[0].matchAll(/family=([A-Za-z0-9+_-]+)/gi);
    for (const fm of famMatches) {
      fontSet.add(fm[1].replace(/\+/g, ' '));
    }
  }
  const fontFaceMatches = html.matchAll(/font-family\s*:\s*['"]?([A-Za-z][A-Za-z0-9\s-]{1,30})['"]?/gi);
  for (const m of fontFaceMatches) {
    const name = m[1].trim();
    if (!/^(?:inherit|initial|unset|sans-serif|serif|monospace|system-ui|-apple-system|BlinkMacSystemFont|ui-sans-serif|ui-serif|ui-monospace)$/i.test(name)) {
      fontSet.add(name);
    }
    if (fontSet.size >= 6) break;
  }

  // Extract most frequent non-grayscale hex colors from inline CSS for palette inspiration
  const colorCounts = new Map<string, number>();
  const styleBlocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
  const styleCorpus = styleBlocks.join('\n');
  const hexMatches = styleCorpus.matchAll(/#([0-9a-fA-F]{6})\b/g);
  for (const m of hexMatches) {
    const hex = `#${m[1].toLowerCase()}`;
    const r = Number.parseInt(m[1].slice(0, 2), 16);
    const g = Number.parseInt(m[1].slice(2, 4), 16);
    const b = Number.parseInt(m[1].slice(4, 6), 16);
    // Keep accent / brand colors as well as distinct darks/lights, skipping pure white/black spam
    if (hex === '#ffffff' || hex === '#000000') continue;
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    const weight = spread >= 20 ? 3 : 1;
    colorCounts.set(hex, (colorCounts.get(hex) ?? 0) + weight);
  }
  const colors = [...colorCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([hex]) => hex);

  if (!themeColor && !ogImage && fontSet.size === 0 && colors.length === 0) {
    return undefined;
  }

  return {
    ...(themeColor ? { themeColor } : {}),
    ...(ogImage ? { ogImage } : {}),
    ...(fontSet.size > 0 ? { fonts: [...fontSet].slice(0, 5) } : {}),
    ...(colors.length > 0 ? { colors } : {}),
  };
}

function htmlToReadableMarkdown(html: string): {
  title: string;
  description?: string;
  markdown: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title =
    getMetaContent(html, 'property', 'og:title') ||
    (titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '') ||
    'Webpage';

  const description =
    getMetaContent(html, 'name', 'description') ||
    getMetaContent(html, 'property', 'og:description');

  // Prefer <main> or <article> when substantial, otherwise full <body>
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let body = bodyMatch ? bodyMatch[1] : html;

  // Strip non-content elements
  body = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|canvas)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  // Convert structural tags into Markdown-like text
  body = body
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<h[4-6]\b[^>]*>([\s\S]*?)<\/h[4-6]>/gi, '\n#### $1\n')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|header|footer|tr|blockquote)>/gi, '\n\n')
    .replace(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
      const cleanLabel = label.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanLabel) return '';
      return `[${cleanLabel}](${href})`;
    })
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(body)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, description, markdown: decoded };
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()}\n\n[…truncated after ${maxChars.toLocaleString()} characters]`;
}

function extractOutboundUrls(
  text: string,
  sourceUrl: string,
  rawHtml?: string
): string[] {
  const found = new Set<string>();
  let sourceParsed: URL | null = null;
  try {
    sourceParsed = new URL(sourceUrl);
  } catch {
    sourceParsed = null;
  }

  const addCandidate = (raw: string) => {
    const trimmed = raw
      .trim()
      .replace(/\\([_~*&=?-])/g, '$1')
      .replace(/[),.;:!?\]>'"]+$/, '');
    if (!trimmed) return;

    let resolved: URL;
    try {
      resolved = new URL(unwrapGoogleRedirectUrl(trimmed), sourceUrl);
    } catch {
      return;
    }

    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
    resolved.hash = '';

    const host = resolved.hostname.toLowerCase();
    if (IGNORED_LINK_HOSTS.has(host)) return;
    if (NON_PAGE_EXTENSIONS.test(resolved.pathname)) return;
    if (isNonReadableLinkUrl(resolved.toString())) return;

    // Skip same URL or same-doc anchor links
    if (sourceParsed) {
      const sourceClean = new URL(sourceParsed.toString());
      sourceClean.hash = '';
      if (resolved.toString() === sourceClean.toString()) return;
      // If source is a regular webpage, prioritize external links over internal nav noise
      if (
        !parseGoogleDocUrl(sourceUrl) &&
        host === sourceParsed.hostname.toLowerCase()
      ) {
        return;
      }
    }

    // Skip social share intent links
    if (
      (host.endsWith('twitter.com') || host.endsWith('x.com')) &&
      resolved.pathname.startsWith('/intent')
    ) {
      return;
    }

    found.add(resolved.toString());
  };

  // Markdown links [label](url)
  for (const m of text.matchAll(/\]\((https?:\/\/[^\s)]+)\)/gi)) {
    if (m[1]) addCandidate(m[1]);
  }

  // Raw URLs in text/markdown
  for (const m of text.matchAll(/https?:\/\/[^\s<>()[\]"']+/gi)) {
    if (m[0]) addCandidate(m[0]);
  }

  // HTML anchors when present
  if (rawHtml) {
    for (const m of rawHtml.matchAll(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["']/gi)) {
      if (m[1]) addCandidate(m[1]);
    }
  }

  // Prefer one link per unique domain first (so a doc with 3 links to electrictwin.com + 1 link to another site covers breadth)
  const byHost: string[] = [];
  const extras: string[] = [];
  const seenHosts = new Set<string>();
  for (const u of found) {
    const h = new URL(u).hostname.toLowerCase();
    if (!seenHosts.has(h)) {
      seenHosts.add(h);
      byHost.push(u);
    } else {
      extras.push(u);
    }
  }

  return [...byHost, ...extras];
}

async function fetchSingleUrl(
  rawUrl: string,
  timeoutMs: number,
  maxChars: number
): Promise<{
  finalUrl: string;
  title: string;
  kind: 'google-doc' | 'webpage';
  content: string;
  rawTextForLinks: string;
  rawHtml?: string;
  description?: string;
  brandHints?: LinkedPageSummary['brandHints'];
}> {
  const googleDoc = parseGoogleDocUrl(rawUrl);

  if (googleDoc) {
    const tabParam = googleDoc.tab ? `&tab=${encodeURIComponent(googleDoc.tab)}` : '';
    const mdExportUrl = `https://docs.google.com/document/d/${googleDoc.docId}/export?format=md${tabParam}`;

    const initial = await safeFetch(mdExportUrl, timeoutMs);
    let response = initial.response;
    let finalUrl = initial.finalUrl;

    if (initial.redirectedToGoogleLogin || response.status === 401 || response.status === 403) {
      throw new Error(
        'This Google Doc is private. Set sharing to "Anyone with the link can view", or copy & paste its contents directly into the chat.'
      );
    }

    // Fallback to plain text export if markdown export fails
    if (!response.ok) {
      const txtExportUrl = `https://docs.google.com/document/d/${googleDoc.docId}/export?format=txt${tabParam}`;
      const fallback = await safeFetch(txtExportUrl, timeoutMs);
      response = fallback.response;
      finalUrl = fallback.finalUrl;
      if (fallback.redirectedToGoogleLogin || response.status === 401 || response.status === 403) {
        throw new Error(
          'This Google Doc is private. Set sharing to "Anyone with the link can view", or copy & paste its contents directly into the chat.'
        );
      }
      if (!response.ok) {
        throw new Error(`Could not fetch Google Doc (HTTP ${response.status}).`);
      }
    }

    const rawText = await readTextLimited(response, MAX_RESPONSE_BYTES);
    // Guard against HTML login page returned with 200
    if (/^\s*<!doctype html/i.test(rawText) && /accounts\.google\.com|ServiceLogin/i.test(rawText)) {
      throw new Error(
        'This Google Doc requires sign-in. Set sharing to "Anyone with the link can view", or paste its text into chat.'
      );
    }

    const cleaned = cleanGoogleDocMarkdown(rawText);
    const filenameTitle = parseContentDispositionFilename(
      response.headers.get('content-disposition')
    );
    const headingMatch = cleaned.match(/^#\s+(.{2,100})$/m);
    const title =
      filenameTitle ||
      headingMatch?.[1]?.replace(/[*_`]/g, '').trim() ||
      `Google Doc (${googleDoc.docId.slice(0, 8)})`;

    return {
      finalUrl,
      title,
      kind: 'google-doc',
      content: truncateText(cleaned, maxChars),
      rawTextForLinks: cleaned,
    };
  }

  // General public webpage
  const { response, finalUrl } = await safeFetch(rawUrl, timeoutMs);
  if (!response.ok) {
    throw new Error(`Could not fetch URL (HTTP ${response.status}).`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const bodyText = await readTextLimited(response, MAX_RESPONSE_BYTES);

  if (contentType.includes('text/plain') || contentType.includes('text/markdown')) {
    const parsedUrl = new URL(finalUrl);
    return {
      finalUrl,
      title: parsedUrl.hostname + (parsedUrl.pathname !== '/' ? parsedUrl.pathname : ''),
      kind: 'webpage',
      content: truncateText(bodyText.trim(), maxChars),
      rawTextForLinks: bodyText,
    };
  }

  const { title, description, markdown } = htmlToReadableMarkdown(bodyText);
  const brandHints = extractBrandHints(bodyText, finalUrl);

  const looksBlockedOrEmpty =
    markdown.length < 80 ||
    (/just a moment|attention required|verify you are human|enable javascript/i.test(
      `${title} ${markdown.slice(0, 400)}`
    ) &&
      markdown.length < 600);

  if (looksBlockedOrEmpty) {
    throw new Error(
      'This page blocked automated reading or requires JavaScript to render.'
    );
  }

  return {
    finalUrl,
    title,
    kind: 'webpage',
    content: truncateText(markdown, maxChars),
    rawTextForLinks: markdown,
    rawHtml: bodyText,
    description,
    brandHints,
  };
}

export async function fetchUrlWithLinks(
  rawUrl: string,
  options: { followLinks?: boolean; maxLinkedPages?: number } = {}
): Promise<FetchedUrlResult> {
  const followLinks = options.followLinks ?? true;
  const maxLinked = Math.min(options.maxLinkedPages ?? MAX_LINKED_PAGES, MAX_LINKED_PAGES);

  const primary = await fetchSingleUrl(rawUrl, PRIMARY_TIMEOUT_MS, MAX_PRIMARY_CHARS);

  const linkedPages: LinkedPageSummary[] = [];
  const failedLinkedPages: FailedLinkedPage[] = [];
  let skippedLinksCount = 0;

  if (followLinks && maxLinked > 0) {
    const outbound = extractOutboundUrls(
      primary.rawTextForLinks,
      rawUrl,
      primary.rawHtml
    );

    const targets = outbound.slice(0, maxLinked);
    skippedLinksCount = Math.max(0, outbound.length - targets.length);

    if (targets.length > 0) {
      const results = await Promise.allSettled(
        targets.map(async (targetUrl): Promise<LinkedPageSummary> => {
          const sub = await fetchSingleUrl(targetUrl, LINKED_TIMEOUT_MS, MAX_LINKED_CHARS);
          return {
            url: targetUrl,
            title: sub.title,
            kind: sub.kind,
            content: sub.content,
            ...(sub.description ? { description: sub.description } : {}),
            ...(sub.brandHints ? { brandHints: sub.brandHints } : {}),
          };
        })
      );

      results.forEach((r, idx) => {
        if (r.status === 'fulfilled' && r.value.content.trim().length > 0) {
          linkedPages.push(r.value);
        } else {
          const reason =
            r.status === 'rejected' && r.reason instanceof Error
              ? r.reason.message
              : 'Could not read linked page.';
          failedLinkedPages.push({ url: targets[idx], reason });
        }
      });
    }
  }

  return {
    url: rawUrl,
    finalUrl: primary.finalUrl,
    title: primary.title,
    kind: primary.kind,
    content: primary.content,
    ...(primary.description ? { description: primary.description } : {}),
    ...(primary.brandHints ? { brandHints: primary.brandHints } : {}),
    linkedPages,
    failedLinkedPages,
    skippedLinksCount,
  };
}
