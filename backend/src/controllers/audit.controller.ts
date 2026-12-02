import { Response } from 'express';
import { AppDataSource } from '../config/database';
import { AuthRequest } from '../middleware/auth';
import { UserRole } from '../entities/User';
import { UserSessionLog } from '../entities/UserSessionLog';
import { ModuleAccessLog } from '../entities/ModuleAccessLog';
import { Settings } from '../entities/Settings';
import { SelectQueryBuilder, IsNull } from 'typeorm';
import { closeStaleSessions, closeSessionAtLastActivity, STALE_SESSION_MS } from '../utils/sessionLogClose';
import {
  buildUserSessionsFilterSummary,
  createUserSessionsPDF,
} from '../utils/userSessionsPdfGenerator';
import {
  enrichParentSessionRows,
  ensureParentSessionLogColumns,
  resolveParentLoginSnapshot,
} from '../utils/parentSessionLog';

const USER_LOG_ROLES = ['admin', 'superadmin', 'accountant', 'parent'];

function applyUserSessionFilters(
  qb: SelectQueryBuilder<UserSessionLog>,
  query: Record<string, any>
): void {
  const { startDate, endDate, role, search, action, entityId, performedBy } = query;
  const isValidDate = (v: any) => typeof v === 'string' && v !== 'undefined' && !isNaN(Date.parse(v));
  if (isValidDate(startDate)) qb.andWhere('s.loginAt >= :start', { start: new Date(startDate) });
  if (isValidDate(endDate)) qb.andWhere('s.loginAt <= :end', { end: new Date(endDate) });
  if (role && role !== 'all' && role !== 'undefined') {
    qb.andWhere('LOWER(s.role) = :role', { role: String(role).toLowerCase() });
  }
  const status = String(action || 'all').toLowerCase();
  if (status === 'active') qb.andWhere('s.logoutAt IS NULL');
  if (status === 'logged_out') qb.andWhere('s.logoutAt IS NOT NULL');
  const uid = entityId && String(entityId).trim();
  const uname = performedBy && String(performedBy).trim();
  if (uid) {
    qb.andWhere('LOWER(s.userId) LIKE :uid', { uid: `%${uid.toLowerCase()}%` });
  }
  if (uname) {
    qb.andWhere(
      '(LOWER(s.username) LIKE :uname OR LOWER(COALESCE(s.displayName, \'\')) LIKE :uname OR LOWER(COALESCE(s.linkedChildren, \'\')) LIKE :uname)',
      { uname: `%${uname.toLowerCase()}%` }
    );
  }
  if (!uid && !uname && search && search !== 'undefined' && String(search).trim()) {
    const q = `%${String(search).trim().toLowerCase()}%`;
    qb.andWhere(
      '(LOWER(s.username) LIKE :q OR LOWER(s.userId) LIKE :q OR LOWER(COALESCE(s.displayName, \'\')) LIKE :q OR LOWER(COALESCE(s.linkedChildren, \'\')) LIKE :q)',
      { q }
    );
  }
}

