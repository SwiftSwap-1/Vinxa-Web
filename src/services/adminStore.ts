import {
  type PlatformUserRecord,
  type SubAdminRecord,
  type AuditLogEntry,
  type SubAdminPermission,
  SUPER_ADMIN_EMAILS,
} from "../types/admin";
import { auth } from "../lib/firebase";
import { isStaticBackendHost, isStaticHostResponse, markStaticBackendHost } from "../utils/httpUtils";

const USERS_STORAGE_KEY = "vinxa_platform_users";
const AUDIT_LOGS_STORAGE_KEY = "vinxa_admin_audit_logs";
const SUBADMINS_STORAGE_KEY = "vinxa_admin_subadmins";

export const TOKENS_PER_MESSAGE = 10;

const LEGACY_SEED_USER_IDS = new Set([
  "user-super-1",
  "user-super-2",
  "user-3",
  "user-4",
]);
const LEGACY_SEED_LOG_IDS = new Set(["log-seed-1"]);
const LEGACY_SEED_SUBADMIN_IDS = new Set(["sub-seed-1"]);

// Helper to notify other components/tabs
function emitAdminStorageEvent(key: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("vinxa_admin_sync", { detail: { key } }));
  }
}

function saveAuditLogsCache(logs: AuditLogEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(AUDIT_LOGS_STORAGE_KEY, JSON.stringify(logs));
    emitAdminStorageEvent(AUDIT_LOGS_STORAGE_KEY);
  } catch {}
}

export function getPlatformUsers(): PlatformUserRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter(
      (u) => u && typeof u.uid === "string" && !LEGACY_SEED_USER_IDS.has(u.uid)
    );
    if (cleaned.length !== parsed.length) {
      localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return [];
  }
}

export function savePlatformUsers(users: PlatformUserRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users));
    emitAdminStorageEvent(USERS_STORAGE_KEY);
  } catch {}
}

export function syncCurrentSignedInUser(
  currentUser: { email?: string | null; displayName?: string | null; username?: string | null; uid?: string | null },
  meetingsCount = 0
): PlatformUserRecord {
  const email = (currentUser.email || "user@vinxa.ai").toLowerCase().trim();
  const uid = currentUser.uid || `user-${email}`;
  const username =
    currentUser.displayName || currentUser.username || email.split("@")[0] || "User";

  const all = getPlatformUsers();
  const existingIdx = all.findIndex(
    (u) => u.email.toLowerCase() === email || u.uid === uid
  );

  const isSuper = SUPER_ADMIN_EMAILS.includes(email);
  const defaultLimit = isSuper ? 100000 : 200;

  if (existingIdx >= 0) {
    const updated = {
      ...all[existingIdx],
      username: username || all[existingIdx].username,
      lastLoginAt: "Just now",
      meetingsCount: Math.max(all[existingIdx].meetingsCount, meetingsCount),
    };
    all[existingIdx] = updated;
    savePlatformUsers(all);
    return updated;
  }

  const newRecord: PlatformUserRecord = {
    uid,
    email,
    username,
    createdAt: new Date().toISOString().split("T")[0],
    lastLoginAt: "Just now",
    meetingsCount,
    storageUsedBytes: 0,
    isBanned: false,
    aiTokenLimitDaily: defaultLimit,
    aiTokensUsedToday: 0,
  };

  const nextList = [newRecord, ...all];
  savePlatformUsers(nextList);
  return newRecord;
}

export function getAuditLogs(): AuditLogEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(AUDIT_LOGS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter(
      (entry) => entry && typeof entry.id === "string" && !LEGACY_SEED_LOG_IDS.has(entry.id)
    );
    if (cleaned.length !== parsed.length) {
      localStorage.setItem(AUDIT_LOGS_STORAGE_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return [];
  }
}

export function addAuditLog(
  entry: Omit<AuditLogEntry, "id" | "timestamp">
): AuditLogEntry {
  const newLog: AuditLogEntry = {
    ...entry,
    id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  };
  const current = getAuditLogs();
  const updated = [newLog, ...current].slice(0, 300); // Keep last 300 logs
  saveAuditLogsCache(updated);
  return newLog;
}

export function clearAuditLogs(): void {
  saveAuditLogsCache([]);
}

export function getSubAdmins(): SubAdminRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SUBADMINS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter(
      (sub) => sub && typeof sub.id === "string" && !LEGACY_SEED_SUBADMIN_IDS.has(sub.id)
    );
    if (cleaned.length !== parsed.length) {
      localStorage.setItem(SUBADMINS_STORAGE_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return [];
  }
}

export function saveSubAdmins(subAdmins: SubAdminRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SUBADMINS_STORAGE_KEY, JSON.stringify(subAdmins));
    emitAdminStorageEvent(SUBADMINS_STORAGE_KEY);
  } catch {}
}

