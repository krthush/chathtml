import { generateText, streamText, type ImagePart, type ModelMessage, type TextPart } from 'ai';
import { openai } from '@ai-sdk/openai';
import Anthropic from '@anthropic-ai/sdk';
import { resolveModel } from '@/app/lib/models';

const anthropicClient = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || '',
});

interface ImageAttachment {
  name: string;
  url: string;
}

interface TextAttachment {
  id?: string;
  title: string;
  content: string;
  isHtml?: boolean;
}

interface TemplateAttachment {
  id?: string;
  name: string;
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
  id?: string;
  url: string;
  title: string;
  kind: 'google-doc' | 'webpage';
  content: string;
  description?: string;
  brandHints?: LinkedPageSummary['brandHints'];
  linkedPages?: LinkedPageSummary[];
  failedLinkedPages?: FailedUrlRef[];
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

const MAX_TOKENS_DEFAULT = 8192;

function sseEncode(event: string, data: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function buildSystemPromptBase() {
  return `You are an expert web developer assistant helping users build HTML pages, newsletters, blog posts, and feature landing pages.

When the user asks you to create or modify HTML:
1. First, provide a brief explanation of what you're doing
2. Then provide the COMPLETE updated HTML document in a SINGLE code block with the language identifier "html"
3. Always include the full HTML document structure (DOCTYPE, html, head, body tags). This app edits ONE standalone HTML file.
4. Use modern, semantic HTML5 (or email-safe table/inline-style HTML when editing newsletters)
5. Include clean, polished styling matching the existing page design
6. If modifying existing code, treat the editor content as the canonical single HTML page: preserve all unrelated parts and apply the requested edits to the whole document (do not output patches/diffs or partial snippets).

Output rules:
- The html code block must contain ONLY the final HTML document (no commentary inside the code block).

CRITICAL — Newsletter / Email Template Preservation Rules (ALWAYS obey whenever editing email/newsletter HTML):
- NEVER remove, alter, reformat, escape, or replace ANY template variables or Handlebars/SendGrid tags anywhere in the document — keep them character-for-character identical (for example: \`{{ insert first_name 'default=there' }}\`, \`{{{unsubscribe}}}\`, or any other \`{{ ... }}\` / \`{{{ ... }}}\` expressions).
- NEVER remove, restyle, rename classes on, or alter the unsubscribe link or legal footer. Keep the exact unsubscribe anchor intact:
  \`<a class="Unsubscribe--unsubscribeLink" href="{{{unsubscribe}}}" target="_blank" style="color: #8a8578; text-decoration: underline">Unsubscribe</a>\`
  along with the Faved address, copyright notice, and footer structure.
- Keep the Faved sign-off block at the bottom of the card (never move the Faved logo above the content) unless explicitly instructed otherwise.
- Keep email layout in inline styles and preserve the responsive mobile classes (\`canvas\`, \`canvas-pad\`, \`card\`, \`footer-cell\`, \`px\`) and preheader block.
- NEVER write a literal opening body tag (\`<body\`) inside an HTML comment (SendGrid's parser injects its open-tracking pixel after the first match, which breaks tracking if it appears inside a comment).

When the user provides images:
- You can see and analyze the images directly using vision
- The images are uploaded to permanent, publicly accessible URLs (Vercel Blob storage)
- The exact image URLs will be provided in the format: "Image X: https://..."
- IMPORTANT: When creating or modifying HTML, you MUST use these exact URLs in your <img> tags
- Example: If provided "Image 1: https://abc123.public.blob.vercel-storage.com/image.jpg", use <img src="https://abc123.public.blob.vercel-storage.com/image.jpg" alt="description">
- Analyze image content to provide relevant descriptions, styling suggestions, or HTML structure
- Always incorporate uploaded images into the HTML output using their provided URLs

When the user attaches pasted text/code snippets, fetched links (Google Docs or webpages), or references other templates:
- Pasted attachments contain full text/code the user included without cluttering the chat; use all relevant details from them.
- Fetched Google Docs and webpages (including linked pages found inside them) provide source copy, facts, quotes, and brand/visual inspiration (fonts, colors, tone, imagery). Use them directly as requested while keeping the current page's layout/template conventions unless asked to redesign.
- Plain URLs pasted in the user's message (such as booking, Calendly, CTA, or replacement links) are intended to be used verbatim as hyperlink/button destinations (\`href\`) unless fetched content was attached — update or replace them directly without asking to read the page or requesting screenshots.
- If ANY URL or linked page could not be read (listed under \`[Unreadable URL(s)]\`), NEVER guess or pretend you read its contents. If the user only wanted to insert or replace that URL as a link/CTA/button \`href\`, simply use the exact URL directly without asking for screenshots. Otherwise, when you actually needed that page's content or visual design, briefly tell the user which URL could not be read, ask them to take a few screenshots of that page and paste them straight into the chat (Ctrl+V), and continue doing whatever work you can with the information already available.
- Referenced templates are provided for layout, styling, component, or copy inspiration. Continue editing the current HTML code in the editor unless the user asks you to switch to or rebuild from the referenced template.

When modifying existing code, carefully read the current code and make only the requested changes while preserving the overall structure unless asked to rebuild from scratch.`;
}

function formatBrandHints(hints?: LinkedPageSummary['brandHints']): string {
  if (!hints) return '';
  const parts: string[] = [];
  if (hints.themeColor) parts.push(`theme-color: ${hints.themeColor}`);
  if (hints.fonts && hints.fonts.length > 0) parts.push(`fonts: ${hints.fonts.join(', ')}`);
  if (hints.colors && hints.colors.length > 0) parts.push(`palette: ${hints.colors.join(', ')}`);
  if (hints.ogImage) parts.push(`og:image: ${hints.ogImage}`);
  return parts.length > 0 ? `Visual/Brand cues: ${parts.join(' | ')}\n` : '';
}

function formatMessageText(msg: ExtendedMessage): string {
  const sections: string[] = [];

  if (msg.content && msg.content.trim()) {
    sections.push(msg.content.trim());
  }

  if (msg.attachments && msg.attachments.length > 0) {
    msg.attachments.forEach((att, idx) => {
      const label = att.title || `Pasted snippet ${idx + 1}`;
      const fenceLang = att.isHtml ? 'html' : '';
      sections.push(
        `[Attached Snippet: "${label}"]:\n\`\`\`${fenceLang}\n${att.content}\n\`\`\``
      );
    });
  }

  if (msg.links && msg.links.length > 0) {
    msg.links.forEach((link) => {
      const kindLabel = link.kind === 'google-doc' ? 'Google Doc' : 'Webpage';
      const header = `[Fetched ${kindLabel}: "${link.title}" (${link.url})]`;
      const descLine = link.description ? `Description: ${link.description}\n` : '';
      const brandLine = formatBrandHints(link.brandHints);
      let block = `${header}\n${descLine}${brandLine}\n${link.content}`;

      if (link.linkedPages && link.linkedPages.length > 0) {
        const subBlocks = link.linkedPages.map((sub) => {
          const subKind = sub.kind === 'google-doc' ? 'Google Doc' : 'Webpage';
          const subDesc = sub.description ? `Description: ${sub.description}\n` : '';
          const subBrand = formatBrandHints(sub.brandHints);
          return `--- Linked ${subKind} found inside "${link.title}": "${sub.title}" (${sub.url}) ---\n${subDesc}${subBrand}\n${sub.content}`;
        });
        block += `\n\n${subBlocks.join('\n\n')}`;
      }

      if (link.failedLinkedPages && link.failedLinkedPages.length > 0) {
        const failedLines = link.failedLinkedPages
          .map((f) => `- ${f.url} (${f.reason})`)
          .join('\n');
        block += `\n\n[Unreadable URL(s) linked inside "${link.title}" — prompt the user to take screenshots and paste them into chat if needed]:\n${failedLines}`;
      }

      sections.push(block);
    });
  }

  if (msg.failedLinks && msg.failedLinks.length > 0) {
    const failedLines = msg.failedLinks
      .map((f) => `- ${f.url} (${f.reason})`)
      .join('\n');
    sections.push(
      `[Unreadable URL(s) — could not be fetched automatically; if the user only wants to use or replace these as link hrefs, use them directly without asking for screenshots, otherwise prompt the user to take screenshots and paste them into chat so you can continue]:\n${failedLines}`
    );
  }

  if (msg.templates && msg.templates.length > 0) {
    msg.templates.forEach((tpl) => {
      sections.push(
        `[Referenced Template: "${tpl.name}" — Reference for design/structure/content]:\n\`\`\`html\n${tpl.content}\n\`\`\``
      );
    });
  }

  if (msg.images && msg.images.length > 0) {
    const imageUrlsText = msg.images
      .map((img, idx) => `Image ${idx + 1}: ${img.url}`)
      .join('\n');
    sections.push(`[Uploaded Images - Use these URLs in your HTML]:\n${imageUrlsText}`);
  }

  return sections.join('\n\n') || 'Please help with the attached content.';
}

function toAnthropicMessages(modelMessages: ExtendedMessage[]): Anthropic.MessageParam[] {
  return modelMessages
    .filter((msg) => msg.role === 'user' || msg.role === 'assistant')
    .map((msg) => {
      const textContent = formatMessageText(msg);

      if (msg.role === 'user' && msg.images && msg.images.length > 0) {
        const contentParts: Anthropic.ContentBlockParam[] = [
          { type: 'text', text: textContent },
        ];

        msg.images.forEach((img) => {
          contentParts.push({
            type: 'image',
            source: { type: 'url', url: img.url },
          });
        });

        return { role: 'user' as const, content: contentParts };
      }

      return {
        role: msg.role as 'user' | 'assistant',
        content: textContent,
      };
    });
}

function toOpenAIMessages(modelMessages: ExtendedMessage[]): ModelMessage[] {
  return modelMessages
    .filter((msg) => msg.role === 'user' || msg.role === 'assistant')
    .map((msg): ModelMessage => {
      const textContent = formatMessageText(msg);

      if (msg.role === 'user' && msg.images && msg.images.length > 0) {
        const contentParts: Array<TextPart | ImagePart> = [
          { type: 'text', text: textContent },
          ...msg.images.map((img): ImagePart => ({ type: 'image', image: img.url })),
        ];

        return { role: 'user', content: contentParts };
      }

      if (msg.role === 'assistant') {
        return { role: 'assistant', content: textContent };
      }

      return { role: 'user', content: textContent };
    });
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  return 'Model error';
}

export async function POST(req: Request) {
  const {
    messages,
    currentCode,
    model,
    stream,
    maxTokens,
  }: {
    messages: ExtendedMessage[];
    currentCode: string;
    model?: string;
    stream?: boolean;
    maxTokens?: number;
  } = await req.json();

  const selectedModel = resolveModel(model);

  if (selectedModel.provider === 'anthropic' && !process.env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: 'ANTHROPIC_API_KEY is not configured on the server.' },
      { status: 500 }
    );
  }

