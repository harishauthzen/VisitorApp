import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  SupportTicket,
  type SupportTicketCategory,
  type SupportTicketPriority,
  type SupportTicketStatus,
} from './support-ticket.entity.js';
import { SupportTicketMessage } from './support-ticket-message.entity.js';
import { User } from '../users/user.entity.js';
import { EventEntity } from '../events/event.entity.js';
import { AdminAuditLog } from '../admin/admin-audit-log.entity.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  getEffectivePermissions,
  isGateStaffRole,
  isSuperAdminRole,
  normalizeUserRole,
} from '../auth/rbac.js';
import {
  parseEntityIdentifier,
  PUBLIC_ID_PREFIXES,
} from '../common/public-id.util.js';
import {
  deleteStoredEventImage,
  uploadSupportAttachmentToCloudinary,
  type UploadedEventImageFile,
} from '../events/event-media.util.js';
import type {
  CreateSupportTicketDto,
  ReplySupportTicketDto,
  UpdateSupportTicketDto,
} from './dto/support-ticket.dto.js';

const MAX_ACTIVE_TICKETS_PER_USER = 15;

const PRIORITY_RANK: Record<SupportTicketPriority, number> = {
  urgent: 4,
  high: 3,
  normal: 2,
  low: 1,
};

const STATUS_LABELS: Record<SupportTicketStatus, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  waiting_on_requester: 'Waiting on Requester',
  resolved: 'Resolved',
  closed: 'Closed',
};

const PRIORITY_LABELS: Record<SupportTicketPriority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

export interface SupportActor {
  id: number;
  email?: string;
  firstName?: string | null;
  lastName?: string | null;
  role?: string;
  managedByAdminId?: number | null;
}

export interface ListSupportTicketsFilter {
  status?: string;
  priority?: string;
  category?: string;
  role?: string;
  scope?: string;
  search?: string;
  sortBy?: string;
  sortDir?: string;
}

@Injectable()
export class SupportService {
  constructor(
    @InjectRepository(SupportTicket)
    private readonly ticketRepository: Repository<SupportTicket>,
    @InjectRepository(SupportTicketMessage)
    private readonly messageRepository: Repository<SupportTicketMessage>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(EventEntity)
    private readonly eventRepository: Repository<EventEntity>,
    @Optional()
    @InjectRepository(AdminAuditLog)
    private readonly auditLogRepository?: Repository<AdminAuditLog>,
    @Optional()
    private readonly notificationsService?: NotificationsService,
  ) {}

  private formatUserName(user?: Partial<User> | SupportActor | null): string {
    if (!user) return 'Unknown user';
    const full = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
    return full || user.email || 'Unknown user';
  }

  private sanitizeUserCard(user?: User | null) {
    if (!user) return null;
    const role = normalizeUserRole(user.role) ?? 'user';
    return {
      id: user.id,
      publicId: user.publicId ?? null,
      name: this.formatUserName(user),
      email: user.email,
      phone: user.phone ?? null,
      company: user.company ?? null,
      role,
      isActive: user.isActive !== false,
      permissions: getEffectivePermissions(role, user.permissions),
    };
  }

  private async recordAuditLog(params: {
    actor: SupportActor;
    action: string;
    targetId?: number | null;
    targetPublicId?: string | null;
    targetLabel?: string | null;
    summary: string;
    metadata?: Record<string, unknown> | null;
  }): Promise<void> {
    if (!this.auditLogRepository) return;
    try {
      const actorRole = normalizeUserRole(params.actor.role) ?? 'super_admin';
      const entry = this.auditLogRepository.create({
        actorId: params.actor.id ?? null,
        actorName: this.formatUserName(params.actor),
        actorEmail: params.actor.email ?? null,
        actorRole,
        action: params.action,
        targetType: 'support_ticket',
        targetId: params.targetId ?? null,
        targetPublicId: params.targetPublicId ?? null,
        targetLabel: params.targetLabel ?? null,
        summary: params.summary,
        metadata: params.metadata ?? null,
      });
      await this.auditLogRepository.save(entry);
    } catch {
      // Never block primary support operation if audit insert fails
    }
  }

  private hasUnreadForActor(ticket: SupportTicket, actor: SupportActor): boolean {
    const actorRole = normalizeUserRole(actor.role);
    if (isSuperAdminRole(actorRole)) {
      return Boolean(ticket.unreadByAdmin);
    }
    if (ticket.requesterId === actor.id) {
      return Boolean(ticket.unreadByRequester);
    }
    if (ticket.parentOrganizerId && ticket.parentOrganizerId === actor.id) {
      return Boolean(ticket.unreadByOrganizer);
    }
    return false;
  }