export function checkUserIsAdmin(email?: string | null): {
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isSubAdmin: boolean;
  subAdminRecord?: SubAdminRecord;
  permissions: SubAdminPermission[];
} {
  if (!email) {
    return {
      isAdmin: false,
      isSuperAdmin: false,
      isSubAdmin: false,
      permissions: [],
    };
  }
  const clean = email.toLowerCase().trim();
  if (SUPER_ADMIN_EMAILS.includes(clean)) {
    return {
      isAdmin: true,
      isSuperAdmin: true,
      isSubAdmin: false,
      permissions: [
        "view_users",
        "ban_users",
        "delete_data",
        "manage_ai_limits",
        "send_mails",
        "view_audit_logs",
      ],
    };
  }
  const subAdmins = getSubAdmins();
  const found = subAdmins.find(
    (s) => s.email.toLowerCase().trim() === clean && s.status === "active"
  );
  if (found) {
    return {
      isAdmin: true,
      isSuperAdmin: false,
      isSubAdmin: true,
      subAdminRecord: found,
      permissions: found.permissions || [],
    };
  }
  return {
    isAdmin: false,
    isSuperAdmin: false,
    isSubAdmin: false,
    permissions: [],
  };
}

export function checkUserBanned(emailOrUid?: string | null): boolean {
  if (!emailOrUid) return false;
  const clean = emailOrUid.toLowerCase().trim();
  const users = getPlatformUsers();
  const found = users.find(
    (u) => u.email.toLowerCase() === clean || u.uid === clean
  );
  return Boolean(found?.isBanned);
}

export function getUserAiUsage(emailOrUid?: string | null): {
  used: number;
  limit: number;
  isBanned: boolean;
  username: string;
} {
  if (!emailOrUid) {
    return { used: 0, limit: 200, isBanned: false, username: "Guest" };
  }
  const clean = emailOrUid.toLowerCase().trim();
  const users = getPlatformUsers();
  const found = users.find(
    (u) => u.email.toLowerCase() === clean || u.uid === clean
  );
  if (!found) {
    return { used: 0, limit: 200, isBanned: false, username: clean.split("@")[0] };
  }
  return {
    used: found.aiTokensUsedToday,
    limit: found.aiTokenLimitDaily,
    isBanned: found.isBanned,
    username: found.username,
  };
}

export function consumeUserTokens(
  emailOrUid: string | null | undefined,
  tokens: number = TOKENS_PER_MESSAGE
): {
  allowed: boolean;
  remaining: number;
  used: number;
  limit: number;
  error?: string;
} {
  if (!emailOrUid) {
    return { allowed: true, remaining: 100, used: 0, limit: 100 };
  }
  const clean = emailOrUid.toLowerCase().trim();
  const users = getPlatformUsers();
  const idx = users.findIndex(
    (u) => u.email.toLowerCase() === clean || u.uid === clean
  );

  if (idx === -1) {
    return { allowed: true, remaining: 100, used: tokens, limit: 100 };
  }

  const user = users[idx];
  if (user.isBanned) {
    return {
      allowed: false,
      remaining: 0,
      used: user.aiTokensUsedToday,
      limit: user.aiTokenLimitDaily,
      error: "Your account is currently suspended. AI assistant access is disabled.",
    };
  }

  if (user.aiTokensUsedToday + tokens > user.aiTokenLimitDaily) {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    const diffMs = tomorrow.getTime() - now.getTime();
    const hoursLeft = Math.floor(diffMs / (1000 * 60 * 60));
    const minsLeft = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

    return {
      allowed: false,
      remaining: Math.max(0, user.aiTokenLimitDaily - user.aiTokensUsedToday),
      used: user.aiTokensUsedToday,
      limit: user.aiTokenLimitDaily,
      error: `Daily limit reached (${user.aiTokensUsedToday}/${user.aiTokenLimitDaily} tokens). Resets at 00:00 UTC (~${hoursLeft}h ${minsLeft}m remaining).`,
    };
  }

  const nextUsed = user.aiTokensUsedToday + tokens;
  users[idx] = { ...user, aiTokensUsedToday: nextUsed };
  savePlatformUsers(users);

  return {
    allowed: true,
    remaining: Math.max(0, user.aiTokenLimitDaily - nextUsed),
    used: nextUsed,
    limit: user.aiTokenLimitDaily,
  };
}

