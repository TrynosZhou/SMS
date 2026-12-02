import fs from 'fs';
import path from 'path';
import { Response } from 'express';
import { In, Like } from 'typeorm';
import { AppDataSource } from '../config/database';
import { Student } from '../entities/Student';
import { Parent } from '../entities/Parent';
import { Teacher } from '../entities/Teacher';
import { User, UserRole } from '../entities/User';
import { Settings } from '../entities/Settings';
import { Message } from '../entities/Message';
import { AuthRequest } from '../middleware/auth';
import { ParentStudent } from '../entities/ParentStudent';
import { canAccessStaffMessages, canManageAllMessageBoxes } from '../constants/userRoles';
import { isPreviewingRole } from '../utils/viewAsRole';
import { sendTransactionalEmail } from '../utils/mailer';
import {
  STAFF_INBOX_TOKENS,
  buildParentMessageRecipients,
  isStaffInboxMessage,
  parentMessageBoxLabel,
  resolveStaffInboxBoxes,
  staffInboxMatchesAny,
} from '../utils/parentMessageRecipients';

const PARENT_INBOX_RECIPIENTS = ['parent', 'all', 'parents'];

function removeMessageAttachmentFiles(attachmentsJson: string | null | undefined): void {
  if (!attachmentsJson) {
    return;
  }
  try {
    const parsed = JSON.parse(attachmentsJson);
    const attachmentPaths = Array.isArray(parsed) ? parsed : [];
    for (const item of attachmentPaths) {
      const rel = String(item).replace(/^\//, '');
      if (!rel.startsWith('uploads/')) {
        continue;
      }
      const fullPath = path.join(process.cwd(), rel);
      try {
        if (fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
        }
      } catch {
        // Best-effort file cleanup
      }
    }
  } catch {
    // Ignore malformed attachment metadata
  }
}

function isParentInboxMessage(msg: Message): boolean {
  const recipient = String(msg.recipients || '').trim().toLowerCase();
  return PARENT_INBOX_RECIPIENTS.includes(recipient);
}

async function resolveStudentForMessage(req: AuthRequest): Promise<Student | null> {
  if (!req.user) return null;
  if (req.user.role !== UserRole.STUDENT) return null;
  let student = req.user.student as Student | undefined;
  if (!student) {
    const studentRepository = AppDataSource.getRepository(Student);
    student =
      (await studentRepository.findOne({ where: { user: { id: req.user.id } }, relations: ['user'] })) ||
      (await studentRepository.findOne({ where: { studentNumber: req.user.username }, relations: ['user'] })) ||
      undefined;
  }
  return student || null;
}

async function resolveParentForMessage(req: AuthRequest): Promise<{ parent: Parent; senderUserId: string } | null> {
  if (!req.user) return null;

  const actingParentId = String((req.headers['x-parent-id'] as any) || '').trim();
  const parentRepository = AppDataSource.getRepository(Parent);

  // Student acting as a linked parent
  if (actingParentId && req.user.role === UserRole.STUDENT) {
    const student = await resolveStudentForMessage(req);
    if (!student) return null;
    const linkRepo = AppDataSource.getRepository(ParentStudent);
    const link = await linkRepo.findOne({ where: { parentId: actingParentId, studentId: student.id } });
    if (!link) return null;
    const parent = await parentRepository.findOne({ where: { id: actingParentId } });
    if (!parent) return null;
    // In this mode, senderId must be the parent userId (if exists), otherwise fallback to student user id.
    const senderUserId = parent.userId || req.user.id;
    return { parent, senderUserId };
  }

  // Normal parent user (or demo parent)
  if (req.user.role !== UserRole.PARENT && req.user.role !== UserRole.DEMO_USER) {
    return null;
  }

  let parent = req.user.parent || null;
  if (!parent) {
    parent = await parentRepository.findOne({ where: { userId: req.user.id } });
  }
  if (!parent && req.user.email) {
    parent = await parentRepository.findOne({
      where: { email: String(req.user.email).trim().toLowerCase() },
    });
  }
  if (!parent) return null;
  return { parent, senderUserId: req.user.id };
}

/** Lightweight parent list for compose-message recipient picker (staff with message access). */
export const listParentRecipients = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    const parentRepository = AppDataSource.getRepository(Parent);
    const parents = await parentRepository.find({
      order: { lastName: 'ASC', firstName: 'ASC' },
    });
    res.json({
      parents: parents.map((p) => ({
        id: p.id,
        firstName: p.firstName,
        lastName: p.lastName,
        email: p.email || null,
        phoneNumber: p.phoneNumber || null,
      })),
    });
  } catch (error: any) {
    console.error('Error listing parent recipients:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const sendBulkMessage = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    
    const { subject, message, recipients } = req.body;
    const user = req.user;

    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'You do not have permission to send bulk messages' });
    }

    if (!subject || !subject.trim()) {
      return res.status(400).json({ message: 'Subject/title is required' });
    }

    if (!message || !message.trim()) {
      return res.status(400).json({ message: 'Message content is required' });
    }

    if (!recipients || !['all', 'students', 'parents', 'teachers'].includes(recipients)) {
      return res.status(400).json({ message: 'Invalid recipients selection' });
    }

    const studentRepository = AppDataSource.getRepository(Student);
    const parentRepository = AppDataSource.getRepository(Parent);
    const teacherRepository = AppDataSource.getRepository(Teacher);
    const settingsRepository = AppDataSource.getRepository(Settings);

    // Get school name and headmaster name from settings
    const settings = await settingsRepository.findOne({
      where: {},
      order: { createdAt: 'DESC' }
    });

    const schoolName = settings?.schoolName || 'School';
    const headmasterName = settings?.headmasterName || 'Headmaster';

    // Get recipients based on selection
    let recipientList: any[] = [];
    let recipientCount = 0;
    let studentCount = 0;
    let parentCount = 0;
    let teacherCount = 0;

    if (recipients === 'all' || recipients === 'students') {
      const students = await studentRepository.find({
        where: { isActive: true },
        relations: ['user']
      });
      students.forEach(student => {
        if (student.user?.email) {
          recipientList.push({
            email: student.user.email,
            name: `${student.firstName} ${student.lastName}`,
            type: 'student'
          });
          studentCount++;
        }
      });
    }

    if (recipients === 'all' || recipients === 'parents') {
      const parents = await parentRepository.find({
        relations: ['user']
      });
      parents.forEach(parent => {
        if (parent.user?.email) {
          recipientList.push({
            email: parent.user.email,
            name: `${parent.firstName} ${parent.lastName}`,
            type: 'parent'
          });
          parentCount++;
        }
      });
    }

    if (recipients === 'all' || recipients === 'teachers') {
      const teachers = await teacherRepository.find({
        where: { isActive: true },
        relations: ['user']
      });
      teachers.forEach(teacher => {
        if (teacher.user?.email) {
          recipientList.push({
            email: teacher.user.email,
            name: `${teacher.firstName} ${teacher.lastName}`,
            type: 'teacher'
          });
          teacherCount++;
        }
      });
    }

    recipientCount = recipientList.length;

    // Replace placeholders in message
    const processedMessage = message
      .replace(/\[School Name\]/g, schoolName)
      .replace(/\[Headmaster Name\]/g, headmasterName)
      .replace(/\[Recipient Name\]/g, '[Name]'); // Will be replaced per recipient

    // Get sender name
    const senderName = user.email || 'School Administration';

    // Extract uploaded attachment URLs from multer (upload.fields handles both 'attachments' and 'files')
    const uploadedFiles = (req as any).files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    const fileList: Express.Multer.File[] = [
      ...((uploadedFiles?.['attachments'] || []) as Express.Multer.File[]),
      ...((uploadedFiles?.['files'] || []) as Express.Multer.File[])
    ];
    const attachmentUrls = fileList.map(f => `/uploads/parent-messages/${f.filename}`);
    const attachmentsJson = attachmentUrls.length > 0 ? JSON.stringify(attachmentUrls) : null;

    // Save messages to database for parents if they are recipients
    const messageRepository = AppDataSource.getRepository(Message);
    let savedMessageCount = 0;
    let failedMessageCount = 0;
    
    if (recipients === 'all' || recipients === 'parents') {
      console.log('[sendBulkMessage] Saving messages to database for parents...');
      const parents = await parentRepository.find({
        relations: ['user']
      });
      
      console.log(`[sendBulkMessage] Found ${parents.length} parents in database`);
      
      // Create message records for each parent
      const messagePromises = parents.map(async (parent) => {
        try {
          // Only save if parent has an ID
          if (!parent.id) {
            console.warn(`[sendBulkMessage] Skipping parent without ID: ${parent.firstName} ${parent.lastName}`);
            return null;
          }
          
          // Replace [Recipient Name] with actual parent name
          const personalizedMessage = processedMessage.replace(/\[Name\]/g, `${parent.firstName} ${parent.lastName}`);
          
          const messageRecord = messageRepository.create({
            subject,
            message: personalizedMessage,
            recipients,
            senderId: user.id,
            senderName,
            parentId: parent.id,
            isRead: false,
            status: 'sent',
            attachments: attachmentsJson
          });
          
          const saved = await messageRepository.save(messageRecord);
          console.log(`[sendBulkMessage] ✓ Saved message for parent: ${parent.firstName} ${parent.lastName} (ID: ${parent.id})`);
          return saved;
        } catch (error: any) {
          console.error(`[sendBulkMessage] ✗ Failed to save message for parent ${parent.firstName} ${parent.lastName}:`, error.message);
          failedMessageCount++;
          try {
            const failedRecord = messageRepository.create({
              subject,
              message: processedMessage.replace(/\[Name\]/g, `${parent.firstName} ${parent.lastName}`),
              recipients,
              senderId: user.id,
              senderName,
              parentId: parent.id,
              isRead: false,
              status: 'failed',
              failedReason: error.message || 'Unknown error'
            });
            await messageRepository.save(failedRecord);
          } catch {}
          return null;
        }
      });
      
      const results = await Promise.all(messagePromises);
      savedMessageCount = results.filter(r => r !== null).length;
      console.log(`[sendBulkMessage] Successfully saved ${savedMessageCount} messages to database`);
      if (failedMessageCount > 0) {
        console.warn(`[sendBulkMessage] ⚠️  Failed to save ${failedMessageCount} messages`);
      }
    }

    // In a real implementation, you would:
    // 1. Send emails via an email service (e.g., SendGrid, AWS SES, Nodemailer)
    // 2. Handle email delivery status

    // For now, we'll simulate sending and return success
    // TODO: Implement actual email sending service
    console.log(`[sendBulkMessage] Bulk message processed`);
    console.log(`[sendBulkMessage] Subject: ${subject}`);
    console.log(`[sendBulkMessage] Recipients type: ${recipients}`);
    console.log(`[sendBulkMessage] Total recipients: ${recipientCount}`);
    console.log(`[sendBulkMessage] Students: ${studentCount}, Parents: ${parentCount}, Teachers: ${teacherCount}`);
    console.log(`[sendBulkMessage] Messages saved to database: ${savedMessageCount}`);
    if (failedMessageCount > 0) {
      console.log(`[sendBulkMessage] Failed saves: ${failedMessageCount}`);
    }

    // Build success message with details
    // For parent/all recipients, use savedMessageCount as the actual delivery count
    // since messages are saved to all parents (not just those with email accounts)
    const deliveredParentCount = (recipients === 'all' || recipients === 'parents') ? savedMessageCount : parentCount;
    const attachmentNote = attachmentUrls.length > 0
      ? ` with ${attachmentUrls.length} attachment${attachmentUrls.length === 1 ? '' : 's'}`
      : '';

    let successMessage: string;
    if (recipients === 'students') {
      successMessage = `Message sent${attachmentNote} to ${studentCount} student${studentCount === 1 ? '' : 's'}`;
    } else if (recipients === 'parents') {
      successMessage = `Message sent${attachmentNote} to ${deliveredParentCount} parent${deliveredParentCount === 1 ? '' : 's'}`;
    } else if (recipients === 'teachers') {
      successMessage = `Message sent${attachmentNote} to ${teacherCount} teacher${teacherCount === 1 ? '' : 's'}`;
    } else {
      successMessage = `Message sent${attachmentNote} to ${recipientCount} recipient${recipientCount === 1 ? '' : 's'} (${studentCount} student${studentCount === 1 ? '' : 's'}, ${deliveredParentCount} parent${deliveredParentCount === 1 ? '' : 's'}, ${teacherCount} teacher${teacherCount === 1 ? '' : 's'})`;
    }
    if (recipients === 'all' || recipients === 'parents') {
      if (savedMessageCount > 0) {
        successMessage += `. ${savedMessageCount} message${savedMessageCount === 1 ? '' : 's'} saved to parent inboxes.`;
      }
      if (failedMessageCount > 0) {
        successMessage += ` (${failedMessageCount} failed to save)`;
      }
    }

    res.json({
      success: true,
      message: successMessage,
      recipientCount,
      studentCount,
      parentCount,
      teacherCount,
      savedMessageCount: savedMessageCount > 0 ? savedMessageCount : undefined,
      failedMessageCount: failedMessageCount > 0 ? failedMessageCount : undefined,
      recipients: recipientList.length > 0 ? recipientList.slice(0, 10) : [], // Return first 10 as sample
      note: recipients === 'all' || recipients === 'parents' 
        ? 'Messages have been saved to parent inboxes and are now visible in their message center.'
        : 'In production, emails would be sent via email service. This is a simulation.'
    });
  } catch (error: any) {
    console.error('Error sending bulk message:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const sendMessageToSpecificParents = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    let { subject, message, parentIds } = req.body as { subject?: string; message?: string; parentIds?: string[] | string };
    if (!subject || !subject.trim()) {
      return res.status(400).json({ message: 'Subject is required' });
    }
    if (!message || !message.trim()) {
      return res.status(400).json({ message: 'Message content is required' });
    }
    // Normalize parentIds from various field names and encodings
    const rawIds: any = parentIds ?? (req.body as any).parent_ids ?? (req.body as any).parents ?? (req.body as any).parentIds;
    let ids: string[] = [];
    if (Array.isArray(rawIds)) {
      ids = rawIds as string[];
    } else if (typeof rawIds === 'string') {
      // Could be comma-separated
      ids = rawIds.split(',').map(s => s.trim()).filter(Boolean);
    } else {
      // Fallback: collect from repeated fields in form-data captured by body parser (e.g., parentIds[0], parentIds[1])
      ids = Object.keys(req.body)
        .filter(k => k.toLowerCase().includes('parent') && typeof (req.body as any)[k] === 'string')
        .map(k => ((req.body as any)[k] as string))
        .filter(v => /^[a-f0-9-]{8,}$/.test(v));
    }
    if (ids.length === 0) {
      return res.status(400).json({ message: 'At least one parentId is required' });
    }
    const parentRepository = AppDataSource.getRepository(Parent);
    const messageRepository = AppDataSource.getRepository(Message);
    const parents = await parentRepository.findBy({ id: In(ids) });
    if (parents.length === 0) {
      return res.status(404).json({ message: 'No matching parents found for provided IDs' });
    }
    // Prepare attachments, if any
    const files = (req as any).files as Express.Multer.File[] | undefined;
    let attachmentsJson: string | null = null;
    if (files && files.length > 0) {
      const urls = files.map(f => `/uploads/parent-messages/${f.filename}`);
      attachmentsJson = JSON.stringify(urls);
    }
    let sent = 0;
    let failed = 0;
    for (const p of parents) {
      try {
        const rec = messageRepository.create({
          subject: subject!.trim(),
          message: message!.trim(),
          recipients: 'parent',
          senderId: user.id,
          senderName: user.email || 'School Staff',
          parentId: p.id,
          isRead: false,
          attachments: attachmentsJson,
          status: 'sent'
        } as any);
        await messageRepository.save(rec);
        sent++;
      } catch (err: any) {
        failed++;
        try {
          const failRec = messageRepository.create({
            subject: subject!.trim(),
            message: message!.trim(),
            recipients: 'parent',
            senderId: user.id,
            senderName: user.email || 'School Staff',
            parentId: p.id,
            isRead: false,
            attachments: attachmentsJson,
            status: 'failed',
            failedReason: err?.message || 'Unknown error'
          } as any);
          await messageRepository.save(failRec);
        } catch {}
      }
    }
    res.json({
      success: true,
      message:
        failed > 0
          ? `Message sent successfully to ${sent} parent(s). ${failed} failed to deliver.`
          : `Message sent successfully to ${sent} parent(s). It will appear in their inbox.`,
      sent,
      failed,
      parentCount: parents.length,
      savedMessageCount: sent,
    });
  } catch (error: any) {
    console.error('Error sending message to specific parents:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const getDraftMessages = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    const repo = AppDataSource.getRepository(Message);
    const parentRepo = AppDataSource.getRepository(Parent);
    const drafts = await repo.find({
      where: { senderId: user.id, status: 'failed' },
      order: { createdAt: 'DESC' }
    });
    const pids = Array.from(new Set(drafts.map(d => d.parentId).filter(Boolean) as string[]));
    let parentsById: Record<string, Parent> = {};
    if (pids.length > 0) {
      const parents = await parentRepo.findBy({ id: In(pids) });
      parentsById = parents.reduce<Record<string, Parent>>((acc, p) => {
        acc[p.id] = p;
        return acc;
      }, {});
    }
    const result = drafts.map(d => ({
      id: d.id,
      subject: d.subject,
      message: d.message,
      parentId: d.parentId || undefined,
      parentName: d.parentId && parentsById[d.parentId] ? `${parentsById[d.parentId].firstName} ${parentsById[d.parentId].lastName}` : undefined,
      createdAt: d.createdAt,
      failedReason: d.failedReason || ''
    }));
    res.json({ messages: result });
  } catch (error: any) {
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const resendDraftMessage = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    const { id } = req.params as { id: string };
    const repo = AppDataSource.getRepository(Message);
    const draft = await repo.findOne({ where: { id, senderId: user.id } });
    if (!draft) {
      return res.status(404).json({ message: 'Draft message not found' });
    }
    if (!draft.parentId) {
      return res.status(400).json({ message: 'Draft has no recipient' });
    }
    const record = repo.create({
      subject: draft.subject,
      message: draft.message,
      recipients: 'parents',
      senderId: user.id,
      senderName: draft.senderName,
      parentId: draft.parentId,
      isRead: false,
      status: 'sent'
    });
    await repo.save(record);
    draft.status = 'sent';
    draft.failedReason = null;
    await repo.save(draft);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const getParentMessages = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }

    if (isPreviewingRole(req, UserRole.PARENT)) {
      return res.json({ messages: [] });
    }
    
    const ctx = await resolveParentForMessage(req);
    if (!ctx) {
      return res.status(403).json({ message: 'Access denied. Parent role required.' });
    }
    const messageRepository = AppDataSource.getRepository(Message);

    const parent = ctx.parent;

    // Inbox: messages sent TO the parent (not parent outbox or admin notifications)
    const messages = await messageRepository
      .createQueryBuilder('msg')
      .where('msg.parentId = :parentId', { parentId: parent.id })
      .andWhere('msg.recipients IN (:...inboxRecipients)', {
        inboxRecipients: ['parent', 'all', 'parents'],
      })
      .orderBy('msg.createdAt', 'DESC')
      .getMany();

    res.json({
      messages: messages.map(msg => ({
        id: msg.id,
        subject: msg.subject,
        message: msg.message,
        senderName: msg.senderName,
        createdAt: msg.createdAt,
        isRead: msg.isRead,
        attachments: msg.attachments || null
      }))
    });
  } catch (error: any) {
    console.error('Error fetching parent messages:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const getParentInboxUnreadCount = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }

    if (isPreviewingRole(req, UserRole.PARENT)) {
      return res.json({ count: 0 });
    }

    const ctx = await resolveParentForMessage(req);
    if (!ctx) {
      return res.status(403).json({ message: 'Access denied. Parent role required.' });
    }

    const messageRepository = AppDataSource.getRepository(Message);
    const count = await messageRepository
      .createQueryBuilder('msg')
      .where('msg.parentId = :parentId', { parentId: ctx.parent.id })
      .andWhere('msg.isRead = :isRead', { isRead: false })
      .andWhere('msg.recipients IN (:...inboxRecipients)', {
        inboxRecipients: ['parent', 'all', 'parents'],
      })
      .getCount();

    res.json({ count });
  } catch (error: any) {
    console.error('Error fetching parent inbox unread count:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const markParentMessageRead = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }

    if (isPreviewingRole(req, UserRole.PARENT)) {
      return res.status(403).json({ message: 'Preview mode cannot update messages.' });
    }

    const ctx = await resolveParentForMessage(req);
    if (!ctx) {
      return res.status(403).json({ message: 'Access denied. Parent role required.' });
    }

    const { id } = req.params as { id: string };
    const messageRepository = AppDataSource.getRepository(Message);
    const msg = await messageRepository.findOne({ where: { id, parentId: ctx.parent.id } });
    if (!msg) {
      return res.status(404).json({ message: 'Message not found' });
    }

    msg.isRead = true;
    await messageRepository.save(msg);
    res.json({ success: true });
  } catch (error: any) {
    console.error('Error marking parent message read:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const getStaffMessages = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }

    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }

    const messageRepository = AppDataSource.getRepository(Message);
    const parentRepository = AppDataSource.getRepository(Parent);

    const box = (req.query.box as string | undefined)?.toLowerCase();

    let messages: Message[] = [];
    if (canManageAllMessageBoxes(user.role) && box && ['accountant', 'admin', 'teacher'].includes(box)) {
      const userRepo = AppDataSource.getRepository(User);
      const roleMap: Record<string, UserRole> = {
        accountant: UserRole.ACCOUNTANT,
        admin: UserRole.ADMIN,
        teacher: UserRole.TEACHER
      };
      const requestedRole = roleMap[box];
      const senders = await userRepo.find({ where: { role: requestedRole } });
      const senderIds = senders.map(u => u.id);
      if (senderIds.length === 0) {
        return res.json([]);
      }
      messages = await messageRepository.find({
        where: senderIds.map(id => ({ senderId: id })),
        order: { createdAt: 'DESC' }
      });
    } else {
      messages = await messageRepository.find({
        where: { senderId: user.id },
        order: { createdAt: 'DESC' }
      });
    }

    const parentIds = Array.from(new Set(messages.map(m => m.parentId).filter(Boolean) as string[]));
    let parentsById: Record<string, Parent> = {};
    if (parentIds.length > 0) {
      const parents = await parentRepository.findBy({ id: In(parentIds) });
      parentsById = parents.reduce<Record<string, Parent>>((acc, p) => {
        acc[p.id] = p;
        return acc;
      }, {});
    }

    const result = messages.map(msg => {
      const parent = msg.parentId ? parentsById[msg.parentId] : undefined;
      let attachments: { name?: string; url?: string }[] = [];
      if (msg.attachments) {
        try {
          attachments = JSON.parse(msg.attachments);
        } catch {
          attachments = [];
        }
      }
      return {
        id: msg.id,
        subject: msg.subject,
        message: msg.message,
        senderName: msg.senderName,
        recipientName: parent ? `${parent.firstName} ${parent.lastName}` : undefined,
        parentId: msg.parentId || undefined,
        createdAt: msg.createdAt,
        isRead: msg.isRead,
        attachments
      };
    });

    res.json({ messages: result });
  } catch (error: any) {
    console.error('Error fetching staff messages:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const sendParentMessage = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const ctx = await resolveParentForMessage(req);
    if (!ctx) {
      return res.status(403).json({ message: 'Access denied. Parent role required.' });
    }
    const { subject, message, recipient } = req.body as { subject?: string; message?: string; recipient?: string };
    if (!subject || !subject.trim()) {
      return res.status(400).json({ message: 'Subject is required' });
    }
    if (!message || !message.trim()) {
      return res.status(400).json({ message: 'Message content is required' });
    }
    const allowedRecipients = ['admin', 'accountant'];
    if (!recipient || !allowedRecipients.includes(recipient.toLowerCase())) {
      return res.status(400).json({ message: 'Recipient must be admin or accountant' });
    }
    const messageRepository = AppDataSource.getRepository(Message);
    const parent = ctx.parent;
    const record = messageRepository.create({
      subject: subject.trim(),
      message: message.trim(),
      recipients: buildParentMessageRecipients(recipient.toLowerCase() as 'admin' | 'accountant'),
      senderId: ctx.senderUserId,
      senderName: `${parent.firstName || ''} ${parent.lastName || ''}`.trim() || req.user?.email || 'Parent',
      parentId: parent.id,
      isRead: false,
      attachments: Array.isArray((req as any).files) && (req as any).files.length > 0
        ? JSON.stringify(((req as any).files as any[]).map((f: any) => `/uploads/parent-messages/${f.filename}`))
        : null
    });
    const saved = await messageRepository.save(record);
    const successMessage =
      recipient.toLowerCase() === 'admin'
        ? 'Message sent successfully. The Administrator, Headmaster, and Deputy Headmaster will receive it.'
        : 'Message sent successfully';
    res.json({
      success: true,
      message: successMessage,
      id: saved.id,
      createdAt: saved.createdAt,
      attachments: saved.attachments ? JSON.parse(saved.attachments) : []
    });
  } catch (error: any) {
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const getParentOutbox = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }

    if (isPreviewingRole(req, UserRole.PARENT)) {
      return res.json({ messages: [] });
    }

    const ctx = await resolveParentForMessage(req);
    if (!ctx) {
      return res.status(403).json({ message: 'Access denied. Parent role required.' });
    }
    const messageRepository = AppDataSource.getRepository(Message);
    const messages = await messageRepository.find({
      where: { senderId: ctx.senderUserId },
      order: { createdAt: 'DESC' }
    });
    res.json({
      messages: messages.map(m => ({
        id: m.id,
        subject: m.subject,
        message: m.message,
        recipient: m.recipients,
        createdAt: m.createdAt,
        attachments: m.attachments ? JSON.parse(m.attachments) : []
      }))
    });
  } catch (error: any) {
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const getParentOutboxById = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const ctx = await resolveParentForMessage(req);
    if (!ctx) {
      return res.status(403).json({ message: 'Access denied. Parent role required.' });
    }
    const { id } = req.params as { id: string };
    const messageRepository = AppDataSource.getRepository(Message);
    const msg = await messageRepository.findOne({ where: { id } });
    if (!msg || msg.senderId !== ctx.senderUserId) {
      return res.status(404).json({ message: 'Message not found' });
    }
    res.json({
      id: msg.id,
      subject: msg.subject,
      message: msg.message,
      recipient: msg.recipients,
      createdAt: msg.createdAt,
      attachments: msg.attachments ? JSON.parse(msg.attachments) : []
    });
  } catch (error: any) {
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

function parseAttachmentList(json: string | null | undefined): any[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Parent-originated messages addressed to any staff inbox. The stored recipients
 * are the source of truth: we do not require parentId/senderId, so messages whose
 * sender link was lost (deleted account, legacy rows) still reach the inbox.
 */
async function findStaffInboxMessages(
  where: Partial<Pick<Message, 'isRead'>> = {}
): Promise<Message[]> {
  const messageRepository = AppDataSource.getRepository(Message);
  return messageRepository.find({
    where: STAFF_INBOX_TOKENS.map((token) => ({ ...where, recipients: Like(`%${token}%`) })),
    order: { createdAt: 'DESC' },
  });
}

export const getIncomingFromParents = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    const boxes = resolveStaffInboxBoxes(user.role, req.query.box as string | undefined);
    const parentRepository = AppDataSource.getRepository(Parent);
    const messages = (await findStaffInboxMessages()).filter((m) =>
      staffInboxMatchesAny(m.recipients, boxes)
    );
    const parentIds = Array.from(new Set(messages.map((m) => m.parentId).filter(Boolean) as string[]));
    let parentsById: Record<string, Parent> = {};
    if (parentIds.length > 0) {
      const parents = await parentRepository.findBy({ id: In(parentIds) });
      parentsById = parents.reduce<Record<string, Parent>>((acc, p) => {
        acc[p.id] = p;
        return acc;
      }, {});
    }
    const result = messages.map((m) => {
      const parent = m.parentId ? parentsById[m.parentId] : undefined;
      return {
        id: m.id,
        subject: m.subject,
        message: m.message,
        senderName: m.senderName,
        parentName: parent
          ? `${parent.firstName} ${parent.lastName}`.trim()
          : (m.senderName || 'Parent'),
        parentId: m.parentId || null,
        recipientBox: parentMessageBoxLabel(m.recipients),
        createdAt: m.createdAt,
        isRead: !!m.isRead,
        attachments: parseAttachmentList(m.attachments),
      };
    });
    res.json({ messages: result, boxes });
  } catch (error: any) {
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const getIncomingFromParentsUnreadCount = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    const boxes = resolveStaffInboxBoxes(user.role, req.query.box as string | undefined);
    const unread = await findStaffInboxMessages({ isRead: false });
    const count = unread.filter((m) => staffInboxMatchesAny(m.recipients, boxes)).length;
    res.json({ count });
  } catch (error: any) {
    console.error('[getIncomingFromParentsUnreadCount] Error:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const markIncomingRead = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    const { id } = req.params as { id: string };
    const repo = AppDataSource.getRepository(Message);
    const msg = await repo.findOne({ where: { id } });
    if (!msg) {
      return res.status(404).json({ message: 'Message not found' });
    }
    msg.isRead = true;
    await repo.save(msg);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const markIncomingUnread = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    const { id } = req.params as { id: string };
    const repo = AppDataSource.getRepository(Message);
    const msg = await repo.findOne({ where: { id } });
    if (!msg) {
      return res.status(404).json({ message: 'Message not found' });
    }
    msg.isRead = false;
    await repo.save(msg);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const deleteParentInboxMessage = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }

    if (isPreviewingRole(req, UserRole.PARENT)) {
      return res.status(403).json({ message: 'Preview mode cannot delete messages.' });
    }

    const ctx = await resolveParentForMessage(req);
    if (!ctx) {
      return res.status(403).json({ message: 'Access denied. Parent role required.' });
    }

    const { id } = req.params as { id: string };
    const messageRepository = AppDataSource.getRepository(Message);
    const msg = await messageRepository.findOne({ where: { id, parentId: ctx.parent.id } });
    if (!msg || !isParentInboxMessage(msg)) {
      return res.status(404).json({ message: 'Message not found' });
    }

    removeMessageAttachmentFiles(msg.attachments);
    await messageRepository.remove(msg);
    res.json({ success: true, message: 'Message deleted permanently.' });
  } catch (error: any) {
    console.error('Error deleting parent inbox message:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const deleteIncomingMessage = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }

    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }

    const { id } = req.params as { id: string };
    const boxes = resolveStaffInboxBoxes(user.role, req.query.box as string | undefined);
    const messageRepository = AppDataSource.getRepository(Message);
    const msg = await messageRepository.findOne({ where: { id } });
    if (!msg || !isStaffInboxMessage(msg.recipients)) {
      return res.status(404).json({ message: 'Message not found' });
    }
    if (!staffInboxMatchesAny(msg.recipients, boxes)) {
      return res.status(403).json({ message: 'You do not have permission to delete this message.' });
    }

    removeMessageAttachmentFiles(msg.attachments);
    await messageRepository.remove(msg);
    res.json({ success: true, message: 'Message deleted permanently.' });
  } catch (error: any) {
    console.error('Error deleting incoming message:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

export const replyToIncomingMessage = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    const { id } = req.params as { id: string };
    const { subject, message } = req.body as { subject?: string; message?: string };
    if (!subject || !subject.trim()) {
      return res.status(400).json({ message: 'Subject is required' });
    }
    if (!message || !message.trim()) {
      return res.status(400).json({ message: 'Message content is required' });
    }
    const repo = AppDataSource.getRepository(Message);
    const original = await repo.findOne({ where: { id } });
    if (!original || !original.parentId) {
      return res.status(404).json({ message: 'Original parent message not found' });
    }
    const record = repo.create({
      subject: subject.trim(),
      message: message.trim(),
      recipients: 'parent',
      senderId: user.id,
      senderName: user.email || 'School Staff',
      parentId: original.parentId,
      isRead: false,
      attachments: Array.isArray((req as any).files) && (req as any).files.length > 0
        ? JSON.stringify(((req as any).files as any[]).map((f: any) => `/uploads/parent-messages/${f.filename}`))
        : null
    });
    const saved = await repo.save(record);
    const parentRepository = AppDataSource.getRepository(Parent);
    const parent = await parentRepository.findOne({ where: { id: original.parentId } });
    const parentName = parent
      ? `${parent.firstName || ''} ${parent.lastName || ''}`.trim() || 'the parent'
      : 'the parent';
    res.json({
      success: true,
      message: `Your reply was sent successfully to ${parentName}. It will appear in their inbox.`,
      id: saved.id,
      createdAt: saved.createdAt
    });
  } catch (error: any) {
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

/**
 * Copy attachment files for a forwarded message so deleting the original
 * (which unlinks its files) cannot break the forwarded copy.
 */
function copyMessageAttachments(attachmentsJson: string | null | undefined): string | null {
  const list = parseAttachmentList(attachmentsJson);
  if (list.length === 0) {
    return null;
  }
  const uploadsRoot = path.resolve(process.cwd(), 'uploads');
  const destDir = path.join(uploadsRoot, 'parent-messages');
  const copied: string[] = [];
  for (const item of list) {
    try {
      const rel = String(typeof item === 'string' ? item : item?.url || '').replace(/^\//, '');
      if (!rel.startsWith('uploads/')) {
        continue;
      }
      const source = path.resolve(process.cwd(), rel);
      if (!source.startsWith(uploadsRoot + path.sep) || !fs.existsSync(source)) {
        continue;
      }
      fs.mkdirSync(destDir, { recursive: true });
      const originalName = path.basename(source).replace(/^\d+-\d+-/, '');
      const newName = `${Date.now()}-${Math.round(Math.random() * 1e9)}-${originalName}`;
      fs.copyFileSync(source, path.join(destDir, newName));
      copied.push(`/uploads/parent-messages/${newName}`);
    } catch {
      // Best-effort: skip attachments that cannot be copied
    }
  }
  return copied.length > 0 ? JSON.stringify(copied) : null;
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Forward an inbox message to another staff inbox (Administration / Accountant)
 * or to a specific parent. The original stays untouched; a new message is created.
 */
export const forwardIncomingMessage = async (req: AuthRequest, res: Response) => {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
    }
    const user = req.user;
    if (!user || !canAccessStaffMessages(user.role)) {
      return res.status(403).json({ message: 'Access denied. Staff role required.' });
    }
    const { id } = req.params as { id: string };
    const { targetType, staffBox, parentId, note, includeAttachments, sendEmail } = (req.body || {}) as {
      targetType?: string;
      staffBox?: string;
      parentId?: string;
      note?: string;
      includeAttachments?: boolean;
      sendEmail?: boolean;
    };

    const repo = AppDataSource.getRepository(Message);
    const original = await repo.findOne({ where: { id } });
    if (!original || !isStaffInboxMessage(original.recipients)) {
      return res.status(404).json({ message: 'Message not found' });
    }
    const boxes = resolveStaffInboxBoxes(user.role, req.query.box as string | undefined);
    if (!staffInboxMatchesAny(original.recipients, boxes)) {
      return res.status(403).json({ message: 'You do not have permission to forward this message.' });
    }

    let recipients: string;
    let targetParent: Parent | null = null;
    let targetLabel: string;

    if (targetType === 'staff') {
      const box = String(staffBox || '').toLowerCase();
      if (box !== 'admin' && box !== 'accountant') {
        return res.status(400).json({ message: 'Choose the Administration or Accountant inbox.' });
      }
      if (staffInboxMatchesAny(original.recipients, [box])) {
        return res.status(400).json({ message: 'This message is already in that inbox.' });
      }
      recipients = buildParentMessageRecipients(box as 'admin' | 'accountant');
      targetLabel = box === 'accountant' ? 'the Accountant inbox' : 'the Administration inbox';
    } else if (targetType === 'parent') {
      if (!parentId) {
        return res.status(400).json({ message: 'Choose a parent to forward to.' });
      }
      targetParent = await AppDataSource.getRepository(Parent).findOne({ where: { id: parentId } });
      if (!targetParent) {
        return res.status(404).json({ message: 'Parent not found' });
      }
      recipients = 'parent';
      targetLabel = `${targetParent.firstName || ''} ${targetParent.lastName || ''}`.trim() || 'the parent';
    } else {
      return res.status(400).json({ message: 'Forward target must be staff or parent.' });
    }

    let originalFrom = original.senderName || 'Parent';
    if (original.parentId) {
      const originalParent = await AppDataSource.getRepository(Parent).findOne({ where: { id: original.parentId } });
      if (originalParent) {
        originalFrom = `${originalParent.firstName || ''} ${originalParent.lastName || ''}`.trim() || originalFrom;
      }
    }
    const originalDate = new Date(original.createdAt).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    const subject = /^fwd:/i.test(original.subject || '')
      ? original.subject
      : `Fwd: ${original.subject || '(No subject)'}`;
    const intro = typeof note === 'string' && note.trim() ? `${note.trim()}\n\n` : '';
    const body =
      `${intro}---------- Forwarded message ----------\n` +
      `From: ${originalFrom}\n` +
      `Date: ${originalDate}\n` +
      `Subject: ${original.subject || '(No subject)'}\n\n` +
      `${original.message || ''}`;

    const wantsAttachments = includeAttachments === undefined ? true : !!includeAttachments;
    const record = repo.create({
      subject,
      message: body,
      recipients,
      senderId: user.id,
      senderName: user.email || 'School Staff',
      parentId: targetParent ? targetParent.id : undefined,
      isRead: false,
      attachments: wantsAttachments ? copyMessageAttachments(original.attachments) : null,
    });
    const saved = await repo.save(record);

    // When forwarding to a parent, also email them at the address on file (looked up
    // server-side, never taken from the request). A failed email never undoes the forward.
    let resultMessage = `Message forwarded to ${targetLabel}.`;
    let emailSent = false;
    let emailError: string | undefined;
    if (targetParent) {
      const wantsEmail = sendEmail === undefined ? true : !!sendEmail;
      const to = String(targetParent.email || '').trim();
      if (wantsEmail && !to) {
        resultMessage = `Message forwarded to ${targetLabel}. They have no email address on file, so it was delivered to their portal inbox only.`;
      } else if (wantsEmail) {
        const settings = await AppDataSource.getRepository(Settings).findOne({
          where: {},
          order: { createdAt: 'DESC' },
        });
        const schoolName = settings?.schoolName || 'School';
        const attachmentNote = saved.attachments
          ? '\n\n(Attachments are available in your parent portal inbox.)'
          : '';
        const text = `${body}${attachmentNote}\n\n— ${schoolName}`;
        const html =
          `<div style="font-family: Arial, sans-serif; line-height: 1.5; white-space: pre-wrap;">${escapeHtml(body)}${escapeHtml(attachmentNote)}</div>` +
          `<p style="font-family: Arial, sans-serif; color: #64748b;">— ${escapeHtml(schoolName)}</p>`;
        const result = await sendTransactionalEmail(to, subject, text, html);
        if (result.ok) {
          emailSent = true;
          resultMessage = `Message forwarded to ${targetLabel} and emailed to ${to}.`;
        } else {
          emailError = result.error || 'Unknown error';
          console.warn('[forwardIncomingMessage] Email not sent:', emailError);
          resultMessage = `Message forwarded to ${targetLabel}'s portal inbox, but the email to ${to} could not be sent (${emailError}).`;
        }
      }
    }

    res.json({
      success: true,
      message: resultMessage,
      emailSent,
      emailError,
      id: saved.id,
      createdAt: saved.createdAt,
    });
  } catch (error: any) {
    console.error('Error forwarding incoming message:', error);
    res.status(500).json({ message: 'Server error', error: error.message || 'Unknown error' });
  }
};

