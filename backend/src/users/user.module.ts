import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { User } from './user.entity.js';
import { UsersService } from './user.service.js';
import { UsersController } from './user.controller.js';
import { Otp } from '../otp/otp.entity.js';
import { EventRegistration } from '../events/event-registration.entity.js';
import { UserSession } from '../auth/user-session.entity.js';
import { CustomJwtModule } from '../jwt/jwt.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, EventRegistration, Otp, UserSession]),
    CustomJwtModule,
  ],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