export function setUserBanStatus(
  uid: string,
  isBanned: boolean,
  adminEmail: string
): PlatformUserRecord | null {
  const users = getPlatformUsers();
  const idx = users.findIndex((u) => u.uid === uid || u.email === uid);
  if (idx === -1) return null;

  const user = users[idx];
  const updated = { ...user, isBanned };
  users[idx] = updated;
  savePlatformUsers(users);

  addAuditLog({
    adminEmail,
    action: isBanned ? "USER_BANNED" : "USER_UNBANNED",
    targetUser: user.email,
    details: `User ${user.email} (${user.username}) ${isBanned ? "suspended from platform" : "ban lifted and access restored"}.`,
  });

  return updated;
}

export function deletePlatformUser(
  uid: string,
  adminEmail: string
): { success: boolean; deletedEmail?: string } {
  const users = getPlatformUsers();
  const found = users.find((u) => u.uid === uid || u.email === uid);
  if (!found) return { success: false };

  const remaining = users.filter((u) => u.uid !== uid && u.email !== uid);
  savePlatformUsers(remaining);

  addAuditLog({
    adminEmail,
    action: "USER_DELETED",
    targetUser: found.email,
    details: `User account ${found.email} (${found.username}) and associated platform records permanently deleted.`,
  });

  return { success: true, deletedEmail: found.email };
}

export function updateUserAiTokenLimit(
  uid: string,
  newLimit: number,
  adminEmail: string
): PlatformUserRecord | null {
  const users = getPlatformUsers();
  const idx = users.findIndex((u) => u.uid === uid || u.email === uid);
  if (idx === -1) return null;

  const user = users[idx];
  const updated = { ...user, aiTokenLimitDaily: newLimit };
  users[idx] = updated;
  savePlatformUsers(users);

  addAuditLog({
    adminEmail,
    action: "AI_LIMIT_MODIFIED",
    targetUser: user.email,
    details: `Daily token limit for ${user.email} updated from ${user.aiTokenLimitDaily} to ${newLimit} tokens.`,
  });

  return updated;
}

export function resetUserAiTokensUsed(
  uid: string,
  adminEmail: string
): PlatformUserRecord | null {
  const users = getPlatformUsers();
  const idx = users.findIndex((u) => u.uid === uid || u.email === uid);
  if (idx === -1) return null;

  const user = users[idx];
  const updated = { ...user, aiTokensUsedToday: 0 };
  users[idx] = updated;
  savePlatformUsers(users);

  addAuditLog({
    adminEmail,
    action: "AI_TOKENS_RESET",
    targetUser: user.email,
    details: `Reset daily AI tokens used to 0 for ${user.email}.`,
  });

  return updated;
}

export function updateAllUsersAiTokenLimit(
  newLimit: number,
  adminEmail: string
): PlatformUserRecord[] {
  const users = getPlatformUsers();
  const updated = users.map((u) => ({
    ...u,
    aiTokenLimitDaily: newLimit,
  }));
  savePlatformUsers(updated);

  addAuditLog({
    adminEmail,
    action: "AI_LIMIT_BULK_MODIFIED",
    targetUser: "ALL_USERS",
    details: `Updated daily AI token limit for all system users to ${newLimit} tokens.`,
  });

  return updated;
}

// --- Server-Synced Admin Store Helpers (Cross-Session Sub-Admin & Moderation Sync) ---

async function callAdminApi<T>(
  path: string,
  method: "GET" | "POST" | "DELETE",
  body?: unknown
): Promise<T | null> {
  if (!auth?.currentUser || isStaticBackendHost()) return null;
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const raw = await res.text();
    if (res.status === 405 || isStaticHostResponse(res.status, raw)) {
      markStaticBackendHost();
      return null;
    }
    if (!res.ok) {
      let msg = `Admin request failed (${res.status})`;
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.error) msg = parsed.error;
      } catch {}
      throw new Error(msg);
    }
    return raw ? (JSON.parse(raw) as T) : null;
  } catch (err) {
    if (err instanceof TypeError || /failed to fetch/i.test(String((err as any)?.message || ""))) {
      return null;
    }
    throw err;
  }
}

export interface ServerAdminBootstrapResponse {
  self: PlatformUserRecord;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isSubAdmin: boolean;
  subAdminRecord?: SubAdminRecord;
  permissions: SubAdminPermission[];
  users?: PlatformUserRecord[];
  subAdmins?: SubAdminRecord[];
  auditLogs?: AuditLogEntry[];
}

