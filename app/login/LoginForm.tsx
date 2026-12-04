'use client';

import { useState } from 'react';
import { Lock, Eye, EyeOff, ArrowRight, AlertCircle, Sparkles } from 'lucide-react';

interface LoginFormProps {
  nextPath: string;
  isPasswordConfigured: boolean;
}

export default function LoginForm({
  nextPath,
  isPasswordConfigured,
}: LoginFormProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isPasswordConfigured || isSubmitting) return;

    setError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ password }),
      });

      if (response.ok) {
        window.location.assign(nextPath);
        return;
      }

      const data = await response.json().catch(() => null);
      setError(data?.error || 'Incorrect password. Please try again.');
      setPassword('');
    } catch {
      setError('Unable to verify password. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen w-full flex items-center justify-center bg-linear-to-br from-slate-50 via-blue-50/40 to-purple-50/50 px-4 py-8 text-slate-900">
      <div className="w-full max-w-md">
        <div className="bg-white rounded-2xl shadow-xl border border-slate-200/80 overflow-hidden">
          {/* Header Banner */}
          <div className="px-6 py-6 bg-linear-to-r from-violet-600 via-purple-600 to-fuchsia-600 text-white">
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 bg-white/20 rounded-xl backdrop-blur-sm">
                <Lock className="w-5 h-5 text-white" />
              </div>
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-white/90" />
                <span className="text-sm font-semibold tracking-wide text-white/95">
                  chathtml
                </span>
              </div>
            </div>
            <h1 className="text-xl font-bold tracking-tight">
              Password Required
            </h1>
            <p className="text-sm text-white/85 mt-1">
              Enter the site password to access the editor.
            </p>
          </div>

          {/* Form Body */}
          <div className="p-6">
            {!isPasswordConfigured && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" />
                <div>
                  <p className="font-medium">SITE_PASSWORD is not configured</p>
                  <p className="text-xs text-amber-800 mt-0.5">
                    Add <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">SITE_PASSWORD</code> to your{' '}
                    <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">.env</code> or{' '}
                    <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">.env.local</code> file and restart the server.
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mb-5 flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="site-password"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="site-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter site password"
                    autoComplete="current-password"
                    autoFocus
                    required
                    disabled={!isPasswordConfigured || isSubmitting}
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/20 disabled:bg-slate-50 disabled:text-slate-400 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    disabled={!isPasswordConfigured || isSubmitting}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 rounded-lg transition-colors disabled:opacity-50"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={!isPasswordConfigured || isSubmitting || password.length === 0}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-linear-to-r from-violet-600 via-purple-600 to-fuchsia-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md hover:shadow-lg hover:brightness-105 focus:outline-none focus:ring-2 focus:ring-purple-500/40 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                <span>{isSubmitting ? 'Unlocking...' : 'Unlock'}</span>
                {!isSubmitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>
          </div>
        </div>
      </div>
    </main>
  );
}