export const logActivity = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ message: 'Authentication required' });
    if (!AppDataSource.isInitialized) await AppDataSource.initialize();

    const { module } = req.body as { module?: string };
    const sessionId = (req.headers['x-session-id'] as string) || null;
    const ipAddress = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || (req.socket && (req.socket.remoteAddress || (req.connection as any)?.remoteAddress)) || (req as any).ip || null;
    const userAgent = (req.headers['user-agent'] as string) || null;
    const repo = AppDataSource.getRepository(UserSessionLog);
    let session: UserSessionLog | null = null;
    if (sessionId) {
      const bySessionId = await repo.findOne({ where: { userId: user.id, sessionId }, order: { loginAt: 'DESC' } });
      if (bySessionId && bySessionId.logoutAt) {
        // This session was already closed; a late heartbeat must not reopen it or spawn a ghost session.
        return res.json({ message: 'Session already closed' });
      }
      session = bySessionId;
    }
    if (!session) {
      session = await repo.findOne({
        where: { userId: user.id, logoutAt: IsNull() },
        order: { loginAt: 'DESC' }
      });
    }
    // An "open" session with no activity for a long time is a leftover (tab closed / never logged out).
    // End it at its last activity and start a fresh session instead of stretching it across days.
    if (session) {
      const last = session.lastActivityAt ? new Date(session.lastActivityAt) : new Date(session.loginAt);
      if (Date.now() - last.getTime() > STALE_SESSION_MS) {
        await closeSessionAtLastActivity(session);
        session = null;
      }
    }
    if (!session) {
      const parentSnap = await resolveParentLoginSnapshot(user);
      session = repo.create({
        userId: user.id,
        username: user.username || user.email || null,
        displayName: parentSnap.displayName,
        linkedChildren: parentSnap.linkedChildren,
        role: user.role,
        sessionId,
        ipAddress,
        userAgent,
        loginAt: new Date(),
        lastActivityAt: new Date(),
        modules: module || null,
        timeSpentSeconds: 0
      });
    } else {
      const now = new Date();
      session.lastActivityAt = now;
      // Append unique module names
      if (module && module.trim()) {
        const existing = (session.modules || '').split(',').map(s => s.trim()).filter(Boolean);
        if (!existing.includes(module)) existing.push(module);
        session.modules = existing.join(', ');
      }
      session.timeSpentSeconds = Math.max(0, Math.floor((now.getTime() - session.loginAt.getTime()) / 1000));
    }
    await repo.save(session);
    // Record module access entry
    try {
      const accessRepo = AppDataSource.getRepository(ModuleAccessLog);
      const entry = accessRepo.create({
        userId: user.id,
        sessionId: sessionId || session.sessionId || null,
        username: user.username || user.email || null,
        role: user.role,
        module: module || 'Unknown',
        route: (req as any).originalUrl || req.path || null,
        ipAddress,
        userAgent
      });
      await accessRepo.save(entry);
    } catch (e: any) {
      console.warn('[Audit] Failed to record module access:', e?.message);
    }
    return res.json({ message: 'Activity logged' });
  } catch (err: any) {
    console.error('logActivity error:', err);
    return res.status(500).json({ message: 'Server error', error: err.message || 'Unknown error' });
  }
};

export const getUserSessions = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user;
    if (!user || (user.role !== UserRole.ADMIN && user.role !== UserRole.SUPERADMIN)) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    if (!AppDataSource.isInitialized) await AppDataSource.initialize();
    await ensureParentSessionLogColumns();
    const { page = '1', limit = '20', sortKey = 'loginAt', sortDir = 'DESC' } = req.query as any;
    await closeStaleSessions();
    const repo = AppDataSource.getRepository(UserSessionLog);
    const qb = repo.createQueryBuilder('s')
      .where('LOWER(s.role) IN (:...roles)', { roles: USER_LOG_ROLES });
    applyUserSessionFilters(qb, req.query as any);
    // Sorting
    const allowedSort = new Set(['loginAt', 'lastActivityAt', 'logoutAt', 'timeSpentSeconds', 'role', 'username', 'ipAddress', 'sessionId']);
    const key = allowedSort.has(String(sortKey)) ? String(sortKey) : 'loginAt';
    const dir = String(sortDir).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    qb.orderBy(`s.${key}`, dir as any);
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));
    const [rows, total] = await qb.skip((pageNum - 1) * limitNum).take(limitNum).getManyAndCount();
    await enrichParentSessionRows(rows);
    return res.json({ data: rows, total });
  } catch (err: any) {
    console.error('getUserSessions error:', err);
    return res.status(500).json({ message: 'Server error', error: err.message || 'Unknown error' });
  }
};

