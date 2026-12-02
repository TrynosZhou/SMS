import { UserRole } from '../entities/User';
import { canManageAllMessageBoxes } from '../constants/userRoles';

/** Every staff inbox token that can appear in a parent message's stored recipients. */
export const STAFF_INBOX_TOKENS = ['admin', 'accountant', 'headmaster', 'deputy_headmaster'] as const;

/** Box selector values accepted by the incoming-message endpoints. */
export type StaffInboxSelection = 'admin' | 'accountant' | 'all';

/** School leadership copied when a parent messages the administrator. */
export const PARENT_ADMIN_MESSAGE_CC = ['headmaster', 'deputy_headmaster'] as const;

export type ParentStaffInboxBox = 'admin' | 'accountant' | 'headmaster' | 'deputy_headmaster';

/** Persisted recipient list for a parent → staff message. */
export function buildParentMessageRecipients(primary: 'admin' | 'accountant'): string {
  if (primary === 'accountant') {
    return 'accountant';
  }
  return ['admin', ...PARENT_ADMIN_MESSAGE_CC].join(',');
}

/** Which inbox bucket the logged-in staff member should use for parent messages. */
export function resolveStaffParentInboxBox(role: UserRole | string | undefined | null): ParentStaffInboxBox {
  const r = String(role || '').toLowerCase();
  if (r === UserRole.ACCOUNTANT) return 'accountant';
  if (r === UserRole.HEADMASTER) return 'headmaster';
  if (r === UserRole.DEPUTY_HEADMASTER) return 'deputy_headmaster';
  return 'admin';
}

/** Resolve inbox from optional ?box= query (admin/accountant switcher on staff UI). */
export function resolveStaffParentInboxFromQuery(
  role: UserRole | string | undefined | null,
  requestedBox?: string | null
): ParentStaffInboxBox {
  const r = String(role || '').toLowerCase();
  const req = String(requestedBox || '').toLowerCase();
  if (req === 'admin' || req === 'accountant') {
    if (r === UserRole.ACCOUNTANT) {
      return 'accountant';
    }
    if (canManageAllMessageBoxes(r) || r === UserRole.ADMIN || r === UserRole.SUPERADMIN || r === UserRole.DIRECTOR) {
      return req as ParentStaffInboxBox;
    }
  }
  return resolveStaffParentInboxBox(r);
}

/** Whether a stored message belongs in the given staff inbox. */
export function staffInboxMatchesParentMessage(recipients: string, inboxBox: string): boolean {
  const parts = String(recipients || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const box = inboxBox.toLowerCase();
  if (parts.includes(box)) {
    return true;
  }
  // Leadership CC on administrator messages (legacy "admin" only or explicit CC list).
  if ((box === 'headmaster' || box === 'deputy_headmaster') && parts.includes('admin')) {
    return true;
  }
  if (box === 'admin' && parts.includes('admin')) {
    return true;
  }
  return false;
}

/**
 * Which staff inbox boxes a request may read.
 * - Accountants only ever get the accountant box.
 * - Leadership / administrators may pick admin, accountant, or "all" (both boxes).
 * - Everyone else falls back to their own default box.
 */
export function resolveStaffInboxBoxes(
  role: UserRole | string | undefined | null,
  requestedBox?: string | null
): ParentStaffInboxBox[] {
  const r = String(role || '').toLowerCase();
  const req = String(requestedBox || '').toLowerCase();
  if (r === UserRole.ACCOUNTANT) {
    return ['accountant'];
  }
  if (canManageAllMessageBoxes(r) || r === UserRole.ADMIN) {
    if (req === 'all') {
      return ['admin', 'accountant'];
    }
    if (req === 'admin' || req === 'accountant') {
      return [req];
    }
  }
  return [resolveStaffParentInboxBox(r)];
}

/** True when a stored message is addressed to at least one of the given boxes. */
export function staffInboxMatchesAny(recipients: string, boxes: string[]): boolean {
  return boxes.some((box) => staffInboxMatchesParentMessage(recipients, box));
}

/** True when a stored message is addressed to any staff inbox at all. */
export function isStaffInboxMessage(recipients: string): boolean {
  return STAFF_INBOX_TOKENS.some((token) => staffInboxMatchesParentMessage(recipients, token));
}

/** Primary box a message landed in, for labelling in the combined "all" view. */
export function parentMessageBoxLabel(recipients: string): 'admin' | 'accountant' {
  const parts = String(recipients || '')
    .split(',')
    .map((s) => s.trim().toLowerCase());
  return parts.includes('accountant') && !parts.includes('admin') ? 'accountant' : 'admin';
}
