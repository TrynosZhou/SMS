import { IsNull, LessThan } from 'typeorm';
import { AppDataSource } from '../config/database';
import { UserSessionLog } from '../entities/UserSessionLog';

/** Longer than the 30-min inactivity auto-logout. A session with no activity for this long is treated as ended (tab closed, browser killed, etc.). */
export const STALE_SESSION_MS = 35 * 60 * 1000;

function durationSeconds(from: Date | string, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - new Date(from).getTime()) / 1000));
}

/**
 * Close every open session of a user (explicit logout). Matches by userId so
 * duplicate/stale open rows are closed too, and uses IsNull() because
 * `{ logoutAt: null }` is NOT treated as `IS NULL` by TypeORM.
 */
export async function closeOpenSessionsForUser(userId: string, sessionId?: string | null): Promise<number> {
  const repo = AppDataSource.getRepository(UserSessionLog);
  const open = await repo.find({ where: { userId, logoutAt: IsNull() }, order: { loginAt: 'DESC' } });
  if (!open.length) return 0;
  const now = new Date();
  for (const s of open) {
    const last = s.lastActivityAt ? new Date(s.lastActivityAt) : new Date(s.loginAt);
    const isCurrent = !sessionId || s.sessionId === sessionId;
    // Only a session that is genuinely live (recent activity) ends "now". A session that went
    // quiet (tab closed, device slept, never logged out) ends at its last recorded activity,
    // so logout time can never be stretched to a later login's logout.
    const live = isCurrent && now.getTime() - last.getTime() <= STALE_SESSION_MS;
    const end = live ? now : last;
    s.logoutAt = end;
    // lastActivityAt is NOT overwritten: it keeps the user's real last activity, so it can differ from the logout time.
    s.timeSpentSeconds = durationSeconds(s.loginAt, end);
  }
  await repo.save(open);
  return open.length;
}

/** Close one session at its last recorded activity (used when a stale row is found open). */
export async function closeSessionAtLastActivity(s: UserSessionLog): Promise<void> {
  const repo = AppDataSource.getRepository(UserSessionLog);
  const end = s.lastActivityAt ? new Date(s.lastActivityAt) : new Date(s.loginAt);
  s.logoutAt = end;
  s.timeSpentSeconds = durationSeconds(s.loginAt, end);
  await repo.save(s);
}

/** Close sessions that stopped sending heartbeats; logout time = last activity. */
export async function closeStaleSessions(): Promise<void> {
  try {
    const repo = AppDataSource.getRepository(UserSessionLog);
    const cutoff = new Date(Date.now() - STALE_SESSION_MS);
    const stale = await repo.find({ where: { logoutAt: IsNull(), lastActivityAt: LessThan(cutoff) } });
    if (!stale.length) return;
    for (const s of stale) {
      const end = s.lastActivityAt ? new Date(s.lastActivityAt) : new Date(s.loginAt);
      s.logoutAt = end;
      s.timeSpentSeconds = durationSeconds(s.loginAt, end);
    }
    await repo.save(stale);
  } catch (e: any) {
    console.warn('[UserSessionLog] closeStaleSessions failed:', e?.message || e);
  }
}
