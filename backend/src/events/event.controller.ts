import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import {
  createEventImageMulterOptions,
  type UploadedEventImageFile,
} from './event-media.util.js';
import { CreateEventDto } from './dto/create-event.dto.js';
import { CreateEventPassDto } from './dto/create-event-pass.dto.js';
import { CreateRegistrationDto } from './dto/create-registration.dto.js';
import { CreateEventTimeSlotDto } from './dto/create-event-time-slot.dto.js';
import { UpdateEventTimeSlotDto } from './dto/update-event-time-slot.dto.js';
import { BulkCreateTimeSlotsDto } from './dto/bulk-create-time-slots.dto.js';
import {
  CreateEventHighlightDto,
  ToggleEventHighlightsDto,
  UpdateEventHighlightDto,
  VerifyHighlightsPasswordDto,
} from './dto/event-highlight.dto.js';
import { EventService } from './event.service.js';
import { AdminAuthGuard } from '../auth/guards/admin-guards.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { RequirePermission, Roles } from '../auth/decorators/roles.decorator.js';

@Controller('events')
export class EventController {
  constructor(private readonly eventService: EventService) { }

  @Post()
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canCreateEvents')
  createEvent(@Body() dto: CreateEventDto, @Req() req: any) {
    return this.eventService.createEvent(dto, req.user);
  }

  @Get()
  getEvents() {
    return this.eventService.getEvents({ includeUnpublished: false });
  }

  @Get('platform-status')
  getPublicPlatformStatus() {
    return this.eventService.getPublicPlatformStatus();
  }

  @Get('admin/all')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('gate_staff', 'organizer', 'super_admin')
  getAdminEvents(@Req() req: any) {
    return this.eventService.getEvents({ includeUnpublished: true, actor: req.user });
  }

  @Get('admin/:id')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  getAdminEventById(@Param('id') id: string, @Req() req: any) {
    return this.eventService.getEventById(id, { includeUnpublished: true, actor: req.user });
  }

  @Get('dashboard/summary')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  getDashboardSummary(@Req() req: any) {
    return this.eventService.getAdminDashboardSummary(req.user);
  }

  @Get('registrations')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  getAllRegistrations(@Req() req: any) {
    return this.eventService.getAllRegistrations(req.user);
  }

  @Get('registrations/deleted')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  getAllDeletedRegistrations(@Req() req: any) {
    return this.eventService.getAllDeletedRegistrations(req.user);
  }

  @Post('registrations/verify-qr')
  @Throttle({ default: { limit: 240, ttl: 60000 } })
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('gate_staff', 'organizer')
  @RequirePermission('canScanQr')
  async verifyQr(
    @Body()
    body: {
      qrToken?: string;
      code?: string;
      expectedEventId?: string | number;
      verificationMethod?: 'camera' | 'manual_token' | 'booking_code';
      strictScheduleCheck?: boolean;
      earlyGraceMinutes?: number;
      admitCount?: number;
      previewOnly?: boolean;
    },
    @Req() req: any,
  ) {
    const token = body?.qrToken ?? body?.code ?? '';
    return this.eventService.verifyQr(token, req.user.id, req.user, {
      expectedEventId: body?.expectedEventId,
      verificationMethod: body?.verificationMethod,
      strictScheduleCheck: body?.strictScheduleCheck,
      earlyGraceMinutes: body?.earlyGraceMinutes,
      admitCount: body?.admitCount,
      previewOnly: body?.previewOnly,
    });
  }

  @Post('registrations/undo-checkin')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('gate_staff', 'organizer')
  @RequirePermission('canScanQr')
  async undoCheckIn(
    @Body() body: { scanId?: string | number },
    @Req() req: any,
  ) {
    return this.eventService.undoQrCheckIn(body?.scanId ?? '', req.user);
  }

  @Get('registrations/scan-count')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('gate_staff', 'organizer')
  @RequirePermission('canViewScanHistory')
  async scanCount(
    @Query('timeZone') timeZone: string | undefined,
    @Query('eventId') eventId: string | undefined,
    @Req() req: any,
  ) {
    return this.eventService.scanCount(timeZone, req.user, eventId || undefined);
  }

