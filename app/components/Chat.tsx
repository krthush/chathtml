'use client';

import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Send,
  Square,
  Bot,
  User,
  Sparkles,
  CheckCircle2,
  Maximize2,
  X,
  ImagePlus,
  FileText,
  FileCode2,
  Save,
  Plus,
  Brain,
  Undo2,
  Lock,
  AtSign,
  RotateCcw,
  AlertCircle,
  Copy,
  Check,
  Paperclip,
  Loader2,
  Globe,
  Link2,
} from 'lucide-react';
import { DEFAULT_MODEL, MODEL_OPTIONS, type ModelKey } from '@/app/lib/models';
import {
  analyzeUrlsInText,
  formatShortUrl,
  isGoogleDocUrl,
  type UrlMode,
} from '@/app/lib/linkIntent';

interface ImageAttachment {
  name: string;
  url: string;
}

interface TextAttachment {
  id: string;
  title: string;
  content: string;
  lineCount: number;
  charCount: number;
  isHtml: boolean;
}

interface TemplateAttachment {
  id: string;
  name: string;
  source: 'default' | 'custom';
  content: string;
}

interface LinkedPageSummary {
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

interface FailedUrlRef {
  url: string;
  reason: string;
}

interface UrlAttachment {
  id: string;
  url: string;
  title: string;
  kind: 'google-doc' | 'webpage';
  content: string;
  description?: string;
  brandHints?: LinkedPageSummary['brandHints'];
  linkedPages: LinkedPageSummary[];
  failedLinkedPages: FailedUrlRef[];
}

interface ExtendedMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  images?: ImageAttachment[];
  attachments?: TextAttachment[];
  templates?: TemplateAttachment[];
  links?: UrlAttachment[];
  failedLinks?: FailedUrlRef[];
}

interface CustomTemplate {
  name: string;
  url: string;
  uploadedAt: string;
}

interface TemplateCandidate {
  id: string;
  name: string;
  description: string;
  source: 'default' | 'custom';
  file?: string;
  url?: string;
}

interface ChatProps {
  onCodeUpdate: (code: string) => void;
  currentCode: string;
}

interface CodeHistory {
  messageIndex: number;
  codeSnapshot: string;
  timestamp: number;
}

interface ModalPreview {
  title: string;
  lang: string;
  code: string;
  draftAttachmentId?: string;
  draftLink?: { id: string; url: string };
}

const DEFAULT_TEMPLATES = [
  {
    name: 'Newsletter',
    file: 'newsletter.html',
    description: 'Faved email newsletter (default)',
    isDefault: true,
  },
  {
    name: 'Blog: Article',
    file: 'blog-article.html',
    description: 'Long-form blog post & guide',
    isDefault: true,
  },
  {
    name: 'Blog: Case Study',
    file: 'blog-case-study.html',
    description: 'Customer case study with results band',
    isDefault: true,
  },
  {
    name: 'Blog: Founder Series',
    file: 'blog-founder-series.html',
    description: 'Q&A founder interview transcript',
    isDefault: true,
  },
  {
    name: 'Feature: Landing Page',
    file: 'feature-landing-page.html',
    description: 'Full homepage layout, hero, case studies & FAQ',
    isDefault: true,
  },
  {
    name: 'Feature: Product Page',
    file: 'feature-page.html',
    description: 'Split hero, mock cards, walkthrough & FAQ',
    isDefault: true,
  },
  {
    name: 'Feature: Integration',
    file: 'feature-integration.html',
    description: 'Centered integration hero & 4-step funnel',
    isDefault: true,
  },
  {
    name: 'Blank',
    file: 'blank.html',
    description: 'Simple starter template',
    isDefault: true,
  },
] as const;

const LARGE_PASTE_CHAR_THRESHOLD = 400;
const LARGE_PASTE_LINE_THRESHOLD = 8;

const QUICK_PROMPTS = [
  'Update the headline and intro for a new product launch',
  'Make the copy punchier and tighten the spacing',
  'Add a new highlighted section with a CTA button',
];

const templateContentCache = new Map<string, string>();

function formatCharCount(count: number): string {
  if (count >= 1000) {
    return `${(count / 1000).toFixed(1)}k chars`;
  }
  return `${count} chars`;
}

