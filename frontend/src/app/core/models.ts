export type Role = 'ceo' | 'manager' | 'employee';

export interface DepartmentRef { id: number; name: string; }

export interface CompanyDayHours {
  day_of_week: number;
  day_name: string;
  open_time: string | null;
  close_time: string | null;
  is_closed: boolean;
}

export const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

export function normalizeCompanyHours(
  company?: { open_time?: string | null; close_time?: string | null; hours?: CompanyDayHours[] } | null
): CompanyDayHours[] {
  if (company?.hours && company.hours.length === 7) {
    const byDay = new Map(company.hours.map(h => [h.day_of_week, h]));
    return WEEKDAY_NAMES.map((name, idx) => {
      const h = byDay.get(idx);
      if (!h) {
        return { day_of_week: idx, day_name: name, open_time: null, close_time: null, is_closed: true };
      }
      const isClosed = !!h.is_closed || !h.open_time || !h.close_time;
      return {
        day_of_week: idx,
        day_name: h.day_name || name,
        open_time: isClosed ? null : h.open_time,
        close_time: isClosed ? null : h.close_time,
        is_closed: isClosed,
      };
    });
  }

  const defOpen = company?.open_time || '08:00:00';
  const defClose = company?.close_time || '18:00:00';
  return WEEKDAY_NAMES.map((name, idx) =>
    idx < 5
      ? { day_of_week: idx, day_name: name, open_time: defOpen, close_time: defClose, is_closed: false }
      : { day_of_week: idx, day_name: name, open_time: null, close_time: null, is_closed: true }
  );
}

export interface ClampedSlotInfo {
  status: 'closed' | 'outside' | 'clamped' | 'exact';
  effectiveStart: string | null;
  effectiveEnd: string | null;
  companyOpen: string | null;
  companyClose: string | null;
}

export function clampSlotToDay(
  slotStart: string,
  slotEnd: string,
  dayHours: CompanyDayHours
): ClampedSlotInfo {
  if (dayHours.is_closed || !dayHours.open_time || !dayHours.close_time) {
    return { status: 'closed', effectiveStart: null, effectiveEnd: null, companyOpen: null, companyClose: null };
  }
  const s = slotStart.slice(0, 5);
  const e = slotEnd.slice(0, 5);
  const cOpen = dayHours.open_time.slice(0, 5);
  const cClose = dayHours.close_time.slice(0, 5);
  const effS = s > cOpen ? s : cOpen;
  const effE = e < cClose ? e : cClose;
  if (effE <= effS) {
    return { status: 'outside', effectiveStart: null, effectiveEnd: null, companyOpen: cOpen, companyClose: cClose };
  }
  const status = effS === s && effE === e ? 'exact' : 'clamped';
  return { status, effectiveStart: effS, effectiveEnd: effE, companyOpen: cOpen, companyClose: cClose };
}

export interface MyProfile {
  id: number;
  role: Role;
  company: {
    id: number;
    name: string;
    is_owner?: boolean;
    open_time: string;
    close_time: string;
    hours?: CompanyDayHours[];
  };
  department: DepartmentRef;
  /** Other departments this person also works in (a manager schedules them there by hand). */
  extra_departments: DepartmentRef[];
  /** Departments this person can edit (General Manager: all, manager: assigned ones, employee: none). */
  managed_departments: DepartmentRef[];
  can_edit_schedule: boolean;
}

export interface PendingJoinRequest {
  id: number;
  company: number;
  company_name: string;
  code_value: string | null;
  requested_role: Role;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
}

export interface Me {
  id: number;
  email: string;
  username: string;
  first_name: string;
  last_name: string;
  profile: MyProfile | null;
  pending_join_request?: PendingJoinRequest | null;
  unread_notifications: number;
}

export function roleLabel(role: Role | undefined): string {
  return role === 'ceo' ? 'General Manager' : role === 'manager' ? 'Manager' : role === 'employee' ? 'Employee' : '';
}

export const TASK_DAY_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: 'Any / Flexible' },
  ...WEEKDAY_NAMES.map((label, value) => ({ value, label })),
];

export const TASK_WINDOW_OPTIONS: { value: string; label: string }[] = [
  { value: 'flexible', label: 'Flexible' },
  { value: 'beginning_of_day', label: 'Beginning of Day' },
  { value: 'mid_day', label: 'Mid-Day' },
  { value: 'end_of_day', label: 'End of Day' },
  { value: 'open_to_close', label: 'Open to Close' },
];

export function taskDayLabel(day: number | null | undefined): string {
  if (day === null || day === undefined) { return 'Any day'; }
  return WEEKDAY_NAMES[day] ?? 'Any day';
}

export function taskWindowLabel(window: string | undefined): string {
  return TASK_WINDOW_OPTIONS.find(o => o.value === window)?.label ?? 'Flexible';
}

/** Turns a DRF error body ({field: [msgs]} or {detail}) into one readable line. */
export function errorText(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const body = (err as { error?: unknown })?.error;
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    if (typeof obj['detail'] === 'string') { return obj['detail']; }
    const parts: string[] = [];
    for (const value of Object.values(obj)) {
      if (Array.isArray(value)) { parts.push(...value.map(String)); }
      else if (typeof value === 'string') { parts.push(value); }
    }
    if (parts.length) { return parts.join(' '); }
  }
  return fallback;
}