  @Get('registrations/check-in-progress')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('gate_staff', 'organizer')
  @RequirePermission('canViewScanHistory')
  async getCheckInProgress(
    @Req() req: any,
    @Query('eventId') eventId?: string,
    @Query('date') date?: string,
  ) {
    return this.eventService.getCheckInProgress(
      { eventId: eventId || undefined, date: date || undefined },
      req.user,
    );
  }

  @Get('registrations/scan-history/deleted')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer')
  @RequirePermission('canViewScanHistory')
  async getDeletedScanHistory(@Req() req: any) {
    return this.eventService.getDeletedScanHistory(req.user);
  }

  @Get('registrations/scan-history')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('gate_staff', 'organizer')
  @RequirePermission('canViewScanHistory')
  async getScanHistory(
    @Req() req: any,
    @Query('search') search?: string,
    @Query('eventId') eventId?: string,
    @Query('organizerId') organizerId?: string,
    @Query('scannedByAdminId') scannedByAdminId?: string,
    @Query('result') result?: string,
    @Query('method') method?: string,
    @Query('date') date?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('timeZone') timeZone?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
  ) {
    return this.eventService.getScanHistory(
      {
        search,
        eventId: eventId || undefined,
        organizerId: organizerId || undefined,
        scannedByAdminId: scannedByAdminId || undefined,
        result,
        method,
        date,
        fromDate,
        toDate,
        timeZone,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
        sortBy,
        sortDir,
      },
      req.user,
    );
  }

  @Delete('registrations/scan-history/:scanId')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer')
  @RequirePermission('canDeleteScanHistory')
  async softDeleteScanHistoryRecord(
    @Param('scanId') scanId: string,
    @Req() req: any,
  ) {
    return this.eventService.softDeleteScanHistoryRecord(scanId, req.user);
  }

  @Patch('registrations/scan-history/:scanId/restore')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer')
  @RequirePermission('canDeleteScanHistory')
  async restoreScanHistoryRecord(
    @Param('scanId') scanId: string,
    @Req() req: any,
  ) {
    return this.eventService.restoreScanHistoryRecord(scanId, req.user);
  }

  @Delete('registrations/scan-history/:scanId/permanent')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer')
  @RequirePermission('canPermanentlyDelete')
  async permanentlyDeleteScanHistoryRecord(
    @Param('scanId') scanId: string,
    @Req() req: any,
  ) {
    return this.eventService.permanentlyDeleteScanHistoryRecord(scanId, req.user);
  }

  @Get('registrations/:id')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  getRegistrationById(@Param('id') id: string, @Req() req: any) {
    return this.eventService.getRegistrationById(id, req.user);
  }

  @Delete('registrations/:id')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canDeleteRecords')
  softDeleteRegistration(
    @Param('id') registrationID: string,
    @Req() req: any,
  ) {
    return this.eventService.softDeleteRegistration(registrationID, req.user);
  }

  @Patch('registrations/:id/cancel')
  @UseGuards(AuthGuard(['user-jwt', 'admin-jwt']))
  cancelPendingRegistration(
    @Req() req: any,
    @Param('id') registrationId: string,
  ) {
    return this.eventService.cancelPendingRegistration(registrationId, req.user.id);
  }

  @Patch('registrations/:id/restore')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  restoreRegistration(
    @Param('id') registrationID: string,
    @Req() req: any,
  ) {
    return this.eventService.restoreRegistration(registrationID, req.user);
  }

  @Delete('registrations/:id/permanent')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canPermanentlyDelete')
  permanentlyDeleteRegistration(
    @Param('id') registrationID: string,
    @Req() req: any,
  ) {
    return this.eventService.permanentlyDeleteRegistration(registrationID, req.user);
  }

  @Get('deleted')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  getAllDeletedEvents(@Req() req: any) {
    return this.eventService.getAllDeletedEvents(req.user);
  }

  @Get('passes/deleted')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  getDeletedPasses(@Req() req: any) {
    return this.eventService.getDeletedPasses(req.user);
  }

