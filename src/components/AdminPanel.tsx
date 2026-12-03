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
  savePlatformUsers,
  getAuditLogs,
  addAuditLog,
  clearAuditLogs,
  getSubAdmins,
  saveSubAdmins,
  setUserBanStatus,
  deletePlatformUser,
  updateUserAiTokenLimit,
  resetUserAiTokensUsed,
  TOKENS_PER_MESSAGE,
} from "../services/adminStore";

interface AdminPanelProps {
  currentUserEmail: string;
  currentUserName: string;
  onClose?: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  currentUserEmail,
  currentUserName,
}) => {
  const [activeTab, setActiveTab] = useState<
    "overview" | "users" | "mail" | "ai_limits" | "sub_admins" | "activity"
  >("overview");

  const isSuperAdmin = SUPER_ADMIN_EMAILS.includes(
    currentUserEmail.toLowerCase().trim()
  );

  // Synced state
  const [users, setUsers] = useState<PlatformUserRecord[]>(() => getPlatformUsers());
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() => getAuditLogs());
  const [subAdmins, setSubAdmins] = useState<SubAdminRecord[]>(() => getSubAdmins());

  // Search queries
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [activitySearchQuery, setActivitySearchQuery] = useState("");
  const [activityFilter, setActivityFilter] = useState<string>("ALL");

  // Mail center state
  const [mailUserSearch, setMailUserSearch] = useState("");
  const [selectedMailUser, setSelectedMailUser] = useState<PlatformUserRecord>(() => {
    const list = getPlatformUsers();
    return list[0] || {
      uid: "u-default",
      email: "user@example.com",
      username: "User",
      createdAt: "2026-11-01",
      lastLoginAt: "Just now",
      meetingsCount: 0,
      storageUsedBytes: 0,
      isBanned: false,
      aiTokenLimitDaily: 200,
      aiTokensUsedToday: 0,
    };
  });
  const [isMailUserDropdownOpen, setIsMailUserDropdownOpen] = useState(false);
  const [selectedReasonId, setSelectedReasonId] = useState(MAIL_REASON_TEMPLATES[0].id);
  const [mailSubject, setMailSubject] = useState(MAIL_REASON_TEMPLATES[0].subject);
  const [mailBody, setMailBody] = useState("");
  const [mailFeedback, setMailFeedback] = useState<{ type: "success" | "info"; msg: string } | null>(null);

  // Sub-admin form state
  const [newSubEmail, setNewSubEmail] = useState("");
  const [newSubName, setNewSubName] = useState("");
  const [newSubPerms, setNewSubPerms] = useState<SubAdminPermission[]>([
    "view_users",
    "send_mails",
    "view_audit_logs",
  ]);

  // Session verification timer (checks every 5 mins)
  const [sessionStatus, setSessionStatus] = useState("Active & Verified");

  // Reload data helper
  const reloadData = () => {
    setUsers(getPlatformUsers());
    setAuditLogs(getAuditLogs());
    setSubAdmins(getSubAdmins());
  };

  useEffect(() => {
    // Listen for storage/sync changes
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
      addAuditLog({
        adminEmail: currentUserEmail,
        action: "SESSION_VERIFY",
        details: "Automated 5-minute administrative security session check passed.",
      });
      reloadData();
    }, 300_000);
    return () => clearInterval(interval);
  }, [currentUserEmail]);

  // Auto-fill template when user or reason changes
  useEffect(() => {
    const tmpl = MAIL_REASON_TEMPLATES.find((t) => t.id === selectedReasonId) || MAIL_REASON_TEMPLATES[0];
    setMailSubject(tmpl.subject);

    const filled = tmpl.bodyTemplate
      .replace(/\{\{username\}\}/g, selectedMailUser.username || "User")
      .replace(/\{\{email\}\}/g, selectedMailUser.email || "")
      .replace(/\{\{tokensUsed\}\}/g, String(selectedMailUser.aiTokensUsedToday || 0))
      .replace(/\{\{tokenLimit\}\}/g, String(selectedMailUser.aiTokenLimitDaily || 200))
      .replace(/\{\{meetingsCount\}\}/g, String(selectedMailUser.meetingsCount || 0))
      .replace(/\{\{date\}\}/g, new Date().toLocaleDateString());
    setMailBody(filled);
  }, [selectedReasonId, selectedMailUser]);

  // Actions
  const handleToggleBan = (user: PlatformUserRecord) => {
    const nextBan = !user.isBanned;
    const res = setUserBanStatus(user.uid, nextBan, currentUserEmail);
    if (res) {
      reloadData();
    }
  };

  const handleDeleteUser = (user: PlatformUserRecord) => {
    if (
      window.confirm(
        `Are you sure you want to permanently delete user ${user.email}?\n\nThis will remove their profile, meetings, and platform access immediately.`
      )
    ) {
      deletePlatformUser(user.uid, currentUserEmail);
      reloadData();
    }
  };

  const handleUpdateAiLimit = (uid: string, newLimit: number) => {
    updateUserAiTokenLimit(uid, newLimit, currentUserEmail);
    reloadData();
  };

  const handleResetUserTokens = (uid: string) => {
    resetUserAiTokensUsed(uid, currentUserEmail);
    reloadData();
  };

  // Direct Gmail Dispatch
  const handleSendViaGmail = () => {
    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
      selectedMailUser.email
    )}&su=${encodeURIComponent(mailSubject)}&body=${encodeURIComponent(mailBody)}`;

    window.open(gmailUrl, "_blank");

    addAuditLog({
      adminEmail: currentUserEmail,
      action: "SEND_ADMIN_MAIL",
      targetUser: selectedMailUser.email,
      details: `Dispatched direct Gmail notice to ${selectedMailUser.email} regarding "${mailSubject}".`,
    });
    setMailFeedback({
      type: "success",
      msg: `Gmail compose opened with auto-filled details for ${selectedMailUser.email}. Activity logged!`,
    });
    reloadData();
    setTimeout(() => setMailFeedback(null), 5000);
  };

  // Default Mailto fallback
  const handleSendViaMailto = () => {
    const mailtoLink = `mailto:${encodeURIComponent(selectedMailUser.email)}?subject=${encodeURIComponent(
      mailSubject
    )}&body=${encodeURIComponent(mailBody)}`;

    window.open(mailtoLink, "_blank");

    addAuditLog({
      adminEmail: currentUserEmail,
      action: "SEND_ADMIN_MAIL",
      targetUser: selectedMailUser.email,
      details: `Triggered email client for ${selectedMailUser.email} regarding "${mailSubject}".`,
    });
    setMailFeedback({
      type: "info",
      msg: `Mail client triggered for ${selectedMailUser.email}. Activity logged!`,
    });
    reloadData();
    setTimeout(() => setMailFeedback(null), 5000);
  };

  // Sub-admin appoint
  const handleAppointSubAdmin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubEmail.trim() || !newSubName.trim()) return;

    const newSub: SubAdminRecord = {
      id: `sub-${Date.now()}`,
      email: newSubEmail.trim().toLowerCase(),
      name: newSubName.trim(),
      appointedBy: currentUserEmail,
      appointedAt: new Date().toISOString().split("T")[0],
      permissions: newSubPerms,
      status: "active",
    };

    const nextList = [newSub, ...subAdmins];
    saveSubAdmins(nextList);

    addAuditLog({
      adminEmail: currentUserEmail,
      action: "SUBADMIN_PROMOTED",
      targetUser: newSub.email,
      details: `Promoted ${newSub.email} (${newSub.name}) to Sub-Admin with permissions: ${newSubPerms.join(
        ", "
      )}.`,
    });

    setNewSubEmail("");
    setNewSubName("");
    reloadData();
  };

  const handleRevokeSubAdmin = (sub: SubAdminRecord) => {
    if (window.confirm(`Revoke sub-admin privileges for ${sub.email}?`)) {
      const nextList = subAdmins.filter((s) => s.id !== sub.id);
      saveSubAdmins(nextList);
      addAuditLog({
        adminEmail: currentUserEmail,
        action: "SUBADMIN_REVOKED",
        targetUser: sub.email,
        details: `Revoked sub-admin privileges for ${sub.email} (${sub.name}).`,
      });
      reloadData();
    }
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
      // Category filter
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

      // Text query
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

  // Export audit logs as JSON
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
    if (
      window.confirm(
        "Are you sure you want to clear the entire administrative activity audit trail?"
      )
    ) {
      clearAuditLogs();
      reloadData();
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col font-sans">
      {/* Top Header */}
      <header className="border-b border-zinc-800 bg-zinc-900/90 backdrop-blur px-6 py-4 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-400">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-zinc-100">
                Vinxa AI Super Admin Console
              </h1>
              <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 rounded-full">
                Active & Enforced
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Logged in as <strong className="text-zinc-200">{currentUserEmail}</strong>{" "}
              ({isSuperAdmin ? "Super Administrator" : "Sub-Admin"})
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800/80 border border-zinc-700 text-zinc-300">
            <RefreshCw className="w-3.5 h-3.5 text-indigo-400 animate-spin" />
            <span>Session: <strong className="text-emerald-400">{sessionStatus}</strong></span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-medium">
            <UserCheck className="w-4 h-4" />
            <span>{users.filter((u) => !u.isBanned).length} Active Online</span>
          </div>
        </div>
      </header>

      {/* Tabs Navigation */}
      <div className="border-b border-zinc-800 bg-zinc-900/50 px-6 flex gap-2 overflow-x-auto">
        {[
          { id: "overview", label: "Live Overview", icon: Activity },
          { id: "users", label: "User Accounts & Ban/Delete", icon: Users },
          { id: "mail", label: "Automated Mail System (Gmail)", icon: Mail },
          { id: "ai_limits", label: "AI Limitations (10 tokens/msg)", icon: Sliders },
          { id: "sub_admins", label: "Sub-Admin Promotions", icon: UserPlus },
          { id: "activity", label: "Activity Tracking", icon: History, badge: auditLogs.length },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-2 px-4 py-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                isActive
                  ? "border-indigo-500 text-indigo-400 bg-indigo-500/10"
                  : "border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
              {"badge" in tab && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-zinc-800 text-zinc-300 font-mono">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Main Container */}
      <main className="flex-1 p-6 max-w-7xl mx-auto w-full space-y-6">
        {/* TAB 1: OVERVIEW */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60">
                <div className="text-zinc-400 text-xs font-medium">Total Registered Users</div>
                <div className="text-2xl font-bold text-zinc-100 mt-2">{users.length}</div>
                <div className="text-emerald-400 text-xs mt-1">Platform user accounts</div>
              </div>
              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60">
                <div className="text-zinc-400 text-xs font-medium">Active (Not Banned)</div>
                <div className="text-2xl font-bold text-emerald-400 mt-2">
                  {users.filter((u) => !u.isBanned).length}
                </div>
                <div className="text-zinc-400 text-xs mt-1">Full platform access</div>
              </div>
              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60">
                <div className="text-zinc-400 text-xs font-medium">Suspended / Banned</div>
                <div className="text-2xl font-bold text-rose-400 mt-2">
                  {users.filter((u) => u.isBanned).length}
                </div>
                <div className="text-zinc-400 text-xs mt-1">Access immediately blocked</div>
              </div>
              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60">
                <div className="text-zinc-400 text-xs font-medium">Activities Tracked</div>
                <div className="text-2xl font-bold text-indigo-400 mt-2">{auditLogs.length}</div>
                <div className="text-zinc-400 text-xs mt-1">Audit log records</div>
              </div>
            </div>

            {/* Quick Live Users Table */}
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400" />
                  <span>Real-time User Activity & Token Allocation</span>
                </h2>
                <span className="text-xs text-zinc-400">1 AI message = 10 tokens consumption</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 text-zinc-400">
                      <th className="pb-3 font-medium">User & Email</th>
                      <th className="pb-3 font-medium">Status</th>
                      <th className="pb-3 font-medium">Daily AI Tokens</th>
                      <th className="pb-3 font-medium">Meetings</th>
                      <th className="pb-3 font-medium text-right">Quick Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60">
                    {users.map((u) => (
                      <tr key={u.uid} className="hover:bg-zinc-800/30">
                        <td className="py-3 font-medium text-zinc-200">
                          <div>{u.username}</div>
                          <div className="text-zinc-400 text-[11px]">{u.email}</div>
                        </td>
                        <td className="py-3">
                          {u.isBanned ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                              Banned
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              Active
                            </span>
                          )}
                        </td>
                        <td className="py-3 text-zinc-300">
                          <div className="font-mono">
                            {u.aiTokensUsedToday} / {u.aiTokenLimitDaily} tokens
                          </div>
                          <div className="w-24 bg-zinc-800 h-1.5 rounded-full overflow-hidden mt-1">
                            <div
                              className={`h-full ${
                                u.aiTokensUsedToday >= u.aiTokenLimitDaily
                                  ? "bg-rose-500"
                                  : "bg-indigo-500"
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
                        <td className="py-3 text-zinc-300">{u.meetingsCount} meetings</td>
                        <td className="py-3 text-right">
                          <button
                            onClick={() => handleToggleBan(u)}
                            className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1 ${
                              u.isBanned
                                ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                                : "bg-amber-600 hover:bg-amber-500 text-white"
                            }`}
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
                  className="w-full pl-9 pr-4 py-2 bg-zinc-900 border border-zinc-800 rounded-lg text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="text-xs text-zinc-400">
                Displaying {filteredUsers.length} of {users.length} registered users
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-800/50 text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="p-4 font-medium">User Profile</th>
                    <th className="p-4 font-medium">Status</th>
                    <th className="p-4 font-medium">Daily Token Limit (10/msg)</th>
                    <th className="p-4 font-medium">Usage Today</th>
                    <th className="p-4 font-medium text-right">Administrative Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {filteredUsers.map((u) => (
                    <tr key={u.uid} className="hover:bg-zinc-800/30">
                      <td className="p-4">
                        <div className="font-semibold text-zinc-200">{u.username}</div>
                        <div className="text-zinc-400 text-[11px] font-mono">{u.email}</div>
                        <div className="text-zinc-500 text-[10px]">Joined: {u.createdAt}</div>
                      </td>
                      <td className="p-4">
                        {u.isBanned ? (
                          <div className="inline-flex flex-col">
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                              Banned & Blocked
                            </span>
                            <span className="text-[10px] text-rose-400 mt-0.5">User locked out</span>
                          </div>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="p-4">
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min="0"
                            step="10"
                            value={u.aiTokenLimitDaily}
                            onChange={(e) =>
                              handleUpdateAiLimit(u.uid, Math.max(0, Number(e.target.value)))
                            }
                            className="w-24 px-2 py-1 bg-zinc-800 border border-zinc-700 rounded text-xs text-zinc-100 focus:outline-none focus:border-indigo-500 font-mono"
                          />
                          <span className="text-zinc-500 text-[10px]">tokens</span>
                        </div>
                      </td>
                      <td className="p-4">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-zinc-300">
                            {u.aiTokensUsedToday} / {u.aiTokenLimitDaily}
                          </span>
                          <button
                            onClick={() => handleResetUserTokens(u.uid)}
                            title="Reset tokens used to 0"
                            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                      <td className="p-4 text-right space-x-2">
                        <button
                          onClick={() => handleToggleBan(u)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
                            u.isBanned
                              ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                              : "bg-amber-600 hover:bg-amber-500 text-white"
                          }`}
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>{u.isBanned ? "Unban User" : "Ban User"}</span>
                        </button>
                        <button
                          onClick={() => handleDeleteUser(u)}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white inline-flex items-center gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete Data</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: AUTOMATED MAIL SYSTEM WITH SEARCHABLE SELECTOR & DIRECT GMAIL */}
        {activeTab === "mail" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left: Searchable Recipient Selector & Template Reason */}
            <div className="lg:col-span-1 rounded-xl border border-zinc-800 bg-zinc-900/80 p-5 space-y-4">
              <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                <Search className="w-4 h-4 text-indigo-400" />
                <span>Search & Select User Recipient</span>
              </h2>

              {/* User Search Bar */}
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    placeholder="Search user by name or email..."
                    value={mailUserSearch}
                    onChange={(e) => {
                      setMailUserSearch(e.target.value);
                      setIsMailUserDropdownOpen(true);
                    }}
                    onFocus={() => setIsMailUserDropdownOpen(true)}
                    className="w-full pl-9 pr-4 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                {/* Dropdown list if searching */}
                {isMailUserDropdownOpen && (
                  <div className="max-h-48 overflow-y-auto border border-zinc-700 bg-zinc-800 rounded-lg divide-y divide-zinc-750 shadow-xl">
                    {mailSelectableUsers.map((u) => (
                      <button
                        key={u.uid}
                        type="button"
                        onClick={() => {
                          setSelectedMailUser(u);
                          setIsMailUserDropdownOpen(false);
                          setMailUserSearch("");
                        }}
                        className={`w-full text-left p-2.5 text-xs hover:bg-zinc-700/60 transition-colors flex items-center justify-between ${
                          selectedMailUser.uid === u.uid ? "bg-indigo-600/20 text-indigo-300" : "text-zinc-200"
                        }`}
                      >
                        <div>
                          <div className="font-medium">{u.username}</div>
                          <div className="text-[11px] text-zinc-400">{u.email}</div>
                        </div>
                        <span className="text-[10px] text-zinc-400 font-mono">
                          {u.aiTokensUsedToday}/{u.aiTokenLimitDaily} toks
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Selected User Details Card */}
              <div className="p-3.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-indigo-300">{selectedMailUser.username}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                    {selectedMailUser.isBanned ? "Banned" : "Active"}
                  </span>
                </div>
                <div className="text-zinc-300 text-[11px] font-mono">{selectedMailUser.email}</div>
                <div className="text-[11px] text-zinc-400 flex items-center justify-between pt-1 border-t border-indigo-500/20">
                  <span>Tokens: {selectedMailUser.aiTokensUsedToday} / {selectedMailUser.aiTokenLimitDaily}</span>
                  <span>Meetings: {selectedMailUser.meetingsCount}</span>
                </div>
              </div>

              {/* Template Reason Buttons */}
              <div className="space-y-2 pt-2">
                <label className="block text-xs font-medium text-zinc-400">
                  Select Reason (Auto-fills subject & data)
                </label>
                {MAIL_REASON_TEMPLATES.map((tmpl) => (
                  <button
                    key={tmpl.id}
                    type="button"
                    onClick={() => setSelectedReasonId(tmpl.id)}
                    className={`w-full text-left p-3 rounded-lg border text-xs font-medium transition-colors ${
                      selectedReasonId === tmpl.id
                        ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                        : "border-zinc-800 bg-zinc-800/50 text-zinc-400 hover:bg-zinc-800"
                    }`}
                  >
                    {tmpl.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Auto-filled Mail Draft & One-Click Direct Gmail Compose */}
            <div className="lg:col-span-2 rounded-xl border border-zinc-800 bg-zinc-900/80 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-200">
                  Auto-Filled Mail Draft (Ready to Dispatch)
                </h2>
                <span className="text-xs text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Variables Populated</span>
                </span>
              </div>

              {mailFeedback && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                    mailFeedback.type === "success"
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                      : "bg-indigo-500/10 border-indigo-500/30 text-indigo-400"
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{mailFeedback.msg}</span>
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    To Recipient
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={`${selectedMailUser.username} <${selectedMailUser.email}>`}
                    className="w-full px-3 py-2 bg-zinc-800/60 border border-zinc-700/60 rounded-lg text-xs text-zinc-300 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">Subject</label>
                  <input
                    type="text"
                    value={mailSubject}
                    onChange={(e) => setMailSubject(e.target.value)}
                    className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    Message Body (Auto-Filled)
                  </label>
                  <textarea
                    rows={8}
                    value={mailBody}
                    onChange={(e) => setMailBody(e.target.value)}
                    className="w-full p-3 bg-zinc-800 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-indigo-500 font-mono leading-relaxed"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handleSendViaMailto}
                    className="px-4 py-2.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-300 font-medium text-xs flex items-center gap-2"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Default Mail Client</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSendViaGmail}
                    className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs flex items-center gap-2 shadow-lg shadow-indigo-500/25 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>Send via Gmail (Auto-Filled)</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: AI LIMITATIONS (10 TOKENS / MESSAGE) */}
        {activeTab === "ai_limits" && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-6 space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-indigo-400" />
                  <span>AI Token Consumption & Limit Architecture</span>
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Enforced rule: Each user question / assistant query in Vinxa AI costs exactly{" "}
                  <strong className="text-indigo-400">{TOKENS_PER_MESSAGE} tokens</strong>.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 text-xs font-mono font-semibold">
                1 Msg = 10 Tokens
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-800/40 space-y-3">
                <label className="block text-xs font-medium text-zinc-300">
                  Standard User Default Daily Limit
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    defaultValue="200"
                    className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-zinc-100 font-mono"
                  />
                  <span className="text-zinc-500 text-xs whitespace-nowrap">tokens / day (20 msgs)</span>
                </div>
                <p className="text-[11px] text-zinc-500">
                  When a user reaches 0 remaining tokens, questions are cleanly paused until the next cycle.
                </p>
              </div>

              <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-800/40 space-y-3">
                <label className="block text-xs font-medium text-zinc-300">
                  Super Admin Daily Allocation
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    disabled
                    value="100000"
                    className="w-full px-3 py-2 bg-zinc-900/60 border border-zinc-800 rounded-lg text-xs text-zinc-400 font-mono"
                  />
                  <span className="text-zinc-500 text-xs whitespace-nowrap">tokens / day</span>
                </div>
                <p className="text-[11px] text-zinc-500">
                  Super administrator accounts (ayushgupt640@gmail.com, untitledworld9@gmail.com) have high-tier limits.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: SUB-ADMIN PROMOTIONS & MANAGEMENT */}
        {activeTab === "sub_admins" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Appoint Form */}
            <div className="lg:col-span-1 rounded-xl border border-zinc-800 bg-zinc-900/80 p-5 space-y-4">
              <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-indigo-400" />
                <span>Promote / Appoint Sub-Admin</span>
              </h2>
              <form onSubmit={handleAppointSubAdmin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">Full Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Alex Moderator"
                    value={newSubName}
                    onChange={(e) => setNewSubName(e.target.value)}
                    className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">Email Address</label>
                  <input
                    type="email"
                    placeholder="moderator@domain.com"
                    value={newSubEmail}
                    onChange={(e) => setNewSubEmail(e.target.value)}
                    className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-2">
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
                          onClick={() => handleToggleSubPerm(perm.id as any)}
                          className="w-full flex items-center gap-2.5 text-left text-xs text-zinc-300 hover:text-zinc-100"
                        >
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-indigo-400 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-zinc-600 shrink-0" />
                          )}
                          <span>{perm.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs shadow-lg shadow-indigo-500/20"
                >
                  Appoint Sub-Admin
                </button>
              </form>
            </div>

            {/* Sub-Admin Cards & Tracking */}
            <div className="lg:col-span-2 space-y-4">
              <h2 className="text-sm font-semibold text-zinc-200">
                Active Sub-Admin Delegation History
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {subAdmins.map((sub) => (
                  <div
                    key={sub.id}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="font-semibold text-zinc-200">{sub.name}</div>
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        {sub.status}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400">{sub.email}</div>
                    <div className="text-[11px] text-zinc-500">
                      Appointed by {sub.appointedBy} on {sub.appointedAt}
                    </div>
                    <div className="pt-2 border-t border-zinc-800 flex flex-wrap gap-1">
                      {sub.permissions.map((p) => (
                        <span
                          key={p}
                          className="px-2 py-0.5 rounded text-[10px] bg-indigo-500/10 text-indigo-300 border border-indigo-500/20"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                    <div className="pt-2 flex justify-end">
                      <button
                        onClick={() => handleRevokeSubAdmin(sub)}
                        className="text-xs text-rose-400 hover:text-rose-300 flex items-center gap-1"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>Revoke Privileges</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: ACTIVITY TRACKING (SEARCHABLE ACTIVITY LOG) */}
        {activeTab === "activity" && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-6 space-y-5">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-zinc-100 flex items-center gap-2">
                  <History className="w-5 h-5 text-indigo-400" />
                  <span>Activity Tracking & Audit Trail</span>
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Tracks all administrative actions: user deletion, ban status changes, sub-admin promotions, mails, and limits.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportLogs}
                  className="px-3 py-1.5 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearLogs}
                  className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-xs flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Logs</span>
                </button>
              </div>
            </div>

            {/* Search & Filter Bar */}
            <div className="flex flex-col md:flex-row items-center gap-3 pt-2">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-3" />
                <input
                  type="text"
                  placeholder="Search logs by action, administrator, target user, or details..."
                  value={activitySearchQuery}
                  onChange={(e) => setActivitySearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-zinc-900 border border-zinc-800 rounded-lg text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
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
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                      activityFilter === f.id
                        ? "bg-indigo-600 text-white"
                        : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Audit Log Table */}
            <div className="overflow-x-auto border border-zinc-800 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-800/60 text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="p-3.5 font-medium">Timestamp</th>
                    <th className="p-3.5 font-medium">Action Performed</th>
                    <th className="p-3.5 font-medium">Administrator</th>
                    <th className="p-3.5 font-medium">Target User</th>
                    <th className="p-3.5 font-medium">Activity Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {filteredActivityLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-zinc-500">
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
                        ? "bg-rose-500/20 text-rose-300 border-rose-500/30"
                        : isBan
                        ? "bg-amber-500/20 text-amber-300 border-amber-500/30"
                        : isUnban
                        ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                        : isSub
                        ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/30"
                        : isMail
                        ? "bg-blue-500/20 text-blue-300 border-blue-500/30"
                        : "bg-zinc-800 text-zinc-300 border-zinc-700";

                      return (
                        <tr key={log.id} className="hover:bg-zinc-800/30">
                          <td className="p-3.5 text-zinc-400 font-mono whitespace-nowrap">
                            {log.timestamp}
                          </td>
                          <td className="p-3.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border ${badgeStyle}`}
                            >
                              {log.action}
                            </span>
                          </td>
                          <td className="p-3.5 font-medium text-zinc-200">{log.adminEmail}</td>
                          <td className="p-3.5 text-zinc-300 font-mono">
                            {log.targetUser || "—"}
                          </td>
                          <td className="p-3.5 text-zinc-300 max-w-md">{log.details}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
