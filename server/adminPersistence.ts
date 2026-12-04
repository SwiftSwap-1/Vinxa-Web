import fs from "fs";
import path from "path";
import {
  SUPER_ADMIN_EMAILS,
  type AuditLogEntry,
  type PlatformUserRecord,
  type SubAdminPermission,
  type SubAdminRecord,
} from "../src/types/admin";

interface AdminStoreFileShape {
  users: PlatformUserRecord[];
  subAdmins: SubAdminRecord[];
  auditLogs: AuditLogEntry[];
  lastTokenResetDate?: string;
}

const DATA_DIR = path.resolve(process.cwd(), ".data");
const ADMIN_STORE_PATH = path.join(DATA_DIR, "admin-store.json");

const LEGACY_SEED_USER_IDS = new Set([
  "user-super-1",
  "user-super-2",
  "user-3",
  "user-4",
]);
const LEGACY_SEED_LOG_IDS = new Set(["log-seed-1"]);
const LEGACY_SEED_SUBADMIN_IDS = new Set(["sub-seed-1"]);

const ALL_PERMISSIONS: SubAdminPermission[] = [
  "view_users",
  "ban_users",
  "delete_data",
  "manage_ai_limits",
  "send_mails",
  "view_audit_logs",
];

let store: AdminStoreFileShape = {
  users: [],
  subAdmins: [],
  auditLogs: [],
  lastTokenResetDate: new Date().toISOString().split("T")[0],
};

function todayUtcDate(): string {
  return new Date().toISOString().split("T")[0];
}

function loadAdminStoreFromDisk() {
  try {
    if (!fs.existsSync(ADMIN_STORE_PATH)) return;
    const raw = fs.readFileSync(ADMIN_STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<AdminStoreFileShape>;
    if (parsed && typeof parsed === "object") {
      store = {
        users: Array.isArray(parsed.users)
          ? parsed.users.filter((u) => u && typeof u.uid === "string" && !LEGACY_SEED_USER_IDS.has(u.uid))
          : [],
        subAdmins: Array.isArray(parsed.subAdmins)
          ? parsed.subAdmins.filter((s) => s && typeof s.id === "string" && !LEGACY_SEED_SUBADMIN_IDS.has(s.id))
          : [],
        auditLogs: Array.isArray(parsed.auditLogs)
          ? parsed.auditLogs.filter((l) => l && typeof l.id === "string" && !LEGACY_SEED_LOG_IDS.has(l.id))
          : [],
        lastTokenResetDate:
          typeof parsed.lastTokenResetDate === "string"
            ? parsed.lastTokenResetDate
            : todayUtcDate(),
      };
    }
  } catch (err) {
    console.warn("Unable to load admin store, starting clean:", err);
  }
}

let diskPersistenceEnabled = true;

function saveAdminStoreToDisk() {
  if (!diskPersistenceEnabled) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(ADMIN_STORE_PATH, JSON.stringify(store, null, 2), "utf-8");
  } catch (err) {
    console.warn("Unable to persist admin store:", err);
  }
}

function ensureDailyReset(): boolean {
  const today = todayUtcDate();
  if (store.lastTokenResetDate !== today) {
    store.lastTokenResetDate = today;
    store.users = store.users.map((u) => ({ ...u, aiTokensUsedToday: 0 }));
    saveAdminStoreToDisk();
    return true;
  }
  return false;
}

loadAdminStoreFromDisk();

export function setAdminPersistenceEnabledForTests(enabled: boolean): void {
  diskPersistenceEnabled = enabled;
}

export function resetAdminStoreMemoryForTests(): void {
  store = {
    users: [],
    subAdmins: [],
    auditLogs: [],
    lastTokenResetDate: todayUtcDate(),
  };
}

export function normalizeEmail(email?: string | null): string {
  return String(email || "").toLowerCase().trim();
}

