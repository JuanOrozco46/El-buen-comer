/**
 * Utilities for hidden/protected Super Admin accounts.
 * Hidden super admins can log in normally with full ADMIN permissions,
 * but do not appear in user/profile listings and cannot be deleted or modified by other admins.
 */

const DEFAULT_HIDDEN_USERNAMES = ["superadmin"];

export function getHiddenSuperAdminUsernames(): string[] {
  const fromEnv = (process.env.HIDDEN_SUPERADMIN_USERNAMES || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  return Array.from(new Set([...DEFAULT_HIDDEN_USERNAMES, ...fromEnv]));
}

export function isHiddenSuperAdmin(userName: string | null | undefined): boolean {
  if (!userName) return false;
  return getHiddenSuperAdminUsernames().includes(userName.trim().toLowerCase());
}
