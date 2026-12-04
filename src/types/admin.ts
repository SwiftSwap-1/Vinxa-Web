export type SubAdminPermission =
  | "view_users"
  | "ban_users"
  | "delete_data"
  | "manage_ai_limits"
  | "send_mails"
  | "view_audit_logs";

export interface SubAdminRecord {
  id: string;
  email: string;
  targetUid?: string;
  name: string;
  appointedBy: string;
  appointedAt: string;
  permissions: SubAdminPermission[];
  status: "active" | "suspended";
}

export interface PlatformUserRecord {
  uid: string;
  email: string;
  username: string;
  createdAt: string;
  lastLoginAt: string;
  lastLoginAtMs?: number;
  meetingsCount: number;
  storageUsedBytes: number;
  isBanned: boolean;
  aiTokenLimitDaily: number;
  hasCustomAiLimit?: boolean;
  aiLimitUpdatedAtMs?: number;
  aiTokensUsedToday: number;
  lastTokenResetDate?: string;
  isSubAdmin?: boolean;
}

export interface SystemAiConfig {
  defaultUserDailyTokens: number;
  superAdminDailyTokens: number;
  tokensPerMessage: number;
  systemLimitUpdatedAtMs: number;
  updatedBy?: string;
}

export interface UserLiveQuotaState {
  uid?: string;
  email: string;
  username: string;
  used: number;
  limit: number;
  remaining: number;
  isBanned: boolean;
  hasCustomAiLimit: boolean;
  systemDefaultDailyTokens: number;
  tokensPerMessage: number;
  subAdminRecord?: SubAdminRecord | null;
}

export interface AuditLogEntry {
  id: string;
  adminEmail: string;
  action: string;
  targetUser?: string;
  details: string;
  timestamp: string;
  createdAtMs?: number;
}

export interface MailReasonTemplate {
  id: string;
  label: string;
  subject: string;
  bodyTemplate: string;
}

export const SUPER_ADMIN_EMAILS = [
  "ayushgupt640@gmail.com",
  "untitledworld9@gmail.com",
];

export const MAIL_REASON_TEMPLATES: MailReasonTemplate[] = [
  {
    id: "ai_limit_warning",
    label: "AI Limit Warning",
    subject: "Vinxa Live — AI Usage Limit Notice",
    bodyTemplate:
      "Hello {{username}},\n\nWe noticed you are approaching your daily AI usage limit on Vinxa Live. Your current usage is {{tokensUsed}} / {{tokenLimit}} tokens.\n\nAccess your workspace anytime at: https://vinxa-web.pages.dev\n\nBest regards,\nVinxa Live Admin Team",
  },
  {
    id: "account_notice",
    label: "Account Policy Notice",
    subject: "Important Information Regarding Your Vinxa Live Account",
    bodyTemplate:
      "Hello {{username}},\n\nThis is an official notice regarding your Vinxa Live account ({{email}}). Please ensure compliance with platform usage guidelines.\n\nOpen Vinxa Live platform: https://vinxa-web.pages.dev\n\nBest regards,\nVinxa Live Support",
  },
  {
    id: "security_alert",
    label: "Security & Login Alert",
    subject: "Vinxa Live Security Verification",
    bodyTemplate:
      "Hello {{username}},\n\nWe recorded a security status review for your account. Access your secure portal at https://vinxa-web.pages.dev\n\nStay secure,\nVinxa Live Security",
  },
  {
    id: "custom_message",
    label: "Custom Notification",
    subject: "Update from Vinxa Live Administration",
    bodyTemplate:
      "Hello {{username}},\n\n[Enter your message details here]\n\nAccess Vinxa Live platform: https://vinxa-web.pages.dev\n\nRegards,\nVinxa Administration",
  },
];