export function checkAdminAuthorizationServer(email?: string | null): {
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isSubAdmin: boolean;
  subAdminRecord?: SubAdminRecord;
  permissions: SubAdminPermission[];
} {
  const clean = normalizeEmail(email);
  if (!clean) {
    return {
      isAdmin: false,
      isSuperAdmin: false,
      isSubAdmin: false,
      permissions: [],
    };
  }
  if (SUPER_ADMIN_EMAILS.includes(clean)) {
    return {
      isAdmin: true,
      isSuperAdmin: true,
      isSubAdmin: false,
      permissions: [...ALL_PERMISSIONS],
    };
  }
  const found = store.subAdmins.find(
    (s) => normalizeEmail(s.email) === clean && s.status === "active"
  );
  if (found) {
    return {
      isAdmin: true,
      isSuperAdmin: false,
      isSubAdmin: true,
      subAdminRecord: found,
      permissions: Array.isArray(found.permissions) ? found.permissions : [],
    };
  }
  return {
    isAdmin: false,
    isSuperAdmin: false,
    isSubAdmin: false,
    permissions: [],
  };
}

export function appendAuditLogServer(
  entry: Omit<AuditLogEntry, "id" | "timestamp">
): AuditLogEntry {
  const log: AuditLogEntry = {
    ...entry,
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  };
  store.auditLogs = [log, ...store.auditLogs].slice(0, 300);
  saveAdminStoreToDisk();
  return log;
}

export function clearAuditLogsServer(): void {
  store.auditLogs = [];
  saveAdminStoreToDisk();
}

export function upsertPlatformUserServer(params: {
  uid: string;
  email: string;
  username?: string;
  meetingsCount?: number;
  storageUsedBytes?: number;
}): PlatformUserRecord {
  ensureDailyReset();
  const cleanEmail = normalizeEmail(params.email);
  const uid = String(params.uid || `user-${cleanEmail}`).trim();
  const username =
    String(params.username || "").trim() ||
    cleanEmail.split("@")[0] ||
    "User";

  const existingIdx = store.users.findIndex(
    (u) => normalizeEmail(u.email) === cleanEmail || u.uid === uid
  );
  const authInfo = checkAdminAuthorizationServer(cleanEmail);
  const defaultLimit = authInfo.isSuperAdmin ? 100000 : 200;

  if (existingIdx >= 0) {
    const prev = store.users[existingIdx];
    const updated: PlatformUserRecord = {
      ...prev,
      uid: uid.startsWith("user-") && !prev.uid.startsWith("user-") ? prev.uid : uid,
      email: cleanEmail || prev.email,
      username: username || prev.username,
      lastLoginAt: "Just now",
      meetingsCount:
        typeof params.meetingsCount === "number"
          ? Math.max(prev.meetingsCount, params.meetingsCount)
          : prev.meetingsCount,
      storageUsedBytes:
        typeof params.storageUsedBytes === "number"
          ? Math.max(prev.storageUsedBytes, params.storageUsedBytes)
          : prev.storageUsedBytes,
      isSubAdmin: authInfo.isSubAdmin,
    };
    store.users[existingIdx] = updated;
    saveAdminStoreToDisk();
    return updated;
  }

  const created: PlatformUserRecord = {
    uid,
    email: cleanEmail,
    username,
    createdAt: todayUtcDate(),
    lastLoginAt: "Just now",
    meetingsCount: typeof params.meetingsCount === "number" ? params.meetingsCount : 0,
    storageUsedBytes:
      typeof params.storageUsedBytes === "number" ? params.storageUsedBytes : 0,
    isBanned: false,
    aiTokenLimitDaily: defaultLimit,
    aiTokensUsedToday: 0,
    ...(authInfo.isSubAdmin ? { isSubAdmin: true } : {}),
  };
  store.users = [created, ...store.users];
  saveAdminStoreToDisk();
  return created;
}

