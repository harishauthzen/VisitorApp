import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import bcrypt from 'bcrypt';
import { DataSource, ILike, In, IsNull, LessThan, Not, Repository } from 'typeorm';
import { User } from '../users/user.entity.js';
import { EventEntity } from '../events/event.entity.js';
import { EventPass } from '../events/event-pass.entity.js';
import { EventRegistration } from '../events/event-registration.entity.js';
import { QrScanHistory } from '../events/qr-scan-history.entity.js';
import { AdminAuditLog } from './admin-audit-log.entity.js';
import { PlatformSettings } from './platform-settings.entity.js';
import { QuotaRequest } from './quota-request.entity.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MailService } from '../mail/mail.service.js';
import { resolveEventState } from '../events/event-state.js';
import { getCloudinaryConfig } from '../events/event-media.util.js';
import {
  DEFAULT_ORGANIZER_PERMISSIONS,
  getEffectivePermissions,
  normalizeAssignedEventIds,
  normalizeGateStaffPermissions,
  normalizeOrganizerPermissions,
  normalizeUserRole,
  type ActorContext,
  type OrganizerPermissions,
  type UserRole,
} from '../auth/rbac.js';
import { CreateOrganizerDto } from './dto/create-organizer.dto.js';
import { UpdateOrganizerPermissionsDto } from './dto/update-organizer-permissions.dto.js';
import { UpdateUserRoleDto } from './dto/update-user-role.dto.js';
import { CreateGateStaffDto, UpdateGateStaffDto } from './dto/gate-staff.dto.js';
import { TransferOwnershipDto } from './dto/transfer-ownership.dto.js';
import { ResetGateStaffPasswordDto } from './dto/reset-gate-staff-password.dto.js';
import {
  AdminResetUserPasswordDto,
  BulkDeleteAuditLogsDto,
  PurgeAuditLogsDto,
  UpdateOrganizerProfileDto,
  UpdatePlatformSettingsDto,
} from './dto/super-admin-governance.dto.js';
import {
  CreateQuotaRequestDto,
  ReviewQuotaRequestDto,
} from './dto/quota-request.dto.js';
import { parseEntityIdentifier, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(EventEntity)
    private readonly eventRepository: Repository<EventEntity>,
    @InjectRepository(EventPass)
    private readonly passRepository: Repository<EventPass>,
    @InjectRepository(EventRegistration)
    private readonly registrationRepository: Repository<EventRegistration>,
    @InjectRepository(QrScanHistory)
    private readonly qrScanHistoryRepository: Repository<QrScanHistory>,
    @Optional()
    @InjectRepository(AdminAuditLog)
    private readonly auditLogRepository?: Repository<AdminAuditLog>,
    @Optional()
    @InjectRepository(PlatformSettings)
    private readonly platformSettingsRepository?: Repository<PlatformSettings>,
    @Optional()
    private readonly dataSource?: DataSource,
    @Optional()
    @InjectRepository(QuotaRequest)
    private readonly quotaRequestRepository?: Repository<QuotaRequest>,
    @Optional()
    private readonly notificationsService?: NotificationsService,
    @Optional()
    private readonly mailService?: MailService,
  ) {}

  private sanitizeUser(
    user: User,
    extra: {
      eventCount?: number;
      activeEventCount?: number;
      draftEventCount?: number;
      registrationCount?: number;
      confirmedRevenue?: number;
      gateStaffCount?: number;
      activeGateStaffCount?: number;
      suspendedWithOrganizerCount?: number;
      hasPreviousOrganizerRole?: boolean;
      restorableGateStaffCount?: number;
      isPreviousOrganizer?: boolean;
      previousRole?: string | null;
      managerName?: string | null;
      managerPublicId?: string | null;
    } = {},
  ) {
    const role = normalizeUserRole(user.role) ?? 'user';
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
    return {
      id: user.id,
      publicId: user.publicId ?? null,
      email: user.email,
      phone: user.phone,
      firstName: user.firstName ?? null,
      lastName: user.lastName ?? null,
      name: fullName || user.email,
      city: user.city ?? null,
      company: user.company ?? null,
      role,
      isActive: user.isActive !== false,
      permissions: getEffectivePermissions(role, user.permissions),
      managedByAdminId: user.managedByAdminId ?? null,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      ...extra,
    };
  }

  private async verifySuperAdminPassword(actorId: number, rawPassword?: string): Promise<void> {
    const password = typeof rawPassword === 'string' ? rawPassword : '';
    if (!password.trim()) {
      throw new BadRequestException(
        'Please enter your Super Admin account password to confirm this action',
      );
    }
    const actor = await this.userRepository.findOne({
      where: { id: actorId },
      select: { id: true, email: true, password: true, isActive: true, role: true },
    });
    if (!actor || !actor.password || actor.isActive === false) {
      throw new UnauthorizedException('Unable to verify your Super Admin credentials');
    }
    const matched = await bcrypt.compare(password, actor.password);
    if (!matched) {
      throw new UnauthorizedException('Incorrect Super Admin password. Verification failed.');
    }
  }

  async recordAuditLog(entry: {
    actor?: Partial<ActorContext> & { firstName?: string | null; lastName?: string | null };
    actorId?: number | null;
    action: string;
    targetType: string;
    targetId?: number | null;
    targetPublicId?: string | null;
    targetLabel?: string | null;
    summary: string;
    metadata?: Record<string, unknown> | null;
  }): Promise<void> {
    if (!this.auditLogRepository) return;
    try {
      const actorName = entry.actor
        ? [entry.actor.firstName, entry.actor.lastName].filter(Boolean).join(' ').trim()
          || entry.actor.email
          || null
        : null;
      const log = this.auditLogRepository.create({
        actorId: entry.actor?.id ?? entry.actorId ?? null,
        actorName,
        actorEmail: entry.actor?.email ?? null,
        actorRole: entry.actor?.role ?? 'super_admin',
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        targetPublicId: entry.targetPublicId ?? null,
        targetLabel: entry.targetLabel ?? null,
        summary: entry.summary,
        metadata: entry.metadata ?? null,
      });
      await this.auditLogRepository.save(log);
    } catch {
      // Never block primary governance actions if audit persistence fails
    }
  }

  private async getOrCreateSettingsEntity(): Promise<PlatformSettings | null> {
    if (!this.platformSettingsRepository) return null;
    let settings = await this.platformSettingsRepository.findOne({ where: { id: 1 } });
    if (!settings) {
      settings = this.platformSettingsRepository.create({
        id: 1,
        bookingHoldMinutes: 10,
        maxTicketsPerBooking: 10,
        bookingsPaused: false,
        maintenanceNotice: null,
        defaultOrganizerPermissions: { ...DEFAULT_ORGANIZER_PERMISSIONS },
        updatedByAdminId: null,
      });
      try {
        settings = await this.platformSettingsRepository.save(settings);
      } catch {
        settings = await this.platformSettingsRepository.findOne({ where: { id: 1 } });
      }
    }
    return settings;
  }

  private serializePlatformSettings(settings: PlatformSettings | null) {
    return {
      bookingHoldMinutes: settings?.bookingHoldMinutes ?? 10,
      maxTicketsPerBooking: settings?.maxTicketsPerBooking ?? 10,
      bookingsPaused: Boolean(settings?.bookingsPaused),
      maintenanceNotice: settings?.maintenanceNotice ?? '',
      defaultOrganizerPermissions: normalizeOrganizerPermissions(
        settings?.defaultOrganizerPermissions ?? DEFAULT_ORGANIZER_PERMISSIONS,
      ),
      updatedAt: settings?.updatedAt ?? null,
    };
  }

  async getPlatformSettings() {
    const settings = await this.getOrCreateSettingsEntity();
    return this.serializePlatformSettings(settings);
  }

  async updatePlatformSettings(
    dto: UpdatePlatformSettingsDto,
    actor: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    const current = await this.getOrCreateSettingsEntity();
    if (!current || !this.platformSettingsRepository) {
      throw new BadRequestException('Platform settings storage is not configured');
    }

    const prevHold = current.bookingHoldMinutes;
    const prevMaxTickets = current.maxTicketsPerBooking;
    const prevPaused = Boolean(current.bookingsPaused);
    const prevNotice = current.maintenanceNotice ?? null;
    const prevPerms = normalizeOrganizerPermissions(
      current.defaultOrganizerPermissions ?? DEFAULT_ORGANIZER_PERMISSIONS,
    );

    const togglingPause =
      dto.bookingsPaused !== undefined && Boolean(dto.bookingsPaused) !== prevPaused;
    if (togglingPause) {
      await this.verifySuperAdminPassword(actor.id, dto.adminPassword);
    }

    const updatingBookingPolicy =
      dto.bookingHoldMinutes !== undefined
      || dto.maxTicketsPerBooking !== undefined
      || dto.maintenanceNotice !== undefined;
    const updatingOnboarding = dto.defaultOrganizerPermissions !== undefined;

    if (dto.bookingHoldMinutes !== undefined) {
      current.bookingHoldMinutes = dto.bookingHoldMinutes;
    }
    if (dto.maxTicketsPerBooking !== undefined) {
      current.maxTicketsPerBooking = dto.maxTicketsPerBooking;
    }
    if (dto.bookingsPaused !== undefined) {
      current.bookingsPaused = dto.bookingsPaused;
    }
    if (dto.maintenanceNotice !== undefined) {
      current.maintenanceNotice = dto.maintenanceNotice?.trim() || null;
    }
    if (updatingOnboarding) {
      current.defaultOrganizerPermissions = normalizeOrganizerPermissions({
        ...prevPerms,
        ...dto.defaultOrganizerPermissions,
      });
    }
    current.updatedByAdminId = actor.id;

    const saved = await this.platformSettingsRepository.save(current);
    const nextPerms = normalizeOrganizerPermissions(
      saved.defaultOrganizerPermissions ?? DEFAULT_ORGANIZER_PERMISSIONS,
    );

    const PERMISSION_LABELS = {
      canCreateEvents: 'Create events',
      canPublishEvents: 'Publish events',
      canUseTimeSlots: 'Time-slot booking',
      canUseDynamicPricing: 'Dynamic pricing',
      canManageHighlights: 'Sponsors & Guests',
      canScanQr: 'QR check-in',
      canViewScanHistory: 'View scan history',
      canDeleteRecords: 'Soft delete records',
      canDeleteScanHistory: 'Delete scan history',
      canPermanentlyDelete: 'Permanent delete',
    } as const;

    const summaryParts: string[] = [];
    const metadata: Record<string, unknown> = {};

    if (togglingPause) {
      summaryParts.push(
        saved.bookingsPaused
          ? 'Paused platform-wide new ticket registrations (maintenance mode enabled)'
          : 'Resumed platform-wide ticket registrations (maintenance mode disabled)',
      );
      metadata.bookingsPaused = saved.bookingsPaused;
      await this.notificationsService?.notifyActiveOrganizers(
        {
          type: 'maintenance_mode',
          category: 'system',
          severity: saved.bookingsPaused ? 'warning' : 'success',
          title: saved.bookingsPaused
            ? 'Platform maintenance mode enabled'
            : 'Platform maintenance mode ended',
          message: saved.bookingsPaused
            ? saved.maintenanceNotice || 'New visitor ticket bookings are temporarily paused platform-wide.'
            : 'New visitor ticket bookings are now open again across the platform.',
          actionUrl: '/admin',
          actorName: actor.email || 'Super Admin',
        },
        actor.id,
      );
    }

    if (updatingBookingPolicy) {
      const bookingChanges: string[] = [];
      if (dto.bookingHoldMinutes !== undefined && saved.bookingHoldMinutes !== prevHold) {
        bookingChanges.push(`payment hold ${prevHold}m → ${saved.bookingHoldMinutes}m`);
      }
      if (dto.maxTicketsPerBooking !== undefined && saved.maxTicketsPerBooking !== prevMaxTickets) {
        bookingChanges.push(`max tickets/booking ${prevMaxTickets} → ${saved.maxTicketsPerBooking}`);
      }
      if (dto.maintenanceNotice !== undefined && (saved.maintenanceNotice ?? null) !== prevNotice) {
        bookingChanges.push(
          saved.maintenanceNotice ? 'maintenance notice updated' : 'maintenance notice cleared',
        );
      }
      if (bookingChanges.length > 0) {
        summaryParts.push(`Updated booking controls (${bookingChanges.join(', ')})`);
      } else if (!togglingPause && !updatingOnboarding) {
        summaryParts.push(
          `Saved booking controls (hold ${saved.bookingHoldMinutes}m, max ${saved.maxTicketsPerBooking} tickets/booking)`,
        );
      }
      metadata.bookingHoldMinutes = saved.bookingHoldMinutes;
      metadata.maxTicketsPerBooking = saved.maxTicketsPerBooking;
      metadata.maintenanceNotice = saved.maintenanceNotice ?? '';
    }

    if (updatingOnboarding) {
      const enabledDiffs: string[] = [];
      const disabledDiffs: string[] = [];
      let enabledCount = 0;
      const permKeys = Object.keys(PERMISSION_LABELS) as Array<keyof typeof PERMISSION_LABELS>;
      for (const key of permKeys) {
        if (nextPerms[key]) enabledCount += 1;
        if (Boolean(prevPerms[key]) !== Boolean(nextPerms[key])) {
          if (nextPerms[key]) enabledDiffs.push(PERMISSION_LABELS[key]);
          else disabledDiffs.push(PERMISSION_LABELS[key]);
        }
      }
      const quotaLabel = (val: number | null) => (val === null ? 'Unlimited' : String(val));
      const quotaChanged = prevPerms.maxActiveEvents !== nextPerms.maxActiveEvents;

      const onboardingDetails: string[] = [`${enabledCount}/${permKeys.length} capabilities`];
      if (enabledDiffs.length > 0) onboardingDetails.push(`enabled: ${enabledDiffs.join(', ')}`);
      if (disabledDiffs.length > 0) onboardingDetails.push(`disabled: ${disabledDiffs.join(', ')}`);
      if (quotaChanged) {
        onboardingDetails.push(
          `default active quota: ${quotaLabel(prevPerms.maxActiveEvents)} → ${quotaLabel(nextPerms.maxActiveEvents)}`,
        );
      } else {
        onboardingDetails.push(`default active quota: ${quotaLabel(nextPerms.maxActiveEvents)}`);
      }

      summaryParts.push(
        dto.resetOnboardingDefaults
          ? `Reset organizer onboarding defaults to recommended (${onboardingDetails.join('; ')})`
          : `Updated organizer onboarding defaults (${onboardingDetails.join('; ')})`,
      );
      metadata.onboardingDefaults = {
        enabledCapabilities: enabledCount,
        totalCapabilities: permKeys.length,
        enabled: enabledDiffs,
        disabled: disabledDiffs,
        previousMaxActiveEvents: prevPerms.maxActiveEvents,
        maxActiveEvents: nextPerms.maxActiveEvents,
        resetToRecommended: Boolean(dto.resetOnboardingDefaults),
      };
    }

    const targetLabel =
      updatingOnboarding && !updatingBookingPolicy && !togglingPause
        ? 'Onboarding Defaults'
        : !updatingOnboarding && (updatingBookingPolicy || togglingPause)
          ? 'Booking Safeguards'
          : 'Platform Settings';

    await this.recordAuditLog({
      actor,
      action: 'platform_settings_updated',
      targetType: 'platform',
      targetLabel,
      summary: `${summaryParts.join(' · ') || 'Saved platform settings'}.`,
      metadata,
    });
    return this.serializePlatformSettings(saved);
  }

  async listAuditLogs(
    filters: {
      action?: string;
      search?: string;
      dateRange?: string;
      page?: number;
      limit?: number;
    } = {},
  ) {
    const page = Math.max(1, Number(filters.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
    if (!this.auditLogRepository) {
      return {
        records: [],
        pagination: { page, limit, total: 0, pageCount: 1 },
      };
    }

    const qb = this.auditLogRepository
      .createQueryBuilder('log')
      .orderBy('log.createdAt', 'DESC')
      .addOrderBy('log.id', 'DESC');

    if (filters.action && filters.action !== 'all') {
      qb.andWhere('log.action = :action', { action: filters.action });
    }
    if (filters.dateRange && filters.dateRange !== 'all') {
      const now = new Date();
      let since: Date | null = null;
      if (filters.dateRange === 'today') {
        since = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      } else if (filters.dateRange === '7d') {
        since = new Date(now.getTime() - 7 * 86_400_000);
      } else if (filters.dateRange === '30d') {
        since = new Date(now.getTime() - 30 * 86_400_000);
      }
      if (since) {
        qb.andWhere('log.createdAt >= :since', { since });
      }
    }
    const q = filters.search?.trim();
    if (q) {
      qb.andWhere(
        '(log.actorName ILIKE :q OR log.actorEmail ILIKE :q OR log.targetLabel ILIKE :q OR log.targetPublicId ILIKE :q OR log.summary ILIKE :q)',
        { q: `%${q}%` },
      );
    }

    const total = await qb.getCount();
    const records = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getMany();

    return {
      records,
      pagination: {
        page,
        limit,
        total,
        pageCount: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async deleteAuditLog(id: number) {
    if (!this.auditLogRepository) {
      throw new NotFoundException('Audit log storage is not configured');
    }
    const existing = await this.auditLogRepository.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Audit log entry not found');
    }
    await this.auditLogRepository.delete(id);
    return { deleted: true as const, id };
  }

  async bulkDeleteAuditLogs(dto: BulkDeleteAuditLogsDto) {
    if (!this.auditLogRepository) {
      throw new NotFoundException('Audit log storage is not configured');
    }
    const uniqueIds = [...new Set(dto.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (uniqueIds.length === 0) {
      throw new BadRequestException('Select at least one audit log entry to delete');
    }
    const result = await this.auditLogRepository.delete({ id: In(uniqueIds) });
    return { deletedCount: Number(result?.affected ?? uniqueIds.length) };
  }

  async purgeAuditLogs(
    dto: PurgeAuditLogsDto,
    actor: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    if (!this.auditLogRepository) {
      throw new NotFoundException('Audit log storage is not configured');
    }
    const password = typeof dto.adminPassword === 'string' ? dto.adminPassword : '';
    if (!password.trim()) {
      throw new BadRequestException('Enter your Super Admin password to confirm');
    }
    const adminUser = await this.userRepository.findOne({
      where: { id: actor.id },
      select: { id: true, email: true, password: true, isActive: true, role: true },
    });
    if (!adminUser || !adminUser.password || adminUser.isActive === false) {
      throw new BadRequestException('Unable to verify your Super Admin credentials');
    }
    const matched = await bcrypt.compare(password, adminUser.password);
    if (!matched) {
      throw new BadRequestException('Incorrect Super Admin password. Verification failed.');
    }

    const days = Number(dto.olderThanDays);
    let deletedCount = 0;
    if (days === 0) {
      const result = await this.auditLogRepository.delete({});
      deletedCount = Number(result?.affected ?? 0);
    } else {
      const cutoff = new Date(Date.now() - days * 86_400_000);
      const result = await this.auditLogRepository.delete({
        createdAt: LessThan(cutoff),
      });
      deletedCount = Number(result?.affected ?? 0);
    }

    await this.recordAuditLog({
      actor,
      action: 'audit_logs_purged',
      targetType: 'platform',
      targetLabel: 'Admin Audit Log',
      summary:
        days === 0
          ? `Cleared ${deletedCount} audit log ${deletedCount === 1 ? 'entry' : 'entries'} from the platform audit log.`
          : `Pruned ${deletedCount} audit log ${deletedCount === 1 ? 'entry' : 'entries'} older than ${days} days.`,
      metadata: {
        olderThanDays: days,
        deletedCount,
      },
    });

    return { deletedCount };
  }

  private async countActiveSuperAdmins(): Promise<number> {
    if (typeof this.userRepository.createQueryBuilder === 'function') {
      const count = await this.userRepository
        .createQueryBuilder('u')
        .where("LOWER(u.role) IN ('super_admin', 'admin')")
        .andWhere('u.isActive = true')
        .getCount();
      return count;
    }
    const users = await this.userRepository.find();
    return users.filter(
      (user) =>
        normalizeUserRole(user.role) === 'super_admin' && user.isActive !== false,
    ).length;
  }

  private async checkSystemHealth() {
    let dbOk = true;
    let dbLatencyMs: number | null = null;
    if (this.dataSource && typeof this.dataSource.query === 'function') {
      const started = Date.now();
      try {
        await this.dataSource.query('SELECT 1');
        dbLatencyMs = Date.now() - started;
      } catch {
        dbOk = false;
      }
    }
    const cloudinaryConfigured = Boolean(getCloudinaryConfig());
    const mailStatus = this.mailService?.getDeliveryStatus() ?? {
      configured: Boolean(
        process.env.SMTP_URL || process.env.SMTP_HOST || process.env.EMAIL_USER || process.env.MAIL_USER,
      ),
      mode: 'console_preview' as const,
      host: null,
      port: null,
      from: 'Gather Events <no-reply@gather.local>',
      reminderSchedulerEnabled: false,
    };
    const emailConfigured = mailStatus.configured;
    const syncEnv = process.env.TYPEORM_SYNCHRONIZE;
    const isProd = process.env.NODE_ENV === 'production';
    const synchronizeEnabled =
      syncEnv !== undefined ? syncEnv.toLowerCase() === 'true' : !isProd;

    return {
      database: { ok: dbOk, latencyMs: dbLatencyMs },
      cloudinaryConfigured,
      emailConfigured,
      mail: mailStatus,
      synchronizeEnabled,
      environment: process.env.NODE_ENV || 'development',
    };
  }

  async sendPlatformTestEmail(
    targetEmail: string | undefined,
    actor: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    const recipient = String(targetEmail || actor.email || '').trim();
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      throw new BadRequestException('Please provide a valid recipient email address.');
    }
    if (!this.mailService) {
      throw new BadRequestException('Mail service is unavailable.');
    }
    const result = await this.mailService.sendTestEmail(recipient);
    await this.recordAuditLog({
      actor,
      action: 'platform_mail_test',
      targetType: 'platform',
      targetLabel: recipient,
      summary: result.sent
        ? `Sent live SMTP test email to ${recipient}.`
        : `Triggered mail test preview to ${recipient} (SMTP not configured).`,
    });
    return {
      success: true,
      recipient,
      sent: result.sent,
      mode: result.mode,
      message: result.sent
        ? `Test email delivered to ${recipient} via SMTP.`
        : `SMTP is not configured yet — preview logged on the backend server for ${recipient}.`,
    };
  }

  private isEventAwaitingPublishApproval(event: EventEntity): boolean {
    if (!event.organizer) return false;
    if (normalizeUserRole(event.organizer.role) !== 'organizer') return false;
    return !normalizeOrganizerPermissions(event.organizer.permissions).canPublishEvents;
  }

  async getPlatformOverview() {
    const [
      accountCounts,
      events,
      passCount,
      registrationCount,
      revenueRow,
      totalScans,
      deletedEvents,
      deletedPasses,
      deletedRegistrations,
      deletedScans,
      systemHealth,
      settings,
      auditLogCount,
      pendingQuotaRequests,
    ] = await Promise.all([
      this.getAccountRoleCounts(),
      this.eventRepository.find({
        relations: { passes: true, timeSlots: true, organizer: true } as any,
        order: { createdAt: 'DESC' },
      }),
      this.passRepository.count(),
      this.registrationRepository.count(),
      this.registrationRepository
        .createQueryBuilder('registration')
        .select('SUM(registration.amount)', 'totalRevenue')
        .where('registration.status = :status', { status: 'confirmed' })
        .getRawOne(),
      this.qrScanHistoryRepository.count(),
      this.eventRepository.count({
        withDeleted: true,
        where: { deletedAt: Not(IsNull()) },
      }),
      this.passRepository.count({
        withDeleted: true,
        where: { deletedAt: Not(IsNull()) },
      }),
      this.registrationRepository.count({
        withDeleted: true,
        where: { deletedAt: Not(IsNull()) },
      }),
      this.qrScanHistoryRepository.count({
        withDeleted: true,
        where: { deletedAt: Not(IsNull()) },
      }),
      this.checkSystemHealth(),
      this.getPlatformSettings(),
      this.auditLogRepository ? this.auditLogRepository.count() : Promise.resolve(0),
      this.quotaRequestRepository
        ? this.quotaRequestRepository.find({
            where: { status: 'pending' },
            relations: { organizer: true } as any,
            order: { createdAt: 'DESC' },
          })
        : Promise.resolve([] as QuotaRequest[]),
    ]);

    const now = new Date();
    const eventWithStates = events.map((event) => ({
      event,
      state: resolveEventState(event, now),
    }));
    const resolvedStates = eventWithStates.map((entry) => entry.state);

    const allPendingDrafts = eventWithStates.filter(
      ({ event, state }) =>
        state.bookingState === 'draft'
        && state.eventPhase !== 'ended'
        && this.isEventAwaitingPublishApproval(event),
    );
    const pendingDraftsCount = allPendingDrafts.length;
    const pendingDrafts = allPendingDrafts.slice(0, 3).map(({ event }) => ({
      id: event.id,
      publicId: event.publicId ?? null,
      name: event.name,
      location: event.location ?? null,
      startDate: event.startDate,
      endDate: event.endDate,
      organizerId: event.organizerId ?? null,
      organizerName: event.organizer
        ? [event.organizer.firstName, event.organizer.lastName].filter(Boolean).join(' ').trim()
          || event.organizer.email
        : 'Platform',
      organizerPublicId: event.organizer?.publicId ?? null,
      createdAt: event.createdAt,
    }));

    const pendingQuotaRequestsCount = pendingQuotaRequests.length;
    const recentQuotaRequests = pendingQuotaRequests.slice(0, 3).map((req) =>
      this.serializeQuotaRequest(req),
    );
    const totalPendingApprovals = pendingDraftsCount + pendingQuotaRequestsCount;

    const actionableTrashTotal = deletedEvents + deletedPasses + deletedRegistrations;

    return {
      accounts: accountCounts,
      events: {
        total: events.length,
        active: resolvedStates.filter((s) => s.bookingState === 'active').length,
        upcoming: resolvedStates.filter((s) => s.bookingState === 'upcoming').length,
        closed: resolvedStates.filter(
          (s) => s.bookingState === 'closed' || s.bookingState === 'sold_out',
        ).length,
        draft: resolvedStates.filter((s) => s.bookingState === 'draft').length,
        ended: resolvedStates.filter((s) => s.bookingState === 'ended').length,
      },
      pendingDrafts,
      recentQuotaRequests,
      approvalsSummary: {
        pendingDraftsCount,
        pendingQuotaRequestsCount,
        totalPendingApprovals,
      },
      systemHealth,
      settings,
      auditLogCount,
      database: {
        passes: passCount,
        registrations: registrationCount,
        confirmedRevenue: Number(revenueRow?.totalRevenue ?? 0),
        qrScans: totalScans,
        trash: {
          events: deletedEvents,
          passes: deletedPasses,
          registrations: deletedRegistrations,
          scans: deletedScans,
          total: actionableTrashTotal,
        },
      },
    };
  }

  private async getAccountRoleCounts() {
    if (typeof this.userRepository.createQueryBuilder === 'function') {
      const rows = await this.userRepository
        .createQueryBuilder('u')
        .select('LOWER(u.role)', 'role')
        .addSelect('COUNT(*)', 'count')
        .addSelect('SUM(CASE WHEN u.isActive = false THEN 1 ELSE 0 END)', 'suspended')
        .groupBy('LOWER(u.role)')
        .getRawMany();

      let total = 0;
      let visitors = 0;
      let gateStaff = 0;
      let organizers = 0;
      let superAdmins = 0;
      let suspended = 0;

      for (const row of rows) {
        const count = Number(row.count ?? 0);
        const role = normalizeUserRole(row.role);
        total += count;
        suspended += Number(row.suspended ?? 0);
        if (role === 'user') visitors += count;
        else if (role === 'gate_staff') gateStaff += count;
        else if (role === 'organizer') organizers += count;
        else if (role === 'super_admin') superAdmins += count;
      }

      return { total, visitors, gateStaff, organizers, superAdmins, suspended };
    }

    const users = await this.userRepository.find();
    return {
      total: users.length,
      visitors: users.filter((u) => normalizeUserRole(u.role) === 'user').length,
      gateStaff: users.filter((u) => normalizeUserRole(u.role) === 'gate_staff').length,
      organizers: users.filter((u) => normalizeUserRole(u.role) === 'organizer').length,
      superAdmins: users.filter((u) => normalizeUserRole(u.role) === 'super_admin').length,
      suspended: users.filter((u) => u.isActive === false).length,
    };
  }

  async listOrganizers() {
    const now = new Date();
    const hasQb =
      typeof this.eventRepository.createQueryBuilder === 'function' &&
      typeof this.registrationRepository.createQueryBuilder === 'function';

    const organizersOnly = (
      await this.userRepository.find({ order: { createdAt: 'DESC' } })
    ).filter((user) => normalizeUserRole(user.role) === 'organizer');

    const eventCountByOrganizer = new Map<
      number,
      { total: number; active: number; draft: number }
    >();
    const regStatsByOrganizer = new Map<number, { registrations: number; revenue: number }>();
    const gateStaffCountByOrganizer = new Map<number, number>();

    if (hasQb) {
      const [eventAgg, regAgg, staffAgg] = await Promise.all([
        this.eventRepository
          .createQueryBuilder('e')
          .select('e.organizerId', 'organizerId')
          .addSelect('COUNT(*)', 'total')
          .addSelect(
            'SUM(CASE WHEN e.endDate > :now AND e.isPublished = true THEN 1 ELSE 0 END)',
            'active',
          )
          .addSelect(
            'SUM(CASE WHEN e.endDate > :now AND e.isPublished = false THEN 1 ELSE 0 END)',
            'draft',
          )
          .where('e.organizerId IS NOT NULL')
          .setParameter('now', now)
          .groupBy('e.organizerId')
          .getRawMany(),
        this.registrationRepository
          .createQueryBuilder('r')
          .innerJoin('r.event', 'e')
          .select('e.organizerId', 'organizerId')
          .addSelect('COUNT(r.id)', 'registrations')
          .addSelect(
            "COALESCE(SUM(CASE WHEN r.status = 'confirmed' THEN r.amount ELSE 0 END), 0)",
            'revenue',
          )
          .where('e.organizerId IS NOT NULL')
          .groupBy('e.organizerId')
          .getRawMany(),
        typeof this.userRepository.createQueryBuilder === 'function'
          ? this.userRepository
              .createQueryBuilder('u')
              .select('u.managedByAdminId', 'organizerId')
              .addSelect('COUNT(*)', 'count')
              .where("LOWER(u.role) = 'gate_staff'")
              .andWhere('u.managedByAdminId IS NOT NULL')
              .groupBy('u.managedByAdminId')
              .getRawMany()
          : Promise.resolve([]),
      ]);

      for (const row of eventAgg) {
        const oid = Number(row.organizerId);
        if (oid) {
          eventCountByOrganizer.set(oid, {
            total: Number(row.total ?? 0),
            active: Number(row.active ?? 0),
            draft: Number(row.draft ?? 0),
          });
        }
      }
      for (const row of regAgg) {
        const oid = Number(row.organizerId);
        if (oid) {
          regStatsByOrganizer.set(oid, {
            registrations: Number(row.registrations ?? 0),
            revenue: Number(row.revenue ?? 0),
          });
        }
      }
      for (const row of staffAgg) {
        const oid = Number(row.organizerId);
        if (oid) {
          gateStaffCountByOrganizer.set(oid, Number(row.count ?? 0));
        }
      }
    } else {
      const events = await this.eventRepository.find();
      for (const event of events) {
        if (!event.organizerId) continue;
        const bucket = eventCountByOrganizer.get(event.organizerId) ?? {
          total: 0,
          active: 0,
          draft: 0,
        };
        bucket.total += 1;
        const end = new Date(event.endDate);
        if (!Number.isNaN(end.getTime()) && end > now) {
          if (event.isPublished === false) {
            bucket.draft += 1;
          } else {
            bucket.active += 1;
          }
        }
        eventCountByOrganizer.set(event.organizerId, bucket);
      }
    }

    const gateStaffStatsByOrganizer = new Map<
      number,
      { total: number; active: number; suspendedWithOrganizer: number }
    >();
    const allUsersForStaff = await this.userRepository.find();
    for (const candidate of allUsersForStaff) {
      if (normalizeUserRole(candidate.role) !== 'gate_staff' || !candidate.managedByAdminId) {
        continue;
      }
      const oid = Number(candidate.managedByAdminId);
      const bucket = gateStaffStatsByOrganizer.get(oid) ?? {
        total: 0,
        active: 0,
        suspendedWithOrganizer: 0,
      };
      bucket.total += 1;
      if (candidate.isActive !== false) {
        bucket.active += 1;
      } else if (candidate.permissions?.suspendedWithOrganizer === true) {
        bucket.suspendedWithOrganizer += 1;
      }
      gateStaffStatsByOrganizer.set(oid, bucket);
    }

    return organizersOnly.map((user) => {
      const counts = eventCountByOrganizer.get(user.id) ?? { total: 0, active: 0, draft: 0 };
      const regStats = regStatsByOrganizer.get(user.id) ?? { registrations: 0, revenue: 0 };
      const staffStats = gateStaffStatsByOrganizer.get(user.id) ?? {
        total: 0,
        active: 0,
        suspendedWithOrganizer: 0,
      };
      return this.sanitizeUser(user, {
        eventCount: counts.total,
        activeEventCount: counts.active,
        draftEventCount: counts.draft,
        registrationCount: regStats.registrations,
        confirmedRevenue: regStats.revenue,
        gateStaffCount: staffStats.total,
        activeGateStaffCount: staffStats.active,
        suspendedWithOrganizerCount: staffStats.suspendedWithOrganizer,
      });
    });
  }

  async createOrganizer(
    dto: CreateOrganizerDto,
    superAdminId: number,
    actor?: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    const email = dto.email.trim().toLowerCase();
    const phone = dto.phone.trim();

    const existingEmail = await this.userRepository.findOne({
      where: { email: ILike(email) },
    });
    if (existingEmail) {
      throw new ConflictException('An account with this email already exists');
    }

    const existingPhone = await this.userRepository.findOne({
      where: { phone },
    });
    if (existingPhone) {
      throw new ConflictException('An account with this phone number already exists');
    }

    const settings = await this.getOrCreateSettingsEntity();
    const baseDefaults = normalizeOrganizerPermissions(
      settings?.defaultOrganizerPermissions ?? DEFAULT_ORGANIZER_PERMISSIONS,
    );
    const hashedPassword = await bcrypt.hash(dto.password, 10);
    const permissions = normalizeOrganizerPermissions({
      ...baseDefaults,
      ...(dto.permissions ?? {}),
    });

    const organizer = this.userRepository.create({
      email,
      phone,
      password: hashedPassword,
      firstName: dto.firstName.trim(),
      lastName: dto.lastName.trim(),
      company: dto.company?.trim() || undefined,
      city: dto.city?.trim() || undefined,
      emailVerified: true,
      phoneVerified: true,
      role: 'organizer',
      isActive: true,
      permissions,
      managedByAdminId: superAdminId,
    });

    const saved = await this.userRepository.save(organizer);
    await this.recordAuditLog({
      actor,
      actorId: superAdminId,
      action: 'organizer_created',
      targetType: 'organizer',
      targetId: saved.id,
      targetPublicId: saved.publicId ?? null,
      targetLabel: `${saved.firstName ?? ''} ${saved.lastName ?? ''}`.trim() || saved.email,
      summary: `Created Event Organizer account for ${saved.email}.`,
    });
    return this.sanitizeUser(saved, {
      eventCount: 0,
      activeEventCount: 0,
      registrationCount: 0,
      confirmedRevenue: 0,
      gateStaffCount: 0,
    });
  }

  async updateOrganizerProfile(
    organizerId: number | string,
    dto: UpdateOrganizerProfileDto,
    actor: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    const user = await this.findUserByIdentifier(organizerId);
    if (!user) {
      throw new NotFoundException('Organizer account not found');
    }
    if (normalizeUserRole(user.role) !== 'organizer') {
      throw new BadRequestException('Only organizer profiles can be edited here');
    }

    if (dto.phone !== undefined) {
      const nextPhone = dto.phone.trim();
      if (nextPhone !== user.phone) {
        const duplicate = await this.userRepository.findOne({ where: { phone: nextPhone } });
        if (duplicate && duplicate.id !== user.id) {
          throw new ConflictException('Another account already uses this phone number');
        }
        user.phone = nextPhone;
      }
    }
    if (dto.firstName !== undefined) user.firstName = dto.firstName.trim();
    if (dto.lastName !== undefined) user.lastName = dto.lastName.trim();
    if (dto.company !== undefined) user.company = dto.company?.trim() || (null as any);
    if (dto.city !== undefined) user.city = dto.city?.trim() || (null as any);

    const saved = await this.userRepository.save(user);
    await this.recordAuditLog({
      actor,
      action: 'organizer_updated',
      targetType: 'organizer',
      targetId: saved.id,
      targetPublicId: saved.publicId ?? null,
      targetLabel: `${saved.firstName ?? ''} ${saved.lastName ?? ''}`.trim() || saved.email,
      summary: `Updated profile details for organizer ${saved.email}.`,
    });
    return this.sanitizeUser(saved);
  }

  private async findUserByIdentifier(
    idOrPublicId: number | string,
  ): Promise<User | null> {
    const parsed = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.user);
    return this.userRepository.findOne({
      where: parsed.id !== undefined ? { id: parsed.id } : { publicId: parsed.publicId! },
    });
  }

  async updateOrganizerPermissions(
    organizerId: number | string,
    dto: UpdateOrganizerPermissionsDto,
    actor?: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    const user = await this.findUserByIdentifier(organizerId);
    if (!user) {
      throw new NotFoundException('Organizer account not found');
    }

    const role = normalizeUserRole(user.role);
    if (role !== 'organizer') {
      throw new BadRequestException(
        'Feature permissions can only be configured for organizer accounts',
      );
    }

    const merged: Partial<OrganizerPermissions> = {
      ...normalizeOrganizerPermissions(user.permissions),
      ...dto,
    };
    user.permissions = normalizeOrganizerPermissions(merged);

    const saved = await this.userRepository.save(user);
    await this.recordAuditLog({
      actor,
      action: 'organizer_permissions_updated',
      targetType: 'organizer',
      targetId: saved.id,
      targetPublicId: saved.publicId ?? null,
      targetLabel: `${saved.firstName ?? ''} ${saved.lastName ?? ''}`.trim() || saved.email,
      summary: `Updated feature permissions for organizer ${saved.email}.`,
      metadata: saved.permissions as unknown as Record<string, unknown>,
    });
    await this.notificationsService?.notifyUser(saved.id, {
      type: 'permissions_updated',
      category: 'system',
      severity: 'info',
      title: 'Your organizer permissions were updated',
      message: 'Super Admin updated your feature access or event quota. Refresh to apply any new capabilities.',
      actionUrl: '/admin',
      actorName: actor?.email || 'Super Admin',
    });
    return this.sanitizeUser(saved);
  }

  async listUsers(filters: { role?: string; search?: string } = {}) {
    const users = await this.userRepository.find({ order: { createdAt: 'DESC' } });
    const userById = new Map(users.map((user) => [user.id, user]));

    const eventCountByUser = new Map<number, number>();
    const registrationCountByUser = new Map<number, number>();

    const hasQb =
      typeof this.eventRepository.createQueryBuilder === 'function' &&
      typeof this.registrationRepository.createQueryBuilder === 'function';

    if (hasQb) {
      const [eventAgg, regAgg] = await Promise.all([
        this.eventRepository
          .createQueryBuilder('e')
          .select('e.organizerId', 'userId')
          .addSelect('COUNT(*)', 'count')
          .where('e.organizerId IS NOT NULL')
          .groupBy('e.organizerId')
          .getRawMany(),
        this.registrationRepository
          .createQueryBuilder('r')
          .select('r.userId', 'userId')
          .addSelect('COUNT(*)', 'count')
          .where('r.userId IS NOT NULL')
          .groupBy('r.userId')
          .getRawMany(),
      ]);
      for (const row of eventAgg) {
        const uid = Number(row.userId);
        if (uid) eventCountByUser.set(uid, Number(row.count ?? 0));
      }
      for (const row of regAgg) {
        const uid = Number(row.userId);
        if (uid) registrationCountByUser.set(uid, Number(row.count ?? 0));
      }
    } else {
      const [events, registrations] = await Promise.all([
        this.eventRepository.find(),
        this.registrationRepository.find(),
      ]);
      for (const event of events) {
        if (event.organizerId) {
          eventCountByUser.set(
            event.organizerId,
            (eventCountByUser.get(event.organizerId) ?? 0) + 1,
          );
        }
      }
      for (const registration of registrations) {
        if (registration.userId) {
          registrationCountByUser.set(
            registration.userId,
            (registrationCountByUser.get(registration.userId) ?? 0) + 1,
          );
        }
      }
    }

    const roleFilter = filters.role?.trim().toLowerCase();
    const search = filters.search?.trim().toLowerCase();

    const staffStatsByOrganizer = new Map<
      number,
      { total: number; active: number; suspendedWithOrganizer: number }
    >();
    const restorableStaffCountByOrganizer = new Map<number, number>();
    for (const candidate of users) {
      const candidateRole = normalizeUserRole(candidate.role);
      if (candidateRole === 'gate_staff' && candidate.managedByAdminId) {
        const oid = Number(candidate.managedByAdminId);
        const bucket = staffStatsByOrganizer.get(oid) ?? {
          total: 0,
          active: 0,
          suspendedWithOrganizer: 0,
        };
        bucket.total += 1;
        if (candidate.isActive !== false) {
          bucket.active += 1;
        } else if (candidate.permissions?.suspendedWithOrganizer === true) {
          bucket.suspendedWithOrganizer += 1;
        }
        staffStatsByOrganizer.set(oid, bucket);
      } else if (
        candidateRole === 'user' &&
        candidate.isActive !== false &&
        candidate.roleHistory?.previousRole === 'gate_staff' &&
        candidate.roleHistory?.demotedWithOrganizerId
      ) {
        const oid = Number(candidate.roleHistory.demotedWithOrganizerId);
        restorableStaffCountByOrganizer.set(
          oid,
          (restorableStaffCountByOrganizer.get(oid) ?? 0) + 1,
        );
      }
    }

    return users
      .map((user) => {
        const normalized = normalizeUserRole(user.role);
        const manager =
          normalized === 'gate_staff' && user.managedByAdminId
            ? userById.get(user.managedByAdminId)
            : null;
        const managerName = manager
          ? [manager.firstName, manager.lastName].filter(Boolean).join(' ').trim() ||
            manager.email
          : null;
        const staffStats =
          normalized === 'organizer'
            ? staffStatsByOrganizer.get(user.id) ?? {
                total: 0,
                active: 0,
                suspendedWithOrganizer: 0,
              }
            : null;
        const hasPreviousOrganizerRole =
          normalized === 'user' &&
          user.roleHistory?.previousRole === 'organizer';
        return this.sanitizeUser(user, {
          eventCount: eventCountByUser.get(user.id) ?? 0,
          registrationCount: registrationCountByUser.get(user.id) ?? 0,
          managerName,
          managerPublicId: manager?.publicId ?? null,
          hasPreviousOrganizerRole,
          restorableGateStaffCount: hasPreviousOrganizerRole
            ? (restorableStaffCountByOrganizer.get(user.id) ?? 0)
            : 0,
          previousRole: user.roleHistory?.previousRole ?? null,
          ...(staffStats
            ? {
                gateStaffCount: staffStats.total,
                activeGateStaffCount: staffStats.active,
                suspendedWithOrganizerCount: staffStats.suspendedWithOrganizer,
              }
            : {}),
        });
      })
      .filter((user) => {
        if (roleFilter && roleFilter !== 'all' && user.role !== roleFilter) {
          return false;
        }
        if (search) {
          const haystack = `${user.publicId ?? ''} ${user.name} ${user.email} ${user.phone ?? ''} ${user.company ?? ''} ${user.city ?? ''} ${user.managerName ?? ''}`.toLowerCase();
          return haystack.includes(search);
        }
        return true;
      });
  }

  async updateUserRole(
    targetUserId: number | string,
    dto: UpdateUserRoleDto,
    actorId: number,
    actor?: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    const user = await this.findUserByIdentifier(targetUserId);
    if (!user) {
      throw new NotFoundException('User account not found');
    }

    const currentRole: UserRole = normalizeUserRole(user.role) ?? 'user';
    const nextRole = dto.role;

    if (nextRole === 'gate_staff' && currentRole !== 'gate_staff') {
      throw new BadRequestException(
        'Gate Staff accounts must be created and managed directly by Event Organizers.',
      );
    }

    if (currentRole === 'gate_staff' && nextRole !== 'gate_staff') {
      throw new BadRequestException(
        'Gate Staff role changes are managed exclusively by their Event Organizer.',
      );
    }

    if (nextRole === 'super_admin' && currentRole !== 'super_admin') {
      throw new BadRequestException(
        'Only one Super Admin account is allowed on this platform.',
      );
    }

    if (user.id === actorId && nextRole !== 'super_admin') {
      throw new BadRequestException(
        'You cannot demote your own super admin account',
      );
    }

    if (currentRole === 'super_admin' && nextRole !== 'super_admin') {
      const superAdminCount = await this.countActiveSuperAdmins();
      if (superAdminCount <= 1) {
        throw new BadRequestException(
          'Cannot demote the last active super admin account',
        );
      }
      await this.verifySuperAdminPassword(actorId, dto.password);
    }

    const nowIso = new Date().toISOString();
    const priorHistory = user.roleHistory ?? null;
    const priorOrganizerPermissions =
      currentRole === 'organizer'
        ? normalizeOrganizerPermissions(user.permissions)
        : null;
    let restoredPreviousPermissions = false;

    user.role = nextRole;
    if (nextRole === 'organizer') {
      const settings = await this.getOrCreateSettingsEntity();
      const baseDefaults = normalizeOrganizerPermissions(
        settings?.defaultOrganizerPermissions ?? DEFAULT_ORGANIZER_PERMISSIONS,
      );
      if (
        dto.restorePreviousPermissions === true &&
        priorHistory?.previousRole === 'organizer' &&
        priorHistory?.previousPermissions
      ) {
        user.permissions = normalizeOrganizerPermissions(
          priorHistory.previousPermissions,
        );
        restoredPreviousPermissions = true;
      } else {
        user.permissions = normalizeOrganizerPermissions(
          dto.permissions ??
            (currentRole === 'organizer' ? user.permissions : baseDefaults),
        );
      }
      user.managedByAdminId = actorId;
      user.roleHistory = null;
    } else if (nextRole === 'gate_staff') {
      user.permissions = normalizeGateStaffPermissions(
        dto.permissions ?? user.permissions,
      );
    } else {
      if (currentRole === 'organizer') {
        user.roleHistory = {
          previousRole: 'organizer',
          previousPermissions: priorOrganizerPermissions,
          demotedByAdminId: actorId,
          demotedAt: nowIso,
          demotedReason: 'super_admin_demote',
        };
      }
      user.permissions = null;
      user.managedByAdminId = null;
    }

    const saved = await this.userRepository.save(user);

    // Cascade: when an organizer is demoted to a non-organizer role, demote all of their gate staff to Visitor (saving history so they can be restored if the organizer is later restored)
    let cascadedGateStaffCount = 0;
    const cascadedStaffEmails: string[] = [];
    if (currentRole === 'organizer' && nextRole !== 'organizer') {
      const managedStaff = await this.findManagedGateStaff(saved.id);
      for (const staff of managedStaff) {
        staff.roleHistory = {
          previousRole: 'gate_staff',
          previousPermissions: normalizeGateStaffPermissions(staff.permissions),
          previousManagedByAdminId: saved.id,
          demotedWithOrganizerId: saved.id,
          demotedByAdminId: actorId,
          demotedAt: nowIso,
          demotedReason: 'organizer_cascade',
        };
        staff.role = 'user';
        staff.permissions = null;
        staff.managedByAdminId = null;
        await this.userRepository.save(staff);
        cascadedGateStaffCount += 1;
        cascadedStaffEmails.push(staff.email);
      }
    }

    // Optional restore: when re-promoting a former organizer back to Organizer, restore eligible gate staff demoted with them
    let restoredGateStaffCount = 0;
    const restoredStaffEmails: string[] = [];
    if (
      currentRole === 'user' &&
      nextRole === 'organizer' &&
      dto.restorePreviousGateStaff === true
    ) {
      const [allUsers, ownedEvents] = await Promise.all([
        this.userRepository.find(),
        this.eventRepository.find({ where: { organizerId: saved.id } }),
      ]);
      const ownedEventIdSet = new Set(ownedEvents.map((evt) => evt.id));
      for (const candidate of allUsers) {
        if (
          normalizeUserRole(candidate.role) === 'user' &&
          candidate.isActive !== false &&
          candidate.roleHistory?.previousRole === 'gate_staff' &&
          Number(candidate.roleHistory?.demotedWithOrganizerId) === Number(saved.id)
        ) {
          const prevPerms = normalizeGateStaffPermissions(
            candidate.roleHistory.previousPermissions,
          );
          const filteredAssigned = prevPerms.assignedEventIds
            ? prevPerms.assignedEventIds.filter((eid) => ownedEventIdSet.has(eid))
            : null;
          candidate.role = 'gate_staff';
          candidate.managedByAdminId = saved.id;
          candidate.permissions = normalizeGateStaffPermissions({
            ...prevPerms,
            assignedEventIds:
              filteredAssigned && filteredAssigned.length > 0
                ? filteredAssigned
                : null,
            suspendedWithOrganizer: false,
          });
          candidate.roleHistory = null;
          await this.userRepository.save(candidate);
          restoredGateStaffCount += 1;
          restoredStaffEmails.push(candidate.email);
        }
      }
    }

    await this.recordAuditLog({
      actor,
      actorId,
      action: 'user_role_updated',
      targetType: 'user',
      targetId: saved.id,
      targetPublicId: saved.publicId ?? null,
      targetLabel: `${saved.firstName ?? ''} ${saved.lastName ?? ''}`.trim() || saved.email,
      summary:
        cascadedGateStaffCount > 0
          ? `Changed role for ${saved.email} from ${currentRole} to ${nextRole} and cascaded demotion to ${cascadedGateStaffCount} managed gate staff account${cascadedGateStaffCount === 1 ? '' : 's'}.`
          : restoredGateStaffCount > 0 || restoredPreviousPermissions
            ? `Restored ${saved.email} to Organizer${restoredPreviousPermissions ? ' with previous permissions' : ''}${restoredGateStaffCount > 0 ? ` and restored ${restoredGateStaffCount} former gate staff account${restoredGateStaffCount === 1 ? '' : 's'}` : ''}.`
            : `Changed role for ${saved.email} from ${currentRole} to ${nextRole}.`,
      metadata: {
        fromRole: currentRole,
        toRole: nextRole,
        cascadedGateStaffCount,
        restoredGateStaffCount,
        restoredPreviousPermissions,
        ...(cascadedStaffEmails.length > 0 ? { cascadedStaffEmails } : {}),
        ...(restoredStaffEmails.length > 0 ? { restoredStaffEmails } : {}),
      },
    });
    return {
      ...this.sanitizeUser(saved),
      cascadedGateStaffCount,
      restoredGateStaffCount,
      restoredPreviousPermissions,
    };
  }

  private async findManagedGateStaff(organizerId: number): Promise<User[]> {
    const allUsers = await this.userRepository.find();
    return allUsers.filter(
      (candidate) =>
        normalizeUserRole(candidate.role) === 'gate_staff' &&
        Number(candidate.managedByAdminId) === Number(organizerId),
    );
  }

  async updateUserStatus(
    targetUserId: number | string,
    isActive: boolean,
    actorId: number,
    password?: string,
    actor?: ActorContext & { firstName?: string | null; lastName?: string | null },
    reactivateGateStaff?: boolean,
  ) {
    const user = await this.findUserByIdentifier(targetUserId);
    if (!user) {
      throw new NotFoundException('User account not found');
    }

    if (user.id === actorId && !isActive) {
      throw new BadRequestException('You cannot suspend your own account');
    }

    const currentRole = normalizeUserRole(user.role);
    if (currentRole === 'super_admin' && !isActive && user.isActive !== false) {
      const superAdminCount = await this.countActiveSuperAdmins();
      if (superAdminCount <= 1) {
        throw new BadRequestException(
          'Cannot suspend the last active super admin account',
        );
      }
      await this.verifySuperAdminPassword(actorId, password);
    }

    // Prevent reactivating a gate_staff member while their managing organizer is suspended
    if (currentRole === 'gate_staff' && isActive && user.managedByAdminId) {
      const manager = await this.userRepository.findOne({
        where: { id: user.managedByAdminId },
      });
      if (manager && manager.isActive === false) {
        throw new BadRequestException(
          'Cannot reactivate this gate staff account while their managing organizer is suspended. Reactivate the organizer first.',
        );
      }
    }

    user.isActive = isActive;
    if (!isActive) {
      user.tokenVersion = (typeof user.tokenVersion === 'number' ? user.tokenVersion : 0) + 1;
    }
    if (currentRole === 'gate_staff' && user.permissions?.suspendedWithOrganizer) {
      const cleaned = normalizeGateStaffPermissions({
        ...user.permissions,
        suspendedWithOrganizer: false,
      });
      user.permissions = cleaned;
    }

    const saved = await this.userRepository.save(user);

    let cascadedGateStaffCount = 0;
    const cascadedStaffEmails: string[] = [];
    if (currentRole === 'organizer') {
      const managedStaff = await this.findManagedGateStaff(saved.id);
      if (!isActive) {
        // Cascade suspension to all currently active gate staff under this organizer
        for (const staff of managedStaff) {
          if (staff.isActive !== false) {
            staff.isActive = false;
            staff.tokenVersion =
              (typeof staff.tokenVersion === 'number' ? staff.tokenVersion : 0) + 1;
            staff.permissions = normalizeGateStaffPermissions({
              ...staff.permissions,
              suspendedWithOrganizer: true,
            });
            await this.userRepository.save(staff);
            cascadedGateStaffCount += 1;
            cascadedStaffEmails.push(staff.email);
          }
        }
      } else if (reactivateGateStaff === true) {
        // Reactivate ONLY staff that were automatically suspended with this organizer
        for (const staff of managedStaff) {
          if (staff.isActive === false && staff.permissions?.suspendedWithOrganizer === true) {
            staff.isActive = true;
            staff.permissions = normalizeGateStaffPermissions({
              ...staff.permissions,
              suspendedWithOrganizer: false,
            });
            await this.userRepository.save(staff);
            cascadedGateStaffCount += 1;
            cascadedStaffEmails.push(staff.email);
          }
        }
      }
    }

    await this.recordAuditLog({
      actor,
      actorId,
      action: isActive ? 'user_reactivated' : 'user_suspended',
      targetType: 'user',
      targetId: saved.id,
      targetPublicId: saved.publicId ?? null,
      targetLabel: `${saved.firstName ?? ''} ${saved.lastName ?? ''}`.trim() || saved.email,
      summary:
        cascadedGateStaffCount > 0
          ? `${isActive ? 'Reactivated' : 'Suspended'} account ${saved.email} (${currentRole}) and ${isActive ? 'reactivated' : 'suspended'} ${cascadedGateStaffCount} managed gate staff account${cascadedGateStaffCount === 1 ? '' : 's'}.`
          : `${isActive ? 'Reactivated' : 'Suspended'} account ${saved.email} (${currentRole}).`,
      metadata: {
        isActive,
        role: currentRole,
        cascadedGateStaffCount,
        ...(cascadedStaffEmails.length > 0 ? { cascadedStaffEmails } : {}),
      },
    });
    return {
      ...this.sanitizeUser(saved),
      cascadedGateStaffCount,
    };
  }

  async resetUserPassword(
    targetUserId: number | string,
    dto: AdminResetUserPasswordDto,
    actor: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    const user = await this.findUserByIdentifier(targetUserId);
    if (!user) {
      throw new NotFoundException('User account not found');
    }
    if (user.id === actor.id) {
      throw new BadRequestException(
        'Use your account password reset flow to change your own password',
      );
    }

    await this.verifySuperAdminPassword(actor.id, dto.adminPassword);

    user.password = await bcrypt.hash(dto.newPassword, 10);
    user.tokenVersion = (typeof user.tokenVersion === 'number' ? user.tokenVersion : 0) + 1;
    const saved = await this.userRepository.save(user);
    await this.recordAuditLog({
      actor,
      action: 'user_password_reset',
      targetType: 'user',
      targetId: saved.id,
      targetPublicId: saved.publicId ?? null,
      targetLabel: `${saved.firstName ?? ''} ${saved.lastName ?? ''}`.trim() || saved.email,
      summary: `Reset temporary password for ${saved.email}.`,
    });
    return { reset: true as const, userId: saved.id, publicId: saved.publicId ?? null };
  }

  private async validateAssignableEventsForActor(
    requestedEventIds: number[] | null | undefined,
    actor: ActorContext,
  ): Promise<number[] | null> {
    const cleaned = normalizeAssignedEventIds(requestedEventIds);
    if (!cleaned || cleaned.length === 0) return null;

    const events = await this.eventRepository.find({
      where: { id: In(cleaned) },
    });
    if (events.length !== cleaned.length) {
      throw new BadRequestException('One or more assigned events could not be found');
    }

    if (normalizeUserRole(actor.role) === 'organizer') {
      const foreign = events.find(
        (event) => Number(event.organizerId) !== Number(actor.id),
      );
      if (foreign) {
        throw new ForbiddenException(
          'You can only assign gate staff to events you organize',
        );
      }
    }

    return cleaned;
  }

  async listGateStaff(actor: ActorContext) {
    const isOrganizer = normalizeUserRole(actor.role) === 'organizer';
    const [allUsers, allEvents, allScans] = await Promise.all([
      this.userRepository.find({ order: { createdAt: 'DESC' } }),
      this.eventRepository.find(),
      this.qrScanHistoryRepository.find(),
    ]);

    const userById = new Map(allUsers.map((user) => [user.id, user]));
    const eventById = new Map(allEvents.map((event) => [event.id, event]));
    const scanCountByStaff = new Map<number, number>();
    for (const scan of allScans) {
      if (scan.scannedByAdminId) {
        scanCountByStaff.set(
          scan.scannedByAdminId,
          (scanCountByStaff.get(scan.scannedByAdminId) ?? 0) + 1,
        );
      }
    }

    return allUsers
      .filter((user) => {
        if (normalizeUserRole(user.role) !== 'gate_staff') return false;
        if (isOrganizer && Number(user.managedByAdminId) !== Number(actor.id)) {
          return false;
        }
        return true;
      })
      .map((staff) => {
        const effective = normalizeGateStaffPermissions(staff.permissions);
        const manager = staff.managedByAdminId
          ? userById.get(staff.managedByAdminId)
          : null;
        const managerName = manager
          ? [manager.firstName, manager.lastName].filter(Boolean).join(' ').trim() ||
            manager.email
          : null;
        const assignedEvents = (effective.assignedEventIds ?? [])
          .map((eventId) => eventById.get(eventId))
          .filter((event): event is EventEntity => Boolean(event))
          .map((event) => ({
            id: event.id,
            publicId: event.publicId ?? null,
            name: event.name,
          }));

        return {
          ...this.sanitizeUser(staff, {
            isPreviousOrganizer:
              staff.roleHistory?.previousRole === 'organizer' &&
              Number(staff.roleHistory?.transferredToOrganizerId) === Number(actor.id),
          }),
          managerName,
          managerEmail: manager?.email ?? null,
          managerPublicId: manager?.publicId ?? null,
          assignedEventIds: effective.assignedEventIds ?? [],
          assignedEvents,
          scanCount: scanCountByStaff.get(staff.id) ?? 0,
        };
      });
  }

  async listFormerGateTeam(actor: ActorContext) {
    if (normalizeUserRole(actor.role) !== 'organizer') {
      return { previousOrganizer: null, formerGateStaff: [] };
    }

    const allUsers = await this.userRepository.find({ order: { updatedAt: 'DESC' } });
    let previousOrganizer: Record<string, any> | null = null;
    const formerGateStaff: Array<Record<string, any>> = [];

    for (const candidate of allUsers) {
      if (candidate.id === actor.id) continue;
      const role = normalizeUserRole(candidate.role) ?? 'user';
      const history = candidate.roleHistory;
      if (!history) continue;

      // Previous organizer who transferred ownership to this organizer (whether Visitor or Gate Staff)
      if (
        history.previousRole === 'organizer' &&
        Number(history.transferredToOrganizerId) === Number(actor.id) &&
        (role === 'user' || (role === 'gate_staff' && Number(candidate.managedByAdminId) === Number(actor.id)))
      ) {
        previousOrganizer = {
          ...this.sanitizeUser(candidate, { isPreviousOrganizer: true }),
          transferredAt: history.transferredAt ?? null,
          demotedReason: history.demotedReason ?? 'ownership_transfer',
        };
        continue;
      }

      // Former gate staff demoted by this organizer (now a Visitor)
      if (
        role === 'user' &&
        history.previousRole === 'gate_staff' &&
        Number(history.previousManagedByAdminId) === Number(actor.id)
      ) {
        formerGateStaff.push({
          ...this.sanitizeUser(candidate, { previousRole: 'gate_staff' }),
          demotedAt: history.demotedAt ?? null,
          demotedReason: history.demotedReason ?? 'organizer_demote',
        });
      }
    }

    return { previousOrganizer, formerGateStaff };
  }

  async createGateStaff(dto: CreateGateStaffDto, actor: ActorContext) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const normalizedPhone = dto.phone.trim();

    const existing = await this.userRepository.findOne({
      where: [{ email: ILike(normalizedEmail) }, { phone: normalizedPhone }],
    });
    if (existing) {
      throw new ConflictException(
        'An account with this email address or phone number already exists',
      );
    }

    const assignedEventIds = await this.validateAssignableEventsForActor(
      dto.assignedEventIds,
      actor,
    );

    const hashedPassword = await bcrypt.hash(dto.password, 10);
    const permissions = normalizeGateStaffPermissions({
      canScanQr: true,
      canViewScanHistory: dto.canViewScanHistory ?? true,
      assignedEventIds,
    });

    const staff = this.userRepository.create({
      email: normalizedEmail,
      phone: normalizedPhone,
      password: hashedPassword,
      firstName: dto.firstName.trim(),
      lastName: dto.lastName.trim(),
      role: 'gate_staff',
      isActive: true,
      permissions,
      managedByAdminId: actor.id,
    });

    const saved = await this.userRepository.save(staff);
    return {
      ...this.sanitizeUser(saved),
      assignedEventIds: assignedEventIds ?? [],
      scanCount: 0,
    };
  }

  async updateGateStaff(
    staffIdOrPublicId: number | string,
    dto: UpdateGateStaffDto,
    actor: ActorContext,
  ) {
    const staff = await this.findUserByIdentifier(staffIdOrPublicId);
    if (!staff || normalizeUserRole(staff.role) !== 'gate_staff') {
      throw new NotFoundException('Gate staff account not found');
    }

    if (
      normalizeUserRole(actor.role) === 'organizer' &&
      Number(staff.managedByAdminId) !== Number(actor.id)
    ) {
      throw new ForbiddenException(
        'You can only manage gate staff accounts created under your organizer account',
      );
    }

    const current = normalizeGateStaffPermissions(staff.permissions);
    const nextAssignedEventIds =
      dto.assignedEventIds !== undefined
        ? await this.validateAssignableEventsForActor(dto.assignedEventIds, actor)
        : current.assignedEventIds;

    staff.permissions = normalizeGateStaffPermissions({
      ...current,
      ...(dto.canScanQr !== undefined ? { canScanQr: dto.canScanQr } : {}),
      ...(dto.canViewScanHistory !== undefined
        ? { canViewScanHistory: dto.canViewScanHistory }
        : {}),
      assignedEventIds: nextAssignedEventIds,
    });

    if (dto.isActive !== undefined) {
      staff.isActive = dto.isActive;
      if (staff.permissions?.suspendedWithOrganizer) {
        staff.permissions = normalizeGateStaffPermissions({
          ...staff.permissions,
          suspendedWithOrganizer: false,
        });
      }
    }

    const saved = await this.userRepository.save(staff);
    return {
      ...this.sanitizeUser(saved),
      assignedEventIds: nextAssignedEventIds ?? [],
    };
  }

  async demoteGateStaff(
    staffIdOrPublicId: number | string,
    actor: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    if (normalizeUserRole(actor.role) !== 'organizer') {
      throw new ForbiddenException('Only an Event Organizer can demote their gate staff');
    }

    const staff = await this.findUserByIdentifier(staffIdOrPublicId);
    if (!staff || normalizeUserRole(staff.role) !== 'gate_staff') {
      throw new NotFoundException('Gate staff account not found');
    }
    if (Number(staff.managedByAdminId) !== Number(actor.id)) {
      throw new ForbiddenException(
        'You can only manage gate staff accounts created under your organizer account',
      );
    }

    const nowIso = new Date().toISOString();
    const wasPreviousOrganizer =
      staff.roleHistory?.previousRole === 'organizer' &&
      Number(staff.roleHistory?.transferredToOrganizerId) === Number(actor.id);

    staff.roleHistory = wasPreviousOrganizer
      ? {
          ...staff.roleHistory,
          previousPermissions: staff.roleHistory?.previousPermissions ?? null,
          previousManagedByAdminId: actor.id,
          demotedByAdminId: actor.id,
          demotedAt: nowIso,
        }
      : {
          previousRole: 'gate_staff',
          previousPermissions: normalizeGateStaffPermissions(staff.permissions),
          previousManagedByAdminId: actor.id,
          demotedByAdminId: actor.id,
          demotedAt: nowIso,
          demotedReason: 'organizer_demote',
        };
    staff.role = 'user';
    staff.permissions = null;
    staff.managedByAdminId = null;

    const saved = await this.userRepository.save(staff);
    await this.recordAuditLog({
      actor,
      actorId: actor.id,
      action: 'gate_staff_demoted',
      targetType: 'user',
      targetId: saved.id,
      targetPublicId: saved.publicId ?? null,
      targetLabel: `${saved.firstName ?? ''} ${saved.lastName ?? ''}`.trim() || saved.email,
      summary: `Organizer ${actor.email} demoted gate staff ${saved.email} to regular Visitor.`,
    });
    return this.sanitizeUser(saved);
  }

  async restoreGateStaff(
    userIdOrPublicId: number | string,
    actor: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    if (normalizeUserRole(actor.role) !== 'organizer') {
      throw new ForbiddenException('Only an Event Organizer can restore former gate staff');
    }

    const target = await this.findUserByIdentifier(userIdOrPublicId);
    if (!target) {
      throw new NotFoundException('Account not found');
    }
    if (normalizeUserRole(target.role) !== 'user') {
      throw new BadRequestException('Only regular Visitor accounts can be restored to Gate Staff');
    }
    if (target.isActive === false) {
      throw new BadRequestException('Cannot restore a suspended account to Gate Staff');
    }

    const history = target.roleHistory;
    const isOwnFormerStaff =
      history?.previousRole === 'gate_staff' &&
      Number(history?.previousManagedByAdminId) === Number(actor.id);
    const isPreviousOrganizer =
      history?.previousRole === 'organizer' &&
      Number(history?.transferredToOrganizerId) === Number(actor.id);

    if (!isOwnFormerStaff && !isPreviousOrganizer) {
      throw new ForbiddenException(
        'You can only promote back former gate staff or the previous organizer associated with your account',
      );
    }

    const ownedEvents = await this.eventRepository.find({
      where: { organizerId: actor.id },
    });
    const ownedEventIds = new Set(ownedEvents.map((evt) => evt.id));
    const prevPerms =
      isOwnFormerStaff && history?.previousPermissions
        ? normalizeGateStaffPermissions(history.previousPermissions)
        : normalizeGateStaffPermissions({ canScanQr: true, canViewScanHistory: true });
    const validAssigned = prevPerms.assignedEventIds
      ? prevPerms.assignedEventIds.filter((eid) => ownedEventIds.has(eid))
      : null;

    target.role = 'gate_staff';
    target.managedByAdminId = actor.id;
    target.permissions = normalizeGateStaffPermissions({
      canScanQr: prevPerms.canScanQr,
      canViewScanHistory: prevPerms.canViewScanHistory,
      assignedEventIds: validAssigned && validAssigned.length > 0 ? validAssigned : null,
      suspendedWithOrganizer: false,
    });
    // Preserve previous-organizer marker if they were the previous organizer so ownership can still be transferred back
    target.roleHistory = isPreviousOrganizer ? history : null;

    const saved = await this.userRepository.save(target);
    await this.recordAuditLog({
      actor,
      actorId: actor.id,
      action: 'gate_staff_restored',
      targetType: 'user',
      targetId: saved.id,
      targetPublicId: saved.publicId ?? null,
      targetLabel: `${saved.firstName ?? ''} ${saved.lastName ?? ''}`.trim() || saved.email,
      summary: `Organizer ${actor.email} promoted ${saved.email} back to Gate Staff.`,
    });
    return {
      ...this.sanitizeUser(saved),
      assignedEventIds: saved.permissions?.assignedEventIds ?? [],
    };
  }

  async resetGateStaffPassword(
    staffIdOrPublicId: number | string,
    dto: ResetGateStaffPasswordDto,
    actor: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    if (normalizeUserRole(actor.role) !== 'organizer') {
      throw new ForbiddenException('Only an Event Organizer can reset their gate staff passwords');
    }

    const organizer = await this.userRepository.findOne({
      where: { id: actor.id },
      select: { id: true, email: true, password: true, isActive: true, role: true },
    });
    if (
      !organizer ||
      normalizeUserRole(organizer.role) !== 'organizer' ||
      organizer.isActive === false
    ) {
      throw new ForbiddenException('Your organizer account is not active');
    }

    const matched = Boolean(
      organizer.password &&
        (await bcrypt.compare(dto.organizerPassword, organizer.password)),
    );
    if (!matched) {
      throw new BadRequestException(
        'Incorrect organizer password. Password reset was cancelled.',
      );
    }

    const staff = await this.findUserByIdentifier(staffIdOrPublicId);
    if (!staff || normalizeUserRole(staff.role) !== 'gate_staff') {
      throw new NotFoundException('Gate staff account not found');
    }
    if (Number(staff.managedByAdminId) !== Number(organizer.id)) {
      throw new ForbiddenException(
        'You can only reset passwords for gate staff under your organizer account',
      );
    }

    staff.password = await bcrypt.hash(dto.newPassword, 10);
    staff.tokenVersion = (typeof staff.tokenVersion === 'number' ? staff.tokenVersion : 0) + 1;
    const saved = await this.userRepository.save(staff);
    await this.recordAuditLog({
      actor,
      actorId: organizer.id,
      action: 'gate_staff_password_reset',
      targetType: 'user',
      targetId: saved.id,
      targetPublicId: saved.publicId ?? null,
      targetLabel: `${saved.firstName ?? ''} ${saved.lastName ?? ''}`.trim() || saved.email,
      summary: `Organizer ${organizer.email} reset temporary password for gate staff ${saved.email}.`,
    });
    return { reset: true as const, userId: saved.id, publicId: saved.publicId ?? null };
  }

  async transferOrganizership(
    staffIdOrPublicId: number | string,
    dto: TransferOwnershipDto,
    actor: ActorContext & { firstName?: string | null; lastName?: string | null },
  ) {
    if (normalizeUserRole(actor.role) !== 'organizer') {
      throw new ForbiddenException(
        'Only an Event Organizer can transfer organizership to their gate staff or previous organizer',
      );
    }

    const password = typeof dto.password === 'string' ? dto.password : '';
    if (!password.trim()) {
      throw new BadRequestException(
        'Please enter your account password to confirm ownership transfer',
      );
    }

    const currentOrganizer = await this.userRepository.findOne({
      where: { id: actor.id },
      select: {
        id: true,
        publicId: true,
        email: true,
        phone: true,
        firstName: true,
        lastName: true,
        password: true,
        role: true,
        isActive: true,
        permissions: true,
        roleHistory: true,
        managedByAdminId: true,
      },
    });
    if (
      !currentOrganizer ||
      normalizeUserRole(currentOrganizer.role) !== 'organizer' ||
      currentOrganizer.isActive === false
    ) {
      throw new ForbiddenException('Your organizer account is not active');
    }

    const passwordMatched = Boolean(
      currentOrganizer.password &&
        (await bcrypt.compare(password, currentOrganizer.password)),
    );
    if (!passwordMatched) {
      throw new BadRequestException(
        'Incorrect account password. Ownership transfer was cancelled.',
      );
    }

    const target = await this.findUserByIdentifier(staffIdOrPublicId);
    if (!target || target.id === currentOrganizer.id) {
      throw new NotFoundException('Eligible recipient account not found');
    }

    const targetRole = normalizeUserRole(target.role) ?? 'user';
    const isManagedGateStaff =
      targetRole === 'gate_staff' &&
      Number(target.managedByAdminId) === Number(currentOrganizer.id);
    const isPreviousOrganizerVisitor =
      targetRole === 'user' &&
      target.roleHistory?.previousRole === 'organizer' &&
      Number(target.roleHistory?.transferredToOrganizerId) === Number(currentOrganizer.id);

    if (!isManagedGateStaff && !isPreviousOrganizerVisitor) {
      throw new ForbiddenException(
        'You can only transfer organizership to your own gate staff or back to the previous organizer who transferred it to you',
      );
    }
    if (target.isActive === false) {
      throw new BadRequestException(
        'Cannot transfer organizership to a suspended account. Reactivate them first.',
      );
    }

    const keepSelfAsGateStaff = Boolean(dto.keepSelfAsGateStaff);
    const inheritedPermissions = normalizeOrganizerPermissions(
      currentOrganizer.permissions,
    );
    const nowIso = new Date().toISOString();

    const executeTransfer = async (
      userRepo: Repository<User>,
      eventRepo: Repository<EventEntity>,
    ) => {
      // 1. Promote target to organizer inheriting permissions & clearing their prior history
      target.role = 'organizer';
      target.isActive = true;
      target.permissions = inheritedPermissions;
      target.managedByAdminId = currentOrganizer.managedByAdminId ?? null;
      target.roleHistory = null;
      await userRepo.save(target);

      // 2. Reassign all events (including soft-deleted events) to the new organizer
      let transferredEventCount = 0;
      const ownedEvents = await eventRepo.find({
        where: { organizerId: currentOrganizer.id },
        withDeleted: true,
      });
      for (const evt of ownedEvents) {
        evt.organizerId = target.id;
        await eventRepo.save(evt);
        transferredEventCount += 1;
      }

      // 3. Reassign all other gate staff managed by outgoing organizer to the new organizer
      let transferredStaffCount = 0;
      const allUsers = await userRepo.find();
      for (const candidate of allUsers) {
        if (
          candidate.id !== target.id &&
          candidate.id !== currentOrganizer.id &&
          normalizeUserRole(candidate.role) === 'gate_staff' &&
          Number(candidate.managedByAdminId) === Number(currentOrganizer.id)
        ) {
          candidate.managedByAdminId = target.id;
          await userRepo.save(candidate);
          transferredStaffCount += 1;
        }
      }

      // 4. Transition the outgoing organizer and record roleHistory so ownership can be transferred back anytime
      currentOrganizer.roleHistory = {
        previousRole: 'organizer',
        previousPermissions: inheritedPermissions,
        transferredToOrganizerId: target.id,
        transferredAt: nowIso,
        demotedReason: 'ownership_transfer',
      };
      if (keepSelfAsGateStaff) {
        currentOrganizer.role = 'gate_staff';
        currentOrganizer.managedByAdminId = target.id;
        currentOrganizer.permissions = normalizeGateStaffPermissions({
          canScanQr: true,
          canViewScanHistory: true,
          assignedEventIds: null,
        });
      } else {
        currentOrganizer.role = 'user';
        currentOrganizer.managedByAdminId = null;
        currentOrganizer.permissions = null;
      }
      await userRepo.save(currentOrganizer);

      return { transferredEventCount, transferredStaffCount };
    };

    const { transferredEventCount, transferredStaffCount } =
      this.dataSource && typeof this.dataSource.transaction === 'function'
        ? await this.dataSource.transaction((manager) =>
            executeTransfer(
              manager.getRepository(User),
              manager.getRepository(EventEntity),
            ),
          )
        : await executeTransfer(this.userRepository, this.eventRepository);

    const newOrgName =
      [target.firstName, target.lastName].filter(Boolean).join(' ').trim() ||
      target.email;
    const oldOrgName =
      [currentOrganizer.firstName, currentOrganizer.lastName]
        .filter(Boolean)
        .join(' ')
        .trim() || currentOrganizer.email;

    await this.recordAuditLog({
      actor: {
        ...actor,
        firstName: currentOrganizer.firstName,
        lastName: currentOrganizer.lastName,
      },
      actorId: currentOrganizer.id,
      action: 'organizer_ownership_transferred',
      targetType: 'organizer',
      targetId: target.id,
      targetPublicId: target.publicId ?? null,
      targetLabel: newOrgName,
      summary: `${oldOrgName} (${currentOrganizer.email}) transferred organizership${isPreviousOrganizerVisitor ? ' back' : ''} to ${newOrgName} (${target.email}) along with ${transferredEventCount} event${transferredEventCount === 1 ? '' : 's'} and ${transferredStaffCount} gate staff account${transferredStaffCount === 1 ? '' : 's'}.`,
      metadata: {
        previousOrganizerId: currentOrganizer.id,
        previousOrganizerEmail: currentOrganizer.email,
        previousOwnerNextRole: currentOrganizer.role,
        newOrganizerId: target.id,
        newOrganizerEmail: target.email,
        transferredBack: isPreviousOrganizerVisitor,
        transferredEventCount,
        transferredStaffCount,
      },
    });

    return {
      transferred: true as const,
      newOrganizerId: target.id,
      newOrganizerPublicId: target.publicId ?? null,
      newOrganizerName: newOrgName,
      newOrganizerEmail: target.email,
      previousOwnerNextRole: currentOrganizer.role,
      transferredEventCount,
      transferredStaffCount,
    };
  }

  private serializeQuotaRequest(
    req: QuotaRequest,
    usage?: { activePublishedCount?: number; draftCount?: number },
  ) {
    const organizerName = req.organizer
      ? [req.organizer.firstName, req.organizer.lastName].filter(Boolean).join(' ').trim()
        || req.organizer.email
      : `Organizer #${req.organizerId}`;
    const reviewerName = req.reviewedByAdmin
      ? [req.reviewedByAdmin.firstName, req.reviewedByAdmin.lastName]
          .filter(Boolean)
          .join(' ')
          .trim() || req.reviewedByAdmin.email
      : null;
    return {
      id: req.id,
      publicId: req.publicId ?? null,
      organizerId: req.organizerId,
      organizerPublicId: req.organizer?.publicId ?? null,
      organizerName,
      organizerEmail: req.organizer?.email ?? null,
      organizerCompany: req.organizer?.company ?? null,
      currentLimit: req.currentLimit,
      requestedLimit: req.requestedLimit,
      approvedLimit: req.approvedLimit ?? null,
      reason: req.reason,
      status: req.status,
      reviewNote: req.reviewNote ?? null,
      reviewedByAdminId: req.reviewedByAdminId ?? null,
      reviewedByName: reviewerName,
      reviewedAt: req.reviewedAt ?? null,
      createdAt: req.createdAt,
      updatedAt: req.updatedAt,
      ...(usage ? { usage } : {}),
    };
  }

  private async resolveQuotaRequest(idOrPublicId: string): Promise<QuotaRequest> {
    if (!this.quotaRequestRepository) {
      throw new NotFoundException('Quota requests are not configured');
    }
    const parsed = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.quotaRequest);
    const found = await this.quotaRequestRepository.findOne({
      where: parsed.id !== undefined ? { id: parsed.id } : { publicId: parsed.publicId! },
      relations: { organizer: true, reviewedByAdmin: true } as any,
    });
    if (!found) {
      throw new NotFoundException('Quota request not found');
    }
    return found;
  }

  async createQuotaRequest(dto: CreateQuotaRequestDto, actor: ActorContext) {
    if (!this.quotaRequestRepository) {
      throw new Error('Quota request repository is not configured');
    }
    if (normalizeUserRole(actor.role) !== 'organizer') {
      throw new ForbiddenException('Only Event Organizers can submit quota increase requests');
    }

    const organizer = await this.userRepository.findOne({ where: { id: actor.id } });
    if (!organizer || organizer.isActive === false) {
      throw new ForbiddenException('Organizer account is not active');
    }

    const permissions = normalizeOrganizerPermissions(organizer.permissions);
    if (permissions.maxActiveEvents === null) {
      throw new BadRequestException(
        'Your organizer account already has unlimited active events.',
      );
    }

    const requestedLimit = Number(dto.requestedLimit);
    if (!Number.isInteger(requestedLimit) || requestedLimit <= permissions.maxActiveEvents) {
      throw new BadRequestException(
        `Requested active event limit must be greater than your current limit (${permissions.maxActiveEvents}).`,
      );
    }

    const existingPending = await this.quotaRequestRepository.findOne({
      where: { organizerId: organizer.id, status: 'pending' },
    });
    if (existingPending) {
      throw new ConflictException(
        'You already have a pending quota increase request awaiting Super Admin review.',
      );
    }

    const entity = this.quotaRequestRepository.create({
      organizerId: organizer.id,
      organizer,
      currentLimit: permissions.maxActiveEvents,
      requestedLimit,
      approvedLimit: null,
      reason: dto.reason.trim(),
      status: 'pending',
    });
    const saved = await this.quotaRequestRepository.save(entity);
    saved.organizer = organizer;
    const reqRef = saved.publicId || `#${saved.id}`;
    const orgDisplay = [organizer.firstName, organizer.lastName].filter(Boolean).join(' ').trim() || organizer.email;
    await this.notificationsService?.notifySuperAdmins(
      {
        type: 'quota_request_created',
        category: 'approval',
        severity: 'warning',
        title: `Quota increase requested (${reqRef})`,
        message: `${orgDisplay} requested an active event quota increase to ${requestedLimit} events.`,
        actionUrl: '/admin/approvals',
        entityRef: reqRef,
        actorName: orgDisplay,
      },
      organizer.id,
    );
    return this.serializeQuotaRequest(saved);
  }

  async listMyQuotaRequests(actor: ActorContext) {
    if (!this.quotaRequestRepository) return [];
    const rows = await this.quotaRequestRepository.find({
      where: { organizerId: actor.id },
      relations: { organizer: true, reviewedByAdmin: true } as any,
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    return rows.map((row) => this.serializeQuotaRequest(row));
  }

  async cancelMyQuotaRequest(idOrPublicId: string, actor: ActorContext) {
    const req = await this.resolveQuotaRequest(idOrPublicId);
    if (Number(req.organizerId) !== Number(actor.id)) {
      throw new ForbiddenException('You can only cancel your own quota requests');
    }
    if (req.status !== 'pending') {
      throw new BadRequestException('Only pending quota requests can be cancelled');
    }
    await this.quotaRequestRepository!.remove(req);
    return { cancelled: true as const };
  }

  async getApprovals(filters: { search?: string; organizerId?: string } = {}) {
    const now = new Date();
    const [allEvents, allRequests] = await Promise.all([
      this.eventRepository.find({
        relations: { passes: true, organizer: true } as any,
        order: { createdAt: 'DESC' },
      }),
      this.quotaRequestRepository
        ? this.quotaRequestRepository.find({
            relations: { organizer: true, reviewedByAdmin: true } as any,
            order: { createdAt: 'DESC', id: 'DESC' },
          })
        : Promise.resolve([] as QuotaRequest[]),
    ]);

    const usageByOrg = new Map<number, { activePublishedCount: number; draftCount: number }>();
    for (const evt of allEvents) {
      if (!evt.organizerId) continue;
      const end = new Date(evt.endDate);
      if (Number.isNaN(end.getTime()) || end <= now) continue;
      const bucket = usageByOrg.get(evt.organizerId) ?? {
        activePublishedCount: 0,
        draftCount: 0,
      };
      if (evt.isPublished === false) bucket.draftCount += 1;
      else bucket.activePublishedCount += 1;
      usageByOrg.set(evt.organizerId, bucket);
    }

    const q = (filters.search || '').trim().toLowerCase();
    const orgFilter = filters.organizerId && filters.organizerId !== 'all'
      ? String(filters.organizerId)
      : '';

    const allPendingDrafts = allEvents
      .filter((event) => {
        const state = resolveEventState(event, now);
        return (
          state.bookingState === 'draft'
          && state.eventPhase !== 'ended'
          && this.isEventAwaitingPublishApproval(event)
        );
      })
      .map((event) => {
        const orgPerms = event.organizer
          ? normalizeOrganizerPermissions(event.organizer.permissions)
          : null;
        const usage = event.organizerId
          ? (usageByOrg.get(event.organizerId) ?? { activePublishedCount: 0, draftCount: 0 })
          : { activePublishedCount: 0, draftCount: 0 };
        const organizerName = event.organizer
          ? [event.organizer.firstName, event.organizer.lastName].filter(Boolean).join(' ').trim()
            || event.organizer.email
          : 'Platform';
        return {
          id: event.id,
          publicId: event.publicId ?? null,
          name: event.name,
          location: event.location ?? null,
          startDate: event.startDate,
          endDate: event.endDate,
          passesCount: Array.isArray(event.passes)
            ? event.passes.filter((pass) => pass.isActive !== false).length
            : 0,
          organizerId: event.organizerId ?? null,
          organizerPublicId: event.organizer?.publicId ?? null,
          organizerName,
          organizerEmail: event.organizer?.email ?? null,
          organizerMaxActiveEvents: orgPerms?.maxActiveEvents ?? null,
          organizerActivePublishedCount: usage.activePublishedCount,
          organizerDraftCount: usage.draftCount,
          createdAt: event.createdAt,
        };
      });

    const filteredDrafts = allPendingDrafts.filter((draft) => {
      if (orgFilter && String(draft.organizerId ?? '') !== orgFilter) return false;
      if (!q) return true;
      const haystack = `${draft.publicId || ''} ${draft.name} ${draft.location || ''} ${draft.organizerName} ${draft.organizerEmail || ''}`.toLowerCase();
      return haystack.includes(q);
    });

    const serializedRequests = allRequests.map((req) =>
      this.serializeQuotaRequest(
        req,
        usageByOrg.get(req.organizerId) ?? { activePublishedCount: 0, draftCount: 0 },
      ),
    );
    const filteredRequests = serializedRequests.filter((req) => {
      if (orgFilter && String(req.organizerId ?? '') !== orgFilter) return false;
      if (!q) return true;
      const haystack = `${req.publicId || ''} ${req.organizerName} ${req.organizerEmail || ''} ${req.reason || ''} ${req.reviewNote || ''}`.toLowerCase();
      return haystack.includes(q);
    });

    const pendingDraftsCount = allPendingDrafts.length;
    const pendingQuotaRequestsCount = allRequests.filter((r) => r.status === 'pending').length;
    const reviewedQuotaRequestsCount = allRequests.filter((r) => r.status !== 'pending').length;

    return {
      summary: {
        pendingDraftsCount,
        pendingQuotaRequestsCount,
        totalPendingApprovals: pendingDraftsCount + pendingQuotaRequestsCount,
        reviewedQuotaRequestsCount,
      },
      draftEvents: filteredDrafts,
      quotaRequests: filteredRequests,
    };
  }

  async reviewQuotaRequest(
    idOrPublicId: string,
    dto: ReviewQuotaRequestDto,
    actor: ActorContext,
  ) {
    const req = await this.resolveQuotaRequest(idOrPublicId);
    if (req.status !== 'pending') {
      throw new BadRequestException('This quota request has already been reviewed');
    }

    const organizer = await this.userRepository.findOne({ where: { id: req.organizerId } });
    if (!organizer) {
      throw new NotFoundException('Organizer account not found');
    }

    const note = dto.reviewNote?.trim() || null;
    const now = new Date();
    const orgName =
      [organizer.firstName, organizer.lastName].filter(Boolean).join(' ').trim() ||
      organizer.email;

    if (dto.decision === 'approved') {
      const finalLimit = Number(dto.approvedLimit ?? req.requestedLimit);
      if (!Number.isInteger(finalLimit) || finalLimit < 1 || finalLimit > 1000) {
        throw new BadRequestException('Approved active event limit must be between 1 and 1000');
      }
      const nextPerms = normalizeOrganizerPermissions({
        ...(organizer.permissions as any),
        maxActiveEvents: finalLimit,
      });
      organizer.permissions = nextPerms;
      await this.userRepository.save(organizer);

      req.status = 'approved';
      req.approvedLimit = finalLimit;
      req.reviewNote = note;
      req.reviewedByAdminId = actor.id;
      req.reviewedAt = now;
      const saved = await this.quotaRequestRepository!.save(req);

      await this.recordAuditLog({
        actor,
        actorId: actor.id,
        action: 'organizer_quota_approved',
        targetType: 'organizer',
        targetId: organizer.id,
        targetPublicId: organizer.publicId ?? null,
        targetLabel: orgName,
        summary: `Approved quota request ${req.publicId || `#${req.id}`} for ${orgName}: updated active event limit from ${req.currentLimit ?? 'Unlimited'} to ${finalLimit}${note ? ` (${note})` : ''}.`,
        metadata: {
          quotaRequestId: req.id,
          quotaRequestPublicId: req.publicId,
          previousLimit: req.currentLimit,
          requestedLimit: req.requestedLimit,
          approvedLimit: finalLimit,
          reviewNote: note,
        },
      });

      await this.notificationsService?.notifyUser(organizer.id, {
        type: 'quota_request_reviewed',
        category: 'approval',
        severity: 'success',
        title: `Quota request ${req.publicId || `#${req.id}`} approved`,
        message: `Your active event limit has been updated to ${finalLimit}${note ? ` — ${note}` : '.'}`,
        actionUrl: '/admin/events',
        entityRef: req.publicId || `#${req.id}`,
        actorName: actor.email || 'Super Admin',
      });

      return this.serializeQuotaRequest(saved);
    }

    req.status = 'declined';
    req.approvedLimit = null;
    req.reviewNote = note;
    req.reviewedByAdminId = actor.id;
    req.reviewedAt = now;
    const saved = await this.quotaRequestRepository!.save(req);

    await this.recordAuditLog({
      actor,
      actorId: actor.id,
      action: 'organizer_quota_declined',
      targetType: 'organizer',
      targetId: organizer.id,
      targetPublicId: organizer.publicId ?? null,
      targetLabel: orgName,
      summary: `Declined quota request ${req.publicId || `#${req.id}`} for ${orgName} (requested ${req.requestedLimit})${note ? `: ${note}` : '.'}`,
      metadata: {
        quotaRequestId: req.id,
        quotaRequestPublicId: req.publicId,
        previousLimit: req.currentLimit,
        requestedLimit: req.requestedLimit,
        reviewNote: note,
      },
    });

    await this.notificationsService?.notifyUser(organizer.id, {
      type: 'quota_request_reviewed',
      category: 'approval',
      severity: 'warning',
      title: `Quota request ${req.publicId || `#${req.id}`} declined`,
      message: note
        ? `Super Admin declined your quota request: ${note}`
        : 'Super Admin declined your event quota increase request.',
      actionUrl: '/admin/events',
      entityRef: req.publicId || `#${req.id}`,
      actorName: actor.email || 'Super Admin',
    });

    return this.serializeQuotaRequest(saved);
  }
}
