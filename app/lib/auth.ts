import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const AUTH_COOKIE_NAME = 'site_auth';
export const AUTH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

const TOKEN_VERSION = 'v1';
const SIGNING_DOMAIN = 'chathtml-site-auth';

export function getSitePassword(): string | null {
  const password = process.env.SITE_PASSWORD;
  if (typeof password !== 'string' || password.length === 0) {
    return null;
  }
  return password;
}

export function verifyPassword(candidate: string): boolean {
  const expected = getSitePassword();
  if (!expected) {
    return false;
  }

  // Hash both values with a per-call random key so both digests are 32 bytes
  // and comparison is constant-time without leaking password length.
  const compareKey = randomBytes(32);
  const candidateDigest = createHmac('sha256', compareKey).update(candidate).digest();
  const expectedDigest = createHmac('sha256', compareKey).update(expected).digest();

  return timingSafeEqual(candidateDigest, expectedDigest);
}

function signPayload(payload: string, password: string): string {
  return createHmac('sha256', password)
    .update(`${SIGNING_DOMAIN}:${payload}`)
    .digest('base64url');
}

export function createAuthToken(): string | null {
  const password = getSitePassword();
  if (!password) {
    return null;
  }

  const expiresAt = Math.floor(Date.now() / 1000) + AUTH_COOKIE_MAX_AGE_SECONDS;
  const payload = `${TOKEN_VERSION}.${expiresAt}`;
  const signature = signPayload(payload, password);

  return `${payload}.${signature}`;
}

export function verifyAuthToken(token: string | undefined | null): boolean {
  const password = getSitePassword();
  if (!password || !token) {
    return false;
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return false;
  }

  const [version, expiresAtStr, providedSignature] = parts;
  if (version !== TOKEN_VERSION || !/^\d+$/.test(expiresAtStr)) {
    return false;
  }

  const expiresAt = Number(expiresAtStr);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowSeconds) {
    return false;
  }

  const expectedSignature = signPayload(`${version}.${expiresAtStr}`, password);
  const providedBuffer = Buffer.from(providedSignature, 'utf8');
  const expectedBuffer = Buffer.from(expectedSignature, 'utf8');

  if (providedBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(providedBuffer, expectedBuffer);
}

export function sanitizeRedirectPath(nextPath: string | null | undefined): string {
  if (
    !nextPath ||
    !nextPath.startsWith('/') ||
    nextPath.startsWith('//') ||
    nextPath.startsWith('/\\')
  ) {
    return '/';
  }

  if (
    nextPath === '/login' ||
    nextPath.startsWith('/login?') ||
    nextPath.startsWith('/login/')
  ) {
    return '/';
  }

  return nextPath;
}

export function isSecureRequest(request: Request): boolean {
  const forwardedProto = request.headers.get('x-forwarded-proto');
  if (forwardedProto) {
    return forwardedProto.split(',')[0].trim() === 'https';
  }

  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return process.env.NODE_ENV === 'production';
  }
}

export function getAuthCookieOptions(request: Request) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: isSecureRequest(request),
    path: '/',
    maxAge: AUTH_COOKIE_MAX_AGE_SECONDS,
  };
}
