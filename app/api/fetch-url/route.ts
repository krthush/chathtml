import { NextResponse } from 'next/server';
import { fetchUrlWithLinks } from '@/app/lib/urlFetcher';

export async function POST(request: Request) {
  let body: { url?: unknown; followLinks?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400 }
    );
  }

  const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
  if (!rawUrl) {
    return NextResponse.json(
      { error: 'A URL is required.' },
      { status: 400 }
    );
  }

  const followLinks = body?.followLinks !== false;

  try {
    const result = await fetchUrlWithLinks(rawUrl, { followLinks });
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to fetch URL.';
    const status = /private|sign-in/i.test(message)
      ? 403
      : /invalid|not allowed|only http/i.test(message)
        ? 400
        : 502;

    return NextResponse.json({ error: message }, { status });
  }
}