export async function bootstrapAdminFromServer(
  currentUser: {
    email?: string | null;
    displayName?: string | null;
    username?: string | null;
    uid?: string | null;
  },
  meetingsCount = 0
): Promise<ServerAdminBootstrapResponse | null> {
  const emailLower = String(currentUser.email || "").toLowerCase().trim();
  if (!emailLower) return null;

  const username =
    currentUser.displayName || currentUser.username || emailLower.split("@")[0] || "User";

  try {
    const data = await callAdminApi<ServerAdminBootstrapResponse>(
      "/api/admin/bootstrap",
      "POST",
      { username, meetingsCount }
    );
    if (!data) return null;

    if (data.isAdmin) {
      if (Array.isArray(data.subAdmins)) {
        saveSubAdmins(data.subAdmins);
      }
      if (Array.isArray(data.users)) {
        savePlatformUsers(data.users);
      }
      if (Array.isArray(data.auditLogs)) {
        saveAuditLogsCache(data.auditLogs);
      }
    } else {
      // Ensure revoked sub-admin status is reflected cleanly and sync self record
      const existingSubs = getSubAdmins().filter(
        (s) => s.email.toLowerCase().trim() !== emailLower
      );
      if (existingSubs.length !== getSubAdmins().length) {
        saveSubAdmins(existingSubs);
      }
      if (data.self) {
        const currentUsers = getPlatformUsers();
        const others = currentUsers.filter(
          (u) => u.email.toLowerCase() !== emailLower && u.uid !== data.self.uid
        );
        savePlatformUsers([data.self, ...others]);
      }
    }

    if (data.isSubAdmin && data.subAdminRecord) {
      const currentSubs = getSubAdmins();
      if (!currentSubs.some((s) => s.email.toLowerCase().trim() === emailLower)) {
        saveSubAdmins([data.subAdminRecord, ...currentSubs]);
      }
    }

    return data;
  } catch {
    return null;
  }
}

export async function appointSubAdminApi(
  adminEmail: string,
  payload: { email: string; name: string; permissions: SubAdminPermission[] }
): Promise<SubAdminRecord[]> {
  const remote = await callAdminApi<{
    subAdmins?: SubAdminRecord[];
    users?: PlatformUserRecord[];
    auditLogs?: AuditLogEntry[];
  }>("/api/admin/subadmins", "POST", payload);

  if (remote?.subAdmins) {
    saveSubAdmins(remote.subAdmins);
    if (Array.isArray(remote.users)) savePlatformUsers(remote.users);
    if (Array.isArray(remote.auditLogs)) saveAuditLogsCache(remote.auditLogs);
    return remote.subAdmins;
  }

  const cleanEmail = payload.email.trim().toLowerCase();
  const current = getSubAdmins();
  const existingIdx = current.findIndex(
    (s) => s.email.toLowerCase().trim() === cleanEmail
  );
  const newSub: SubAdminRecord = {
    id: existingIdx >= 0 ? current[existingIdx].id : `sub-${Date.now()}`,
    email: cleanEmail,
    name: payload.name.trim(),
    appointedBy: adminEmail,
    appointedAt: new Date().toISOString().split("T")[0],
    permissions: payload.permissions,
    status: "active",
  };
  const nextList =
    existingIdx >= 0
      ? current.map((s, i) => (i === existingIdx ? newSub : s))
      : [newSub, ...current];
  saveSubAdmins(nextList);
  addAuditLog({
    adminEmail,
    action: "SUBADMIN_PROMOTED",
    targetUser: newSub.email,
    details: `Promoted ${newSub.email} (${newSub.name}) to Sub-Admin with permissions: ${payload.permissions.join(
      ", "
    )}.`,
  });
  return nextList;
}

export async function revokeSubAdminApi(
  adminEmail: string,
  sub: SubAdminRecord
): Promise<SubAdminRecord[]> {
  const remote = await callAdminApi<{
    subAdmins?: SubAdminRecord[];
    users?: PlatformUserRecord[];
    auditLogs?: AuditLogEntry[];
  }>(`/api/admin/subadmins/${encodeURIComponent(sub.id)}`, "DELETE");

  if (remote?.subAdmins) {
    saveSubAdmins(remote.subAdmins);
    if (Array.isArray(remote.users)) savePlatformUsers(remote.users);
    if (Array.isArray(remote.auditLogs)) saveAuditLogsCache(remote.auditLogs);
    return remote.subAdmins;
  }

  const nextList = getSubAdmins().filter((s) => s.id !== sub.id);
  saveSubAdmins(nextList);
  addAuditLog({
    adminEmail,
    action: "SUBADMIN_REVOKED",
    targetUser: sub.email,
    details: `Revoked sub-admin privileges for ${sub.email} (${sub.name}).`,
  });
  return nextList;
}

