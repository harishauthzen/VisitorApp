import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from './notifications.service.js';

function createMockNotificationsService() {
  let seq = 1;
  const rows: any[] = [];
  const users = [
    { id: 1, role: 'super_admin', isActive: true },
    { id: 2, role: 'organizer', isActive: true },
    { id: 3, role: 'user', isActive: true },
  ];

  const notificationRepo: any = {
    create: vi.fn((data: any) => ({ ...data })),
    save: vi.fn(async (entityOrList: any) => {
      const list = Array.isArray(entityOrList) ? entityOrList : [entityOrList];
      const saved = list.map((item) => {
        if (!item.id) {
          const created = { ...item, id: seq++, createdAt: new Date() };
          rows.push(created);
          return created;
        }
        const idx = rows.findIndex((r) => r.id === item.id);
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...item };
          return rows[idx];
        }
        rows.push(item);
        return item;
      });
      return Array.isArray(entityOrList) ? saved : saved[0];
    }),
    count: vi.fn(async ({ where }: any) =>
      rows.filter(
        (r) =>
          r.userId === where.userId &&
          (where.isRead === undefined || r.isRead === where.isRead),
      ).length,
    ),
    findOne: vi.fn(async ({ where }: any) =>
      rows.find((r) => r.id === where.id && r.userId === where.userId) || null,
    ),
    delete: vi.fn(async (id: number) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx >= 0) rows.splice(idx, 1);
    }),
    createQueryBuilder: vi.fn(() => {
      let targetUserId: number | null = null;
      let onlyUnread = false;
      let categoryFilter: string | null = null;
      let mode: 'select' | 'update' | 'delete' = 'select';
      let updateFields: any = null;
      const qb: any = {
        where: (clause: string, params: any) => {
          if (params?.userId !== undefined) targetUserId = params.userId;
          if (clause.includes('is_read = false')) onlyUnread = true;
          return qb;
        },
        andWhere: (clause: string, params?: any) => {
          if (clause.includes('is_read = false')) onlyUnread = true;
          if (params?.category) categoryFilter = params.category;
          return qb;
        },
        orderBy: () => qb,
        addOrderBy: () => qb,
        take: () => qb,
        getMany: async () =>
          rows.filter(
            (r) =>
              (targetUserId === null || r.userId === targetUserId) &&
              (!onlyUnread || !r.isRead) &&
              (!categoryFilter || r.category === categoryFilter),
          ),
        update: () => {
          mode = 'update';
          return qb;
        },
        set: (fields: any) => {
          updateFields = fields;
          return qb;
        },
        delete: () => {
          mode = 'delete';
          return qb;
        },
        from: () => qb,
        execute: async () => {
          if (mode === 'update') {
            let affected = 0;
            for (const r of rows) {
              if (r.userId === targetUserId && !r.isRead) {
                Object.assign(r, updateFields);
                affected += 1;
              }
            }
            return { affected };
          }
          if (mode === 'delete') {
            let affected = 0;
            for (let i = rows.length - 1; i >= 0; i -= 1) {
              if (rows[i].userId === targetUserId && rows[i].isRead) {
                rows.splice(i, 1);
                affected += 1;
              }
            }
            return { affected };
          }
          return { affected: 0 };
        },
      };
      return qb;
    }),
  };

  const userRepo: any = {
    find: vi.fn(async ({ where }: any) => {
      if (where?.role?._value) {
        const set = new Set(where.role._value);
        return users.filter((u) => set.has(u.role) && u.isActive);
      }
      return users.filter((u) => u.role === where?.role && u.isActive);
    }),
  };

  const service = new NotificationsService(notificationRepo, userRepo);
  return { service, rows };
}

describe('NotificationsService', () => {
  it('notifies users and super admins, tracks unread counts, marks read, and clears read items safely', async () => {
    const { service } = createMockNotificationsService();

    await service.notifySuperAdmins({
      type: 'support_ticket_created',
      category: 'support',
      severity: 'urgent',
      title: 'New organizer ticket',
      message: 'Urgent help needed',
      actionUrl: '/admin/support/SUP-2K4M8P',
    });

    await service.notifyUser(3, {
      type: 'payment_confirmed',
      category: 'booking',
      severity: 'success',
      title: 'Ticket confirmed',
      message: 'Your QR pass is ready',
      actionUrl: '/registrations/REG-7K4M2P',
    });

    const adminList = await service.listForUser(1);
    expect(adminList.unreadCount).toBe(1);
    expect(adminList.notifications).toHaveLength(1);

    // Other user cannot mark admin's notification as read
    await expect(service.markAsRead(adminList.notifications[0].id, 3)).rejects.toThrow(
      NotFoundException,
    );

    const marked = await service.markAsRead(adminList.notifications[0].id, 1);
    expect(marked.unreadCount).toBe(0);
    expect(marked.notification.isRead).toBe(true);

    const cleared = await service.clearRead(1);
    expect(cleared.deletedCount).toBe(1);

    const afterClear = await service.listForUser(1);
    expect(afterClear.total).toBe(0);
  });
});