  private isTicketManager(ticket: SupportTicket, actor: SupportActor): boolean {
    const actorRole = normalizeUserRole(actor.role);
    if (isSuperAdminRole(actorRole)) {
      return ticket.requesterRole === 'organizer';
    }
    if (
      actorRole === 'organizer' &&
      ticket.requesterRole === 'gate_staff' &&
      ticket.parentOrganizerId &&
      ticket.parentOrganizerId === actor.id
    ) {
      return true;
    }
    return false;
  }

  private canAccessTicket(ticket: SupportTicket, actor: SupportActor): boolean {
    const actorRole = normalizeUserRole(actor.role);
    if (isSuperAdminRole(actorRole)) {
      return ticket.requesterRole === 'organizer';
    }
    if (ticket.requesterId === actor.id) return true;
    if (
      actorRole === 'organizer' &&
      ticket.requesterRole === 'gate_staff' &&
      ticket.parentOrganizerId &&
      ticket.parentOrganizerId === actor.id
    ) {
      return true;
    }
    return false;
  }

  private async findTicketByIdentifier(identifier: string | number): Promise<SupportTicket> {
    const parsed = parseEntityIdentifier(identifier, PUBLIC_ID_PREFIXES.supportTicket);
    const where = parsed.publicId
      ? { publicId: parsed.publicId }
      : { id: parsed.id };

    const ticket = await this.ticketRepository.findOne({
      where,
      relations: {
        requester: true,
        parentOrganizer: true,
        relatedEvent: true,
        resolvedBy: true,
      },
    });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    return ticket;
  }

  private serializeTicketListItem(
    ticket: SupportTicket,
    actor: SupportActor,
    messageCount = 0,
  ) {
    const isTeamTicket =
      normalizeUserRole(actor.role) === 'organizer' &&
      ticket.requesterId !== actor.id &&
      ticket.parentOrganizerId === actor.id;

    return {
      id: ticket.id,
      publicId: ticket.publicId,
      requesterId: ticket.requesterId,
      requesterRole: ticket.requesterRole,
      parentOrganizerId: ticket.parentOrganizerId,
      isTeamTicket,
      canManageTicket: this.isTicketManager(ticket, actor),
      requester: this.sanitizeUserCard(ticket.requester),
      parentOrganizer: this.sanitizeUserCard(ticket.parentOrganizer),
      category: ticket.category,
      priority: ticket.priority,
      status: ticket.status,
      subject: ticket.subject,
      description: ticket.description,
      relatedEventId: ticket.relatedEventId,
      relatedEvent: ticket.relatedEvent
        ? {
            id: ticket.relatedEvent.id,
            publicId: ticket.relatedEvent.publicId ?? null,
            name: ticket.relatedEvent.name,
            startDate: ticket.relatedEvent.startDate,
          }
        : null,
      relatedRef: ticket.relatedRef,
      requestedPermission: ticket.requestedPermission,
      hasUnread: this.hasUnreadForActor(ticket, actor),
      unreadByAdmin: Boolean(ticket.unreadByAdmin),
      unreadByRequester: Boolean(ticket.unreadByRequester),
      unreadByOrganizer: Boolean(ticket.unreadByOrganizer),
      messageCount,
      resolvedBy: this.sanitizeUserCard(ticket.resolvedBy),
      resolvedAt: ticket.resolvedAt,
      closedAt: ticket.closedAt,
      lastActivityAt: ticket.lastActivityAt,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
    };
  }

  private async getScopedTickets(actor: SupportActor): Promise<SupportTicket[]> {
    const actorRole = normalizeUserRole(actor.role);
    const qb = this.ticketRepository
      .createQueryBuilder('ticket')
      .leftJoinAndSelect('ticket.requester', 'requester')
      .leftJoinAndSelect('ticket.parentOrganizer', 'parentOrganizer')
      .leftJoinAndSelect('ticket.relatedEvent', 'relatedEvent')
      .leftJoinAndSelect('ticket.resolvedBy', 'resolvedBy');

    if (isSuperAdminRole(actorRole)) {
      qb.where('ticket.requesterRole = :requesterRole', { requesterRole: 'organizer' });
    } else if (actorRole === 'organizer') {
      qb.where(
        '(ticket.requesterId = :actorId OR (ticket.requesterRole = :gateRole AND ticket.parentOrganizerId = :actorId))',
        { actorId: actor.id, gateRole: 'gate_staff' },
      );
    } else if (isGateStaffRole(actorRole)) {
      qb.where('ticket.requesterId = :actorId', { actorId: actor.id });
    } else {
      throw new ForbiddenException('Support portal is only available to staff accounts.');
    }

    return qb.orderBy('ticket.lastActivityAt', 'DESC').getMany();
  }

