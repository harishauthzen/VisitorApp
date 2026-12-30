import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventRegistration } from '../events/event-registration.entity.js';
import { MailService } from './mail.service.js';
import { DocumentGeneratorService } from './document-generator.service.js';
import { EventReminderScheduler } from './event-reminder.scheduler.js';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([EventRegistration])],
  providers: [MailService, DocumentGeneratorService, EventReminderScheduler],
  exports: [MailService, DocumentGeneratorService],
})
export class MailModule {}