function formatTemplateName(name: string): string {
  return name
    .replace(/-/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function createTextAttachment(content: string, customName?: string): TextAttachment {
  const normalized = content.replace(/\r\n/g, '\n');
  const lineCount = normalized.split('\n').length;
  const charCount = normalized.length;
  const isHtml = /<(?:!doctype|html|head|body|table|div|section|style|article|tr|td|h[1-6]|p)\b/i.test(
    normalized
  );

  let title = customName?.trim() || (isHtml ? 'Pasted HTML' : 'Pasted text');
  if (!customName) {
    const titleMatch = isHtml ? normalized.match(/<title>([^<]{2,48})<\/title>/i) : null;
    if (titleMatch?.[1]?.trim()) {
      title = titleMatch[1].trim();
    }
  }

  return {
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    content: normalized,
    lineCount,
    charCount,
    isHtml,
  };
}

function getMentionMatch(text: string, cursorPos: number): { start: number; query: string } | null {
  const beforeCursor = text.slice(0, cursorPos);
  const match = beforeCursor.match(/(?:^|\s)@([^\s@]*)$/);
  if (!match) return null;
  const query = match[1] ?? '';
  const start = cursorPos - query.length - 1; // position of '@'
  return { start, query };
}

function isStandaloneUrl(text: string): string | null {
  const trimmed = text.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
  try {
    return new URL(trimmed).toString();
  } catch {
    return null;
  }
}

function formatUrlAttachmentPreview(link: UrlAttachment): string {
  const lines: string[] = [];
  lines.push(`Source: ${link.url}`);
  if (link.description) lines.push(`Description: ${link.description}`);
  if (link.brandHints) {
    const cues: string[] = [];
    if (link.brandHints.themeColor) cues.push(`theme-color: ${link.brandHints.themeColor}`);
    if (link.brandHints.fonts?.length) cues.push(`fonts: ${link.brandHints.fonts.join(', ')}`);
    if (link.brandHints.colors?.length) cues.push(`palette: ${link.brandHints.colors.join(', ')}`);
    if (link.brandHints.ogImage) cues.push(`og:image: ${link.brandHints.ogImage}`);
    if (cues.length) lines.push(`Visual cues: ${cues.join(' | ')}`);
  }
  lines.push('', link.content);

  if (link.linkedPages.length > 0) {
    for (const sub of link.linkedPages) {
      lines.push(
        '',
        '==================================================',
        `Linked ${sub.kind === 'google-doc' ? 'Google Doc' : 'Webpage'}: ${sub.title}`,
        `URL: ${sub.url}`
      );
      if (sub.description) lines.push(`Description: ${sub.description}`);
      if (sub.brandHints) {
        const cues: string[] = [];
        if (sub.brandHints.themeColor) cues.push(`theme-color: ${sub.brandHints.themeColor}`);
        if (sub.brandHints.fonts?.length) cues.push(`fonts: ${sub.brandHints.fonts.join(', ')}`);
        if (sub.brandHints.colors?.length) cues.push(`palette: ${sub.brandHints.colors.join(', ')}`);
        if (sub.brandHints.ogImage) cues.push(`og:image: ${sub.brandHints.ogImage}`);
        if (cues.length) lines.push(`Visual cues: ${cues.join(' | ')}`);
      }
      lines.push('', sub.content);
    }
  }

  if (link.failedLinkedPages.length > 0) {
    lines.push(
      '',
      '==================================================',
      'Unreadable linked page(s) — take screenshots & paste in chat (Ctrl+V):',
      ...link.failedLinkedPages.map((f) => `- ${f.url} (${f.reason})`)
    );
  }

  return lines.join('\n');
}

export default function Chat({ onCodeUpdate, currentCode }: ChatProps) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ExtendedMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isUploadingImages, setIsUploadingImages] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [fetchingUrls, setFetchingUrls] = useState<string[]>([]);
  const [urlModeOverrides, setUrlModeOverrides] = useState<Record<string, UrlMode>>({});
  const [loadingTemplateId, setLoadingTemplateId] = useState<string | null>(null);
  const [hasAssistantStarted, setHasAssistantStarted] = useState(false);
  const [streamState, setStreamState] = useState<'reading' | 'thinking' | 'streaming' | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  const [draftFailedLinks, setDraftFailedLinks] = useState<FailedUrlRef[]>([]);
  const [modalPreview, setModalPreview] = useState<ModalPreview | null>(null);
  const [lightboxImage, setLightboxImage] = useState<ImageAttachment | null>(null);
  const [copiedModal, setCopiedModal] = useState(false);

  // Draft attachments in composer
  const [uploadedImages, setUploadedImages] = useState<ImageAttachment[]>([]);
  const [pastedAttachments, setPastedAttachments] = useState<TextAttachment[]>([]);
  const [referencedTemplates, setReferencedTemplates] = useState<TemplateAttachment[]>([]);
  const [fetchedLinks, setFetchedLinks] = useState<UrlAttachment[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);

  // Menus & popovers
  const [showTemplates, setShowTemplates] = useState(false);
  const [customTemplates, setCustomTemplates] = useState<CustomTemplate[]>([]);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [selectedModel, setSelectedModel] = useState<ModelKey>(DEFAULT_MODEL);
  const [showModelDropdown, setShowModelDropdown] = useState(false);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkInputValue, setLinkInputValue] = useState('');
  const [templatePickerQuery, setTemplatePickerQuery] = useState('');
  const [mentionRange, setMentionRange] = useState<{ start: number; end: number } | null>(null);
  const [pickerHighlightIndex, setPickerHighlightIndex] = useState(0);

  const [messagesWithCode, setMessagesWithCode] = useState<Set<number>>(() => new Set());

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const currentCodeRef = useRef<string>(currentCode);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const templateDropdownRef = useRef<HTMLDivElement>(null);
  const modelDropdownRef = useRef<HTMLDivElement>(null);
  const templatePickerRef = useRef<HTMLDivElement>(null);
  const linkPopoverRef = useRef<HTMLDivElement>(null);
  const fetchingUrlsRef = useRef<Set<string>>(new Set());
  const abortControllerRef = useRef<AbortController | null>(null);
  const pendingAssistantDeltaRef = useRef<string>('');
  const flushRafRef = useRef<number | null>(null);

  const activeModelOption = useMemo(
    () => MODEL_OPTIONS.find((m) => m.id === selectedModel) ?? MODEL_OPTIONS[0],
    [selectedModel]
  );

  const allTemplateCandidates = useMemo<TemplateCandidate[]>(() => {
    const defaults: TemplateCandidate[] = DEFAULT_TEMPLATES.map((t) => ({
      id: `default:${t.file}`,
      name: t.name,
      description: t.description,
      source: 'default',
      file: t.file,
    }));

    const customs: TemplateCandidate[] = customTemplates.map((t) => ({
      id: `custom:${t.url}`,
      name: formatTemplateName(t.name),
      description: `Custom · ${new Date(t.uploadedAt).toLocaleDateString()}`,
      source: 'custom',
      url: t.url,
    }));

    return [...defaults, ...customs];
  }, [customTemplates]);

  const filteredTemplateCandidates = useMemo(() => {
    const q = templatePickerQuery.trim().toLowerCase();
    if (!q) return allTemplateCandidates;
    return allTemplateCandidates.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
    );
  }, [allTemplateCandidates, templatePickerQuery]);

  const composerUrls = useMemo(
    () =>
      analyzeUrlsInText(input).map((item) => ({
        ...item,
        effectiveMode: urlModeOverrides[item.url] ?? item.recommendedMode,
      })),
    [input, urlModeOverrides]
  );

  const pendingComposerUrls = useMemo(
    () =>
      composerUrls.filter(
        (item) =>
          !fetchedLinks.some((link) => link.url === item.url) &&
          !fetchingUrls.includes(item.url) &&
          !draftFailedLinks.some((failed) => failed.url === item.url)
      ),
    [composerUrls, fetchedLinks, fetchingUrls, draftFailedLinks]
  );

  const fetchingLinksCount = fetchingUrls.length;

  // Keep ref in sync with currentCode
  useEffect(() => {
    currentCodeRef.current = currentCode;
  }, [currentCode]);

  // Scroll messages to bottom on update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: isLoading ? 'auto' : 'smooth' });
  }, [messages, isLoading]);

  // Pin open streaming code block <pre> to bottom
  useEffect(() => {
    const root = messagesContainerRef.current;
    if (!root) return;

    const raf = requestAnimationFrame(() => {
      const streamingPres = root.querySelectorAll<HTMLPreElement>(
        'pre[data-chathtml-streaming="true"]'
      );
      streamingPres.forEach((pre) => {
        pre.scrollTop = pre.scrollHeight;
      });
    });

    return () => cancelAnimationFrame(raf);
  }, [messages]);

  // Local storage helpers for code history
  const saveCodeSnapshot = useCallback((messageIndex: number, code: string) => {
    const history: CodeHistory = {
      messageIndex,
      codeSnapshot: code,
      timestamp: Date.now(),
    };
    try {
      localStorage.setItem(`code-history-${messageIndex}`, JSON.stringify(history));
    } catch {
      // Ignore quota errors for undo history
    }
    setMessagesWithCode((prev) => new Set(prev).add(messageIndex));
  }, []);

  const getCodeSnapshot = useCallback((messageIndex: number): string | null => {
    const stored = localStorage.getItem(`code-history-${messageIndex}`);
    if (stored) {
      const history: CodeHistory = JSON.parse(stored);
      return history.codeSnapshot;
    }
    return null;
  }, []);

  const clearCodeSnapshot = useCallback((messageIndex: number) => {
    localStorage.removeItem(`code-history-${messageIndex}`);
    setMessagesWithCode((prev) => {
      const newSet = new Set(prev);
      newSet.delete(messageIndex);
      return newSet;
    });
  }, []);

  const hasCodeSnapshot = useCallback(
    (messageIndex: number): boolean => messagesWithCode.has(messageIndex),
    [messagesWithCode]
  );

  // Clear stale localStorage code-history keys from previous sessions on mount
  useEffect(() => {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('code-history-')) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => localStorage.removeItem(key));
  }, []);

  const fetchCustomTemplates = useCallback(async () => {
    try {
      const response = await fetch('/api/templates/custom');
      if (response.ok) {
        const data = await response.json();
        setCustomTemplates(data.templates || []);
      }
    } catch (error) {
      console.error('Error fetching custom templates:', error);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/templates/custom')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.templates) {
          setCustomTemplates(data.templates);
        }
      })
      .catch((error) => {
        console.error('Error fetching custom templates:', error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleStop = useCallback(() => {
    if (flushRafRef.current) {
      cancelAnimationFrame(flushRafRef.current);
      flushRafRef.current = null;
    }
    const buffered = pendingAssistantDeltaRef.current;
    pendingAssistantDeltaRef.current = '';
    if (buffered) {
      setMessages((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (!last || last.role !== 'assistant') {
          next.push({ role: 'assistant', content: buffered });
          return next;
        }
        next[next.length - 1] = { ...last, content: (last.content || '') + buffered };
        return next;
      });
    }
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsLoading(false);
    setHasAssistantStarted(false);
    setStreamState(null);
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      const maxHeight = 160;
      textareaRef.current.style.height = 'auto';
      const scrollHeight = textareaRef.current.scrollHeight;

      if (scrollHeight > maxHeight) {
        textareaRef.current.style.height = `${maxHeight}px`;
        textareaRef.current.style.overflowY = 'auto';
      } else {
        textareaRef.current.style.height = `${scrollHeight}px`;
        textareaRef.current.style.overflowY = 'hidden';
      }
    }
  }, [input]);

  // Upload image to Vercel Blob and get URL
  const uploadImageToService = useCallback(async (file: File): Promise<ImageAttachment> => {
    if (!file.type.startsWith('image/')) {
      throw new Error(`${file.name || 'File'} is not an image`);
    }

    const ext = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
    const safeName =
      file.name && file.name !== 'image.png'
        ? file.name
        : `pasted-image-${Date.now().toString().slice(-4)}.${ext}`;

    const uploadFile =
      safeName === file.name ? file : new File([file], safeName, { type: file.type });

    const formData = new FormData();
    formData.append('image', uploadFile);

    const response = await fetch('/api/upload-image', {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error || 'Image upload failed');
    }

    const data = await response.json();
    return {
      name: data.name,
      url: data.url,
    };
  }, []);

  const uploadImageFiles = useCallback(
    async (files: File[]) => {
      const imageFiles = files.filter((f) => f.type.startsWith('image/'));
      if (imageFiles.length === 0) return;

      setChatError(null);
      setIsUploadingImages(true);
      setUploadingCount((prev) => prev + imageFiles.length);

      try {
        const uploaded = await Promise.all(imageFiles.map((file) => uploadImageToService(file)));
        setUploadedImages((prev) => [...prev, ...uploaded]);
      } catch (error) {
        console.error('Error uploading images:', error);
        setChatError(error instanceof Error ? error.message : 'Failed to upload image.');
      } finally {
        setUploadingCount((prev) => {
          const next = Math.max(0, prev - imageFiles.length);
          if (next === 0) setIsUploadingImages(false);
          return next;
        });
      }
    },
    [uploadImageToService]
  );

  // File input handler
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    await uploadImageFiles(Array.from(files));
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Fetch a public Google Doc or webpage (plus outbound links inside it)
  const fetchUrlAttachment = useCallback(async (rawUrl: string): Promise<UrlAttachment> => {
    const response = await fetch('/api/fetch-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: rawUrl, followLinks: true }),
    });

    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.result) {
      throw new Error(data?.error || 'Failed to read link.');
    }

    const r = data.result;
    return {
      id: `url-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      url: r.url,
      title: r.title,
      kind: r.kind,
      content: r.content,
      description: r.description,
      brandHints: r.brandHints,
      linkedPages: Array.isArray(r.linkedPages) ? r.linkedPages : [],
      failedLinkedPages: Array.isArray(r.failedLinkedPages) ? r.failedLinkedPages : [],
    };
  }, []);

  const formatUnreadableLinksTip = useCallback((failed: FailedUrlRef[]): string => {
    const urls = failed.map((f) => f.url).join(', ');
    return `Couldn't read ${urls} automatically — take a few screenshots of the page and paste them here (Ctrl+V), and we can continue working!`;
  }, []);

  const attachUrlToDraft = useCallback(
    async (rawUrl: string) => {
      let normalized: string;
      try {
        normalized = new URL(rawUrl.trim()).toString();
      } catch {
        setChatError('Please enter a valid http(s) URL.');
        return;
      }

      if (
        fetchedLinks.some((l) => l.url === normalized) ||
        fetchingUrlsRef.current.has(normalized)
      ) {
        return;
      }

      fetchingUrlsRef.current.add(normalized);
      setFetchingUrls((prev) => (prev.includes(normalized) ? prev : [...prev, normalized]));
      setUrlModeOverrides((prev) => {
        if (!(normalized in prev)) return prev;
        const next = { ...prev };
        delete next[normalized];
        return next;
      });
      setDraftFailedLinks((prev) => prev.filter((f) => f.url !== normalized));
      setChatError(null);

      try {
        const attachment = await fetchUrlAttachment(normalized);
        setFetchedLinks((prev) => {
          if (prev.some((l) => l.url === attachment.url)) return prev;
          return [...prev, attachment];
        });
        if (attachment.failedLinkedPages.length > 0) {
          setLinkNotice(formatUnreadableLinksTip(attachment.failedLinkedPages));
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'Could not read link.';
        console.error('Error fetching link:', error);
        const failedRef: FailedUrlRef = { url: normalized, reason };
        setDraftFailedLinks((prev) =>
          prev.some((f) => f.url === normalized) ? prev : [...prev, failedRef]
        );
        setLinkNotice(formatUnreadableLinksTip([failedRef]));
      } finally {
        fetchingUrlsRef.current.delete(normalized);
        setFetchingUrls((prev) => prev.filter((u) => u !== normalized));
      }
    },
    [fetchUrlAttachment, fetchedLinks, formatUnreadableLinksTip]
  );

  // Paste handler: clipboard images, standalone Google Docs (when empty), + large text -> mini attachments
  const handleComposerPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const clipboardData = e.clipboardData;
    if (!clipboardData) return;

    // 1. Check for pasted images in clipboard items/files
    const imageFiles: File[] = [];
    if (clipboardData.items) {
      for (const item of Array.from(clipboardData.items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
    }
    if (imageFiles.length === 0 && clipboardData.files) {
      for (const file of Array.from(clipboardData.files)) {
        if (file.type.startsWith('image/')) {
          imageFiles.push(file);
        }
      }
    }

    if (imageFiles.length > 0) {
      e.preventDefault();
      await uploadImageFiles(imageFiles);
      return;
    }

    // 2. Check for standalone URL or large pasted text
    const plainText = clipboardData.getData('text/plain');
    if (plainText) {
      const target = e.currentTarget;
      const selectionStart = target.selectionStart ?? input.length;
      const selectionEnd = target.selectionEnd ?? input.length;
      const beforeSelection = input.slice(0, selectionStart);
      const afterSelection = input.slice(selectionEnd);
      const composerEmptyOutsideSelection =
        beforeSelection.trim().length === 0 && afterSelection.trim().length === 0;

      const singleUrl = isStandaloneUrl(plainText);
      if (singleUrl) {
        // Only auto-capture standalone Google Docs pasted into an empty composer.
        // All other URLs (e.g. Calendly/CTA replacements) and any URL pasted into
        // existing prompt text paste normally into the textarea with a Link only / Read toggle.
        if (
          composerEmptyOutsideSelection &&
          isGoogleDocUrl(singleUrl) &&
          urlModeOverrides[singleUrl] !== 'plain'
        ) {
          e.preventDefault();
          await attachUrlToDraft(singleUrl);
          return;
        }
        return;
      }

      const lineCount = plainText.split(/\r?\n/).length;
      if (
        plainText.length >= LARGE_PASTE_CHAR_THRESHOLD ||
        lineCount >= LARGE_PASTE_LINE_THRESHOLD
      ) {
        e.preventDefault();
        const attachment = createTextAttachment(plainText);
        setPastedAttachments((prev) => [...prev, attachment]);
        return;
      }

      // Short text containing URLs: let it paste normally into the textarea.
      // Auto-read Google Doc URLs when not used as link replacements; regular URLs
      // stay editable in the textarea with live Link only / Read controls.
      const pastedUrls = new Set(analyzeUrlsInText(plainText).map((item) => item.url));
      const nextFullText = `${beforeSelection}${plainText}${afterSelection}`;
      const googleDocsToAutoFetch = analyzeUrlsInText(nextFullText)
        .filter(
          (item) =>
            pastedUrls.has(item.url) &&
            item.isGoogleDoc &&
            item.recommendedMode === 'read' &&
            urlModeOverrides[item.url] !== 'plain'
        )
        .slice(0, 3);
      if (googleDocsToAutoFetch.length > 0) {
        googleDocsToAutoFetch.forEach((item) => {
          void attachUrlToDraft(item.url);
        });
      }
    }
  };

  // Drag & drop images or HTML/text files into the composer
  const handleComposerDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);

    const droppedFiles = Array.from(e.dataTransfer?.files || []);
    if (droppedFiles.length === 0) return;

    const imageFiles = droppedFiles.filter((f) => f.type.startsWith('image/'));
    const textFiles = droppedFiles.filter(
      (f) =>
        !f.type.startsWith('image/') &&
        (f.type.startsWith('text/') ||
          /\.(html?|txt|md|css|json)$/i.test(f.name))
    );

    if (imageFiles.length > 0) {
      await uploadImageFiles(imageFiles);
    }

    if (textFiles.length > 0) {
      const newAttachments = await Promise.all(
        textFiles.map(async (file) => {
          const text = await file.text();
          return createTextAttachment(text, file.name);
        })
      );
      setPastedAttachments((prev) => [...prev, ...newAttachments]);
    }
  };

  const removeImage = (index: number) => {
    setUploadedImages((prev) => prev.filter((_, i) => i !== index));
  };

  const removePastedAttachment = (id: string) => {
    setPastedAttachments((prev) => prev.filter((att) => att.id !== id));
  };

  const removeReferencedTemplate = (id: string) => {
    setReferencedTemplates((prev) => prev.filter((tpl) => tpl.id !== id));
  };

  const removeFetchedLink = (id: string, url: string) => {
    setUrlModeOverrides((prev) => ({ ...prev, [url]: 'plain' }));
    setFetchedLinks((prev) => prev.filter((link) => link.id !== id));
  };

  const setUrlAsPlain = (url: string) => {
    setUrlModeOverrides((prev) => ({ ...prev, [url]: 'plain' }));
    setDraftFailedLinks((prev) => prev.filter((f) => f.url !== url));
  };

  const convertFetchedLinkToPlain = useCallback((id: string, url: string) => {
    setFetchedLinks((prev) => prev.filter((link) => link.id !== id));
    setUrlModeOverrides((prev) => ({ ...prev, [url]: 'plain' }));
    setInput((prev) => {
      const existing = analyzeUrlsInText(prev);
      if (existing.some((item) => item.url === url)) return prev;
      if (!prev.trim()) return url;
      const separator = /\s$/.test(prev) ? '' : ' ';
      return `${prev}${separator}${url}`;
    });
    textareaRef.current?.focus();
  }, []);

  const useFailedLinksAsPlain = useCallback(() => {
    if (draftFailedLinks.length === 0) return;
    const failedUrls = draftFailedLinks.map((f) => f.url);
    setUrlModeOverrides((prev) => {
      const next = { ...prev };
      failedUrls.forEach((u) => {
        next[u] = 'plain';
      });
      return next;
    });
    setInput((prev) => {
      const existing = new Set(analyzeUrlsInText(prev).map((item) => item.url));
      const toInsert = failedUrls.filter((u) => !existing.has(u));
      if (toInsert.length === 0) return prev;
      const joined = toInsert.join(' ');
      if (!prev.trim()) return joined;
      const separator = /\s$/.test(prev) ? '' : ' ';
      return `${prev}${separator}${joined}`;
    });
    setDraftFailedLinks([]);
    setLinkNotice(null);
    textareaRef.current?.focus();
  }, [draftFailedLinks]);

  // Fetch template HTML content (cached)
  const fetchTemplateContent = useCallback(async (candidate: TemplateCandidate): Promise<string> => {
    const cached = templateContentCache.get(candidate.id);
    if (cached) return cached;

    const endpoint =
      candidate.source === 'default'
        ? `/api/templates/${candidate.file}`
        : candidate.url!;

    const response = await fetch(endpoint);
    if (!response.ok) {
      throw new Error(`Failed to load template "${candidate.name}"`);
    }

    const content = await response.text();
    templateContentCache.set(candidate.id, content);
    return content;
  }, []);

  // Attach a template as a chat reference (without overwriting editor code)
  const addTemplateContext = async (candidate: TemplateCandidate) => {
    setShowTemplatePicker(false);
    setShowTemplates(false);
    setTemplatePickerQuery('');

    // Strip the @query trigger from textarea if triggered via @mention
    if (mentionRange) {
      setInput((prev) => {
        const before = prev.slice(0, mentionRange.start);
        const after = prev.slice(mentionRange.end);
        return `${before}${after}`.replace(/\s{2,}/g, ' ');
      });
      setMentionRange(null);
    }

    // Avoid duplicates
    if (referencedTemplates.some((t) => t.id === candidate.id)) {
      document.getElementById('chat-composer-input')?.focus();
      return;
    }

    setChatError(null);
    setLoadingTemplateId(candidate.id);
    try {
      const content = await fetchTemplateContent(candidate);
      setReferencedTemplates((prev) => {
        if (prev.some((t) => t.id === candidate.id)) return prev;
        return [
          ...prev,
          {
            id: candidate.id,
            name: candidate.name,
            source: candidate.source,
            content,
          },
        ];
      });
    } catch (error) {
      console.error('Error referencing template:', error);
      setChatError(
        error instanceof Error ? error.message : 'Failed to load referenced template.'
      );
    } finally {
      setLoadingTemplateId(null);
      document.getElementById('chat-composer-input')?.focus();
    }
  };

  // Load template into editor
  const handleTemplateSelect = async (templateFile: string) => {
    try {
      const response = await fetch(`/api/templates/${templateFile}`);
      if (response.ok) {
        const content = await response.text();
        templateContentCache.set(`default:${templateFile}`, content);
        onCodeUpdate(content);
        setShowTemplates(false);
      } else {
        setChatError('Failed to load template.');
      }
    } catch (error) {
      console.error('Error loading template:', error);
      setChatError('Failed to load template.');
    }
  };

  // Load custom template into editor
  const handleCustomTemplateSelect = async (templateUrl: string) => {
    try {
      const response = await fetch(templateUrl);
      if (response.ok) {
        const content = await response.text();
        templateContentCache.set(`custom:${templateUrl}`, content);
        onCodeUpdate(content);
        setShowTemplates(false);
      } else {
        setChatError('Failed to load template.');
      }
    } catch (error) {
      console.error('Error loading custom template:', error);
      setChatError('Failed to load template.');
    }
  };

  // Save current code as custom template
  const handleSaveTemplate = async () => {
    if (!templateName.trim()) {
      alert('Please enter a template name');
      return;
    }

    setIsSaving(true);
    try {
      const response = await fetch('/api/templates/custom', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: templateName,
          content: currentCode,
        }),
      });

      if (response.ok) {
        await fetchCustomTemplates();
        setShowSaveModal(false);
        setTemplateName('');
      } else {
        const data = await response.json().catch(() => null);
        alert(data?.error || 'Failed to save template');
      }
    } catch (error) {
      console.error('Error saving template:', error);
      alert('Failed to save template');
    } finally {
      setIsSaving(false);
    }
  };

  // Delete custom template
  const handleDeleteTemplate = async (templateUrl: string, displayName: string) => {
    if (!confirm(`Are you sure you want to delete "${displayName}"?`)) {
      return;
    }

    try {
      const response = await fetch(
        `/api/templates/custom?url=${encodeURIComponent(templateUrl)}`,
        { method: 'DELETE' }
      );

      if (response.ok) {
        templateContentCache.delete(`custom:${templateUrl}`);
        await fetchCustomTemplates();
      } else {
        alert('Failed to delete template');
      }
    } catch (error) {
      console.error('Error deleting template:', error);
      alert('Failed to delete template');
    }
  };

  // Update existing custom template with current code
  const handleUpdateTemplate = async (rawName: string, displayName: string) => {
    if (!confirm(`Overwrite "${displayName}" with your current code?`)) {
      return;
    }

    try {
      const response = await fetch('/api/templates/custom', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: rawName,
          content: currentCode,
        }),
      });

      if (response.ok) {
        templateContentCache.clear();
        await fetchCustomTemplates();
      } else {
        const data = await response.json().catch(() => null);
        alert(data?.error || 'Failed to update template');
      }
    } catch (error) {
      console.error('Error updating template:', error);
      alert('Failed to update template');
    }
  };

  // Close dropdowns/popovers when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (templateDropdownRef.current && !templateDropdownRef.current.contains(target)) {
        setShowTemplates(false);
      }
      if (modelDropdownRef.current && !modelDropdownRef.current.contains(target)) {
        setShowModelDropdown(false);
      }
      if (
        templatePickerRef.current &&
        !templatePickerRef.current.contains(target) &&
        textareaRef.current &&
        !textareaRef.current.contains(target)
      ) {
        setShowTemplatePicker(false);
        setMentionRange(null);
      }
      if (linkPopoverRef.current && !linkPopoverRef.current.contains(target)) {
        setShowLinkInput(false);
      }
    };

    if (showTemplates || showModelDropdown || showTemplatePicker || showLinkInput) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showTemplates, showModelDropdown, showTemplatePicker, showLinkInput]);

  // Undo changes from an assistant message
  const handleUndo = useCallback(
    (messageIndex: number) => {
      const snapshot = getCodeSnapshot(messageIndex);
      if (snapshot) {
        onCodeUpdate(snapshot);

        for (let i = messageIndex; i < messages.length; i++) {
          clearCodeSnapshot(i);
        }

        const removeFromIndex = messageIndex > 0 ? messageIndex - 1 : messageIndex;
        setMessages((prevMessages) => prevMessages.slice(0, removeFromIndex));
      }
    },
    [getCodeSnapshot, clearCodeSnapshot, onCodeUpdate, messages.length]
  );

  // Clear chat history (keeps editor HTML untouched)
  const handleClearChat = () => {
    if (isLoading) handleStop();
    messages.forEach((_, idx) => clearCodeSnapshot(idx));
    setMessages([]);
    setChatError(null);
    setLinkNotice(null);
    setDraftFailedLinks([]);
  };

  // Textarea input change + @mention trigger detection
  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextValue = e.target.value;
    const cursorPos = e.target.selectionStart ?? nextValue.length;
    setInput(nextValue);

    const mention = getMentionMatch(nextValue, cursorPos);
    if (mention) {
      setShowTemplatePicker(true);
      setTemplatePickerQuery(mention.query);
      setMentionRange({ start: mention.start, end: cursorPos });
      setPickerHighlightIndex(0);
    } else if (mentionRange) {
      setShowTemplatePicker(false);
      setTemplatePickerQuery('');
      setMentionRange(null);
    }
  };

  const canSend =
    !isLoading &&
    !isUploadingImages &&
    fetchingLinksCount === 0 &&
    !loadingTemplateId &&
    (input.trim().length > 0 ||
      uploadedImages.length > 0 ||
      pastedAttachments.length > 0 ||
      referencedTemplates.length > 0 ||
      fetchedLinks.length > 0);

  const handleSend = async () => {
    if (!canSend) return;

    const userInput = input;
    const userImages = [...uploadedImages];
    const userAttachments = [...pastedAttachments];
    const userTemplates = [...referencedTemplates];
    const userLinks = [...fetchedLinks];
    const userFailedLinks: FailedUrlRef[] = [...draftFailedLinks];
    const currentComposerUrls = [...composerUrls];

    setInput('');
    setUploadedImages([]);
    setPastedAttachments([]);
    setReferencedTemplates([]);
    setFetchedLinks([]);
    setDraftFailedLinks([]);
    setUrlModeOverrides({});
    setLinkNotice(null);
    setShowTemplatePicker(false);
    setShowLinkInput(false);
    setMentionRange(null);
    setChatError(null);
    setIsLoading(true);
    setHasAssistantStarted(false);

    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.overflowY = 'hidden';
    }

    // Automatically read only URLs intended to be read (skipping plain/replacement links)
    const urlsToAutoFetch = currentComposerUrls
      .filter(
        (item) =>
          item.effectiveMode === 'read' &&
          !userLinks.some((existing) => existing.url === item.url) &&
          !userFailedLinks.some((existing) => existing.url === item.url)
      )
      .map((item) => item.url)
      .slice(0, 3);

    if (urlsToAutoFetch.length > 0) {
      setStreamState('reading');
      const fetchedResults = await Promise.allSettled(
        urlsToAutoFetch.map((u) => fetchUrlAttachment(u))
      );
      fetchedResults.forEach((r, idx) => {
        if (r.status === 'fulfilled') {
          userLinks.push(r.value);
        } else {
          userFailedLinks.push({
            url: urlsToAutoFetch[idx],
            reason: r.reason instanceof Error ? r.reason.message : 'Could not read link.',
          });
        }
      });
    }

    const allUnreadableLinks: FailedUrlRef[] = [
      ...userFailedLinks,
      ...userLinks.flatMap((l) => l.failedLinkedPages),
    ];
    if (allUnreadableLinks.length > 0) {
      setLinkNotice(formatUnreadableLinksTip(allUnreadableLinks));
    }

    setStreamState('thinking');

    const userMessage: ExtendedMessage = {
      role: 'user',
      content: userInput,
      images: userImages.length > 0 ? userImages : undefined,
      attachments: userAttachments.length > 0 ? userAttachments : undefined,
      templates: userTemplates.length > 0 ? userTemplates : undefined,
      links: userLinks.length > 0 ? userLinks : undefined,
      failedLinks: userFailedLinks.length > 0 ? userFailedLinks : undefined,
    };

    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);

    try {
      abortControllerRef.current?.abort();
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          messages: nextMessages,
          currentCode: currentCodeRef.current,
          model: selectedModel,
          stream: true,
          maxTokens: 100000,
        }),
        signal: abortController.signal,
      });

      if (!response.ok) {
        let errorMessage = `Request failed (${response.status})`;
        try {
          const errJson = await response.json();
          if (errJson?.error) errorMessage = errJson.error;
        } catch {
          const text = await response.text().catch(() => '');
          if (text) errorMessage = text;
        }
        throw new Error(errorMessage);
      }

      if (!response.body) {
        throw new Error('No response body (streaming not supported)');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullAssistantText = '';
      let appliedCode = false;
      const assistantMessageIndex = nextMessages.length;

      const applyCompletedHtmlIfPresent = () => {
        if (appliedCode || !fullAssistantText) return;
        const codeBlockRegex = /```html\n([\s\S]*?)```/g;
        const matches = [...fullAssistantText.matchAll(codeBlockRegex)];
        if (matches.length > 0) {
          const htmlCode = matches[matches.length - 1][1].trim();
          if (htmlCode) {
            appliedCode = true;
            saveCodeSnapshot(assistantMessageIndex, currentCodeRef.current);
            onCodeUpdate(htmlCode);
          }
        }
      };

      const handleEvent = (raw: string) => {
        const lines = raw.split('\n');
        let eventName = 'message';
        const dataLines: string[] = [];

        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
        }

        const dataStr = dataLines.join('\n').trim();
        const data = dataStr ? JSON.parse(dataStr) : null;

        if (eventName === 'status') {
          const state = data?.state as 'thinking' | 'streaming' | undefined;
          if (state) setStreamState(state);
          return;
        }

        if (eventName === 'token') {
          const delta = (data?.delta ?? '') as string;
          if (!delta) return;
          fullAssistantText += delta;
          setHasAssistantStarted(true);
          setStreamState('streaming');
          pendingAssistantDeltaRef.current += delta;
          if (flushRafRef.current == null) {
            flushRafRef.current = requestAnimationFrame(() => {
              flushRafRef.current = null;
              const buffered = pendingAssistantDeltaRef.current;
              pendingAssistantDeltaRef.current = '';
              if (!buffered) return;
              setMessages((prev) => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (!last || last.role !== 'assistant') {
                  next.push({ role: 'assistant', content: buffered });
                  return next;
                }
                next[next.length - 1] = {
                  ...last,
                  content: (last.content || '') + buffered,
                };
                return next;
              });
            });
          }
          return;
        }

        if (eventName === 'done') {
          if (flushRafRef.current) {
            cancelAnimationFrame(flushRafRef.current);
            flushRafRef.current = null;
          }
          const buffered = pendingAssistantDeltaRef.current;
          pendingAssistantDeltaRef.current = '';
          if (buffered) {
            setMessages((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (!last || last.role !== 'assistant') {
                next.push({ role: 'assistant', content: buffered });
                return next;
              }
              next[next.length - 1] = {
                ...last,
                content: (last.content || '') + buffered,
              };
              return next;
            });
          }
          applyCompletedHtmlIfPresent();
          return;
        }

        if (eventName === 'error') {
          throw new Error(data?.message || 'Model error');
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let idx: number;
        while ((idx = buffer.indexOf('\n\n')) >= 0) {
          const raw = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (raw.trim()) handleEvent(raw);
        }
      }
      applyCompletedHtmlIfPresent();
    } catch (error: unknown) {
      const isAbort =
        error instanceof DOMException
          ? error.name === 'AbortError'
          : typeof error === 'object' &&
            error !== null &&
            'name' in error &&
            (error as { name?: unknown }).name === 'AbortError';

      if (!isAbort) {
        console.error('Error:', error);
        setChatError(
          error instanceof Error ? error.message : 'Something went wrong. Please try again.'
        );
      }
    } finally {
      setIsLoading(false);
      setHasAssistantStarted(false);
      setStreamState(null);
      abortControllerRef.current = null;
    }
  };

  const hasDraftAttachments =
    uploadedImages.length > 0 ||
    pastedAttachments.length > 0 ||
    referencedTemplates.length > 0 ||
    fetchedLinks.length > 0 ||
    pendingComposerUrls.length > 0 ||
    isUploadingImages ||
    fetchingLinksCount > 0 ||
    Boolean(loadingTemplateId);

  return (
    <div className="flex flex-col h-full bg-linear-to-br from-slate-50 via-blue-50/30 to-purple-50/30">
      {/* Header */}
      <div className="h-12 md:h-14 px-3 md:px-4 bg-linear-to-r from-violet-600 via-purple-600 to-fuchsia-600 border-b border-purple-500/20 flex items-center justify-between shadow-lg backdrop-blur-sm relative z-50">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1 md:p-1.5 bg-white/20 rounded-lg backdrop-blur-sm shrink-0">
            <Sparkles className="w-3 md:w-4 h-3 md:h-4 text-white" />
          </div>
          <span className="text-xs md:text-sm font-semibold text-white tracking-wide truncate">
            AI Assistant
          </span>
        </div>

        <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
          {/* Model Switcher */}
          <div className="relative" ref={modelDropdownRef}>
            <button
              onClick={() => setShowModelDropdown(!showModelDropdown)}
              className="px-2 py-1.5 bg-white/20 hover:bg-white/30 rounded-lg transition-all group backdrop-blur-sm flex items-center gap-1.5"
              title="Switch Model"
            >
              <Brain className="w-3 md:w-4 h-3 md:h-4 text-white shrink-0" />
              <span className="hidden md:inline text-xs text-white/95 font-medium whitespace-nowrap">
                {activeModelOption.shortLabel}
              </span>
            </button>
            {showModelDropdown && (
              <div className="absolute right-0 top-full mt-2 bg-white rounded-xl shadow-xl border border-slate-200 py-1.5 w-64 z-50">
                <div className="px-3 py-1.5 border-b border-slate-100">
                  <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                    Model
                  </p>
                </div>
                {MODEL_OPTIONS.map((modelOption) => {
                  const isSelected = selectedModel === modelOption.id;
                  return (
                    <button
                      key={modelOption.id}
                      onClick={() => {
                        setSelectedModel(modelOption.id);
                        setShowModelDropdown(false);
                      }}
                      className={`w-full text-left px-3 py-2.5 hover:bg-slate-50 transition-colors ${
                        isSelected ? 'bg-purple-50/80' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isSelected
                              ? 'bg-purple-600'
                              : 'bg-transparent border border-slate-300'
                          }`}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-900 text-sm">
                              {modelOption.label}
                            </span>
                            <span className="text-[10px] font-medium text-slate-400">
                              {modelOption.providerLabel}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500">
                            {modelOption.description}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Templates Button */}
          <div className="relative" ref={templateDropdownRef}>
            <button
              onClick={() => setShowTemplates(!showTemplates)}
              className="p-1.5 bg-white/20 hover:bg-white/30 rounded-lg transition-all group backdrop-blur-sm"
              title="Templates"
            >
              <FileText className="w-3 md:w-4 h-3 md:h-4 text-white" />
            </button>
            {showTemplates && (
              <div className="absolute right-0 top-full mt-2 bg-white rounded-xl shadow-xl border border-slate-200 py-2 w-76 z-50 max-h-[70vh] overflow-y-auto">
                <div className="px-3 py-2 border-b border-slate-200 flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                    Templates
                  </p>
                  <button
                    onClick={() => setShowSaveModal(true)}
                    className="flex items-center gap-1 text-xs bg-purple-600 hover:bg-purple-700 text-white px-2 py-1 rounded-md transition-colors"
                    title="Save current code as template"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Save</span>
                  </button>
                </div>

                {/* Default Templates */}
                <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200">
                  <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                    Default
                  </p>
                </div>
                {DEFAULT_TEMPLATES.map((template) => (
                  <div
                    key={template.file}
                    className="group relative flex items-center hover:bg-slate-50 transition-colors"
                  >
                    <button
                      onClick={() => handleTemplateSelect(template.file)}
                      className="flex-1 text-left px-3 py-2 pr-10"
                    >
                      <div className="font-medium text-slate-900 text-sm">
                        {template.name}
                      </div>
                      <div className="text-xs text-slate-500">
                        {template.description}
                      </div>
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void addTemplateContext({
                          id: `default:${template.file}`,
                          name: template.name,
                          description: template.description,
                          source: 'default',
                          file: template.file,
                        });
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-purple-600 hover:bg-purple-50 opacity-0 group-hover:opacity-100 transition-all"
                      title="Reference in chat (without replacing editor)"
                    >
                      <AtSign className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                {/* Custom Templates */}
                {customTemplates.length > 0 && (
                  <>
                    <div className="px-3 py-1.5 bg-slate-50 border-y border-slate-200 mt-1">
                      <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                        Custom
                      </p>
                    </div>
                    {customTemplates.map((template) => {
                      const displayName = formatTemplateName(template.name);
                      return (
                        <div
                          key={template.url}
                          className="group relative flex items-center hover:bg-slate-50 transition-colors"
                        >
                          <button
                            onClick={() => handleCustomTemplateSelect(template.url)}
                            className="flex-1 text-left px-3 py-2"
                          >
                            <div className="font-medium text-slate-900 text-sm pr-20">
                              {displayName}
                            </div>
                            <div className="text-xs text-slate-500">
                              {new Date(template.uploadedAt).toLocaleDateString()}
                            </div>
                          </button>
                          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-all">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                void addTemplateContext({
                                  id: `custom:${template.url}`,
                                  name: displayName,
                                  description: 'Custom template',
                                  source: 'custom',
                                  url: template.url,
                                });
                              }}
                              className="p-1 hover:bg-purple-100 rounded transition-all"
                              title="Reference in chat"
                            >
                              <AtSign className="w-3.5 h-3.5 text-purple-600" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleUpdateTemplate(template.name, displayName);
                              }}
                              className="p-1 hover:bg-purple-100 rounded transition-all"
                              title="Save current code to this template"
                            >
                              <Save className="w-3.5 h-3.5 text-purple-600" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteTemplate(template.url, displayName);
                              }}
                              className="p-1 hover:bg-red-100 rounded transition-all"
                              title="Delete template"
                            >
                              <X className="w-3.5 h-3.5 text-red-600" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Clear Chat Button */}
          {messages.length > 0 && (
            <button
              onClick={handleClearChat}
              className="p-1.5 bg-white/20 hover:bg-white/30 rounded-lg transition-all backdrop-blur-sm"
              title="New chat"
              aria-label="New chat"
            >
              <RotateCcw className="w-3 md:w-4 h-3 md:h-4 text-white" />
            </button>
          )}

          {/* Lock Site Button */}
          <button
            onClick={async () => {
              await fetch('/api/auth/logout', { method: 'POST' });
              window.location.assign('/login');
            }}
            className="p-1.5 bg-white/20 hover:bg-white/30 rounded-lg transition-all group backdrop-blur-sm"
            title="Lock site"
            aria-label="Lock site"
          >
            <Lock className="w-3 md:w-4 h-3 md:h-4 text-white" />
          </button>
        </div>
      </div>

      {/* Messages Container */}
      <div ref={messagesContainerRef} className="flex-1 overflow-y-auto relative z-0">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center p-4 md:p-6">
            <div className="relative">
              <div className="absolute inset-0 bg-linear-to-r from-violet-400 to-fuchsia-400 rounded-full blur-xl opacity-30 animate-pulse"></div>
              <div className="relative w-12 md:w-14 h-12 md:h-14 rounded-2xl bg-linear-to-br from-violet-500 via-purple-500 to-fuchsia-500 flex items-center justify-center mb-3 shadow-xl">
                <Bot className="w-6 md:w-7 h-6 md:h-7 text-white" />
              </div>
            </div>
            <h3 className="text-base md:text-lg font-bold bg-linear-to-r from-violet-600 to-fuchsia-600 bg-clip-text text-transparent mb-1">
              How can I help you today?
            </h3>
            <p className="text-slate-600 text-xs md:text-sm max-w-xs leading-relaxed">
              Paste screenshots, drop large copy or HTML snippets, or type{' '}
              <span className="font-semibold text-purple-600">@</span> to reference another template.
            </p>

            <div className="mt-4 w-full max-w-xs space-y-1.5 hidden md:block">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  onClick={() => {
                    setInput(prompt);
                    textareaRef.current?.focus();
                  }}
                  className="w-full text-left text-xs text-slate-600 hover:text-purple-700 bg-white/80 hover:bg-white border border-slate-200/80 hover:border-purple-300 rounded-xl px-3 py-2 transition-all shadow-xs"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="max-w-3xl mx-auto px-2 md:px-4 py-3 md:py-5 space-y-3 md:space-y-4">
          {messages.map((message, index) => (
            <div key={`${message.role}-${index}`}>
              <div
                className={`flex gap-2 md:gap-2.5 ${
                  message.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                {message.role === 'assistant' && (
                  <div className="w-6 md:w-7 h-6 md:h-7 rounded-lg bg-linear-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center shrink-0 shadow-md shadow-purple-500/25 mt-0.5">
                    <Bot className="w-3.5 md:w-4 h-3.5 md:h-4 text-white" />
                  </div>
                )}

                <div className="flex flex-col gap-1.5 max-w-[85%]">
                  <div
                    className={`rounded-xl md:rounded-2xl px-3 md:px-3.5 py-2 md:py-2.5 shadow-sm ${
                      message.role === 'user'
                        ? 'bg-linear-to-br from-violet-600 to-fuchsia-600 text-white shadow-purple-500/20'
                        : 'bg-white text-slate-800 border border-slate-200/70'
                    }`}
                  >
                    {/* Referenced templates pills */}
                    {message.templates && message.templates.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {message.templates.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() =>
                              setModalPreview({
                                title: `@${tpl.name}`,
                                lang: 'html',
                                code: tpl.content,
                              })
                            }
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                              message.role === 'user'
                                ? 'bg-white/20 hover:bg-white/30 text-white'
                                : 'bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200'
                            }`}
                            title="Click to inspect template"
                          >
                            <AtSign className="w-3 h-3 shrink-0" />
                            <span className="truncate max-w-[160px]">{tpl.name}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Fetched Google Docs / Webpages chips */}
                    {message.links && message.links.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {message.links.map((link) => (
                          <button
                            key={link.id}
                            type="button"
                            onClick={() =>
                              setModalPreview({
                                title: link.title,
                                lang: link.kind === 'google-doc' ? 'google doc' : 'webpage',
                                code: formatUrlAttachmentPreview(link),
                              })
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                              message.role === 'user'
                                ? 'bg-white/20 hover:bg-white/30 text-white border border-white/20'
                                : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200'
                            }`}
                            title="Click to inspect fetched doc & linked pages"
                          >
                            {link.kind === 'google-doc' ? (
                              <FileText className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Globe className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <div className="min-w-0 leading-tight">
                              <div className="text-[11px] font-semibold truncate max-w-[165px]">
                                {link.title}
                              </div>
                              <div
                                className={`text-[9px] ${
                                  message.role === 'user' ? 'text-white/80' : 'text-sky-700'
                                }`}
                              >
                                {link.kind === 'google-doc' ? 'Google Doc' : 'Webpage'}
                                {link.linkedPages.length > 0
                                  ? ` · +${link.linkedPages.length} linked ${
                                      link.linkedPages.length === 1 ? 'page' : 'pages'
                                    }`
                                  : ''}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Mini pasted-text attachment chips */}
                    {message.attachments && message.attachments.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {message.attachments.map((att) => (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() =>
                              setModalPreview({
                                title: att.title,
                                lang: att.isHtml ? 'html' : 'text',
                                code: att.content,
                              })
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                              message.role === 'user'
                                ? 'bg-white/18 hover:bg-white/28 text-white border border-white/20'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200'
                            }`}
                            title="Click to view full pasted content"
                          >
                            {att.isHtml ? (
                              <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Paperclip className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <div className="min-w-0 leading-tight">
                              <div className="text-[11px] font-semibold truncate max-w-[150px]">
                                {att.title}
                              </div>
                              <div
                                className={`text-[9px] ${
                                  message.role === 'user' ? 'text-white/80' : 'text-slate-500'
                                }`}
                              >
                                {att.lineCount} lines · {formatCharCount(att.charCount)}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Uploaded / pasted images */}
                    {message.images && message.images.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {message.images.map((image, imgIndex) => (
                          <button
                            key={imgIndex}
                            type="button"
                            onClick={() => setLightboxImage(image)}
                            className="relative group text-left overflow-hidden rounded-lg border border-white/25"
                            title="Click to enlarge"
                          >
                            <img
                              src={image.url}
                              alt={image.name}
                              className="max-w-[120px] md:max-w-[160px] max-h-[110px] md:max-h-[140px] object-cover block"
                            />
                            <div className="bg-black/55 text-white text-[9px] px-1.5 py-0.5 truncate max-w-[160px]">
                              {image.name}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Message text */}
                    {message.content.trim().length > 0 && (
                      <MessageContent
                        content={message.content}
                        onCodeClick={(codeData) =>
                          setModalPreview({
                            title: 'Generated Code',
                            lang: codeData.lang,
                            code: codeData.code,
                          })
                        }
                      />
                    )}
                  </div>

                  {/* Undo button for assistant messages that applied code */}
                  {message.role === 'assistant' && hasCodeSnapshot(index) && (
                    <button
                      onClick={() => handleUndo(index)}
                      className="self-start flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:text-violet-600 bg-white hover:bg-violet-50 border border-slate-200 hover:border-violet-300 rounded-lg transition-all shadow-xs"
                      title="Undo changes from this message"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>Undo changes</span>
                    </button>
                  )}
                </div>

                {message.role === 'user' && (
                  <div className="w-6 md:w-7 h-6 md:h-7 rounded-lg bg-linear-to-br from-blue-500 to-cyan-500 flex items-center justify-center shrink-0 shadow-md shadow-blue-500/25 mt-0.5">
                    <User className="w-3.5 md:w-4 h-3.5 md:h-4 text-white" />
                  </div>
                )}
              </div>
            </div>
          ))}

          {isLoading && !hasAssistantStarted && (
            <div className="flex gap-2 md:gap-2.5 justify-start">
              <div className="w-6 md:w-7 h-6 md:h-7 rounded-lg bg-linear-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center shrink-0 shadow-md shadow-purple-500/25">
                <Bot className="w-3.5 md:w-4 h-3.5 md:h-4 text-white" />
              </div>
              <div className="rounded-xl md:rounded-2xl px-3.5 py-2.5 bg-white border border-slate-200/70 shadow-sm">
                <div className="flex gap-1.5">
                  <span
                    className="w-2 h-2 bg-linear-to-r from-violet-500 to-fuchsia-500 rounded-full animate-bounce"
                    style={{ animationDelay: '0ms' }}
                  ></span>
                  <span
                    className="w-2 h-2 bg-linear-to-r from-violet-500 to-fuchsia-500 rounded-full animate-bounce"
                    style={{ animationDelay: '150ms' }}
                  ></span>
                  <span
                    className="w-2 h-2 bg-linear-to-r from-violet-500 to-fuchsia-500 rounded-full animate-bounce"
                    style={{ animationDelay: '300ms' }}
                  ></span>
                </div>
                <div className="mt-1 text-[10px] text-slate-500">
                  {streamState === 'reading'
                    ? 'Reading link & linked pages…'
                    : streamState === 'streaming'
                      ? `Generating with ${activeModelOption.shortLabel}…`
                      : `Thinking with ${activeModelOption.shortLabel}…`}
                </div>
              </div>
            </div>
          )}

          {chatError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 shadow-xs"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-red-500 mt-0.5" />
              <span className="flex-1 leading-relaxed">{chatError}</span>
              <button
                onClick={() => setChatError(null)}
                className="p-0.5 text-red-400 hover:text-red-600 rounded"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Composer / Input Area */}
      <div
        className={`border-t border-slate-200/70 bg-white/90 backdrop-blur-sm p-2.5 md:p-3.5 transition-colors ${
          isDragOver ? 'bg-purple-50/90 border-purple-400' : ''
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragOver) setIsDragOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setIsDragOver(false);
          }
        }}
        onDrop={handleComposerDrop}
      >
        <div className="max-w-3xl mx-auto relative">
          {/* Floating @ Template Reference Picker */}
          {showTemplatePicker && (
            <div
              ref={templatePickerRef}
              className="absolute left-0 right-0 bottom-full mb-2 bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden z-40"
            >
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                  <AtSign className="w-3.5 h-3.5 text-purple-600" />
                  <span>Reference a template</span>
                </div>
                {!mentionRange && (
                  <input
                    type="text"
                    value={templatePickerQuery}
                    onChange={(e) => {
                      setTemplatePickerQuery(e.target.value);
                      setPickerHighlightIndex(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setShowTemplatePicker(false);
                        textareaRef.current?.focus();
                      } else if (
                        e.key === 'ArrowDown' &&
                        filteredTemplateCandidates.length > 0
                      ) {
                        e.preventDefault();
                        setPickerHighlightIndex(
                          (prev) => (prev + 1) % filteredTemplateCandidates.length
                        );
                      } else if (
                        e.key === 'ArrowUp' &&
                        filteredTemplateCandidates.length > 0
                      ) {
                        e.preventDefault();
                        setPickerHighlightIndex(
                          (prev) =>
                            (prev - 1 + filteredTemplateCandidates.length) %
                            filteredTemplateCandidates.length
                        );
                      } else if (
                        e.key === 'Enter' &&
                        filteredTemplateCandidates.length > 0
                      ) {
                        e.preventDefault();
                        const chosen = filteredTemplateCandidates[pickerHighlightIndex];
                        if (chosen) void addTemplateContext(chosen);
                      }
                    }}
                    placeholder="Filter..."
                    autoFocus
                    className="w-28 text-xs px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-800 focus:outline-none focus:border-purple-500"
                  />
                )}
              </div>
              <div className="max-h-56 overflow-y-auto py-1">
                {filteredTemplateCandidates.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-slate-500">
                    No templates match &ldquo;{templatePickerQuery}&rdquo;
                  </div>
                ) : (
                  filteredTemplateCandidates.map((candidate, idx) => {
                    const alreadyAdded = referencedTemplates.some((t) => t.id === candidate.id);
                    const isHighlighted = idx === pickerHighlightIndex;
                    return (
                      <button
                        key={candidate.id}
                        type="button"
                        onMouseEnter={() => setPickerHighlightIndex(idx)}
                        onClick={() => void addTemplateContext(candidate)}
                        className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                          isHighlighted ? 'bg-purple-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <FileText className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {candidate.name}
                            </span>
                            {candidate.source === 'custom' && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-medium">
                                Custom
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate pl-5">
                            {candidate.description}
                          </div>
                        </div>
                        {alreadyAdded && (
                          <span className="text-[10px] font-medium text-purple-600 shrink-0">
                            Attached
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Floating Add Link Popover */}
          {showLinkInput && (
            <div
              ref={linkPopoverRef}
              className="absolute left-0 right-0 bottom-full mb-2 bg-white rounded-xl shadow-2xl border border-slate-200 p-3 z-40"
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Globe className="w-3.5 h-3.5 text-sky-600" />
                  <span>Read a public Google Doc or webpage</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLinkInput(false)}
                  className="p-0.5 text-slate-400 hover:text-slate-600 rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const url = linkInputValue.trim();
                  if (!url) return;
                  setLinkInputValue('');
                  setShowLinkInput(false);
                  void attachUrlToDraft(url);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="url"
                  value={linkInputValue}
                  onChange={(e) => setLinkInputValue(e.target.value)}
                  placeholder="https://docs.google.com/document/d/... or https://..."
                  autoFocus
                  required
                  className="flex-1 text-xs px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20"
                />
                <button
                  type="submit"
                  className="px-3 py-2 rounded-lg bg-linear-to-r from-violet-600 to-fuchsia-600 text-white text-xs font-semibold hover:brightness-105 transition-all shrink-0"
                >
                  Read
                </button>
              </form>
              <p className="mt-1.5 text-[10px] text-slate-500">
                Supports public Google Docs (including tabs) and automatically reads links inside them for inspiration.
              </p>
            </div>
          )}

          {linkNotice && (
            <div
              role="status"
              className="mb-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 shadow-xs"
            >
              <ImagePlus className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
              <div className="flex-1 min-w-0">
                <span className="leading-relaxed break-all">{linkNotice}</span>
                {draftFailedLinks.length > 0 && (
                  <div className="mt-1.5">
                    <button
                      type="button"
                      onClick={useFailedLinksAsPlain}
                      className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-amber-900 border border-amber-300 hover:bg-amber-100 transition-colors"
                    >
                      <Link2 className="w-3 h-3" />
                      <span>Use as plain link instead</span>
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setLinkNotice(null);
                  if (draftFailedLinks.length > 0) {
                    setUrlModeOverrides((prev) => {
                      const next = { ...prev };
                      draftFailedLinks.forEach((f) => {
                        next[f.url] = 'plain';
                      });
                      return next;
                    });
                    setDraftFailedLinks([]);
                  }
                }}
                className="p-0.5 text-amber-500 hover:text-amber-800 rounded"
                aria-label="Dismiss tip"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Unified Composer Card */}
          <div
            className={`rounded-2xl bg-white shadow-md border transition-all ${
              isDragOver
                ? 'border-purple-500 ring-2 ring-purple-500/30'
                : 'border-slate-200 focus-within:ring-2 focus-within:ring-purple-500/40 focus-within:border-purple-400'
            }`}
          >
            {/* Draft Attachment Tray */}
            {hasDraftAttachments && (
              <div className="px-3 pt-2.5 pb-1.5 border-b border-slate-100 flex flex-wrap items-center gap-1.5">
                {/* Referenced Template Chips */}
                {referencedTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="inline-flex items-center gap-1 rounded-lg bg-purple-50 border border-purple-200 text-purple-800 pl-2 pr-1 py-1 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setModalPreview({
                          title: `@${tpl.name}`,
                          lang: 'html',
                          code: tpl.content,
                        })
                      }
                      className="inline-flex items-center gap-1 hover:underline font-medium"
                      title="Click to inspect referenced template"
                    >
                      <AtSign className="w-3 h-3 text-purple-600 shrink-0" />
                      <span className="max-w-[130px] truncate">{tpl.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeReferencedTemplate(tpl.id)}
                      className="p-0.5 text-purple-400 hover:text-purple-700 rounded"
                      aria-label={`Remove ${tpl.name}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}

                {loadingTemplateId && (
                  <div className="inline-flex items-center gap-1.5 rounded-lg bg-purple-50 border border-purple-200 text-purple-700 px-2.5 py-1 text-xs">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Loading template…</span>
                  </div>
                )}

                {/* Fetched Google Docs / Webpage Chips */}
                {fetchedLinks.map((link) => (
                  <div
                    key={link.id}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 pl-2 pr-1 py-1 text-xs max-w-full"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setModalPreview({
                          title: link.title,
                          lang: link.kind === 'google-doc' ? 'google doc' : 'webpage',
                          code: formatUrlAttachmentPreview(link),
                          draftLink: { id: link.id, url: link.url },
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-left hover:underline min-w-0"
                      title="Click to inspect fetched doc & linked pages"
                    >
                      {link.kind === 'google-doc' ? (
                        <FileText className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                      ) : (
                        <Globe className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                      )}
                      <span className="font-medium max-w-[130px] truncate">{link.title}</span>
                      {link.linkedPages.length > 0 && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 font-semibold shrink-0">
                          +{link.linkedPages.length} {link.linkedPages.length === 1 ? 'link' : 'links'}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => convertFetchedLinkToPlain(link.id, link.url)}
                      className="p-0.5 text-sky-500 hover:text-sky-800 rounded shrink-0"
                      title="Use as plain link in text box instead of reading page"
                      aria-label={`Use ${link.title} as plain link`}
                    >
                      <Link2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeFetchedLink(link.id, link.url)}
                      className="p-0.5 text-sky-400 hover:text-sky-700 rounded shrink-0"
                      aria-label={`Remove ${link.title}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}

                {fetchingLinksCount > 0 && (
                  <div className="inline-flex items-center gap-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-700 px-2.5 py-1 text-xs">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Reading link &amp; references…</span>
                  </div>
                )}

                {/* Pending URLs detected in composer text: toggle between Plain link and Read */}
                {pendingComposerUrls.slice(0, 4).map((item) => {
                  const shortLabel = formatShortUrl(item.url);
                  const isPlain = item.effectiveMode === 'plain';
                  return (
                    <div
                      key={item.url}
                      className={`inline-flex items-center gap-1.5 rounded-lg border pl-2 pr-1.5 py-1 text-xs max-w-full ${
                        isPlain
                          ? 'bg-slate-100 border-slate-200 text-slate-700'
                          : 'bg-sky-50/80 border-sky-200 text-sky-900'
                      }`}
                    >
                      {isPlain ? (
                        <>
                          <Link2 className="w-3 h-3 text-slate-500 shrink-0" />
                          <span
                            className="font-medium max-w-[130px] truncate"
                            title={`${item.url} — will be sent as a plain link without reading`}
                          >
                            {shortLabel}
                          </span>
                          <span className="text-[10px] text-slate-500 shrink-0">Link only</span>
                          <button
                            type="button"
                            onClick={() => void attachUrlToDraft(item.url)}
                            className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white hover:bg-sky-50 text-sky-700 border border-slate-200 hover:border-sky-300 transition-colors shrink-0"
                            title="Read this page's content for context instead of treating as a plain link"
                          >
                            Read
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void attachUrlToDraft(item.url)}
                            className="inline-flex items-center gap-1 hover:underline min-w-0"
                            title={`Will read ${item.url} on send — click to read now`}
                          >
                            <Globe className="w-3 h-3 text-sky-600 shrink-0" />
                            <span className="font-medium max-w-[125px] truncate">{shortLabel}</span>
                            <span className="text-[10px] text-sky-600 shrink-0">· Read</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setUrlAsPlain(item.url)}
                            className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-white/85 hover:bg-white text-slate-600 hover:text-slate-900 border border-sky-200/80 transition-colors shrink-0"
                            title="Don't read this page — send as a plain link (e.g. for link replacement)"
                          >
                            Link only
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}

                {/* Large Pasted Text Mini Attachments */}
                {pastedAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 pl-2 pr-1 py-1 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setModalPreview({
                          title: att.title,
                          lang: att.isHtml ? 'html' : 'text',
                          code: att.content,
                          draftAttachmentId: att.id,
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-left hover:text-purple-700"
                      title="Click to preview pasted content"
                    >
                      {att.isHtml ? (
                        <FileCode2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      ) : (
                        <Paperclip className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <span className="font-medium max-w-[110px] truncate">{att.title}</span>
                      <span className="text-[10px] text-slate-500">
                        {att.lineCount}L · {formatCharCount(att.charCount)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removePastedAttachment(att.id)}
                      className="p-0.5 text-slate-400 hover:text-slate-700 rounded"
                      aria-label={`Remove ${att.title}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}

                {/* Uploaded / Pasted Image Thumbnails */}
                {uploadedImages.map((image, index) => (
                  <div key={`${image.url}-${index}`} className="relative group">
                    <button
                      type="button"
                      onClick={() => setLightboxImage(image)}
                      className="block rounded-lg overflow-hidden border border-slate-200 hover:border-purple-400 transition-colors"
                      title={image.name}
                    >
                      <img
                        src={image.url}
                        alt={image.name}
                        className="w-12 h-12 object-cover block"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeImage(index)}
                      className="absolute -top-1.5 -right-1.5 w-4.5 h-4.5 bg-slate-800 hover:bg-red-600 text-white rounded-full flex items-center justify-center shadow-md transition-colors"
                      aria-label={`Remove ${image.name}`}
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ))}

                {isUploadingImages && (
                  <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-600 px-2.5 py-1.5 text-xs">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-purple-600" />
                    <span>
                      Uploading {uploadingCount > 1 ? `${uploadingCount} images` : 'image'}…
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Textarea + Toolbar */}
            <div className="px-3 pt-2.5 pb-2">
              <textarea
                id="chat-composer-input"
                ref={textareaRef}
                value={input}
                onChange={handleInputChange}
                onPaste={handleComposerPaste}
                onKeyDown={(event) => {
                  if (showTemplatePicker && filteredTemplateCandidates.length > 0) {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      setPickerHighlightIndex((prev) =>
                        (prev + 1) % filteredTemplateCandidates.length
                      );
                      return;
                    }
                    if (event.key === 'ArrowUp') {
                      event.preventDefault();
                      setPickerHighlightIndex((prev) =>
                        (prev - 1 + filteredTemplateCandidates.length) %
                        filteredTemplateCandidates.length
                      );
                      return;
                    }
                    if (event.key === 'Enter' || event.key === 'Tab') {
                      event.preventDefault();
                      const chosen = filteredTemplateCandidates[pickerHighlightIndex];
                      if (chosen) void addTemplateContext(chosen);
                      return;
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      setShowTemplatePicker(false);
                      setMentionRange(null);
                      return;
                    }
                  }

                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={
                  isDragOver
                    ? 'Drop images or HTML/text files here…'
                    : 'Ask anything… paste images/text or type @ for templates'
                }
                rows={1}
                className="w-full bg-transparent border-none outline-none text-slate-800 placeholder-slate-400 text-sm resize-none max-h-40 leading-relaxed"
              />

              <div className="mt-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleImageUpload}
                    accept="image/*"
                    multiple
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isLoading}
                    className="h-7 px-2 rounded-lg text-slate-500 hover:text-purple-700 hover:bg-purple-50 disabled:opacity-40 flex items-center gap-1 text-xs font-medium transition-colors"
                    title="Upload or paste image (Ctrl+V)"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Image</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowTemplatePicker(false);
                      setShowLinkInput((prev) => !prev);
                    }}
                    disabled={isLoading}
                    className={`h-7 px-2 rounded-lg flex items-center gap-1 text-xs font-medium transition-colors disabled:opacity-40 ${
                      showLinkInput
                        ? 'bg-sky-100 text-sky-700'
                        : 'text-slate-500 hover:text-sky-700 hover:bg-sky-50'
                    }`}
                    title="Read a public Google Doc or webpage URL"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Link</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowLinkInput(false);
                      setMentionRange(null);
                      setTemplatePickerQuery('');
                      setPickerHighlightIndex(0);
                      setShowTemplatePicker((prev) => !prev);
                    }}
                    disabled={isLoading}
                    className={`h-7 px-2 rounded-lg flex items-center gap-1 text-xs font-medium transition-colors disabled:opacity-40 ${
                      showTemplatePicker
                        ? 'bg-purple-100 text-purple-700'
                        : 'text-slate-500 hover:text-purple-700 hover:bg-purple-50'
                    }`}
                    title="Reference another template (@)"
                  >
                    <AtSign className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Template</span>
                  </button>
                </div>

                {isLoading ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="w-8 h-8 rounded-xl bg-slate-200 hover:bg-slate-300 flex items-center justify-center transition-all shadow-xs"
                    title="Stop generating"
                  >
                    <Square className="w-3.5 h-3.5 text-slate-700" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSend()}
                    disabled={!canSend}
                    className="w-8 h-8 rounded-xl bg-linear-to-r from-violet-600 to-fuchsia-600 hover:from-violet-700 hover:to-fuchsia-700 disabled:from-slate-200 disabled:to-slate-200 disabled:cursor-not-allowed flex items-center justify-center transition-all shadow-md shadow-purple-500/25 disabled:shadow-none"
                    title="Send (Enter)"
                  >
                    <Send className="w-3.5 h-3.5 text-white" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <p className="text-[10px] text-slate-400 text-center mt-1.5 hidden md:block">
            Paste images, long text, or Google Docs/web URLs · Type <span className="font-semibold">@</span> for templates
          </p>
        </div>
      </div>

      {/* Code / Attachment Preview Modal */}
      {modalPreview && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={() => {
            setModalPreview(null);
            setCopiedModal(false);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[82vh] flex flex-col border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-linear-to-r from-slate-50 to-white">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-semibold bg-linear-to-r from-violet-600 to-fuchsia-600 bg-clip-text text-transparent uppercase">
                  {modalPreview.lang}
                </span>
                <span className="text-sm font-medium text-slate-700 truncate">
                  {modalPreview.title}
                </span>
              </div>
              <button
                onClick={() => {
                  setModalPreview(null);
                  setCopiedModal(false);
                }}
                className="p-1 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <X className="w-5 h-5 text-slate-500 hover:text-slate-700" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 bg-slate-900">
              <pre className="text-slate-100 text-xs md:text-sm font-mono whitespace-pre-wrap">
                {modalPreview.code}
              </pre>
            </div>
            <div className="px-4 py-3 border-t border-slate-200 bg-linear-to-r from-slate-50 to-white flex items-center justify-between gap-2">
              <div>
                {modalPreview.draftAttachmentId && (
                  <button
                    onClick={() => {
                      const draftId = modalPreview.draftAttachmentId;
                      setInput((prev) =>
                        prev ? `${prev}\n${modalPreview.code}` : modalPreview.code
                      );
                      if (draftId) removePastedAttachment(draftId);
                      setModalPreview(null);
                      textareaRef.current?.focus();
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-purple-700 bg-purple-50 border border-purple-200 rounded-lg hover:bg-purple-100 transition-colors"
                  >
                    Move into text box
                  </button>
                )}
                {modalPreview.draftLink && (
                  <button
                    onClick={() => {
                      const targetLink = modalPreview.draftLink;
                      if (targetLink) {
                        convertFetchedLinkToPlain(targetLink.id, targetLink.url);
                      }
                      setModalPreview(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 transition-colors"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Use as plain link</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    void navigator.clipboard.writeText(modalPreview.code);
                    setCopiedModal(true);
                    window.setTimeout(() => setCopiedModal(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 transition-all shadow-xs"
                >
                  {copiedModal ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
                <button
                  onClick={() => {
                    setModalPreview(null);
                    setCopiedModal(false);
                  }}
                  className="px-4 py-2 text-xs font-medium text-white bg-linear-to-r from-violet-600 to-fuchsia-600 rounded-xl hover:from-violet-700 hover:to-fuchsia-700 transition-all shadow-md shadow-purple-500/25"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-w-4xl max-h-[88vh] flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setLightboxImage(null)}
              className="absolute -top-10 right-0 p-1.5 text-white/80 hover:text-white rounded-lg"
              aria-label="Close image preview"
            >
              <X className="w-6 h-6" />
            </button>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-w-full max-h-[80vh] rounded-xl shadow-2xl object-contain"
            />
            <p className="mt-2 text-xs text-white/80">{lightboxImage.name}</p>
          </div>
        </div>
      )}

      {/* Save Template Modal */}
      {showSaveModal && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={() => {
            setShowSaveModal(false);
            setTemplateName('');
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-slate-200 bg-linear-to-r from-purple-50 to-white">
              <h3 className="text-lg font-semibold bg-linear-to-r from-violet-600 to-fuchsia-600 bg-clip-text text-transparent">
                Save as Template
              </h3>
              <button
                onClick={() => {
                  setShowSaveModal(false);
                  setTemplateName('');
                }}
                className="p-1 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <div className="p-4">
              <label className="block text-sm font-medium text-slate-700 mb-2">
                Template Name
              </label>
              <input
                type="text"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isSaving) {
                    void handleSaveTemplate();
                  }
                }}
                placeholder="e.g., Q1 Product Newsletter"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent text-slate-900 placeholder:text-slate-400 bg-white"
                autoFocus
              />
              <p className="text-xs text-slate-500 mt-2">
                Your current HTML code will be saved as a reusable template (and can be referenced via @).
              </p>
            </div>
            <div className="flex justify-end gap-2 p-4 border-t border-slate-200 bg-slate-50">
              <button
                onClick={() => {
                  setShowSaveModal(false);
                  setTemplateName('');
                }}
                disabled={isSaving}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleSaveTemplate()}
                disabled={isSaving || !templateName.trim()}
                className="px-4 py-2 text-sm font-medium text-white bg-linear-to-r from-violet-600 to-fuchsia-600 rounded-lg hover:from-violet-700 hover:to-fuchsia-700 transition-all shadow-md shadow-purple-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    Save Template
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Render inline bold (**text**) and inline code (`code`) inside text segments
function FormattedTextSegment({ text }: { text: string }) {
  const tokens = text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return (
    <span className="whitespace-pre-wrap break-words">
      {tokens.map((token, idx) => {
        if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
          return (
            <strong key={idx} className="font-semibold">
              {token.slice(2, -2)}
            </strong>
          );
        }
        if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
          return (
            <code
              key={idx}
              className="rounded px-1 py-0.5 font-mono text-[0.9em] bg-black/10"
            >
              {token.slice(1, -1)}
            </code>
          );
        }
        return <span key={idx}>{token}</span>;
      })}
    </span>
  );
}

// Component to render message content with clickable code blocks
function MessageContent({
  content,
  onCodeClick,
}: {
  content: string;
  onCodeClick: (code: { code: string; lang: string }) => void;
}) {
  const parseFencedBlocks = (text: string) => {
    const out: Array<
      | { type: 'text'; text: string }
      | { type: 'code'; lang: string; code: string; open: boolean }
    > = [];

    let pos = 0;
    let inCode = false;
    let lang = '';

    while (pos < text.length) {
      const fenceIdx = text.indexOf('```', pos);
      if (fenceIdx === -1) break;

      if (!inCode) {
        if (fenceIdx > pos) {
          out.push({ type: 'text', text: text.slice(pos, fenceIdx) });
        }
        const afterFence = fenceIdx + 3;
        const nlIdx = text.indexOf('\n', afterFence);
        if (nlIdx === -1) {
          lang = text.slice(afterFence).trim();
          out.push({ type: 'code', lang, code: '', open: true });
          return out;
        }
        lang = text.slice(afterFence, nlIdx).trim();
        inCode = true;
        pos = nlIdx + 1;
        continue;
      }

      out.push({ type: 'code', lang, code: text.slice(pos, fenceIdx), open: false });
      inCode = false;
      lang = '';
      pos = fenceIdx + 3;
    }

    if (!inCode) {
      if (pos < text.length) out.push({ type: 'text', text: text.slice(pos) });
      return out;
    }

    out.push({ type: 'code', lang, code: text.slice(pos), open: true });
    return out;
  };

  const parts = parseFencedBlocks(content);

  return (
    <div className="text-xs md:text-sm leading-relaxed">
      {parts.map((part, i) => {
        if (part.type === 'code') {
          const displayLang = part.lang || 'code';
          const trimmedCode = part.code.replace(/\s+$/, '');
          const showUpdated = displayLang === 'html' && !part.open;

          return (
            <div key={i} className="my-2 -mx-0.5">
              <div
                className={`bg-slate-900 text-slate-100 rounded-xl p-2.5 text-[11px] font-mono overflow-hidden cursor-pointer hover:ring-2 hover:ring-purple-500 transition-all group relative shadow-md ${
                  part.open ? 'ring-1 ring-purple-500/40' : ''
                }`}
                onClick={() => onCodeClick({ code: trimmedCode.trim(), lang: displayLang })}
              >
                <div className="text-slate-400 mb-1.5 text-[10px] uppercase font-bold flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="bg-linear-to-r from-violet-400 to-fuchsia-400 bg-clip-text text-transparent">
                      {displayLang}
                    </span>
                    {part.open && (
                      <span className="text-[9px] text-purple-300/80 normal-case font-semibold">
                        streaming…
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 text-slate-400 group-hover:text-purple-400 transition-colors">
                    <Maximize2 className="w-3 h-3" />
                    <span className="text-[9px] hidden md:inline">Expand</span>
                  </div>
                </div>
                <pre
                  data-chathtml-streaming={part.open ? 'true' : undefined}
                  className="whitespace-pre-wrap max-h-[160px] overflow-auto relative"
                >
                  {trimmedCode}
                  {!part.open && trimmedCode.split('\n').length > 8 && (
                    <div className="absolute bottom-0 left-0 right-0 h-10 bg-linear-to-t from-slate-900 to-transparent pointer-events-none"></div>
                  )}
                  {part.open && (
                    <div className="absolute bottom-2 right-2 w-1.5 h-4 bg-purple-400/80 rounded-sm animate-pulse"></div>
                  )}
                </pre>
              </div>
              {part.open && (
                <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-purple-500" />
                  <span>Streaming HTML update…</span>
                </div>
              )}
              {showUpdated && (
                <div className="flex items-center gap-1 text-[11px] text-purple-600 mt-1.5 font-medium">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>Code updated in editor</span>
                </div>
              )}
            </div>
          );
        }

        return <FormattedTextSegment key={i} text={part.text} />;
      })}
    </div>
  );
}
