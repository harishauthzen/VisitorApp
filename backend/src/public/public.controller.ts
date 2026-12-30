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
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PublicService } from './public.service.js';
import {
  CreateContactInquiryDto,
  UpdateContactInquiryStatusDto,
} from './dto/create-contact-inquiry.dto.js';
import { AdminAuthGuard } from '../auth/guards/admin-guards.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { ContactInquiryStatus } from './contact-inquiry.entity.js';

@Controller('public')
export class PublicController {
  constructor(private readonly publicService: PublicService) {}

  @Post('contact')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  submitContactInquiry(@Body() dto: CreateContactInquiryDto, @Req() req: any) {
    const ipAddress =
      (typeof req?.ip === 'string' && req.ip) ||
      (typeof req?.socket?.remoteAddress === 'string' && req.socket.remoteAddress) ||
      null;
    return this.publicService.createContactInquiry(dto, ipAddress);
  }

  @Get('inquiries')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('super_admin')
  listInquiries(@Query('status') status?: ContactInquiryStatus) {
    return this.publicService.listInquiries(status);
  }

  @Patch('inquiries/:id/status')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('super_admin')
  updateInquiryStatus(
    @Param('id') id: string,
    @Body() dto: UpdateContactInquiryStatusDto,
  ) {
    return this.publicService.updateInquiryStatus(id, dto.status);
  }

  @Delete('inquiries/:id')
  @UseGuards(AdminAuthGuard, RolesGuard)
  @Roles('super_admin')
  deleteInquiry(@Param('id') id: string) {
    return this.publicService.deleteInquiry(id);
  }
}
