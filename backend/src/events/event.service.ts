import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import bcrypt from 'bcrypt';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, LessThanOrEqual, Not, Repository } from 'typeorm';
import { CreateEventDto } from './dto/create-event.dto.js';
import { CreateEventPassDto } from './dto/create-event-pass.dto.js';
import { CreateRegistrationDto } from './dto/create-registration.dto.js';
import { CreateEventTimeSlotDto } from './dto/create-event-time-slot.dto.js';
import { BulkCreateTimeSlotsDto } from './dto/bulk-create-time-slots.dto.js';
import {
  CreateEventHighlightDto,
  ToggleEventHighlightsDto,
  UpdateEventHighlightDto,
} from './dto/event-highlight.dto.js';
import { EventEntity } from './event.entity.js';
import { EventPass } from './event-pass.entity.js';
import { EventRegistration } from './event-registration.entity.js';
import { EventTimeSlot } from './event-time-slot.entity.js';
import { EventHighlight } from './event-highlight.entity.js';
import {
  QrScanHistory,
  type QrScanResult,
  type QrVerificationMethod,
} from './qr-scan-history.entity.js';
import { User } from '../users/user.entity.js';
import { PlatformSettings } from '../admin/platform-settings.entity.js';
import { AdminAuditLog } from '../admin/admin-audit-log.entity.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { getFinalUnitPrice, getPriceIncreasePercent } from './pricing-policy.js';
import {
  deleteStoredEventImage,
  uploadEventImageToCloudinary,
  uploadHighlightImageToCloudinary,
  type UploadedEventImageFile,
} from './event-media.util.js';
import {
  normalizeBookingMode,
  resolveEventState,
  VALID_BOOKING_MODES,
  type BookingMode,
} from './event-state.js';
import {
  isGateStaffRole,
  isStaffRole,
  normalizeAssignedEventIds,
  normalizeOrganizerPermissions,
  normalizeUserRole,
  type ActorContext,
} from '../auth/rbac.js';
import {
  generatePublicId,
  isPublicId,
  parseEntityIdentifier,
  PUBLIC_ID_PREFIXES,
  type PublicIdPrefix,
} from '../common/public-id.util.js';

