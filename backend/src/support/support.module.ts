import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { User } from '../users/user.entity.js';
import { EventEntity } from '../events/event.entity.js';
import { AdminAuditLog } from '../admin/admin-audit-log.entity.js';
import { SupportTicket } from './support-ticket.entity.js';
import { SupportTicketMessage } from './support-ticket-message.entity.js';
import { SupportService } from './support.service.js';
import { SupportController } from './support.controller.js';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      SupportTicket,
      SupportTicketMessage,
      User,
      EventEntity,
      AdminAuditLog,
    ]),
  ],
  controllers: [SupportController],
  providers: [SupportService],
  exports: [SupportService],
})
export class SupportModule {}