export function bootstrapAdminStateServer(params: {
  uid: string;
  email: string;
  username?: string;
  meetingsCount?: number;
  storageUsedBytes?: number;
}) {
  const self = upsertPlatformUserServer(params);
  const auth = checkAdminAuthorizationServer(params.email);

  if (!auth.isAdmin) {
    return {
      self,
      ...auth,
      users: [] as PlatformUserRecord[],
      subAdmins: [] as SubAdminRecord[],
      auditLogs: [] as AuditLogEntry[],
    };
  }

  const users = store.users.map((u) => {
    const uAuth = checkAdminAuthorizationServer(u.email);
    return uAuth.isSubAdmin ? { ...u, isSubAdmin: true } : { ...u, isSubAdmin: false };
  });

  return {
    self,
    ...auth,
    users,
    subAdmins: [...store.subAdmins],
    auditLogs:
      auth.isSuperAdmin || auth.permissions.includes("view_audit_logs")
        ? [...store.auditLogs]
        : [],
  };
}

export function appointSubAdminServer(
  adminEmail: string,
  payload: { email: string; name: string; permissions: SubAdminPermission[] }
): SubAdminRecord {
  const cleanTargetEmail = normalizeEmail(payload.email);
  const cleanName = String(payload.name || "").trim() || cleanTargetEmail.split("@")[0];
  const validPerms = Array.isArray(payload.permissions)
    ? payload.permissions.filter((p): p is SubAdminPermission => ALL_PERMISSIONS.includes(p))
    : [];

  const existingIdx = store.subAdmins.findIndex(
    (s) => normalizeEmail(s.email) === cleanTargetEmail
  );

  const record: SubAdminRecord = {
    id: existingIdx >= 0 ? store.subAdmins[existingIdx].id : `sub-${Date.now()}`,
    email: cleanTargetEmail,
    name: cleanName,
    appointedBy: normalizeEmail(adminEmail) || adminEmail,
    appointedAt: todayUtcDate(),
    permissions: validPerms,
    status: "active",
  };

  if (existingIdx >= 0) {
    store.subAdmins[existingIdx] = record;
  } else {
    store.subAdmins = [record, ...store.subAdmins];
  }

  // Ensure the promoted sub-admin appears in users list too if not already present
  const userIdx = store.users.findIndex((u) => normalizeEmail(u.email) === cleanTargetEmail);
  if (userIdx >= 0) {
    store.users[userIdx] = { ...store.users[userIdx], isSubAdmin: true };
  }

  saveAdminStoreToDisk();

  appendAuditLogServer({
    adminEmail,
    action: "SUBADMIN_PROMOTED",
    targetUser: cleanTargetEmail,
    details: `Promoted ${cleanTargetEmail} (${cleanName}) to Sub-Admin with permissions: ${validPerms.join(
      ", "
    )}.`,
  });

  return record;
}

export function revokeSubAdminServer(
  adminEmail: string,
  idOrEmail: string
): SubAdminRecord | null {
  const needle = idOrEmail.trim();
  const needleLower = normalizeEmail(needle);
  const target = store.subAdmins.find(
    (s) => s.id === needle || normalizeEmail(s.email) === needleLower
  );
  if (!target) return null;

  store.subAdmins = store.subAdmins.filter((s) => s.id !== target.id);
  const targetEmail = normalizeEmail(target.email);
  store.users = store.users.map((u) =>
    normalizeEmail(u.email) === targetEmail ? { ...u, isSubAdmin: false } : u
  );
  saveAdminStoreToDisk();

  appendAuditLogServer({
    adminEmail,
    action: "SUBADMIN_REVOKED",
    targetUser: target.email,
    details: `Revoked sub-admin privileges for ${target.email} (${target.name}).`,
  });

  return target;
}

