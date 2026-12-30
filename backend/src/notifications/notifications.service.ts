import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  NotificationEntity,
  type NotificationCategory,
  type NotificationSeverity,
} from './notification.entity.js';
import { User } from '../users/user.entity.js';

export interface CreateNotificationPayload {
  type: string;
  category: NotificationCategory;
  severity?: NotificationSeverity;
  title: string;
  message: string;
  actionUrl?: string | null;
  entityRef?: string | null;
  actorName?: string | null;
}

export interface ListNotificationsFilter {
  filter?: 'all' | 'unread' | string;
  category?: string;
  limit?: number;
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(NotificationEntity)
    private readonly notificationRepository: Repository<NotificationEntity>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  async notifyUser(
    userId: number | null | undefined,
    payload: CreateNotificationPayload,
  ): Promise<void> {
    if (!userId || !Number.isInteger(userId) || userId <= 0) return;
    try {
      const entity = this.notificationRepository.create({
        userId,
        type: String(payload.type || 'general').slice(0, 64),
        category: payload.category || 'system',
        severity: payload.severity || 'info',
        title: String(payload.title || 'Notification').slice(0, 180),
        message: String(payload.message || '').trim(),
        actionUrl: payload.actionUrl ? String(payload.actionUrl).slice(0, 300) : null,
        entityRef: payload.entityRef ? String(payload.entityRef).slice(0, 64) : null,
        actorName: payload.actorName ? String(payload.actorName).slice(0, 160) : null,
        isRead: false,
        readAt: null,
      });
      await this.notificationRepository.save(entity);
    } catch {
      // Never fail primary domain actions due to notification persistence
    }
  }

  async notifyUsers(
    userIds: Array<number | null | undefined>,
    payload: CreateNotificationPayload,
    excludeUserId?: number | null,
  ): Promise<void> {
    const uniqueIds = [
      ...new Set(
        userIds.filter(
          (id): id is number =>
            typeof id === 'number' &&
            Number.isInteger(id) &&
            id > 0 &&
            id !== excludeUserId,
        ),
      ),
    ];
    if (!uniqueIds.length) return;
    try {
      const entities = uniqueIds.map((userId) =>
        this.notificationRepository.create({
          userId,
          type: String(payload.type || 'general').slice(0, 64),
          category: payload.category || 'system',
          severity: payload.severity || 'info',
          title: String(payload.title || 'Notification').slice(0, 180),
          message: String(payload.message || '').trim(),
          actionUrl: payload.actionUrl ? String(payload.actionUrl).slice(0, 300) : null,
          entityRef: payload.entityRef ? String(payload.entityRef).slice(0, 64) : null,
          actorName: payload.actorName ? String(payload.actorName).slice(0, 160) : null,
          isRead: false,
          readAt: null,
        }),
      );
      await this.notificationRepository.save(entities);
    } catch {
      // Best effort
    }
  }

  async notifySuperAdmins(
    payload: CreateNotificationPayload,
    excludeUserId?: number | null,
  ): Promise<void> {
    try {
      const admins = await this.userRepository.find({
        where: { role: In(['super_admin', 'admin'] as any), isActive: true },
        select: { id: true },
      });
      await this.notifyUsers(
        admins.map((a) => a.id),
        payload,
        excludeUserId,
      );
    } catch {
      // Best effort
    }
  }

  async notifyActiveOrganizers(
    payload: CreateNotificationPayload,
    excludeUserId?: number | null,
  ): Promise<void> {
    try {
      const organizers = await this.userRepository.find({
        where: { role: 'organizer' as any, isActive: true },
        select: { id: true },
      });
      await this.notifyUsers(
        organizers.map((o) => o.id),
        payload,
        excludeUserId,
      );
    } catch {
      // Best effort
    }
  }

  async listForUser(userId: number, filters: ListNotificationsFilter = {}) {
    const limit = Math.min(Math.max(Number(filters.limit) || 35, 1), 100);
    const qb = this.notificationRepository
      .createQueryBuilder('n')
      .where('n.user_id = :userId', { userId })
      .orderBy('n.created_at', 'DESC')
      .addOrderBy('n.id', 'DESC')
      .take(limit);

    if (filters.filter === 'unread') {
      qb.andWhere('n.is_read = false');
    }

    if (filters.category && filters.category !== 'all') {
      qb.andWhere('n.category = :category', { category: filters.category });
    }

    const [notifications, unreadCount, total] = await Promise.all([
      qb.getMany(),
      this.notificationRepository.count({
        where: { userId, isRead: false },
      }),
      this.notificationRepository.count({
        where: { userId },
      }),
    ]);

    return {
      notifications,
      unreadCount,
      total,
    };
  }

  async getUnreadCount(userId: number) {
    const unreadCount = await this.notificationRepository.count({
      where: { userId, isRead: false },
    });
    return { unreadCount };
  }

  async markAsRead(id: number, userId: number) {
    const notification = await this.notificationRepository.findOne({
      where: { id, userId },
    });
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    if (!notification.isRead) {
      notification.isRead = true;
      notification.readAt = new Date();
      await this.notificationRepository.save(notification);
    }
    const unreadCount = await this.notificationRepository.count({
      where: { userId, isRead: false },
    });
    return {
      notification,
      unreadCount,
    };
  }

  async markAllAsRead(userId: number) {
    const now = new Date();
    const result = await this.notificationRepository
      .createQueryBuilder()
      .update(NotificationEntity)
      .set({ isRead: true, readAt: now })
      .where('user_id = :userId AND is_read = false', { userId })
      .execute();

    return {
      success: true,
      updatedCount: result.affected ?? 0,
      unreadCount: 0,
    };
  }

  async deleteNotification(id: number, userId: number) {
    const notification = await this.notificationRepository.findOne({
      where: { id, userId },
    });
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    await this.notificationRepository.delete(notification.id);
    const unreadCount = await this.notificationRepository.count({
      where: { userId, isRead: false },
    });
    return {
      success: true,
      deletedId: id,
      unreadCount,
    };
  }

  async clearRead(userId: number) {
    const result = await this.notificationRepository
      .createQueryBuilder()
      .delete()
      .from(NotificationEntity)
      .where('user_id = :userId AND is_read = true', { userId })
      .execute();

    const unreadCount = await this.notificationRepository.count({
      where: { userId, isRead: false },
    });
    return {
      success: true,
      deletedCount: result.affected ?? 0,
      unreadCount,
    };
  }
}
