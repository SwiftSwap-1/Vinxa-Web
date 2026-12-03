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
  meetingsCount: number;
  storageUsedBytes: number;
  isBanned: boolean;
  aiTokenLimitDaily: number;
  aiTokensUsedToday: number;
  isSubAdmin?: boolean;
}

export interface AuditLogEntry {
  id: string;
  adminEmail: string;
  action: string;
  targetUser?: string;
  details: string;
  timestamp: string;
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
      "Hello {{username}},\n\nWe noticed you are approaching your daily AI usage limit on Vinxa Live. Your current usage is {{tokensUsed}} / {{tokenLimit}} tokens.\n\nPlease optimize your meeting transcripts or upgrade your plan if needed.\n\nBest regards,\nVinxa Live Admin Team",
  },
  {
    id: "account_notice",
    label: "Account Policy Notice",
    subject: "Important Information Regarding Your Vinxa Live Account",
    bodyTemplate:
      "Hello {{username}},\n\nThis is an official notice regarding your Vinxa Live account ({{email}}). Please ensure compliance with platform usage guidelines.\n\nIf you have any questions, reply directly to this notice.\n\nBest regards,\nVinxa Live Support",
  },
  {
    id: "security_alert",
    label: "Security & Login Alert",
    subject: "Vinxa Live Security Verification",
    bodyTemplate:
      "Hello {{username}},\n\nWe recorded a security status review for your account. If this was you, no action is required.\n\nStay secure,\nVinxa Live Security",
  },
  {
    id: "custom_message",
    label: "Custom Notification",
    subject: "Update from Vinxa Live Administration",
    bodyTemplate:
      "Hello {{username}},\n\n[Enter your message details here]\n\nRegards,\nVinxa Administration",
  },
];
