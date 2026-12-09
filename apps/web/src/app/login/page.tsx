'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Hotel, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_PROPERTY_ID, STAFF_ROLES, type StaffRole } from '@hms/domain';
import { useAuthSession } from '@/hooks/useAuthSession';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const ROLE_DESCRIPTIONS: Record<StaffRole, { label: string; hint: string }> = {
  owner: { label: 'Owner', hint: 'Full property & floor-plan setup' },
  admin: { label: 'Admin', hint: 'Operations, roles & floor-plan setup' },
  front_desk: { label: 'Front Desk', hint: 'Bookings, holds, check-in/out & PayMongo' },
  housekeeping: { label: 'Housekeeping', hint: 'Mobile room turnover (/hk)' },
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
    router.replace(role === 'housekeeping' ? '/hk' : '/admin/front-desk');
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
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#FAF9F7] px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-6">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0F4C5C] text-white">
              <Hotel className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-lg font-semibold text-[#111827]">
                Casa Mabini Boutique Hotel
              </h1>
              <p className="text-xs text-[#4B5563]">
                Staff Front-Desk & Housekeeping Portal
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
              <p role="alert" className="text-xs font-medium text-[#991B1B]">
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
            className="rounded-xl border border-[#E5E7EB] bg-white p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[#111827]">
              <ShieldCheck className="h-4 w-4 text-[#0F4C5C]" aria-hidden="true" />
              <h2>Emulator Role Switcher</h2>
            </div>
            <p className="text-xs text-[#4B5563]">
              Local emulator mode active. Sign in instantly with custom staff claims for{' '}
              <span className="font-medium text-[#111827]">{DEFAULT_PROPERTY_ID}</span>.
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              {STAFF_ROLES.map((staffRole) => (
                <Button
                  key={staffRole}
                  variant="secondary"
                  size="md"
                  disabled={switchingRole}
                  onClick={() => void handleEmulatorSwitch(staffRole)}
                  className="h-auto flex-col items-start gap-0.5 py-2.5 text-left"
                >
                  <span className="font-semibold text-[#111827]">
                    {ROLE_DESCRIPTIONS[staffRole].label}
                  </span>
                  <span className="text-[11px] font-normal text-[#4B5563]">
                    {ROLE_DESCRIPTIONS[staffRole].hint}
                  </span>
                </Button>
              ))}
            </div>

            <div className="border-t border-[#E5E7EB] pt-3">
              <Button
                variant="ghost"
                size="sm"
                disabled={seeding || !user}
                onClick={() => void handleSeedDemo()}
                className="w-full"
              >
                {seeding ? 'Seeding Demo Property...' : 'Seed / Refresh Demo Property'}
              </Button>
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}
