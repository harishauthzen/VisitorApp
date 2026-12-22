import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import bcrypt from 'bcrypt';
import { ILike, In, IsNull, Not, Repository } from 'typeorm';
import { User } from '../users/user.entity.js';
import { EventEntity } from '../events/event.entity.js';
import { EventPass } from '../events/event-pass.entity.js';
import { EventRegistration } from '../events/event-registration.entity.js';
import { QrScanHistory } from '../events/qr-scan-history.entity.js';
import { resolveEventState } from '../events/event-state.js';
import {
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
  ) {}

  private sanitizeUser(
    user: User,
    extra: { eventCount?: number; activeEventCount?: number; registrationCount?: number } = {},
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

  private async countActiveSuperAdmins(): Promise<number> {
    const users = await this.userRepository.find();
    return users.filter(
      (user) =>
        normalizeUserRole(user.role) === 'super_admin' && user.isActive !== false,
    ).length;
  }

  async getPlatformOverview() {
    const [
      users,
      events,
      passCount,
      registrationCount,
      revenueRow,
      totalScans,
      deletedEvents,
      deletedPasses,
      deletedRegistrations,
      deletedScans,
    ] = await Promise.all([
      this.userRepository.find(),
      this.eventRepository.find({
        relations: { passes: true, timeSlots: true } as any,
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
    ]);

    const now = new Date();
    const resolvedStates = events.map((event) => resolveEventState(event, now));

    const totalVisitors = users.filter((u) => normalizeUserRole(u.role) === 'user').length;
    const totalGateStaff = users.filter((u) => normalizeUserRole(u.role) === 'gate_staff').length;
    const totalOrganizers = users.filter((u) => normalizeUserRole(u.role) === 'organizer').length;
    const totalSuperAdmins = users.filter((u) => normalizeUserRole(u.role) === 'super_admin').length;
    const suspendedAccounts = users.filter((u) => u.isActive === false).length;

    return {
      accounts: {
        total: users.length,
        visitors: totalVisitors,
        gateStaff: totalGateStaff,
        organizers: totalOrganizers,
        superAdmins: totalSuperAdmins,
        suspended: suspendedAccounts,
      },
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
          total: deletedEvents + deletedPasses + deletedRegistrations + deletedScans,
        },
      },
    };
  }

  async listOrganizers() {
    const [users, events] = await Promise.all([
      this.userRepository.find({ order: { createdAt: 'DESC' } }),
      this.eventRepository.find(),
    ]);

    const now = new Date();
    const eventCountByOrganizer = new Map<number, { total: number; active: number }>();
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

    return users
      .filter((user) => {
        const role = normalizeUserRole(user.role);
        return role === 'organizer' || role === 'super_admin';
      })
      .map((user) => {
        const counts = eventCountByOrganizer.get(user.id) ?? { total: 0, active: 0 };
        return this.sanitizeUser(user, {
          eventCount: counts.total,
          activeEventCount: counts.active,
        });
      });
  }

  async createOrganizer(dto: CreateOrganizerDto, superAdminId: number) {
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

    const hashedPassword = await bcrypt.hash(dto.password, 10);
    const permissions = normalizeOrganizerPermissions(dto.permissions);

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
    return this.sanitizeUser(saved, { eventCount: 0, activeEventCount: 0 });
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
    return this.sanitizeUser(saved);
  }

  async listUsers(filters: { role?: string; search?: string } = {}) {
    const [users, events, registrations] = await Promise.all([
      this.userRepository.find({ order: { createdAt: 'DESC' } }),
      this.eventRepository.find(),
      this.registrationRepository.find(),
    ]);

    const eventCountByUser = new Map<number, number>();
    for (const event of events) {
      if (event.organizerId) {
        eventCountByUser.set(
          event.organizerId,
          (eventCountByUser.get(event.organizerId) ?? 0) + 1,
        );
      }
    }

    const registrationCountByUser = new Map<number, number>();
    for (const registration of registrations) {
      if (registration.userId) {
        registrationCountByUser.set(
          registration.userId,
          (registrationCountByUser.get(registration.userId) ?? 0) + 1,
        );
      }
    }

    const roleFilter = filters.role?.trim().toLowerCase();
    const search = filters.search?.trim().toLowerCase();

    return users
      .map((user) =>
        this.sanitizeUser(user, {
          eventCount: eventCountByUser.get(user.id) ?? 0,
          registrationCount: registrationCountByUser.get(user.id) ?? 0,
        }),
      )
      .filter((user) => {
        if (roleFilter && roleFilter !== 'all' && user.role !== roleFilter) {
          return false;
        }
        if (search) {
          const haystack = `${user.publicId ?? ''} ${user.name} ${user.email} ${user.phone ?? ''} ${user.company ?? ''} ${user.city ?? ''}`.toLowerCase();
          return haystack.includes(search);
        }
        return true;
      });
  }

  async updateUserRole(
    targetUserId: number | string,
    dto: UpdateUserRoleDto,
    actorId: number,
  ) {
    const user = await this.findUserByIdentifier(targetUserId);
    if (!user) {
      throw new NotFoundException('User account not found');
    }

    const currentRole: UserRole = normalizeUserRole(user.role) ?? 'user';
    const nextRole = dto.role;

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
    }

    user.role = nextRole;
    if (nextRole === 'organizer') {
      user.permissions = normalizeOrganizerPermissions(
        dto.permissions ?? user.permissions,
      );
      user.managedByAdminId = actorId;
    } else if (nextRole === 'gate_staff') {
      user.permissions = normalizeGateStaffPermissions(
        dto.permissions ?? user.permissions,
      );
      user.managedByAdminId = actorId;
    } else {
      user.permissions = null;
    }

    const saved = await this.userRepository.save(user);
    return this.sanitizeUser(saved);
  }

  async updateUserStatus(
    targetUserId: number | string,
    isActive: boolean,
    actorId: number,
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
    }

    user.isActive = isActive;
    const saved = await this.userRepository.save(user);
    return this.sanitizeUser(saved);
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
          ...this.sanitizeUser(staff),
          managerName,
          managerEmail: manager?.email ?? null,
          managerPublicId: manager?.publicId ?? null,
          assignedEventIds: effective.assignedEventIds ?? [],
          assignedEvents,
          scanCount: scanCountByStaff.get(staff.id) ?? 0,
        };
      });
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
    }

    const saved = await this.userRepository.save(staff);
    return {
      ...this.sanitizeUser(saved),
      assignedEventIds: nextAssignedEventIds ?? [],
    };
  }
}
