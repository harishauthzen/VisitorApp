import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { SupportService } from './support.service.js';

function createMockSupportService() {
  let ticketSeq = 1;
  let messageSeq = 1;
  const tickets: any[] = [];
  const messages: any[] = [];
  const auditLogs: any[] = [];
  const users: any[] = [
    {
      id: 1,
      publicId: 'USR-ADMIN1',
      email: 'super@gather.test',
      firstName: 'Super',
      lastName: 'Admin',
      role: 'super_admin',
      isActive: true,
      permissions: null,
      managedByAdminId: null,
    },
    {
      id: 2,
      publicId: 'USR-ORG001',
      email: 'org1@gather.test',
      firstName: 'Aarav',
      lastName: 'Organizer',
      role: 'organizer',
      isActive: true,
      permissions: { canCreateEvents: true, canPublishEvents: false },
      managedByAdminId: null,
    },
    {
      id: 3,
      publicId: 'USR-GST001',
      email: 'staff1@gather.test',
      firstName: 'Riya',
      lastName: 'Gate',
      role: 'gate_staff',
      isActive: true,
      permissions: { canScanQr: true, canViewScanHistory: true },
      managedByAdminId: 2,
    },
    {
      id: 4,
      publicId: 'USR-ORG002',
      email: 'org2@gather.test',
      firstName: 'Other',
      lastName: 'Org',
      role: 'organizer',
      isActive: true,
      permissions: { canCreateEvents: true },
      managedByAdminId: null,
    },
  ];
  const events: any[] = [
    {
      id: 10,
      publicId: 'EVT-TEST2A',
      name: 'Sunset Music Fest',
      startDate: new Date('2027-01-10T10:00:00Z'),
      organizerId: 2,
    },
  ];

  const hydrateTicket = (t: any) => ({
    ...t,
    requester: users.find((u) => u.id === t.requesterId) || null,
    parentOrganizer: users.find((u) => u.id === t.parentOrganizerId) || null,
    relatedEvent: events.find((e) => e.id === t.relatedEventId) || null,
    resolvedBy: users.find((u) => u.id === t.resolvedById) || null,
  });

  const ticketRepo: any = {
    create: vi.fn((data: any) => ({ ...data })),
    save: vi.fn(async (entity: any) => {
      if (!entity.id) {
        const created = {
          ...entity,
          id: ticketSeq++,
          publicId: entity.publicId || `SUP-TKT23${ticketSeq}`,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        tickets.push(created);
        return created;
      }
      const idx = tickets.findIndex((t) => t.id === entity.id);
      if (idx >= 0) {
        tickets[idx] = { ...tickets[idx], ...entity, updatedAt: new Date() };
        return tickets[idx];
      }
      tickets.push(entity);
      return entity;
    }),
    count: vi.fn(async ({ where }: any) => {
      return tickets.filter((t) => t.requesterId === where.requesterId && ['open', 'in_progress', 'waiting_on_requester'].includes(t.status)).length;
    }),
    findOne: vi.fn(async ({ where }: any) => {
      const found = tickets.find(
        (t) =>
          (where.id !== undefined && t.id === where.id) ||
          (where.publicId !== undefined && t.publicId === where.publicId),
      );
      return found ? hydrateTicket(found) : null;
    }),
    find: vi.fn(async ({ where }: any) => {
      if (where?.id?._value) {
        const ids = new Set(where.id._value);
        return tickets.filter((t) => ids.has(t.id)).map(hydrateTicket);
      }
      return tickets.map(hydrateTicket);
    }),
    delete: vi.fn(async (idOrIds: number | number[]) => {
      const idList = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
      const set = new Set(idList);
      for (let i = tickets.length - 1; i >= 0; i -= 1) {
        if (set.has(tickets[i].id)) tickets.splice(i, 1);
      }
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (set.has(messages[i].ticketId)) messages.splice(i, 1);
      }
    }),
    createQueryBuilder: vi.fn(() => {
      let filterFn: (t: any) => boolean = () => true;
      const qb: any = {
        leftJoinAndSelect: () => qb,
        where: (clause: string, params: any) => {
          if (clause.includes('parentOrganizerId')) {
            filterFn = (t) => t.requesterId === params.actorId || t.parentOrganizerId === params.actorId;
          } else if (clause.includes('requesterId')) {
            filterFn = (t) => t.requesterId === params.actorId;
          } else if (clause.includes('ticket.status')) {
            filterFn = (t) => t.status === params.status;
          }
          return qb;
        },
        andWhere: () => qb,
        orderBy: () => qb,
        getMany: async () => tickets.filter(filterFn).map(hydrateTicket),
      };
      return qb;
    }),
  };

  const messageRepo: any = {
    create: vi.fn((data: any) => ({ ...data })),
    save: vi.fn(async (entity: any) => {
      const created = { ...entity, id: messageSeq++, createdAt: new Date() };
      messages.push(created);
      return created;
    }),
    find: vi.fn(async ({ where }: any) => {
      if (where?.ticketId?._value) {
        const ids = new Set(where.ticketId._value);
        return messages.filter((m) => ids.has(m.ticketId));
      }
      return messages.filter((m) => m.ticketId === where.ticketId);
    }),
    findOne: vi.fn(async ({ where }: any) =>
      messages.find(
        (m) =>
          (where.id === undefined || m.id === where.id) &&
          (where.ticketId === undefined || m.ticketId === where.ticketId),
      ) || null,
    ),
    createQueryBuilder: vi.fn(() => ({
      select: function () { return this; },
      addSelect: function () { return this; },
      where: function () { return this; },
      andWhere: function () { return this; },
      groupBy: function () { return this; },
      getRawMany: async () => [],
    })),
  };

  const userRepo: any = {
    findOne: vi.fn(async ({ where }: any) => users.find((u) => u.id === where.id) || null),
  };

  const eventRepo: any = {
    findOne: vi.fn(async ({ where }: any) =>
      events.find(
        (e) =>
          (where.id !== undefined && e.id === where.id) ||
          (where.publicId !== undefined && e.publicId === where.publicId),
      ) || null,
    ),
    find: vi.fn(async ({ where }: any) =>
      where?.organizerId
        ? events.filter((e) => e.organizerId === where.organizerId)
        : events,
    ),
  };

  const auditRepo: any = {
    create: vi.fn((data: any) => data),
    save: vi.fn(async (entry: any) => {
      auditLogs.push(entry);
      return entry;
    }),
  };

  const service = new SupportService(ticketRepo, messageRepo, userRepo, eventRepo, auditRepo);
  return { service, users, tickets, messages, auditLogs };
}

