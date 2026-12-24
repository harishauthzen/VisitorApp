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
import { DataSource, ILike, In, IsNull, Not, Repository } from 'typeorm';
import { User } from '../users/user.entity.js';
import { EventEntity } from '../events/event.entity.js';
import { EventPass } from '../events/event-pass.entity.js';
import { EventRegistration } from '../events/event-registration.entity.js';
import { QrScanHistory } from '../events/qr-scan-history.entity.js';
import { AdminAuditLog } from './admin-audit-log.entity.js';
import { PlatformSettings } from './platform-settings.entity.js';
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
  UpdateOrganizerProfileDto,
  UpdatePlatformSettingsDto,
} from './dto/super-admin-governance.dto.js';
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
  ) {}

  private sanitizeUser(
    user: User,
    extra: {
      eventCount?: number;
      activeEventCount?: number;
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

    const togglingPause =
      dto.bookingsPaused !== undefined && Boolean(dto.bookingsPaused) !== Boolean(current.bookingsPaused);
    if (togglingPause) {
      await this.verifySuperAdminPassword(actor.id, dto.adminPassword);
    }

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
    if (dto.defaultOrganizerPermissions !== undefined) {
      current.defaultOrganizerPermissions = normalizeOrganizerPermissions({
        ...normalizeOrganizerPermissions(current.defaultOrganizerPermissions),
        ...dto.defaultOrganizerPermissions,
      });
    }
    current.updatedByAdminId = actor.id;

    const saved = await this.platformSettingsRepository.save(current);
    await this.recordAuditLog({
      actor,
      action: 'platform_settings_updated',
      targetType: 'platform',
      targetLabel: 'Platform Settings',
      summary: togglingPause
        ? saved.bookingsPaused
          ? 'Paused platform-wide new ticket registrations (maintenance mode enabled).'
          : 'Resumed platform-wide ticket registrations (maintenance mode disabled).'
        : `Updated platform defaults (hold ${saved.bookingHoldMinutes}m, max ${saved.maxTicketsPerBooking} tickets/booking).`,
      metadata: {
        bookingHoldMinutes: saved.bookingHoldMinutes,
        maxTicketsPerBooking: saved.maxTicketsPerBooking,
        bookingsPaused: saved.bookingsPaused,
      },
    });
    return this.serializePlatformSettings(saved);
  }

  async listAuditLogs(
    filters: { action?: string; search?: string; page?: number; limit?: number } = {},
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
    const emailConfigured = Boolean(
      process.env.SMTP_HOST || process.env.EMAIL_USER || process.env.MAIL_USER || process.env.RESEND_API_KEY,
    );
    const syncEnv = process.env.TYPEORM_SYNCHRONIZE;
    const isProd = process.env.NODE_ENV === 'production';
    const synchronizeEnabled =
      syncEnv !== undefined ? syncEnv.toLowerCase() === 'true' : !isProd;

    return {
      database: { ok: dbOk, latencyMs: dbLatencyMs },
      cloudinaryConfigured,
      emailConfigured,
      synchronizeEnabled,
      environment: process.env.NODE_ENV || 'development',
    };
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
    ]);

    const now = new Date();
    const eventWithStates = events.map((event) => ({
      event,
      state: resolveEventState(event, now),
    }));
    const resolvedStates = eventWithStates.map((entry) => entry.state);

    const pendingDrafts = eventWithStates
      .filter(({ state }) => state.bookingState === 'draft')
      .slice(0, 8)
      .map(({ event }) => ({
        id: event.id,
        publicId: event.publicId ?? null,
        name: event.name,
        location: event.location ?? null,
        startDate: event.startDate,
        endDate: event.endDate,
        organizerName: event.organizer
          ? [event.organizer.firstName, event.organizer.lastName].filter(Boolean).join(' ').trim()
            || event.organizer.email
          : 'Platform',
        organizerPublicId: event.organizer?.publicId ?? null,
        createdAt: event.createdAt,
      }));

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

    const eventCountByOrganizer = new Map<number, { total: number; active: number }>();
    const regStatsByOrganizer = new Map<number, { registrations: number; revenue: number }>();
    const gateStaffCountByOrganizer = new Map<number, number>();

    if (hasQb) {
      const [eventAgg, regAgg, staffAgg] = await Promise.all([
        this.eventRepository
          .createQueryBuilder('e')
          .select('e.organizerId', 'organizerId')
          .addSelect('COUNT(*)', 'total')
          .addSelect('SUM(CASE WHEN e.endDate > :now THEN 1 ELSE 0 END)', 'active')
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
        };
        bucket.total += 1;
        const end = new Date(event.endDate);
        if (!Number.isNaN(end.getTime()) && end > now) {
          bucket.active += 1;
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
      const counts = eventCountByOrganizer.get(user.id) ?? { total: 0, active: 0 };
      const regStats = regStatsByOrganizer.get(user.id) ?? { registrations: 0, revenue: 0 };
      const staffStats = gateStaffStatsByOrganizer.get(user.id) ?? {
        total: 0,
        active: 0,
        suspendedWithOrganizer: 0,
      };
      return this.sanitizeUser(user, {
        eventCount: counts.total,
        activeEventCount: counts.active,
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
}
