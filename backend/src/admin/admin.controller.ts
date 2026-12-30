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
  UseGuards,
} from '@nestjs/common';
import { AdminAuthGuard } from '../auth/guards/admin-guards.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { RequirePermission, Roles } from '../auth/decorators/roles.decorator.js';
import { AdminService } from './admin.service.js';
import { CreateOrganizerDto } from './dto/create-organizer.dto.js';
import { UpdateOrganizerPermissionsDto } from './dto/update-organizer-permissions.dto.js';
import { UpdateUserRoleDto } from './dto/update-user-role.dto.js';
import { UpdateUserStatusDto } from './dto/update-user-status.dto.js';
import { CreateGateStaffDto, UpdateGateStaffDto } from './dto/gate-staff.dto.js';
import { TransferOwnershipDto } from './dto/transfer-ownership.dto.js';
import { ResetGateStaffPasswordDto } from './dto/reset-gate-staff-password.dto.js';
import {
  AdminResetUserPasswordDto,
  BulkDeleteAuditLogsDto,
  PurgeAuditLogsDto,
  SendTestEmailDto,
  UpdateOrganizerProfileDto,
  UpdatePlatformSettingsDto,
} from './dto/super-admin-governance.dto.js';
import {
  CreateQuotaRequestDto,
  ReviewQuotaRequestDto,
} from './dto/quota-request.dto.js';

