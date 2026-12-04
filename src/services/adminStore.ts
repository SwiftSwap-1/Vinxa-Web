import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import {
  type AuditLogEntry,
  type PlatformUserRecord,
  type SubAdminPermission,
  type SubAdminRecord,
  SUPER_ADMIN_EMAILS,
  type SystemAiConfig,
  type UserLiveQuotaState,
} from "../types/admin";

const USERS_STORAGE_KEY = "vinxa_platform_users";
const AUDIT_LOGS_STORAGE_KEY = "vinxa_admin_audit_logs";
const SUBADMINS_STORAGE_KEY = "vinxa_admin_subadmins";
const SYSTEM_AI_CONFIG_STORAGE_KEY = "vinxa_admin_system_ai_config";

export const TOKENS_PER_MESSAGE = 10;
export const SUPER_ADMIN_DEFAULT_DAILY_LIMIT = 100000;
export const STANDARD_USER_DEFAULT_DAILY_LIMIT = 200;

const LEGACY_SEED_USER_IDS = new Set([
  "user-super-1",
  "user-super-2",
  "user-3",
  "user-4",
]);
const LEGACY_SEED_LOG_IDS = new Set(["log-seed-1"]);
const LEGACY_SEED_SUBADMIN_IDS = new Set(["sub-seed-1"]);

export function getTodayDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function getDefaultDailyLimitForEmail(email?: string | null): number {
  const clean = String(email || "").toLowerCase().trim();
  return SUPER_ADMIN_EMAILS.includes(clean)
    ? SUPER_ADMIN_DEFAULT_DAILY_LIMIT
    : STANDARD_USER_DEFAULT_DAILY_LIMIT;
}

function emitAdminStorageEvent(key: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("vinxa_admin_sync", { detail: { key } }));
  }
}

function formatFirestoreDateValue(raw: unknown): string {
  if (!raw) return "";
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed) && trimmed.includes("T")) {
      return new Date(parsed).toLocaleString();
    }
    return trimmed;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return new Date(raw).toLocaleString();
  }
  if (
    typeof raw === "object" &&
    raw !== null &&
    typeof (raw as { toDate?: () => Date }).toDate === "function"
  ) {
    return (raw as { toDate: () => Date }).toDate().toLocaleString();
  }
  return "";
}

function extractMillisFromField(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (
    typeof raw === "object" &&
    raw !== null &&
    typeof (raw as { toMillis?: () => number }).toMillis === "function"
  ) {
    return (raw as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export function getSystemAiConfig(): SystemAiConfig {
  const fallback: SystemAiConfig = {
    defaultDailyLimit: STANDARD_USER_DEFAULT_DAILY_LIMIT,
    bulkOverrideLimit: null,
    bulkOverrideUpdatedAtMs: 0,
  };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(SYSTEM_AI_CONFIG_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SystemAiConfig>;
    return {
      defaultDailyLimit:
        typeof parsed.defaultDailyLimit === "number" &&
        Number.isFinite(parsed.defaultDailyLimit)
          ? Math.max(0, Math.round(parsed.defaultDailyLimit))
          : STANDARD_USER_DEFAULT_DAILY_LIMIT,
      bulkOverrideLimit:
        typeof parsed.bulkOverrideLimit === "number" &&
        Number.isFinite(parsed.bulkOverrideLimit)
          ? Math.max(0, Math.round(parsed.bulkOverrideLimit))
          : null,
      bulkOverrideUpdatedAtMs:
        typeof parsed.bulkOverrideUpdatedAtMs === "number" &&
        Number.isFinite(parsed.bulkOverrideUpdatedAtMs)
          ? parsed.bulkOverrideUpdatedAtMs
          : 0,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined,
      updatedBy: typeof parsed.updatedBy === "string" ? parsed.updatedBy : undefined,
    };
  } catch {
    return fallback;
  }
}

export function saveSystemAiConfigCache(config: SystemAiConfig): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SYSTEM_AI_CONFIG_STORAGE_KEY, JSON.stringify(config));
    emitAdminStorageEvent(SYSTEM_AI_CONFIG_STORAGE_KEY);
  } catch {}
}

export function computeEffectiveDailyLimit(
  email: string | null | undefined,
  userData: Partial<PlatformUserRecord> | DocumentData | null | undefined,
  systemConfig: SystemAiConfig | null | undefined
): { limit: number; source: "custom" | "system_bulk" | "default" } {
  const cleanEmail = String(email || "").toLowerCase().trim();
  const isSuper = SUPER_ADMIN_EMAILS.includes(cleanEmail);
  const rawUserLimit =
    typeof userData?.aiTokenLimitDaily === "number" &&
    Number.isFinite(userData.aiTokenLimitDaily)
      ? Math.max(0, Math.round(userData.aiTokenLimitDaily))
      : null;

  if (isSuper) {
    return {
      limit: Math.max(SUPER_ADMIN_DEFAULT_DAILY_LIMIT, rawUserLimit ?? 0),
      source: userData?.hasCustomAiLimit ? "custom" : "default",
    };
  }

  const bulkOverride =
    typeof systemConfig?.bulkOverrideLimit === "number" &&
    Number.isFinite(systemConfig.bulkOverrideLimit)
      ? Math.max(0, Math.round(systemConfig.bulkOverrideLimit))
      : null;
  const bulkTs = Number(systemConfig?.bulkOverrideUpdatedAtMs) || 0;
  const userTs = Number(userData?.aiLimitUpdatedAtMs) || 0;

  if (bulkOverride !== null && (!userData?.hasCustomAiLimit || bulkTs > userTs)) {
    return { limit: bulkOverride, source: "system_bulk" };
  }

  if (rawUserLimit !== null) {
    return {
      limit: rawUserLimit,
      source: userData?.hasCustomAiLimit ? "custom" : "default",
    };
  }

  const sysDefault =
    typeof systemConfig?.defaultDailyLimit === "number" &&
    Number.isFinite(systemConfig.defaultDailyLimit)
      ? Math.max(0, Math.round(systemConfig.defaultDailyLimit))
      : STANDARD_USER_DEFAULT_DAILY_LIMIT;

  return { limit: sysDefault, source: "default" };
}