export const exportUserSessionsCsv = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user;
    if (!user || (user.role !== UserRole.ADMIN && user.role !== UserRole.SUPERADMIN)) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    if (!AppDataSource.isInitialized) await AppDataSource.initialize();
    const { sortKey = 'loginAt', sortDir = 'DESC' } = req.query as any;
    await closeStaleSessions();
    const repo = AppDataSource.getRepository(UserSessionLog);
    const qb = repo.createQueryBuilder('s').where('LOWER(s.role) IN (:...roles)', { roles: USER_LOG_ROLES });
    applyUserSessionFilters(qb, req.query as any);
    const allowedSort = new Set(['loginAt', 'lastActivityAt', 'logoutAt', 'timeSpentSeconds', 'role', 'username', 'ipAddress', 'sessionId']);
    const key = allowedSort.has(String(sortKey)) ? String(sortKey) : 'loginAt';
    const dir = String(sortDir).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    qb.orderBy(`s.${key}`, dir as any);
    const rows = await qb.getMany();
    await enrichParentSessionRows(rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="user_sessions.csv"');
    const header = ['Name','Username','Role','Linked Children','Date','Time of Entry','Seconds Spent','Logout Time','Modules','Session ID','IP Address'];
    res.write(header.join(',') + '\n');
    for (const s of rows) {
      const loginDate = s.loginAt ? new Date(s.loginAt as any) : null;
      const loginMs = loginDate ? loginDate.getTime() : null;
      let seconds = 0;
      if (loginMs) {
        const endRaw: any = s.logoutAt ?? (s as any).lastActivityAt;
        const end = endRaw ? (endRaw instanceof Date ? endRaw.getTime() : new Date(endRaw).getTime()) : Date.now();
        const diff = Math.floor((end - loginMs) / 1000);
        seconds = diff >= 0 ? diff : Math.max(0, Math.floor(Number(s.timeSpentSeconds || 0)));
      } else {
        seconds = Math.max(0, Math.floor(Number(s.timeSpentSeconds || 0)));
      }
      const line = [
        `"${((s.displayName || s.username || s.userId || '') as any).toString().replace(/"/g,'""')}"`,
        `"${((s.username || '') as any).toString().replace(/"/g,'""')}"`,
        s.role || '',
        `"${(s.linkedChildren || '').replace(/"/g,'""')}"`,
        loginDate ? loginDate.toISOString().slice(0, 10) : '',
        loginDate ? loginDate.toISOString().slice(11, 19) : '',
        String(seconds),
        s.logoutAt ? new Date(s.logoutAt as any).toISOString() : '',
        `"${(s.modules || '').replace(/"/g,'""')}"`,
        s.sessionId || '',
        s.ipAddress || '',
      ].join(',');
      res.write(line + '\n');
    }
    res.end();
  } catch (err: any) {
    console.error('exportUserSessionsCsv error:', err);
    return res.status(500).json({ message: 'Server error', error: err.message || 'Unknown error' });
  }
};

export const exportUserSessionsPdf = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user;
    if (!user || (user.role !== UserRole.ADMIN && user.role !== UserRole.SUPERADMIN)) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    if (!AppDataSource.isInitialized) await AppDataSource.initialize();
    const { sortKey = 'loginAt', sortDir = 'DESC' } = req.query as any;
    await closeStaleSessions();
    const repo = AppDataSource.getRepository(UserSessionLog);
    const qb = repo.createQueryBuilder('s').where('LOWER(s.role) IN (:...roles)', { roles: USER_LOG_ROLES });
    applyUserSessionFilters(qb, req.query as any);
    const allowedSort = new Set(['loginAt', 'lastActivityAt', 'logoutAt', 'timeSpentSeconds', 'role', 'username', 'ipAddress', 'sessionId']);
    const key = allowedSort.has(String(sortKey)) ? String(sortKey) : 'loginAt';
    const dir = String(sortDir).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    qb.orderBy(`s.${key}`, dir as any);
    const rows = await qb.getMany();
    await enrichParentSessionRows(rows);

    const settingsList = await AppDataSource.getRepository(Settings).find({
      order: { createdAt: 'DESC' },
      take: 1,
    });
    const settings = settingsList[0] || null;
    const preview = String(req.query.preview || '').toLowerCase() === 'true';
    const pdfBuffer = await createUserSessionsPDF(rows, settings, {
      generatedAt: new Date(),
      filterSummary: buildUserSessionsFilterSummary(req.query as Record<string, any>),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${preview ? 'inline' : 'attachment'}; filename="user_activity_log_${new Date().toISOString().slice(0, 10)}.pdf"`
    );
    return res.send(pdfBuffer);
  } catch (err: any) {
    console.error('exportUserSessionsPdf error:', err);
    return res.status(500).json({ message: 'Server error', error: err.message || 'Unknown error' });
  }
};
