import {
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { NotificationsService } from './notifications.service.js';

@Controller('notifications')
@UseGuards(AuthGuard(['admin-jwt', 'user-jwt']))
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  listMyNotifications(
    @Req() req: any,
    @Query('filter') filter?: string,
    @Query('category') category?: string,
    @Query('limit') limit?: string,
  ) {
    return this.notificationsService.listForUser(req.user.id, {
      filter,
      category,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('unread-count')
  getUnreadCount(@Req() req: any) {
    return this.notificationsService.getUnreadCount(req.user.id);
  }

  @Patch('read-all')
  markAllAsRead(@Req() req: any) {
    return this.notificationsService.markAllAsRead(req.user.id);
  }

  @Patch(':id/read')
  markAsRead(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.notificationsService.markAsRead(id, req.user.id);
  }

  @Delete('clear-read')
  clearRead(@Req() req: any) {
    return this.notificationsService.clearRead(req.user.id);
  }

  @Delete(':id')
  deleteNotification(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.notificationsService.deleteNotification(id, req.user.id);
  }
}