export async function setUserBanStatusApi(
  uid: string,
  isBanned: boolean,
  adminEmail: string
): Promise<PlatformUserRecord | null> {
  const remote = await callAdminApi<{
    user?: PlatformUserRecord;
    users?: PlatformUserRecord[];
    auditLogs?: AuditLogEntry[];
  }>(`/api/admin/users/${encodeURIComponent(uid)}/ban`, "POST", { isBanned });

  if (remote?.users) {
    savePlatformUsers(remote.users);
    if (Array.isArray(remote.auditLogs)) saveAuditLogsCache(remote.auditLogs);
    return remote.user || null;
  }
  return setUserBanStatus(uid, isBanned, adminEmail);
}

export async function deletePlatformUserApi(
  uid: string,
  adminEmail: string
): Promise<{ success: boolean; deletedEmail?: string }> {
  const remote = await callAdminApi<{
    success?: boolean;
    deletedEmail?: string;
    users?: PlatformUserRecord[];
    auditLogs?: AuditLogEntry[];
  }>(`/api/admin/users/${encodeURIComponent(uid)}`, "DELETE");

  if (remote?.users) {
    savePlatformUsers(remote.users);
    if (Array.isArray(remote.auditLogs)) saveAuditLogsCache(remote.auditLogs);
    return { success: Boolean(remote.success), deletedEmail: remote.deletedEmail };
  }
  return deletePlatformUser(uid, adminEmail);
}

export async function updateUserAiTokenLimitApi(
  uid: string,
  newLimit: number,
  adminEmail: string
): Promise<PlatformUserRecord | null> {
  const remote = await callAdminApi<{
    user?: PlatformUserRecord;
    users?: PlatformUserRecord[];
    auditLogs?: AuditLogEntry[];
  }>(`/api/admin/users/${encodeURIComponent(uid)}/ai-limit`, "POST", { newLimit });

  if (remote?.users) {
    savePlatformUsers(remote.users);
    if (Array.isArray(remote.auditLogs)) saveAuditLogsCache(remote.auditLogs);
    return remote.user || null;
  }
  return updateUserAiTokenLimit(uid, newLimit, adminEmail);
}

export async function resetUserAiTokensUsedApi(
  uid: string,
  adminEmail: string
): Promise<PlatformUserRecord | null> {
  const remote = await callAdminApi<{
    user?: PlatformUserRecord;
    users?: PlatformUserRecord[];
    auditLogs?: AuditLogEntry[];
  }>(`/api/admin/users/${encodeURIComponent(uid)}/reset-tokens`, "POST");

  if (remote?.users) {
    savePlatformUsers(remote.users);
    if (Array.isArray(remote.auditLogs)) saveAuditLogsCache(remote.auditLogs);
    return remote.user || null;
  }
  return resetUserAiTokensUsed(uid, adminEmail);
}

export async function updateAllUsersAiTokenLimitApi(
  newLimit: number,
  adminEmail: string
): Promise<PlatformUserRecord[]> {
  const remote = await callAdminApi<{
    users?: PlatformUserRecord[];
    auditLogs?: AuditLogEntry[];
  }>("/api/admin/ai-limits/bulk", "POST", { newLimit });

  if (remote?.users) {
    savePlatformUsers(remote.users);
    if (Array.isArray(remote.auditLogs)) saveAuditLogsCache(remote.auditLogs);
    return remote.users;
  }
  return updateAllUsersAiTokenLimit(newLimit, adminEmail);
}

export async function addAuditLogApi(
  entry: Omit<AuditLogEntry, "id" | "timestamp">
): Promise<AuditLogEntry> {
  const remote = await callAdminApi<{
    log?: AuditLogEntry;
    auditLogs?: AuditLogEntry[];
  }>("/api/admin/audit-logs", "POST", entry);

  if (remote?.auditLogs) {
    saveAuditLogsCache(remote.auditLogs);
    if (remote.log) return remote.log;
  }
  return addAuditLog(entry);
}

export async function clearAuditLogsApi(): Promise<void> {
  const remote = await callAdminApi<{ auditLogs?: AuditLogEntry[] }>(
    "/api/admin/audit-logs",
    "DELETE"
  );
  if (remote) {
    saveAuditLogsCache(remote.auditLogs || []);
    return;
  }
  clearAuditLogs();
}

