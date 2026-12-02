import { Module } from '@nestjs/common';
import { PaymentController } from './payment.controller.js';
import { PaymentService } from './payment.service.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventRegistration } from '../events/event-registration.entity.js';
import { EventsModule } from '../events/events.module.js';

@Module({
  imports: [TypeOrmModule.forFeature([EventRegistration]), EventsModule],
  controllers: [PaymentController],
  providers: [PaymentService]
})
export class PaymentModule {}