export function computeEffectiveTokensUsedToday(
  userData: Partial<PlatformUserRecord> | DocumentData | null | undefined,
  todayKey: string = getTodayDateKey()
): number {
  if (!userData) return 0;
  if (
    typeof userData.lastTokenResetDate === "string" &&
    userData.lastTokenResetDate.trim() !== "" &&
    userData.lastTokenResetDate.trim() !== todayKey
  ) {
    return 0;
  }
  const used = Number(userData.aiTokensUsedToday);
  return Number.isFinite(used) && used > 0 ? Math.round(used) : 0;
}

export function mapFirestoreDocToPlatformUser(
  uid: string,
  data: DocumentData,
  systemConfig?: SystemAiConfig | null,
  subAdminsList?: SubAdminRecord[]
): PlatformUserRecord {
  const email = String(data.email || "").trim().toLowerCase();
  const username =
    String(data.username || "").trim() ||
    (email ? email.split("@")[0] : "User");
  const todayKey = getTodayDateKey();
  const effective = computeEffectiveDailyLimit(email, data, systemConfig);
  const usedToday = computeEffectiveTokensUsedToday(data, todayKey);
  const lastLoginMs =
    extractMillisFromField(data.lastLoginAtMs) ||
    extractMillisFromField(data.lastLoginAt) ||
    extractMillisFromField(data.updatedAt) ||
    extractMillisFromField(data.createdAt);

  const createdLabel =
    formatFirestoreDateValue(data.createdAt) ||
    new Date().toISOString().split("T")[0];
  const lastLoginLabel =
    formatFirestoreDateValue(data.lastLoginAt) ||
    formatFirestoreDateValue(data.updatedAt) ||
    createdLabel;

  const isSub = Array.isArray(subAdminsList)
    ? subAdminsList.some(
        (s) => s.email.toLowerCase().trim() === email && s.status === "active"
      )
    : undefined;

  return {
    uid: String(data.uid || uid),
    email,
    username,
    createdAt: createdLabel,
    lastLoginAt: lastLoginLabel,
    lastLoginAtMs: lastLoginMs,
    meetingsCount:
      typeof data.meetingsCount === "number" && Number.isFinite(data.meetingsCount)
        ? Math.max(0, Math.round(data.meetingsCount))
        : 0,
    storageUsedBytes:
      typeof data.storageUsedBytes === "number" &&
      Number.isFinite(data.storageUsedBytes)
        ? Math.max(0, Math.round(data.storageUsedBytes))
        : 0,
    isBanned: Boolean(data.isBanned),
    aiTokenLimitDaily: effective.limit,
    aiTokensUsedToday: usedToday,
    lastTokenResetDate:
      typeof data.lastTokenResetDate === "string" && data.lastTokenResetDate
        ? data.lastTokenResetDate
        : todayKey,
    hasCustomAiLimit: Boolean(data.hasCustomAiLimit),
    aiLimitUpdatedAtMs:
      typeof data.aiLimitUpdatedAtMs === "number"
        ? data.aiLimitUpdatedAtMs
        : undefined,
    ...(isSub !== undefined ? { isSubAdmin: isSub } : {}),
  };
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
    if (!raw) return [];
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
  currentUser: {
    email?: string | null;
    displayName?: string | null;
    username?: string | null;
    uid?: string | null;
  },
  meetingsCount = 0
): PlatformUserRecord {
  const email = (currentUser.email || "user@vinxa.ai").toLowerCase().trim();
  const uid = currentUser.uid || `user-${email}`;
  const username =
    currentUser.displayName || currentUser.username || email.split("@")[0] || "User";

  const all = getPlatformUsers();
  const existingIdx = all.findIndex(
    (u) => u.uid === uid || u.email.toLowerCase() === email
  );
  const systemConfig = getSystemAiConfig();
  const todayKey = getTodayDateKey();

  if (existingIdx >= 0) {
    const prev = all[existingIdx];
    const effective = computeEffectiveDailyLimit(email, prev, systemConfig);
    const updated: PlatformUserRecord = {
      ...prev,
      uid,
      email,
      username: username || prev.username,
      lastLoginAt: "Just now",
      lastLoginAtMs: Date.now(),
      meetingsCount: Math.max(prev.meetingsCount, meetingsCount),
      aiTokenLimitDaily: effective.limit,
      aiTokensUsedToday: computeEffectiveTokensUsedToday(prev, todayKey),
    };
    all[existingIdx] = updated;
    savePlatformUsers(all);
    return updated;
  }

  const effective = computeEffectiveDailyLimit(email, null, systemConfig);
  const newRecord: PlatformUserRecord = {
    uid,
    email,
    username,
    createdAt: new Date().toISOString().split("T")[0],
    lastLoginAt: "Just now",
    lastLoginAtMs: Date.now(),
    meetingsCount,
    storageUsedBytes: 0,
    isBanned: false,
    aiTokenLimitDaily: effective.limit,
    aiTokensUsedToday: 0,
    lastTokenResetDate: todayKey,
    hasCustomAiLimit: false,
  };

  savePlatformUsers([newRecord, ...all]);
  return newRecord;
}