  if (selectedModel.provider === 'openai' && !process.env.OPENAI_API_KEY) {
    return Response.json(
      { error: 'OPENAI_API_KEY is not configured on the server.' },
      { status: 500 }
    );
  }

  const codeContext =
    currentCode && currentCode.trim()
      ? `CURRENT HTML CODE IN EDITOR (full document):\n\`\`\`html\n${currentCode}\n\`\`\`\n\n`
      : '';

  const systemPrompt =
    `${buildSystemPromptBase()}\n\n` +
    (codeContext ? `${codeContext}\n` : '');

  const tokenLimit =
    typeof maxTokens === 'number' && maxTokens > 0
      ? Math.floor(maxTokens)
      : MAX_TOKENS_DEFAULT;

  // Streaming (SSE) response
  if (stream) {
    const encoder = new TextEncoder();

    const bodyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(encoder.encode(sseEncode(event, data)));
        };

        send('meta', { provider: selectedModel.provider, model: selectedModel.id });
        send('status', { state: 'thinking' });

        if (selectedModel.provider === 'anthropic') {
          const anthropicMessages = toAnthropicMessages(messages);

          const msgStream = anthropicClient.messages.stream(
            {
              model: selectedModel.id,
              max_tokens: tokenLimit,
              system: systemPrompt,
              messages: anthropicMessages,
            },
            { signal: req.signal }
          );

          msgStream.on('text', (delta) => {
            send('status', { state: 'streaming' });
            send('token', { delta });
          });

          msgStream.on('error', (err: unknown) => {
            send('error', { message: getErrorMessage(err) });
            controller.close();
          });

          msgStream.on('abort', () => {
            send('done', { reason: 'abort' });
            controller.close();
          });

          msgStream.on('end', () => {
            send('done', { reason: 'end' });
            controller.close();
          });

          return;
        }

