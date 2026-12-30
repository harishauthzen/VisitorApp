import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { UsersService } from './user.service.js';
import { CreateUserDto } from './dto/createUser.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';

@Controller('user')
@UseGuards(AuthGuard(['user-jwt', 'admin-jwt']))
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('profile')
  getUser(@Req() req: any) {
    return this.usersService.getUser(req.user.id);
  }

  @Patch('details')
  addDetails(@Req() req: any, @Body() dto: CreateUserDto) {
    return this.usersService.addDetails(req.user.id, dto);
  }

  @Patch('change-password')
  changePassword(@Req() req: any, @Body() dto: ChangePasswordDto) {
    return this.usersService.changePassword(req.user.id, dto);
  }

  @Get('registered-events')
  getRegisteredEvents(@Req() req: any) {
    return this.usersService.getRegisteredEvents(req.user.id);
  }

  @Get('registered-events/:id/ticket.pdf')
  async downloadTicketPdf(
    @Req() req: any,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { filename, buffer } = await this.usersService.generateTicketPdf(
      req.user.id,
      id,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  }

  @Get('registered-events/:id/receipt.pdf')
  async downloadReceiptPdf(
    @Req() req: any,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { filename, buffer } = await this.usersService.generateReceiptPdf(
      req.user.id,
      id,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  }

  @Get('registered-events/:id/calendar.ics')
  async downloadCalendarIcs(
    @Req() req: any,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { filename, ics } = await this.usersService.generateCalendarInvite(
      req.user.id,
      id,
    );
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(ics);
  }

  @Post('registered-events/:id/resend-email')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  resendConfirmationEmail(@Req() req: any, @Param('id') id: string) {
    return this.usersService.resendBookingConfirmationEmail(req.user.id, id);
  }

  @Get('registered-events/:id')
  getRegistrationById(@Req() req: any, @Param('id') id: string) {
    return this.usersService.getRegisteredEventDetails(req.user.id, id);
  }
}
