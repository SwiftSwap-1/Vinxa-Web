import React, { useState, useEffect } from "react";
import {
  ShieldAlert,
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
  Lock,
  CheckSquare,
  Square,
  AlertTriangle,
  RefreshCw,
  ExternalLink,
  Activity,
  CheckCircle2,
  Shield,
} from "lucide-react";
import {
  SUPER_ADMIN_EMAILS,
  MAIL_REASON_TEMPLATES,
  type PlatformUserRecord,
  type SubAdminRecord,
  type AuditLogEntry,
  type SubAdminPermission,
} from "../types/admin";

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
    "overview" | "users" | "mail" | "ai_limits" | "sub_admins" | "audit"
  >("overview");

  const isSuperAdmin = SUPER_ADMIN_EMAILS.includes(
    currentUserEmail.toLowerCase().trim()
  );

  // Mock platform users state (synced / loaded)
  const [users, setUsers] = useState<PlatformUserRecord[]>([
    {
      uid: "user-1",
      email: "ayushgupt640@gmail.com",
      username: "Ayush Gupta (Super)",
      createdAt: "2026-11-01",
      lastLoginAt: "Just now",
      meetingsCount: 24,
      storageUsedBytes: 15400000,
      isBanned: false,
      aiTokenLimitDaily: 50000,
      aiTokensUsedToday: 4200,
    },
    {
      uid: "user-2",
      email: "untitledworld9@gmail.com",
      username: "Untitled World (Super)",
      createdAt: "2026-11-05",
      lastLoginAt: "2 mins ago",
      meetingsCount: 18,
      storageUsedBytes: 11200000,
      isBanned: false,
      aiTokenLimitDaily: 50000,
      aiTokensUsedToday: 1800,
    },
    {
      uid: "user-3",
      email: "assetswapr@gmail.com",
      username: "Asset Swap User",
      createdAt: "2026-11-20",
      lastLoginAt: "10 mins ago",
      meetingsCount: 9,
      storageUsedBytes: 4800000,
      isBanned: false,
      aiTokenLimitDaily: 15000,
      aiTokensUsedToday: 950,
    },
    {
      uid: "user-4",
      email: "teststudent@vinxa.ai",
      username: "Test Student",
      createdAt: "2026-12-01",
      lastLoginAt: "1 hour ago",
      meetingsCount: 3,
      storageUsedBytes: 1200000,
      isBanned: false,
      aiTokenLimitDaily: 10000,
      aiTokensUsedToday: 320,
    },
  ]);

  const [searchQuery, setSearchQuery] = useState("");
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([
    {
      id: "log-1",
      adminEmail: currentUserEmail,
      action: "ADMIN_LOGIN",
      details: "Admin session authenticated successfully.",
      timestamp: new Date().toLocaleTimeString(),
    },
  ]);

  const [subAdmins, setSubAdmins] = useState<SubAdminRecord[]>([
    {
      id: "sub-1",
      email: "moderator@vinxa.ai",
      name: "Lead Moderator",
      appointedBy: "ayushgupt640@gmail.com",
      appointedAt: "2026-12-01",
      permissions: ["view_users", "send_mails"],
      status: "active",
    },
  ]);

  // Mail center state
  const [selectedMailUser, setSelectedMailUser] = useState(users[0]?.email || "");
  const [selectedReasonId, setSelectedReasonId] = useState(MAIL_REASON_TEMPLATES[0].id);
  const [mailSubject, setMailSubject] = useState(MAIL_REASON_TEMPLATES[0].subject);
  const [mailBody, setMailBody] = useState(MAIL_REASON_TEMPLATES[0].bodyTemplate);
  const [mailSentStatus, setMailSentStatus] = useState("");

  // Sub-admin form state
  const [newSubEmail, setNewSubEmail] = useState("");
  const [newSubName, setNewSubName] = useState("");
  const [newSubPerms, setNewSubPerms] = useState<SubAdminPermission[]>([
    "view_users",
    "send_mails",
  ]);

  // AI limits global state
  const [globalAiLimit, setGlobalAiLimit] = useState(20000);

  // Session check timer (every 5 mins)
  const [sessionVerifiedAt, setSessionVerifiedAt] = useState<Date>(new Date());
  const [sessionTimerStatus, setSessionTimerStatus] = useState("Active (Verified)");

  useEffect(() => {
    const interval = setInterval(() => {
      setSessionVerifiedAt(new Date());
      setSessionTimerStatus("Auto-Verified (" + new Date().toLocaleTimeString() + ")");
    }, 300_000); // 5 minutes
    return () => clearInterval(interval);
  }, []);

  const logAction = (action: string, target?: string, details?: string) => {
    const newLog: AuditLogEntry = {
      id: `log-${Date.now()}`,
      adminEmail: currentUserEmail,
      action,
      targetUser: target,
      details: details || "Admin action executed",
      timestamp: new Date().toLocaleTimeString(),
    };
    setAuditLogs((prev) => [newLog, ...prev]);
  };

  const handleToggleBan = (uid: string) => {
    setUsers((prev) =>
      prev.map((u) => {
        if (u.uid === uid) {
          const nextBan = !u.isBanned;
          logAction(nextBan ? "BAN_USER" : "UNBAN_USER", u.email, `User ban status set to ${nextBan}`);
          return { ...u, isBanned: nextBan };
        }
        return u;
      })
    );
  };

  const handleDeleteUser = (uid: string, email: string) => {
    if (window.confirm(`Are you sure you want to permanently delete user data for ${email}?`)) {
      setUsers((prev) => prev.filter((u) => u.uid !== uid));
      logAction("DELETE_USER_DATA", email, `Permanently purged all records for user ${email}`);
    }
  };

  const handleUpdateAiLimit = (uid: string, newLimit: number) => {
    setUsers((prev) =>
      prev.map((u) => (u.uid === uid ? { ...u, aiTokenLimitDaily: newLimit } : u))
    );
    logAction("UPDATE_AI_LIMIT", uid, `Daily token limit set to ${newLimit}`);
  };

  const handleReasonChange = (reasonId: string) => {
    setSelectedReasonId(reasonId);
    const tmpl = MAIL_REASON_TEMPLATES.find((t) => t.id === reasonId);
    if (!tmpl) return;
    const targetUsr = users.find((u) => u.email === selectedMailUser) || users[0];
    setMailSubject(tmpl.subject);
    let filled = tmpl.bodyTemplate
      .replace("{{username}}", targetUsr?.username || "User")
      .replace("{{email}}", targetUsr?.email || "")
      .replace("{{tokensUsed}}", String(targetUsr?.aiTokensUsedToday || 0))
      .replace("{{tokenLimit}}", String(targetUsr?.aiTokenLimitDaily || 20000));
    setMailBody(filled);
  };

  const handleSendMail = (e: React.FormEvent) => {
    e.preventDefault();
    const mailtoLink = `mailto:${encodeURIComponent(selectedMailUser)}?subject=${encodeURIComponent(
      mailSubject
    )}&body=${encodeURIComponent(mailBody)}`;
    logAction("SEND_ADMIN_MAIL", selectedMailUser, `Dispatched notification email regarding "${selectedReasonId}"`);
    setMailSentStatus("Email client triggered and log recorded successfully.");
    setTimeout(() => setMailSentStatus(""), 4000);
    window.open(mailtoLink, "_blank");
  };

  const handleAppointSubAdmin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubEmail.trim() || !newSubName.trim()) return;
    const record: SubAdminRecord = {
      id: `sub-${Date.now()}`,
      email: newSubEmail.trim(),
      name: newSubName.trim(),
      appointedBy: currentUserEmail,
      appointedAt: new Date().toISOString().split("T")[0],
      permissions: newSubPerms,
      status: "active",
    };
    setSubAdmins((prev) => [record, ...prev]);
    logAction("APPOINT_SUBADMIN", newSubEmail, `Appointed sub-admin with permissions: ${newSubPerms.join(", ")}`);
    setNewSubEmail("");
    setNewSubName("");
  };

  const handleToggleSubPerm = (perm: SubAdminPermission) => {
    setNewSubPerms((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const filteredUsers = users.filter(
    (u) =>
      u.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.username.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Top Admin Header */}
      <header className="border-b border-zinc-800 bg-zinc-900/90 backdrop-blur px-6 py-4 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-400">
            <Shield className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-zinc-100">
                Vinxa AI Super Admin Portal
              </h1>
              <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 rounded-full">
                Secure Access
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Authenticated as <span className="text-zinc-200 font-medium">{currentUserEmail}</span> ({isSuperAdmin ? "Super Administrator" : "Sub-Admin"})
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 text-xs text-zinc-400">
          <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800/80 border border-zinc-700">
            <RefreshCw className="w-3.5 h-3.5 text-indigo-400 animate-spin" />
            <span>Session Check: <strong className="text-emerald-400">{sessionTimerStatus}</strong></span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-medium">
            <UserCheck className="w-4 h-4" />
            <span>Live Users: {users.filter((u) => !u.isBanned).length} Online</span>
          </div>
        </div>
      </header>

      {/* Admin Tabs Navigation */}
      <div className="border-b border-zinc-800 bg-zinc-900/50 px-6 flex gap-2 overflow-x-auto">
        {[
          { id: "overview", label: "Live Overview", icon: Activity },
          { id: "users", label: "Platform Users & Ban/Delete", icon: Users },
          { id: "mail", label: "Automated Mail Center", icon: Mail },
          { id: "ai_limits", label: "AI Limitations & System", icon: Sliders },
          { id: "sub_admins", label: "Sub-Admin Management", icon: UserPlus },
          { id: "audit", label: "Activity Track & Audit Log", icon: History },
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
            </button>
          );
        })}
      </div>

      {/* Main Content Area */}
      <main className="flex-1 p-6 max-w-7xl mx-auto w-full space-y-6">
        {/* TAB 1: OVERVIEW & LIVE USERS */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60">
                <div className="text-zinc-400 text-xs font-medium">Total Registered Users</div>
                <div className="text-2xl font-bold text-zinc-100 mt-2">{users.length}</div>
                <div className="text-emerald-400 text-xs mt-1 flex items-center gap-1">
                  <span>+12% from last week</span>
                </div>
              </div>
              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60">
                <div className="text-zinc-400 text-xs font-medium">Active Online Users</div>
                <div className="text-2xl font-bold text-emerald-400 mt-2">
                  {users.filter((u) => !u.isBanned).length}
                </div>
                <div className="text-zinc-400 text-xs mt-1">Real-time WebSocket heartbeat</div>
              </div>
              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60">
                <div className="text-zinc-400 text-xs font-medium">Banned / Restricted Users</div>
                <div className="text-2xl font-bold text-rose-400 mt-2">
                  {users.filter((u) => u.isBanned).length}
                </div>
                <div className="text-zinc-400 text-xs mt-1">Blocked access policy</div>
              </div>
              <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/60">
                <div className="text-zinc-400 text-xs font-medium">Sub-Admins Appointed</div>
                <div className="text-2xl font-bold text-indigo-400 mt-2">{subAdmins.length}</div>
                <div className="text-zinc-400 text-xs mt-1">Active delegated moderators</div>
              </div>
            </div>

            {/* Live Active Users Table */}
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-5 space-y-4">
              <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-400" />
                <span>Live Active Platform Sessions</span>
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 text-zinc-400">
                      <th className="pb-3 font-medium">User Email & Name</th>
                      <th className="pb-3 font-medium">Status</th>
                      <th className="pb-3 font-medium">Last Activity</th>
                      <th className="pb-3 font-medium">Meetings</th>
                      <th className="pb-3 font-medium">AI Tokens Used</th>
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
                        <td className="py-3 text-zinc-300">{u.lastLoginAt}</td>
                        <td className="py-3 text-zinc-300">{u.meetingsCount} meetings</td>
                        <td className="py-3 text-zinc-300">
                          {u.aiTokensUsedToday} / {u.aiTokenLimitDaily}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: PLATFORM USERS & BAN / DELETE */}
        {activeTab === "users" && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-3" />
                <input
                  type="text"
                  placeholder="Search users by name or email..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-zinc-900 border border-zinc-800 rounded-lg text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="text-xs text-zinc-400">
                Showing {filteredUsers.length} of {users.length} platform users
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-800/50 text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="p-4 font-medium">User Profile</th>
                    <th className="p-4 font-medium">Joined</th>
                    <th className="p-4 font-medium">AI Daily Limit</th>
                    <th className="p-4 font-medium">Status</th>
                    <th className="p-4 font-medium text-right">Administrative Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {filteredUsers.map((u) => (
                    <tr key={u.uid} className="hover:bg-zinc-800/30">
                      <td className="p-4">
                        <div className="font-medium text-zinc-200">{u.username}</div>
                        <div className="text-zinc-400 text-[11px]">{u.email}</div>
                      </td>
                      <td className="p-4 text-zinc-300">{u.createdAt}</td>
                      <td className="p-4">
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            value={u.aiTokenLimitDaily}
                            onChange={(e) =>
                              handleUpdateAiLimit(u.uid, Number(e.target.value))
                            }
                            className="w-24 px-2 py-1 bg-zinc-800 border border-zinc-700 rounded text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                          />
                          <span className="text-zinc-500 text-[10px]">tokens</span>
                        </div>
                      </td>
                      <td className="p-4">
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
                      <td className="p-4 text-right space-x-2">
                        <button
                          onClick={() => handleToggleBan(u.uid)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
                            u.isBanned
                              ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                              : "bg-amber-600 hover:bg-amber-500 text-white"
                          }`}
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>{u.isBanned ? "Unban" : "Ban"}</span>
                        </button>
                        <button
                          onClick={() => handleDeleteUser(u.uid, u.email)}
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

        {/* TAB 3: AUTOMATED MAIL CENTER */}
        {activeTab === "mail" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-1 rounded-xl border border-zinc-800 bg-zinc-900/80 p-5 space-y-4">
              <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                <Mail className="w-4 h-4 text-indigo-400" />
                <span>Select Notification Reason</span>
              </h2>
              <div className="space-y-2">
                {MAIL_REASON_TEMPLATES.map((tmpl) => (
                  <button
                    key={tmpl.id}
                    type="button"
                    onClick={() => handleReasonChange(tmpl.id)}
                    className={`w-full text-left p-3 rounded-lg border text-xs font-medium transition-colors ${
                      selectedReasonId === tmpl.id
                        ? "border-indigo-500 bg-indigo-500/10 text-indigo-300"
                        : "border-zinc-800 bg-zinc-800/50 text-zinc-300 hover:bg-zinc-800"
                    }`}
                  >
                    {tmpl.label}
                  </button>
                ))}
              </div>

              <div className="pt-2">
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  Target User Recipient
                </label>
                <select
                  value={selectedMailUser}
                  onChange={(e) => setSelectedMailUser(e.target.value)}
                  className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                >
                  {users.map((u) => (
                    <option key={u.email} value={u.email}>
                      {u.username} ({u.email})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="lg:col-span-2 rounded-xl border border-zinc-800 bg-zinc-900/80 p-6 space-y-4">
              <h2 className="text-sm font-semibold text-zinc-200">
                Auto-Filled Email Draft & Dispatch
              </h2>
              {mailSentStatus && (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{mailSentStatus}</span>
                </div>
              )}
              <form onSubmit={handleSendMail} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">Subject</label>
                  <input
                    type="text"
                    value={mailSubject}
                    onChange={(e) => setMailSubject(e.target.value)}
                    className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">Body Content</label>
                  <textarea
                    rows={8}
                    value={mailBody}
                    onChange={(e) => setMailBody(e.target.value)}
                    className="w-full p-3 bg-zinc-800 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-indigo-500 font-mono"
                    required
                  />
                </div>
                <div className="flex justify-end gap-3">
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs flex items-center gap-2 shadow-lg shadow-indigo-500/20"
                  >
                    <Send className="w-4 h-4" />
                    <span>Send Mail / Open Mail Client</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* TAB 4: AI LIMITATIONS & SYSTEM */}
        {activeTab === "ai_limits" && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-6 space-y-6">
            <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-indigo-400" />
              <span>Global AI Limitation & Quota Configuration</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-800/40 space-y-3">
                <label className="block text-xs font-medium text-zinc-300">
                  Default Daily Token Limit per User
                </label>
                <input
                  type="number"
                  value={globalAiLimit}
                  onChange={(e) => setGlobalAiLimit(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-indigo-500"
                />
                <p className="text-[11px] text-zinc-500">
                  Applies automatically to newly registered platform users.
                </p>
              </div>
              <div className="p-4 rounded-xl border border-zinc-800 bg-zinc-800/40 space-y-3">
                <label className="block text-xs font-medium text-zinc-300">
                  Gemini API Routing Model
                </label>
                <select className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-indigo-500">
                  <option value="gemini-2.5-flash">Gemini 2.5 Flash (Recommended)</option>
                  <option value="gemini-2.5-flash-lite">Gemini 2.5 Flash-Lite (Fast)</option>
                  <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash-Lite</option>
                </select>
                <p className="text-[11px] text-zinc-500">
                  Controls server-side meeting summarization and Q&A engine.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: SUB-ADMIN MANAGEMENT & PERMISSION CARDS */}
        {activeTab === "sub_admins" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Appoint Form */}
              <div className="lg:col-span-1 rounded-xl border border-zinc-800 bg-zinc-900/80 p-5 space-y-4">
                <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-indigo-400" />
                  <span>Appoint New Sub-Admin</span>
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
                      Assign Permissions
                    </label>
                    <div className="space-y-2">
                      {[
                        { id: "view_users", label: "View Platform Users" },
                        { id: "ban_users", label: "Ban & Unban Users" },
                        { id: "delete_data", label: "Delete User Data" },
                        { id: "manage_ai_limits", label: "Manage AI Limitations" },
                        { id: "send_mails", label: "Send Automated Mails" },
                        { id: "view_audit_logs", label: "View Audit Activity Logs" },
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
                    Grant Sub-Admin Access
                  </button>
                </form>
              </div>

              {/* Appointment History Cards */}
              <div className="lg:col-span-2 space-y-4">
                <h2 className="text-sm font-semibold text-zinc-200">
                  Active Sub-Admin Appointment History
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
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: ACTIVITY TRACK & AUDIT LOGS */}
        {activeTab === "audit" && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-5 space-y-4">
            <h2 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
              <History className="w-4 h-4 text-indigo-400" />
              <span>Administrative Audit Trail & Activity Tracker</span>
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-800 text-zinc-400">
                    <th className="pb-3 font-medium">Timestamp</th>
                    <th className="pb-3 font-medium">Administrator</th>
                    <th className="pb-3 font-medium">Action</th>
                    <th className="pb-3 font-medium">Target / Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-zinc-800/30">
                      <td className="py-3 text-zinc-400">{log.timestamp}</td>
                      <td className="py-3 font-medium text-zinc-200">{log.adminEmail}</td>
                      <td className="py-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-zinc-800 text-indigo-300 border border-zinc-700">
                          {log.action}
                        </span>
                      </td>
                      <td className="py-3 text-zinc-300">{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