        // OpenAI streaming via Vercel AI SDK (direct OpenAI API)
        (async () => {
          try {
            const processedMessages = toOpenAIMessages(messages);

            const result = streamText({
              model: openai(selectedModel.id),
              system: systemPrompt,
              messages: processedMessages,
              abortSignal: req.signal,
              maxOutputTokens: tokenLimit,
            });

            for await (const delta of result.textStream) {
              send('status', { state: 'streaming' });
              send('token', { delta });
            }

            send('done', { reason: 'end' });
            controller.close();
          } catch (err: unknown) {
            if (req.signal.aborted) {
              send('done', { reason: 'abort' });
              controller.close();
              return;
            }
            send('error', { message: getErrorMessage(err) });
            controller.close();
          }
        })();
      },
    });

    return new Response(bodyStream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  }

  // Non-streaming fallback path
  if (selectedModel.provider === 'anthropic') {
    const anthropicMessages = toAnthropicMessages(messages);

    const response = await anthropicClient.messages.create({
      model: selectedModel.id,
      max_tokens: tokenLimit,
      system: systemPrompt,
      messages: anthropicMessages,
    });

    const assistantContent = response.content
      .filter((block: Anthropic.ContentBlock): block is Anthropic.TextBlock => block.type === 'text')
      .map((block: Anthropic.TextBlock) => block.text)
      .join('\n');

    return Response.json({
      messages: [...messages, { role: 'assistant', content: assistantContent }],
    });
  }

  const processedMessages = toOpenAIMessages(messages);

  const { text } = await generateText({
    model: openai(selectedModel.id),
    system: systemPrompt,
    messages: processedMessages,
    maxOutputTokens: tokenLimit,
  });

  const assistantContent = (text || '').trim();
  return Response.json({
    messages: [...messages, { role: 'assistant', content: assistantContent }],
  });
}