  private buildSummary(tickets: SupportTicket[], actor: SupportActor) {
    const summary = {
      total: tickets.length,
      open: 0,
      inProgress: 0,
      waitingOnRequester: 0,
      resolved: 0,
      closed: 0,
      urgentOpen: 0,
      unreadCount: 0,
      teamCount: 0,
      needsAttentionCount: 0,
    };

    const actorRole = normalizeUserRole(actor.role);
    for (const ticket of tickets) {
      if (ticket.status === 'open') summary.open += 1;
      else if (ticket.status === 'in_progress') summary.inProgress += 1;
      else if (ticket.status === 'waiting_on_requester') summary.waitingOnRequester += 1;
      else if (ticket.status === 'resolved') summary.resolved += 1;
      else if (ticket.status === 'closed') summary.closed += 1;

      if (
        ticket.priority === 'urgent' &&
        ticket.status !== 'resolved' &&
        ticket.status !== 'closed'
      ) {
        summary.urgentOpen += 1;
      }

      const unread = this.hasUnreadForActor(ticket, actor);
      if (unread) summary.unreadCount += 1;

      if (
        actorRole === 'organizer' &&
        ticket.requesterId !== actor.id &&
        ticket.parentOrganizerId === actor.id
      ) {
        summary.teamCount += 1;
      }

      if (isSuperAdminRole(actorRole)) {
        if (ticket.status === 'open' || ticket.unreadByAdmin) {
          summary.needsAttentionCount += 1;
        }
      } else if (actorRole === 'organizer') {
        const isTeam = ticket.requesterId !== actor.id && ticket.parentOrganizerId === actor.id;
        if (unread || (isTeam && ticket.status === 'open') || (!isTeam && ticket.status === 'waiting_on_requester')) {
          summary.needsAttentionCount += 1;
        }
      } else if (unread || ticket.status === 'waiting_on_requester') {
        summary.needsAttentionCount += 1;
      }
    }

    return summary;
  }

  async getSummary(actor: SupportActor) {
    const tickets = await this.getScopedTickets(actor);
    return this.buildSummary(tickets, actor);
  }

  async listContextEvents(actor: SupportActor) {
    const actorRole = normalizeUserRole(actor.role);
    if (isSuperAdminRole(actorRole)) {
      const events = await this.eventRepository.find({
        order: { createdAt: 'DESC' },
        take: 100,
      });
      return events.map((ev) => ({
        id: ev.id,
        publicId: ev.publicId ?? null,
        name: ev.name,
        startDate: ev.startDate,
      }));
    }

    let ownerId: number | null = null;
    if (actorRole === 'organizer') {
      ownerId = actor.id;
    } else if (isGateStaffRole(actorRole)) {
      const dbUser = await this.userRepository.findOne({
        where: { id: actor.id },
        select: { id: true, managedByAdminId: true },
      });
      ownerId = dbUser?.managedByAdminId ?? actor.managedByAdminId ?? null;
    }

    if (!ownerId) return [];

    const events = await this.eventRepository.find({
      where: { organizerId: ownerId },
      order: { createdAt: 'DESC' },
      take: 100,
    });
    return events.map((ev) => ({
      id: ev.id,
      publicId: ev.publicId ?? null,
      name: ev.name,
      startDate: ev.startDate,
    }));
  }

