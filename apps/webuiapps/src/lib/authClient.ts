/**
 * Client helper for OpenBloom's authentication & opt-in multi-user accounts API.
 */

export interface AuthUser {
  username: string;
  role: 'admin' | 'user';
  primary: boolean;
}

export interface AuthStatus {
  configured: boolean;
  authenticated: boolean;
  loopback: boolean;
  address: string;
  multiUser: boolean;
  user: AuthUser | null;
}

export interface AccountEntry {
  username: string;
  role: 'admin' | 'user';
  primary: boolean;
  createdAt: number | null;
}

export interface SharedEndpointConfig {
  shareEndpoint: boolean;
  shareImageGen: boolean;
}

let cachedStatus: AuthStatus | null = null;

export async function fetchAuthStatus(force = false): Promise<AuthStatus | null> {
  if (!force && cachedStatus) return cachedStatus;
  try {
    const res = await fetch('/api/auth/status', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as AuthStatus;
    cachedStatus = data;
    return data;
  } catch {
    return null;
  }
}

export function isAdminStatus(status: AuthStatus | null): boolean {
  // When auth is unreachable (e.g. unit tests) default to admin so desktop works.
  if (!status || !status.user) return true;
  return status.user.primary || status.user.role === 'admin';
}

export async function fetchUsersAndSharing(): Promise<{
  multiUser: boolean;
  users: AccountEntry[];
  sharedConfig: SharedEndpointConfig;
} | null> {
  try {
    const res = await fetch('/api/auth/users', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as {
      multiUser: boolean;
      users: AccountEntry[];
      sharedConfig: SharedEndpointConfig;
    };
  } catch {
    return null;
  }
}

export async function createUserAccount(payload: {
  username: string;
  password: string;
  role?: 'admin' | 'user';
}): Promise<{ ok: boolean; error?: string; users?: AccountEntry[]; multiUser?: boolean }> {
  const res = await fetch('/api/auth/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    users?: AccountEntry[];
    multiUser?: boolean;
  };
  if (!res.ok) return { ok: false, error: data.error || `Failed (${res.status})` };
  cachedStatus = null;
  return { ok: true, users: data.users, multiUser: data.multiUser };
}

export async function deleteUserAccount(
  username: string,
): Promise<{ ok: boolean; error?: string; users?: AccountEntry[]; multiUser?: boolean }> {
  const res = await fetch(`/api/auth/users/${encodeURIComponent(username)}`, {
    method: 'DELETE',
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    users?: AccountEntry[];
    multiUser?: boolean;
  };
  if (!res.ok) return { ok: false, error: data.error || `Failed (${res.status})` };
  cachedStatus = null;
  return { ok: true, users: data.users, multiUser: data.multiUser };
}

export async function updateSharedEndpointConfig(
  patch: Partial<SharedEndpointConfig>,
): Promise<{ ok: boolean; sharedConfig?: SharedEndpointConfig; error?: string }> {
  const res = await fetch('/api/auth/shared-config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    sharedConfig?: SharedEndpointConfig;
    error?: string;
  };
  if (!res.ok) return { ok: false, error: data.error || `Failed (${res.status})` };
  return { ok: true, sharedConfig: data.sharedConfig };
}

/**
 * Clear per-user browser caches on logout so switching accounts in the same
 * browser never shows the previous user's cached HTML apps, characters, or config.
 */
export function clearLocalUserCaches(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('openroom') || k.startsWith('webuiapps-'))) {
        keys.push(k);
      }
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    // storage unavailable
  }
}
