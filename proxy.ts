import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  sanitizeRedirectPath,
  verifyAuthToken,
} from '@/app/lib/auth';

const PUBLIC_API_ROUTES = new Set(['/api/auth/login', '/api/auth/logout']);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (PUBLIC_API_ROUTES.has(pathname)) {
    return NextResponse.next();
  }

  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  const isAuthenticated = verifyAuthToken(token);

  if (pathname === '/login') {
    if (isAuthenticated) {
      const target = sanitizeRedirectPath(request.nextUrl.searchParams.get('next'));
      return NextResponse.redirect(new URL(target, request.url));
    }
    return NextResponse.next();
  }

  if (isAuthenticated) {
    return NextResponse.next();
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    const response = NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401 }
    );
    if (token) {
      response.cookies.delete(AUTH_COOKIE_NAME);
    }
    return response;
  }

  const loginUrl = new URL('/login', request.url);
  const destination = `${pathname}${search}`;
  if (destination && destination !== '/') {
    loginUrl.searchParams.set('next', destination);
  }

  const response = NextResponse.redirect(loginUrl);
  if (token) {
    response.cookies.delete(AUTH_COOKIE_NAME);
  }
  return response;
}

export const config = {
  matcher: [
    '/api/:path*',
    '/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
