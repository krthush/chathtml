import { NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, isSecureRequest } from '@/app/lib/auth';

export async function POST(request: Request) {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(AUTH_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(request),
    path: '/',
    maxAge: 0,
  });

  return response;
}