describe('SupportService', () => {
  it('routes Gate Staff tickets strictly to their parent Organizer (hidden from Super Admin) and supports quoted replies', async () => {
    const { service, users } = createMockSupportService();
    const superAdmin = users[0];
    const gateStaff = users[2];
    const parentOrg = users[1];
    const otherOrg = users[3];

    const created = await service.createTicket(
      {
        subject: 'Camera scanner lag at Gate 2',
        description: 'QR scanner takes 4 seconds to focus on mobile Chrome during entry.',
        category: 'scanner',
        priority: 'urgent',
        relatedEventId: 'EVT-TEST2A',
      },
      gateStaff,
    );

    expect(created.requesterRole).toBe('gate_staff');
    expect(created.parentOrganizerId).toBe(parentOrg.id);
    expect(created.unreadByAdmin).toBe(false);
    expect(created.unreadByOrganizer).toBe(true);
    expect(created.relatedEvent?.publicId).toBe('EVT-TEST2A');

    // Super Admin does NOT see Gate Staff tickets
    await expect(service.getTicketDetail(created.id, superAdmin)).rejects.toThrow(
      ForbiddenException,
    );

    // Parent Organizer can view, manage status/priority, and reply quoting initial message
    const orgView = await service.getTicketDetail(created.id, parentOrg);
    expect(orgView.isTeamTicket).toBe(true);
    expect(orgView.canManageTicket).toBe(true);
    expect(orgView.messages).toHaveLength(1);

    const firstMessageId = orgView.messages[0].id;
    const afterReply = await service.replyToTicket(
      created.id,
      { body: 'Switching Gate 2 to backup tablet right now.', replyToMessageId: firstMessageId },
      parentOrg,
    );
    expect(afterReply.messages).toHaveLength(2);
    expect(afterReply.messages[1].replyTo?.id).toBe(firstMessageId);
    expect(afterReply.status).toBe('in_progress');

    // Parent Organizer can update status & priority on Gate Staff ticket
    const resolvedByOrg = await service.updateTicket(
      created.id,
      { status: 'resolved', priority: 'normal' },
      parentOrg,
    );
    expect(resolvedByOrg.status).toBe('resolved');
    expect(resolvedByOrg.priority).toBe('normal');

    // Unrelated Organizer is blocked
    await expect(service.getTicketDetail(created.id, otherOrg)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('keeps Super Admin internal notes private and strips them from Organizer and Gate Staff responses', async () => {
    const { service, users } = createMockSupportService();
    const superAdmin = users[0];
    const organizer = users[1];

    const created = await service.createTicket(
      {
        subject: 'Enable dynamic pricing permission',
        description: 'We need dynamic pricing enabled for our upcoming multi-day concert.',
        category: 'permission',
        priority: 'normal',
        requestedPermission: 'canUseDynamicPricing',
      },
      organizer,
    );

    await service.replyToTicket(
      created.id,
      { body: 'Internal check: verified organizer history looks solid.', isInternal: true },
      superAdmin,
    );

    await service.replyToTicket(
      created.id,
      { body: 'Dynamic pricing has been enabled on your account. Please refresh.', isInternal: false },
      superAdmin,
    );

    const adminView = await service.getTicketDetail(created.id, superAdmin);
    expect(adminView.messages).toHaveLength(3);
    expect(adminView.messages.some((m) => m.isInternal)).toBe(true);

    const orgView = await service.getTicketDetail(created.id, organizer);
    expect(orgView.messages).toHaveLength(2);
    expect(orgView.messages.some((m) => m.isInternal)).toBe(false);
  });

  it('updates ticket status with audit logs, allows requester close/reopen, and supports Super Admin delete & purge', async () => {
    const { service, users, auditLogs } = createMockSupportService();
    const superAdmin = users[0];
    const organizer = users[1];

    const created = await service.createTicket(
      {
        subject: 'Need event date adjustment',
        description: 'Venue shifted our festival date by one day; please advise.',
        category: 'event_change',
        priority: 'high',
      },
      organizer,
    );

    // Organizer cannot change priority
    await expect(
      service.updateTicket(created.id, { priority: 'urgent' }, organizer),
    ).rejects.toThrow(ForbiddenException);

    // Super Admin resolves ticket -> writes audit log
    const resolved = await service.updateTicket(
      created.id,
      { status: 'resolved', note: 'Date window unlocked' },
      superAdmin,
    );
    expect(resolved.status).toBe('resolved');
    expect(auditLogs.some((l) => l.action === 'support.ticket.updated')).toBe(true);

    // Organizer can reopen a resolved ticket
    const reopened = await service.updateTicket(created.id, { status: 'open' }, organizer);
    expect(reopened.status).toBe('open');

    // Organizer closes the ticket
    const closed = await service.updateTicket(created.id, { status: 'closed' }, organizer);
    expect(closed.status).toBe('closed');

    // Public reply on closed ticket is blocked
    await expect(
      service.replyToTicket(created.id, { body: 'One more question' }, organizer),
    ).rejects.toThrow(BadRequestException);

    // Non-super-admin cannot delete
    await expect(service.deleteTicket(created.id, organizer)).rejects.toThrow(
      ForbiddenException,
    );

    // Super Admin purges closed tickets -> audit logged
    const purgeResult = await service.purgeClosedTickets(0, superAdmin);
    expect(purgeResult.deletedCount).toBe(1);
    expect(auditLogs.some((l) => l.action === 'support.tickets.purged')).toBe(true);
  });
});