export function getAuditLogs(): AuditLogEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(AUDIT_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter(
      (entry) =>
        entry &&
        typeof entry.id === "string" &&
        !LEGACY_SEED_LOG_IDS.has(entry.id)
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
  const now = Date.now();
  const newLog: AuditLogEntry = {
    ...entry,
    id: `log-${now}-${Math.random().toString(36).substring(2, 7)}`,
    timestamp: new Date(now).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
    createdAtMs: now,
  };
  const updated = [newLog, ...getAuditLogs()].slice(0, 300);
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
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter(
      (sub) =>
        sub &&
        typeof sub.id === "string" &&
        !LEGACY_SEED_SUBADMIN_IDS.has(sub.id)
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

export function checkUserIsAdmin(
  email?: string | null,
  subAdminOverride?: SubAdminRecord | null
): {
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

  if (
    subAdminOverride &&
    subAdminOverride.email.toLowerCase().trim() === clean &&
    subAdminOverride.status === "active"
  ) {
    return {
      isAdmin: true,
      isSuperAdmin: false,
      isSubAdmin: true,
      subAdminRecord: subAdminOverride,
      permissions: subAdminOverride.permissions || [],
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
    (u) => u.email.toLowerCase() === clean || u.uid === emailOrUid
  );
  return Boolean(found?.isBanned);
}

export function getUserAiUsage(emailOrUid?: string | null): {
  used: number;
  limit: number;
  isBanned: boolean;
  username: string;
} {
  const sysConfig = getSystemAiConfig();
  if (!emailOrUid) {
    return {
      used: 0,
      limit: sysConfig.bulkOverrideLimit ?? sysConfig.defaultDailyLimit,
      isBanned: false,
      username: "Guest",
    };
  }
  const clean = emailOrUid.toLowerCase().trim();
  const users = getPlatformUsers();
  const found = users.find(
    (u) => u.email.toLowerCase() === clean || u.uid === emailOrUid
  );
  if (!found) {
    const effective = computeEffectiveDailyLimit(clean, null, sysConfig);
    return {
      used: 0,
      limit: effective.limit,
      isBanned: false,
      username: clean.split("@")[0] || "User",
    };
  }
  const effective = computeEffectiveDailyLimit(found.email, found, sysConfig);
  const used = computeEffectiveTokensUsedToday(found);
  return {
    used,
    limit: effective.limit,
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
  const sysConfig = getSystemAiConfig();
  if (!emailOrUid) {
    const fallbackLimit = sysConfig.bulkOverrideLimit ?? sysConfig.defaultDailyLimit;
    return { allowed: true, remaining: fallbackLimit, used: 0, limit: fallbackLimit };
  }
  const clean = emailOrUid.toLowerCase().trim();
  const users = getPlatformUsers();
  const idx = users.findIndex(
    (u) => u.email.toLowerCase() === clean || u.uid === emailOrUid
  );

  if (idx === -1) {
    const effective = computeEffectiveDailyLimit(clean, null, sysConfig);
    return {
      allowed: tokens <= effective.limit,
      remaining: Math.max(0, effective.limit - tokens),
      used: tokens,
      limit: effective.limit,
    };
  }

  const user = users[idx];
  const todayKey = getTodayDateKey();
  const effective = computeEffectiveDailyLimit(user.email, user, sysConfig);
  const usedToday = computeEffectiveTokensUsedToday(user, todayKey);

  if (user.isBanned) {
    return {
      allowed: false,
      remaining: 0,
      used: usedToday,
      limit: effective.limit,
      error: "Your account is currently suspended. AI assistant access is disabled.",
    };
  }

  if (usedToday + tokens > effective.limit) {
    const now = new Date();
    const nextMidnight = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
    );
    const diffMs = Math.max(0, nextMidnight.getTime() - now.getTime());
    const hoursLeft = Math.floor(diffMs / (1000 * 60 * 60));
    const minsLeft = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

    return {
      allowed: false,
      remaining: Math.max(0, effective.limit - usedToday),
      used: usedToday,
      limit: effective.limit,
      error: `Daily limit reached (${usedToday}/${effective.limit} tokens). Resets at 00:00 UTC (~${hoursLeft}h ${minsLeft}m remaining).`,
    };
  }

  const nextUsed = usedToday + tokens;
  users[idx] = {
    ...user,
    aiTokensUsedToday: nextUsed,
    aiTokenLimitDaily: effective.limit,
    lastTokenResetDate: todayKey,
  };
  savePlatformUsers(users);

  return {
    allowed: true,
    remaining: Math.max(0, effective.limit - nextUsed),
    used: nextUsed,
    limit: effective.limit,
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
    details: `User ${user.email} (${user.username}) ${
      isBanned ? "suspended from platform" : "ban lifted and access restored"
    }.`,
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
  savePlatformUsers(users.filter((u) => u.uid !== uid && u.email !== uid));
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
  const updated: PlatformUserRecord = {
    ...user,
    aiTokenLimitDaily: newLimit,
    hasCustomAiLimit: true,
    aiLimitUpdatedAtMs: Date.now(),
  };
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
  const updated = {
    ...user,
    aiTokensUsedToday: 0,
    lastTokenResetDate: getTodayDateKey(),
  };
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
  const now = Date.now();
  saveSystemAiConfigCache({
    defaultDailyLimit: newLimit,
    bulkOverrideLimit: newLimit,
    bulkOverrideUpdatedAtMs: now,
    updatedAt: new Date(now).toISOString(),
    updatedBy: adminEmail,
  });
  const users = getPlatformUsers();
  const updated = users.map((u) => ({
    ...u,
    aiTokenLimitDaily: SUPER_ADMIN_EMAILS.includes(u.email.toLowerCase())
      ? Math.max(SUPER_ADMIN_DEFAULT_DAILY_LIMIT, u.aiTokenLimitDaily)
      : newLimit,
    hasCustomAiLimit: false,
    aiLimitUpdatedAtMs: now,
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

// --- Real-Time Firebase Firestore Admin Portal Store ---

function parseFirestoreErrorMessage(err: unknown, fallback: string): string {
  const code = String((err as any)?.code || "");
  const msg = String((err as any)?.message || err || "");
  if (
    code === "permission-denied" ||
    /permission-denied|Missing or insufficient permissions/i.test(msg)
  ) {
    return "Firestore permission denied. Publish the updated firestore.rules in Firebase Console -> Firestore Database -> Rules.";
  }
  return msg || fallback;
}

function buildQuotaResetError(used: number, limit: number): string {
  const now = new Date();
  const nextMidnight = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  );
  const diffMs = Math.max(0, nextMidnight.getTime() - now.getTime());
  const hoursLeft = Math.floor(diffMs / (1000 * 60 * 60));
  const minsLeft = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  return `Daily limit reached (${used}/${limit} tokens). Resets at 00:00 UTC (~${hoursLeft}h ${minsLeft}m remaining).`;
}

export async function fetchSystemAiConfigFirestore(): Promise<SystemAiConfig> {
  if (!db) return getSystemAiConfig();
  try {
    const snap = await getDoc(doc(db, "adminPortal", "systemConfig"));
    if (!snap.exists()) return getSystemAiConfig();
    const data = snap.data();
    const cfg: SystemAiConfig = {
      defaultDailyLimit:
        typeof data.defaultDailyLimit === "number" &&
        Number.isFinite(data.defaultDailyLimit)
          ? Math.max(0, Math.round(data.defaultDailyLimit))
          : STANDARD_USER_DEFAULT_DAILY_LIMIT,
      bulkOverrideLimit:
        typeof data.bulkOverrideLimit === "number" &&
        Number.isFinite(data.bulkOverrideLimit)
          ? Math.max(0, Math.round(data.bulkOverrideLimit))
          : null,
      bulkOverrideUpdatedAtMs:
        typeof data.bulkOverrideUpdatedAtMs === "number"
          ? data.bulkOverrideUpdatedAtMs
          : 0,
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : undefined,
      updatedBy: typeof data.updatedBy === "string" ? data.updatedBy : undefined,
    };
    saveSystemAiConfigCache(cfg);
    return cfg;
  } catch {
    return getSystemAiConfig();
  }
}

export async function saveSystemAiConfigFirestore(
  config: SystemAiConfig
): Promise<void> {
  saveSystemAiConfigCache(config);
  if (!db) return;
  await setDoc(doc(db, "adminPortal", "systemConfig"), config, { merge: true });
}

export function subscribeAllPlatformUsersFirestore(
  onUsers: (users: PlatformUserRecord[]) => void,
  onError?: (message: string) => void
): () => void {
  if (!db) {
    onUsers(getPlatformUsers());
    return () => {};
  }

  let latestRawDocs: Array<{ id: string; data: DocumentData }> = [];
  let latestSystemConfig: SystemAiConfig = getSystemAiConfig();
  let hasUsersSnapshot = false;

  const emitMapped = () => {
    if (!hasUsersSnapshot) return;
    const subAdmins = getSubAdmins();
    const mapped = latestRawDocs
      .map((item) =>
        mapFirestoreDocToPlatformUser(
          item.id,
          item.data,
          latestSystemConfig,
          subAdmins
        )
      )
      .sort((a, b) => (b.lastLoginAtMs || 0) - (a.lastLoginAtMs || 0));
    savePlatformUsers(mapped);
    onUsers(mapped);
  };

  const unsubSys = onSnapshot(
    doc(db, "adminPortal", "systemConfig"),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        latestSystemConfig = {
          defaultDailyLimit:
            typeof d.defaultDailyLimit === "number"
              ? Math.max(0, Math.round(d.defaultDailyLimit))
              : STANDARD_USER_DEFAULT_DAILY_LIMIT,
          bulkOverrideLimit:
            typeof d.bulkOverrideLimit === "number"
              ? Math.max(0, Math.round(d.bulkOverrideLimit))
              : null,
          bulkOverrideUpdatedAtMs:
            typeof d.bulkOverrideUpdatedAtMs === "number"
              ? d.bulkOverrideUpdatedAtMs
              : 0,
          updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : undefined,
          updatedBy: typeof d.updatedBy === "string" ? d.updatedBy : undefined,
        };
        saveSystemAiConfigCache(latestSystemConfig);
        emitMapped();
      }
    },
    () => {}
  );

  const unsubUsers = onSnapshot(
    collection(db, "users"),
    (snapshot) => {
      hasUsersSnapshot = true;
      latestRawDocs = snapshot.docs.map((d) => ({ id: d.id, data: d.data() }));
      emitMapped();
    },
    (err) => {
      onError?.(parseFirestoreErrorMessage(err, "Unable to stream user directory."));
    }
  );

  return () => {
    unsubSys();
    unsubUsers();
  };
}

export function subscribeAuditLogsFirestore(
  onLogs: (logs: AuditLogEntry[]) => void,
  onError?: (message: string) => void
): () => void {
  if (!db) {
    onLogs(getAuditLogs());
    return () => {};
  }

  const logsQuery = query(
    collection(db, "adminAuditLogs"),
    orderBy("createdAtMs", "desc"),
    limit(250)
  );

  return onSnapshot(
    logsQuery,
    (snapshot) => {
      const logs: AuditLogEntry[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          adminEmail: String(data.adminEmail || ""),
          action: String(data.action || ""),
          targetUser:
            typeof data.targetUser === "string" && data.targetUser
              ? data.targetUser
              : undefined,
          details: String(data.details || ""),
          timestamp: String(data.timestamp || ""),
          createdAtMs:
            typeof data.createdAtMs === "number" ? data.createdAtMs : 0,
        };
      });
      saveAuditLogsCache(logs);
      onLogs(logs);
    },
    (err) => {
      onError?.(parseFirestoreErrorMessage(err, "Unable to stream audit logs."));
    }
  );
}

export function subscribeSubAdminsFirestore(
  onSubs: (subs: SubAdminRecord[]) => void,
  onError?: (message: string) => void
): () => void {
  if (!db) {
    onSubs(getSubAdmins());
    return () => {};
  }

  return onSnapshot(
    collection(db, "subAdmins"),
    (snapshot) => {
      const list: SubAdminRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          email: String(data.email || d.id).toLowerCase().trim(),
          name: String(data.name || "Sub-Admin"),
          ...(typeof data.targetUid === "string" && data.targetUid
            ? { targetUid: data.targetUid }
            : {}),
          appointedBy: String(data.appointedBy || ""),
          appointedAt: String(data.appointedAt || ""),
          permissions: Array.isArray(data.permissions)
            ? (data.permissions as SubAdminPermission[])
            : [],
          status: data.status === "suspended" ? "suspended" : "active",
        };
      });
      saveSubAdmins(list);
      onSubs(list);
    },
    (err) => {
      onError?.(parseFirestoreErrorMessage(err, "Unable to stream sub-admins."));
    }
  );
}

export function subscribeOwnSubAdminDocFirestore(
  email: string | null | undefined,
  onSubAdmin: (sub: SubAdminRecord | null) => void,
  onError?: (message: string) => void
): () => void {
  const emailLower = String(email || "").toLowerCase().trim();
  if (!emailLower || !db || SUPER_ADMIN_EMAILS.includes(emailLower)) {
    onSubAdmin(null);
    return () => {};
  }

  const syncCacheForOwnSub = (sub: SubAdminRecord | null) => {
    const current = getSubAdmins();
    if (sub && sub.status === "active") {
      const idx = current.findIndex(
        (s) => s.email.toLowerCase().trim() === emailLower
      );
      const next =
        idx >= 0
          ? current.map((s, i) => (i === idx ? sub : s))
          : [sub, ...current];
      saveSubAdmins(next);
    } else {
      const next = current.filter(
        (s) => s.email.toLowerCase().trim() !== emailLower
      );
      if (next.length !== current.length) {
        saveSubAdmins(next);
      } else {
        emitAdminStorageEvent(SUBADMINS_STORAGE_KEY);
      }
    }
  };

  return onSnapshot(
    doc(db, "subAdmins", emailLower),
    (snap) => {
      if (!snap.exists()) {
        syncCacheForOwnSub(null);
        onSubAdmin(null);
        return;
      }
      const data = snap.data();
      const record: SubAdminRecord = {
        id: String(data.id || snap.id),
        email: String(data.email || snap.id).toLowerCase().trim(),
        name: String(data.name || emailLower.split("@")[0] || "Sub-Admin"),
        ...(typeof data.targetUid === "string" && data.targetUid
          ? { targetUid: data.targetUid }
          : {}),
        appointedBy: String(data.appointedBy || ""),
        appointedAt: String(data.appointedAt || ""),
        permissions: Array.isArray(data.permissions)
          ? (data.permissions as SubAdminPermission[])
          : [],
        status: data.status === "suspended" ? "suspended" : "active",
      };
      syncCacheForOwnSub(record);
      onSubAdmin(record.status === "active" ? record : null);
    },
    (err) => {
      onError?.(parseFirestoreErrorMessage(err, "Unable to verify sub-admin access."));
    }
  );
}

export async function refreshAdminSnapshotOnceFirestore(
  callerEmail: string,
  permissions: SubAdminPermission[],
  isSuperAdmin: boolean
): Promise<{
  users?: PlatformUserRecord[];
  auditLogs?: AuditLogEntry[];
  subAdmins?: SubAdminRecord[];
  systemConfig?: SystemAiConfig;
}> {
  if (!db) {
    return {
      users: getPlatformUsers(),
      auditLogs: getAuditLogs(),
      subAdmins: getSubAdmins(),
      systemConfig: getSystemAiConfig(),
    };
  }

  const out: {
    users?: PlatformUserRecord[];
    auditLogs?: AuditLogEntry[];
    subAdmins?: SubAdminRecord[];
    systemConfig?: SystemAiConfig;
  } = {};

  const sysConfig = await fetchSystemAiConfigFirestore();
  out.systemConfig = sysConfig;

  if (isSuperAdmin) {
    const subsSnap = await getDocs(collection(db, "subAdmins"));
    const subs: SubAdminRecord[] = subsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        email: String(data.email || d.id).toLowerCase().trim(),
        name: String(data.name || "Sub-Admin"),
        ...(typeof data.targetUid === "string" && data.targetUid
          ? { targetUid: data.targetUid }
          : {}),
        appointedBy: String(data.appointedBy || ""),
        appointedAt: String(data.appointedAt || ""),
        permissions: Array.isArray(data.permissions)
          ? (data.permissions as SubAdminPermission[])
          : [],
        status: data.status === "suspended" ? "suspended" : "active",
      };
    });
    saveSubAdmins(subs);
    out.subAdmins = subs;
  } else {
    const cleanEmail = callerEmail.toLowerCase().trim();
    if (cleanEmail) {
      const ownSnap = await getDoc(doc(db, "subAdmins", cleanEmail));
      if (ownSnap.exists()) {
        const data = ownSnap.data();
        const ownSub: SubAdminRecord = {
          id: String(data.id || ownSnap.id),
          email: String(data.email || ownSnap.id).toLowerCase().trim(),
          name: String(data.name || "Sub-Admin"),
          ...(typeof data.targetUid === "string" && data.targetUid
            ? { targetUid: data.targetUid }
            : {}),
          appointedBy: String(data.appointedBy || ""),
          appointedAt: String(data.appointedAt || ""),
          permissions: Array.isArray(data.permissions)
            ? (data.permissions as SubAdminPermission[])
            : [],
          status: data.status === "suspended" ? "suspended" : "active",
        };
        saveSubAdmins([ownSub]);
        out.subAdmins = [ownSub];
      }
    }
  }

  if (isSuperAdmin || permissions.includes("view_users")) {
    const usersSnap = await getDocs(collection(db, "users"));
    const currentSubs = out.subAdmins || getSubAdmins();
    const mapped = usersSnap.docs
      .map((d) =>
        mapFirestoreDocToPlatformUser(d.id, d.data(), sysConfig, currentSubs)
      )
      .sort((a, b) => (b.lastLoginAtMs || 0) - (a.lastLoginAtMs || 0));
    savePlatformUsers(mapped);
    out.users = mapped;
  }

  if (isSuperAdmin || permissions.includes("view_audit_logs")) {
    const logsSnap = await getDocs(
      query(
        collection(db, "adminAuditLogs"),
        orderBy("createdAtMs", "desc"),
        limit(250)
      )
    );
    const logs: AuditLogEntry[] = logsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        adminEmail: String(data.adminEmail || ""),
        action: String(data.action || ""),
        targetUser:
          typeof data.targetUser === "string" && data.targetUser
            ? data.targetUser
            : undefined,
        details: String(data.details || ""),
        timestamp: String(data.timestamp || ""),
        createdAtMs: typeof data.createdAtMs === "number" ? data.createdAtMs : 0,
      };
    });
    saveAuditLogsCache(logs);
    out.auditLogs = logs;
  }

  return out;
}

