import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { User } from '../users/user.entity.js';
import { EventEntity } from '../events/event.entity.js';
import { EventPass } from '../events/event-pass.entity.js';
import { EventRegistration } from '../events/event-registration.entity.js';
import { QrScanHistory } from '../events/qr-scan-history.entity.js';
import { AdminAuditLog } from './admin-audit-log.entity.js';
import { PlatformSettings } from './platform-settings.entity.js';
import { QuotaRequest } from './quota-request.entity.js';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      User,
      EventEntity,
      EventPass,
      EventRegistration,
      QrScanHistory,
      AdminAuditLog,
      PlatformSettings,
      QuotaRequest,
    ]),
  ],
  controllers: [AdminController],
  providers: [AdminService],
  exports: [AdminService],
})
export class AdminModule {}
