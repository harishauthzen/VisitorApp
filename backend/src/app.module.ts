import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createObserveModule } from '@nestjs/observe';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { UsersModule } from './users/user.module.js';
import { OtpModule } from './otp/otp.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AdminModule } from './admin/admin.module.js';
import { CustomJwtModule } from './jwt/jwt.module.js';
import { EventsModule } from './events/events.module.js';
import { PaymentModule } from './payment/payment.module.js';
import { SupportModule } from './support/support.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';

export const {
  ObserveModule,
  ObserveInstrument,
} = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env.local', '.env'],
    }),

    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],

      inject: [ConfigService],

      useFactory: (configService: ConfigService) => {
        const databaseUrl = configService.get<string>('DATABASE_URL');
        const syncEnv = configService.get<string>('TYPEORM_SYNCHRONIZE');
        const isProd = configService.get<string>('NODE_ENV') === 'production';
        const synchronize =
          syncEnv !== undefined
            ? syncEnv.toLowerCase() === 'true'
            : !isProd;

        return {
          type: 'postgres',
          ...(databaseUrl
            ? { url: databaseUrl }
            : {
                host: configService.get<string>('DB_HOST'),
                port: configService.get<number>('DB_PORT'),
                username: configService.get<string>('DB_USERNAME'),
                password: configService.get<string>('DB_PASSWORD'),
                database: configService.get<string>('DB_DATABASE'),
              }),
          autoLoadEntities: true,
          synchronize,
        };
      },
    }),

    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY!,
      appSecret: process.env.OBSERVE_APP_SECRET!,
      serviceId: 'backend',
    }),
    UsersModule,
    OtpModule,
    AuthModule,
    AdminModule,
    EventsModule,
    CustomJwtModule,
    PaymentModule,
    NotificationsModule,
    SupportModule,
  ],

  controllers: [AppController],

  providers: [AppService],
})
export class AppModule {}
