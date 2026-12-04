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
  Timestamp,
  updateDoc,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";
import {
  db,
  handleFirestoreError,
  isFirebaseConfigured,
  OperationType,
} from "../lib/firebase";
import {
  type PlatformUserRecord,
  type SubAdminRecord,
  type AuditLogEntry,
  type SubAdminPermission,
  type SystemAiConfig,
  type UserLiveQuotaState,
  SUPER_ADMIN_EMAILS,
} from "../types/admin";

const USERS_STORAGE_KEY = "vinxa_platform_users";
const AUDIT_LOGS_STORAGE_KEY = "vinxa_admin_audit_logs";
const SUBADMINS_STORAGE_KEY = "vinxa_admin_subadmins";
const GLOBAL_AI_SETTINGS_KEY = "vinxa_global_ai_settings";

export const TOKENS_PER_MESSAGE = 10;

export const DEFAULT_SYSTEM_AI_CONFIG: SystemAiConfig = {
  defaultUserDailyTokens: 200,
  superAdminDailyTokens: 100000,
  tokensPerMessage: TOKENS_PER_MESSAGE,
  systemLimitUpdatedAtMs: 0,
};

export function getUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return SUPER_ADMIN_EMAILS.includes(email.toLowerCase().trim());
}

export function formatRelativeLoginTime(ms?: number | null, fallback?: string): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) {
    return fallback || "Recently";
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ms).toLocaleDateString();
}

function formatFirestoreDate(val: unknown, fallback = "—"): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString().slice(0, 10);
  }
  if (val && typeof val === "object" && typeof (val as any).toDate === "function") {
    return (val as any).toDate().toISOString().slice(0, 10);
  }
  if (typeof val === "string" && val.trim()) {
    return val.trim().slice(0, 32);
  }
  return fallback;
}

function getFirestoreTimestampMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === "object" && typeof (val as any).toMillis === "function") {
    return (val as any).toMillis();
  }
  if (typeof val === "number" && Number.isFinite(val)) return val;
  return 0;
}

export function computeEffectiveDailyLimit(
  user: Partial<PlatformUserRecord> | null | undefined,
  systemConfig: SystemAiConfig = DEFAULT_SYSTEM_AI_CONFIG,
  emailOverride?: string | null
): number {
  const email = (emailOverride || user?.email || "").toLowerCase().trim();
  const isSuper = isSuperAdminEmail(email);

  if (
    user?.hasCustomAiLimit === true &&
    typeof user.aiTokenLimitDaily === "number" &&
    Number.isFinite(user.aiTokenLimitDaily)
  ) {
    return Math.max(0, Math.floor(user.aiTokenLimitDaily));
  }

  if (isSuper) {
    return Math.max(
      0,
      Math.floor(systemConfig.superAdminDailyTokens || DEFAULT_SYSTEM_AI_CONFIG.superAdminDailyTokens)
    );
  }

  const userLimitUpdated = typeof user?.aiLimitUpdatedAtMs === "number" ? user.aiLimitUpdatedAtMs : 0;
  const sysLimitUpdated =
    typeof systemConfig.systemLimitUpdatedAtMs === "number"
      ? systemConfig.systemLimitUpdatedAtMs
      : 0;

  if (sysLimitUpdated > userLimitUpdated) {
    return Math.max(0, Math.floor(systemConfig.defaultUserDailyTokens));
  }

  if (typeof user?.aiTokenLimitDaily === "number" && Number.isFinite(user.aiTokenLimitDaily)) {
    return Math.max(0, Math.floor(user.aiTokenLimitDaily));
  }

  return Math.max(0, Math.floor(systemConfig.defaultUserDailyTokens));
}

export function computeEffectiveTokensUsedToday(
  user: Partial<PlatformUserRecord> | null | undefined,
  now: Date = new Date()
): number {
  if (!user) return 0;
  const today = getUtcDateKey(now);
  if (user.lastTokenResetDate && user.lastTokenResetDate !== today) {
    return 0;
  }
  const raw = Number(user.aiTokensUsedToday ?? 0);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

function mapSystemConfigDoc(data: DocumentData | undefined): SystemAiConfig {
  if (!data) return DEFAULT_SYSTEM_AI_CONFIG;
  return {
    defaultUserDailyTokens:
      typeof data.defaultUserDailyTokens === "number"
        ? Math.max(0, Math.floor(data.defaultUserDailyTokens))
        : DEFAULT_SYSTEM_AI_CONFIG.defaultUserDailyTokens,
    superAdminDailyTokens:
      typeof data.superAdminDailyTokens === "number"
        ? Math.max(0, Math.floor(data.superAdminDailyTokens))
        : DEFAULT_SYSTEM_AI_CONFIG.superAdminDailyTokens,
    tokensPerMessage:
      typeof data.tokensPerMessage === "number" && data.tokensPerMessage > 0
        ? Math.floor(data.tokensPerMessage)
        : TOKENS_PER_MESSAGE,
    systemLimitUpdatedAtMs:
      typeof data.systemLimitUpdatedAtMs === "number" ? data.systemLimitUpdatedAtMs : 0,
    updatedBy: typeof data.updatedBy === "string" ? data.updatedBy : undefined,
  };
}

export function mapFirestoreDocToPlatformUser(
  docId: string,
  data: DocumentData,
  systemConfig: SystemAiConfig = getSystemAiConfig()
): PlatformUserRecord {
  const email = String(data.email || "").trim().toLowerCase();
  const lastLoginAtMs =
    typeof data.lastLoginAtMs === "number" && data.lastLoginAtMs > 0
      ? data.lastLoginAtMs
      : getFirestoreTimestampMs(data.updatedAt) || getFirestoreTimestampMs(data.createdAt);

  const partial: Partial<PlatformUserRecord> = {
    uid: String(data.uid || docId),
    email,
    hasCustomAiLimit: Boolean(data.hasCustomAiLimit),
    aiLimitUpdatedAtMs:
      typeof data.aiLimitUpdatedAtMs === "number" ? data.aiLimitUpdatedAtMs : 0,
    aiTokenLimitDaily:
      typeof data.aiTokenLimitDaily === "number" ? data.aiTokenLimitDaily : undefined,
    aiTokensUsedToday:
      typeof data.aiTokensUsedToday === "number" ? data.aiTokensUsedToday : 0,
    lastTokenResetDate:
      typeof data.lastTokenResetDate === "string" ? data.lastTokenResetDate : undefined,
  };

  return {
    uid: String(data.uid || docId),
    email: String(data.email || ""),
    username: String(data.username || email.split("@")[0] || "User"),
    createdAt: formatFirestoreDate(data.createdAt, new Date().toISOString().slice(0, 10)),
    lastLoginAt: formatRelativeLoginTime(
      lastLoginAtMs,
      typeof data.lastLoginAt === "string" ? data.lastLoginAt : "Recently"
    ),
    lastLoginAtMs,
    meetingsCount:
      typeof data.meetingsCount === "number" && data.meetingsCount >= 0
        ? Math.floor(data.meetingsCount)
        : 0,
    storageUsedBytes:
      typeof data.storageUsedBytes === "number" && data.storageUsedBytes >= 0
        ? Math.floor(data.storageUsedBytes)
        : 0,
    isBanned: Boolean(data.isBanned),
    aiTokenLimitDaily: computeEffectiveDailyLimit(partial, systemConfig, email),
    hasCustomAiLimit: Boolean(data.hasCustomAiLimit),
    aiLimitUpdatedAtMs:
      typeof data.aiLimitUpdatedAtMs === "number" ? data.aiLimitUpdatedAtMs : 0,
    aiTokensUsedToday: computeEffectiveTokensUsedToday(partial),
    lastTokenResetDate:
      typeof data.lastTokenResetDate === "string" ? data.lastTokenResetDate : getUtcDateKey(),
  };
}

// Notify components/tabs of synced updates
function emitAdminStorageEvent(key: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("vinxa_admin_sync", { detail: { key } }));
  }
}

