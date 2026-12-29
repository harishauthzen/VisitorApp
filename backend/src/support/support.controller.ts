import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AdminAuthGuard } from '../auth/guards/admin-guards.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import {
  createEventImageMulterOptions,
  type UploadedEventImageFile,
} from '../events/event-media.util.js';
import { SupportService } from './support.service.js';
import {
  BulkDeleteSupportTicketsDto,
  CreateSupportTicketDto,
  PurgeClosedSupportTicketsDto,
  ReplySupportTicketDto,
  UpdateSupportTicketDto,
} from './dto/support-ticket.dto.js';

@Controller('support')
@UseGuards(AdminAuthGuard, RolesGuard)
export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  @Get('summary')
  @Roles('gate_staff', 'organizer', 'super_admin')
  getSummary(@Req() req: any) {
    return this.supportService.getSummary(req.user);
  }

  @Get('context-events')
  @Roles('gate_staff', 'organizer', 'super_admin')
  listContextEvents(@Req() req: any) {
    return this.supportService.listContextEvents(req.user);
  }

  @Get('tickets')
  @Roles('gate_staff', 'organizer', 'super_admin')
  listTickets(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('category') category?: string,
    @Query('role') role?: string,
    @Query('scope') scope?: string,
    @Query('search') search?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
  ) {
    return this.supportService.listTickets(req.user, {
      status,
      priority,
      category,
      role,
      scope,
      search,
      sortBy,
      sortDir,
    });
  }

  @Post('tickets')
  @Roles('gate_staff', 'organizer')
  @UseInterceptors(FileInterceptor('attachment', createEventImageMulterOptions()))
  createTicket(
    @Body() dto: CreateSupportTicketDto,
    @UploadedFile() attachment: UploadedEventImageFile | undefined,
    @Req() req: any,
  ) {
    return this.supportService.createTicket(dto, req.user, attachment);
  }

  @Post('tickets/bulk-delete')
  @Roles('super_admin')
  bulkDeleteTickets(@Body() dto: BulkDeleteSupportTicketsDto, @Req() req: any) {
    return this.supportService.bulkDeleteTickets(dto.ids, req.user);
  }

  @Post('tickets/purge-closed')
  @Roles('super_admin')
  purgeClosedTickets(@Body() dto: PurgeClosedSupportTicketsDto, @Req() req: any) {
    return this.supportService.purgeClosedTickets(dto.olderThanDays, req.user);
  }

  @Get('tickets/:id')
  @Roles('gate_staff', 'organizer', 'super_admin')
  getTicketDetail(@Param('id') id: string, @Req() req: any) {
    return this.supportService.getTicketDetail(id, req.user, { markRead: true });
  }

  @Post('tickets/:id/messages')
  @Roles('gate_staff', 'organizer', 'super_admin')
  @UseInterceptors(FileInterceptor('attachment', createEventImageMulterOptions()))
  replyToTicket(
    @Param('id') id: string,
    @Body() dto: ReplySupportTicketDto,
    @UploadedFile() attachment: UploadedEventImageFile | undefined,
    @Req() req: any,
  ) {
    return this.supportService.replyToTicket(id, dto, req.user, attachment);
  }

  @Patch('tickets/:id')
  @Roles('gate_staff', 'organizer', 'super_admin')
  updateTicket(
    @Param('id') id: string,
    @Body() dto: UpdateSupportTicketDto,
    @Req() req: any,
  ) {
    return this.supportService.updateTicket(id, dto, req.user);
  }

  @Delete('tickets/:id')
  @Roles('organizer', 'super_admin')
  deleteTicket(@Param('id') id: string, @Req() req: any) {
    return this.supportService.deleteTicket(id, req.user);
  }
}
