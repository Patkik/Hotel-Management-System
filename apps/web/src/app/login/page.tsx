'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Hotel, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import {
  DEFAULT_PROPERTY_ID,
  EMULATOR_DEMO_PASSWORD,
  SEEDED_DEMO_STAFF_ACCOUNTS,
  STAFF_ROLES,
  type StaffRole,
} from '@hms/domain';
import { useAuthSession } from '@/hooks/useAuthSession';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeToggle } from '@/components/ui/ThemeToggle';

const ROLE_DESCRIPTIONS: Record<StaffRole, { label: string; hint: string }> = {
  owner: { label: 'Owner', hint: 'Full property & floor-plan setup' },
  admin: { label: 'Admin', hint: 'Operations, roles & floor-plan setup' },
  front_desk: { label: 'Front Desk', hint: 'Bookings, holds, check-in/out & PayMongo' },
  housekeeping: { label: 'Housekeeping', hint: 'Mobile room turnover (/hk)' },
  fnb: { label: 'Café & F&B', hint: 'Table POS, KDS & Breakfast Roster (/fnb)' },
};

export default function LoginPage() {
  const router = useRouter();
  const {
    user,
    role,
    loading,
    switchingRole,
    emulatorMode,
    signInWithEmail,
    switchEmulatorRole,
  } = useAuthSession();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const redirectedRef = useRef(false);

  useEffect(() => {
    if (loading || switchingRole || !user || !role || redirectedRef.current) return;
    redirectedRef.current = true;
    if (role === 'housekeeping') {
      router.replace('/hk');
    } else if (role === 'fnb') {
      router.replace('/fnb');
    } else {
      router.replace('/admin/front-desk');
    }
  }, [loading, role, router, switchingRole, user]);

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      await signInWithEmail(email, password);
      toast.success('Signed in.');
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmulatorSwitch = async (targetRole: StaffRole) => {
    setFormError(null);
    try {
      await switchEmulatorRole(targetRole, DEFAULT_PROPERTY_ID);
      toast.success(`Switched emulator session to ${ROLE_DESCRIPTIONS[targetRole].label}.`);
    } catch (err) {
      const msg = getErrorMessage(err);
      setFormError(msg);
      toast.error(msg);
    }
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    try {
      const res = await hmsCallables.seedDemoProperty({
        propertyId: DEFAULT_PROPERTY_ID,
      });
      toast.success(
        `Seeded ${res.propertyId} (${res.floorCount} floors, ${res.roomCount} rooms).`,
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSeeding(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-8 text-ink">
      <div className="w-full max-w-md space-y-6">
        <header className="flex items-center justify-between gap-2">
          <Link
            href="/"
            className="text-xs font-semibold text-brand-ink hover:underline"
          >
            ← Casa Mabini Home
          </Link>
          <ThemeToggle />
        </header>

        <div className="rounded-xl border border-border-card bg-surface p-6 shadow-xs">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand text-white">
              <Hotel className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-ink">
                Casa Mabini Boutique Hotel
              </h1>
              <p className="text-xs text-ink-muted">
                Staff Front-Desk &amp; Housekeeping Portal
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleEmailLogin(e)}
            className="mt-6 space-y-4"
          >
            <div>
              <Label htmlFor="login-email">Staff Email</Label>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                placeholder="staff@casamabini.ph"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5"
              />
            </div>

            <div>
              <Label htmlFor="login-password">Password</Label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5"
              />
            </div>

            {formError ? (
              <p role="alert" className="text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5]">
                {formError}
              </p>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={submitting}
              className="w-full"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </Button>
          </form>
        </div>

        {emulatorMode ? (
          <section
            aria-label="Firebase Emulator Role Switcher"
            className="rounded-xl border border-border-card bg-surface p-5 space-y-3 shadow-xs"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <ShieldCheck className="h-4 w-4 text-brand-ink" aria-hidden="true" />
              <h2>Emulator Role Switcher</h2>
            </div>
            <p className="text-xs text-ink-muted">
              Local emulator mode active. Sign in instantly with custom staff claims for{' '}
              <span className="font-medium text-ink">{DEFAULT_PROPERTY_ID}</span>.
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              {STAFF_ROLES.map((staffRole) => (
                <Button
                  key={staffRole}
                  variant="secondary"
                  size="md"
                  disabled={switchingRole}
                  onClick={() => void handleEmulatorSwitch(staffRole)}
                  className="h-auto flex-col items-start gap-0.5 py-2.5 text-left whitespace-normal"
                >
                  <span className="font-semibold text-ink">
                    {ROLE_DESCRIPTIONS[staffRole].label}
                  </span>
                  <span className="text-[11px] font-normal text-ink-muted">
                    {ROLE_DESCRIPTIONS[staffRole].hint}
                  </span>
                </Button>
              ))}
            </div>

            <div className="border-t border-border-divider pt-3 space-y-2.5">
              <Button
                variant="ghost"
                size="sm"
                disabled={seeding || !user}
                onClick={() => void handleSeedDemo()}
                className="w-full"
              >
                {seeding ? 'Seeding Demo Property...' : 'Seed / Refresh Demo Property & Accounts'}
              </Button>

              <details className="rounded-lg border border-border-divider bg-surface-subtle p-3 text-xs">
                <summary className="cursor-pointer font-semibold text-ink">
                  Seeded Staff Accounts (Email / Password)
                </summary>
                <p className="mt-1.5 text-[11px] text-ink-muted">
                  Password for all emulator demo accounts:{' '}
                  <code className="rounded bg-surface px-1.5 py-0.5 font-semibold text-ink">
                    {EMULATOR_DEMO_PASSWORD}
                  </code>
                </p>
                <ul className="mt-2 space-y-1.5">
                  {SEEDED_DEMO_STAFF_ACCOUNTS.map((acct) => (
                    <li
                      key={acct.uid}
                      className="flex items-center justify-between gap-2 rounded border border-border-card bg-surface px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">{acct.displayName}</p>
                        <p className="truncate text-[11px] text-ink-muted">{acct.email}</p>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setEmail(acct.email);
                          setPassword(EMULATOR_DEMO_PASSWORD);
                        }}
                      >
                        Fill
                      </Button>
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          </section>
        ) : null}

        <div className="text-center text-xs text-ink-muted">
          <p className="mb-2">Looking to book a stay?</p>
          <Link
            href="/book"
            className="inline-flex h-10 items-center justify-center rounded-md border border-border-strong bg-surface-subtle px-4 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,box-shadow,transform] hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
          >
            Open Guest Storefront
          </Link>
        </div>
      </div>
    </main>
  );
}
