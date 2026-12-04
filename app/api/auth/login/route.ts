import { NextResponse } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  createAuthToken,
  getAuthCookieOptions,
  getSitePassword,
  verifyPassword,
} from '@/app/lib/auth';

export async function POST(request: Request) {
  if (!getSitePassword()) {
    return NextResponse.json(
      { error: 'SITE_PASSWORD is not configured on the server.' },
      { status: 503 }
    );
  }

  let body: { password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body.' },
      { status: 400 }
    );
  }

  const password = body?.password;
  if (typeof password !== 'string' || password.length === 0) {
    return NextResponse.json(
      { error: 'Password is required.' },
      { status: 400 }
    );
  }

  if (!verifyPassword(password)) {
    return NextResponse.json(
      { error: 'Incorrect password.' },
      { status: 401 }
    );
  }

  const token = createAuthToken();
  if (!token) {
    return NextResponse.json(
      { error: 'SITE_PASSWORD is not configured on the server.' },
      { status: 503 }
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(AUTH_COOKIE_NAME, token, getAuthCookieOptions(request));

  return response;
}