@Controller('admin')
@UseGuards(AdminAuthGuard, RolesGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get()
  @Roles('gate_staff', 'organizer', 'super_admin')
  getDashboard(@Req() req: any) {
    return {
      success: true,
      message:
        req?.user?.role === 'super_admin'
          ? 'Welcome Super Admin'
          : req?.user?.role === 'gate_staff'
            ? 'Welcome Gate Staff'
            : 'Welcome Organizer',
      role: req?.user?.role ?? 'super_admin',
      permissions: req?.user?.permissions ?? null,
    };
  }

  @Get('platform/overview')
  @Roles('super_admin')
  getPlatformOverview() {
    return this.adminService.getPlatformOverview();
  }

  @Get('platform/settings')
  @Roles('super_admin')
  getPlatformSettings() {
    return this.adminService.getPlatformSettings();
  }

  @Patch('platform/settings')
  @Roles('super_admin')
  updatePlatformSettings(
    @Body() dto: UpdatePlatformSettingsDto,
    @Req() req: any,
  ) {
    return this.adminService.updatePlatformSettings(dto, req.user);
  }

  @Post('platform/mail-test')
  @Roles('super_admin')
  sendPlatformTestEmail(
    @Body() body: SendTestEmailDto,
    @Req() req: any,
  ) {
    return this.adminService.sendPlatformTestEmail(body?.to, req.user);
  }

  @Get('audit-logs')
  @Roles('super_admin')
  listAuditLogs(
    @Query('action') action?: string,
    @Query('search') search?: string,
    @Query('dateRange') dateRange?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listAuditLogs({
      action,
      search,
      dateRange,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('audit-logs/bulk-delete')
  @Roles('super_admin')
  bulkDeleteAuditLogs(@Body() dto: BulkDeleteAuditLogsDto) {
    return this.adminService.bulkDeleteAuditLogs(dto);
  }

  @Post('audit-logs/purge')
  @Roles('super_admin')
  purgeAuditLogs(@Body() dto: PurgeAuditLogsDto, @Req() req: any) {
    return this.adminService.purgeAuditLogs(dto, req.user);
  }

  @Delete('audit-logs/:id')
  @Roles('super_admin')
  deleteAuditLog(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.deleteAuditLog(id);
  }

  @Get('organizers')
  @Roles('super_admin')
  listOrganizers() {
    return this.adminService.listOrganizers();
  }

  @Post('organizers')
  @Roles('super_admin')
  createOrganizer(@Body() dto: CreateOrganizerDto, @Req() req: any) {
    return this.adminService.createOrganizer(dto, req.user.id, req.user);
  }

  @Patch('organizers/:id')
  @Roles('super_admin')
  updateOrganizerProfile(
    @Param('id') id: string,
    @Body() dto: UpdateOrganizerProfileDto,
    @Req() req: any,
  ) {
    return this.adminService.updateOrganizerProfile(id, dto, req.user);
  }

  @Patch('organizers/:id/permissions')
  @Roles('super_admin')
  updateOrganizerPermissions(
    @Param('id') id: string,
    @Body() dto: UpdateOrganizerPermissionsDto,
    @Req() req: any,
  ) {
    return this.adminService.updateOrganizerPermissions(id, dto, req.user);
  }

  @Get('users')
  @Roles('super_admin')
  listUsers(@Query('role') role?: string, @Query('search') search?: string) {
    return this.adminService.listUsers({ role, search });
  }

  @Patch('users/:id/role')
  @Roles('super_admin')
  updateUserRole(
    @Param('id') id: string,
    @Body() dto: UpdateUserRoleDto,
    @Req() req: any,
  ) {
    return this.adminService.updateUserRole(id, dto, req.user.id, req.user);
  }

  @Patch('users/:id/status')
  @Roles('super_admin')
  updateUserStatus(
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
    @Req() req: any,
  ) {
    return this.adminService.updateUserStatus(
      id,
      dto.isActive,
      req.user.id,
      dto.password,
      req.user,
      dto.reactivateGateStaff,
    );
  }

  @Patch('users/:id/reset-password')
  @Roles('super_admin')
  resetUserPassword(
    @Param('id') id: string,
    @Body() dto: AdminResetUserPasswordDto,
    @Req() req: any,
  ) {
    return this.adminService.resetUserPassword(id, dto, req.user);
  }

  @Get('gate-staff')
  @Roles('organizer')
  listGateStaff(@Req() req: any) {
    return this.adminService.listGateStaff(req.user);
  }

  @Get('gate-staff/former')
  @Roles('organizer')
  listFormerGateTeam(@Req() req: any) {
    return this.adminService.listFormerGateTeam(req.user);
  }

  @Post('gate-staff')
  @UseGuards(PermissionsGuard)
  @Roles('organizer')
  @RequirePermission('canScanQr')
  createGateStaff(@Body() dto: CreateGateStaffDto, @Req() req: any) {
    return this.adminService.createGateStaff(dto, req.user);
  }

  @Patch('gate-staff/:id')
  @Roles('organizer')
  updateGateStaff(
    @Param('id') id: string,
    @Body() dto: UpdateGateStaffDto,
    @Req() req: any,
  ) {
    return this.adminService.updateGateStaff(id, dto, req.user);
  }

  @Patch('gate-staff/:id/demote')
  @Roles('organizer')
  demoteGateStaff(@Param('id') id: string, @Req() req: any) {
    return this.adminService.demoteGateStaff(id, req.user);
  }

  @Post('gate-staff/:id/restore-staff')
  @Roles('organizer')
  restoreGateStaff(@Param('id') id: string, @Req() req: any) {
    return this.adminService.restoreGateStaff(id, req.user);
  }

  @Patch('gate-staff/:id/reset-password')
  @Roles('organizer')
  resetGateStaffPassword(
    @Param('id') id: string,
    @Body() dto: ResetGateStaffPasswordDto,
    @Req() req: any,
  ) {
    return this.adminService.resetGateStaffPassword(id, dto, req.user);
  }

  @Post('gate-staff/:id/transfer-ownership')
  @Roles('organizer')
  transferOrganizership(
    @Param('id') id: string,
    @Body() dto: TransferOwnershipDto,
    @Req() req: any,
  ) {
    return this.adminService.transferOrganizership(id, dto, req.user);
  }

  @Get('approvals')
  @Roles('super_admin')
  getApprovals(
    @Query('search') search?: string,
    @Query('organizerId') organizerId?: string,
  ) {
    return this.adminService.getApprovals({ search, organizerId });
  }

  @Patch('quota-requests/:id/review')
  @Roles('super_admin')
  reviewQuotaRequest(
    @Param('id') id: string,
    @Body() dto: ReviewQuotaRequestDto,
    @Req() req: any,
  ) {
    return this.adminService.reviewQuotaRequest(id, dto, req.user);
  }

  @Post('quota-requests')
  @Roles('organizer')
  createQuotaRequest(
    @Body() dto: CreateQuotaRequestDto,
    @Req() req: any,
  ) {
    return this.adminService.createQuotaRequest(dto, req.user);
  }

  @Get('quota-requests/mine')
  @Roles('organizer')
  listMyQuotaRequests(@Req() req: any) {
    return this.adminService.listMyQuotaRequests(req.user);
  }

  @Delete('quota-requests/:id')
  @Roles('organizer')
  cancelMyQuotaRequest(
    @Param('id') id: string,
    @Req() req: any,
  ) {
    return this.adminService.cancelMyQuotaRequest(id, req.user);
  }
}