export function subscribeUserAccountQuotaState(
  uid: string | null | undefined,
  email: string | null | undefined,
  onState: (state: UserLiveQuotaState) => void
): () => void {
  const cleanEmail = String(email || "").toLowerCase().trim();
  if (!uid || !db) {
    const local = getUserAiUsage(cleanEmail || uid);
    const fallback: UserLiveQuotaState = {
      used: local.used,
      limit: local.limit,
      isBanned: local.isBanned,
      username: local.username,
      source: "default",
      lastTokenResetDate: getTodayDateKey(),
    };
    onState(fallback);
    return () => {};
  }

  let latestUserData: DocumentData | null = null;
  let latestSystemConfig: SystemAiConfig = getSystemAiConfig();

  const recomputeAndEmit = () => {
    const todayKey = getTodayDateKey();
    const effective = computeEffectiveDailyLimit(
      cleanEmail,
      latestUserData,
      latestSystemConfig
    );
    const used = computeEffectiveTokensUsedToday(latestUserData, todayKey);
    const isBanned = Boolean(latestUserData?.isBanned);
    const username =
      String(latestUserData?.username || "").trim() ||
      cleanEmail.split("@")[0] ||
      "User";

    const currentUsers = getPlatformUsers();
    const idx = currentUsers.findIndex(
      (u) => u.uid === uid || (cleanEmail && u.email.toLowerCase() === cleanEmail)
    );
    if (idx >= 0) {
      currentUsers[idx] = {
        ...currentUsers[idx],
        isBanned,
        aiTokenLimitDaily: effective.limit,
        aiTokensUsedToday: used,
        lastTokenResetDate: todayKey,
      };
      savePlatformUsers(currentUsers);
    }

    onState({
      used,
      limit: effective.limit,
      isBanned,
      username,
      source: effective.source,
      lastTokenResetDate: todayKey,
    });
  };

  const unsubSys = onSnapshot(
    doc(db, "adminPortal", "systemConfig"),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        latestSystemConfig = {
          defaultDailyLimit:
            typeof d.defaultDailyLimit === "number"
              ? Math.max(0, Math.round(d.defaultDailyLimit))
              : STANDARD_USER_DEFAULT_DAILY_LIMIT,
          bulkOverrideLimit:
            typeof d.bulkOverrideLimit === "number"
              ? Math.max(0, Math.round(d.bulkOverrideLimit))
              : null,
          bulkOverrideUpdatedAtMs:
            typeof d.bulkOverrideUpdatedAtMs === "number"
              ? d.bulkOverrideUpdatedAtMs
              : 0,
          updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : undefined,
          updatedBy: typeof d.updatedBy === "string" ? d.updatedBy : undefined,
        };
        saveSystemAiConfigCache(latestSystemConfig);
      }
      recomputeAndEmit();
    },
    () => {}
  );

  const unsubUser = onSnapshot(
    doc(db, "users", uid),
    (snap) => {
      latestUserData = snap.exists() ? snap.data() : null;
      recomputeAndEmit();
    },
    () => {
      recomputeAndEmit();
    }
  );

  return () => {
    unsubSys();
    unsubUser();
  };
}