export function getSystemAiConfig(): SystemAiConfig {
  if (typeof window === "undefined") return DEFAULT_SYSTEM_AI_CONFIG;
  try {
    const raw = localStorage.getItem(GLOBAL_AI_SETTINGS_KEY);
    if (!raw) return DEFAULT_SYSTEM_AI_CONFIG;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SYSTEM_AI_CONFIG,
      ...(parsed && typeof parsed === "object" ? parsed : {}),
    };
  } catch {
    return DEFAULT_SYSTEM_AI_CONFIG;
  }
}

export function saveSystemAiConfig(cfg: SystemAiConfig): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(GLOBAL_AI_SETTINGS_KEY, JSON.stringify(cfg));
    emitAdminStorageEvent(GLOBAL_AI_SETTINGS_KEY);
  } catch {}
}

export function getPlatformUsers(): PlatformUserRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Purge legacy offline mock placeholders when Firebase is configured
    if (isFirebaseConfigured) {
      const legacyMockIds = new Set(["user-super-1", "user-super-2", "user-3", "user-4"]);
      return parsed.filter((u: PlatformUserRecord) => !legacyMockIds.has(u.uid));
    }
    return parsed;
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
  currentUser: { email?: string | null; displayName?: string | null; uid?: string | null },
  meetingsCount = 0
): PlatformUserRecord {
  const email = (currentUser.email || "user@vinxa.ai").toLowerCase().trim();
  const uid = currentUser.uid || `user-${email}`;
  const username = currentUser.displayName || email.split("@")[0] || "User";
  const systemConfig = getSystemAiConfig();

  const all = getPlatformUsers();
  const existingIdx = all.findIndex(
    (u) => u.uid === uid || (email && u.email.toLowerCase() === email)
  );

  if (existingIdx >= 0) {
    const existing = all[existingIdx];
    const updated: PlatformUserRecord = {
      ...existing,
      uid,
      email: existing.email || email,
      username: username || existing.username,
      lastLoginAt: "Just now",
      lastLoginAtMs: Date.now(),
      meetingsCount,
      aiTokenLimitDaily: computeEffectiveDailyLimit(existing, systemConfig, email),
      aiTokensUsedToday: computeEffectiveTokensUsedToday(existing),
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
    lastLoginAtMs: Date.now(),
    meetingsCount,
    storageUsedBytes: 0,
    isBanned: false,
    aiTokenLimitDaily: computeEffectiveDailyLimit(null, systemConfig, email),
    hasCustomAiLimit: false,
    aiLimitUpdatedAtMs: 0,
    aiTokensUsedToday: 0,
    lastTokenResetDate: getUtcDateKey(),
  };

  const nextList = [newRecord, ...all];
  savePlatformUsers(nextList);
  return newRecord;
}

export function getAuditLogs(): AuditLogEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(AUDIT_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAuditLogs(logs: AuditLogEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(AUDIT_LOGS_STORAGE_KEY, JSON.stringify(logs.slice(0, 300)));
    emitAdminStorageEvent(AUDIT_LOGS_STORAGE_KEY);
  } catch {}
}

export function addAuditLog(
  entry: Omit<AuditLogEntry, "id" | "timestamp">
): AuditLogEntry {
  const nowMs = Date.now();
  const newLog: AuditLogEntry = {
    ...entry,
    id: `log-${nowMs}-${Math.random().toString(36).substring(2, 7)}`,
    timestamp: new Date(nowMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
    createdAtMs: nowMs,
  };
  const current = getAuditLogs();
  const updated = [newLog, ...current].slice(0, 300);
  saveAuditLogs(updated);
  return newLog;
}

export async function addAuditLogFirestore(
  entry: Omit<AuditLogEntry, "id" | "timestamp">
): Promise<AuditLogEntry> {
  const created = addAuditLog(entry);
  if (!db || !isFirebaseConfigured) return created;

  const logPath = `adminAuditLogs/${created.id}`;
  try {
    await setDoc(doc(db, "adminAuditLogs", created.id), {
      id: created.id,
      adminEmail: created.adminEmail.toLowerCase().trim().slice(0, 254),
      action: created.action.slice(0, 80),
      ...(created.targetUser
        ? { targetUser: created.targetUser.slice(0, 254) }
        : {}),
      details: created.details.slice(0, 2000),
      timestamp: created.timestamp.slice(0, 64),
      createdAtMs: created.createdAtMs || Date.now(),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn("Unable to write Firestore audit log:", err);
  }
  return created;
}

export function clearAuditLogs(): void {
  saveAuditLogs([]);
}

export async function clearAuditLogsFirestore(): Promise<void> {
  clearAuditLogs();
  if (!db || !isFirebaseConfigured) return;

  try {
    const snap = await getDocs(collection(db, "adminAuditLogs"));
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, "adminAuditLogs");
  }
}

export function getSubAdmins(): SubAdminRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SUBADMINS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    if (isFirebaseConfigured) {
      return parsed.filter((s: SubAdminRecord) => s.id !== "sub-seed-1");
    }
    return parsed;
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

export async function appointSubAdminFirestore(
  subAdmin: SubAdminRecord,
  adminEmail: string
): Promise<void> {
  const emailKey = subAdmin.email.toLowerCase().trim();
  const normalized: SubAdminRecord = {
    ...subAdmin,
    email: emailKey,
  };

  const next = [
    normalized,
    ...getSubAdmins().filter((s) => s.email.toLowerCase().trim() !== emailKey),
  ];
  saveSubAdmins(next);

  if (db && isFirebaseConfigured) {
    const basePayload = {
      id: normalized.id,
      email: emailKey,
      name: normalized.name.slice(0, 120),
      appointedBy: adminEmail.toLowerCase().trim().slice(0, 254),
      appointedAt: normalized.appointedAt,
      permissions: normalized.permissions,
      status: normalized.status,
      updatedAt: serverTimestamp(),
    };
    const fullPayload = normalized.targetUid
      ? { ...basePayload, targetUid: normalized.targetUid }
      : basePayload;

    try {
      await setDoc(doc(db, "subAdmins", emailKey), fullPayload);
    } catch (err) {
      const code = String((err as any)?.code || "").toLowerCase();
      const msg = String((err as any)?.message || err || "").toLowerCase();
      const isPerm =
        code.includes("permission-denied") || msg.includes("missing or insufficient permissions");
      if (isPerm && normalized.targetUid) {
        try {
          await setDoc(doc(db, "subAdmins", emailKey), basePayload);
        } catch (fallbackErr) {
          handleFirestoreError(fallbackErr, OperationType.WRITE, `subAdmins/${emailKey}`);
        }
      } else {
        handleFirestoreError(err, OperationType.WRITE, `subAdmins/${emailKey}`);
      }
    }
  }

  await addAuditLogFirestore({
    adminEmail,
    action: "SUBADMIN_PROMOTED",
    targetUser: emailKey,
    details: `Promoted ${emailKey} (${normalized.name}) to Sub-Admin with permissions: ${normalized.permissions.join(", ")}.`,
  });
}

export async function revokeSubAdminFirestore(
  subAdmin: SubAdminRecord,
  adminEmail: string
): Promise<void> {
  const emailKey = subAdmin.email.toLowerCase().trim();
  const next = getSubAdmins().filter(
    (s) => s.id !== subAdmin.id && s.email.toLowerCase().trim() !== emailKey
  );
  saveSubAdmins(next);

  if (db && isFirebaseConfigured) {
    try {
      await deleteDoc(doc(db, "subAdmins", emailKey));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `subAdmins/${emailKey}`);
    }
  }

  await addAuditLogFirestore({
    adminEmail,
    action: "SUBADMIN_REVOKED",
    targetUser: emailKey,
    details: `Revoked sub-admin privileges for ${emailKey} (${subAdmin.name}).`,
  });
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
    (u) => u.email.toLowerCase() === clean || u.uid === emailOrUid || u.uid.toLowerCase() === clean
  );
  return Boolean(found?.isBanned);
}

export function getUserAiUsage(emailOrUid?: string | null): {
  used: number;
  limit: number;
  isBanned: boolean;
  hasCustomAiLimit: boolean;
  systemDefaultDailyTokens: number;
  username: string;
} {
  const systemConfig = getSystemAiConfig();
  if (!emailOrUid) {
    const defaultLimit = systemConfig.defaultUserDailyTokens;
    return {
      used: 0,
      limit: defaultLimit,
      isBanned: false,
      hasCustomAiLimit: false,
      systemDefaultDailyTokens: defaultLimit,
      username: "Guest",
    };
  }
  const clean = emailOrUid.toLowerCase().trim();
  const users = getPlatformUsers();
  const found = users.find(
    (u) => u.email.toLowerCase() === clean || u.uid === emailOrUid || u.uid.toLowerCase() === clean
  );
  if (!found) {
    const fallbackLimit = computeEffectiveDailyLimit(null, systemConfig, clean);
    return {
      used: 0,
      limit: fallbackLimit,
      isBanned: false,
      hasCustomAiLimit: false,
      systemDefaultDailyTokens: systemConfig.defaultUserDailyTokens,
      username: clean.includes("@") ? clean.split("@")[0] : "User",
    };
  }
  const effectiveLimit = computeEffectiveDailyLimit(found, systemConfig, found.email);
  const effectiveUsed = computeEffectiveTokensUsedToday(found);
  return {
    used: effectiveUsed,
    limit: effectiveLimit,
    isBanned: found.isBanned,
    hasCustomAiLimit: Boolean(found.hasCustomAiLimit),
    systemDefaultDailyTokens: systemConfig.defaultUserDailyTokens,
    username: found.username,
  };
}

function buildResetErrorMessage(used: number, limit: number): string {
  const now = new Date();
  const nextUtcMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0
  );
  const diffMs = Math.max(0, nextUtcMidnight - now.getTime());
  const hoursLeft = Math.floor(diffMs / (1000 * 60 * 60));
  const minsLeft = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  return `Daily limit reached (${used}/${limit} tokens). Resets at 00:00 UTC (~${hoursLeft}h ${minsLeft}m remaining).`;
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
  const systemConfig = getSystemAiConfig();
  if (!emailOrUid) {
    return {
      allowed: true,
      remaining: systemConfig.defaultUserDailyTokens,
      used: 0,
      limit: systemConfig.defaultUserDailyTokens,
    };
  }
  const clean = emailOrUid.toLowerCase().trim();
  const users = getPlatformUsers();
  const idx = users.findIndex(
    (u) => u.email.toLowerCase() === clean || u.uid === emailOrUid || u.uid.toLowerCase() === clean
  );

  if (idx === -1) {
    const defaultLim = computeEffectiveDailyLimit(null, systemConfig, clean);
    if (tokens > defaultLim) {
      return {
        allowed: false,
        remaining: 0,
        used: 0,
        limit: defaultLim,
        error: buildResetErrorMessage(0, defaultLim),
      };
    }
    return {
      allowed: true,
      remaining: Math.max(0, defaultLim - tokens),
      used: tokens,
      limit: defaultLim,
    };
  }

  const user = users[idx];
  const effectiveLimit = computeEffectiveDailyLimit(user, systemConfig, user.email);
  const currentUsed = computeEffectiveTokensUsedToday(user);

  if (user.isBanned) {
    return {
      allowed: false,
      remaining: 0,
      used: currentUsed,
      limit: effectiveLimit,
      error: "Your account is currently suspended. AI assistant access is disabled.",
    };
  }

  if (currentUsed + tokens > effectiveLimit) {
    return {
      allowed: false,
      remaining: Math.max(0, effectiveLimit - currentUsed),
      used: currentUsed,
      limit: effectiveLimit,
      error: buildResetErrorMessage(currentUsed, effectiveLimit),
    };
  }

  const nextUsed = currentUsed + tokens;
  users[idx] = {
    ...user,
    aiTokenLimitDaily: effectiveLimit,
    aiTokensUsedToday: nextUsed,
    lastTokenResetDate: getUtcDateKey(),
  };
  savePlatformUsers(users);

  return {
    allowed: true,
    remaining: Math.max(0, effectiveLimit - nextUsed),
    used: nextUsed,
    limit: effectiveLimit,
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
  if (!uid || !db || !isFirebaseConfigured) {
    return consumeUserTokens(email || uid, tokens);
  }

  const today = getUtcDateKey();
  const userRef = doc(db, "users", uid);
  const sysRef = doc(db, "adminPortal", "systemConfig");

  try {
    const txResult = await runTransaction(db, async (tx) => {
      const [userSnap, sysSnap] = await Promise.all([tx.get(userRef), tx.get(sysRef)]);
      const sysCfg = sysSnap.exists() ? mapSystemConfigDoc(sysSnap.data()) : getSystemAiConfig();
      saveSystemAiConfig(sysCfg);

      if (!userSnap.exists()) {
        const defaultLimit = computeEffectiveDailyLimit(null, sysCfg, email);
        if (tokens > defaultLimit) {
          return {
            allowed: false,
            remaining: 0,
            used: 0,
            limit: defaultLimit,
            error: buildResetErrorMessage(0, defaultLimit),
          };
        }
        return {
          allowed: true,
          remaining: Math.max(0, defaultLimit - tokens),
          used: tokens,
          limit: defaultLimit,
        };
      }

      const mapped = mapFirestoreDocToPlatformUser(uid, userSnap.data(), sysCfg);
      const effectiveLimit = computeEffectiveDailyLimit(mapped, sysCfg, email || mapped.email);
      const currentUsed = computeEffectiveTokensUsedToday(mapped);

      if (mapped.isBanned) {
        return {
          allowed: false,
          remaining: 0,
          used: currentUsed,
          limit: effectiveLimit,
          error: "Your account is currently suspended. AI assistant access is disabled.",
        };
      }

      if (currentUsed + tokens > effectiveLimit) {
        return {
          allowed: false,
          remaining: Math.max(0, effectiveLimit - currentUsed),
          used: currentUsed,
          limit: effectiveLimit,
          error: buildResetErrorMessage(currentUsed, effectiveLimit),
        };
      }

      const nextUsed = currentUsed + tokens;
      tx.update(userRef, {
        aiTokensUsedToday: nextUsed,
        lastTokenResetDate: today,
        updatedAt: serverTimestamp(),
      });

      const updatedCached: PlatformUserRecord = {
        ...mapped,
        aiTokenLimitDaily: effectiveLimit,
        aiTokensUsedToday: nextUsed,
        lastTokenResetDate: today,
      };
      const cachedList = getPlatformUsers();
      const idx = cachedList.findIndex((u) => u.uid === uid);
      if (idx >= 0) cachedList[idx] = updatedCached;
      else cachedList.unshift(updatedCached);
      savePlatformUsers(cachedList);

      return {
        allowed: true,
        remaining: Math.max(0, effectiveLimit - nextUsed),
        used: nextUsed,
        limit: effectiveLimit,
      };
    });

    return txResult;
  } catch (err) {
    console.warn("Firestore token transaction fallback to local check:", err);
    return consumeUserTokens(email || uid, tokens);
  }
}

export async function setUserBanStatusFirestore(
  uid: string,
  isBanned: boolean,
  adminEmail: string,
  fallbackUser?: { email?: string; username?: string }
): Promise<PlatformUserRecord | null> {
  const users = getPlatformUsers();
  const idx = users.findIndex((u) => u.uid === uid || u.email === uid);
  const targetEmail = (idx >= 0 ? users[idx].email : fallbackUser?.email) || uid;
  const targetName = (idx >= 0 ? users[idx].username : fallbackUser?.username) || targetEmail;

  if (db && isFirebaseConfigured) {
    try {
      await updateDoc(doc(db, "users", uid), {
        isBanned,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  }

  let updated: PlatformUserRecord | null = null;
  if (idx >= 0) {
    updated = { ...users[idx], isBanned };
    users[idx] = updated;
    savePlatformUsers(users);
  }

  await addAuditLogFirestore({
    adminEmail,
    action: isBanned ? "USER_BANNED" : "USER_UNBANNED",
    targetUser: targetEmail,
    details: `User ${targetEmail} (${targetName}) ${
      isBanned ? "suspended from platform" : "ban lifted and access restored"
    }.`,
  });

  return updated;
}

export async function deletePlatformUserFirestore(
  uid: string,
  adminEmail: string,
  fallbackUser?: { email?: string; username?: string }
): Promise<{ success: boolean; deletedEmail?: string }> {
  const users = getPlatformUsers();
  const found = users.find((u) => u.uid === uid || u.email === uid);
  const targetEmail = found?.email || fallbackUser?.email || uid;
  const targetName = found?.username || fallbackUser?.username || targetEmail;

  if (db && isFirebaseConfigured) {
    try {
      await deleteDoc(doc(db, "users", uid));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
    }
  }

  const remaining = users.filter((u) => u.uid !== uid && u.email !== uid);
  savePlatformUsers(remaining);

  await addAuditLogFirestore({
    adminEmail,
    action: "USER_DELETED",
    targetUser: targetEmail,
    details: `User account ${targetEmail} (${targetName}) and associated platform profile deleted.`,
  });

  return { success: true, deletedEmail: targetEmail };
}

export async function updateUserAiTokenLimitFirestore(
  uid: string,
  newLimit: number,
  adminEmail: string,
  fallbackUser?: { email?: string; previousLimit?: number }
): Promise<PlatformUserRecord | null> {
  const sanitizedLimit = Math.max(0, Math.min(1000000, Math.floor(newLimit)));
  const users = getPlatformUsers();
  const idx = users.findIndex((u) => u.uid === uid || u.email === uid);
  const targetEmail = (idx >= 0 ? users[idx].email : fallbackUser?.email) || uid;
  const previousLimit =
    idx >= 0 ? users[idx].aiTokenLimitDaily : fallbackUser?.previousLimit ?? 200;
  const nowMs = Date.now();

  if (db && isFirebaseConfigured) {
    try {
      await updateDoc(doc(db, "users", uid), {
        aiTokenLimitDaily: sanitizedLimit,
        hasCustomAiLimit: true,
        aiLimitUpdatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  }

  let updated: PlatformUserRecord | null = null;
  if (idx >= 0) {
    updated = {
      ...users[idx],
      aiTokenLimitDaily: sanitizedLimit,
      hasCustomAiLimit: true,
      aiLimitUpdatedAtMs: nowMs,
    };
    users[idx] = updated;
    savePlatformUsers(users);
  }

  await addAuditLogFirestore({
    adminEmail,
    action: "AI_LIMIT_MODIFIED",
    targetUser: targetEmail,
    details: `Custom daily token limit for ${targetEmail} updated from ${previousLimit} to ${sanitizedLimit} tokens.`,
  });

  return updated;
}

export async function resetUserAiTokensUsedFirestore(
  uid: string,
  adminEmail: string,
  fallbackUser?: { email?: string }
): Promise<PlatformUserRecord | null> {
  const users = getPlatformUsers();
  const idx = users.findIndex((u) => u.uid === uid || u.email === uid);
  const targetEmail = (idx >= 0 ? users[idx].email : fallbackUser?.email) || uid;
  const today = getUtcDateKey();

  if (db && isFirebaseConfigured) {
    try {
      await updateDoc(doc(db, "users", uid), {
        aiTokensUsedToday: 0,
        lastTokenResetDate: today,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  }

  let updated: PlatformUserRecord | null = null;
  if (idx >= 0) {
    updated = {
      ...users[idx],
      aiTokensUsedToday: 0,
      lastTokenResetDate: today,
    };
    users[idx] = updated;
    savePlatformUsers(users);
  }

  await addAuditLogFirestore({
    adminEmail,
    action: "AI_TOKENS_RESET",
    targetUser: targetEmail,
    details: `Reset daily AI tokens used to 0 for ${targetEmail}.`,
  });

  return updated;
}

export async function updateAllUsersAiTokenLimitFirestore(
  newLimit: number,
  adminEmail: string
): Promise<SystemAiConfig> {
  const sanitizedLimit = Math.max(0, Math.min(1000000, Math.floor(newLimit)));
  const nowMs = Date.now();
  const nextConfig: SystemAiConfig = {
    defaultUserDailyTokens: sanitizedLimit,
    superAdminDailyTokens: 100000,
    tokensPerMessage: TOKENS_PER_MESSAGE,
    systemLimitUpdatedAtMs: nowMs,
    updatedBy: adminEmail.toLowerCase().trim(),
  };

  if (db && isFirebaseConfigured) {
    try {
      await setDoc(doc(db, "adminPortal", "systemConfig"), {
        ...nextConfig,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, "adminPortal/systemConfig");
    }

    try {
      const usersSnap = await getDocs(collection(db, "users"));
      const nonSuperDocs = usersSnap.docs.filter((d) => {
        const email = String(d.data()?.email || "").toLowerCase().trim();
        return !isSuperAdminEmail(email);
      });
      for (let i = 0; i < nonSuperDocs.length; i += 400) {
        const batch = writeBatch(db);
        nonSuperDocs.slice(i, i + 400).forEach((d) => {
          batch.update(d.ref, {
            aiTokenLimitDaily: sanitizedLimit,
            hasCustomAiLimit: false,
            aiLimitUpdatedAtMs: nowMs,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, "users");
    }
  }

  saveSystemAiConfig(nextConfig);

  const users = getPlatformUsers().map((u) =>
    isSuperAdminEmail(u.email)
      ? u
      : {
          ...u,
          aiTokenLimitDaily: sanitizedLimit,
          hasCustomAiLimit: false,
          aiLimitUpdatedAtMs: nowMs,
        }
  );
  savePlatformUsers(users);

  await addAuditLogFirestore({
    adminEmail,
    action: "AI_LIMIT_BULK_MODIFIED",
    targetUser: "ALL_USERS",
    details: `Updated system-wide daily AI token limit to ${sanitizedLimit} tokens for all users.`,
  });

  return nextConfig;
}

// --- Real-Time Firestore Listeners ---

export function subscribeSystemAiConfigFirestore(
  onData: (cfg: SystemAiConfig) => void,
  onError?: (err: Error) => void
): () => void {
  if (!db || !isFirebaseConfigured) {
    onData(getSystemAiConfig());
    return () => {};
  }

  return onSnapshot(
    doc(db, "adminPortal", "systemConfig"),
    (snap) => {
      const cfg = snap.exists()
        ? mapSystemConfigDoc(snap.data())
        : DEFAULT_SYSTEM_AI_CONFIG;
      saveSystemAiConfig(cfg);
      onData(cfg);
    },
    (err) => {
      console.warn("Firestore systemConfig listener error:", err);
      onError?.(err as Error);
    }
  );
}

export function subscribeAllPlatformUsersFirestore(
  onData: (users: PlatformUserRecord[], systemConfig: SystemAiConfig) => void,
  onError?: (err: Error) => void
): () => void {
  if (!db || !isFirebaseConfigured) {
    onData(getPlatformUsers(), getSystemAiConfig());
    return () => {};
  }

  let latestSystemCfg = getSystemAiConfig();
  let rawDocs: Array<{ id: string; data: DocumentData }> | null = null;

  const emitCombined = () => {
    if (!rawDocs) return;
    const mapped = rawDocs
      .map((entry) => mapFirestoreDocToPlatformUser(entry.id, entry.data, latestSystemCfg))
      .sort((a, b) => (b.lastLoginAtMs || 0) - (a.lastLoginAtMs || 0));
    savePlatformUsers(mapped);
    onData(mapped, latestSystemCfg);
  };

  const unsubSys = onSnapshot(
    doc(db, "adminPortal", "systemConfig"),
    (snap) => {
      latestSystemCfg = snap.exists()
        ? mapSystemConfigDoc(snap.data())
        : DEFAULT_SYSTEM_AI_CONFIG;
      saveSystemAiConfig(latestSystemCfg);
      emitCombined();
    },
    (err) => {
      onError?.(err as Error);
    }
  );

  const unsubUsers = onSnapshot(
    collection(db, "users"),
    (snapshot) => {
      rawDocs = snapshot.docs.map((d) => ({ id: d.id, data: d.data() }));
      emitCombined();
    },
    (err) => {
      console.warn("Firestore users collection listener error:", err);
      onError?.(err as Error);
    }
  );

  return () => {
    unsubSys();
    unsubUsers();
  };
}

export function subscribeAuditLogsFirestore(
  onData: (logs: AuditLogEntry[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!db || !isFirebaseConfigured) {
    onData(getAuditLogs());
    return () => {};
  }

  const q = query(
    collection(db, "adminAuditLogs"),
    orderBy("createdAtMs", "desc"),
    limit(200)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const mapped: AuditLogEntry[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          adminEmail: String(data.adminEmail || ""),
          action: String(data.action || ""),
          targetUser: typeof data.targetUser === "string" ? data.targetUser : undefined,
          details: String(data.details || ""),
          timestamp: String(data.timestamp || ""),
          createdAtMs:
            typeof data.createdAtMs === "number"
              ? data.createdAtMs
              : getFirestoreTimestampMs(data.createdAt),
        };
      });
      saveAuditLogs(mapped);
      onData(mapped);
    },
    (err) => {
      console.warn("Firestore audit logs listener error:", err);
      onError?.(err as Error);
    }
  );
}

function mapSubAdminDoc(docId: string, data: DocumentData): SubAdminRecord {
  return {
    id: String(data.id || docId),
    email: String(data.email || docId).toLowerCase(),
    ...(typeof data.targetUid === "string" && data.targetUid.trim()
      ? { targetUid: data.targetUid.trim() }
      : {}),
    name: String(data.name || ""),
    appointedBy: String(data.appointedBy || ""),
    appointedAt: String(data.appointedAt || ""),
    permissions: Array.isArray(data.permissions)
      ? (data.permissions as SubAdminPermission[])
      : [],
    status: data.status === "suspended" ? "suspended" : "active",
  };
}

export function subscribeSubAdminsFirestore(
  onData: (subAdmins: SubAdminRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!db || !isFirebaseConfigured) {
    onData(getSubAdmins());
    return () => {};
  }

  return onSnapshot(
    collection(db, "subAdmins"),
    (snapshot) => {
      const mapped = snapshot.docs.map((d) => mapSubAdminDoc(d.id, d.data()));
      saveSubAdmins(mapped);
      onData(mapped);
    },
    (err) => {
      console.warn("Firestore subAdmins listener error:", err);
      onError?.(err as Error);
    }
  );
}

export function subscribeOwnSubAdminDocFirestore(
  email: string | null | undefined,
  onData: (subAdmin: SubAdminRecord | null) => void,
  onError?: (err: Error) => void
): () => void {
  const cleanEmail = (email || "").toLowerCase().trim();
  if (!cleanEmail || !db || !isFirebaseConfigured) {
    const found = getSubAdmins().find((s) => s.email.toLowerCase().trim() === cleanEmail) || null;
    onData(found);
    return () => {};
  }

  return onSnapshot(
    doc(db, "subAdmins", cleanEmail),
    (snap) => {
      if (snap.exists()) {
        const mapped = mapSubAdminDoc(snap.id, snap.data());
        const nextSubs = [
          mapped,
          ...getSubAdmins().filter((s) => s.email.toLowerCase().trim() !== cleanEmail),
        ];
        saveSubAdmins(nextSubs);
        onData(mapped);
      } else {
        const nextSubs = getSubAdmins().filter((s) => s.email.toLowerCase().trim() !== cleanEmail);
        saveSubAdmins(nextSubs);
        onData(null);
      }
    },
    (err) => {
      console.warn("Firestore own subAdmin doc listener error:", err);
      onError?.(err as Error);
    }
  );
}

export function subscribeUserAccountQuotaState(
  uid: string | null | undefined,
  email: string | null | undefined,
  onUpdate: (state: UserLiveQuotaState) => void,
  onError?: (err: Error) => void
): () => void {
  const cleanEmail = (email || "").toLowerCase().trim();
  const buildFromLocal = (): UserLiveQuotaState => {
    const usage = getUserAiUsage(email || uid);
    const adminCheck = checkUserIsAdmin(cleanEmail);
    return {
      uid: uid || undefined,
      email: cleanEmail,
      username: usage.username,
      used: usage.used,
      limit: usage.limit,
      remaining: Math.max(0, usage.limit - usage.used),
      isBanned: usage.isBanned,
      hasCustomAiLimit: usage.hasCustomAiLimit,
      systemDefaultDailyTokens: usage.systemDefaultDailyTokens,
      tokensPerMessage: TOKENS_PER_MESSAGE,
      subAdminRecord: adminCheck.subAdminRecord || null,
    };
  };

  if (!uid || !db || !isFirebaseConfigured) {
    onUpdate(buildFromLocal());
    return () => {};
  }

  let disposed = false;
  let latestUserData: DocumentData | null = null;
  let latestSystemCfg = getSystemAiConfig();
  let latestSubAdmin: SubAdminRecord | null =
    getSubAdmins().find((s) => s.email.toLowerCase().trim() === cleanEmail && s.status === "active") ||
    null;

  const emitState = () => {
    if (disposed) return;
    const mappedUser = latestUserData
      ? mapFirestoreDocToPlatformUser(uid, latestUserData, latestSystemCfg)
      : null;

    if (mappedUser) {
      const cached = getPlatformUsers();
      const idx = cached.findIndex((u) => u.uid === uid);
      if (idx >= 0) cached[idx] = mappedUser;
      else cached.unshift(mappedUser);
      savePlatformUsers(cached);
    }

    const limitVal = computeEffectiveDailyLimit(mappedUser, latestSystemCfg, cleanEmail);
    const usedVal = computeEffectiveTokensUsedToday(mappedUser);

    onUpdate({
      uid,
      email: cleanEmail || mappedUser?.email || "",
      username: mappedUser?.username || cleanEmail.split("@")[0] || "User",
      used: usedVal,
      limit: limitVal,
      remaining: Math.max(0, limitVal - usedVal),
      isBanned: Boolean(mappedUser?.isBanned),
      hasCustomAiLimit: Boolean(mappedUser?.hasCustomAiLimit),
      systemDefaultDailyTokens: latestSystemCfg.defaultUserDailyTokens,
      tokensPerMessage: latestSystemCfg.tokensPerMessage || TOKENS_PER_MESSAGE,
      subAdminRecord: latestSubAdmin,
    });
  };

  const unsubUser = onSnapshot(
    doc(db, "users", uid),
    (snap) => {
      latestUserData = snap.exists() ? snap.data() : null;
      emitState();
    },
    (err) => {
      console.warn("User quota listener error:", err);
      onError?.(err as Error);
    }
  );

  const unsubSystem = onSnapshot(
    doc(db, "adminPortal", "systemConfig"),
    (snap) => {
      latestSystemCfg = snap.exists()
        ? mapSystemConfigDoc(snap.data())
        : DEFAULT_SYSTEM_AI_CONFIG;
      saveSystemAiConfig(latestSystemCfg);
      emitState();
    },
    (err) => {
      console.warn("User systemConfig listener error:", err);
    }
  );

  let unsubSubAdmin: () => void = () => {};
  let subRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let subAdminFailed = false;

  const attachSubAdminListener = () => {
    if (disposed || !db || !cleanEmail || isSuperAdminEmail(cleanEmail)) return;
    unsubSubAdmin();
    subAdminFailed = false;
    unsubSubAdmin = onSnapshot(
      doc(db, "subAdmins", cleanEmail),
      (snap) => {
        if (snap.exists()) {
          latestSubAdmin = mapSubAdminDoc(snap.id, snap.data());
          const nextSubs = [
            latestSubAdmin,
            ...getSubAdmins().filter((s) => s.email.toLowerCase().trim() !== cleanEmail),
          ];
          saveSubAdmins(nextSubs);
        } else {
          latestSubAdmin = null;
          const nextSubs = getSubAdmins().filter(
            (s) => s.email.toLowerCase().trim() !== cleanEmail
          );
          saveSubAdmins(nextSubs);
        }
        emitState();
      },
      () => {
        subAdminFailed = true;
        if (!disposed && !subRetryTimer) {
          subRetryTimer = setTimeout(() => {
            subRetryTimer = null;
            attachSubAdminListener();
          }, 15000);
        }
      }
    );
  };

  attachSubAdminListener();

  const handleWindowFocus = () => {
    if (subAdminFailed && !disposed) {
      attachSubAdminListener();
    }
  };
  const handleLocalAdminSync = () => {
    if (disposed || !cleanEmail || isSuperAdminEmail(cleanEmail)) return;
    const localFound =
      getSubAdmins().find(
        (s) => s.email.toLowerCase().trim() === cleanEmail && s.status === "active"
      ) || null;
    if (localFound && (!latestSubAdmin || latestSubAdmin.status !== localFound.status)) {
      latestSubAdmin = localFound;
      emitState();
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("focus", handleWindowFocus);
    window.addEventListener("vinxa_admin_sync", handleLocalAdminSync);
  }

  return () => {
    disposed = true;
    if (subRetryTimer) clearTimeout(subRetryTimer);
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", handleWindowFocus);
      window.removeEventListener("vinxa_admin_sync", handleLocalAdminSync);
    }
    unsubUser();
    unsubSystem();
    unsubSubAdmin();
  };
}

export async function refreshAdminSnapshotOnceFirestore(
  callerEmail?: string
): Promise<{
  users: PlatformUserRecord[];
  systemConfig: SystemAiConfig;
  auditLogs: AuditLogEntry[];
  subAdmins: SubAdminRecord[];
}> {
  if (!db || !isFirebaseConfigured) {
    return {
      users: getPlatformUsers(),
      systemConfig: getSystemAiConfig(),
      auditLogs: getAuditLogs(),
      subAdmins: getSubAdmins(),
    };
  }

  const cleanCaller = (callerEmail || "").toLowerCase().trim();
  const callerIsSuper = isSuperAdminEmail(cleanCaller);

  const [sysSnap, usersSnap, logsSnap, subSnap, ownSubSnap] = await Promise.all([
    getDoc(doc(db, "adminPortal", "systemConfig")).catch(() => null),
    getDocs(collection(db, "users")).catch(() => null),
    getDocs(query(collection(db, "adminAuditLogs"), orderBy("createdAtMs", "desc"), limit(200))).catch(
      () => null
    ),
    callerIsSuper ? getDocs(collection(db, "subAdmins")).catch(() => null) : Promise.resolve(null),
    !callerIsSuper && cleanCaller
      ? getDoc(doc(db, "subAdmins", cleanCaller)).catch(() => null)
      : Promise.resolve(null),
  ]);

  const systemConfig =
    sysSnap && sysSnap.exists() ? mapSystemConfigDoc(sysSnap.data()) : getSystemAiConfig();
  saveSystemAiConfig(systemConfig);

  const users = usersSnap
    ? usersSnap.docs
        .map((d) => mapFirestoreDocToPlatformUser(d.id, d.data(), systemConfig))
        .sort((a, b) => (b.lastLoginAtMs || 0) - (a.lastLoginAtMs || 0))
    : getPlatformUsers();
  if (usersSnap) savePlatformUsers(users);

  const auditLogs: AuditLogEntry[] = logsSnap
    ? logsSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          adminEmail: String(data.adminEmail || ""),
          action: String(data.action || ""),
          targetUser: typeof data.targetUser === "string" ? data.targetUser : undefined,
          details: String(data.details || ""),
          timestamp: String(data.timestamp || ""),
          createdAtMs:
            typeof data.createdAtMs === "number"
              ? data.createdAtMs
              : getFirestoreTimestampMs(data.createdAt),
        };
      })
    : getAuditLogs();
  if (logsSnap) saveAuditLogs(auditLogs);

  let subAdmins: SubAdminRecord[] = getSubAdmins();
  if (subSnap) {
    subAdmins = subSnap.docs.map((d) => mapSubAdminDoc(d.id, d.data()));
    saveSubAdmins(subAdmins);
  } else if (ownSubSnap) {
    if (ownSubSnap.exists()) {
      const mappedOwn = mapSubAdminDoc(ownSubSnap.id, ownSubSnap.data());
      subAdmins = [
        mappedOwn,
        ...subAdmins.filter((s) => s.email.toLowerCase().trim() !== cleanCaller),
      ];
    } else if (cleanCaller) {
      subAdmins = subAdmins.filter((s) => s.email.toLowerCase().trim() !== cleanCaller);
    }
    saveSubAdmins(subAdmins);
  }

  return { users, systemConfig, auditLogs, subAdmins };
}

// Synchronous wrappers kept for backward compatibility with existing callers
export function setUserBanStatus(
  uid: string,
  isBanned: boolean,
  adminEmail: string
): PlatformUserRecord | null {
  void setUserBanStatusFirestore(uid, isBanned, adminEmail);
  return getPlatformUsers().find((u) => u.uid === uid || u.email === uid) || null;
}

export function deletePlatformUser(
  uid: string,
  adminEmail: string
): { success: boolean; deletedEmail?: string } {
  const found = getPlatformUsers().find((u) => u.uid === uid || u.email === uid);
  void deletePlatformUserFirestore(uid, adminEmail, found);
  return { success: true, deletedEmail: found?.email };
}

export function updateUserAiTokenLimit(
  uid: string,
  newLimit: number,
  adminEmail: string
): PlatformUserRecord | null {
  const found = getPlatformUsers().find((u) => u.uid === uid || u.email === uid);
  void updateUserAiTokenLimitFirestore(uid, newLimit, adminEmail, {
    email: found?.email,
    previousLimit: found?.aiTokenLimitDaily,
  });
  return getPlatformUsers().find((u) => u.uid === uid || u.email === uid) || null;
}

export function resetUserAiTokensUsed(
  uid: string,
  adminEmail: string
): PlatformUserRecord | null {
  const found = getPlatformUsers().find((u) => u.uid === uid || u.email === uid);
  void resetUserAiTokensUsedFirestore(uid, adminEmail, found);
  return getPlatformUsers().find((u) => u.uid === uid || u.email === uid) || null;
}

export function updateAllUsersAiTokenLimit(
  newLimit: number,
  adminEmail: string
): PlatformUserRecord[] {
  void updateAllUsersAiTokenLimitFirestore(newLimit, adminEmail);
  return getPlatformUsers();
}