export function setUserBanStatusServer(
  adminEmail: string,
  uidOrEmail: string,
  isBanned: boolean
): PlatformUserRecord | null {
  const needleLower = normalizeEmail(uidOrEmail);
  const idx = store.users.findIndex(
    (u) => u.uid === uidOrEmail || normalizeEmail(u.email) === needleLower
  );
  if (idx === -1) return null;

  const user = store.users[idx];
  const updated: PlatformUserRecord = { ...user, isBanned };
  store.users[idx] = updated;
  saveAdminStoreToDisk();

  appendAuditLogServer({
    adminEmail,
    action: isBanned ? "USER_BANNED" : "USER_UNBANNED",
    targetUser: user.email,
    details: `User ${user.email} (${user.username}) ${
      isBanned ? "suspended from platform" : "ban lifted and access restored"
    }.`,
  });

  return updated;
}

export function deletePlatformUserServer(
  adminEmail: string,
  uidOrEmail: string
): { success: boolean; deletedEmail?: string } {
  const needleLower = normalizeEmail(uidOrEmail);
  const found = store.users.find(
    (u) => u.uid === uidOrEmail || normalizeEmail(u.email) === needleLower
  );
  if (!found) return { success: false };

  store.users = store.users.filter((u) => u.uid !== found.uid);
  saveAdminStoreToDisk();

  appendAuditLogServer({
    adminEmail,
    action: "USER_DELETED",
    targetUser: found.email,
    details: `User account ${found.email} (${found.username}) and associated platform records permanently deleted.`,
  });

  return { success: true, deletedEmail: found.email };
}

export function updateUserAiLimitServer(
  adminEmail: string,
  uidOrEmail: string,
  newLimit: number
): PlatformUserRecord | null {
  const safeLimit = Math.max(0, Math.min(1_000_000, Math.round(Number(newLimit) || 0)));
  const needleLower = normalizeEmail(uidOrEmail);
  const idx = store.users.findIndex(
    (u) => u.uid === uidOrEmail || normalizeEmail(u.email) === needleLower
  );
  if (idx === -1) return null;

  const prev = store.users[idx];
  const updated: PlatformUserRecord = { ...prev, aiTokenLimitDaily: safeLimit };
  store.users[idx] = updated;
  saveAdminStoreToDisk();

  appendAuditLogServer({
    adminEmail,
    action: "AI_LIMIT_MODIFIED",
    targetUser: prev.email,
    details: `Daily token limit for ${prev.email} updated from ${prev.aiTokenLimitDaily} to ${safeLimit} tokens.`,
  });

  return updated;
}

export function resetUserTokensUsedServer(
  adminEmail: string,
  uidOrEmail: string
): PlatformUserRecord | null {
  const needleLower = normalizeEmail(uidOrEmail);
  const idx = store.users.findIndex(
    (u) => u.uid === uidOrEmail || normalizeEmail(u.email) === needleLower
  );
  if (idx === -1) return null;

  const prev = store.users[idx];
  const updated: PlatformUserRecord = { ...prev, aiTokensUsedToday: 0 };
  store.users[idx] = updated;
  saveAdminStoreToDisk();

  appendAuditLogServer({
    adminEmail,
    action: "AI_TOKENS_RESET",
    targetUser: prev.email,
    details: `Reset daily AI tokens used to 0 for ${prev.email}.`,
  });

  return updated;
}

export function updateAllUsersAiLimitServer(
  adminEmail: string,
  newLimit: number
): PlatformUserRecord[] {
  const safeLimit = Math.max(0, Math.min(1_000_000, Math.round(Number(newLimit) || 0)));
  store.users = store.users.map((u) => ({
    ...u,
    aiTokenLimitDaily: safeLimit,
  }));
  saveAdminStoreToDisk();

  appendAuditLogServer({
    adminEmail,
    action: "AI_LIMIT_BULK_MODIFIED",
    targetUser: "ALL_USERS",
    details: `Updated daily AI token limit for all system users to ${safeLimit} tokens.`,
  });

  return [...store.users];
}

export function listAdminUsersServer(): PlatformUserRecord[] {
  ensureDailyReset();
  return [...store.users];
}

export function listSubAdminsServer(): SubAdminRecord[] {
  return [...store.subAdmins];
}

export function listAuditLogsServer(): AuditLogEntry[] {
  return [...store.auditLogs];
}
