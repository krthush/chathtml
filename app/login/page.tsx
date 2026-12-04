import type { Metadata } from 'next';
import { getSitePassword, sanitizeRedirectPath } from '@/app/lib/auth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Unlock - chathtml',
};

interface LoginPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const nextPath = sanitizeRedirectPath(rawNext);
  const isPasswordConfigured = Boolean(getSitePassword());

  return (
    <LoginForm
      nextPath={nextPath}
      isPasswordConfigured={isPasswordConfigured}
    />
  );
}
