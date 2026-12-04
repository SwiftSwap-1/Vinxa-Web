import {
  type PlatformUserRecord,
  type SubAdminRecord,
  type AuditLogEntry,
  type SubAdminPermission,
  SUPER_ADMIN_EMAILS,
} from "../types/admin";

const USERS_STORAGE_KEY = "vinxa_platform_users";
const AUDIT_LOGS_STORAGE_KEY = "vinxa_admin_audit_logs";
const SUBADMINS_STORAGE_KEY = "vinxa_admin_subadmins";
const GLOBAL_AI_SETTINGS_KEY = "vinxa_global_ai_settings";

export const TOKENS_PER_MESSAGE = 10;

const DEFAULT_USERS: PlatformUserRecord[] = [
  {
    uid: "user-super-1",
    email: "ayushgupt640@gmail.com",
    username: "Ayush Gupta (Super Admin)",
    createdAt: "2026-11-01",
    lastLoginAt: "Just now",
    meetingsCount: 28,
    storageUsedBytes: 18400000,
    isBanned: false,
    aiTokenLimitDaily: 100000,
    aiTokensUsedToday: 4200,
  },
  {
    uid: "user-super-2",
    email: "untitledworld9@gmail.com",
    username: "Untitled World (Super Admin)",
    createdAt: "2026-11-05",
    lastLoginAt: "5 mins ago",
    meetingsCount: 22,
    storageUsedBytes: 14200000,
    isBanned: false,
    aiTokenLimitDaily: 100000,
    aiTokensUsedToday: 1850,
  },
  {
    uid: "user-3",
    email: "assetswapr@gmail.com",
    username: "Asset Swap User",
    createdAt: "2026-11-20",
    lastLoginAt: "15 mins ago",
    meetingsCount: 11,
    storageUsedBytes: 6200000,
    isBanned: false,
    aiTokenLimitDaily: 200,
    aiTokensUsedToday: 40,
  },
  {
    uid: "user-4",
    email: "teststudent@vinxa.ai",
    username: "Rahul Sharma",
    createdAt: "2026-12-01",
    lastLoginAt: "2 hours ago",
    meetingsCount: 4,
    storageUsedBytes: 1900000,
    isBanned: false,
    aiTokenLimitDaily: 100,
    aiTokensUsedToday: 30,
  },
];

const DEFAULT_AUDIT_LOGS: AuditLogEntry[] = [
  {
    id: "log-seed-1",
    adminEmail: "ayushgupt640@gmail.com",
    action: "ADMIN_INITIALIZATION",
    targetUser: "system",
    details: "Vinxa Super Admin security subsystem initialized with active activity tracking.",
    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  },
];

const DEFAULT_SUBADMINS: SubAdminRecord[] = [
  {
    id: "sub-seed-1",
    email: "moderator@vinxa.ai",
    name: "Alex Moderator",
    appointedBy: "ayushgupt640@gmail.com",
    appointedAt: "2026-12-01",
    permissions: ["view_users", "send_mails", "view_audit_logs"],
    status: "active",
  },
];

// Helper to notify other components/tabs
function emitAdminStorageEvent(key: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("vinxa_admin_sync", { detail: { key } }));
  }
}

export function getPlatformUsers(): PlatformUserRecord[] {
  if (typeof window === "undefined") return DEFAULT_USERS;
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(DEFAULT_USERS));
      return DEFAULT_USERS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_USERS;
  } catch {
    return DEFAULT_USERS;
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
  currentUser: { email?: string | null; displayName?: string | null; uid?: string | null },
  meetingsCount = 0
): PlatformUserRecord {
  const email = (currentUser.email || "user@vinxa.ai").toLowerCase().trim();
  const uid = currentUser.uid || `user-${email}`;
  const username = currentUser.displayName || email.split("@")[0] || "User";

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
    storageUsedBytes: 1024 * 1024,
    isBanned: false,
    aiTokenLimitDaily: defaultLimit,
    aiTokensUsedToday: 0,
  };

  const nextList = [newRecord, ...all];
  savePlatformUsers(nextList);
  return newRecord;
}

export function getAuditLogs(): AuditLogEntry[] {
  if (typeof window === "undefined") return DEFAULT_AUDIT_LOGS;
  try {
    const raw = localStorage.getItem(AUDIT_LOGS_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(AUDIT_LOGS_STORAGE_KEY, JSON.stringify(DEFAULT_AUDIT_LOGS));
      return DEFAULT_AUDIT_LOGS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : DEFAULT_AUDIT_LOGS;
  } catch {
    return DEFAULT_AUDIT_LOGS;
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
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(AUDIT_LOGS_STORAGE_KEY, JSON.stringify(updated));
      emitAdminStorageEvent(AUDIT_LOGS_STORAGE_KEY);
    } catch {}
  }
  return newLog;
}

export function clearAuditLogs(): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(AUDIT_LOGS_STORAGE_KEY, JSON.stringify([]));
  emitAdminStorageEvent(AUDIT_LOGS_STORAGE_KEY);
}

export function getSubAdmins(): SubAdminRecord[] {
  if (typeof window === "undefined") return DEFAULT_SUBADMINS;
  try {
    const raw = localStorage.getItem(SUBADMINS_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(SUBADMINS_STORAGE_KEY, JSON.stringify(DEFAULT_SUBADMINS));
      return DEFAULT_SUBADMINS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : DEFAULT_SUBADMINS;
  } catch {
    return DEFAULT_SUBADMINS;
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
