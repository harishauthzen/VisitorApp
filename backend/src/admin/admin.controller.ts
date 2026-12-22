import {
  Body,
  Controller,
  Get,
  Param,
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

  @Get('organizers')
  @Roles('super_admin')
  listOrganizers() {
    return this.adminService.listOrganizers();
  }

  @Post('organizers')
  @Roles('super_admin')
  createOrganizer(@Body() dto: CreateOrganizerDto, @Req() req: any) {
    return this.adminService.createOrganizer(dto, req.user.id);
  }

  @Patch('organizers/:id/permissions')
  @Roles('super_admin')
  updateOrganizerPermissions(
    @Param('id') id: string,
    @Body() dto: UpdateOrganizerPermissionsDto,
  ) {
    return this.adminService.updateOrganizerPermissions(id, dto);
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
    return this.adminService.updateUserRole(id, dto, req.user.id);
  }

  @Patch('users/:id/status')
  @Roles('super_admin')
  updateUserStatus(
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
    @Req() req: any,
  ) {
    return this.adminService.updateUserStatus(id, dto.isActive, req.user.id);
  }

  @Get('gate-staff')
  @Roles('organizer', 'super_admin')
  listGateStaff(@Req() req: any) {
    return this.adminService.listGateStaff(req.user);
  }

  @Post('gate-staff')
  @UseGuards(PermissionsGuard)
  @Roles('organizer', 'super_admin')
  @RequirePermission('canScanQr')
  createGateStaff(@Body() dto: CreateGateStaffDto, @Req() req: any) {
    return this.adminService.createGateStaff(dto, req.user);
  }

  @Patch('gate-staff/:id')
  @Roles('organizer', 'super_admin')
  updateGateStaff(
    @Param('id') id: string,
    @Body() dto: UpdateGateStaffDto,
    @Req() req: any,
  ) {
    return this.adminService.updateGateStaff(id, dto, req.user);
  }
}