  async listTickets(actor: SupportActor, filters: ListSupportTicketsFilter = {}) {
    const allScoped = await this.getScopedTickets(actor);
    const summary = this.buildSummary(allScoped, actor);
    const actorRole = normalizeUserRole(actor.role);

    const ticketIds = allScoped.map((t) => t.id);
    const countMap = new Map<number, number>();
    if (ticketIds.length > 0) {
      const countQb = this.messageRepository
        .createQueryBuilder('msg')
        .select('msg.ticket_id', 'ticketId')
        .addSelect('COUNT(msg.id)', 'cnt')
        .where('msg.ticket_id IN (:...ticketIds)', { ticketIds })
        .andWhere('msg.is_system_event = false');

      if (!isSuperAdminRole(actorRole)) {
        countQb.andWhere('msg.is_internal = false');
      }

      const rows = await countQb.groupBy('msg.ticket_id').getRawMany();
      for (const row of rows) {
        countMap.set(Number(row.ticketId), Number(row.cnt));
      }
    }

    let filtered = allScoped;

    if (filters.status && filters.status !== 'all') {
      if (filters.status === 'active') {
        filtered = filtered.filter((t) =>
          ['open', 'in_progress', 'waiting_on_requester'].includes(t.status),
        );
      } else {
        filtered = filtered.filter((t) => t.status === filters.status);
      }
    }

    if (filters.priority && filters.priority !== 'all') {
      filtered = filtered.filter((t) => t.priority === filters.priority);
    }

    if (filters.category && filters.category !== 'all') {
      filtered = filtered.filter((t) => t.category === filters.category);
    }

    if (filters.role && filters.role !== 'all') {
      filtered = filtered.filter((t) => t.requesterRole === filters.role);
    }

    if (actorRole === 'organizer' && filters.scope && filters.scope !== 'all') {
      if (filters.scope === 'mine') {
        filtered = filtered.filter((t) => t.requesterId === actor.id);
      } else if (filters.scope === 'team') {
        filtered = filtered.filter(
          (t) => t.requesterId !== actor.id && t.parentOrganizerId === actor.id,
        );
      }
    }

    const search = String(filters.search || '').trim().toLowerCase();
    if (search) {
      filtered = filtered.filter((t) => {
        const haystack = [
          t.publicId,
          t.subject,
          t.description,
          t.relatedRef,
          t.requestedPermission,
          t.requester?.email,
          t.requester?.firstName,
          t.requester?.lastName,
          t.parentOrganizer?.email,
          t.parentOrganizer?.firstName,
          t.parentOrganizer?.lastName,
          t.relatedEvent?.name,
          t.relatedEvent?.publicId,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(search);
      });
    }

    const sortBy = filters.sortBy || 'lastActivityAt';
    const sortDir = filters.sortDir === 'asc' ? 1 : -1;

    filtered = [...filtered].sort((a, b) => {
      if (sortBy === 'priority') {
        const diff = (PRIORITY_RANK[a.priority] || 0) - (PRIORITY_RANK[b.priority] || 0);
        if (diff !== 0) return diff * sortDir;
      } else if (sortBy === 'status') {
        const diff = a.status.localeCompare(b.status);
        if (diff !== 0) return diff * sortDir;
      } else if (sortBy === 'createdAt') {
        const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        if (diff !== 0) return diff * sortDir;
      } else if (sortBy === 'subject') {
        const diff = a.subject.localeCompare(b.subject);
        if (diff !== 0) return diff * sortDir;
      }
      const timeA = new Date(a.lastActivityAt || a.createdAt).getTime();
      const timeB = new Date(b.lastActivityAt || b.createdAt).getTime();
      return (timeA - timeB) * sortDir;
    });

    return {
      tickets: filtered.map((t) =>
        this.serializeTicketListItem(t, actor, countMap.get(t.id) || 0),
      ),
      summary,
    };
  }

  async createTicket(
    dto: CreateSupportTicketDto,
    actor: SupportActor,
    attachmentFile?: UploadedEventImageFile,
  ) {
    const actorRole = normalizeUserRole(actor.role);
    if (actorRole !== 'organizer' && !isGateStaffRole(actorRole)) {
      throw new ForbiddenException('Only Organizers and Gate Staff can submit support tickets.');
    }

    const requester = await this.userRepository.findOne({ where: { id: actor.id } });
    if (!requester || requester.isActive === false) {
      throw new ForbiddenException('Your account is inactive and cannot create tickets.');
    }

    const activeCount = await this.ticketRepository.count({
      where: {
        requesterId: requester.id,
        status: In(['open', 'in_progress', 'waiting_on_requester']),
      },
    });
    if (activeCount >= MAX_ACTIVE_TICKETS_PER_USER) {
      throw new BadRequestException(
        `You already have ${MAX_ACTIVE_TICKETS_PER_USER} active support tickets. Please wait for existing tickets to be resolved or closed before opening another.`,
      );
    }

    const parentOrganizerId = isGateStaffRole(actorRole)
      ? requester.managedByAdminId ?? null
      : null;

    if (isGateStaffRole(actorRole) && !parentOrganizerId) {
      throw new BadRequestException(
        'Your Gate Staff account is not linked to an Organizer yet. Please contact your event organizer.',
      );
    }

    let relatedEventId: number | null = null;
    if (dto.relatedEventId) {
      const parsedEvent = parseEntityIdentifier(
        dto.relatedEventId,
        PUBLIC_ID_PREFIXES.event,
      );
      const eventWhere = parsedEvent.publicId
        ? { publicId: parsedEvent.publicId }
        : { id: parsedEvent.id };
      const event = await this.eventRepository.findOne({ where: eventWhere });
      if (!event) {
        throw new BadRequestException('Selected related event was not found.');
      }
      const allowedOwnerId = isGateStaffRole(actorRole) ? parentOrganizerId : requester.id;
      if (allowedOwnerId && event.organizerId !== allowedOwnerId) {
        throw new ForbiddenException('You can only link events belonging to your organization.');
      }
      relatedEventId = event.id;
    }

    const now = new Date();
    const isGateTicket = isGateStaffRole(actorRole);
    const ticket = this.ticketRepository.create({
      requesterId: requester.id,
      requesterRole: isGateTicket ? 'gate_staff' : 'organizer',
      parentOrganizerId,
      category: (dto.category || 'bug') as SupportTicketCategory,
      priority: (dto.priority || 'normal') as SupportTicketPriority,
      status: 'open',
      subject: dto.subject.trim(),
      description: dto.description.trim(),
      relatedEventId,
      relatedRef: dto.relatedRef?.trim() || null,
      requestedPermission: dto.requestedPermission?.trim() || null,
      unreadByAdmin: !isGateTicket,
      unreadByRequester: false,
      unreadByOrganizer: isGateTicket,
      lastActivityAt: now,
    });

    const saved = await this.ticketRepository.save(ticket);

    let attachmentUrl: string | null = null;
    if (attachmentFile) {
      try {
        attachmentUrl = await uploadSupportAttachmentToCloudinary(
          saved.publicId || String(saved.id),
          attachmentFile,
        );
      } catch (uploadError) {
        // Roll back ticket creation if required upload fails
        await this.ticketRepository.delete(saved.id).catch(() => {});
        throw uploadError;
      }
    }

    const initialMessage = this.messageRepository.create({
      ticketId: saved.id,
      senderId: requester.id,
      senderRole: saved.requesterRole,
      senderName: this.formatUserName(requester),
      senderEmail: requester.email,
      body: saved.description,
      attachmentUrl,
      isInternal: false,
      isSystemEvent: false,
    });
    await this.messageRepository.save(initialMessage);

    const ticketRef = saved.publicId || `#${saved.id}`;
    const requesterName = this.formatUserName(requester);
    const notifPayload = {
      type: 'support_ticket_created',
      category: 'support' as const,
      severity: saved.priority === 'urgent' ? ('urgent' as const) : saved.priority === 'high' ? ('warning' as const) : ('info' as const),
      title: isGateTicket
        ? `New gate staff ticket (${ticketRef})`
        : `New organizer ticket (${ticketRef})`,
      message: `${requesterName}: ${saved.subject}`,
      actionUrl: `/admin/support/${ticketRef}`,
      entityRef: ticketRef,
      actorName: requesterName,
    };
    if (isGateTicket) {
      await this.notificationsService?.notifyUser(parentOrganizerId, notifPayload);
    } else {
      await this.notificationsService?.notifySuperAdmins(notifPayload, requester.id);
    }

    return this.getTicketDetail(saved.publicId || saved.id, actor, { markRead: false });
  }

  async getTicketDetail(
    identifier: string | number,
    actor: SupportActor,
    options: { markRead?: boolean } = { markRead: true },
  ) {
    const ticket = await this.findTicketByIdentifier(identifier);
    if (!this.canAccessTicket(ticket, actor)) {
      throw new ForbiddenException('You do not have access to this support ticket.');
    }

    const actorRole = normalizeUserRole(actor.role);
    const shouldMarkRead = options.markRead !== false;

    if (shouldMarkRead) {
      let dirty = false;
      if (isSuperAdminRole(actorRole) && ticket.unreadByAdmin) {
        ticket.unreadByAdmin = false;
        dirty = true;
      }
      if (ticket.requesterId === actor.id && ticket.unreadByRequester) {
        ticket.unreadByRequester = false;
        dirty = true;
      }
      if (
        actorRole === 'organizer' &&
        ticket.parentOrganizerId === actor.id &&
        ticket.unreadByOrganizer
      ) {
        ticket.unreadByOrganizer = false;
        dirty = true;
      }
      if (dirty) {
        await this.ticketRepository.save(ticket);
      }
    }

    const rawMessages = await this.messageRepository.find({
      where: { ticketId: ticket.id },
      order: { createdAt: 'ASC', id: 'ASC' },
    });

    const visibleMessages = isSuperAdminRole(actorRole)
      ? rawMessages
      : rawMessages.filter((msg) => !msg.isInternal);

    const visibleMap = new Map<number, SupportTicketMessage>(
      visibleMessages.map((m) => [m.id, m]),
    );

    const nonSystemCount = visibleMessages.filter((m) => !m.isSystemEvent).length;

    return {
      ...this.serializeTicketListItem(ticket, actor, nonSystemCount),
      messages: visibleMessages.map((msg) => {
        const quoted = msg.replyToMessageId ? visibleMap.get(msg.replyToMessageId) || null : null;
        return {
          id: msg.id,
          ticketId: msg.ticketId,
          senderId: msg.senderId,
          senderRole: msg.senderRole,
          senderName: msg.senderName || msg.senderEmail || 'System',
          senderEmail: msg.senderEmail,
          body: msg.body,
          attachmentUrl: msg.attachmentUrl,
          isInternal: Boolean(msg.isInternal),
          isSystemEvent: Boolean(msg.isSystemEvent),
          replyToMessageId: msg.replyToMessageId ?? null,
          replyTo: quoted
            ? {
                id: quoted.id,
                senderName: quoted.senderName || quoted.senderEmail || 'User',
                senderRole: quoted.senderRole,
                body: quoted.body.length > 140 ? `${quoted.body.slice(0, 137)}…` : quoted.body,
                hasAttachment: Boolean(quoted.attachmentUrl),
              }
            : null,
          createdAt: msg.createdAt,
        };
      }),
    };
  }

  async replyToTicket(
    identifier: string | number,
    dto: ReplySupportTicketDto,
    actor: SupportActor,
    attachmentFile?: UploadedEventImageFile,
  ) {
    const ticket = await this.findTicketByIdentifier(identifier);
    if (!this.canAccessTicket(ticket, actor)) {
      throw new ForbiddenException('You do not have access to this support ticket.');
    }

    const actorRole = normalizeUserRole(actor.role);
    const isAdmin = isSuperAdminRole(actorRole);
    const isManager = this.isTicketManager(ticket, actor);
    const isInternal = Boolean(isAdmin && dto.isInternal);

    if (ticket.status === 'closed' && !isInternal) {
      throw new BadRequestException(
        'This ticket is closed. Reopen the ticket before sending new replies.',
      );
    }

    const trimmedBody = String(dto.body || '').trim();
    if (!trimmedBody && !attachmentFile) {
      throw new BadRequestException('Please enter a message or attach a screenshot.');
    }

    let validReplyToId: number | null = null;
    if (dto.replyToMessageId) {
      const targetMsg = await this.messageRepository.findOne({
        where: { id: dto.replyToMessageId, ticketId: ticket.id },
      });
      if (targetMsg && !targetMsg.isSystemEvent && (!targetMsg.isInternal || isAdmin)) {
        validReplyToId = targetMsg.id;
      }
    }

    const sender = await this.userRepository.findOne({ where: { id: actor.id } });
    let attachmentUrl: string | null = null;
    if (attachmentFile) {
      attachmentUrl = await uploadSupportAttachmentToCloudinary(
        ticket.publicId || String(ticket.id),
        attachmentFile,
      );
    }

    const message = this.messageRepository.create({
      ticketId: ticket.id,
      senderId: actor.id,
      senderRole: actorRole || 'organizer',
      senderName: this.formatUserName(sender || actor),
      senderEmail: sender?.email || actor.email || null,
      body: trimmedBody || 'Attached a screenshot.',
      attachmentUrl,
      isInternal,
      isSystemEvent: false,
      replyToMessageId: validReplyToId,
    });
    await this.messageRepository.save(message);

    ticket.lastActivityAt = new Date();
    if (!isInternal) {
      if (isManager) {
        ticket.unreadByRequester = true;
        if (isAdmin) {
          ticket.unreadByAdmin = false;
        } else {
          ticket.unreadByOrganizer = false;
        }
        if (ticket.status === 'open') {
          ticket.status = 'in_progress';
        }
      } else {
        ticket.unreadByRequester = false;
        if (ticket.requesterRole === 'gate_staff') {
          ticket.unreadByOrganizer = true;
          ticket.unreadByAdmin = false;
        } else {
          ticket.unreadByAdmin = true;
        }
        if (ticket.status === 'waiting_on_requester') {
          ticket.status = 'open';
        }
      }
    }

    await this.ticketRepository.save(ticket);

    if (!isInternal) {
      const ticketRef = ticket.publicId || `#${ticket.id}`;
      const senderDisplay = this.formatUserName(sender || actor);
      const preview = (trimmedBody || 'Sent a screenshot attachment.').slice(0, 140);
      const replyPayload = {
        type: 'support_reply',
        category: 'support' as const,
        severity: 'info' as const,
        title: `New reply on ${ticketRef}`,
        message: `${senderDisplay}: ${preview}`,
        actionUrl: `/admin/support/${ticketRef}`,
        entityRef: ticketRef,
        actorName: senderDisplay,
      };
      if (isManager) {
        await this.notificationsService?.notifyUser(ticket.requesterId, replyPayload);
      } else if (ticket.requesterRole === 'gate_staff') {
        await this.notificationsService?.notifyUser(ticket.parentOrganizerId, replyPayload);
      } else {
        await this.notificationsService?.notifySuperAdmins(replyPayload, actor.id);
      }
    }

    return this.getTicketDetail(ticket.id, actor, { markRead: true });
  }

  async updateTicket(
    identifier: string | number,
    dto: UpdateSupportTicketDto,
    actor: SupportActor,
  ) {
    const ticket = await this.findTicketByIdentifier(identifier);
    if (!this.canAccessTicket(ticket, actor)) {
      throw new ForbiddenException('You do not have access to this support ticket.');
    }

    const actorRole = normalizeUserRole(actor.role);
    const isAdmin = isSuperAdminRole(actorRole);
    const isManager = this.isTicketManager(ticket, actor);
    const changes: string[] = [];

    if (!isManager) {
      if (dto.priority && dto.priority !== ticket.priority) {
        throw new ForbiddenException('Only the ticket manager can change ticket priority.');
      }
      if (!dto.status || dto.status === ticket.status) {
        throw new BadRequestException('No valid status change provided.');
      }
      if (dto.status === 'closed') {
        if (ticket.status === 'closed') {
          throw new BadRequestException('Ticket is already closed.');
        }
      } else if (dto.status === 'open') {
        if (ticket.status !== 'resolved') {
          throw new BadRequestException('Only resolved tickets can be reopened.');
        }
      } else {
        throw new ForbiddenException(
          'Requesters can only close a ticket or reopen a resolved ticket.',
        );
      }
    }

    const previousStatus = ticket.status;
    const previousPriority = ticket.priority;

    if (dto.status && dto.status !== ticket.status) {
      ticket.status = dto.status;
      changes.push(
        `Status changed from ${STATUS_LABELS[previousStatus]} to ${STATUS_LABELS[dto.status]}`,
      );
      if (dto.status === 'resolved') {
        ticket.resolvedById = actor.id;
        ticket.resolvedAt = new Date();
      } else if (dto.status === 'closed') {
        ticket.closedAt = new Date();
      } else if (dto.status === 'open' || dto.status === 'in_progress') {
        ticket.closedAt = null;
      }
    }

    if (isManager && dto.priority && dto.priority !== ticket.priority) {
      ticket.priority = dto.priority;
      changes.push(
        `Priority changed from ${PRIORITY_LABELS[previousPriority]} to ${PRIORITY_LABELS[dto.priority]}`,
      );
    }

    if (changes.length === 0) {
      return this.getTicketDetail(ticket.id, actor, { markRead: true });
    }

    const actorUser = await this.userRepository.findOne({ where: { id: actor.id } });
    const actorName = this.formatUserName(actorUser || actor);
    const noteSuffix = dto.note?.trim() ? ` — ${dto.note.trim()}` : '';

    ticket.lastActivityAt = new Date();
    if (isManager) {
      ticket.unreadByRequester = true;
      if (isAdmin) ticket.unreadByAdmin = false;
      else ticket.unreadByOrganizer = false;
    } else {
      ticket.unreadByRequester = false;
      if (ticket.requesterRole === 'gate_staff') {
        ticket.unreadByOrganizer = true;
        ticket.unreadByAdmin = false;
      } else {
        ticket.unreadByAdmin = true;
      }
    }

    await this.ticketRepository.save(ticket);

    const systemMessage = this.messageRepository.create({
      ticketId: ticket.id,
      senderId: actor.id,
      senderRole: actorRole || 'super_admin',
      senderName: actorName,
      senderEmail: actorUser?.email || actor.email || null,
      body: `${changes.join(' · ')}${noteSuffix}`,
      attachmentUrl: null,
      isInternal: false,
      isSystemEvent: true,
    });
    await this.messageRepository.save(systemMessage);

    const statusTicketRef = ticket.publicId || `#${ticket.id}`;
    const statusNotifPayload = {
      type: 'support_status_changed',
      category: 'support' as const,
      severity: ticket.status === 'resolved' ? ('success' as const) : ('info' as const),
      title: `Ticket ${statusTicketRef} updated`,
      message: `${actorName}: ${changes.join(' · ')}${noteSuffix}`,
      actionUrl: `/admin/support/${statusTicketRef}`,
      entityRef: statusTicketRef,
      actorName,
    };
    if (isManager) {
      await this.notificationsService?.notifyUser(ticket.requesterId, statusNotifPayload);
    } else if (ticket.requesterRole === 'gate_staff') {
      await this.notificationsService?.notifyUser(ticket.parentOrganizerId, statusNotifPayload);
    } else {
      await this.notificationsService?.notifySuperAdmins(statusNotifPayload, actor.id);
    }

    if (isAdmin) {
      await this.recordAuditLog({
        actor: actorUser || actor,
        action: 'support.ticket.updated',
        targetId: ticket.id,
        targetPublicId: ticket.publicId,
        targetLabel: `${ticket.publicId || `#${ticket.id}`} · ${ticket.subject}`,
        summary: `${changes.join('; ')} on ${ticket.publicId || `#${ticket.id}`}${noteSuffix}`,
        metadata: {
          previousStatus,
          status: ticket.status,
          previousPriority,
          priority: ticket.priority,
        },
      });
    }

    return this.getTicketDetail(ticket.id, actor, { markRead: true });
  }

  private async cleanupTicketAttachments(ticketIds: number[]): Promise<void> {
    if (!ticketIds.length) return;
    const messagesWithAttachments = await this.messageRepository.find({
      where: { ticketId: In(ticketIds) },
      select: { id: true, attachmentUrl: true },
    });
    const urls = messagesWithAttachments
      .map((m) => m.attachmentUrl)
      .filter((u): u is string => Boolean(u));
    await Promise.allSettled(urls.map((url) => deleteStoredEventImage(url)));
  }

  async deleteTicket(identifier: string | number, actor: SupportActor) {
    const ticket = await this.findTicketByIdentifier(identifier);
    if (!this.isTicketManager(ticket, actor)) {
      throw new ForbiddenException('You do not have permission to delete this support ticket.');
    }

    await this.cleanupTicketAttachments([ticket.id]);
    await this.ticketRepository.delete(ticket.id);

    if (isSuperAdminRole(normalizeUserRole(actor.role))) {
      await this.recordAuditLog({
        actor,
        action: 'support.ticket.deleted',
        targetId: ticket.id,
        targetPublicId: ticket.publicId,
        targetLabel: `${ticket.publicId || `#${ticket.id}`} · ${ticket.subject}`,
        summary: `Deleted support ticket ${ticket.publicId || `#${ticket.id}`} (“${ticket.subject}”, status: ${ticket.status})`,
        metadata: {
          status: ticket.status,
          category: ticket.category,
          requesterId: ticket.requesterId,
        },
      });
    }

    return {
      success: true,
      deletedId: ticket.id,
      publicId: ticket.publicId,
    };
  }

  async bulkDeleteTickets(ids: number[], actor: SupportActor) {
    if (!isSuperAdminRole(normalizeUserRole(actor.role))) {
      throw new ForbiddenException('Only Super Admin can bulk delete support tickets.');
    }
    const uniqueIds = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
    if (!uniqueIds.length) {
      throw new BadRequestException('Select at least one support ticket to delete.');
    }

    const tickets = await this.ticketRepository.find({
      where: { id: In(uniqueIds), requesterRole: 'organizer' },
    });
    if (!tickets.length) {
      return { success: true, deletedCount: 0 };
    }

    const foundIds = tickets.map((t) => t.id);
    await this.cleanupTicketAttachments(foundIds);
    await this.ticketRepository.delete(foundIds);

    await this.recordAuditLog({
      actor,
      action: 'support.tickets.bulk_deleted',
      targetLabel: `${foundIds.length} support tickets`,
      summary: `Bulk deleted ${foundIds.length} support ticket${foundIds.length === 1 ? '' : 's'}`,
      metadata: {
        deletedIds: foundIds,
        publicIds: tickets.map((t) => t.publicId).filter(Boolean),
      },
    });

    return {
      success: true,
      deletedCount: foundIds.length,
    };
  }

  async purgeClosedTickets(olderThanDays: number | undefined, actor: SupportActor) {
    if (!isSuperAdminRole(normalizeUserRole(actor.role))) {
      throw new ForbiddenException('Only Super Admin can purge closed support tickets.');
    }

    const qb = this.ticketRepository
      .createQueryBuilder('ticket')
      .where('ticket.status = :status', { status: 'closed' })
      .andWhere('ticket.requesterRole = :requesterRole', { requesterRole: 'organizer' });

    if (olderThanDays !== undefined && olderThanDays > 0) {
      const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
      qb.andWhere('COALESCE(ticket.closed_at, ticket.updated_at) < :cutoff', { cutoff });
    }

    const targets = await qb.getMany();
    if (!targets.length) {
      return { success: true, deletedCount: 0 };
    }

    const targetIds = targets.map((t) => t.id);
    await this.cleanupTicketAttachments(targetIds);
    await this.ticketRepository.delete(targetIds);

    const scopeLabel =
      olderThanDays && olderThanDays > 0
        ? `closed tickets older than ${olderThanDays} days`
        : 'all closed tickets';

    await this.recordAuditLog({
      actor,
      action: 'support.tickets.purged',
      targetLabel: `${targetIds.length} closed support tickets`,
      summary: `Purged ${targetIds.length} ${scopeLabel}`,
      metadata: {
        olderThanDays: olderThanDays ?? 0,
        deletedCount: targetIds.length,
      },
    });

    return {
      success: true,
      deletedCount: targetIds.length,
    };
  }
}
