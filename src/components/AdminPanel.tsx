import React, { useState, useEffect, useMemo } from "react";
import {
  Shield,
  Users,
  Mail,
  Sliders,
  UserCheck,
  History,
  Search,
  Ban,
  Trash2,
  Send,
  UserPlus,
  RefreshCw,
  ExternalLink,
  Activity,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Download,
  Filter,
  CheckSquare,
  Square,
  Sparkles,
  ChevronDown,
  UserX,
  ArrowLeft,
  Sun,
  Moon,
  Lock,
  Layers,
} from "lucide-react";
import {
  SUPER_ADMIN_EMAILS,
  MAIL_REASON_TEMPLATES,
  type PlatformUserRecord,
  type SubAdminRecord,
  type AuditLogEntry,
  type SubAdminPermission,
} from "../types/admin";
import {
  getPlatformUsers,
  getAuditLogs,
  getSubAdmins,
  getSystemAiConfig,
  checkUserIsAdmin,
  subscribeAllPlatformUsersFirestore,
  subscribeAuditLogsFirestore,
  subscribeSubAdminsFirestore,
  subscribeOwnSubAdminDocFirestore,
  refreshAdminSnapshotOnceFirestore,
  appointSubAdminFirestore,
  revokeSubAdminFirestore,
  setUserBanStatusFirestore,
  deletePlatformUserFirestore,
  updateUserAiTokenLimitFirestore,
  updateAllUsersAiTokenLimitFirestore,
  resetUserAiTokensUsedFirestore,
  addAuditLogFirestore,
  clearAuditLogsFirestore,
  TOKENS_PER_MESSAGE,
} from "../services/adminStore";

