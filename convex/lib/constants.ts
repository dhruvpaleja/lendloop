// Shared between Convex functions and the Next.js UI.

export const CATEGORIES = [
  "Power tools",
  "Hand tools",
  "Garden",
  "Ladders",
  "Cleaning",
  "Outdoors",
  "Kitchen",
  "Other",
] as const;

export const CONDITIONS = ["new", "good", "fair", "worn"] as const;

export const LOAN_STATUSES = ["requested", "approved", "declined", "cancelled", "returned"] as const;

export const AUTOMATION_KINDS = [
  "notification_sent",
  "notification_failed",
  "reminder_sent",
  "reminder_failed",
  "workflow_error",
] as const;

// Loan events Convex sends to the n8n request-notification webhook.
export const LOAN_EVENTS = [
  "loan.requested",
  "loan.approved",
  "loan.declined",
  "loan.cancelled",
  "loan.returned",
] as const;
export type LoanEvent = (typeof LOAN_EVENTS)[number];

export const LIMITS = {
  toolName: 80,
  description: 600,
  maxLoanDays: 30,
  maxDaysAhead: 90,
} as const;
