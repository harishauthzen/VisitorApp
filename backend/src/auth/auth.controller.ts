import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';

import { AuthService, type SessionClientMeta } from './auth.service.js';
import { LoginDto } from './dto/login-dto.js';
import { VerifyOtpDto } from '../otp/dto/verifyOtp-dto.js';
import { CreateUserDto } from '../users/dto/createUser.dto.js';
import { SendOtpDto } from './dto/send-otp-dto.js';
import { RegisterGuard } from './guards/register.guards.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { LogoutDto, RefreshTokenDto } from './dto/session.dto.js';

function extractClientMeta(req: any): SessionClientMeta {
  return {
    userAgent: typeof req?.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    ipAddress:
      (typeof req?.ip === 'string' && req.ip) ||
      (typeof req?.socket?.remoteAddress === 'string' && req.socket.remoteAddress) ||
      null,
  };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('send-otp')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  sendOtp(@Body() dto: SendOtpDto) {
    return this.authService.sendOtp(dto.email, dto.phone);
  }

  @Post('resend-otp')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  resendOtp(@Body() dto: SendOtpDto) {
    return this.authService.resendOtp(dto.email, dto.phone);
  }

  @Post('verify-otp')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtp(dto);
  }

  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @UseGuards(RegisterGuard)
  completeRegister(@Body() dto: CreateUserDto, @Req() req: any) {
    return this.authService.completeRegister(dto, req);
  }

  @Post('login')
  @Throttle({ default: { limit: 12, ttl: 60000 } })
  loginUser(@Body() dto: LoginDto, @Req() req: any) {
    return this.authService.loginUser(dto, extractClientMeta(req));
  }

  @Post('refresh')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  refreshSession(@Body() dto: RefreshTokenDto, @Req() req: any) {
    return this.authService.refreshSession(dto.refreshToken, extractClientMeta(req));
  }

  @Post('logout')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  logoutSession(@Body() dto: LogoutDto) {
    return this.authService.logoutSession(dto?.refreshToken);
  }

  @Post('logout-all')
  @UseGuards(AuthGuard(['admin-jwt', 'user-jwt']))
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  logoutAllSessions(@Req() req: any) {
    return this.authService.logoutAllSessions(req.user.id);
  }

  @Get('me')
  @UseGuards(AuthGuard(['admin-jwt', 'user-jwt']))
  getCurrentSession(@Req() req: any) {
    return {
      id: req.user.id,
      publicId: req.user.publicId ?? null,
      email: req.user.email,
      firstName: req.user.firstName ?? null,
      lastName: req.user.lastName ?? null,
      role: req.user.role,
      isActive: req.user.isActive !== false,
      permissions: req.user.permissions ?? null,
    };
  }

  @Post('forgot-password')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email);
  }

  @Post('reset-password')
  @Throttle({ default: { limit: 8, ttl: 60000 } })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Get('register')
  @UseGuards(RegisterGuard)
  verifyUser() {
    return this.authService.verifyUser();
  }
}