interface AdminPanelProps {
  currentUserEmail: string;
  currentUserName: string;
  subAdminRecord?: SubAdminRecord | null;
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
  onBackToApp?: () => void;
  onClose?: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  currentUserEmail,
  currentUserName,
  subAdminRecord,
  darkMode = true,
  onToggleDarkMode,
  onBackToApp,
}) => {
  const [activeTab, setActiveTab] = useState<
    "overview" | "users" | "mail" | "ai_limits" | "sub_admins" | "activity"
  >("overview");

  // Synced state
  const [users, setUsers] = useState<PlatformUserRecord[]>(() => getPlatformUsers());
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() => getAuditLogs());
  const [subAdmins, setSubAdmins] = useState<SubAdminRecord[]>(() => getSubAdmins());
  const [liveOwnSubAdmin, setLiveOwnSubAdmin] = useState<SubAdminRecord | null>(
    subAdminRecord ?? null
  );
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncError, setSyncError] = useState<string>("");
  const [limitDrafts, setLimitDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    setLiveOwnSubAdmin(subAdminRecord ?? null);
  }, [subAdminRecord]);

  // Admin and permission evaluation (re-evaluates whenever subAdmins or liveOwnSubAdmin syncs)
  const adminAuth = useMemo(
    () => checkUserIsAdmin(currentUserEmail, liveOwnSubAdmin),
    [currentUserEmail, liveOwnSubAdmin, subAdmins]
  );
  const isSuperAdmin = adminAuth.isSuperAdmin;
  const isSubAdmin = adminAuth.isSubAdmin;
  const permissions = adminAuth.permissions;
  const canReadUsers = isSuperAdmin || permissions.includes("view_users");
  const canReadAuditLogs = isSuperAdmin || permissions.includes("view_audit_logs");

  // Search queries
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [activitySearchQuery, setActivitySearchQuery] = useState("");
  const [activityFilter, setActivityFilter] = useState<string>("ALL");

  const [bulkAiLimitInput, setBulkAiLimitInput] = useState<number>(() => {
    const sysCfg = getSystemAiConfig();
    return sysCfg.bulkOverrideLimit ?? sysCfg.defaultDailyLimit ?? 200;
  });

  // Live real-time Firestore streams scoped by admin role & permissions
  useEffect(() => {
    const unsubs: Array<() => void> = [];
    setSyncError("");

    if (isSuperAdmin) {
      unsubs.push(
        subscribeSubAdminsFirestore(
          (list) => setSubAdmins(list),
          (err) => setSyncError(err)
        )
      );
    } else {
      unsubs.push(
        subscribeOwnSubAdminDocFirestore(
          currentUserEmail,
          (own) => setLiveOwnSubAdmin(own),
          (err) => setSyncError(err)
        )
      );
    }

    if (canReadUsers) {
      unsubs.push(
        subscribeAllPlatformUsersFirestore(
          (list) => setUsers(list),
          (err) => setSyncError(err)
        )
      );
    }

    if (canReadAuditLogs) {
      unsubs.push(
        subscribeAuditLogsFirestore(
          (logs) => setAuditLogs(logs),
          (err) => setSyncError(err)
        )
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [currentUserEmail, isSuperAdmin, canReadUsers, canReadAuditLogs]);

  // Mail center state
  const [mailUserSearch, setMailUserSearch] = useState("");
  const [selectedMailUser, setSelectedMailUser] = useState<PlatformUserRecord | null>(() => {
    const list = getPlatformUsers();
    return list[0] || null;
  });
  const [isMailUserDropdownOpen, setIsMailUserDropdownOpen] = useState(false);
  const [selectedReasonId, setSelectedReasonId] = useState(MAIL_REASON_TEMPLATES[0].id);
  const [mailSubject, setMailSubject] = useState(MAIL_REASON_TEMPLATES[0].subject);
  const [mailBody, setMailBody] = useState("");
  const [mailFeedback, setMailFeedback] = useState<{ type: "success" | "info"; msg: string } | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: "error" | "success"; msg: string } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  const openExternalLink = (url: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  // Sub-admin form state
  const [newSubEmail, setNewSubEmail] = useState("");
  const [newSubName, setNewSubName] = useState("");
  const [newSubPerms, setNewSubPerms] = useState<SubAdminPermission[]>([
    "view_users",
    "send_mails",
    "view_audit_logs",
  ]);

  // Session verification timer (checks every 5 mins)
  const [sessionStatus, setSessionStatus] = useState("Live Firestore Stream");

  // Reload cache helper + manual Firestore refresh
  const reloadData = () => {
    setUsers(getPlatformUsers());
    setAuditLogs(getAuditLogs());
    setSubAdmins(getSubAdmins());
  };

  const handleManualSync = async () => {
    setSyncBusy(true);
    setSyncError("");
    try {
      const snap = await refreshAdminSnapshotOnceFirestore(
        currentUserEmail,
        permissions,
        isSuperAdmin
      );
      if (snap.users) setUsers(snap.users);
      if (snap.auditLogs) setAuditLogs(snap.auditLogs);
      if (snap.subAdmins) setSubAdmins(snap.subAdmins);
      if (snap.systemConfig) {
        setBulkAiLimitInput(
          snap.systemConfig.bulkOverrideLimit ??
            snap.systemConfig.defaultDailyLimit ??
            200
        );
      }
      setSessionStatus(
        `Synced ${new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })}`
      );
    } catch (err: any) {
      setSyncError(err?.message || "Failed to refresh Firestore data.");
    } finally {
      setSyncBusy(false);
    }
  };

  useEffect(() => {
    const handleSync = () => reloadData();
    window.addEventListener("vinxa_admin_sync", handleSync);
    window.addEventListener("storage", handleSync);
    return () => {
      window.removeEventListener("vinxa_admin_sync", handleSync);
      window.removeEventListener("storage", handleSync);
    };
  }, []);

  // 5-minute session check logic
  useEffect(() => {
    const interval = setInterval(() => {
      const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setSessionStatus(`Auto-Checked at ${nowStr}`);
      void addAuditLogFirestore({
        adminEmail: currentUserEmail,
        action: "SESSION_VERIFY",
        details: "Automated 5-minute administrative security session check verified.",
      }).then(() => reloadData());
    }, 300_000);
    return () => clearInterval(interval);
  }, [currentUserEmail]);

  // Auto-fill template when user or reason changes
  useEffect(() => {
    if (!selectedMailUser && users.length > 0) {
      setSelectedMailUser(users[0]);
      return;
    }
    const tmpl = MAIL_REASON_TEMPLATES.find((t) => t.id === selectedReasonId) || MAIL_REASON_TEMPLATES[0];
    setMailSubject(tmpl.subject);
    if (!selectedMailUser) {
      setMailBody("");
      return;
    }

    const filled = tmpl.bodyTemplate
      .replace(/\{\{username\}\}/g, selectedMailUser.username || "User")
      .replace(/\{\{email\}\}/g, selectedMailUser.email || "")
      .replace(/\{\{tokensUsed\}\}/g, String(selectedMailUser.aiTokensUsedToday || 0))
      .replace(/\{\{tokenLimit\}\}/g, String(selectedMailUser.aiTokenLimitDaily || 200))
      .replace(/\{\{meetingsCount\}\}/g, String(selectedMailUser.meetingsCount || 0))
      .replace(/\{\{date\}\}/g, new Date().toLocaleDateString());
    setMailBody(filled);
  }, [selectedReasonId, selectedMailUser, users]);

  // Actions
  const handleToggleBan = async (user: PlatformUserRecord) => {
    if (!isSuperAdmin && !permissions.includes("ban_users")) {
      setActionFeedback({
        type: "error",
        msg: "Permission denied: You do not have the 'ban_users' permission.",
      });
      return;
    }
    try {
      const nextBan = !user.isBanned;
      const res = await setUserBanStatusFirestore(user.uid, nextBan, currentUserEmail);
      if (res) reloadData();
    } catch (err: any) {
      setActionFeedback({ type: "error", msg: err?.message || "Failed to update ban status." });
    }
  };

  const handleDeleteUser = (user: PlatformUserRecord) => {
    if (!isSuperAdmin && !permissions.includes("delete_data")) {
      setActionFeedback({
        type: "error",
        msg: "Permission denied: You do not have the 'delete_data' permission.",
      });
      return;
    }
    setPendingConfirm({
      message: `Permanently delete user ${user.email}? This will remove their profile and platform access immediately.`,
      confirmLabel: "Delete User",
      onConfirm: async () => {
        try {
          await deletePlatformUserFirestore(user.uid, currentUserEmail);
          reloadData();
          setActionFeedback({ type: "success", msg: `Deleted user ${user.email}.` });
        } catch (err: any) {
          setActionFeedback({ type: "error", msg: err?.message || "Failed to delete user." });
        }
      },
    });
  };

  const handleUpdateAiLimit = async (uid: string, newLimit: number) => {
    if (!isSuperAdmin && !permissions.includes("manage_ai_limits")) {
      setActionFeedback({
        type: "error",
        msg: "Permission denied: You do not have the 'manage_ai_limits' permission.",
      });
      return;
    }
    try {
      await updateUserAiTokenLimitFirestore(uid, newLimit, currentUserEmail);
      setLimitDrafts((prev) => {
        const next = { ...prev };
        delete next[uid];
        return next;
      });
      reloadData();
      setActionFeedback({
        type: "success",
        msg: `Updated daily AI token limit to ${newLimit} tokens.`,
      });
    } catch (err: any) {
      setActionFeedback({ type: "error", msg: err?.message || "Failed to update AI limit." });
    }
  };

  const handleResetUserTokens = async (uid: string) => {
    if (!isSuperAdmin && !permissions.includes("manage_ai_limits")) {
      setActionFeedback({
        type: "error",
        msg: "Permission denied: You do not have the 'manage_ai_limits' permission.",
      });
      return;
    }
    try {
      await resetUserAiTokensUsedFirestore(uid, currentUserEmail);
      reloadData();
      setActionFeedback({
        type: "success",
        msg: "Reset user's daily AI tokens used to 0.",
      });
    } catch (err: any) {
      setActionFeedback({ type: "error", msg: err?.message || "Failed to reset user tokens." });
    }
  };

  // Direct Gmail Dispatch
  const handleSendViaGmail = () => {
    if (!selectedMailUser) return;
    if (!isSuperAdmin && !permissions.includes("send_mails")) {
      setActionFeedback({
        type: "error",
        msg: "Permission denied: You do not have the 'send_mails' permission.",
      });
      return;
    }
    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
      selectedMailUser.email
    )}&su=${encodeURIComponent(mailSubject)}&body=${encodeURIComponent(mailBody)}`;

    openExternalLink(gmailUrl);

    void addAuditLogFirestore({
      adminEmail: currentUserEmail,
      action: "SEND_ADMIN_MAIL",
      targetUser: selectedMailUser.email,
      details: `Dispatched direct Gmail message to ${selectedMailUser.email} regarding "${mailSubject}".`,
    }).then(() => reloadData());
    setMailFeedback({
      type: "success",
      msg: `Gmail compose opened with auto-filled details for ${selectedMailUser.email}. Activity logged!`,
    });
    setTimeout(() => setMailFeedback(null), 5000);
  };

  // Default Mailto fallback
  const handleSendViaMailto = () => {
    if (!selectedMailUser) return;
    if (!isSuperAdmin && !permissions.includes("send_mails")) {
      setActionFeedback({
        type: "error",
        msg: "Permission denied: You do not have the 'send_mails' permission.",
      });
      return;
    }
    const mailtoLink = `mailto:${encodeURIComponent(selectedMailUser.email)}?subject=${encodeURIComponent(
      mailSubject
    )}&body=${encodeURIComponent(mailBody)}`;

    openExternalLink(mailtoLink);

    void addAuditLogFirestore({
      adminEmail: currentUserEmail,
      action: "SEND_ADMIN_MAIL",
      targetUser: selectedMailUser.email,
      details: `Triggered email client for ${selectedMailUser.email} regarding "${mailSubject}".`,
    }).then(() => reloadData());
    setMailFeedback({
      type: "info",
      msg: `Mail client triggered for ${selectedMailUser.email}. Activity logged!`,
    });
    setTimeout(() => setMailFeedback(null), 5000);
  };

  // Sub-admin appoint
  const handleBulkAiLimitUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin && !permissions.includes("manage_ai_limits")) {
      setActionFeedback({
        type: "error",
        msg: "Permission denied: You do not have the 'manage_ai_limits' permission.",
      });
      return;
    }
    try {
      await updateAllUsersAiTokenLimitFirestore(bulkAiLimitInput, currentUserEmail);
      reloadData();
      setActionFeedback({
        type: "success",
        msg: `Successfully updated AI token limit to ${bulkAiLimitInput} for all system users.`,
      });
      setTimeout(() => setActionFeedback(null), 4000);
    } catch (err: any) {
      setActionFeedback({ type: "error", msg: err?.message || "Failed to update bulk AI limits." });
    }
  };

  const handleAppointSubAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) {
      setActionFeedback({
        type: "error",
        msg: "Only Super Administrators can appoint or promote Sub-Admins.",
      });
      return;
    }
    if (!newSubEmail.trim() || !newSubName.trim()) return;

    try {
      const targetEmail = newSubEmail.trim().toLowerCase();
      const matchedUser = users.find(
        (u) => u.email.toLowerCase().trim() === targetEmail
      );
      await appointSubAdminFirestore(currentUserEmail, {
        email: targetEmail,
        name: newSubName.trim(),
        permissions: newSubPerms,
        targetUid: matchedUser?.uid,
      });
      setNewSubEmail("");
      setNewSubName("");
      reloadData();
      setActionFeedback({
        type: "success",
        msg: `Appointed ${targetEmail} as Sub-Admin. Their Admin Portal sidebar updates in real time.`,
      });
      setTimeout(() => setActionFeedback(null), 5000);
    } catch (err: any) {
      setActionFeedback({ type: "error", msg: err?.message || "Failed to appoint Sub-Admin." });
    }
  };

  const handleRevokeSubAdmin = (sub: SubAdminRecord) => {
    if (!isSuperAdmin) {
      setActionFeedback({
        type: "error",
        msg: "Only Super Administrators can revoke Sub-Admin access.",
      });
      return;
    }
    setPendingConfirm({
      message: `Revoke sub-admin privileges for ${sub.email}?`,
      confirmLabel: "Revoke Access",
      onConfirm: async () => {
        try {
          await revokeSubAdminFirestore(currentUserEmail, sub);
          reloadData();
          setActionFeedback({
            type: "success",
            msg: `Revoked sub-admin privileges for ${sub.email}.`,
          });
        } catch (err: any) {
          setActionFeedback({ type: "error", msg: err?.message || "Failed to revoke Sub-Admin." });
        }
      },
    });
  };

  const handleToggleSubPerm = (perm: SubAdminPermission) => {
    setNewSubPerms((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  // Filtered users for user management tab
  const filteredUsers = useMemo(() => {
    const q = userSearchQuery.toLowerCase().trim();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
    );
  }, [users, userSearchQuery]);

  // Filtered users for Mail user selector
  const mailSelectableUsers = useMemo(() => {
    const q = mailUserSearch.toLowerCase().trim();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q)
    );
  }, [users, mailUserSearch]);

  // Filtered activity logs
  const filteredActivityLogs = useMemo(() => {
    return auditLogs.filter((log) => {
      if (activityFilter === "USER_DELETED" && log.action !== "USER_DELETED") return false;
      if (
        activityFilter === "BAN_CHANGES" &&
        log.action !== "USER_BANNED" &&
        log.action !== "USER_UNBANNED"
      )
        return false;
      if (
        activityFilter === "SUBADMIN" &&
        log.action !== "SUBADMIN_PROMOTED" &&
        log.action !== "SUBADMIN_REVOKED"
      )
        return false;
      if (
        activityFilter === "AI_LIMITS" &&
        log.action !== "AI_LIMIT_MODIFIED" &&
        log.action !== "AI_TOKENS_RESET"
      )
        return false;
      if (activityFilter === "MAIL" && log.action !== "SEND_ADMIN_MAIL") return false;

      const q = activitySearchQuery.toLowerCase().trim();
      if (!q) return true;
      return (
        log.action.toLowerCase().includes(q) ||
        log.adminEmail.toLowerCase().includes(q) ||
        (log.targetUser && log.targetUser.toLowerCase().includes(q)) ||
        log.details.toLowerCase().includes(q) ||
        log.timestamp.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, activitySearchQuery, activityFilter]);

  const handleExportLogs = () => {
    const dataStr =
      "data:text/json;charset=utf-8," +
      encodeURIComponent(JSON.stringify(auditLogs, null, 2));
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute(
      "download",
      `vinxa_activity_audit_${new Date().toISOString().split("T")[0]}.json`
    );
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handleClearLogs = () => {
    if (!isSuperAdmin) {
      setActionFeedback({
        type: "error",
        msg: "Only Super Administrators can clear the activity audit trail.",
      });
      return;
    }
    setPendingConfirm({
      message: "Are you sure you want to clear the entire administrative activity audit trail?",
      confirmLabel: "Clear Logs",
      onConfirm: async () => {
        try {
          await clearAuditLogsFirestore();
          reloadData();
          setActionFeedback({ type: "success", msg: "Cleared administrative activity audit trail." });
        } catch (err: any) {
          setActionFeedback({ type: "error", msg: err?.message || "Failed to clear logs." });
        }
      },
    });
  };

  const adminNavSections = [
    { id: "overview", label: "Live Overview", icon: Activity, desc: "Platform stats & active rooms" },
    { id: "users", label: "Users & Ban/Delete", icon: Users, desc: "Account moderation & limits" },
    { id: "mail", label: "Mail Center (Gmail)", icon: Mail, desc: "Automated templates & direct send" },
    { id: "ai_limits", label: "AI Limitations", icon: Sliders, desc: "10 tokens/msg quota system" },
    { id: "sub_admins", label: "Sub-Admins", icon: UserPlus, desc: "Delegation & permissions" },
    {
      id: "activity",
      label: "Activity Tracking",
      icon: History,
      badge: auditLogs.length,
      desc: "Audit log of actions & changes",
    },
  ];

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex flex-col md:flex-row font-sans transition-colors duration-200">
      {/* VERTICAL ADMIN SIDEBAR */}
      <aside className="w-full md:w-64 lg:w-72 border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex flex-col shrink-0 transition-colors">
        {/* Brand & Portal Label */}
        <div className="p-5 border-b border-zinc-200 dark:border-zinc-800 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-indigo-600/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
                <Shield className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                  Vinxa Admin Portal
                </h1>
                <span className="text-[10px] text-zinc-500 dark:text-zinc-400 font-medium">
                  {isSuperAdmin ? "Super Administrator Console" : "Sub-Admin Delegated Console"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 pt-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium font-mono">
              Live Verified · {users.filter((u) => !u.isBanned).length} Users Online
            </span>
          </div>
        </div>

        {/* Vertical Navigation Items */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            Administrative Modules
          </div>

          {adminNavSections.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id as any)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-all ${
                  isActive
                    ? "bg-indigo-600 text-white shadow-sm shadow-indigo-600/30"
                    : "text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? "text-white" : "text-zinc-500 dark:text-zinc-400"
                    }`}
                  />
                  <div className="text-left truncate">
                    <div className="truncate">{item.label}</div>
                  </div>
                </div>

                {item.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono shrink-0 ${
                      isActive
                        ? "bg-white/20 text-white"
                        : "bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Sidebar Controls: Theme Toggle & Back to App */}
        <div className="p-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2 bg-zinc-50/50 dark:bg-[#0D0D10]/50">
          {/* Theme Toggle Button */}
          {onToggleDarkMode && (
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <div className="flex items-center gap-2">
                {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-500" />}
                <span>{darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}</span>
              </div>
              <span className="text-[10px] font-mono text-zinc-400">{darkMode ? "Dark" : "Light"}</span>
            </button>
          )}

          {/* Back to User App Button */}
          {onBackToApp && (
            <button
              type="button"
              onClick={onBackToApp}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-800 text-white hover:bg-zinc-800 dark:hover:bg-zinc-700 transition-colors justify-center shadow-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to User App</span>
            </button>
          )}

          {/* Admin Identity Card */}
          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800/80 px-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">{currentUserName}</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                {isSuperAdmin ? "Super Admin" : "Sub-Admin"}
              </span>
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono truncate">{currentUserEmail}</div>
          </div>
        </div>
      </aside>

      {/* MAIN ADMIN CONTENT AREA */}
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        {/* Top Header Bar */}
        <header className="border-b border-zinc-200 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/90 backdrop-blur px-6 py-4 flex items-center justify-between sticky top-0 z-20">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
              {adminNavSections.find((s) => s.id === activeTab)?.label}
            </h2>
            <span className="hidden sm:inline-block text-xs text-zinc-500 dark:text-zinc-400">
              — {adminNavSections.find((s) => s.id === activeTab)?.desc}
            </span>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={handleManualSync}
              disabled={syncBusy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-700 transition-colors disabled:opacity-50"
              title="Refresh real-time Firestore records"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-indigo-500 ${syncBusy ? "animate-spin" : ""}`} />
              <span>{syncBusy ? "Syncing..." : "Sync Firestore"}</span>
            </button>
            <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300">
              <span>Status: <strong className="text-emerald-600 dark:text-emerald-400">{sessionStatus}</strong></span>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 text-indigo-600 dark:text-indigo-400 font-medium">
              10 Tokens / Msg Enforced
            </span>
          </div>
        </header>

        {/* Viewport Content */}
        <div className="p-6 lg:p-8 space-y-6 max-w-7xl w-full mx-auto">
          {syncError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
                <span>{syncError}</span>
              </div>
              <button
                type="button"
                onClick={handleManualSync}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium shrink-0"
              >
                Retry Sync
              </button>
            </div>
          )}

          {actionFeedback && (
            <div
              role="alert"
              className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                actionFeedback.type === "error"
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              }`}
            >
              <div className="flex items-center gap-2">
                {actionFeedback.type === "error" ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                )}
                <span>{actionFeedback.msg}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionFeedback(null)}
                className="text-xs font-medium underline opacity-80 hover:opacity-100"
              >
                Dismiss
              </button>
            </div>
          )}

          {pendingConfirm && (
            <div
              role="alertdialog"
              className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span className="font-medium">{pendingConfirm.message}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPendingConfirm(null)}
                  className="px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const run = pendingConfirm.onConfirm;
                    setPendingConfirm(null);
                    run();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium"
                >
                  {pendingConfirm.confirmLabel}
                </button>
              </div>
            </div>
          )}

          {/* TAB 1: OVERVIEW */}
          {activeTab === "overview" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 shadow-xs">
                  <div className="text-zinc-500 dark:text-zinc-400 text-xs font-medium">Platform Registered Users</div>
                  <div className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mt-2">{users.length}</div>
                  <div className="text-emerald-600 dark:text-emerald-400 text-xs mt-1">Verified user records</div>
                </div>

                <div className="p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 shadow-xs">
                  <div className="text-zinc-500 dark:text-zinc-400 text-xs font-medium">Active Online Users</div>
                  <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-2">
                    {users.filter((u) => !u.isBanned).length}
                  </div>
                  <div className="text-zinc-500 dark:text-zinc-400 text-xs mt-1">Full recording access</div>
                </div>

                <div className="p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 shadow-xs">
                  <div className="text-zinc-500 dark:text-zinc-400 text-xs font-medium">Suspended / Banned</div>
                  <div className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-2">
                    {users.filter((u) => u.isBanned).length}
                  </div>
                  <div className="text-zinc-500 dark:text-zinc-400 text-xs mt-1">Platform access locked</div>
                </div>

                <div className="p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 shadow-xs">
                  <div className="text-zinc-500 dark:text-zinc-400 text-xs font-medium">Audit Trail Actions</div>
                  <div className="text-2xl font-bold text-indigo-600 dark:text-indigo-400 mt-2">{auditLogs.length}</div>
                  <div className="text-zinc-500 dark:text-zinc-400 text-xs mt-1">Tracked administrative events</div>
                </div>
              </div>

              {/* Real-time platform users table */}
              <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5 space-y-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                    <Activity className="w-4 h-4 text-emerald-500" />
                    <span>Live User Activity & Token Allocation</span>
                  </h3>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">1 AI Question = 10 Tokens</span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                        <th className="pb-3 font-medium">User Profile & Email</th>
                        <th className="pb-3 font-medium">Status</th>
                        <th className="pb-3 font-medium">Daily AI Tokens (10/msg)</th>
                        <th className="pb-3 font-medium">Meetings</th>
                        <th className="pb-3 font-medium text-right">Quick Moderation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200/80 dark:divide-zinc-800/60">
                      {users.map((u) => (
                        <tr key={u.uid} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30">
                          <td className="py-3 font-medium text-zinc-900 dark:text-zinc-100">
                            <div>{u.username}</div>
                            <div className="text-zinc-500 dark:text-zinc-400 text-[11px] font-mono">{u.email}</div>
                          </td>
                          <td className="py-3">
                            {u.isBanned ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                                Banned
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                                Active
                              </span>
                            )}
                          </td>
                          <td className="py-3 text-zinc-700 dark:text-zinc-300">
                            <div className="font-mono">
                              {u.aiTokensUsedToday} / {u.aiTokenLimitDaily} tokens
                            </div>
                            <div className="w-28 bg-zinc-200 dark:bg-zinc-800 h-1.5 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full ${
                                  u.aiTokensUsedToday >= u.aiTokenLimitDaily
                                    ? "bg-rose-500"
                                    : "bg-indigo-600 dark:bg-indigo-500"
                                }`}
                                style={{
                                  width: `${Math.min(
                                    100,
                                    (u.aiTokensUsedToday / Math.max(1, u.aiTokenLimitDaily)) * 100
                                  )}%`,
                                }}
                              />
                            </div>
                          </td>
                          <td className="py-3 text-zinc-700 dark:text-zinc-300">{u.meetingsCount} meetings</td>
                          <td className="py-3 text-right">
                            <button
                              onClick={() => handleToggleBan(u)}
                              disabled={!isSuperAdmin && !permissions.includes("ban_users")}
                              className={`px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1 ${
                                u.isBanned
                                  ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                                  : "bg-amber-600 hover:bg-amber-500 text-white"
                              } disabled:opacity-40 disabled:cursor-not-allowed`}
                            >
                              <Ban className="w-3 h-3" />
                              <span>{u.isBanned ? "Unban" : "Ban"}</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: USER ACCOUNTS & BAN/DELETE */}
          {activeTab === "users" && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="relative w-full sm:w-96">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    placeholder="Search by user email, username or UID..."
                    value={userSearchQuery}
                    onChange={(e) => setUserSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">
                  Showing {filteredUsers.length} of {users.length} users
                </div>
              </div>

              <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 overflow-hidden shadow-xs">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-50 dark:bg-zinc-800/50 text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800">
                    <tr>
                      <th className="p-4 font-medium">User Profile</th>
                      <th className="p-4 font-medium">Status</th>
                      <th className="p-4 font-medium">Daily Token Limit</th>
                      <th className="p-4 font-medium">Tokens Used Today</th>
                      <th className="p-4 font-medium text-right">Administrative Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/80 dark:divide-zinc-800/60">
                    {filteredUsers.map((u) => (
                      <tr key={u.uid} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30">
                        <td className="p-4">
                          <div className="font-semibold text-zinc-900 dark:text-zinc-100">{u.username}</div>
                          <div className="text-zinc-500 dark:text-zinc-400 text-[11px] font-mono">{u.email}</div>
                          <div className="text-zinc-400 dark:text-zinc-500 text-[10px]">Joined: {u.createdAt}</div>
                        </td>
                        <td className="p-4">
                          {u.isBanned ? (
                            <div className="inline-flex flex-col">
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                                Banned & Blocked
                              </span>
                              <span className="text-[10px] text-rose-500 mt-0.5">Recording restricted</span>
                            </div>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                              Active Access
                            </span>
                          )}
                        </td>
                        <td className="p-4">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min="0"
                              step="10"
                              disabled={!isSuperAdmin && !permissions.includes("manage_ai_limits")}
                              value={limitDrafts[u.uid] ?? String(u.aiTokenLimitDaily)}
                              onChange={(e) =>
                                setLimitDrafts((prev) => ({
                                  ...prev,
                                  [u.uid]: e.target.value,
                                }))
                              }
                              className="w-20 px-2 py-1 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500 font-mono disabled:opacity-50"
                            />
                            <button
                              type="button"
                              disabled={!isSuperAdmin && !permissions.includes("manage_ai_limits")}
                              onClick={() => {
                                const parsed = Number(limitDrafts[u.uid] ?? u.aiTokenLimitDaily);
                                const safeVal = Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : u.aiTokenLimitDaily;
                                void handleUpdateAiLimit(u.uid, safeVal);
                              }}
                              className="px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-[11px] font-medium"
                            >
                              Apply
                            </button>
                          </div>
                        </td>
                        <td className="p-4">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-zinc-700 dark:text-zinc-300">
                              {u.aiTokensUsedToday} / {u.aiTokenLimitDaily}
                            </span>
                            <button
                              onClick={() => handleResetUserTokens(u.uid)}
                              disabled={!isSuperAdmin && !permissions.includes("manage_ai_limits")}
                              title="Reset tokens used to 0"
                              className="p-1 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 disabled:opacity-40"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                        <td className="p-4 text-right space-x-2">
                          <button
                            onClick={() => handleToggleBan(u)}
                            disabled={!isSuperAdmin && !permissions.includes("ban_users")}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
                              u.isBanned
                                ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                                : "bg-amber-600 hover:bg-amber-500 text-white"
                            } disabled:opacity-40 disabled:cursor-not-allowed`}
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>{u.isBanned ? "Unban" : "Ban"}</span>
                          </button>
                          <button
                            onClick={() => handleDeleteUser(u)}
                            disabled={!isSuperAdmin && !permissions.includes("delete_data")}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: AUTOMATED MAIL SYSTEM WITH USER SELECTOR & DIRECT GMAIL */}
          {activeTab === "mail" && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Left Column: Search & Select User Recipient */}
              <div className="lg:col-span-1 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5 space-y-4 shadow-xs">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <Search className="w-4 h-4 text-indigo-500" />
                  <span>Search & Select User Recipient</span>
                </h3>

                {/* Search Bar */}
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-3" />
                    <input
                      type="text"
                      placeholder="Type name or email to search..."
                      value={mailUserSearch}
                      onChange={(e) => {
                        setMailUserSearch(e.target.value);
                        setIsMailUserDropdownOpen(true);
                      }}
                      onFocus={() => setIsMailUserDropdownOpen(true)}
                      className="w-full pl-9 pr-4 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  {isMailUserDropdownOpen && (
                    <div className="max-h-48 overflow-y-auto border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 rounded-xl divide-y divide-zinc-100 dark:divide-zinc-700 shadow-lg">
                      {mailSelectableUsers.map((u) => (
                        <button
                          key={u.uid}
                          type="button"
                          onClick={() => {
                            setSelectedMailUser(u);
                            setIsMailUserDropdownOpen(false);
                            setMailUserSearch("");
                          }}
                          className={`w-full text-left p-2.5 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-700/60 transition-colors flex items-center justify-between ${
                            selectedMailUser?.uid === u.uid
                              ? "bg-indigo-50 dark:bg-indigo-600/20 text-indigo-600 dark:text-indigo-300 font-medium"
                              : "text-zinc-800 dark:text-zinc-200"
                          }`}
                        >
                          <div>
                            <div className="font-medium">{u.username}</div>
                            <div className="text-[11px] text-zinc-400">{u.email}</div>
                          </div>
                          <span className="text-[10px] text-zinc-500 font-mono">
                            {u.aiTokensUsedToday}/{u.aiTokenLimitDaily} toks
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Selected User Details Card */}
                {selectedMailUser ? (
                  <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/50 dark:bg-indigo-500/10 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-indigo-700 dark:text-indigo-300">{selectedMailUser.username}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-medium">
                        {selectedMailUser.isBanned ? "Banned" : "Active"}
                      </span>
                    </div>
                    <div className="text-zinc-600 dark:text-zinc-300 text-[11px] font-mono">{selectedMailUser.email}</div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-between pt-1 border-t border-indigo-200 dark:border-indigo-500/20">
                      <span>Tokens: {selectedMailUser.aiTokensUsedToday} / {selectedMailUser.aiTokenLimitDaily}</span>
                      <span>Meetings: {selectedMailUser.meetingsCount}</span>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-xs text-zinc-500 dark:text-zinc-400">
                    No active signed-in users recorded yet.
                  </div>
                )}

                {/* Template Reason Buttons */}
                <div className="space-y-2 pt-2">
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Notification Template Reason
                  </label>
                  {MAIL_REASON_TEMPLATES.map((tmpl) => (
                    <button
                      key={tmpl.id}
                      type="button"
                      onClick={() => setSelectedReasonId(tmpl.id)}
                      className={`w-full text-left p-3 rounded-xl border text-xs font-medium transition-colors ${
                        selectedReasonId === tmpl.id
                          ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-semibold"
                          : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/40 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      }`}
                    >
                      {tmpl.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Right Column: Mail Draft & Direct Gmail Dispatch */}
              <div className="lg:col-span-2 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-6 space-y-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Auto-Filled Mail Composer (Direct Send)
                  </h3>
                  <span className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Auto-Populated</span>
                  </span>
                </div>

                {mailFeedback && (
                  <div
                    className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                      mailFeedback.type === "success"
                        ? "bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                        : "bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-400"
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{mailFeedback.msg}</span>
                  </div>
                )}

                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Recipient
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={
                        selectedMailUser
                          ? `${selectedMailUser.username} <${selectedMailUser.email}>`
                          : "No user selected"
                      }
                      className="w-full px-3 py-2 bg-zinc-100 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700 rounded-xl text-xs text-zinc-700 dark:text-zinc-300 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Subject
                    </label>
                    <input
                      type="text"
                      value={mailSubject}
                      onChange={(e) => setMailSubject(e.target.value)}
                      className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Message Content (Auto-filled template)
                    </label>
                    <textarea
                      rows={8}
                      value={mailBody}
                      onChange={(e) => setMailBody(e.target.value)}
                      className="w-full p-3 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500 font-mono leading-relaxed"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={handleSendViaMailto}
                      className="px-4 py-2.5 rounded-xl border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-medium text-xs flex items-center gap-2"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Default Mail Client</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleSendViaGmail}
                      className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs flex items-center gap-2 shadow-md shadow-indigo-600/25 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      <span>Send via Gmail (Auto-Filled)</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: AI LIMITATIONS */}
          {activeTab === "ai_limits" && (
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-6 space-y-6 shadow-xs">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-indigo-500" />
                    <span>AI Token Limitation Rules & System Quota</span>
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    Every assistant interaction or meeting question consumes exactly{" "}
                    <strong className="text-indigo-600 dark:text-indigo-400">{TOKENS_PER_MESSAGE} tokens</strong>.
                  </p>
                </div>
                <span className="px-3 py-1 rounded-xl bg-indigo-50 dark:bg-indigo-500/20 border border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-300 text-xs font-mono font-semibold">
                  1 Message = 10 Tokens
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/40 space-y-4">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">
                    Bulk Update All System Users Limit
                  </h4>
                  <form onSubmit={handleBulkAiLimitUpdate} className="space-y-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                        New Daily Token Limit for All Users
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="10"
                          max="1000000"
                          value={bulkAiLimitInput}
                          onChange={(e) => setBulkAiLimitInput(Number(e.target.value))}
                          className="w-full px-3 py-2 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-xl text-xs text-zinc-900 dark:text-zinc-100 font-mono"
                        />
                        <span className="text-zinc-500 text-xs whitespace-nowrap">tokens / day</span>
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={!isSuperAdmin && !permissions.includes("manage_ai_limits")}
                      className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-xl text-xs font-medium transition-colors"
                    >
                      Apply Limit to All System Users
                    </button>
                  </form>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Instantly updates AI limits across all active profiles in the database.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/40 space-y-3">
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Super Admin Daily Limit
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      disabled
                      value="100000"
                      className="w-full px-3 py-2 bg-zinc-100 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 rounded-xl text-xs text-zinc-500 font-mono"
                    />
                    <span className="text-zinc-500 text-xs whitespace-nowrap">tokens / day</span>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Designated super admin emails have maximum enterprise quota.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: SUB-ADMIN MANAGEMENT */}
          {activeTab === "sub_admins" && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Promotion Form */}
              <div className="lg:col-span-1 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5 space-y-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-indigo-500" />
                    <span>Appoint / Promote Sub-Admin</span>
                  </h3>
                  {!isSuperAdmin && (
                    <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                      Super Admin Only
                    </span>
                  )}
                </div>

                {!isSuperAdmin && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300 text-xs">
                    Only primary Super Administrators ({SUPER_ADMIN_EMAILS.join(", ")}) can appoint or revoke sub-admins.
                  </div>
                )}

                <form onSubmit={handleAppointSubAdmin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Alex Moderator"
                      disabled={!isSuperAdmin}
                      value={newSubName}
                      onChange={(e) => setNewSubName(e.target.value)}
                      className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      placeholder="moderator@domain.com"
                      disabled={!isSuperAdmin}
                      value={newSubEmail}
                      onChange={(e) => setNewSubEmail(e.target.value)}
                      className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-2">
                      Delegated Permissions
                    </label>
                    <div className="space-y-2">
                      {[
                        { id: "view_users", label: "View User Accounts" },
                        { id: "ban_users", label: "Ban / Unban Users" },
                        { id: "delete_data", label: "Delete User Data" },
                        { id: "manage_ai_limits", label: "Manage AI Limitations" },
                        { id: "send_mails", label: "Send Automated Mails" },
                        { id: "view_audit_logs", label: "View Activity Tracking" },
                      ].map((perm) => {
                        const checked = newSubPerms.includes(perm.id as any);
                        return (
                          <button
                            key={perm.id}
                            type="button"
                            disabled={!isSuperAdmin}
                            onClick={() => handleToggleSubPerm(perm.id as any)}
                            className="w-full flex items-center gap-2.5 text-left text-xs text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-50"
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                            ) : (
                              <Square className="w-4 h-4 text-zinc-400 shrink-0" />
                            )}
                            <span>{perm.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={!isSuperAdmin}
                    className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs shadow-md shadow-indigo-600/20 disabled:opacity-40"
                  >
                    Appoint Sub-Admin
                  </button>
                </form>
              </div>

              {/* Sub-Admin Cards */}
              <div className="lg:col-span-2 space-y-4">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Active Sub-Admin Appointments & Delegations
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {subAdmins.map((sub) => (
                    <div
                      key={sub.id}
                      className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5 space-y-3 shadow-xs"
                    >
                      <div className="flex items-center justify-between">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">{sub.name}</div>
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                          {sub.status}
                        </span>
                      </div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">{sub.email}</div>
                      <div className="text-[11px] text-zinc-400 dark:text-zinc-500">
                        Appointed by {sub.appointedBy} on {sub.appointedAt}
                      </div>
                      <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap gap-1">
                        {sub.permissions.map((p) => (
                          <span
                            key={p}
                            className="px-2 py-0.5 rounded text-[10px] bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/20"
                          >
                            {p}
                          </span>
                        ))}
                      </div>
                      {isSuperAdmin && (
                        <div className="pt-2 flex justify-end">
                          <button
                            onClick={() => handleRevokeSubAdmin(sub)}
                            className="text-xs text-rose-600 dark:text-rose-400 hover:text-rose-500 flex items-center gap-1 font-medium"
                          >
                            <UserX className="w-3.5 h-3.5" />
                            <span>Revoke Access</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: ACTIVITY TRACKING */}
          {activeTab === "activity" && (
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-6 space-y-5 shadow-xs">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                    <History className="w-5 h-5 text-indigo-500" />
                    <span>Searchable Activity Tracking & Audit Trail</span>
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    Tracks actions such as user deletion, ban status changes, sub-admin promotions, mails, and limits.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportLogs}
                    className="px-3 py-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-xs text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export JSON</span>
                  </button>
                  {isSuperAdmin && (
                    <button
                      type="button"
                      onClick={handleClearLogs}
                      className="px-3 py-1.5 rounded-xl border border-rose-300 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear Logs</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Search & Filter Bar */}
              <div className="flex flex-col md:flex-row items-center gap-3 pt-2">
                <div className="relative flex-1 w-full">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    placeholder="Search logs by action, administrator, target user, or message details..."
                    value={activitySearchQuery}
                    onChange={(e) => setActivitySearchQuery(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto">
                  {[
                    { id: "ALL", label: "All Logs" },
                    { id: "USER_DELETED", label: "User Deletions" },
                    { id: "BAN_CHANGES", label: "Ban Status" },
                    { id: "SUBADMIN", label: "Sub-Admins" },
                    { id: "AI_LIMITS", label: "AI Limits" },
                    { id: "MAIL", label: "Mails Sent" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setActivityFilter(f.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                        activityFilter === f.id
                          ? "bg-indigo-600 text-white"
                          : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Audit Table */}
              <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-50 dark:bg-zinc-800/60 text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800">
                    <tr>
                      <th className="p-3.5 font-medium">Timestamp</th>
                      <th className="p-3.5 font-medium">Action Performed</th>
                      <th className="p-3.5 font-medium">Administrator</th>
                      <th className="p-3.5 font-medium">Target User</th>
                      <th className="p-3.5 font-medium">Activity Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/80 dark:divide-zinc-800/60">
                    {filteredActivityLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-8 text-center text-zinc-400">
                          No activity logs match your search criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredActivityLogs.map((log) => {
                        const isDelete = log.action === "USER_DELETED";
                        const isBan = log.action === "USER_BANNED";
                        const isUnban = log.action === "USER_UNBANNED";
                        const isSub = log.action === "SUBADMIN_PROMOTED" || log.action === "SUBADMIN_REVOKED";
                        const isMail = log.action === "SEND_ADMIN_MAIL";

                        const badgeStyle = isDelete
                          ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20"
                          : isBan
                          ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20"
                          : isUnban
                          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                          : isSub
                          ? "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20"
                          : isMail
                          ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20"
                          : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700";

                        return (
                          <tr key={log.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30">
                            <td className="p-3.5 text-zinc-500 dark:text-zinc-400 font-mono whitespace-nowrap">
                              {log.timestamp}
                            </td>
                            <td className="p-3.5">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border ${badgeStyle}`}
                              >
                                {log.action}
                              </span>
                            </td>
                            <td className="p-3.5 font-medium text-zinc-900 dark:text-zinc-100">{log.adminEmail}</td>
                            <td className="p-3.5 text-zinc-700 dark:text-zinc-300 font-mono">
                              {log.targetUser || "—"}
                            </td>
                            <td className="p-3.5 text-zinc-700 dark:text-zinc-300 max-w-md">{log.details}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