  @Post('highlights/verify-password')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer')
  verifyHighlightsPassword(
    @Body() dto: VerifyHighlightsPasswordDto,
    @Req() req: any,
  ) {
    return this.eventService.verifyOrganizerHighlightsPassword(req.user, dto.password);
  }

  @Get(':id')
  getEventById(@Param('id') id: string) {
    return this.eventService.getEventById(id, { includeUnpublished: false });
  }

  @Get(':id/slots')
  getEventTimeSlots(
    @Param('id') eventId: string,
    @Query('date') slotDate?: string,
    @Query('passId') passId?: string,
  ) {
    return this.eventService.getEventTimeSlots(
      eventId,
      slotDate,
      passId === undefined || passId === '' ? undefined : passId,
    );
  }

  @Patch(':id/reassign')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('super_admin')
  reassignEventOrganizer(
    @Param('id') id: string,
    @Body('organizerId', ParseIntPipe) organizerId: number,
    @Req() req: any,
  ) {
    return this.eventService.reassignEventOrganizer(id, organizerId, req.user);
  }

  @Post(':id/images')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'cardImage', maxCount: 1 },
        { name: 'bannerImage', maxCount: 1 },
      ],
      createEventImageMulterOptions(),
    ),
  )
  uploadEventImages(
    @Param('id') id: string,
    @UploadedFiles()
    files: {
      cardImage?: UploadedEventImageFile[];
      bannerImage?: UploadedEventImageFile[];
    },
    @Req() req: any,
  ) {
    return this.eventService.uploadEventImages(id, files, req.user);
  }

  @Delete(':id/images/:slot')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  removeEventImage(
    @Param('id') id: string,
    @Param('slot') slot: string,
    @Req() req: any,
  ) {
    return this.eventService.removeEventImage(id, slot, req.user);
  }

  @Patch(':id/highlights-feature')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer')
  toggleEventHighlightsFeature(
    @Param('id') id: string,
    @Body() dto: ToggleEventHighlightsDto,
    @Req() req: any,
  ) {
    return this.eventService.toggleEventHighlightsFeature(id, dto, req.user);
  }

  @Get(':id/highlights')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer')
  getEventHighlights(@Param('id') id: string, @Req() req: any) {
    return this.eventService.getEventHighlights(id, req.user);
  }

  @Post(':id/highlights')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer')
  createEventHighlight(
    @Param('id') id: string,
    @Body() dto: CreateEventHighlightDto,
    @Req() req: any,
  ) {
    return this.eventService.createEventHighlight(id, dto, req.user);
  }

  @Patch(':id/highlights/:highlightId')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer')
  updateEventHighlight(
    @Param('id') id: string,
    @Param('highlightId') highlightId: string,
    @Body() dto: UpdateEventHighlightDto,
    @Req() req: any,
  ) {
    return this.eventService.updateEventHighlight(id, highlightId, dto, req.user);
  }

  @Post(':id/highlights/:highlightId/image')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer')
  @UseInterceptors(FileInterceptor('image', createEventImageMulterOptions()))
  uploadEventHighlightImage(
    @Param('id') id: string,
    @Param('highlightId') highlightId: string,
    @UploadedFile() file: UploadedEventImageFile,
    @Req() req: any,
  ) {
    return this.eventService.uploadEventHighlightImage(id, highlightId, file, req.user);
  }

  @Delete(':id/highlights/:highlightId/image')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer')
  removeEventHighlightImage(
    @Param('id') id: string,
    @Param('highlightId') highlightId: string,
    @Req() req: any,
  ) {
    return this.eventService.removeEventHighlightImage(id, highlightId, req.user);
  }

  @Delete(':id/highlights/:highlightId')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer')
  deleteEventHighlight(
    @Param('id') id: string,
    @Param('highlightId') highlightId: string,
    @Req() req: any,
  ) {
    return this.eventService.deleteEventHighlight(id, highlightId, req.user);
  }

  @Post(':id/duplicate')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canCreateEvents')
  duplicateEvent(@Param('id') id: string, @Req() req: any) {
    return this.eventService.duplicateEvent(id, req.user);
  }

  @Patch(':id')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  updateEvent(
    @Param('id') id: string,
    @Body() dto: Partial<CreateEventDto>,
    @Req() req: any,
  ) {
    return this.eventService.updateEvent(id, dto, req.user);
  }

  @Delete(':id')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canDeleteRecords')
  softDeleteEvent(@Param('id') id: string, @Req() req: any) {
    return this.eventService.softDeleteEvent(id, req.user);
  }

  @Delete(':id/permanent')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canPermanentlyDelete')
  permanentlyDeleteEvent(
    @Param('id') id: string,
    @Req() req: any,
  ) {
    return this.eventService.permanentlyDeleteEvent(id, req.user);
  }

  @Patch(':id/restore')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  restoreEvent(@Param('id') id: string, @Req() req: any) {
    return this.eventService.restoreEvent(id, req.user);
  }

  @Post(':id/passes')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  createPass(
    @Param('id') eventId: string,
    @Body() dto: CreateEventPassDto,
    @Req() req: any,
  ) {
    return this.eventService.createPass(eventId, dto, req.user);
  }

  @Post(':id/slots/bulk')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canUseTimeSlots')
  bulkCreateEventTimeSlots(
    @Param('id') eventId: string,
    @Body() dto: BulkCreateTimeSlotsDto,
    @Req() req: any,
  ) {
    return this.eventService.bulkCreateEventTimeSlots(eventId, dto, req.user);
  }

  @Post(':id/slots')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canUseTimeSlots')
  createEventTimeSlot(
    @Param('id') eventId: string,
    @Body() dto: CreateEventTimeSlotDto,
    @Req() req: any,
  ) {
    return this.eventService.createEventTimeSlot(eventId, dto, req.user);
  }

  @Patch(':id/slots/:slotId')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canUseTimeSlots')
  updateEventTimeSlot(
    @Param('id') eventId: string,
    @Param('slotId', ParseIntPipe) slotId: number,
    @Body() dto: UpdateEventTimeSlotDto,
    @Req() req: any,
  ) {
    return this.eventService.updateEventTimeSlot(eventId, slotId, dto, req.user);
  }

  @Delete(':id/slots/:slotId')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canUseTimeSlots')
  deleteEventTimeSlot(
    @Param('id') eventId: string,
    @Param('slotId', ParseIntPipe) slotId: number,
    @Req() req: any,
  ) {
    return this.eventService.deleteEventTimeSlot(eventId, slotId, req.user);
  }

  @Get(':id/passes')
  getPasses(@Param('id') eventId: string) {
    return this.eventService.getPasses(eventId);
  }

  @Patch(':id/passes/:passId')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  updatePass(
    @Param('id') eventId: string,
    @Param('passId') passId: string,
    @Body() dto: Partial<CreateEventPassDto>,
    @Req() req: any,
  ) {
    return this.eventService.updatePass(eventId, passId, dto, req.user);
  }

  @Delete(':id/passes/:passId')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canDeleteRecords')
  softDeletePass(
    @Param('passId') passId: string,
    @Req() req: any,
  ) {
    return this.eventService.softDeletePass(passId, req.user);
  }

  @Patch(':id/passes/:passId/restore')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  restorePass(@Param('passId') passId: string, @Req() req: any) {
    return this.eventService.restorePass(passId, req.user);
  }

  @Delete(':id/passes/:passId/permanent')
  @UseGuards(AdminAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canPermanentlyDelete')
  permanentlyDeletePass(
    @Param('passId') passId: string,
    @Req() req: any,
  ) {
    return this.eventService.permanentlyDeletePass(passId, req.user);
  }

  @Post(':id/register')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @UseGuards(AuthGuard(['user-jwt', 'admin-jwt']))
  createRegistration(
    @Req() req: any,
    @Param('id') eventId: string,
    @Body() dto: CreateRegistrationDto,
  ) {
    return this.eventService.createRegistration(
      {
        ...dto,
        eventId,
      },
      req.user.id,
    );
  }

  @Get(':id/registrations')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('organizer', 'super_admin')
  getRegistrations(
    @Param('id') eventId: string,
    @Req() req: any,
  ) {
    return this.eventService.findRegistrationsByEvent(eventId, req.user);
  }
}
