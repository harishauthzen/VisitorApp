import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventController } from './event.controller.js';
import { EventService } from './event.service.js';
import { EventEntity } from './event.entity.js';
import { EventPass } from './event-pass.entity.js';
import { EventRegistration } from './event-registration.entity.js';
import { EventTimeSlot } from './event-time-slot.entity.js';
import { QrScanHistory } from './qr-scan-history.entity.js';
import { User } from '../users/user.entity.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      EventEntity,
      EventPass,
      EventRegistration,
      EventTimeSlot,
      QrScanHistory,
      User,
    ]),
  ],
  controllers: [EventController],
  providers: [EventService],
  exports: [EventService],
})
export class EventsModule {}