@Injectable()
export class EventService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventService.name);
  private holdExpiryTimer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(EventPass)
    private readonly passRepository: Repository<EventPass>,
    @InjectRepository(EventRegistration)
    private readonly registrationRepository: Repository<EventRegistration>,
    @InjectRepository(EventEntity)
    private readonly eventRepository: Repository<EventEntity>,
    @InjectRepository(EventTimeSlot)
    private readonly timeSlotRepository: Repository<EventTimeSlot>,
    @Optional()
    @InjectRepository(QrScanHistory)
    private readonly qrScanHistoryRepository?: Repository<QrScanHistory>,
    @Optional()
    @InjectRepository(User)
    private readonly userRepository?: Repository<User>,
    @Optional()
    @InjectRepository(EventHighlight)
    private readonly highlightRepository?: Repository<EventHighlight>,
    @Optional()
    @InjectRepository(PlatformSettings)
    private readonly platformSettingsRepository?: Repository<PlatformSettings>,
    @Optional()
    @InjectRepository(AdminAuditLog)
    private readonly auditLogRepository?: Repository<AdminAuditLog>,
    @Optional()
    private readonly notificationsService?: NotificationsService,
  ) { }

  onModuleInit(): void {
    this.holdExpiryTimer = setInterval(() => {
      void this.expirePendingRegistrations().catch((error: unknown) => {
        this.logger.error('Unable to expire pending registrations', error);
      });
    }, 30_000);
    this.holdExpiryTimer.unref();
    void this.backfillMissingPublicIds().catch((error: unknown) => {
      this.logger.error('Unable to backfill missing public IDs', error);
    });
    void this.expirePendingRegistrations().catch((error: unknown) => {
      this.logger.error('Unable to expire pending registrations', error);
    });
  }

  private async backfillMissingPublicIds(): Promise<void> {
    if (!this.dataSource || typeof this.dataSource.query !== 'function') {
      return;
    }

    const targets: Array<{ table: string; prefix: PublicIdPrefix }> = [
      { table: 'user', prefix: PUBLIC_ID_PREFIXES.user },
      { table: 'events', prefix: PUBLIC_ID_PREFIXES.event },
      { table: 'event_passes', prefix: PUBLIC_ID_PREFIXES.pass },
      { table: 'event_registrations', prefix: PUBLIC_ID_PREFIXES.registration },
      { table: 'qr_scan_history', prefix: PUBLIC_ID_PREFIXES.scan },
      { table: 'event_highlights', prefix: PUBLIC_ID_PREFIXES.highlight },
    ];

    for (const target of targets) {
      const existsRows = await this.dataSource.query(
        `SELECT to_regclass($1) AS regclass`,
        [`public."${target.table}"`],
      );
      if (!Array.isArray(existsRows) || !existsRows[0]?.regclass) {
        continue;
      }

      const missingRows = await this.dataSource.query(
        `SELECT id FROM "${target.table}" WHERE public_id IS NULL ORDER BY id ASC`,
      );
      if (!Array.isArray(missingRows) || missingRows.length === 0) {
        continue;
      }

      const existingRows = await this.dataSource.query(
        `SELECT public_id FROM "${target.table}" WHERE public_id IS NOT NULL`,
      );
      const used = new Set<string>(
        Array.isArray(existingRows)
          ? existingRows.map((row: { public_id: string }) => row.public_id)
          : [],
      );

      for (const row of missingRows as Array<{ id: number }>) {
        let candidate = generatePublicId(target.prefix);
        while (used.has(candidate)) {
          candidate = generatePublicId(target.prefix);
        }
        used.add(candidate);
        await this.dataSource.query(
          `UPDATE "${target.table}" SET public_id = $1 WHERE id = $2 AND public_id IS NULL`,
          [candidate, row.id],
        );
      }
    }

    const scanTableExists = await this.dataSource.query(
      `SELECT to_regclass('public."qr_scan_history"') AS regclass`,
    );
    if (Array.isArray(scanTableExists) && scanTableExists[0]?.regclass) {
      await this.dataSource.query(
        `UPDATE "qr_scan_history" s
         SET registration_public_id_snapshot = r.public_id
         FROM "event_registrations" r
         WHERE s.registration_id = r.id
           AND s.registration_public_id_snapshot IS NULL
           AND r.public_id IS NOT NULL`,
      );
    }
  }

  private buildEventWhere(
    idOrPublicId: number | string,
  ): { id: number } | { publicId: string } {
    const parsed = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.event);
    return parsed.id !== undefined ? { id: parsed.id } : { publicId: parsed.publicId! };
  }

  private buildRegistrationWhere(
    idOrPublicId: number | string,
  ): { id: number } | { publicId: string } {
    const parsed = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.registration);
    return parsed.id !== undefined ? { id: parsed.id } : { publicId: parsed.publicId! };
  }

  private async resolveEventId(
    idOrPublicId: number | string,
    withDeleted = false,
  ): Promise<number> {
    const parsed = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.event);
    if (parsed.id !== undefined) return parsed.id;
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }
    const event = await this.eventRepository.findOne({
      where: { publicId: parsed.publicId! },
      ...(withDeleted ? { withDeleted: true } : {}),
    });
    if (!event) throw new NotFoundException('Event not found');
    return event.id;
  }

  private async resolvePassId(
    idOrPublicId: number | string,
    withDeleted = false,
  ): Promise<number> {
    const parsed = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.pass);
    if (parsed.id !== undefined) return parsed.id;
    const pass = await this.passRepository.findOne({
      where: { publicId: parsed.publicId! },
      ...(withDeleted ? { withDeleted: true } : {}),
    });
    if (!pass) throw new NotFoundException('Pass not found');
    return pass.id;
  }

  private async resolveRegistrationId(
    idOrPublicId: number | string,
    withDeleted = false,
  ): Promise<number> {
    const parsed = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.registration);
    if (parsed.id !== undefined) return parsed.id;
    const registration = await this.registrationRepository.findOne({
      where: { publicId: parsed.publicId! },
      ...(withDeleted ? { withDeleted: true } : {}),
    });
    if (!registration) throw new NotFoundException('Registration not found');
    return registration.id;
  }

  private async resolveScanId(
    idOrPublicId: number | string,
    withDeleted = false,
  ): Promise<number> {
    const parsed = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.scan);
    if (parsed.id !== undefined) return parsed.id;
    if (!this.qrScanHistoryRepository) {
      throw new Error('QR scan history repository is not configured');
    }
    const record = await this.qrScanHistoryRepository.findOne({
      where: { publicId: parsed.publicId! },
      ...(withDeleted ? { withDeleted: true } : {}),
    });
    if (!record) throw new NotFoundException('Scan history record not found');
    return record.id;
  }

  onModuleDestroy(): void {
    if (this.holdExpiryTimer) clearInterval(this.holdExpiryTimer);
  }

  private parseOptionalTimestamp(
    value: string | Date | null | undefined,
    fieldLabel: string,
  ): Date | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`${fieldLabel} must be a valid timestamp`);
    }
    return parsed;
  }

  private validateBookingControls(options: {
    endDate: Date;
    bookingStartDate: Date | null;
    bookingEndDate: Date | null;
    bookingMode?: BookingMode;
  }): void {
    const { endDate, bookingStartDate, bookingEndDate, bookingMode } = options;

    if (bookingMode !== undefined && !VALID_BOOKING_MODES.includes(bookingMode)) {
      throw new BadRequestException('Booking mode must be auto, open, or closed');
    }

    if (bookingStartDate && bookingStartDate >= endDate) {
      throw new BadRequestException(
        'Booking open time must be before the event end time',
      );
    }

    if (bookingEndDate && bookingEndDate > endDate) {
      throw new BadRequestException(
        'Booking close time cannot be after the event end time',
      );
    }

    if (bookingStartDate && bookingEndDate && bookingEndDate <= bookingStartDate) {
      throw new BadRequestException(
        'Booking close time must be after the booking open time',
      );
    }
  }

  private isOrganizerScope(actor?: ActorContext): boolean {
    return Boolean(actor && normalizeUserRole(actor.role) === 'organizer');
  }

  private isGateStaffScope(actor?: ActorContext): boolean {
    return Boolean(actor && isGateStaffRole(actor.role));
  }

  private async getScopedEventIds(actor?: ActorContext): Promise<number[] | null> {
    if (!actor) return null;
    const role = normalizeUserRole(actor.role);
    if (role === 'organizer') {
      return this.getOwnedEventIds(actor);
    }
    if (role === 'gate_staff') {
      const assignedIds = normalizeAssignedEventIds(actor.permissions?.assignedEventIds);
      if (actor.managedByAdminId && this.eventRepository) {
        if (this.userRepository) {
          const manager = await this.userRepository.findOne({
            where: { id: actor.managedByAdminId },
          });
          if (!manager || manager.isActive === false) {
            return [];
          }
          const managerRole = normalizeUserRole(manager.role);
          if (managerRole === 'super_admin') {
            return assignedIds && assignedIds.length > 0 ? assignedIds : null;
          }
          if (managerRole !== 'organizer') {
            return [];
          }
        }
        const owned = await this.eventRepository.find({
          withDeleted: true,
          where: { organizerId: actor.managedByAdminId },
        });
        const ownedIds = owned.map((event) => event.id);
        if (assignedIds && assignedIds.length > 0) {
          const ownedSet = new Set(ownedIds);
          return assignedIds.filter((id) => ownedSet.has(id));
        }
        return ownedIds;
      }
      if (assignedIds && assignedIds.length > 0) {
        return assignedIds;
      }
      return [];
    }
    return null;
  }

  private maskInputToken(raw: string): string {
    const cleaned = String(raw || '').trim();
    if (!cleaned) return '';
    if (cleaned.length <= 12) return cleaned;
    return `${cleaned.slice(0, 8)}…${cleaned.slice(-4)}`;
  }

  private formatStaffDisplayName(user?: User | null): string | null {
    if (!user) return null;
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
    return fullName || user.email || null;
  }

  private assertEventOwnership(
    event: { organizerId?: number | null } | null | undefined,
    actor?: ActorContext,
  ): void {
    if (!this.isOrganizerScope(actor)) return;
    if (!event || Number(event.organizerId) !== Number(actor!.id)) {
      throw new ForbiddenException('You do not have access to this event');
    }
  }

  private assertEventNotEndedForOrganizer(
    event: { endDate?: Date | string | null } | null | undefined,
    actor?: ActorContext,
    actionLabel = 'modify this event',
  ): void {
    if (!this.isOrganizerScope(actor) || !event?.endDate) return;
    const end = new Date(event.endDate);
    if (!Number.isNaN(end.getTime()) && end <= new Date()) {
      throw new BadRequestException(
        `This event has already ended and is read-only. You cannot ${actionLabel}. Duplicate the event to run a new edition.`,
      );
    }
  }

  private assertOrganizerEventFeatures(
    options: {
      isPublished?: boolean;
      timeSlotsEnabled?: boolean;
      dynamicPricingEnabled?: boolean;
    },
    actor?: ActorContext,
  ): void {
    if (!this.isOrganizerScope(actor)) return;
    const permissions = normalizeOrganizerPermissions(actor!.permissions);
    if (options.isPublished === true && !permissions.canPublishEvents) {
      throw new ForbiddenException(
        'Your organizer account is not permitted to publish events. Save as a draft or contact the platform administrator.',
      );
    }
    if (options.timeSlotsEnabled === true && !permissions.canUseTimeSlots) {
      throw new ForbiddenException(
        'Your organizer account is not permitted to use time-slot booking.',
      );
    }
    if (options.dynamicPricingEnabled === true && !permissions.canUseDynamicPricing) {
      throw new ForbiddenException(
        'Your organizer account is not permitted to use dynamic pricing.',
      );
    }
  }

  private assertOrganizerCanManageHighlights(actor?: ActorContext): void {
    if (!this.isOrganizerScope(actor)) return;
    const permissions = normalizeOrganizerPermissions(actor!.permissions);
    if (!permissions.canManageHighlights) {
      throw new ForbiddenException(
        'Your organizer account is not permitted to manage Sponsors & Guests. Contact the platform administrator.',
      );
    }
  }

  private async assertMaxActiveEventsQuota(
    actor?: ActorContext,
    options:
      | number
      | {
          excludeEventId?: number;
          targetIsPublished?: boolean;
          eventRepo?: Repository<EventEntity>;
          userRepo?: Repository<User>;
          lockOrganizerRow?: boolean;
        } = {},
  ): Promise<void> {
    if (!this.isOrganizerScope(actor)) return;
    const opts = typeof options === 'number' ? { excludeEventId: options } : options;
    const eventRepo = opts.eventRepo ?? this.eventRepository;
    if (!eventRepo) return;

    let effectivePermissions = normalizeOrganizerPermissions(actor!.permissions);
    const userRepo = opts.userRepo ?? this.userRepository;
    if (opts.lockOrganizerRow && userRepo && typeof userRepo.findOne === 'function') {
      const lockedOrganizer = await userRepo.findOne({
        where: { id: actor!.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (lockedOrganizer) {
        effectivePermissions = normalizeOrganizerPermissions(lockedOrganizer.permissions);
      }
    }

    const maxActiveEvents = effectivePermissions.maxActiveEvents;
    if (maxActiveEvents === null) return;

    const now = new Date();
    const ownedEvents = await eventRepo.find({
      where: { organizerId: actor!.id },
    });
    let publishedActiveCount = 0;
    let draftActiveCount = 0;
    for (const item of ownedEvents) {
      if (opts.excludeEventId !== undefined && item.id === opts.excludeEventId) continue;
      const end = new Date(item.endDate);
      if (Number.isNaN(end.getTime()) || end <= now) continue;
      if (item.isPublished === false) {
        draftActiveCount += 1;
      } else {
        publishedActiveCount += 1;
      }
    }

    const totalNonEndedCount = publishedActiveCount + draftActiveCount;
    const targetIsPublished = opts.targetIsPublished !== false;

    if (targetIsPublished && publishedActiveCount >= maxActiveEvents) {
      const hasDraftSlot = totalNonEndedCount < maxActiveEvents + 1;
      throw new ForbiddenException(
        hasDraftSlot
          ? `You have reached your active published event limit (${maxActiveEvents}). You can still save 1 extra draft event, wait for an active event to end, or request a quota increase.`
          : `You have reached your active event limit (${maxActiveEvents} published + 1 draft). Wait for an active event to end or request a quota increase.`,
      );
    }

    if (totalNonEndedCount >= maxActiveEvents + 1) {
      throw new ForbiddenException(
        `You have reached your event quota (${maxActiveEvents} active published + 1 extra draft slot). Wait for an active event to end, remove a draft, or request a quota increase.`,
      );
    }
  }

  private async getOwnedEventIds(actor: ActorContext): Promise<number[]> {
    if (!this.eventRepository) return [];
    const owned = await this.eventRepository.find({
      withDeleted: true,
      where: { organizerId: actor.id },
    });
    return owned.map((event) => event.id);
  }

  private async resolveAssignableOrganizerId(
    requestedOrganizerId: number | undefined,
    actor?: ActorContext,
  ): Promise<number | null> {
    if (this.isOrganizerScope(actor)) {
      return actor!.id;
    }
    if (requestedOrganizerId !== undefined && requestedOrganizerId !== null) {
      if (!this.userRepository) {
        return requestedOrganizerId;
      }
      const target = await this.userRepository.findOne({
        where: { id: requestedOrganizerId },
      });
      if (!target) {
        throw new NotFoundException('Assigned organizer account not found');
      }
      if (target.isActive === false) {
        throw new BadRequestException('Cannot assign an event to a suspended account');
      }
      const targetRole = normalizeUserRole(target.role);
      if (targetRole !== 'organizer' && targetRole !== 'super_admin') {
        throw new BadRequestException(
          'Events can only be assigned to an organizer or super admin account',
        );
      }
      return target.id;
    }
    return actor?.id ?? null;
  }

  private serializeOrganizerSummary(organizer?: User | null) {
    if (!organizer) return null;
    const fullName = [organizer.firstName, organizer.lastName].filter(Boolean).join(' ').trim();
    return {
      id: organizer.id,
      publicId: organizer.publicId ?? null,
      email: organizer.email ?? null,
      phone: organizer.phone ?? null,
      firstName: organizer.firstName ?? null,
      lastName: organizer.lastName ?? null,
      name: fullName || organizer.email,
      company: organizer.company ?? null,
      city: organizer.city ?? null,
    };
  }

  private serializeEventSummary(event: EventEntity, now: Date = new Date()) {
    const state = resolveEventState(event, now);
    return {
      id: event.id,
      publicId: event.publicId ?? null,
      name: event.name,
      description: event.description,
      location: event.location,
      startDate: event.startDate,
      endDate: event.endDate,
      bookingStartDate: state.bookingStartDate,
      bookingEndDate: state.bookingEndDate,
      bookingMode: state.bookingMode,
      isPublished: state.isPublished,
      timeZone: event.timeZone,
      isActive: event.isActive,
      eventPhase: state.eventPhase,
      bookingState: state.bookingState,
      canBook: state.canBook,
      bookingMessage: state.bookingMessage,
      isSoldOut: state.isSoldOut,
      timeSlotsEnabled: event.timeSlotsEnabled,
      dynamicPricingEnabled: event.dynamicPricingEnabled,
      passesCount: Array.isArray(event.passes)
        ? event.passes.filter((pass) => pass.isActive !== false).length
        : 0,
      totalPassesCount: Array.isArray(event.passes) ? event.passes.length : 0,
      activeTimeSlotsCount: Array.isArray(event.timeSlots)
        ? event.timeSlots.filter((slot) => slot.isActive !== false).length
        : 0,
      highlightsEnabled: Boolean(event.highlightsEnabled),
      highlightsCount: Array.isArray(event.highlights)
        ? event.highlights.filter((item) => item.isActive !== false).length
        : 0,
      cardImageUrl: event.cardImageUrl ?? null,
      bannerImageUrl: event.bannerImageUrl ?? null,
      organizerId: event.organizerId ?? null,
      organizer: this.serializeOrganizerSummary(event.organizer),
    };
  }

  async createEvent(dto: CreateEventDto, actor?: ActorContext) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const start = new Date(dto.startDate);
    const end = new Date(dto.endDate);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Start and end dates must be valid timestamps');
    }

    if (start < new Date()) {
      throw new BadRequestException('Start time should be greater than current time');
    }

    if (end <= start) {
      throw new BadRequestException('End time should be greater than start time');
    }

    const bookingStartDate =
      this.parseOptionalTimestamp(dto.bookingStartDate, 'Booking open time') ?? null;
    const bookingEndDate =
      this.parseOptionalTimestamp(dto.bookingEndDate, 'Booking close time') ?? null;
    const bookingMode = dto.bookingMode ?? 'auto';
    const organizerPermissions = this.isOrganizerScope(actor)
      ? normalizeOrganizerPermissions(actor!.permissions)
      : null;
    const isPublished =
      dto.isPublished ?? (organizerPermissions ? organizerPermissions.canPublishEvents : true);

    this.assertOrganizerEventFeatures(
      {
        isPublished,
        timeSlotsEnabled: dto.timeSlotsEnabled,
        dynamicPricingEnabled: dto.dynamicPricingEnabled,
      },
      actor,
    );

    this.validateBookingControls({
      endDate: end,
      bookingStartDate,
      bookingEndDate,
      bookingMode,
    });

    const organizerId = await this.resolveAssignableOrganizerId(dto.organizerId, actor);
    const timeZone = this.validateTimeZone(dto.timeZone ?? 'UTC');
    const {
      highlightsEnabled: rawHighlightsEnabled,
      highlightsPassword,
      ...safeCreateDto
    } = dto;

    let highlightsEnabled = false;
    if (rawHighlightsEnabled === true) {
      if (!this.isOrganizerScope(actor)) {
        throw new ForbiddenException(
          'Only event organizers can enable Sponsors & Guests',
        );
      }
      this.assertOrganizerCanManageHighlights(actor);
      await this.verifyActorPassword(actor!, highlightsPassword);
      highlightsEnabled = true;
    }

    const persistCreate = async (
      eventRepo: Repository<EventEntity>,
      userRepo?: Repository<User>,
      lockOrganizerRow = false,
    ) => {
      await this.assertMaxActiveEventsQuota(actor, {
        targetIsPublished: isPublished,
        eventRepo,
        userRepo,
        lockOrganizerRow,
      });

      const event = eventRepo.create({
        ...safeCreateDto,
        organizerId,
        bookingStartDate,
        bookingEndDate,
        bookingMode: normalizeBookingMode(bookingMode),
        isPublished,
        timeZone,
        highlightsEnabled,
      });
      event.isActive = end > new Date();
      return eventRepo.save(event);
    };

    const saved =
      this.isOrganizerScope(actor) && typeof this.dataSource?.transaction === 'function'
        ? await this.dataSource.transaction(async (manager) =>
            persistCreate(
              manager.getRepository(EventEntity),
              manager.getRepository(User),
              true,
            ),
          )
        : await persistCreate(this.eventRepository);

    if (!saved.isPublished && this.isOrganizerScope(actor) && !actor?.permissions?.canPublishEvents) {
      const eventRef = saved.publicId || `#${saved.id}`;
      await this.notificationsService?.notifySuperAdmins(
        {
          type: 'event_approval_needed',
          category: 'approval',
          severity: 'warning',
          title: `Draft event awaiting approval (${eventRef})`,
          message: `“${saved.name}” was created as a draft and requires Super Admin approval to publish.`,
          actionUrl: '/admin/approvals',
          entityRef: eventRef,
          actorName: actor?.email || null,
        },
        actor?.id,
      );
    }

    return {
      ...saved,
      highlightsEnabled: Boolean(saved.highlightsEnabled),
      ...resolveEventState(saved),
    };
  }

  async getPublicPlatformStatus() {
    if (!this.platformSettingsRepository) {
      return {
        bookingsPaused: false,
        maintenanceNotice: '',
      };
    }
    const settings = await this.platformSettingsRepository.findOne({
      where: { id: 1 },
    });
    return {
      bookingsPaused: Boolean(settings?.bookingsPaused),
      maintenanceNotice: settings?.maintenanceNotice?.trim() || '',
    };
  }

  async getEvents(
    options: { includeUnpublished?: boolean; actor?: ActorContext } = {},
  ) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    await this.deactivateExpiredEvents();
    const relations = { passes: true, timeSlots: true, organizer: true, highlights: true } as any;
    const scopedIds = options.includeUnpublished
      ? await this.getScopedEventIds(options.actor)
      : null;
    if (scopedIds && scopedIds.length === 0) {
      return [];
    }
    const where =
      options.includeUnpublished && this.isOrganizerScope(options.actor)
        ? { organizerId: options.actor!.id }
        : options.includeUnpublished && scopedIds
          ? { id: In(scopedIds) }
          : undefined;
    const allEvents = await this.eventRepository.find({
      ...(where ? { where } : {}),
      relations,
    });

    const now = new Date();
    const scopedIdSet = scopedIds ? new Set(scopedIds) : null;
    const visibleEvents = options.includeUnpublished
      ? allEvents.filter(
        (event) =>
          (!this.isOrganizerScope(options.actor)
            || Number(event.organizerId) === Number(options.actor!.id))
          && (!scopedIdSet || scopedIdSet.has(event.id)),
      )
      : allEvents.filter((event) => event.isPublished !== false);

    return visibleEvents.map((event) => this.serializeEventSummary(event, now));
  }

  async getAllDeletedEvents(actor?: ActorContext) {
    const where: any = {
      deletedAt: Not(IsNull()),
      ...(this.isOrganizerScope(actor) ? { organizerId: actor!.id } : {}),
    };
    const allDeletedEvents = await this.eventRepository.find({
      withDeleted: true,
      where,
      relations: {
        passes: true,
        organizer: true,
      } as any,
      order: {
        deletedAt: 'DESC',
      },
    });

    return allDeletedEvents
      .filter(
        (event) =>
          !this.isOrganizerScope(actor)
          || Number(event.organizerId) === Number(actor!.id),
      )
      .map((event) => ({
        id: event.id,
        publicId: event.publicId ?? null,
        name: event.name,
        description: event.description,
        location: event.location,
        startDate: event.startDate,
        endDate: event.endDate,
        isActive: event.isActive,
        organizerId: event.organizerId ?? null,
        organizerPublicId: event.organizer?.publicId ?? null,
        organizerName: this.formatStaffDisplayName(event.organizer),
        deletedAt: event.deletedAt,
      }));
  }

  async getEventById(
    idOrPublicId: number | string,
    options: { includeUnpublished?: boolean; actor?: ActorContext } = {},
  ) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const where = this.buildEventWhere(idOrPublicId);
    await this.expirePendingRegistrations();
    await this.deactivateExpiredEvents();
    const relations = { passes: true, timeSlots: true, organizer: true, highlights: true } as any;
    const event = await this.eventRepository.findOne({
      where,
      relations,
    });

    if (!event || (!options.includeUnpublished && event.isPublished === false)) {
      throw new NotFoundException('Event not found');
    }

    if (options.includeUnpublished) {
      this.assertEventOwnership(event, options.actor);
    }

    const state = resolveEventState(event);
    const sortedHighlights = [...(event.highlights ?? [])]
      .sort((a, b) => (a.sortOrder - b.sortOrder) || (a.id - b.id))
      .map((item) => this.serializeHighlight(item));
    const visibleHighlights = options.includeUnpublished
      ? sortedHighlights
      : event.highlightsEnabled
        ? sortedHighlights.filter((item) => item.isActive)
        : [];

    let analytics:
      | {
          confirmedRegistrations: number;
          pendingRegistrations: number;
          cancelledRegistrations: number;
          confirmedRevenue: number;
          expectedAttendees: number;
          checkedInRegistrations: number;
          partialCheckInRegistrations: number;
          checkedInAttendees: number;
        }
      | undefined;

    if (
      options.includeUnpublished
      && this.registrationRepository
      && typeof this.registrationRepository.find === 'function'
    ) {
      const eventRegs = await this.registrationRepository.find({
        where: { eventId: event.id },
      });
      let confirmedRegistrations = 0;
      let pendingRegistrations = 0;
      let cancelledRegistrations = 0;
      let confirmedRevenue = 0;
      let expectedAttendees = 0;
      let checkedInRegistrations = 0;
      let partialCheckInRegistrations = 0;
      let checkedInAttendees = 0;
      for (const reg of eventRegs) {
        const qty = Math.max(1, Number(reg.quantity ?? 1));
        if (reg.status === 'confirmed') {
          confirmedRegistrations += 1;
          confirmedRevenue += Number(reg.amount ?? 0);
          expectedAttendees += qty;
          const checkedInCount = this.getRegistrationCheckedInCount(reg);
          if (checkedInCount >= qty) {
            checkedInRegistrations += 1;
          } else if (checkedInCount > 0) {
            partialCheckInRegistrations += 1;
          }
          checkedInAttendees += checkedInCount;
        } else if (reg.status === 'pending') {
          pendingRegistrations += 1;
        } else if (reg.status === 'cancelled') {
          cancelledRegistrations += 1;
        }
      }
      analytics = {
        confirmedRegistrations,
        pendingRegistrations,
        cancelledRegistrations,
        confirmedRevenue,
        expectedAttendees,
        checkedInRegistrations,
        partialCheckInRegistrations,
        checkedInAttendees,
      };
    }

    return {
      ...event,
      ...state,
      ...(analytics ? { analytics } : {}),
      publicId: event.publicId ?? null,
      highlightsEnabled: Boolean(event.highlightsEnabled),
      highlights: visibleHighlights,
      highlightsCount: sortedHighlights.filter((item) => item.isActive).length,
      cardImageUrl: event.cardImageUrl ?? null,
      bannerImageUrl: event.bannerImageUrl ?? null,
      organizerId: event.organizerId ?? null,
      organizer: this.serializeOrganizerSummary(event.organizer),
      timeSlots: (event.timeSlots ?? []).map((timeSlot) => ({
        ...timeSlot,
        capacity: (event.passes ?? [])
          .filter((pass) => pass.isActive)
          .reduce((total, pass) => total + pass.totalSlots, 0),
      })),
      passes: (event.passes ?? []).map((pass) => {
        const priceIncreasePercent = event.dynamicPricingEnabled && !event.timeSlotsEnabled
          ? getPriceIncreasePercent(pass.totalSlots, pass.soldSlots)
          : 0;
        return {
          ...pass,
          publicId: pass.publicId ?? null,
          priceIncreasePercent,
          currentPrice: getFinalUnitPrice(Number(pass.price), priceIncreasePercent),
        };
      }),
    };
  }

  async getEventTimeSlots(
    eventIdOrPublicId: number | string,
    slotDate?: string,
    passIdOrPublicId?: number | string,
  ) {
    const where = this.buildEventWhere(eventIdOrPublicId);
    await this.expirePendingRegistrations();
    const event = await this.eventRepository.findOne({
      where,
      relations: { passes: true } as any,
    });
    if (!event) throw new NotFoundException('Event not found');
    if (!event.timeSlotsEnabled) return [];
    const resolvedEventId = event.id;

    let pass: EventPass | undefined;
    if (passIdOrPublicId !== undefined) {
      let passWhere: { id: number; eventId: number } | { publicId: string; eventId: number };
      if (typeof passIdOrPublicId === 'number') {
        if (!Number.isInteger(passIdOrPublicId) || passIdOrPublicId < 1) {
          throw new BadRequestException('Pass ID must be a positive whole number');
        }
        passWhere = { id: passIdOrPublicId, eventId: resolvedEventId };
      } else {
        const parsedPass = parseEntityIdentifier(passIdOrPublicId, PUBLIC_ID_PREFIXES.pass);
        passWhere = parsedPass.id !== undefined
          ? { id: parsedPass.id, eventId: resolvedEventId }
          : { publicId: parsedPass.publicId!, eventId: resolvedEventId };
      }
      const selectedPass = await this.passRepository.findOne({
        where: passWhere,
      });
      if (!selectedPass) throw new NotFoundException('Pass not found for this event');
      if (!selectedPass.isActive) return [];
      pass = selectedPass;
    }

    const capacity = pass
      ? pass.totalSlots
      : (event.passes ?? [])
        .filter((eventPass) => eventPass.isActive)
        .reduce((total, eventPass) => total + eventPass.totalSlots, 0);
    const timeSlots = await this.timeSlotRepository.find({
      where: {
        eventId: resolvedEventId,
        isActive: true,
        ...(slotDate ? { slotDate } : {}),
      },
      order: { slotDate: 'ASC', startTime: 'ASC' },
    });

    const now = new Date();
    const timeZone = this.getEventTimeZone(event);
    return Promise.all(timeSlots
      .filter((timeSlot) => !this.isTimeSlotEnded(timeSlot.slotDate, timeSlot.endTime, timeZone, now))
      .map(async (timeSlot) => {
        const bookedSlots = pass
          ? await this.getBookedSlotsForPassInTimeSlot(
            this.registrationRepository,
            timeSlot.id,
            pass.id,
          )
          : timeSlot.bookedSlots;
        return {
          ...timeSlot,
          capacity,
          bookedSlots,
          remainingCapacity: Math.max(0, capacity - bookedSlots),
          priceIncreasePercent: event.dynamicPricingEnabled
            ? getPriceIncreasePercent(capacity, bookedSlots)
            : 0,
        };
      }));
  }

  async createEventTimeSlot(
    eventIdOrPublicId: number | string,
    dto: CreateEventTimeSlotDto,
    actor?: ActorContext,
  ) {
    const eventWhere = this.buildEventWhere(eventIdOrPublicId);
    return this.dataSource.transaction(async (manager) => {
      const eventRepository = manager.getRepository(EventEntity);
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const event = await eventRepository.findOne({
        where: eventWhere,
        lock: { mode: 'pessimistic_write' },
      });

      if (!event) throw new NotFoundException('Event not found');
      const eventId = event.id;
      this.assertEventOwnership(event, actor);
      this.assertEventNotEndedForOrganizer(event, actor, 'add time slots');
      if (!event.timeSlotsEnabled) {
        throw new BadRequestException('Enable time-slot booking before adding slots');
      }

      const timeZone = this.resolveEventTimeZone(event, dto.timeZone);
      if (!event.timeZone) {
        event.timeZone = timeZone;
        await eventRepository.save(event);
      }
      this.validateSlotDate(event, dto.slotDate);
      this.validateSlotTimes(dto.startTime, dto.endTime);
      this.validateSlotNotInPast(event, dto.slotDate, dto.endTime);
      this.validateSlotWithinEventTimes(
        event,
        dto.slotDate,
        dto.startTime,
        dto.endTime,
      );
      await this.assertNoSlotOverlap(timeSlotRepository, eventId, dto, undefined);

      const timeSlot = timeSlotRepository.create({
        slotDate: dto.slotDate,
        startTime: dto.startTime,
        endTime: dto.endTime,
        eventId,
        isActive: true,
      });
      return timeSlotRepository.save(timeSlot);
    });
  }

  async bulkCreateEventTimeSlots(
    eventIdOrPublicId: number | string,
    dto: BulkCreateTimeSlotsDto,
    actor?: ActorContext,
  ) {
    const eventWhere = this.buildEventWhere(eventIdOrPublicId);
    return this.dataSource.transaction(async (manager) => {
      const eventRepository = manager.getRepository(EventEntity);
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const event = await eventRepository.findOne({
        where: eventWhere,
        lock: { mode: 'pessimistic_write' },
      });

      if (!event) throw new NotFoundException('Event not found');
      const eventId = event.id;
      this.assertEventOwnership(event, actor);
      this.assertEventNotEndedForOrganizer(event, actor, 'add time slots');
      if (!event.timeSlotsEnabled) {
        throw new BadRequestException('Enable time-slot booking before adding slots');
      }

      const timeZone = this.resolveEventTimeZone(event, dto.timeZone);
      if (!event.timeZone) {
        event.timeZone = timeZone;
        await eventRepository.save(event);
      }

      const startDatePart = this.parseStrictDatePart(
        dto.startDate,
        'Start date must be a valid calendar date',
      );
      const endDatePart = this.parseStrictDatePart(
        dto.endDate,
        'End date must be a valid calendar date',
      );
      if (endDatePart < startDatePart) {
        throw new BadRequestException('End date must be on or after the start date');
      }

      const eventStart = this.getDateTimeParts(event.startDate, timeZone);
      const eventEnd = this.getDateTimeParts(event.endDate, timeZone);
      if (startDatePart < eventStart.date || endDatePart > eventEnd.date) {
        throw new BadRequestException(
          'Bulk date range must fall within the event start and end dates',
        );
      }

      this.validateSlotTimes(dto.dayStartTime, dto.dayEndTime);
      const durationMinutes = Number(dto.durationMinutes);
      const breakMinutes = Number(dto.breakMinutes ?? 0);
      if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 480) {
        throw new BadRequestException('Slot duration must be between 15 and 480 minutes');
      }
      if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 180) {
        throw new BadRequestException('Break duration must be between 0 and 180 minutes');
      }

      const dayStartSec = this.timeToSeconds(dto.dayStartTime);
      const dayEndSec = this.timeToSeconds(dto.dayEndTime);
      const durationSec = durationMinutes * 60;
      const stepSec = (durationMinutes + breakMinutes) * 60;
      if (dayStartSec + durationSec > dayEndSec) {
        throw new BadRequestException(
          'Daily time window is shorter than a single slot duration',
        );
      }

      const hasFirstDayOverride = Boolean(dto.firstDayStartTime || dto.firstDayEndTime);
      let firstDayStartSec = dayStartSec;
      let firstDayEndSec = dayEndSec;
      if (hasFirstDayOverride) {
        const startOverride = dto.firstDayStartTime ?? dto.dayStartTime;
        const endOverride = dto.firstDayEndTime ?? dto.dayEndTime;
        this.validateSlotTimes(startOverride, endOverride);
        firstDayStartSec = this.timeToSeconds(startOverride);
        firstDayEndSec = this.timeToSeconds(endOverride);
        if (firstDayStartSec + durationSec > firstDayEndSec) {
          throw new BadRequestException(
            'Opening day custom time window is shorter than a single slot duration',
          );
        }
      }

      const allowedDaysSet = Array.isArray(dto.daysOfWeek) && dto.daysOfWeek.length > 0
        ? new Set(dto.daysOfWeek.map(Number))
        : null;
      const alignBoundaryDays = dto.alignBoundaryDays === true;
      const skipStartedSlots = dto.skipStartedSlots === true;

      const startUtc = new Date(`${startDatePart}T00:00:00.000Z`);
      const endUtc = new Date(`${endDatePart}T00:00:00.000Z`);
      const totalDays = Math.floor((endUtc.getTime() - startUtc.getTime()) / 86_400_000) + 1;
      if (totalDays > 90) {
        throw new BadRequestException(
          'Bulk generation supports up to 90 days at a time',
        );
      }

      const existingSlots = await timeSlotRepository.find({
        where: { eventId, isActive: true },
      });
      const existingByDate = new Map<string, Array<{ start: number; end: number }>>();
      for (const slot of existingSlots) {
        const list = existingByDate.get(slot.slotDate) ?? [];
        list.push({
          start: this.timeToSeconds(slot.startTime),
          end: this.timeToSeconds(slot.endTime),
        });
        existingByDate.set(slot.slotDate, list);
      }

      const formatClock = (seconds: number): string => {
        const hrs = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
      };

      const now = new Date();
      const nowParts = this.getDateTimeParts(now, timeZone);
      const nowSec = this.timeToSeconds(nowParts.time);
      const eventStartSec = this.timeToSeconds(eventStart.time);
      const eventEndSec = this.timeToSeconds(eventEnd.time);
      const toCreate: EventTimeSlot[] = [];
      const skippedReasons = {
        outsideEventHours: 0,
        inPast: 0,
        overlap: 0,
        weekdayExcluded: 0,
      };
      let skippedCount = 0;

      for (let dayOffset = 0; dayOffset < totalDays; dayOffset += 1) {
        const cursorDate = new Date(startUtc.getTime() + dayOffset * 86_400_000);
        const dateKey = cursorDate.toISOString().slice(0, 10);
        const weekday = cursorDate.getUTCDay();

        if (allowedDaysSet && !allowedDaysSet.has(weekday)) {
          skippedReasons.weekdayExcluded += 1;
          continue;
        }

        const occupied = existingByDate.get(dateKey) ?? [];
        const isFirstSelectedDay = dateKey === startDatePart;
        let effectiveStartSec = isFirstSelectedDay && hasFirstDayOverride
          ? firstDayStartSec
          : dayStartSec;
        let effectiveEndSec = isFirstSelectedDay && hasFirstDayOverride
          ? firstDayEndSec
          : dayEndSec;

        if (alignBoundaryDays) {
          if (dateKey === eventStart.date && eventStartSec > effectiveStartSec) {
            effectiveStartSec = eventStartSec;
          }
          if (dateKey === nowParts.date && skipStartedSlots) {
            const roundedNowSec = Math.ceil(nowSec / 300) * 300;
            if (roundedNowSec > effectiveStartSec) {
              effectiveStartSec = roundedNowSec;
            }
          }
          if (dateKey === eventEnd.date && eventEndSec < effectiveEndSec) {
            effectiveEndSec = eventEndSec;
          }
        }

        if (effectiveStartSec + durationSec > effectiveEndSec) {
          if (dateKey < nowParts.date || (dateKey === nowParts.date && effectiveStartSec >= effectiveEndSec)) {
            skippedReasons.inPast += 1;
          } else {
            skippedReasons.outsideEventHours += 1;
          }
          skippedCount += 1;
          continue;
        }

        for (let cursorSec = effectiveStartSec; cursorSec + durationSec <= effectiveEndSec; cursorSec += stepSec) {
          const endSec = cursorSec + durationSec;
          const startStr = formatClock(cursorSec);
          const endStr = formatClock(endSec);

          if (
            (dateKey === eventStart.date && cursorSec < eventStartSec)
            || (dateKey === eventEnd.date && endSec > eventEndSec)
          ) {
            skippedReasons.outsideEventHours += 1;
            skippedCount += 1;
            continue;
          }
          if (
            this.isTimeSlotEnded(dateKey, endStr, timeZone, now)
            || (skipStartedSlots && dateKey === nowParts.date && cursorSec < nowSec)
          ) {
            skippedReasons.inPast += 1;
            skippedCount += 1;
            continue;
          }
          const overlaps = occupied.some(
            (interval) => cursorSec < interval.end && endSec > interval.start,
          );
          if (overlaps) {
            skippedReasons.overlap += 1;
            skippedCount += 1;
            continue;
          }

          if (toCreate.length >= 200) {
            throw new BadRequestException(
              'A single bulk generation can create at most 200 time slots. Narrow the date range or increase slot duration.',
            );
          }

          occupied.push({ start: cursorSec, end: endSec });
          existingByDate.set(dateKey, occupied);
          toCreate.push(
            timeSlotRepository.create({
              slotDate: dateKey,
              startTime: startStr,
              endTime: endStr,
              eventId,
              isActive: true,
            }),
          );
        }
      }

      if (toCreate.length === 0) {
        const reasonHints: string[] = [];
        if (skippedReasons.overlap > 0) reasonHints.push(`${skippedReasons.overlap} overlapped existing active slots`);
        if (skippedReasons.outsideEventHours > 0) reasonHints.push(`${skippedReasons.outsideEventHours} fell outside event start/end hours`);
        if (skippedReasons.inPast > 0) reasonHints.push(`${skippedReasons.inPast} were in the past`);
        if (skippedReasons.weekdayExcluded > 0) reasonHints.push(`${skippedReasons.weekdayExcluded} day(s) excluded by weekday filter`);
        const suffix = reasonHints.length > 0 ? ` (${reasonHints.join(', ')})` : '';
        throw new BadRequestException(
          `No new time slots could be generated${suffix}.`,
        );
      }

      const saved = await timeSlotRepository.save(toCreate);
      return {
        createdCount: saved.length,
        skippedCount,
        skippedReasons,
        slots: saved,
      };
    });
  }

  async updateEventTimeSlot(
    eventIdOrPublicId: number | string,
    timeSlotId: number,
    dto: Partial<CreateEventTimeSlotDto> & { isActive?: boolean },
    actor?: ActorContext,
  ) {
    const eventWhere = this.buildEventWhere(eventIdOrPublicId);
    return this.dataSource.transaction(async (manager) => {
      const eventRepository = manager.getRepository(EventEntity);
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const event = await eventRepository.findOne({
        where: eventWhere,
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) throw new NotFoundException('Event not found');
      const eventId = event.id;
      this.assertEventOwnership(event, actor);
      this.assertEventNotEndedForOrganizer(event, actor, 'update time slots');
      if (!event.timeSlotsEnabled) {
        throw new BadRequestException('Enable time-slot booking before managing slots');
      }

      const timeSlot = await timeSlotRepository.findOne({
        where: { id: timeSlotId, eventId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!timeSlot) throw new NotFoundException('Time slot not found');

      if (dto.isActive !== undefined) {
        if (
          dto.slotDate !== undefined
          || dto.startTime !== undefined
          || dto.endTime !== undefined
        ) {
          throw new BadRequestException(
            'Change a time slot schedule separately from enabling or disabling it',
          );
        }
        if (dto.isActive) {
          this.validateSlotDate(event, timeSlot.slotDate);
          this.validateSlotNotInPast(event, timeSlot.slotDate, timeSlot.endTime);
          await this.assertNoSlotOverlap(
            timeSlotRepository,
            eventId,
            { ...timeSlot, isActive: true },
            timeSlotId,
          );
        }
        timeSlot.isActive = dto.isActive;
        return timeSlotRepository.save(timeSlot);
      }

      const next = { ...timeSlot, ...dto };
      if (timeSlot.bookedSlots > 0 && (
        next.slotDate !== timeSlot.slotDate
        || this.timeToSeconds(next.startTime) !== this.timeToSeconds(timeSlot.startTime)
        || this.timeToSeconds(next.endTime) !== this.timeToSeconds(timeSlot.endTime)
      )) {
        throw new BadRequestException(
          'A time slot with bookings cannot be moved or rescheduled',
        );
      }
      this.validateSlotDate(event, next.slotDate);
      this.validateSlotTimes(next.startTime, next.endTime);
      this.validateSlotNotInPast(event, next.slotDate, next.endTime);
      this.validateSlotWithinEventTimes(
        event,
        next.slotDate,
        next.startTime,
        next.endTime,
      );
      await this.assertNoSlotOverlap(timeSlotRepository, eventId, next, timeSlotId);
      Object.assign(timeSlot, {
        slotDate: dto.slotDate ?? timeSlot.slotDate,
        startTime: dto.startTime ?? timeSlot.startTime,
        endTime: dto.endTime ?? timeSlot.endTime,
        isActive: dto.isActive ?? timeSlot.isActive,
      });
      return timeSlotRepository.save(timeSlot);
    });
  }

  async deleteEventTimeSlot(
    eventIdOrPublicId: number | string,
    timeSlotId: number,
    actor?: ActorContext,
  ) {
    const eventWhere = this.buildEventWhere(eventIdOrPublicId);
    return this.dataSource.transaction(async (manager) => {
      const eventRepository = manager.getRepository(EventEntity);
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const registrationRepository = manager.getRepository(EventRegistration);
      const event = await eventRepository.findOne({
        where: eventWhere,
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) throw new NotFoundException('Event not found');
      const eventId = event.id;
      this.assertEventOwnership(event, actor);
      this.assertEventNotEndedForOrganizer(event, actor, 'remove time slots');

      const timeSlot = await timeSlotRepository.findOne({
        where: { id: timeSlotId, eventId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!timeSlot) throw new NotFoundException('Time slot not found');

      const timeZone = this.getEventTimeZone(event);
      const now = new Date();
      const eventStart = this.getDateTimeParts(event.startDate, timeZone);
      const eventEnd = this.getDateTimeParts(event.endDate, timeZone);
      const slotStartSec = this.timeToSeconds(timeSlot.startTime);
      const slotEndSec = this.timeToSeconds(timeSlot.endTime);
      const eventStartSec = this.timeToSeconds(eventStart.time);
      const eventEndSec = this.timeToSeconds(eventEnd.time);
      const isOutOfRange =
        timeSlot.slotDate < eventStart.date
        || timeSlot.slotDate > eventEnd.date
        || (timeSlot.slotDate === eventStart.date && slotStartSec < eventStartSec)
        || (timeSlot.slotDate === eventEnd.date && slotEndSec > eventEndSec);
      const isEnded = this.isTimeSlotEnded(
        timeSlot.slotDate,
        timeSlot.endTime,
        timeZone,
        now,
      );
      const isArchived = isOutOfRange || isEnded;

      if (isArchived) {
        const pendingReservations = await registrationRepository.count({
          where: {
            timeSlotId,
            status: 'pending',
          },
        });
        if (pendingReservations > 0) {
          throw new BadRequestException(
            'This archived time slot still has pending holds; wait for them to expire before removing it',
          );
        }
        if (typeof registrationRepository.update === 'function') {
          await registrationRepository.update({ timeSlotId }, { timeSlotId: null });
        }
        await timeSlotRepository.remove(timeSlot);
        return { deleted: true as const };
      }

      const activeReservations = await registrationRepository.count({
        where: {
          timeSlotId,
          status: In(['pending', 'confirmed']),
        },
      });
      if (activeReservations > 0 || timeSlot.bookedSlots > 0) {
        throw new BadRequestException(
          'A time slot with active reservations cannot be removed; disable it instead',
        );
      }

      await timeSlotRepository.remove(timeSlot);
      return { deleted: true as const };
    });
  }

  async createPass(
    eventIdOrPublicId: number | string,
    dto: CreateEventPassDto,
    actor?: ActorContext,
  ): Promise<EventPass> {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const event = await this.eventRepository.findOne({
      where: this.buildEventWhere(eventIdOrPublicId),
    });

    if (!event) {
      throw new NotFoundException('Event not found');
    }
    this.assertEventOwnership(event, actor);
    this.assertEventNotEndedForOrganizer(event, actor, 'add passes');

    const pass = this.passRepository.create({
      ...dto,
      event,
      eventId: event.id,
    });

    return this.passRepository.save(pass);
  }

  async reassignEventOrganizer(
    eventIdOrPublicId: number | string,
    organizerId: number,
    actor?: ActorContext,
  ) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }
    const event = await this.eventRepository.findOne({
      where: this.buildEventWhere(eventIdOrPublicId),
      relations: { passes: true, timeSlots: true } as any,
    });
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    const previousOrganizerId = event.organizerId ?? null;
    const resolvedOrganizerId = await this.resolveAssignableOrganizerId(organizerId);
    event.organizerId = resolvedOrganizerId;
    const saved = await this.eventRepository.save(event);
    const organizer =
      resolvedOrganizerId && this.userRepository
        ? await this.userRepository.findOne({ where: { id: resolvedOrganizerId } })
        : null;
    saved.organizer = organizer;

    // Strip the reassigned event from any previous organizer's gate staff explicit assignedEventIds
    if (
      previousOrganizerId
      && previousOrganizerId !== resolvedOrganizerId
      && this.userRepository
      && typeof this.userRepository.find === 'function'
    ) {
      const prevStaffList = await this.userRepository.find({
        where: { managedByAdminId: previousOrganizerId },
      });
      for (const staff of prevStaffList) {
        if (normalizeUserRole(staff.role) !== 'gate_staff') continue;
        const currentAssigned = normalizeAssignedEventIds(staff.permissions?.assignedEventIds);
        if (currentAssigned && currentAssigned.includes(saved.id)) {
          const remaining = currentAssigned.filter((id) => id !== saved.id);
          staff.permissions = {
            ...(staff.permissions as any),
            assignedEventIds: remaining.length > 0 ? remaining : null,
          };
          await this.userRepository.save(staff);
        }
      }
    }
    if (this.auditLogRepository && actor) {
      try {
        const entry = this.auditLogRepository.create({
          actorId: actor.id,
          actorEmail: actor.email ?? null,
          actorName: null,
          actorRole: normalizeUserRole(actor.role) ?? 'super_admin',
          action: 'event_reassigned',
          targetType: 'event',
          targetId: saved.id,
          targetPublicId: saved.publicId ?? null,
          targetLabel: saved.name,
          summary: `Reassigned event "${saved.name}" to ${this.formatStaffDisplayName(organizer) ?? `user #${resolvedOrganizerId}`}`,
          metadata: {
            previousOrganizerId,
            nextOrganizerId: resolvedOrganizerId,
          },
        });
        await this.auditLogRepository.save(entry);
      } catch (error) {
        this.logger.warn('Failed to write event reassignment audit log', error);
      }
    }
    return this.serializeEventSummary(saved);
  }

  async uploadEventImages(
    eventIdOrPublicId: number | string,
    files: {
      cardImage?: UploadedEventImageFile[];
      bannerImage?: UploadedEventImageFile[];
    },
    actor?: ActorContext,
  ) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const cardFile = files?.cardImage?.[0];
    const bannerFile = files?.bannerImage?.[0];

    if (!cardFile && !bannerFile) {
      throw new BadRequestException('Select a card image or banner image to upload');
    }

    const event = await this.eventRepository.findOne({
      where: this.buildEventWhere(eventIdOrPublicId),
      relations: { passes: true, timeSlots: true, organizer: true } as any,
    });

    if (!event) {
      throw new NotFoundException('Event not found');
    }

    this.assertEventOwnership(event, actor);
    this.assertEventNotEndedForOrganizer(event, actor, 'upload event images');

    const previousCardUrl = event.cardImageUrl;
    const previousBannerUrl = event.bannerImageUrl;

    const [uploadedCardUrl, uploadedBannerUrl] = await Promise.all([
      cardFile ? uploadEventImageToCloudinary(event.id, 'card', cardFile) : Promise.resolve(null),
      bannerFile ? uploadEventImageToCloudinary(event.id, 'banner', bannerFile) : Promise.resolve(null),
    ]);

    if (uploadedCardUrl) {
      event.cardImageUrl = uploadedCardUrl;
    }
    if (uploadedBannerUrl) {
      event.bannerImageUrl = uploadedBannerUrl;
    }

    let saved: EventEntity;
    try {
      saved = await this.eventRepository.save(event);
    } catch (error) {
      await Promise.all([
        uploadedCardUrl ? deleteStoredEventImage(uploadedCardUrl) : Promise.resolve(),
        uploadedBannerUrl ? deleteStoredEventImage(uploadedBannerUrl) : Promise.resolve(),
      ]);
      throw error;
    }

    await Promise.all([
      uploadedCardUrl && previousCardUrl && previousCardUrl !== saved.cardImageUrl
        ? deleteStoredEventImage(previousCardUrl)
        : Promise.resolve(),
      uploadedBannerUrl && previousBannerUrl && previousBannerUrl !== saved.bannerImageUrl
        ? deleteStoredEventImage(previousBannerUrl)
        : Promise.resolve(),
    ]);

    return this.serializeEventSummary(saved);
  }

  async removeEventImage(
    eventIdOrPublicId: number | string,
    slot: string,
    actor?: ActorContext,
  ) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }
    if (slot !== 'card' && slot !== 'banner') {
      throw new BadRequestException('Image slot must be "card" or "banner"');
    }

    const event = await this.eventRepository.findOne({
      where: this.buildEventWhere(eventIdOrPublicId),
      relations: { passes: true, timeSlots: true, organizer: true } as any,
    });

    if (!event) {
      throw new NotFoundException('Event not found');
    }
    this.assertEventOwnership(event, actor);
    this.assertEventNotEndedForOrganizer(event, actor, 'remove event images');

    const previousUrl = slot === 'card' ? event.cardImageUrl : event.bannerImageUrl;
    if (slot === 'card') {
      event.cardImageUrl = null;
    } else {
      event.bannerImageUrl = null;
    }

    const saved = await this.eventRepository.save(event);
    await deleteStoredEventImage(previousUrl);
    return this.serializeEventSummary(saved);
  }

  async deleteEvent(id: number): Promise<{ deleted: true }> {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const result = await this.eventRepository.delete(id);

    if (result.affected === 0) {
      throw new NotFoundException('Event not found');
    }

    return { deleted: true };
  }

  async duplicateEvent(idOrPublicId: number | string, actor?: ActorContext) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const source = await this.eventRepository.findOne({
      where: this.buildEventWhere(idOrPublicId),
      relations: { passes: true } as any,
    });

    if (!source) {
      throw new NotFoundException('Event not found');
    }

    this.assertEventOwnership(source, actor);

    const sourceStart = new Date(source.startDate);
    const sourceEnd = new Date(source.endDate);
    const rawDurationMs =
      !Number.isNaN(sourceStart.getTime()) && !Number.isNaN(sourceEnd.getTime())
        ? sourceEnd.getTime() - sourceStart.getTime()
        : 0;
    const durationMs = rawDurationMs >= 60 * 60 * 1000 ? rawDurationMs : 8 * 60 * 60 * 1000;

    const nextStart = new Date();
    nextStart.setUTCDate(nextStart.getUTCDate() + 7);
    nextStart.setUTCHours(9, 0, 0, 0);
    const nextEnd = new Date(nextStart.getTime() + durationMs);

    const permissions = this.isOrganizerScope(actor)
      ? normalizeOrganizerPermissions(actor!.permissions)
      : null;

    const baseName = `${source.name} (Copy)`;
    const clonedName = baseName.length > 255 ? `${source.name.slice(0, 248)} (Copy)` : baseName;

    const createdEventId = await this.dataSource.transaction(async (manager) => {
      const eventRepo = manager.getRepository(EventEntity);
      const passRepo = manager.getRepository(EventPass);
      const userRepo = manager.getRepository(User);

      await this.assertMaxActiveEventsQuota(actor, {
        targetIsPublished: false,
        eventRepo,
        userRepo,
        lockOrganizerRow: true,
      });

      const clone = eventRepo.create({
        name: clonedName,
        description: source.description,
        location: source.location,
        startDate: nextStart,
        endDate: nextEnd,
        bookingStartDate: null,
        bookingEndDate: null,
        bookingMode: 'auto',
        isPublished: false,
        isActive: true,
        timeZone: source.timeZone || 'UTC',
        timeSlotsEnabled: permissions
          ? Boolean(source.timeSlotsEnabled && permissions.canUseTimeSlots)
          : Boolean(source.timeSlotsEnabled),
        dynamicPricingEnabled: permissions
          ? Boolean(source.dynamicPricingEnabled && permissions.canUseDynamicPricing)
          : Boolean(source.dynamicPricingEnabled),
        highlightsEnabled: false,
        cardImageUrl: source.cardImageUrl ?? null,
        bannerImageUrl: source.bannerImageUrl ?? null,
        organizerId: this.isOrganizerScope(actor)
          ? actor!.id
          : (source.organizerId ?? actor?.id ?? null),
      });

      const savedEvent = await eventRepo.save(clone);

      const sourcePasses = Array.isArray(source.passes)
        ? source.passes.filter((pass) => !pass.deletedAt)
        : [];
      for (const pass of sourcePasses) {
        const clonedPass = passRepo.create({
          name: pass.name,
          description: pass.description,
          price: pass.price,
          totalSlots: pass.totalSlots,
          soldSlots: 0,
          isActive: pass.isActive !== false,
          eventId: savedEvent.id,
        });
        await passRepo.save(clonedPass);
      }

      return savedEvent.id;
    });

    return this.getEventById(createdEventId, {
      includeUnpublished: true,
      actor,
    });
  }

  async updateEvent(
    idOrPublicId: number | string,
    dto: Partial<CreateEventDto>,
    actor?: ActorContext,
  ) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const event = await this.eventRepository.findOne({
      where: this.buildEventWhere(idOrPublicId),
    });

    if (!event) {
      throw new NotFoundException('Event not found');
    }
    const id = event.id;
    const wasEnded = new Date(event.endDate) <= new Date();
    const wasPublished = event.isPublished !== false;
    this.assertEventOwnership(event, actor);
    this.assertEventNotEndedForOrganizer(event, actor, 'edit an ended event');

    this.assertOrganizerEventFeatures(
      {
        isPublished:
          dto.isPublished === true && event.isPublished === false ? true : undefined,
        timeSlotsEnabled:
          dto.timeSlotsEnabled === true && !event.timeSlotsEnabled ? true : undefined,
        dynamicPricingEnabled:
          dto.dynamicPricingEnabled === true && !event.dynamicPricingEnabled
            ? true
            : undefined,
      },
      actor,
    );

    if (event.timeSlotsEnabled && dto.timeSlotsEnabled === false) {
      const activeTimedRegistrations = await this.registrationRepository.count({
        where: {
          eventId: id,
          timeSlotId: Not(IsNull()),
          status: In(['pending', 'confirmed']),
        },
      });
      const slotsWithBookings = this.timeSlotRepository
        ? await this.timeSlotRepository.find({ where: { eventId: id } })
        : [];
      if (activeTimedRegistrations > 0 || slotsWithBookings.some((slot) => slot.bookedSlots > 0)) {
        throw new BadRequestException(
          'Time-slot booking cannot be disabled while active reservations exist; disable individual slots instead',
        );
      }
    }

    const timeZone = dto.timeZone === undefined
      ? undefined
      : this.validateTimeZone(dto.timeZone);
    const nextBookingStartDate = this.parseOptionalTimestamp(
      dto.bookingStartDate,
      'Booking open time',
    );
    const nextBookingEndDate = this.parseOptionalTimestamp(
      dto.bookingEndDate,
      'Booking close time',
    );
    const {
      bookingStartDate: _rawBookingStartDate,
      bookingEndDate: _rawBookingEndDate,
      bookingMode: rawBookingMode,
      isPublished: rawIsPublished,
      organizerId: rawOrganizerId,
      highlightsEnabled: _ignoredHighlightsEnabled,
      highlightsPassword: _ignoredHighlightsPassword,
      ...restDto
    } = dto;

    Object.assign(event, restDto);
    if (timeZone !== undefined) event.timeZone = timeZone;
    if (nextBookingStartDate !== undefined) event.bookingStartDate = nextBookingStartDate;
    if (nextBookingEndDate !== undefined) event.bookingEndDate = nextBookingEndDate;
    if (rawBookingMode !== undefined) event.bookingMode = rawBookingMode;
    if (rawIsPublished !== undefined) event.isPublished = rawIsPublished;
    if (rawOrganizerId !== undefined && !this.isOrganizerScope(actor)) {
      event.organizerId = await this.resolveAssignableOrganizerId(rawOrganizerId, actor);
    }

    const start = new Date(event.startDate);
    const end = new Date(event.endDate);

    if (dto.startDate !== undefined || dto.endDate !== undefined) {
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        throw new BadRequestException('Start and end dates must be valid timestamps');
      }

      if (end <= start) {
        throw new BadRequestException('End time must be after start time');
      }

      if (this.timeSlotRepository) {
        const activeTimeSlots = await this.timeSlotRepository.find({
          where: { eventId: id, isActive: true },
        });
        for (const timeSlot of activeTimeSlots) {
          this.validateSlotDate(event, timeSlot.slotDate, true);
          this.validateSlotWithinEventTimes(
            event,
            timeSlot.slotDate,
            timeSlot.startTime,
            timeSlot.endTime,
          );
        }
      }

      event.isActive = end > new Date();
    }

    const willBeNonEnded = !Number.isNaN(end.getTime()) && end > new Date();
    const isPublishingDraft = !wasPublished && event.isPublished !== false;
    if (
      this.isOrganizerScope(actor)
      && willBeNonEnded
      && (isPublishingDraft || wasEnded)
    ) {
      await this.assertMaxActiveEventsQuota(actor, {
        excludeEventId: id,
        targetIsPublished: event.isPublished !== false,
      });
    }

    if (
      dto.startDate !== undefined ||
      dto.endDate !== undefined ||
      nextBookingStartDate !== undefined ||
      nextBookingEndDate !== undefined ||
      rawBookingMode !== undefined
    ) {
      this.validateBookingControls({
        endDate: end,
        bookingStartDate: event.bookingStartDate ? new Date(event.bookingStartDate) : null,
        bookingEndDate: event.bookingEndDate ? new Date(event.bookingEndDate) : null,
        bookingMode: rawBookingMode,
      });
    }

    const saved = await this.eventRepository.save(event);
    return {
      ...saved,
      ...resolveEventState(saved),
    };
  }

  async getPasses(eventIdOrPublicId: number | string): Promise<EventPass[]> {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const where = this.buildEventWhere(eventIdOrPublicId);
    const event = await this.eventRepository.findOne({ where });

    if (!event) {
      throw new NotFoundException('Event not found');
    }

    const passes = await this.passRepository.find({ where: { eventId: event.id } });
    return passes;
  }

  async getDeletedPasses(actor?: ActorContext) {
    const ownedIds = this.isOrganizerScope(actor)
      ? new Set(await this.getOwnedEventIds(actor!))
      : null;

    const deletedPasses = await this.passRepository.find({
      withDeleted: true,
      where: {
        deletedAt: Not(IsNull()),
      },
      relations: {
        event: {
          organizer: true,
        },
      } as any,
      order: {
        deletedAt: 'DESC',
      },
    });

    return deletedPasses
      .filter((pass) => !ownedIds || ownedIds.has(pass.eventId))
      .map((pass) => ({
        id: pass.id,
        publicId: pass.publicId ?? null,
        name: pass.name,
        description: pass.description,
        price: pass.price,
        totalSlots: pass.totalSlots,
        soldSlots: pass.soldSlots,
        eventId: pass.eventId,
        eventPublicId: pass.event?.publicId ?? null,
        eventName: pass.event?.name ?? 'Deleted event',
        organizerId: pass.event?.organizerId ?? null,
        organizerPublicId: pass.event?.organizer?.publicId ?? null,
        organizerName: this.formatStaffDisplayName(pass.event?.organizer),
        deletedAt: pass.deletedAt,
        deletedWithEvent: pass.deletedWithEvent,
        deletionType: pass.deletedWithEvent
          ? 'event'
          : 'individual',
      }));
  }

  async updatePass(
    eventIdOrPublicId: number | string,
    passIdOrPublicId: number | string,
    dto: Partial<CreateEventPassDto>,
    actor?: ActorContext,
  ): Promise<EventPass> {
    const eventId = await this.resolveEventId(eventIdOrPublicId);
    const passId = await this.resolvePassId(passIdOrPublicId);
    const pass = await this.passRepository.findOne({
      where: { id: passId, eventId },
      relations: { event: true } as any,
    });

    if (!pass) {
      throw new NotFoundException('Pass not found for this event');
    }
    this.assertEventOwnership(pass.event, actor);
    this.assertEventNotEndedForOrganizer(pass.event, actor, 'modify passes');

    if (
      dto.totalSlots !== undefined
      && !pass.event?.timeSlotsEnabled
      && Number(dto.totalSlots) < Number(pass.soldSlots || 0)
    ) {
      throw new BadRequestException(
        `Total slots cannot be less than already sold slots (${pass.soldSlots})`,
      );
    }

    Object.assign(pass, dto);
    return this.passRepository.save(pass);
  }

  async deletePass(eventId: number, passId: number): Promise<{ deleted: true }> {
    const result = await this.passRepository.delete({ id: passId, eventId });

    if (result.affected === 0) {
      throw new NotFoundException('Pass not found for this event');
    }

    return { deleted: true };
  }

  async findRegistrationsByEvent(
    eventIdOrPublicId: number | string,
    actor?: ActorContext,
  ) {
    const parsedEvent = parseEntityIdentifier(eventIdOrPublicId, PUBLIC_ID_PREFIXES.event);
    let resolvedEventId = parsedEvent.id;

    if (
      resolvedEventId === undefined
      || (this.isOrganizerScope(actor) && this.eventRepository)
    ) {
      if (!this.eventRepository) {
        throw new Error('Event repository is not configured');
      }
      const event = await this.eventRepository.findOne({
        where:
          parsedEvent.id !== undefined
            ? { id: parsedEvent.id }
            : { publicId: parsedEvent.publicId! },
        withDeleted: true,
      });
      if (!event) {
        throw new NotFoundException('Event not found');
      }
      if (this.isOrganizerScope(actor)) {
        this.assertEventOwnership(event, actor);
      }
      resolvedEventId = event.id;
    }

    const registrationData = await this.registrationRepository.find({
      where: { eventId: resolvedEventId },
      relations: { event: true, pass: true, timeSlot: true } as any,
      order: { createdAt: 'DESC' },
    });

    const deletedPasses = await this.passRepository.find({
      withDeleted: true,
      where: { deletedAt: Not(IsNull()) },
    });
    const deletedPassById = new Map(
      deletedPasses.map((pass) => [pass.id, pass]),
    );

    return registrationData.map((registration) => {
      const checkIn = this.getRegistrationCheckInMeta(registration);
      return {
        id: registration.id,
        publicId: registration.publicId ?? null,
        attendeeName: registration.attendeeName,
        email: registration.email,
        phone: registration.phone,
        quantity: registration.quantity,
        status: registration.status,
        isCheckedIn: checkIn.isCheckedIn,
        checkedInCount: checkIn.checkedInCount,
        remainingCheckInCount: checkIn.remainingCheckInCount,
        checkInStatus: checkIn.checkInStatus,
        scanCount: Number(registration.scanCount ?? 0),
        createdAt: registration.createdAt,
        selectedDate: registration.selectedDate,
        slotStartTime: registration.slotStartTimeSnapshot,
        slotEndTime: registration.slotEndTimeSnapshot,
        holdExpiresAt: registration.holdExpiresAt,
        amount: registration.amount,
        basePriceSnapshot: registration.basePriceSnapshot,
        priceIncreasePercentSnapshot: registration.priceIncreasePercentSnapshot,
        passName:
          (registration.passNameSnapshot &&
            registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : undefined) ??
          (registration.pass?.name !== 'Deleted pass'
            ? registration.pass?.name
          : undefined) ??
        (registration.passId
          ? deletedPassById.get(registration.passId)?.name
          : undefined) ??
        'Deleted pass',
      passPrice:
        registration.passPriceSnapshot ??
        registration.pass?.price ??
        (registration.passId
          ? deletedPassById.get(registration.passId)?.price
          : undefined),
      eventNameSnapshot: registration.eventNameSnapshot,
      passNameSnapshot: registration.passNameSnapshot,
      passPriceSnapshot: registration.passPriceSnapshot,
      event: registration.event
        ? {
          id: registration.event.id,
          publicId: registration.event.publicId ?? null,
          name: registration.eventNameSnapshot ??
            registration.event?.name ??
            'Deleted event',
        }
        : {
          id: null,
          publicId: null,
          name: registration.eventNameSnapshot ?? 'Deleted event',
        },
      pass: registration.pass
        ? {
          id: registration.pass.id,
          publicId: registration.pass.publicId ?? null,
          name: (registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : null) ??
            registration.pass?.name ??
            (registration.passId ? deletedPassById.get(registration.passId)?.name : undefined) ??
            'Deleted pass',
          price: registration.passPriceSnapshot ??
            registration.pass.price ??
            (registration.passId ? deletedPassById.get(registration.passId)?.price : undefined),
        }
        : {
          id: null,
          publicId: null,
          name: (registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : null) ??
            (registration.passId ? deletedPassById.get(registration.passId)?.name : undefined) ??
            'Deleted pass',
          price: registration.passPriceSnapshot ??
            (registration.passId ? deletedPassById.get(registration.passId)?.price : undefined),
        },
      };
    });

  }

  async getAdminDashboardSummary(actor?: ActorContext) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    await this.deactivateExpiredEvents();
    const isOrganizer = this.isOrganizerScope(actor);

    if (isOrganizer) {
      const ownedEvents = await this.eventRepository.find({
        where: { organizerId: actor!.id },
        relations: { passes: true, timeSlots: true } as any,
      });
      const allOwnedIds = await this.getOwnedEventIds(actor!);
      const now = new Date();
      const resolvedStates = ownedEvents.map((event) => ({
        event,
        state: resolveEventState(event, now),
      }));
      const permissions = normalizeOrganizerPermissions(actor!.permissions);
      const nonEndedOwned = ownedEvents.filter((event) => {
        const end = new Date(event.endDate);
        return !Number.isNaN(end.getTime()) && end > now;
      });
      const publishedActiveEvents = nonEndedOwned
        .filter((event) => event.isPublished !== false)
        .sort((a, b) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime());
      const draftActiveEvents = nonEndedOwned.filter((event) => event.isPublished === false);
      const activeQuotaUsed = publishedActiveEvents.length;
      const draftQuotaUsed = draftActiveEvents.length;
      const totalNonEndedQuotaUsed = nonEndedOwned.length;
      const extraDraftQuota = permissions.maxActiveEvents !== null ? 1 : null;
      const nextSlotEvent = publishedActiveEvents[0] ?? null;
      const nextQuotaSlotOpensAt = nextSlotEvent ? new Date(nextSlotEvent.endDate).toISOString() : null;
      const nextQuotaSlotEventName = nextSlotEvent?.name ?? null;
      const endedArchivedCount = ownedEvents.length - nonEndedOwned.length;
      const liveOrUpcomingEntries = resolvedStates.filter(
        ({ state }) => state.eventPhase !== 'ended',
      );
      const eventsWithoutPasses = liveOrUpcomingEntries
        .filter(({ event }) => {
          const activePasses = Array.isArray(event.passes)
            ? event.passes.filter((pass) => pass.isActive !== false)
            : [];
          return activePasses.length === 0;
        })
        .map(({ event }) => ({
          id: event.id,
          publicId: event.publicId ?? null,
          name: event.name,
        }));
      const eventsWithoutTimeSlots = liveOrUpcomingEntries
        .filter(({ event }) => {
          if (!event.timeSlotsEnabled) return false;
          const activeSlots = Array.isArray(event.timeSlots)
            ? event.timeSlots.filter((slot) => slot.isActive !== false)
            : [];
          return activeSlots.length === 0;
        })
        .map(({ event }) => ({
          id: event.id,
          publicId: event.publicId ?? null,
          name: event.name,
        }));
      const draftsAwaitingApproval = !permissions.canPublishEvents
        ? liveOrUpcomingEntries
            .filter(({ state }) => state.bookingState === 'draft')
            .map(({ event }) => ({
              id: event.id,
              publicId: event.publicId ?? null,
              name: event.name,
            }))
        : [];

      if (allOwnedIds.length === 0) {
        return {
          totalEvents: 0,
          totalPasses: 0,
          totalSoldSlots: 0,
          totalRegistrations: 0,
          confirmedRegistrations: 0,
          pendingRegistrations: 0,
          cancelledRegistrations: 0,
          checkedInRegistrations: 0,
          checkedInAttendees: 0,
          totalExpectedAttendees: 0,
          totalRevenue: 0,
          upcomingEvents: 0,
          scheduledUpcomingEvents: 0,
          activeEvents: 0,
          ongoingEvents: 0,
          closedEvents: 0,
          draftEvents: 0,
          endedEvents: 0,
          activeQuotaUsed: 0,
          draftQuotaUsed: 0,
          totalNonEndedQuotaUsed: 0,
          maxActiveEvents: permissions.maxActiveEvents,
          extraDraftQuota,
          nextQuotaSlotOpensAt: null,
          nextQuotaSlotEventName: null,
          endedArchivedCount: 0,
          eventsWithoutPasses: [],
          eventsWithoutTimeSlots: [],
          draftsAwaitingApproval: [],
        };
      }

      const [passCount, soldSlots, registrationCount, revenue, scopedRegistrations] = await Promise.all([
        this.passRepository.count({ where: { eventId: In(allOwnedIds) } }),
        this.passRepository
          .createQueryBuilder('pass')
          .select('SUM(pass.soldSlots)', 'totalSoldSlots')
          .where('pass.eventId IN (:...eventIds)', { eventIds: allOwnedIds })
          .getRawOne(),
        this.registrationRepository.count({ where: { eventId: In(allOwnedIds) } }),
        this.registrationRepository
          .createQueryBuilder('registration')
          .select('SUM(registration.amount)', 'totalRevenue')
          .where('registration.status = :status', { status: 'confirmed' })
          .andWhere('registration.eventId IN (:...eventIds)', { eventIds: allOwnedIds })
          .getRawOne(),
        typeof this.registrationRepository.find === 'function'
          ? this.registrationRepository.find({
              where: { eventId: In(allOwnedIds) },
            })
          : Promise.resolve([] as EventRegistration[]),
      ]);

      let confirmedRegistrations = 0;
      let pendingRegistrations = 0;
      let cancelledRegistrations = 0;
      let checkedInRegistrations = 0;
      let checkedInAttendees = 0;
      let totalExpectedAttendees = 0;
      for (const reg of scopedRegistrations) {
        const qty = Math.max(1, Number(reg.quantity ?? 1));
        if (reg.status === 'confirmed') {
          confirmedRegistrations += 1;
          totalExpectedAttendees += qty;
          const checkedInCount = this.getRegistrationCheckedInCount(reg);
          if (checkedInCount >= qty) {
            checkedInRegistrations += 1;
          }
          checkedInAttendees += checkedInCount;
        } else if (reg.status === 'pending') {
          pendingRegistrations += 1;
        } else if (reg.status === 'cancelled') {
          cancelledRegistrations += 1;
        }
      }

      return {
        totalEvents: ownedEvents.length,
        totalPasses: passCount,
        totalSoldSlots: Number(soldSlots?.totalSoldSlots ?? 0),
        totalRegistrations: registrationCount,
        confirmedRegistrations,
        pendingRegistrations,
        cancelledRegistrations,
        checkedInRegistrations,
        checkedInAttendees,
        totalExpectedAttendees,
        totalRevenue: Number(revenue?.totalRevenue ?? 0),
        upcomingEvents: resolvedStates.filter(
          ({ state }) => state.bookingState === 'upcoming',
        ).length,
        scheduledUpcomingEvents: resolvedStates.filter(
          ({ state }) => state.eventPhase === 'upcoming' && state.isPublished,
        ).length,
        activeEvents: resolvedStates.filter(
          ({ state }) => state.bookingState === 'active',
        ).length,
        ongoingEvents: resolvedStates.filter(
          ({ state }) => state.eventPhase === 'ongoing' && state.isPublished,
        ).length,
        closedEvents: resolvedStates.filter(
          ({ state }) => state.bookingState === 'closed' || state.bookingState === 'sold_out',
        ).length,
        draftEvents: resolvedStates.filter(
          ({ state }) => state.bookingState === 'draft',
        ).length,
        endedEvents: resolvedStates.filter(
          ({ state }) => state.bookingState === 'ended',
        ).length,
        activeQuotaUsed,
        draftQuotaUsed,
        totalNonEndedQuotaUsed,
        maxActiveEvents: permissions.maxActiveEvents,
        extraDraftQuota,
        nextQuotaSlotOpensAt,
        nextQuotaSlotEventName,
        endedArchivedCount,
        eventsWithoutPasses,
        eventsWithoutTimeSlots,
        draftsAwaitingApproval,
      };
    }

    const [events, passCount, soldSlots, registrationCount, revenue] = await Promise.all([
      this.eventRepository.find({ relations: { passes: true, timeSlots: true } as any }),
      this.passRepository.count(),
      this.passRepository
        .createQueryBuilder('pass')
        .select('SUM(pass.soldSlots)', 'totalSoldSlots')
        .getRawOne(),
      this.registrationRepository.count(),
      this.registrationRepository
        .createQueryBuilder('registration')
        .select('SUM(registration.amount)', 'totalRevenue')
        .where('registration.status = :status', { status: 'confirmed' })
        .getRawOne(),
    ]);

    const totalEventRevenue = Number(revenue?.totalRevenue ?? 0);
    const totalSoldSlots = Number(soldSlots?.totalSoldSlots ?? 0);
    const now = new Date();
    const resolvedStates = events.map((event) => resolveEventState(event, now));

    return {
      totalEvents: events.length,
      totalPasses: passCount,
      totalSoldSlots,
      totalRegistrations: registrationCount,
      totalRevenue: totalEventRevenue,
      upcomingEvents: resolvedStates.filter(
        (state) => state.bookingState === 'upcoming',
      ).length,
      scheduledUpcomingEvents: resolvedStates.filter(
        (state) => state.eventPhase === 'upcoming' && state.isPublished,
      ).length,
      activeEvents: resolvedStates.filter(
        (state) => state.bookingState === 'active',
      ).length,
      ongoingEvents: resolvedStates.filter(
        (state) => state.eventPhase === 'ongoing' && state.isPublished,
      ).length,
      closedEvents: resolvedStates.filter(
        (state) => state.bookingState === 'closed' || state.bookingState === 'sold_out',
      ).length,
      draftEvents: resolvedStates.filter(
        (state) => state.bookingState === 'draft',
      ).length,
      endedEvents: resolvedStates.filter(
        (state) => state.bookingState === 'ended',
      ).length,
    };
  }

  async createRegistration(
    dto: CreateRegistrationDto & { eventId: number | string },
    userId: number,
  ): Promise<EventRegistration> {
    if (!userId) {
      throw new BadRequestException('User ID is required for registration');
    }
    if (!Number.isInteger(dto.quantity) || dto.quantity < 1) {
      throw new BadRequestException('Quantity must be at least 1');
    }

    let bookingHoldMinutes = 15;
    if (this.platformSettingsRepository) {
      const settings = await this.platformSettingsRepository.findOne({ where: { id: 1 } });
      if (settings?.bookingsPaused) {
        throw new ServiceUnavailableException(
          settings.maintenanceNotice?.trim()
            || 'Ticket bookings are temporarily paused for platform maintenance. Please try again shortly.',
        );
      }
      if (
        settings?.maxTicketsPerBooking
        && dto.quantity > settings.maxTicketsPerBooking
      ) {
        throw new BadRequestException(
          `You can book at most ${settings.maxTicketsPerBooking} ticket${settings.maxTicketsPerBooking === 1 ? '' : 's'} per registration`,
        );
      }
      if (settings?.bookingHoldMinutes && settings.bookingHoldMinutes >= 5) {
        bookingHoldMinutes = settings.bookingHoldMinutes;
      }
    }

    const eventWhere = this.buildEventWhere(dto.eventId);
    await this.expirePendingRegistrations();

    return this.dataSource.transaction(async (manager) => {
      const eventRepository = manager.getRepository(EventEntity);
      const passRepository = manager.getRepository(EventPass);
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const registrationRepository = manager.getRepository(EventRegistration);

      const now = new Date();
      const event = await eventRepository.findOne({
        where: eventWhere,
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) throw new NotFoundException('Event not found');
      const eventState = resolveEventState(event, now);
      if (!eventState.canBook) {
        throw new BadRequestException(eventState.bookingMessage);
      }

      if (typeof dto.selectedDate !== 'string') {
        throw new BadRequestException('Selected registration date must be valid');
      }
      const selectedDatePart = this.parseStrictDatePart(
        dto.selectedDate,
        'Selected registration date must be valid',
      );
      const timeZone = this.getEventTimeZone(event);
      const eventStartPart = this.getDateTimeParts(event.startDate, timeZone).date;
      const eventEndPart = this.getDateTimeParts(event.endDate, timeZone).date;
      const todayPart = this.getDateTimeParts(now, timeZone).date;
      if (selectedDatePart < eventStartPart || selectedDatePart > eventEndPart) {
        throw new BadRequestException(
          'Selected registration date must be between the event start and end date',
        );
      }
      if (selectedDatePart < todayPart) {
        throw new BadRequestException(
          'Selected registration date cannot be in the past',
        );
      }

      let timeSlot: EventTimeSlot | null = null;
      let bookedSlotsForPass = 0;
      let pass: EventPass | null = null;
      if (event.timeSlotsEnabled) {
        if (
          typeof dto.timeSlotId !== 'number'
          || !Number.isInteger(dto.timeSlotId)
          || dto.timeSlotId < 1
        ) {
          throw new BadRequestException('Choose an available time slot');
        }
        this.validateSlotDate(event, selectedDatePart);
        timeSlot = await timeSlotRepository.findOne({
          where: {
            id: dto.timeSlotId,
            eventId: event.id,
            isActive: true,
          },
          lock: { mode: 'pessimistic_write' },
        });
        if (!timeSlot || timeSlot.slotDate !== selectedDatePart) {
          throw new BadRequestException('The selected time slot is not available for this date');
        }
        if (this.isTimeSlotEnded(timeSlot.slotDate, timeSlot.endTime, timeZone, now)) {
          throw new BadRequestException('The selected time slot has already ended');
        }
        this.validateSlotWithinEventTimes(
          event,
          timeSlot.slotDate,
          timeSlot.startTime,
          timeSlot.endTime,
        );
        pass = await passRepository.findOne({
          where: { id: dto.passId, eventId: event.id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!pass) throw new NotFoundException('Pass not found for this event');
        if (!pass.isActive) {
          throw new BadRequestException('This pass is not available for registration');
        }
        bookedSlotsForPass = await this.getBookedSlotsForPassInTimeSlot(
          registrationRepository,
          timeSlot.id,
          pass.id,
        );
        if (pass.totalSlots - bookedSlotsForPass < dto.quantity) {
          throw new BadRequestException('Not enough places remain in the selected time slot');
        }
      } else if (dto.timeSlotId !== undefined && dto.timeSlotId !== null) {
        throw new BadRequestException('This event does not use time-slot booking');
      }

      if (!pass) {
        pass = await passRepository.findOne({
          where: { id: dto.passId, eventId: event.id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!pass) throw new NotFoundException('Pass not found for this event');
        if (!pass.isActive) {
          throw new BadRequestException('This pass is not available for registration');
        }
      }

      const remainingPassSlots = pass.totalSlots - pass.soldSlots;
      if (!timeSlot && dto.quantity > remainingPassSlots) {
        throw new BadRequestException(
          `Only ${Math.max(0, remainingPassSlots)} slots left for ${pass.name}`,
        );
      }

      const basePrice = Number(pass.price);
      const priceIncreasePercent = event.dynamicPricingEnabled
        ? getPriceIncreasePercent(
          pass.totalSlots,
          timeSlot ? bookedSlotsForPass : pass.soldSlots,
        )
        : 0;
      const unitPrice = getFinalUnitPrice(basePrice, priceIncreasePercent);

      pass.soldSlots += dto.quantity;
      await passRepository.save(pass);
      if (timeSlot) {
        timeSlot.bookedSlots += dto.quantity;
        await timeSlotRepository.save(timeSlot);
      }

      const defaultHoldUntil = now.getTime() + bookingHoldMinutes * 60 * 1000;
      const eventEndMs = new Date(event.endDate).getTime();
      const slotEndMs = timeSlot
        ? this.localDateTimeToUtc(timeSlot.slotDate, timeSlot.endTime, timeZone).getTime()
        : Number.POSITIVE_INFINITY;
      const maxHoldUntil = Math.min(
        defaultHoldUntil,
        Number.isNaN(eventEndMs) ? defaultHoldUntil : eventEndMs,
        Number.isNaN(slotEndMs) ? defaultHoldUntil : slotEndMs,
      );
      const holdExpiresAt = new Date(Math.max(now.getTime() + 1000, maxHoldUntil));
      const registration = registrationRepository.create({
        ...dto,
        selectedDate: selectedDatePart,
        userId,
        amount: unitPrice * dto.quantity,
        status: 'pending',
        holdExpiresAt,
        eventId: event.id,
        event,
        passId: pass.id,
        pass,
        timeSlotId: timeSlot?.id ?? null,
        timeSlot,
        slotStartTimeSnapshot: timeSlot?.startTime ?? null,
        slotEndTimeSnapshot: timeSlot?.endTime ?? null,
        eventNameSnapshot: event.name,
        passNameSnapshot: pass.name,
        passPriceSnapshot: String(unitPrice),
        basePriceSnapshot: String(basePrice),
        priceIncreasePercentSnapshot: priceIncreasePercent,
        qrToken: randomUUID(),
      });

      const savedRegistration = await registrationRepository.save(registration);
      const regRef = savedRegistration.publicId || `#${savedRegistration.id}`;
      await this.notificationsService?.notifyUser(userId, {
        type: 'booking_pending',
        category: 'booking',
        severity: 'info',
        title: `Reservation created (${regRef})`,
        message: `Your hold for ${event.name} (${dto.quantity} ${dto.quantity === 1 ? 'pass' : 'passes'}) is active. Complete payment to unlock your QR pass.`,
        actionUrl: `/registrations/${regRef}`,
        entityRef: regRef,
      });
      if (event.organizerId && event.organizerId !== userId) {
        await this.notificationsService?.notifyUser(event.organizerId, {
          type: 'new_registration',
          category: 'booking',
          severity: 'info',
          title: `New reservation (${regRef})`,
          message: `${savedRegistration.attendeeName} reserved ${dto.quantity} ${dto.quantity === 1 ? 'pass' : 'passes'} for ${event.name} (pending payment).`,
          actionUrl: `/admin/registrations/${regRef}`,
          entityRef: regRef,
          actorName: savedRegistration.attendeeName,
        });
      }
      return savedRegistration;
    });
  }

  async cancelPendingRegistration(
    registrationIdOrPublicId: number | string,
    userId: number,
  ) {
    const regWhere = this.buildRegistrationWhere(registrationIdOrPublicId);
    return this.dataSource.transaction(async (manager) => {
      const registrationRepository = manager.getRepository(EventRegistration);
      const registration = await registrationRepository.findOne({
        where: { ...regWhere, userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!registration) throw new NotFoundException('Registration not found');
      if (registration.status !== 'pending') {
        throw new BadRequestException('Only pending registrations can be cancelled');
      }

      registration.status = 'cancelled';
      const saved = await registrationRepository.save(registration);
      await this.releaseRegistrationInventory(manager, registration);
      return saved;
    });
  }

  async expirePendingRegistrations(): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      const registrationRepository = manager.getRepository(EventRegistration);
      const expired = await registrationRepository.find({
        where: [
          { status: 'pending', holdExpiresAt: LessThanOrEqual(new Date()) },
          { status: 'pending', holdExpiresAt: IsNull() },
        ],
        lock: { mode: 'pessimistic_write' },
        order: { id: 'ASC' },
      });

      expired.sort((left, right) =>
        (left.timeSlotId ?? 0) - (right.timeSlotId ?? 0)
        || (left.passId ?? 0) - (right.passId ?? 0)
        || left.id - right.id,
      );
      for (const registration of expired) {
        registration.status = 'cancelled';
        await registrationRepository.save(registration);
        await this.releaseRegistrationInventory(manager, registration);
      }
      return expired.length;
    });
  }

  async getAllRegistrations(actor?: ActorContext) {
    const ownedIds = this.isOrganizerScope(actor)
      ? await this.getOwnedEventIds(actor!)
      : null;
    if (ownedIds && ownedIds.length === 0) {
      return [];
    }

    const registrations = await this.registrationRepository.find({
      ...(ownedIds ? { where: { eventId: In(ownedIds) } } : {}),
      relations: { event: { organizer: true }, pass: true, timeSlot: true } as any,
      order: { createdAt: 'DESC' },
    });

    const deletedPasses = await this.passRepository.find({
      withDeleted: true,
      where: { deletedAt: Not(IsNull()) },
    });
    const deletedPassById = new Map(
      deletedPasses.map((pass) => [pass.id, pass]),
    );

    const registrationData = registrations.map((registration) => {
      const checkIn = this.getRegistrationCheckInMeta(registration);
      return {
        id: registration.id,
        publicId: registration.publicId ?? null,
        attendeeName: registration.attendeeName,
        email: registration.email,
        phone: registration.phone,
        quantity: registration.quantity,
        isCheckedIn: checkIn.isCheckedIn,
        checkedInCount: checkIn.checkedInCount,
        remainingCheckInCount: checkIn.remainingCheckInCount,
        checkInStatus: checkIn.checkInStatus,
        scanCount: Number(registration.scanCount ?? 0),
        selectedDate: registration.selectedDate,
        slotStartTime: registration.slotStartTimeSnapshot,
        slotEndTime: registration.slotEndTimeSnapshot,
        holdExpiresAt: registration.holdExpiresAt,
        createdAt: registration.createdAt,
        amount: registration.amount,
        basePriceSnapshot: registration.basePriceSnapshot,
        priceIncreasePercentSnapshot: registration.priceIncreasePercentSnapshot,
        organizerId: registration.event?.organizerId ?? null,
        organizerPublicId: registration.event?.organizer?.publicId ?? null,
        organizerName: this.formatStaffDisplayName(registration.event?.organizer),
        passName:
          (registration.passNameSnapshot &&
            registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : undefined) ??
          (registration.pass?.name !== 'Deleted pass'
            ? registration.pass?.name
          : undefined) ??
        (registration.passId
          ? deletedPassById.get(registration.passId)?.name
          : undefined) ??
        'Deleted pass',
      passPrice:
        registration.passPriceSnapshot ??
        registration.pass?.price ??
        (registration.passId
          ? deletedPassById.get(registration.passId)?.price
          : undefined),
      eventNameSnapshot: registration.eventNameSnapshot,
      passNameSnapshot: registration.passNameSnapshot,
      passPriceSnapshot: registration.passPriceSnapshot,
      event: {
        id: registration.event?.id ?? null,
        publicId: registration.event?.publicId ?? null,
        name: registration.eventNameSnapshot ??
          registration.event?.name ??
          'Deleted event',
      },
      pass: {
        id: registration.pass?.id ?? null,
        publicId: registration.pass?.publicId ?? null,
        name: (registration.passNameSnapshot !== 'Deleted pass'
          ? registration.passNameSnapshot
          : null) ??
          registration.pass?.name ??
          (registration.passId ? deletedPassById.get(registration.passId)?.name : undefined) ??
          'Deleted pass',
        price: registration.passPriceSnapshot ??
          registration.pass?.price ??
          (registration.passId ? deletedPassById.get(registration.passId)?.price : undefined),
      },
      status: registration.status,
      };
    });

    return registrationData;
  }

  async getAllDeletedRegistrations(actor?: ActorContext) {
    const ownedIds = this.isOrganizerScope(actor)
      ? new Set(await this.getOwnedEventIds(actor!))
      : null;

    const registrations = await this.registrationRepository.find({
      withDeleted: true,
      where: {
        deletedAt: Not(IsNull()),
      },
      relations: {
        event: {
          organizer: true,
        },
        pass: true,
      } as any,
      order: {
        deletedAt: 'DESC',
      },
    });

    return registrations
      .filter(
        (registration) =>
          !ownedIds || (registration.eventId != null && ownedIds.has(registration.eventId)),
      )
      .map((registration) => ({
        id: registration.id,
        publicId: registration.publicId ?? null,
        attendeeName: registration.attendeeName,
        eventName:
          registration.eventNameSnapshot ??
          registration.event?.name ??
          'Deleted event',
        organizerId: registration.event?.organizerId ?? null,
        organizerPublicId: registration.event?.organizer?.publicId ?? null,
        organizerName: this.formatStaffDisplayName(registration.event?.organizer),
        passName:
          (registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : null) ??
          registration.pass?.name ??
          'Deleted pass',
        passPrice:
          registration.passPriceSnapshot ??
          registration.pass?.price,
        amount: registration.amount,
        quantity: registration.quantity,
        deletedAt: registration.deletedAt,
      }));
  }

  private getRegistrationCheckedInCount(registration: Partial<EventRegistration>): number {
    const qty = Math.max(1, Number(registration?.quantity ?? 1));
    const explicit = Number(registration?.checkedInCount);
    if (Number.isFinite(explicit) && explicit > 0) {
      return Math.min(qty, Math.floor(explicit));
    }
    return registration?.isCheckedIn ? qty : 0;
  }

  private getRegistrationCheckInMeta(registration: Partial<EventRegistration>) {
    const qty = Math.max(1, Number(registration?.quantity ?? 1));
    const checkedInCount = this.getRegistrationCheckedInCount(registration);
    const remainingCheckInCount = Math.max(0, qty - checkedInCount);
    const checkInStatus: 'none' | 'partial' | 'full' =
      checkedInCount >= qty ? 'full' : checkedInCount > 0 ? 'partial' : 'none';
    return {
      quantity: qty,
      checkedInCount,
      remainingCheckInCount,
      checkInStatus,
      isCheckedIn: checkedInCount >= qty,
    };
  }

  private async getRecentAllowedEntries(
    registrationId: number,
    scanRepo?: Repository<QrScanHistory>,
  ) {
    const repo = scanRepo ?? this.qrScanHistoryRepository;
    if (!repo || typeof repo.find !== 'function') return [];
    try {
      const rows = await repo.find({
        where: { registrationId, scanResult: 'allowed' },
        relations: { scannedByAdmin: true } as any,
        order: { scannedAt: 'DESC' },
        take: 10,
      });
      return rows.map((row) => ({
        scanPublicId: row.publicId ?? null,
        admittedCount: Number(row.admittedCount || row.quantity || 1),
        checkedInAfter: row.checkedInAfter ?? null,
        scannedAt: row.scannedAt,
        scannedByName: this.formatStaffDisplayName(row.scannedByAdmin),
      }));
    } catch {
      return [];
    }
  }

  async verifyQr(
    qrToken: string,
    userId: number,
    actor?: ActorContext,
    options: {
      expectedEventId?: number | string;
      verificationMethod?: QrVerificationMethod;
      strictScheduleCheck?: boolean;
      earlyGraceMinutes?: number;
      admitCount?: number;
      previewOnly?: boolean;
    } = {},
  ) {
    const cleanedInput = String(qrToken ?? '').trim();
    if (!cleanedInput) {
      throw new BadRequestException('QR token is required');
    }

    const isBookingCode = isPublicId(cleanedInput, PUBLIC_ID_PREFIXES.registration);
    const verificationMethod: QrVerificationMethod =
      options.verificationMethod
      ?? (isBookingCode ? 'booking_code' : 'camera');

    let expectedEventDbId: number | undefined;
    let expectedEventName: string | null = null;
    if (options.expectedEventId !== undefined && options.expectedEventId !== '') {
      expectedEventDbId = await this.resolveEventId(options.expectedEventId, true);
      if (this.eventRepository) {
        const expectedEvent = await this.eventRepository.findOne({
          where: { id: expectedEventDbId },
          withDeleted: true,
        });
        expectedEventName = expectedEvent?.name ?? null;
      }
    }

    if (this.isGateStaffScope(actor) && actor?.managedByAdminId && this.userRepository) {
      const manager = await this.userRepository.findOne({
        where: { id: actor.managedByAdminId },
      });
      if (!manager || manager.isActive === false) {
        throw new ForbiddenException(
          'Your managing organizer account is currently inactive. QR check-in is disabled.',
        );
      }
      const managerRole = normalizeUserRole(manager.role);
      if (managerRole !== 'organizer' && managerRole !== 'super_admin') {
        throw new ForbiddenException(
          'Your managing account no longer has organizer privileges for QR check-in.',
        );
      }
      if (
        managerRole === 'organizer'
        && !normalizeOrganizerPermissions(manager.permissions).canScanQr
      ) {
        throw new ForbiddenException(
          'QR scanning has been disabled for your managing organizer account.',
        );
      }
    }

    const gateStaffAllowedEventIds = this.isGateStaffScope(actor)
      ? await this.getScopedEventIds(actor)
      : null;

    type RejectedAuditInput = {
      registration: EventRegistration | null;
      eventId?: number | null;
      eventName: string;
      passName: string;
      scanResult: QrScanResult;
      failureReason?: string | null;
      verificationMethod?: QrVerificationMethod;
      inputTokenPreview?: string | null;
      scannedByAdminId?: number;
    };

    const executeVerification = async (
      regRepo: Repository<EventRegistration>,
      scanRepo: Repository<QrScanHistory> | undefined,
      useRowLock: boolean,
    ): Promise<
      | { __thrownError: Error; __rejectedAudit: RejectedAuditInput }
      | Record<string, any>
    > => {
      const lookupWhere = isBookingCode
        ? { publicId: cleanedInput.toUpperCase() }
        : { qrToken: cleanedInput };

      let registration: EventRegistration | null;
      if (useRowLock) {
        // Lock the registration row first without outer joins (Postgres forbids FOR UPDATE on nullable outer-join sides)
        const locked = await regRepo.findOne({
          where: lookupWhere,
          lock: { mode: 'pessimistic_write' },
        });
        if (!locked) {
          registration = null;
        } else {
          registration = await regRepo.findOne({
            where: { id: locked.id },
            relations: { event: true, pass: true },
          });
        }
      } else {
        registration = await regRepo.findOne({
          where: lookupWhere,
          relations: { event: true, pass: true },
        });
      }

      if (!registration) {
        return {
          __thrownError: new NotFoundException('Invalid QR code'),
          __rejectedAudit: {
            registration: null,
            eventId: expectedEventDbId ?? null,
            eventName: expectedEventName ?? 'Unknown event',
            passName: 'Unknown pass',
            scanResult: 'rejected',
            failureReason: 'invalid_token',
            verificationMethod,
            inputTokenPreview: this.maskInputToken(cleanedInput),
            scannedByAdminId: userId,
          },
        };
      }

      const eventName =
        (registration.eventNameSnapshot && registration.eventNameSnapshot !== 'Deleted event'
          ? registration.eventNameSnapshot
          : undefined)
        ?? registration.event?.name
        ?? registration.eventNameSnapshot
        ?? 'Deleted event';
      const passName =
        (registration.passNameSnapshot && registration.passNameSnapshot !== 'Deleted pass'
          ? registration.passNameSnapshot
          : undefined)
        ?? registration.pass?.name
        ?? registration.passNameSnapshot
        ?? 'Deleted pass';

      if (this.isOrganizerScope(actor)) {
        try {
          this.assertEventOwnership(registration.event, actor);
        } catch (error) {
          return {
            __thrownError: error as Error,
            __rejectedAudit: {
              registration,
              eventName,
              passName,
              scanResult: 'rejected',
              failureReason: 'unauthorized_event',
              verificationMethod,
              scannedByAdminId: userId,
            },
          };
        }
      } else if (this.isGateStaffScope(actor)) {
        const regEventId = Number(registration.eventId ?? registration.event?.id ?? 0);
        if (
          gateStaffAllowedEventIds !== null
          && (!regEventId || !gateStaffAllowedEventIds.includes(regEventId))
        ) {
          return {
            __thrownError: new ForbiddenException(
              'Your gate staff account is not assigned to this event',
            ),
            __rejectedAudit: {
              registration,
              eventName,
              passName,
              scanResult: 'rejected',
              failureReason: 'unauthorized_event',
              verificationMethod,
              scannedByAdminId: userId,
            },
          };
        }
      }

      if (
        expectedEventDbId !== undefined
        && Number(registration.eventId ?? registration.event?.id ?? 0) !== expectedEventDbId
      ) {
        const scanRecord = await this.recordQrScan({
          registration,
          eventName,
          passName,
          scanResult: 'rejected',
          failureReason: 'wrong_event',
          verificationMethod,
          scannedByAdminId: userId,
          scanRepo,
        });
        return {
          valid: false,
          rejected: true,
          failureReason: 'wrong_event',
          message: `Wrong event — this pass is for "${eventName}"${expectedEventName ? `, not "${expectedEventName}"` : ''}.`,
          registrationPublicId: registration.publicId ?? null,
          scanPublicId: scanRecord?.publicId ?? null,
          attendeeName: registration.attendeeName,
          event: eventName,
          pass: passName,
          quantity: registration.quantity,
          selectedDate: registration.selectedDate,
          slotStartTime: registration.slotStartTimeSnapshot ?? null,
          slotEndTime: registration.slotEndTimeSnapshot ?? null,
          scanCount: registration.scanCount ?? 0,
          status: registration.status,
          scannedAt: scanRecord?.scannedAt ?? new Date(),
        };
      }

      if (registration.status !== 'confirmed') {
        return {
          __thrownError: new BadRequestException('Registration is not confirmed'),
          __rejectedAudit: {
            registration,
            eventName,
            passName,
            scanResult: 'rejected',
            failureReason: registration.status === 'cancelled' ? 'cancelled' : 'unconfirmed',
            verificationMethod,
            scannedByAdminId: userId,
          },
        };
      }

      const now = new Date();
      const timeZone = registration.event
        ? this.getEventTimeZone(registration.event)
        : 'UTC';
      const nowParts = this.getDateTimeParts(now, timeZone);
      const selectedDatePart = String(registration.selectedDate ?? '').trim().slice(0, 10);

      if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDatePart) || selectedDatePart < nowParts.date) {
        return {
          __thrownError: new NotFoundException('Pass expired'),
          __rejectedAudit: {
            registration,
            eventName,
            passName,
            scanResult: 'rejected',
            failureReason: 'expired',
            verificationMethod,
            scannedByAdminId: userId,
          },
        };
      }

      if (
        registration.slotEndTimeSnapshot
        && selectedDatePart === nowParts.date
        && this.timeToSeconds(registration.slotEndTimeSnapshot) < this.timeToSeconds(nowParts.time)
      ) {
        return {
          __thrownError: new NotFoundException('Pass expired'),
          __rejectedAudit: {
            registration,
            eventName,
            passName,
            scanResult: 'rejected',
            failureReason: 'expired',
            verificationMethod,
            scannedByAdminId: userId,
          },
        };
      }

      if (registration.event?.endDate) {
        const eventEnd = new Date(registration.event.endDate);
        if (!Number.isNaN(eventEnd.getTime()) && eventEnd < now) {
          return {
            __thrownError: new NotFoundException('Pass expired'),
            __rejectedAudit: {
              registration,
              eventName,
              passName,
              scanResult: 'rejected',
              failureReason: 'event_ended',
              verificationMethod,
              scannedByAdminId: userId,
            },
          };
        }
      }

      if (options.strictScheduleCheck) {
        if (selectedDatePart > nowParts.date) {
          const scanRecord = await this.recordQrScan({
            registration,
            eventName,
            passName,
            scanResult: 'rejected',
            failureReason: 'future_date',
            verificationMethod,
            scannedByAdminId: userId,
            scanRepo,
          });
          return {
            valid: false,
            rejected: true,
            failureReason: 'future_date',
            message: `Pass is valid for ${selectedDatePart}, not today (${nowParts.date}).`,
            registrationPublicId: registration.publicId ?? null,
            scanPublicId: scanRecord?.publicId ?? null,
            attendeeName: registration.attendeeName,
            event: eventName,
            pass: passName,
            quantity: registration.quantity,
            selectedDate: registration.selectedDate,
            slotStartTime: registration.slotStartTimeSnapshot ?? null,
            slotEndTime: registration.slotEndTimeSnapshot ?? null,
            scanCount: registration.scanCount ?? 0,
            status: registration.status,
            scannedAt: scanRecord?.scannedAt ?? new Date(),
          };
        }

        if (registration.slotStartTimeSnapshot && selectedDatePart === nowParts.date) {
          const graceMinutes = Math.max(
            0,
            Math.min(180, Number(options.earlyGraceMinutes ?? 30) || 0),
          );
          const nowSeconds = this.timeToSeconds(nowParts.time);
          const slotStartSeconds = this.timeToSeconds(registration.slotStartTimeSnapshot);
          if (nowSeconds + graceMinutes * 60 < slotStartSeconds) {
            const scanRecord = await this.recordQrScan({
              registration,
              eventName,
              passName,
              scanResult: 'rejected',
              failureReason: 'too_early',
              verificationMethod,
              scannedByAdminId: userId,
              scanRepo,
            });
            return {
              valid: false,
              rejected: true,
              failureReason: 'too_early',
              message: `Too early — time slot starts at ${String(registration.slotStartTimeSnapshot).slice(0, 5)} (check-in opens ${graceMinutes} min early).`,
              registrationPublicId: registration.publicId ?? null,
              scanPublicId: scanRecord?.publicId ?? null,
              attendeeName: registration.attendeeName,
              event: eventName,
              pass: passName,
              quantity: registration.quantity,
              selectedDate: registration.selectedDate,
              slotStartTime: registration.slotStartTimeSnapshot ?? null,
              slotEndTime: registration.slotEndTimeSnapshot ?? null,
              scanCount: registration.scanCount ?? 0,
              status: registration.status,
              scannedAt: scanRecord?.scannedAt ?? new Date(),
            };
          }
        }
      }

      const totalQty = Math.max(1, Number(registration.quantity ?? 1));
      const checkedInBefore = this.getRegistrationCheckedInCount(registration);
      const remainingBefore = Math.max(0, totalQty - checkedInBefore);

      if (remainingBefore <= 0) {
        registration.isCheckedIn = true;
        registration.checkedInCount = totalQty;
        registration.scanCount = (registration.scanCount ?? 0) + 1;
        await regRepo.save(registration);

        const scanRecord = await this.recordQrScan({
          registration,
          eventName,
          passName,
          scanResult: 'repeated',
          admittedCount: 0,
          checkedInAfter: checkedInBefore,
          verificationMethod,
          scannedByAdminId: userId,
          scanRepo,
        });
        const previousEntries = await this.getRecentAllowedEntries(registration.id, scanRepo);

        return {
          valid: false,
          repeated: true,
          checkInState: 'full' as const,
          admittedCount: 0,
          checkedInCount: checkedInBefore,
          remainingCount: 0,
          previousEntries,
          message:
            totalQty > 1
              ? `All ${totalQty} of ${totalQty} group entries have already been checked in.`
              : 'This pass has already been checked in.',
          registrationPublicId: registration.publicId ?? null,
          scanPublicId: scanRecord?.publicId ?? null,
          attendeeName: registration.attendeeName,
          event: eventName,
          pass: passName,
          quantity: totalQty,
          selectedDate: registration.selectedDate,
          slotStartTime: registration.slotStartTimeSnapshot ?? null,
          slotEndTime: registration.slotEndTimeSnapshot ?? null,
          scanCount: registration.scanCount,
          status: registration.status,
          scannedAt: scanRecord?.scannedAt ?? new Date(),
        };
      }

      if (options.previewOnly === true && options.admitCount === undefined && totalQty > 1) {
        const previousEntries = await this.getRecentAllowedEntries(registration.id, scanRepo);
        return {
          valid: false,
          pendingSelection: true,
          requiresCountSelection: true,
          checkInState: checkedInBefore > 0 ? ('partial' as const) : ('none' as const),
          admittedCount: 0,
          checkedInCount: checkedInBefore,
          remainingCount: remainingBefore,
          previousEntries,
          message:
            checkedInBefore > 0
              ? `${checkedInBefore} of ${totalQty} already entered — select how many are arriving now (${remainingBefore} remaining).`
              : `Group pass for ${totalQty} people — select how many are arriving now.`,
          registrationPublicId: registration.publicId ?? null,
          scanPublicId: null,
          attendeeName: registration.attendeeName,
          event: eventName,
          pass: passName,
          quantity: totalQty,
          selectedDate: registration.selectedDate,
          slotStartTime: registration.slotStartTimeSnapshot ?? null,
          slotEndTime: registration.slotEndTimeSnapshot ?? null,
          scanCount: registration.scanCount ?? 0,
          status: registration.status,
          scannedAt: new Date(),
        };
      }

      let toAdmit = remainingBefore;
      if (options.admitCount !== undefined && options.admitCount !== null) {
        const requestedAdmit = Number(options.admitCount);
        if (!Number.isInteger(requestedAdmit) || requestedAdmit < 1) {
          throw new BadRequestException('Admit count must be a positive whole number');
        }
        if (requestedAdmit > remainingBefore) {
          throw new BadRequestException(
            `Only ${remainingBefore} ${remainingBefore === 1 ? 'entry' : 'entries'} remaining out of ${totalQty} for this booking.`,
          );
        }
        toAdmit = requestedAdmit;
      }

      const checkedInAfter = checkedInBefore + toAdmit;
      const remainingAfter = Math.max(0, totalQty - checkedInAfter);
      const isFullyCheckedIn = remainingAfter === 0;

      registration.checkedInCount = checkedInAfter;
      registration.isCheckedIn = isFullyCheckedIn;
      registration.scanCount = (registration.scanCount ?? 0) + 1;
      await regRepo.save(registration);

      const scanRecord = await this.recordQrScan({
        registration,
        eventName,
        passName,
        scanResult: 'allowed',
        admittedCount: toAdmit,
        checkedInAfter,
        verificationMethod,
        scannedByAdminId: userId,
        scanRepo,
      });
      if (registration.userId) {
        const regRef = registration.publicId || `#${registration.id}`;
        await this.notificationsService?.notifyUser(registration.userId, {
          type: 'checkin_recorded',
          category: 'checkin',
          severity: 'success',
          title: isFullyCheckedIn ? 'Check-in completed' : 'Partial group check-in recorded',
          message:
            totalQty > 1
              ? `${toAdmit} ${toAdmit === 1 ? 'attendee' : 'attendees'} admitted at ${eventName} (${checkedInAfter}/${totalQty} checked in).`
              : `You have been checked in at ${eventName}. Enjoy the event!`,
          actionUrl: `/registrations/${regRef}`,
          entityRef: regRef,
        });
      }
      const previousEntries = totalQty > 1
        ? await this.getRecentAllowedEntries(registration.id, scanRepo)
        : [];

      return {
        valid: true,
        partial: !isFullyCheckedIn,
        checkInState: isFullyCheckedIn ? ('full' as const) : ('partial' as const),
        admittedCount: toAdmit,
        checkedInCount: checkedInAfter,
        remainingCount: remainingAfter,
        previousEntries,
        message: !isFullyCheckedIn
          ? `Admitted ${toAdmit} ${toAdmit === 1 ? 'person' : 'people'} — ${checkedInAfter} of ${totalQty} entered (${remainingAfter} remaining).`
          : totalQty > 1
            ? `Admitted ${toAdmit} ${toAdmit === 1 ? 'person' : 'people'} — all ${totalQty} of ${totalQty} group entries complete.`
            : undefined,
        registrationPublicId: registration.publicId ?? null,
        scanPublicId: scanRecord?.publicId ?? null,
        attendeeName: registration.attendeeName,
        event: eventName,
        pass: passName,
        quantity: totalQty,
        selectedDate: registration.selectedDate,
        slotStartTime: registration.slotStartTimeSnapshot ?? null,
        slotEndTime: registration.slotEndTimeSnapshot ?? null,
        scanCount: registration.scanCount,
        status: registration.status,
        scannedAt: scanRecord?.scannedAt ?? new Date(),
      };
    };

    const outcome =
      typeof this.dataSource?.transaction === 'function'
        ? await this.dataSource.transaction((manager) =>
            executeVerification(
              manager.getRepository(EventRegistration),
              this.qrScanHistoryRepository
                ? manager.getRepository(QrScanHistory)
                : undefined,
              true,
            ),
          )
        : await executeVerification(
            this.registrationRepository,
            this.qrScanHistoryRepository,
            false,
          );

    if ('__thrownError' in outcome && outcome.__thrownError) {
      await this.recordQrScan(outcome.__rejectedAudit).catch((auditError) => {
        this.logger.warn('Failed to persist rejected QR scan audit entry', auditError);
      });
      throw outcome.__thrownError;
    }

    return outcome;
  }

  async undoQrCheckIn(scanIdOrPublicId: number | string, actor?: ActorContext) {
    if (!this.qrScanHistoryRepository) {
      throw new NotFoundException('Scan history is not configured');
    }
    const cleaned = String(scanIdOrPublicId ?? '').trim();
    if (!cleaned) {
      throw new BadRequestException('Scan ID is required');
    }
    const parsed = parseEntityIdentifier(cleaned, PUBLIC_ID_PREFIXES.scan);
    const where = parsed.id !== undefined ? { id: parsed.id } : { publicId: parsed.publicId! };

    const executeUndo = async (
      regRepo: Repository<EventRegistration>,
      scanRepo: Repository<QrScanHistory>,
      withLock: boolean,
    ) => {
      const scanRecord = await scanRepo.findOne({ where });
      if (!scanRecord) {
        throw new NotFoundException('Scan entry not found');
      }
      if (scanRecord.scanResult !== 'allowed' || !scanRecord.registrationId) {
        throw new BadRequestException('Only allowed check-in entries can be undone');
      }

      const scopedEventIds = await this.getScopedEventIds(actor);
      if (
        scopedEventIds !== null
        && (scanRecord.eventId == null || !scopedEventIds.includes(scanRecord.eventId))
      ) {
        throw new ForbiddenException('You do not have permission to undo this scan entry');
      }

      const registration = await regRepo.findOne({
        where: { id: scanRecord.registrationId },
        ...(withLock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
      });
      if (!registration) {
        throw new NotFoundException('Associated registration not found');
      }

      const totalQty = Math.max(1, Number(registration.quantity ?? 1));
      const undoCount = Math.max(1, Number(scanRecord.admittedCount || scanRecord.quantity || 1));
      const currentCheckedIn = this.getRegistrationCheckedInCount(registration);
      const nextCheckedIn = Math.max(0, currentCheckedIn - undoCount);

      registration.checkedInCount = nextCheckedIn;
      registration.isCheckedIn = nextCheckedIn >= totalQty;
      registration.scanCount = Math.max(0, Number(registration.scanCount ?? 1) - 1);
      await regRepo.save(registration);
      await scanRepo.softRemove(scanRecord);

      return {
        undone: true as const,
        undoneCount: undoCount,
        registrationPublicId: registration.publicId ?? null,
        checkedInCount: nextCheckedIn,
        remainingCount: Math.max(0, totalQty - nextCheckedIn),
        quantity: totalQty,
        isCheckedIn: registration.isCheckedIn,
      };
    };

    if (typeof this.dataSource?.transaction === 'function') {
      return this.dataSource.transaction((manager) =>
        executeUndo(
          manager.getRepository(EventRegistration),
          manager.getRepository(QrScanHistory),
          true,
        ),
      );
    }
    return executeUndo(this.registrationRepository, this.qrScanHistoryRepository, false);
  }

  private async recordQrScan({
    registration,
    eventId,
    eventName,
    passName,
    scanResult,
    failureReason = null,
    admittedCount = 0,
    checkedInAfter = null,
    verificationMethod = 'camera',
    inputTokenPreview = null,
    scannedByAdminId,
    scanRepo,
  }: {
    registration: EventRegistration | null;
    eventId?: number | null;
    eventName: string;
    passName: string;
    scanResult: QrScanResult;
    failureReason?: string | null;
    admittedCount?: number;
    checkedInAfter?: number | null;
    verificationMethod?: QrVerificationMethod;
    inputTokenPreview?: string | null;
    scannedByAdminId?: number;
    scanRepo?: Repository<QrScanHistory>;
  }): Promise<QrScanHistory | null> {
    const repo = scanRepo ?? this.qrScanHistoryRepository;
    if (!repo) return null;

    const entry = repo.create({
      registrationId: registration?.id ?? null,
      registrationPublicIdSnapshot: registration?.publicId ?? null,
      eventId: eventId ?? registration?.eventId ?? registration?.event?.id ?? null,
      passId: registration?.passId ?? registration?.pass?.id ?? null,
      scannedByAdminId: scannedByAdminId ?? null,
      attendeeName: registration?.attendeeName || 'Unknown',
      email: registration?.email ?? null,
      phone: registration?.phone ?? null,
      eventNameSnapshot: eventName,
      passNameSnapshot: passName,
      selectedDate: registration?.selectedDate ?? null,
      slotStartTimeSnapshot: registration?.slotStartTimeSnapshot ?? null,
      slotEndTimeSnapshot: registration?.slotEndTimeSnapshot ?? null,
      quantity: registration?.quantity ?? 0,
      admittedCount: scanResult === 'allowed' ? Math.max(1, Number(admittedCount || 1)) : 0,
      checkedInAfter,
      scanNumber: scanResult === 'rejected' ? 0 : (registration?.scanCount ?? 1),
      scanResult,
      failureReason,
      verificationMethod,
      inputTokenPreview,
    });

    return repo.save(entry);
  }

  async scanCount(
    timeZone?: string,
    actor?: ActorContext,
    eventIdOrPublicId?: number | string,
  ) {
    if (!this.qrScanHistoryRepository) {
      return {
        totalScanCount: 0,
        todayScanCount: 0,
        allowedScanCount: 0,
        repeatedScanCount: 0,
        rejectedScanCount: 0,
      };
    }

    const scopedIds = await this.getScopedEventIds(actor);
    if (scopedIds && scopedIds.length === 0) {
      return {
        totalScanCount: 0,
        todayScanCount: 0,
        allowedScanCount: 0,
        repeatedScanCount: 0,
        rejectedScanCount: 0,
      };
    }

    let filterEventId: number | undefined;
    if (eventIdOrPublicId !== undefined && eventIdOrPublicId !== '') {
      filterEventId = await this.resolveEventId(eventIdOrPublicId, true);
      if (scopedIds && !scopedIds.includes(filterEventId)) {
        return {
          totalScanCount: 0,
          todayScanCount: 0,
          allowedScanCount: 0,
          repeatedScanCount: 0,
          rejectedScanCount: 0,
        };
      }
    }

    const safeTimeZone = this.getSafeTimeZone(timeZone);
    const todayKey = this.getDateTimeParts(new Date(), safeTimeZone).date;
    const { start: todayStart, end: todayEnd } = this.getLocalDayBounds(todayKey, safeTimeZone);

    const todayQuery = this.qrScanHistoryRepository
      .createQueryBuilder('scan')
      .where('scan.scannedAt >= :todayStart AND scan.scannedAt < :todayEnd', {
        todayStart,
        todayEnd,
      });
    if (filterEventId !== undefined) {
      todayQuery.andWhere('scan.eventId = :filterEventId', { filterEventId });
    } else if (scopedIds) {
      todayQuery.andWhere('scan.eventId IN (:...scopedIds)', { scopedIds });
    }

    const scopeWhere =
      filterEventId !== undefined
        ? { eventId: filterEventId }
        : scopedIds
          ? { eventId: In(scopedIds) }
          : undefined;

    const [
      totalScanCount,
      todayScanCount,
      allowedScanCount,
      repeatedScanCount,
      rejectedScanCount,
    ] = await Promise.all([
      scopeWhere
        ? this.qrScanHistoryRepository.count({ where: scopeWhere })
        : this.qrScanHistoryRepository.count(),
      todayQuery.getCount(),
      this.qrScanHistoryRepository.count({
        where: scopeWhere
          ? { ...scopeWhere, scanResult: 'allowed' }
          : { scanResult: 'allowed' },
      }),
      this.qrScanHistoryRepository.count({
        where: scopeWhere
          ? { ...scopeWhere, scanResult: 'repeated' }
          : { scanResult: 'repeated' },
      }),
      this.qrScanHistoryRepository.count({
        where: scopeWhere
          ? { ...scopeWhere, scanResult: 'rejected' }
          : { scanResult: 'rejected' },
      }),
    ]);

    return {
      totalScanCount: Number(totalScanCount ?? 0),
      todayScanCount: Number(todayScanCount ?? 0),
      allowedScanCount: Number(allowedScanCount ?? 0),
      repeatedScanCount: Number(repeatedScanCount ?? 0),
      rejectedScanCount: Number(rejectedScanCount ?? 0),
    };
  }

  async getCheckInProgress(
    filters: { eventId?: number | string; date?: string } = {},
    actor?: ActorContext,
  ) {
    const scopedIds = await this.getScopedEventIds(actor);
    if (scopedIds && scopedIds.length === 0) {
      return {
        totalConfirmedRegistrations: 0,
        checkedInRegistrations: 0,
        totalExpectedAttendees: 0,
        checkedInAttendees: 0,
        checkInPercent: 0,
        byPass: [],
        bySlot: [],
      };
    }

    let filterEventId: number | undefined;
    if (filters.eventId !== undefined && filters.eventId !== '') {
      filterEventId = await this.resolveEventId(filters.eventId, true);
      if (scopedIds && !scopedIds.includes(filterEventId)) {
        throw new ForbiddenException('You do not have access to this event');
      }
    }

    const where: any = { status: 'confirmed' };
    if (filterEventId !== undefined) {
      where.eventId = filterEventId;
    } else if (scopedIds) {
      where.eventId = In(scopedIds);
    }
    if (filters.date && /^\d{4}-\d{2}-\d{2}$/.test(filters.date)) {
      where.selectedDate = filters.date;
    }

    const confirmed = await this.registrationRepository.find({
      where,
      relations: { pass: true } as any,
    });

    let totalExpectedAttendees = 0;
    let checkedInAttendees = 0;
    let checkedInRegistrations = 0;
    let partialRegistrations = 0;
    const passMap = new Map<
      string,
      {
        passId: number | null;
        passPublicId: string | null;
        passName: string;
        expectedRegistrations: number;
        checkedInRegistrations: number;
        expectedAttendees: number;
        checkedInAttendees: number;
      }
    >();
    const slotMap = new Map<
      string,
      {
        slotDate: string;
        startTime: string;
        endTime: string;
        expectedAttendees: number;
        checkedInAttendees: number;
      }
    >();

    for (const reg of confirmed) {
      const qty = Math.max(1, Number(reg.quantity ?? 1));
      const checkedInCount = this.getRegistrationCheckedInCount(reg);
      const isFull = checkedInCount >= qty;
      const isPartial = checkedInCount > 0 && checkedInCount < qty;

      totalExpectedAttendees += qty;
      checkedInAttendees += checkedInCount;
      if (isFull) {
        checkedInRegistrations += 1;
      } else if (isPartial) {
        partialRegistrations += 1;
      }

      const passName =
        (reg.passNameSnapshot && reg.passNameSnapshot !== 'Deleted pass'
          ? reg.passNameSnapshot
          : undefined)
        ?? reg.pass?.name
        ?? 'Standard Pass';
      const passKey = `${reg.passId ?? 'none'}:${passName}`;
      const existingPass = passMap.get(passKey) ?? {
        passId: reg.passId ?? null,
        passPublicId: reg.pass?.publicId ?? null,
        passName,
        expectedRegistrations: 0,
        checkedInRegistrations: 0,
        expectedAttendees: 0,
        checkedInAttendees: 0,
      };
      existingPass.expectedRegistrations += 1;
      existingPass.expectedAttendees += qty;
      if (isFull) {
        existingPass.checkedInRegistrations += 1;
      }
      existingPass.checkedInAttendees += checkedInCount;
      passMap.set(passKey, existingPass);

      if (reg.slotStartTimeSnapshot) {
        const slotDate = String(reg.selectedDate ?? '').slice(0, 10);
        const startTime = String(reg.slotStartTimeSnapshot).slice(0, 5);
        const endTime = String(reg.slotEndTimeSnapshot ?? '').slice(0, 5);
        const slotKey = `${slotDate}|${startTime}|${endTime}`;
        const existingSlot = slotMap.get(slotKey) ?? {
          slotDate,
          startTime,
          endTime,
          expectedAttendees: 0,
          checkedInAttendees: 0,
        };
        existingSlot.expectedAttendees += qty;
        existingSlot.checkedInAttendees += checkedInCount;
        slotMap.set(slotKey, existingSlot);
      }
    }

    const checkInPercent =
      totalExpectedAttendees > 0
        ? Math.round((checkedInAttendees / totalExpectedAttendees) * 100)
        : 0;

    return {
      totalConfirmedRegistrations: confirmed.length,
      checkedInRegistrations,
      partialRegistrations,
      totalExpectedAttendees,
      checkedInAttendees,
      checkInPercent,
      byPass: [...passMap.values()].sort(
        (a, b) => b.expectedAttendees - a.expectedAttendees,
      ),
      bySlot: [...slotMap.values()].sort((a, b) =>
        `${a.slotDate} ${a.startTime}`.localeCompare(`${b.slotDate} ${b.startTime}`),
      ),
    };
  }

  async getScanHistory(
    filters: {
      search?: string;
      eventId?: number | string;
      organizerId?: number | string;
      scannedByAdminId?: number | string;
      result?: string;
      method?: string;
      date?: string;
      fromDate?: string;
      toDate?: string;
      timeZone?: string;
      page?: number;
      limit?: number;
      sortBy?: string;
      sortDir?: string;
    } = {},
    actor?: ActorContext,
  ) {
    const safeTimeZone = this.getSafeTimeZone(filters.timeZone);
    const summary = await this.scanCount(safeTimeZone, actor, filters.eventId);

    if (!this.qrScanHistoryRepository) {
      return {
        records: [],
        summary: {
          ...summary,
          filteredCount: 0,
        },
        facets: {
          scanners: [],
          organizers: [],
        },
        pagination: {
          page: 1,
          limit: filters.limit ?? 25,
          total: 0,
          pageCount: 1,
        },
      };
    }

    const scopedIds = await this.getScopedEventIds(actor);
    if (scopedIds && scopedIds.length === 0) {
      return {
        records: [],
        summary: {
          ...summary,
          filteredCount: 0,
        },
        facets: {
          scanners: [],
          organizers: [],
        },
        pagination: {
          page: 1,
          limit: filters.limit ?? 25,
          total: 0,
          pageCount: 1,
        },
      };
    }

    const query = this.qrScanHistoryRepository
      .createQueryBuilder('scan')
      .leftJoinAndSelect('scan.registration', 'registration')
      .leftJoinAndSelect('scan.event', 'event')
      .leftJoinAndSelect('event.organizer', 'organizer')
      .leftJoinAndSelect('scan.scannedByAdmin', 'scannedByAdmin');

    const sortDir = filters.sortDir?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    const sortMap: Record<string, string> = {
      attendee: 'scan.attendeeName',
      eventPass: 'scan.eventNameSnapshot',
      scannedAt: 'scan.scannedAt',
      visitDate: 'scan.selectedDate',
      people: 'scan.quantity',
      scanNumber: 'scan.scanNumber',
      result: 'scan.scanResult',
      scanner: 'scannedByAdmin.firstName',
      organizer: 'organizer.firstName',
    };
    const sortColumn = (filters.sortBy && sortMap[filters.sortBy]) || 'scan.scannedAt';
    query.orderBy(sortColumn, sortDir).addOrderBy('scan.id', 'DESC');

    if (scopedIds) {
      query.andWhere('scan.eventId IN (:...scopedIds)', { scopedIds });
    }

    if (filters.eventId !== undefined && filters.eventId !== '') {
      const resolvedFilterEventId = await this.resolveEventId(filters.eventId, true);
      query.andWhere('scan.eventId = :eventId', { eventId: resolvedFilterEventId });
    }

    if (
      filters.organizerId !== undefined
      && filters.organizerId !== ''
      && !this.isOrganizerScope(actor)
      && !this.isGateStaffScope(actor)
    ) {
      const parsedOrg = parseEntityIdentifier(filters.organizerId, PUBLIC_ID_PREFIXES.user);
      if (parsedOrg.id !== undefined) {
        query.andWhere('event.organizerId = :organizerId', { organizerId: parsedOrg.id });
      } else if (parsedOrg.publicId) {
        query.andWhere('organizer.publicId = :organizerPublicId', {
          organizerPublicId: parsedOrg.publicId,
        });
      }
    }

    if (filters.scannedByAdminId !== undefined && filters.scannedByAdminId !== '') {
      const parsedScanner = parseEntityIdentifier(
        filters.scannedByAdminId,
        PUBLIC_ID_PREFIXES.user,
      );
      if (parsedScanner.id !== undefined) {
        query.andWhere('scan.scannedByAdminId = :scannedByAdminId', {
          scannedByAdminId: parsedScanner.id,
        });
      } else if (parsedScanner.publicId) {
        query.andWhere('scannedByAdmin.publicId = :scannerPublicId', {
          scannerPublicId: parsedScanner.publicId,
        });
      }
    }

    if (
      filters.result === 'allowed'
      || filters.result === 'repeated'
      || filters.result === 'rejected'
    ) {
      query.andWhere('scan.scanResult = :result', { result: filters.result });
    }

    if (
      filters.method === 'camera'
      || filters.method === 'manual_token'
      || filters.method === 'booking_code'
    ) {
      query.andWhere('scan.verificationMethod = :method', { method: filters.method });
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (filters.date && datePattern.test(filters.date)) {
      const { start, end } = this.getLocalDayBounds(filters.date, safeTimeZone);
      query.andWhere('scan.scannedAt >= :dateStart AND scan.scannedAt < :dateEnd', {
        dateStart: start,
        dateEnd: end,
      });
    } else {
      if (filters.fromDate && datePattern.test(filters.fromDate)) {
        const { start } = this.getLocalDayBounds(filters.fromDate, safeTimeZone);
        query.andWhere('scan.scannedAt >= :fromStart', { fromStart: start });
      }
      if (filters.toDate && datePattern.test(filters.toDate)) {
        const { end } = this.getLocalDayBounds(filters.toDate, safeTimeZone);
        query.andWhere('scan.scannedAt < :toEnd', { toEnd: end });
      }
    }

    const trimmedSearch = filters.search?.trim();
    if (trimmedSearch) {
      query.andWhere(
        `(scan.attendeeName ILIKE :search
          OR COALESCE(scan.publicId, '') ILIKE :search
          OR COALESCE(scan.registrationPublicIdSnapshot, '') ILIKE :search
          OR COALESCE(scan.email, '') ILIKE :search
          OR COALESCE(scan.phone, '') ILIKE :search
          OR COALESCE(scan.failureReason, '') ILIKE :search
          OR scan.eventNameSnapshot ILIKE :search
          OR scan.passNameSnapshot ILIKE :search
          OR COALESCE(scannedByAdmin.email, '') ILIKE :search
          OR COALESCE(scannedByAdmin.firstName, '') ILIKE :search)`,
        { search: `%${trimmedSearch}%` },
      );
    }

    let rows: QrScanHistory[];
    let totalCount: number;
    const requestedPage =
      filters.page && Number.isInteger(filters.page) && filters.page > 0
        ? filters.page
        : undefined;
    const requestedLimit =
      filters.limit && Number.isInteger(filters.limit) && filters.limit > 0
        ? Math.min(200, filters.limit)
        : undefined;

    if (requestedPage !== undefined && requestedLimit !== undefined) {
      const [pagedRows, total] = await query
        .skip((requestedPage - 1) * requestedLimit)
        .take(requestedLimit)
        .getManyAndCount();
      rows = pagedRows;
      totalCount = total;
    } else {
      rows = await query.getMany();
      totalCount = rows.length;
    }

    const records = rows.map((scan) => {
      const organizer = scan.event?.organizer ?? null;
      const scanner = scan.scannedByAdmin ?? null;
      return {
        id: scan.id,
        publicId: scan.publicId ?? null,
        registrationId: scan.registrationId,
        registrationPublicId:
          scan.registration?.publicId ?? scan.registrationPublicIdSnapshot ?? null,
        registrationActive: Boolean(scan.registration && !scan.registration.deletedAt),
        eventId: scan.eventId,
        eventPublicId: scan.event?.publicId ?? null,
        organizerId: organizer?.id ?? scan.event?.organizerId ?? null,
        organizerPublicId: organizer?.publicId ?? null,
        organizerName: this.formatStaffDisplayName(organizer),
        passId: scan.passId,
        scannedByAdminId: scan.scannedByAdminId,
        scannedByPublicId: scanner?.publicId ?? null,
        scannedByName: this.formatStaffDisplayName(scanner),
        scannedByEmail: scanner?.email ?? null,
        scannedByRole: scanner?.role ? normalizeUserRole(scanner.role) : null,
        attendeeName: scan.attendeeName,
        email: scan.email,
        phone: scan.phone,
        eventName: scan.eventNameSnapshot,
        passName: scan.passNameSnapshot,
        selectedDate: scan.selectedDate,
        slotStartTime: scan.slotStartTimeSnapshot,
        slotEndTime: scan.slotEndTimeSnapshot,
        quantity: scan.quantity,
        admittedCount: Number(scan.admittedCount ?? (scan.scanResult === 'allowed' ? scan.quantity : 0)),
        checkedInAfter: scan.checkedInAfter ?? null,
        scanNumber: scan.scanNumber,
        scanResult: scan.scanResult,
        failureReason: scan.failureReason ?? null,
        verificationMethod: scan.verificationMethod ?? 'camera',
        inputTokenPreview: scan.inputTokenPreview ?? null,
        scannedAt: scan.scannedAt,
      };
    });

    const scannerFacetMap = new Map<
      number,
      { id: number; publicId: string | null; name: string; role: string | null }
    >();
    const organizerFacetMap = new Map<
      number,
      { id: number; publicId: string | null; name: string }
    >();
    for (const record of records) {
      if (record.scannedByAdminId && record.scannedByName) {
        scannerFacetMap.set(record.scannedByAdminId, {
          id: record.scannedByAdminId,
          publicId: record.scannedByPublicId,
          name: record.scannedByName,
          role: record.scannedByRole,
        });
      }
      if (record.organizerId && record.organizerName) {
        organizerFacetMap.set(record.organizerId, {
          id: record.organizerId,
          publicId: record.organizerPublicId,
          name: record.organizerName,
        });
      }
    }

    const effectiveLimit = requestedLimit ?? Math.max(1, totalCount);
    return {
      records,
      summary: {
        ...summary,
        filteredCount: totalCount,
      },
      facets: {
        scanners: [...scannerFacetMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
        organizers: [...organizerFacetMap.values()].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      },
      pagination: {
        page: requestedPage ?? 1,
        limit: effectiveLimit,
        total: totalCount,
        pageCount: Math.max(1, Math.ceil(totalCount / effectiveLimit)),
      },
    };
  }

  async getDeletedScanHistory(actor?: ActorContext) {
    if (!this.qrScanHistoryRepository) {
      return [];
    }

    const ownedIds = this.isOrganizerScope(actor)
      ? new Set(await this.getOwnedEventIds(actor!))
      : null;

    const deletedScans = await this.qrScanHistoryRepository.find({
      withDeleted: true,
      where: {
        deletedAt: Not(IsNull()),
      },
      order: {
        deletedAt: 'DESC',
        id: 'DESC',
      },
    });

    return deletedScans
      .filter((scan) => !ownedIds || (scan.eventId != null && ownedIds.has(scan.eventId)))
      .map((scan) => ({
        id: scan.id,
        publicId: scan.publicId ?? null,
        registrationId: scan.registrationId,
        registrationPublicId: scan.registrationPublicIdSnapshot ?? null,
        eventId: scan.eventId,
        passId: scan.passId,
        scannedByAdminId: scan.scannedByAdminId,
        attendeeName: scan.attendeeName,
        email: scan.email,
        phone: scan.phone,
        eventName: scan.eventNameSnapshot,
        passName: scan.passNameSnapshot,
        selectedDate: scan.selectedDate,
        slotStartTime: scan.slotStartTimeSnapshot,
        slotEndTime: scan.slotEndTimeSnapshot,
        quantity: scan.quantity,
        admittedCount: Number(scan.admittedCount ?? (scan.scanResult === 'allowed' ? scan.quantity : 0)),
        checkedInAfter: scan.checkedInAfter ?? null,
        scanNumber: scan.scanNumber,
        scanResult: scan.scanResult,
        scannedAt: scan.scannedAt,
        deletedAt: scan.deletedAt,
      }));
  }

  private async assertScanRecordOwnership(
    record: { eventId?: number | null },
    actor?: ActorContext,
  ): Promise<void> {
    if (!this.isOrganizerScope(actor)) return;
    if (!record.eventId || !this.eventRepository) {
      throw new ForbiddenException('You do not have access to this scan record');
    }
    const event = await this.eventRepository.findOne({
      where: { id: record.eventId },
      withDeleted: true,
    });
    this.assertEventOwnership(event, actor);
  }

  async softDeleteScanHistoryRecord(
    scanIdOrPublicId: number | string,
    actor?: ActorContext,
  ): Promise<{ deleted: true }> {
    if (!this.qrScanHistoryRepository) {
      throw new Error('QR scan history repository is not configured');
    }

    const scanId = await this.resolveScanId(scanIdOrPublicId);
    const record = await this.qrScanHistoryRepository.findOne({
      where: { id: scanId },
    });

    if (!record) {
      throw new NotFoundException('Scan history record not found');
    }
    await this.assertScanRecordOwnership(record, actor);

    await this.qrScanHistoryRepository.softDelete(scanId);
    return { deleted: true };
  }

  async restoreScanHistoryRecord(
    scanIdOrPublicId: number | string,
    actor?: ActorContext,
  ): Promise<void> {
    if (!this.qrScanHistoryRepository) {
      throw new Error('QR scan history repository is not configured');
    }

    const scanId = await this.resolveScanId(scanIdOrPublicId, true);
    const record = await this.qrScanHistoryRepository.findOne({
      where: { id: scanId },
      withDeleted: true,
    });

    if (!record) {
      throw new NotFoundException('Scan history record not found');
    }
    await this.assertScanRecordOwnership(record, actor);

    if (!record.deletedAt) {
      throw new BadRequestException('Scan history record is not deleted');
    }

    await this.qrScanHistoryRepository.restore(scanId);
  }

  async permanentlyDeleteScanHistoryRecord(
    scanIdOrPublicId: number | string,
    actor?: ActorContext,
  ): Promise<void> {
    if (!this.qrScanHistoryRepository) {
      throw new Error('QR scan history repository is not configured');
    }

    const scanId = await this.resolveScanId(scanIdOrPublicId, true);
    const record = await this.qrScanHistoryRepository.findOne({
      where: { id: scanId },
      withDeleted: true,
    });

    if (!record) {
      throw new NotFoundException('Scan history record not found');
    }
    await this.assertScanRecordOwnership(record, actor);

    await this.qrScanHistoryRepository.delete(scanId);
  }

  async getRegistrationById(idOrPublicId: number | string, actor?: ActorContext) {
    const where = this.buildRegistrationWhere(idOrPublicId);
    const registration = await this.registrationRepository.findOne({
      where,
      relations: { event: true, pass: true, timeSlot: true, user: true } as any,
    });

    if (!registration) {
      throw new NotFoundException('Registration not found');
    }
    if (this.isOrganizerScope(actor)) {
      if (registration.event) {
        this.assertEventOwnership(registration.event, actor);
      } else if (registration.eventId && this.eventRepository) {
        const event = await this.eventRepository.findOne({
          where: { id: registration.eventId },
          withDeleted: true,
        });
        this.assertEventOwnership(event, actor);
      } else {
        throw new ForbiddenException('You do not have access to this registration');
      }
    }
    return {
      ...registration,
      publicId: registration.publicId ?? null,
      isCheckedIn: Boolean(registration.isCheckedIn),
      scanCount: Number(registration.scanCount ?? 0),
      userPublicId: registration.user?.publicId ?? null,
      slotStartTime: registration.slotStartTimeSnapshot,
      slotEndTime: registration.slotEndTimeSnapshot,
      event: registration.event
        ? {
          id: registration.event.id,
          publicId: registration.event.publicId ?? null,
          name: registration.eventNameSnapshot ??
            registration.event.name ??
            'Deleted event',
          location: registration.event.location,
          startDate: registration.event.startDate,
          endDate: registration.event.endDate,
        }
        : {
          id: null,
          publicId: null,
          name: registration.eventNameSnapshot ?? 'Deleted event',
        },
      pass: registration.pass
        ? {
          id: registration.pass.id,
          publicId: registration.pass.publicId ?? null,
          name: (registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : null) ??
            registration.pass.name ??
            'Deleted pass',
          price: registration.passPriceSnapshot ??
            registration.pass.price,
        }
        : {
          id: null,
          publicId: null,
          name: (registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : null) ?? 'Deleted pass',
          price: registration.passPriceSnapshot,
        },
    };
  }

  async softDeleteEvent(
    idOrPublicId: number | string,
    actor?: ActorContext,
  ): Promise<{ deleted: true }> {
    const id = await this.resolveEventId(idOrPublicId);
    await this.dataSource.transaction(async (manager) => {
      const eventRepo = manager.getRepository(EventEntity);
      const passRepo = manager.getRepository(EventPass);

      const event = await eventRepo.findOne({
        where: { id },
      });

      if (!event) {
        throw new NotFoundException('Event not found');
      }
      this.assertEventOwnership(event, actor);

      const activePasses = await passRepo.find({
        where: { eventId: id },
      });

      const registrationRepo = manager.getRepository(EventRegistration);
      const registrations = await registrationRepo.find({
        where: { eventId: id },
        withDeleted: true,
      });
      const passById = new Map(activePasses.map((pass) => [pass.id, pass]));

      for (const registration of registrations) {
        if (!registration.eventNameSnapshot || registration.eventNameSnapshot === 'Deleted event') {
          registration.eventNameSnapshot = event.name;
        }
        const pass = registration.passId
          ? passById.get(registration.passId)
          : undefined;
        if (pass) {
          if (!registration.passNameSnapshot || registration.passNameSnapshot === 'Deleted pass') {
            registration.passNameSnapshot = pass.name;
          }
          registration.passPriceSnapshot ??= String(pass.price);
        }
      }

      if (registrations.length > 0) {
        await registrationRepo.save(registrations);
      }

      for (const pass of activePasses) {
        pass.deletedWithEvent = true;
      }

      if (activePasses.length > 0) {
        await passRepo.save(activePasses);

        for (const pass of activePasses) {
          await passRepo.softDelete(pass.id);
        }
      }

      await eventRepo.softDelete(id);
    });

    return {
      deleted: true
    }
  }

  async restoreEvent(idOrPublicId: number | string, actor?: ActorContext): Promise<void> {
    const id = await this.resolveEventId(idOrPublicId, true);
    await this.dataSource.transaction(async (manager) => {
      const eventRepo = manager.getRepository(EventEntity);
      const passRepo = manager.getRepository(EventPass);

      const event = await eventRepo.findOne({
        where: { id },
        withDeleted: true,
      });

      if (!event) {
        throw new NotFoundException('Event not found');
      }
      this.assertEventOwnership(event, actor);

      if (!event.deletedAt) {
        throw new BadRequestException('Event is not deleted');
      }

      if (new Date(event.endDate) > new Date()) {
        await this.assertMaxActiveEventsQuota(actor, {
          excludeEventId: id,
          targetIsPublished: event.isPublished !== false,
          eventRepo,
          userRepo: manager.getRepository(User),
          lockOrganizerRow: true,
        });
      }

      await eventRepo.restore(id);

      const deletedPasses = await passRepo.find({
        where: {
          eventId: id,
          deletedWithEvent: true,
        },
        withDeleted: true,
      });

      for (const pass of deletedPasses) {
        await passRepo.restore(pass.id);
        await passRepo.update(pass.id, {
          deletedWithEvent: false,
        });
      }
    });
  }

  async permanentlyDeleteEvent(idOrPublicId: number | string, actor?: ActorContext): Promise<void> {
    const id = await this.resolveEventId(idOrPublicId, true);
    await this.dataSource.transaction(async (manager) => {
      const eventRepo = manager.getRepository(EventEntity);
      const passRepo = manager.getRepository(EventPass);
      const registrationRepo =
        manager.getRepository(EventRegistration);

      const event = await eventRepo.findOne({
        where: { id },
        withDeleted: true,
      });

      if (!event) {
        throw new NotFoundException('Event not found');
      }
      this.assertEventOwnership(event, actor);

      const passes = await passRepo.find({
        where: { eventId: id },
        withDeleted: true,
      });

      const passById = new Map(
        passes.map((pass) => [pass.id, pass]),
      );

      const registrations = await registrationRepo
        .createQueryBuilder('registration')
        .withDeleted()
        .where('registration.eventId = :id', { id })
        .orWhere('registration.passId IN (:...passIds)', {
          passIds: passes.length > 0
            ? passes.map((pass) => pass.id)
            : [-1],
        })
        .getMany();

      for (const registration of registrations) {
        if (!registration.eventNameSnapshot || registration.eventNameSnapshot === 'Deleted event') {
          registration.eventNameSnapshot = event.name;
        }

        const pass = registration.passId
          ? passById.get(registration.passId)
          : undefined;

        if (pass) {
          if (!registration.passNameSnapshot || registration.passNameSnapshot === 'Deleted pass') {
            registration.passNameSnapshot = pass.name;
          }
          registration.passPriceSnapshot ??= String(pass.price);
        }

        registration.eventId = null;
        registration.event = null;
        registration.passId = null;
        registration.pass = null;
      }

      if (registrations.length > 0) {
        await registrationRepo.save(registrations);
      }

      // The database CASCADE removes the event's passes.
      await eventRepo.delete(id);
    });
  }


  async softDeletePass(
    idOrPublicId: number | string,
    actor?: ActorContext,
  ): Promise<{ deleted: true }> {
    const id = await this.resolvePassId(idOrPublicId);
    await this.dataSource.transaction(async (manager) => {
      const passRepo = manager.getRepository(EventPass);
      const eventRepo = manager.getRepository(EventEntity);
      const registrationRepo = manager.getRepository(EventRegistration);
      const pass = await passRepo.findOne({
        where: { id },
      });

      if (!pass) {
        throw new NotFoundException('Pass not found');
      }
      if (this.isOrganizerScope(actor)) {
        const parentEvent = await eventRepo.findOne({
          where: { id: pass.eventId },
          withDeleted: true,
        });
        this.assertEventOwnership(parentEvent, actor);
      }

      const registrations = await registrationRepo.find({
        where: { passId: id },
        withDeleted: true,
      });

      for (const registration of registrations) {
        if (!registration.passNameSnapshot || registration.passNameSnapshot === 'Deleted pass') {
          registration.passNameSnapshot = pass.name;
        }
        registration.passPriceSnapshot ??= String(pass.price);
      }

      if (registrations.length > 0) {
        await registrationRepo.save(registrations);
      }

      await passRepo.softDelete(id);
    });

    return {
      deleted: true
    }
  }

  async restorePass(idOrPublicId: number | string, actor?: ActorContext): Promise<void> {
    const id = await this.resolvePassId(idOrPublicId, true);
    const pass = await this.passRepository.findOne({
      where: { id },
      withDeleted: true,
    });

    if (!pass) {
      throw new NotFoundException('Pass not found');
    }

    if (!pass.deletedAt) {
      throw new BadRequestException('Pass is not deleted');
    }

    const event = await this.eventRepository.findOne({
      where: { id: pass.eventId },
    });

    if (!event) {
      throw new BadRequestException(
        'Cannot restore pass because its event is deleted',
      );
    }
    this.assertEventOwnership(event, actor);

    await this.passRepository.restore(id);

    await this.passRepository.update(id, {
      deletedWithEvent: false,
    });
  }

  async permanentlyDeletePass(idOrPublicId: number | string, actor?: ActorContext): Promise<void> {
    const id = await this.resolvePassId(idOrPublicId, true);
    await this.dataSource.transaction(async (manager) => {
      const passRepo = manager.getRepository(EventPass);
      const eventRepo = manager.getRepository(EventEntity);
      const registrationRepo =
        manager.getRepository(EventRegistration);

      const pass = await passRepo.findOne({
        where: { id },
        withDeleted: true,
      });

      if (!pass) {
        throw new NotFoundException('Pass not found');
      }
      if (this.isOrganizerScope(actor)) {
        const parentEvent = await eventRepo.findOne({
          where: { id: pass.eventId },
          withDeleted: true,
        });
        this.assertEventOwnership(parentEvent, actor);
      }

      const registrations = await registrationRepo.find({
        where: { passId: id },
        withDeleted: true,
      });

      for (const registration of registrations) {
        if (!registration.passNameSnapshot || registration.passNameSnapshot === 'Deleted pass') {
          registration.passNameSnapshot = pass.name;
        }
        registration.passPriceSnapshot ??= String(pass.price);
        registration.passId = null;
        registration.pass = null;
      }

      if (registrations.length > 0) {
        await registrationRepo.save(registrations);
      }

      await passRepo.delete(id);
    });
  }


  async softDeleteRegistration(
    idOrPublicId: number | string,
    actor?: ActorContext,
  ): Promise<{ deleted: true }> {
    const id = await this.resolveRegistrationId(idOrPublicId);
    await this.dataSource.transaction(async (manager) => {
      const registrationRepository = manager.getRepository(EventRegistration);
      const eventRepo = manager.getRepository(EventEntity);
      const registration = await registrationRepository.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!registration) throw new NotFoundException('Registration not found');
      if (this.isOrganizerScope(actor)) {
        const parentEvent = registration.eventId
          ? await eventRepo.findOne({ where: { id: registration.eventId }, withDeleted: true })
          : null;
        this.assertEventOwnership(parentEvent, actor);
      }

      if (registration.status === 'pending') {
        registration.status = 'cancelled';
        await registrationRepository.save(registration);
        await this.releaseRegistrationInventory(manager, registration);
      }
      await registrationRepository.softDelete(id);
    });

    return {
      deleted: true
    }
  }

  async restoreRegistration(idOrPublicId: number | string, actor?: ActorContext): Promise<void> {
    const id = await this.resolveRegistrationId(idOrPublicId, true);
    const registration = await this.registrationRepository.findOne({
      where: { id },
      withDeleted: true,
    });

    if (!registration) {
      throw new NotFoundException('Registration not found');
    }
    if (this.isOrganizerScope(actor)) {
      const parentEvent = registration.eventId && this.eventRepository
        ? await this.eventRepository.findOne({ where: { id: registration.eventId }, withDeleted: true })
        : null;
      this.assertEventOwnership(parentEvent, actor);
    }

    if (!registration.deletedAt) {
      throw new BadRequestException('Registration is not deleted');
    }

    await this.registrationRepository.restore(id);
  }

  async permanentlyDeleteRegistration(
    idOrPublicId: number | string,
    actor?: ActorContext,
  ): Promise<void> {
    const id = await this.resolveRegistrationId(idOrPublicId, true);
    await this.dataSource.transaction(async (manager) => {
      const registrationRepository = manager.getRepository(EventRegistration);
      const eventRepo = manager.getRepository(EventEntity);
      const registration = await registrationRepository.findOne({
        where: { id },
        withDeleted: true,
        lock: { mode: 'pessimistic_write' },
      });

      if (!registration) {
        throw new NotFoundException('Registration not found');
      }
      if (this.isOrganizerScope(actor)) {
        const parentEvent = registration.eventId
          ? await eventRepo.findOne({ where: { id: registration.eventId }, withDeleted: true })
          : null;
        this.assertEventOwnership(parentEvent, actor);
      }

      if (registration.status !== 'cancelled') {
        await this.releaseRegistrationInventory(manager, registration);
      }
      await registrationRepository.delete(id);
    });
  }

  private parseStrictDatePart(value: string, errorMessage: string): string {
    const trimmed = value.trim();
    const datePart = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? trimmed
      : /^\d{4}-\d{2}-\d{2}T/.test(trimmed)
        ? trimmed.slice(0, 10)
        : '';
    if (!datePart) {
      throw new BadRequestException(errorMessage);
    }
    const parsedDate = new Date(`${datePart}T00:00:00.000Z`);
    if (
      Number.isNaN(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== datePart
    ) {
      throw new BadRequestException(errorMessage);
    }
    return datePart;
  }

  private isTimeSlotEnded(
    slotDate: string,
    endTime: string,
    timeZone: string,
    now: Date = new Date(),
  ): boolean {
    const nowParts = this.getDateTimeParts(now, timeZone);
    if (slotDate < nowParts.date) return true;
    if (slotDate === nowParts.date && this.timeToSeconds(endTime) <= this.timeToSeconds(nowParts.time)) {
      return true;
    }
    return false;
  }

  private validateSlotNotInPast(
    event: EventEntity,
    slotDate: string,
    endTime: string,
    now: Date = new Date(),
  ): void {
    const timeZone = this.getEventTimeZone(event);
    if (this.isTimeSlotEnded(slotDate, endTime, timeZone, now)) {
      throw new BadRequestException('Time slot end time cannot be in the past');
    }
  }

  private localDateTimeToUtc(dateKey: string, timeStr: string, timeZone: string): Date {
    const [year, month, day] = dateKey.split('-').map(Number);
    const [hour = 0, minute = 0, second = 0] = timeStr.split(':').map((part) => Number(part) || 0);
    const target = Date.UTC(year, month - 1, day, hour, minute, second);
    let timestamp = target;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const parts = this.getDateTimeParts(new Date(timestamp), timeZone);
      const [pYear, pMonth, pDay] = parts.date.split('-').map(Number);
      const [pHour, pMinute, pSecond] = parts.time.split(':').map(Number);
      const represented = Date.UTC(pYear, pMonth - 1, pDay, pHour, pMinute, pSecond);
      const adjustment = target - represented;
      if (adjustment === 0) return new Date(timestamp);
      timestamp += adjustment;
    }

    return new Date(timestamp);
  }

  private validateSlotDate(
    event: EventEntity,
    slotDate: string,
    allowPast = false,
  ): void {
    if (typeof slotDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
      throw new BadRequestException('Time slot date must be a valid calendar date');
    }
    const parsedDate = new Date(`${slotDate}T00:00:00.000Z`);
    if (
      Number.isNaN(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== slotDate
    ) {
      throw new BadRequestException('Time slot date must be a valid calendar date');
    }
    const timeZone = this.getEventTimeZone(event);
    const startPart = this.getDateTimeParts(event.startDate, timeZone).date;
    const endPart = this.getDateTimeParts(event.endDate, timeZone).date;
    const todayPart = this.getDateTimeParts(new Date(), timeZone).date;
    if (!allowPast && slotDate < todayPart) {
      throw new BadRequestException('Time slot date cannot be in the past');
    }
    if (slotDate < startPart || slotDate > endPart) {
      throw new BadRequestException('Time slot date must be within the event date range');
    }
  }

  private validateSlotTimes(startTime: string, endTime: string): void {
    const timePattern = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/;
    if (
      typeof startTime !== 'string'
      || typeof endTime !== 'string'
      || !timePattern.test(startTime)
      || !timePattern.test(endTime)
    ) {
      throw new BadRequestException('Time slots must use valid 24-hour times');
    }
    if (this.timeToSeconds(endTime) <= this.timeToSeconds(startTime)) {
      throw new BadRequestException('Time slot end time must be later than its start time');
    }
  }

  private validateSlotWithinEventTimes(
    event: EventEntity,
    slotDate: string,
    startTime: string,
    endTime: string,
  ): void {
    const timeZone = this.getEventTimeZone(event);
    const eventStart = this.getDateTimeParts(event.startDate, timeZone);
    const eventEnd = this.getDateTimeParts(event.endDate, timeZone);

    if (
      slotDate === eventStart.date
      && this.timeToSeconds(startTime) < this.timeToSeconds(eventStart.time)
    ) {
      throw new BadRequestException(
        'Time slot cannot start before the event start time on the event start date',
      );
    }
    if (
      slotDate === eventEnd.date
      && this.timeToSeconds(endTime) > this.timeToSeconds(eventEnd.time)
    ) {
      throw new BadRequestException(
        'Time slot cannot end after the event end time on the event end date',
      );
    }
  }

  private async getBookedSlotsForPassInTimeSlot(
    registrationRepository: Repository<EventRegistration>,
    timeSlotId: number,
    passId: number,
  ): Promise<number> {
    const result = await registrationRepository
      .createQueryBuilder('registration')
      .withDeleted()
      .select('COALESCE(SUM(registration.quantity), 0)', 'bookedSlots')
      .where('registration.timeSlotId = :timeSlotId', { timeSlotId })
      .andWhere('registration.passId = :passId', { passId })
      .andWhere('registration.status IN (:...statuses)', {
        statuses: ['pending', 'confirmed'],
      })
      .getRawOne<{ bookedSlots: string | number }>();
    return Number(result?.bookedSlots ?? 0);
  }

  private getEventTimeZone(event: EventEntity): string {
    return this.validateTimeZone(event.timeZone || 'UTC');
  }

  private resolveEventTimeZone(event: EventEntity, requestedTimeZone?: string): string {
    const requested = requestedTimeZone === undefined
      ? undefined
      : this.validateTimeZone(requestedTimeZone);
    if (event.timeZone) {
      const current = this.validateTimeZone(event.timeZone);
      if (requested && requested !== current) {
        throw new BadRequestException('Use the event time zone when managing its time slots');
      }
      return current;
    }
    return requested ?? 'UTC';
  }

  private validateTimeZone(timeZone: string): string {
    if (typeof timeZone !== 'string' || !timeZone.trim()) {
      throw new BadRequestException('Event time zone must be a valid IANA time zone');
    }
    try {
      new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    } catch {
      throw new BadRequestException('Event time zone must be a valid IANA time zone');
    }
    return timeZone;
  }

  private getSafeTimeZone(timeZone?: string): string {
    if (typeof timeZone !== 'string' || !timeZone.trim()) return 'UTC';
    try {
      new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
      return timeZone;
    } catch {
      return 'UTC';
    }
  }

  private localMidnightToUtc(year: number, month: number, day: number, timeZone: string): Date {
    const target = Date.UTC(year, month - 1, day, 0, 0, 0);
    let timestamp = target;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const parts = this.getDateTimeParts(new Date(timestamp), timeZone);
      const [pYear, pMonth, pDay] = parts.date.split('-').map(Number);
      const [pHour, pMinute, pSecond] = parts.time.split(':').map(Number);
      const represented = Date.UTC(pYear, pMonth - 1, pDay, pHour, pMinute, pSecond);
      const adjustment = target - represented;
      if (adjustment === 0) return new Date(timestamp);
      timestamp += adjustment;
    }

    return new Date(timestamp);
  }

  private getLocalDayBounds(dateKey: string, timeZone: string): { start: Date; end: Date } {
    const [year, month, day] = dateKey.split('-').map(Number);
    const start = this.localMidnightToUtc(year, month, day, timeZone);
    const nextUtc = new Date(Date.UTC(year, month - 1, day + 1));
    const end = this.localMidnightToUtc(
      nextUtc.getUTCFullYear(),
      nextUtc.getUTCMonth() + 1,
      nextUtc.getUTCDate(),
      timeZone,
    );
    return { start, end };
  }

  private getDateTimeParts(value: Date | string, timeZone: string): {
    date: string;
    time: string;
  } {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Event date must be a valid timestamp');
    }
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
    return {
      date: `${values.year}-${values.month}-${values.day}`,
      time: `${values.hour}:${values.minute}:${values.second}`,
    };
  }

  private async assertNoSlotOverlap(
    timeSlotRepository: Repository<EventTimeSlot>,
    eventId: number,
    candidate: Pick<EventTimeSlot, 'slotDate' | 'startTime' | 'endTime'> & { isActive?: boolean },
    excludeId?: number,
  ): Promise<void> {
    if (candidate.isActive === false) return;
    const sameDaySlots = await timeSlotRepository.find({
      where: { eventId, slotDate: candidate.slotDate, isActive: true },
    });
    const candidateStart = this.timeToSeconds(candidate.startTime);
    const candidateEnd = this.timeToSeconds(candidate.endTime);
    const overlaps = sameDaySlots.some((slot) => {
      if (slot.id === excludeId) return false;
      return candidateStart < this.timeToSeconds(slot.endTime)
        && candidateEnd > this.timeToSeconds(slot.startTime);
    });
    if (overlaps) {
      throw new BadRequestException('Time slots for the same event cannot overlap');
    }
  }

  private timeToSeconds(value: string): number {
    const [hours, minutes, seconds = '0'] = value.split(':');
    return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  }

  private async releaseRegistrationInventory(
    manager: EntityManager,
    registration: EventRegistration,
  ): Promise<void> {
    if (registration.timeSlotId) {
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const timeSlot = await timeSlotRepository.findOne({
        where: { id: registration.timeSlotId },
        lock: { mode: 'pessimistic_write' },
      });
      if (timeSlot) {
        timeSlot.bookedSlots = Math.max(0, timeSlot.bookedSlots - registration.quantity);
        await timeSlotRepository.save(timeSlot);
      }
    }

    const passRepository = manager.getRepository(EventPass);
    if (registration.passId) {
      const pass = await passRepository.findOne({
        where: { id: registration.passId },
        withDeleted: true,
        lock: { mode: 'pessimistic_write' },
      });
      if (pass) {
        pass.soldSlots = Math.max(0, pass.soldSlots - registration.quantity);
        await passRepository.save(pass);
      }
    }
  }


  private serializeHighlight(item: EventHighlight) {
    return {
      id: item.id,
      publicId: item.publicId ?? null,
      eventId: item.eventId,
      category: item.category,
      name: item.name,
      roleTitle: item.roleTitle ?? null,
      description: item.description ?? null,
      imageUrl: item.imageUrl ?? null,
      sortOrder: item.sortOrder ?? 0,
      isActive: item.isActive !== false,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
  }

  private async verifyActorPassword(actor: ActorContext, rawPassword?: string): Promise<void> {
    const password = typeof rawPassword === 'string' ? rawPassword : '';
    if (!password.trim()) {
      throw new BadRequestException('Please enter your account password to verify this action');
    }
    if (!this.userRepository) {
      throw new Error('User repository is not configured');
    }
    const user = await this.userRepository.findOne({
      where: { id: actor.id },
      select: { id: true, email: true, password: true, isActive: true },
    });
    if (!user || !user.password || user.isActive === false) {
      throw new UnauthorizedException('Unable to verify your account credentials');
    }
    const matched = await bcrypt.compare(password, user.password);
    if (!matched) {
      throw new UnauthorizedException('Incorrect account password. Verification failed.');
    }
  }

  async verifyOrganizerHighlightsPassword(actor: ActorContext, password: string) {
    if (!this.isOrganizerScope(actor)) {
      throw new ForbiddenException('Only event organizers can enable Sponsors & Guests');
    }
    this.assertOrganizerCanManageHighlights(actor);
    await this.verifyActorPassword(actor, password);
    return { verified: true as const };
  }

  private assertEventNotEndedForHighlights(event: EventEntity): void {
    const state = resolveEventState(event);
    if (state.eventPhase === 'ended') {
      throw new BadRequestException(
        'This event has already ended. Sponsors & Guests cannot be enabled or modified on past events.',
      );
    }
  }

  async toggleEventHighlightsFeature(
    eventIdOrPublicId: number | string,
    dto: ToggleEventHighlightsDto,
    actor: ActorContext,
  ) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }
    if (!this.isOrganizerScope(actor)) {
      throw new ForbiddenException('Only event organizers can manage Sponsors & Guests');
    }
    this.assertOrganizerCanManageHighlights(actor);

    const event = await this.eventRepository.findOne({
      where: this.buildEventWhere(eventIdOrPublicId),
      relations: { passes: true, timeSlots: true, organizer: true, highlights: true } as any,
    });
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    this.assertEventOwnership(event, actor);
    this.assertEventNotEndedForHighlights(event);

    const nextEnabled = Boolean(dto.enabled);
    if (nextEnabled && !event.highlightsEnabled) {
      await this.verifyActorPassword(actor, dto.password);
    }

    event.highlightsEnabled = nextEnabled;
    const saved = await this.eventRepository.save(event);
    return this.serializeEventSummary(saved);
  }

  private async findOrganizerEventForHighlights(
    eventIdOrPublicId: number | string,
    actor: ActorContext,
    requireEnabled = true,
    requireNotEnded = true,
  ): Promise<EventEntity> {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }
    if (!this.isOrganizerScope(actor)) {
      throw new ForbiddenException('Only event organizers can manage Sponsors & Guests');
    }
    if (requireEnabled) {
      this.assertOrganizerCanManageHighlights(actor);
    }
    const event = await this.eventRepository.findOne({
      where: this.buildEventWhere(eventIdOrPublicId),
    });
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    this.assertEventOwnership(event, actor);
    if (requireNotEnded) {
      this.assertEventNotEndedForHighlights(event);
    }
    if (requireEnabled && !event.highlightsEnabled) {
      throw new ForbiddenException(
        'Enable the Sponsors & Guests feature on this event (with password verification) before adding entries',
      );
    }
    return event;
  }

  private buildHighlightWhere(
    highlightIdOrPublicId: number | string,
    eventId: number,
  ): { id: number; eventId: number } | { publicId: string; eventId: number } {
    const parsed = parseEntityIdentifier(highlightIdOrPublicId, PUBLIC_ID_PREFIXES.highlight);
    return parsed.id !== undefined
      ? { id: parsed.id, eventId }
      : { publicId: parsed.publicId!, eventId };
  }

  async getEventHighlights(eventIdOrPublicId: number | string, actor: ActorContext) {
    if (!this.highlightRepository) {
      throw new Error('Event highlight repository is not configured');
    }
    const event = await this.findOrganizerEventForHighlights(
      eventIdOrPublicId,
      actor,
      false,
      false,
    );
    const items = await this.highlightRepository.find({
      where: { eventId: event.id },
      order: { sortOrder: 'ASC', id: 'ASC' },
    });
    return {
      eventId: event.id,
      eventPublicId: event.publicId ?? null,
      eventName: event.name,
      highlightsEnabled: Boolean(event.highlightsEnabled),
      items: items.map((item) => this.serializeHighlight(item)),
    };
  }

  async createEventHighlight(
    eventIdOrPublicId: number | string,
    dto: CreateEventHighlightDto,
    actor: ActorContext,
  ) {
    if (!this.highlightRepository) {
      throw new Error('Event highlight repository is not configured');
    }
    const event = await this.findOrganizerEventForHighlights(eventIdOrPublicId, actor, true);
    const trimmedName = dto.name.trim();
    if (!trimmedName) {
      throw new BadRequestException('Name is required');
    }

    const existingCount = await this.highlightRepository.count({
      where: { eventId: event.id },
    });

    const item = this.highlightRepository.create({
      eventId: event.id,
      category: dto.category,
      name: trimmedName,
      roleTitle: dto.roleTitle?.trim() || null,
      description: dto.description?.trim() || null,
      sortOrder: dto.sortOrder ?? existingCount,
      isActive: dto.isActive ?? true,
    });
    const saved = await this.highlightRepository.save(item);
    return this.serializeHighlight(saved);
  }

  async updateEventHighlight(
    eventIdOrPublicId: number | string,
    highlightIdOrPublicId: number | string,
    dto: UpdateEventHighlightDto,
    actor: ActorContext,
  ) {
    if (!this.highlightRepository) {
      throw new Error('Event highlight repository is not configured');
    }
    const event = await this.findOrganizerEventForHighlights(eventIdOrPublicId, actor, true);
    const item = await this.highlightRepository.findOne({
      where: this.buildHighlightWhere(highlightIdOrPublicId, event.id),
    });
    if (!item) {
      throw new NotFoundException('Sponsor or guest entry not found');
    }

    if (dto.category !== undefined) item.category = dto.category;
    if (dto.name !== undefined) {
      const trimmed = dto.name.trim();
      if (!trimmed) throw new BadRequestException('Name cannot be empty');
      item.name = trimmed;
    }
    if (dto.roleTitle !== undefined) {
      item.roleTitle = dto.roleTitle.trim() || null;
    }
    if (dto.description !== undefined) {
      item.description = dto.description.trim() || null;
    }
    if (dto.sortOrder !== undefined) item.sortOrder = dto.sortOrder;
    if (dto.isActive !== undefined) item.isActive = dto.isActive;

    const saved = await this.highlightRepository.save(item);
    return this.serializeHighlight(saved);
  }

  async uploadEventHighlightImage(
    eventIdOrPublicId: number | string,
    highlightIdOrPublicId: number | string,
    file: UploadedEventImageFile | undefined,
    actor: ActorContext,
  ) {
    if (!this.highlightRepository) {
      throw new Error('Event highlight repository is not configured');
    }
    if (!file) {
      throw new BadRequestException('Select an image file to upload');
    }
    const event = await this.findOrganizerEventForHighlights(eventIdOrPublicId, actor, true);
    const item = await this.highlightRepository.findOne({
      where: this.buildHighlightWhere(highlightIdOrPublicId, event.id),
    });
    if (!item) {
      throw new NotFoundException('Sponsor or guest entry not found');
    }

    const previousImageUrl = item.imageUrl;
    const uploadedUrl = await uploadHighlightImageToCloudinary(event.id, item.id, file);
    item.imageUrl = uploadedUrl;

    let saved: EventHighlight;
    try {
      saved = await this.highlightRepository.save(item);
    } catch (error) {
      await deleteStoredEventImage(uploadedUrl);
      throw error;
    }

    if (previousImageUrl && previousImageUrl !== saved.imageUrl) {
      await deleteStoredEventImage(previousImageUrl);
    }

    return this.serializeHighlight(saved);
  }

  async removeEventHighlightImage(
    eventIdOrPublicId: number | string,
    highlightIdOrPublicId: number | string,
    actor: ActorContext,
  ) {
    if (!this.highlightRepository) {
      throw new Error('Event highlight repository is not configured');
    }
    const event = await this.findOrganizerEventForHighlights(eventIdOrPublicId, actor, true);
    const item = await this.highlightRepository.findOne({
      where: this.buildHighlightWhere(highlightIdOrPublicId, event.id),
    });
    if (!item) {
      throw new NotFoundException('Sponsor or guest entry not found');
    }
    const previousImageUrl = item.imageUrl;
    item.imageUrl = null;
    const saved = await this.highlightRepository.save(item);
    if (previousImageUrl) {
      await deleteStoredEventImage(previousImageUrl);
    }
    return this.serializeHighlight(saved);
  }

  async deleteEventHighlight(
    eventIdOrPublicId: number | string,
    highlightIdOrPublicId: number | string,
    actor: ActorContext,
  ) {
    if (!this.highlightRepository) {
      throw new Error('Event highlight repository is not configured');
    }
    const event = await this.findOrganizerEventForHighlights(eventIdOrPublicId, actor, true);
    const item = await this.highlightRepository.findOne({
      where: this.buildHighlightWhere(highlightIdOrPublicId, event.id),
    });
    if (!item) {
      throw new NotFoundException('Sponsor or guest entry not found');
    }
    const previousImageUrl = item.imageUrl;
    await this.highlightRepository.remove(item);
    if (previousImageUrl) {
      await deleteStoredEventImage(previousImageUrl);
    }
    return { deleted: true as const };
  }

  private async deactivateExpiredEvents(): Promise<void> {
    await this.eventRepository!.update(
      { endDate: LessThanOrEqual(new Date()), isActive: true },
      { isActive: false },
    );
  }
}