export async function consumeUserTokensFirestore(
  uid: string | null | undefined,
  email: string | null | undefined,
  tokens: number = TOKENS_PER_MESSAGE
): Promise<{
  allowed: boolean;
  remaining: number;
  used: number;
  limit: number;
  error?: string;
}> {
  const firestoreDb = db;
  if (!uid || !firestoreDb) {
    return consumeUserTokens(email || uid, tokens);
  }

  const sysConfig = await fetchSystemAiConfigFirestore();
  const todayKey = getTodayDateKey();
  const cleanEmail = String(email || "").toLowerCase().trim();

  try {
    const txResult = await runTransaction(firestoreDb, async (tx) => {
      const userRef = doc(firestoreDb, "users", uid);
      const snap = await tx.get(userRef);
      const data = snap.exists() ? snap.data() : {};
      const userEmail = String(data.email || cleanEmail).toLowerCase().trim();
      const effective = computeEffectiveDailyLimit(userEmail, data, sysConfig);
      const usedToday = computeEffectiveTokensUsedToday(data, todayKey);

      if (data.isBanned) {
        return {
          allowed: false,
          remaining: 0,
          used: usedToday,
          limit: effective.limit,
          error:
            "Your account is currently suspended. AI assistant access is disabled.",
        };
      }

      if (usedToday + tokens > effective.limit) {
        return {
          allowed: false,
          remaining: Math.max(0, effective.limit - usedToday),
          used: usedToday,
          limit: effective.limit,
          error: buildQuotaResetError(usedToday, effective.limit),
        };
      }

      const nextUsed = usedToday + tokens;
      if (snap.exists()) {
        tx.update(userRef, {
          aiTokensUsedToday: nextUsed,
          lastTokenResetDate: todayKey,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        allowed: true,
        remaining: Math.max(0, effective.limit - nextUsed),
        used: nextUsed,
        limit: effective.limit,
      };
    });

    // Mirror to local cache
    const users = getPlatformUsers();
    const idx = users.findIndex(
      (u) => u.uid === uid || (cleanEmail && u.email.toLowerCase() === cleanEmail)
    );
    if (idx >= 0) {
      users[idx] = {
        ...users[idx],
        aiTokensUsedToday: txResult.used,
        aiTokenLimitDaily: txResult.limit,
        lastTokenResetDate: todayKey,
      };
      savePlatformUsers(users);
    }

    return txResult;
  } catch {
    return consumeUserTokens(email || uid, tokens);
  }
}

export async function addAuditLogFirestore(
  entry: Omit<AuditLogEntry, "id" | "timestamp">
): Promise<AuditLogEntry> {
  const localLog = addAuditLog(entry);
  if (!db) return localLog;

  try {
    await setDoc(doc(db, "adminAuditLogs", localLog.id), {
      id: localLog.id,
      adminEmail: localLog.adminEmail,
      action: localLog.action,
      ...(localLog.targetUser ? { targetUser: localLog.targetUser } : {}),
      details: localLog.details,
      timestamp: localLog.timestamp,
      createdAtMs: localLog.createdAtMs || Date.now(),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Cache already updated cleanly
  }
  return localLog;
}

export async function clearAuditLogsFirestore(): Promise<void> {
  clearAuditLogs();
  if (!db) return;
  const snap = await getDocs(collection(db, "adminAuditLogs"));
  const chunks: Array<typeof snap.docs> = [];
  for (let i = 0; i < snap.docs.length; i += 400) {
    chunks.push(snap.docs.slice(i, i + 400));
  }
  for (const chunk of chunks) {
    const batch = writeBatch(db);
    chunk.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

export async function appointSubAdminFirestore(
  adminEmail: string,
  payload: {
    email: string;
    name: string;
    permissions: SubAdminPermission[];
    targetUid?: string;
  }
): Promise<SubAdminRecord[]> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const matchedUser =
    payload.targetUid ||
    getPlatformUsers().find((u) => u.email.toLowerCase().trim() === cleanEmail)?.uid;

  const newSub: SubAdminRecord = {
    id: cleanEmail,
    email: cleanEmail,
    name: payload.name.trim(),
    ...(matchedUser ? { targetUid: matchedUser } : {}),
    appointedBy: adminEmail,
    appointedAt: new Date().toISOString().split("T")[0],
    permissions: payload.permissions,
    status: "active",
  };

  if (db) {
    await setDoc(doc(db, "subAdmins", cleanEmail), newSub);
  }

  const current = getSubAdmins().filter(
    (s) => s.email.toLowerCase().trim() !== cleanEmail
  );
  const nextList = [newSub, ...current];
  saveSubAdmins(nextList);

  await addAuditLogFirestore({
    adminEmail,
    action: "SUBADMIN_PROMOTED",
    targetUser: cleanEmail,
    details: `Promoted ${cleanEmail} (${newSub.name}) to Sub-Admin with permissions: ${payload.permissions.join(
      ", "
    )}.`,
  });

  return nextList;
}

export async function revokeSubAdminFirestore(
  adminEmail: string,
  sub: SubAdminRecord
): Promise<SubAdminRecord[]> {
  const cleanEmail = sub.email.toLowerCase().trim();
  if (db) {
    await deleteDoc(doc(db, "subAdmins", cleanEmail));
    if (sub.id && sub.id !== cleanEmail) {
      await deleteDoc(doc(db, "subAdmins", sub.id)).catch(() => {});
    }
  }

  const nextList = getSubAdmins().filter(
    (s) => s.email.toLowerCase().trim() !== cleanEmail && s.id !== sub.id
  );
  saveSubAdmins(nextList);

  await addAuditLogFirestore({
    adminEmail,
    action: "SUBADMIN_REVOKED",
    targetUser: cleanEmail,
    details: `Revoked sub-admin privileges for ${cleanEmail} (${sub.name}).`,
  });

  return nextList;
}

export async function setUserBanStatusFirestore(
  uid: string,
  isBanned: boolean,
  adminEmail: string
): Promise<PlatformUserRecord | null> {
  if (db) {
    await updateDoc(doc(db, "users", uid), {
      isBanned,
      updatedAt: serverTimestamp(),
    });
  }

  const users = getPlatformUsers();
  const idx = users.findIndex((u) => u.uid === uid || u.email === uid);
  let targetRecord: PlatformUserRecord | null = null;
  if (idx >= 0) {
    targetRecord = { ...users[idx], isBanned };
    users[idx] = targetRecord;
    savePlatformUsers(users);
  }

  await addAuditLogFirestore({
    adminEmail,
    action: isBanned ? "USER_BANNED" : "USER_UNBANNED",
    targetUser: targetRecord?.email || uid,
    details: `User ${targetRecord?.email || uid} (${
      targetRecord?.username || "User"
    }) ${isBanned ? "suspended from platform" : "ban lifted and access restored"}.`,
  });

  return targetRecord;
}

export async function deletePlatformUserFirestore(
  uid: string,
  adminEmail: string
): Promise<{ success: boolean; deletedEmail?: string }> {
  const users = getPlatformUsers();
  const found = users.find((u) => u.uid === uid || u.email === uid);
  if (db) {
    await deleteDoc(doc(db, "users", uid));
  }
  savePlatformUsers(users.filter((u) => u.uid !== uid && u.email !== uid));

  await addAuditLogFirestore({
    adminEmail,
    action: "USER_DELETED",
    targetUser: found?.email || uid,
    details: `User account ${found?.email || uid} (${
      found?.username || "User"
    }) and associated platform records permanently deleted.`,
  });

  return { success: true, deletedEmail: found?.email };
}

export async function updateUserAiTokenLimitFirestore(
  uid: string,
  newLimit: number,
  adminEmail: string
): Promise<PlatformUserRecord | null> {
  const cleanLimit = Math.max(0, Math.round(newLimit));
  const now = Date.now();
  if (db) {
    await updateDoc(doc(db, "users", uid), {
      aiTokenLimitDaily: cleanLimit,
      hasCustomAiLimit: true,
      aiLimitUpdatedAtMs: now,
      updatedAt: serverTimestamp(),
    });
  }

  const users = getPlatformUsers();
  const idx = users.findIndex((u) => u.uid === uid || u.email === uid);
  let prevLimit = STANDARD_USER_DEFAULT_DAILY_LIMIT;
  let updated: PlatformUserRecord | null = null;
  if (idx >= 0) {
    prevLimit = users[idx].aiTokenLimitDaily;
    updated = {
      ...users[idx],
      aiTokenLimitDaily: cleanLimit,
      hasCustomAiLimit: true,
      aiLimitUpdatedAtMs: now,
    };
    users[idx] = updated;
    savePlatformUsers(users);
  }

  await addAuditLogFirestore({
    adminEmail,
    action: "AI_LIMIT_MODIFIED",
    targetUser: updated?.email || uid,
    details: `Daily token limit for ${
      updated?.email || uid
    } updated from ${prevLimit} to ${cleanLimit} tokens.`,
  });

  return updated;
}

export async function resetUserAiTokensUsedFirestore(
  uid: string,
  adminEmail: string
): Promise<PlatformUserRecord | null> {
  const todayKey = getTodayDateKey();
  if (db) {
    await updateDoc(doc(db, "users", uid), {
      aiTokensUsedToday: 0,
      lastTokenResetDate: todayKey,
      updatedAt: serverTimestamp(),
    });
  }

  const users = getPlatformUsers();
  const idx = users.findIndex((u) => u.uid === uid || u.email === uid);
  let updated: PlatformUserRecord | null = null;
  if (idx >= 0) {
    updated = {
      ...users[idx],
      aiTokensUsedToday: 0,
      lastTokenResetDate: todayKey,
    };
    users[idx] = updated;
    savePlatformUsers(users);
  }

  await addAuditLogFirestore({
    adminEmail,
    action: "AI_TOKENS_RESET",
    targetUser: updated?.email || uid,
    details: `Reset daily AI tokens used to 0 for ${updated?.email || uid}.`,
  });

  return updated;
}

export async function updateAllUsersAiTokenLimitFirestore(
  newLimit: number,
  adminEmail: string
): Promise<PlatformUserRecord[]> {
  const cleanLimit = Math.max(0, Math.round(newLimit));
  const now = Date.now();
  const nextConfig: SystemAiConfig = {
    defaultDailyLimit: cleanLimit,
    bulkOverrideLimit: cleanLimit,
    bulkOverrideUpdatedAtMs: now,
    updatedAt: new Date(now).toISOString(),
    updatedBy: adminEmail,
  };

  await saveSystemAiConfigFirestore(nextConfig);

  if (db) {
    const snap = await getDocs(collection(db, "users"));
    const nonSuperDocs = snap.docs.filter((d) => {
      const emailLower = String(d.data()?.email || "").toLowerCase().trim();
      return !SUPER_ADMIN_EMAILS.includes(emailLower);
    });
    for (let i = 0; i < nonSuperDocs.length; i += 400) {
      const batch = writeBatch(db);
      nonSuperDocs.slice(i, i + 400).forEach((d) => {
        batch.update(d.ref, {
          aiTokenLimitDaily: cleanLimit,
          hasCustomAiLimit: false,
          aiLimitUpdatedAtMs: now,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  }

  const users = getPlatformUsers().map((u) => ({
    ...u,
    aiTokenLimitDaily: SUPER_ADMIN_EMAILS.includes(u.email.toLowerCase())
      ? Math.max(SUPER_ADMIN_DEFAULT_DAILY_LIMIT, u.aiTokenLimitDaily)
      : cleanLimit,
    hasCustomAiLimit: false,
    aiLimitUpdatedAtMs: now,
  }));
  savePlatformUsers(users);

  await addAuditLogFirestore({
    adminEmail,
    action: "AI_LIMIT_BULK_MODIFIED",
    targetUser: "ALL_USERS",
    details: `Updated daily AI token limit for all system users to ${cleanLimit} tokens.`,
  });

  return users;
}
