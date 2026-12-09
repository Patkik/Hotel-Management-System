export interface SavedGuestProfile {
  fullName: string;
  email: string;
  phone: string;
}

export const GUEST_PROFILE_STORAGE_KEY = 'hms_guest_profile_v1';

export const DEMO_GUEST_PROFILE: SavedGuestProfile = {
  fullName: 'Clara Recto',
  email: 'clara.recto@example.ph',
  phone: '+639178201938',
};

export function loadSavedGuestProfile(): SavedGuestProfile | null {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(GUEST_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedGuestProfile>;
    if (
      typeof parsed?.fullName === 'string' &&
      typeof parsed?.email === 'string' &&
      typeof parsed?.phone === 'string'
    ) {
      const fullName = parsed.fullName.trim();
      const email = parsed.email.trim();
      const phone = parsed.phone.trim();
      if (fullName || email || phone) {
        return { fullName, email, phone };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function saveGuestProfile(profile: SavedGuestProfile): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(
      GUEST_PROFILE_STORAGE_KEY,
      JSON.stringify({
        fullName: profile.fullName.trim(),
        email: profile.email.trim(),
        phone: profile.phone.trim(),
      }),
    );
  } catch {
    // ignore quota / private mode failures
  }
}

export function clearSavedGuestProfile(): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.removeItem(GUEST_PROFILE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
