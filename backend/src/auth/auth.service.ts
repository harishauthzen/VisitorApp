import { Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { ILike, IsNull, Repository } from 'typeorm';
import bcrypt from 'bcrypt';
import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { InjectRepository } from '@nestjs/typeorm';

import { User } from '../users/user.entity.js';
import { OtpService } from '../otp/otp.service.js';
import { UsersService } from '../users/user.service.js';
import { CreateUserDto } from '../users/dto/createUser.dto.js';
import { LoginDto } from './dto/login-dto.js';
import { VerifyOtpDto } from '../otp/dto/verifyOtp-dto.js';
import { Otp } from '../otp/otp.entity.js';
import { AdminJwtService } from '../jwt/admin-jwt.service.js';
import { UserJwtService } from '../jwt/user-jwt.service.js';
import { OvseService } from '../common/services/ovse.services.js';
import { OvseVerification } from '../common/services/ovse.entity.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { UserSession } from './user-session.entity.js';
import { MailService } from '../mail/mail.service.js';
import {
  getEffectivePermissions,
  isStaffRole,
  normalizeUserRole,
} from './rbac.js';

const REFRESH_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export interface SessionClientMeta {
  userAgent?: string | null;
  ipAddress?: string | null;
}

function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function hashesMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

@Injectable()
export class AuthService {
  constructor(
    private readonly otpService: OtpService,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Otp)
    private readonly otpRepository: Repository<Otp>,
    private readonly userService: UsersService,
    private readonly adminJwtService: AdminJwtService,
    private readonly userJwtService: UserJwtService,
    private readonly ovseService: OvseService,
    @InjectRepository(OvseVerification)
    private readonly ovseRepository: Repository<OvseVerification>,
    @Optional()
    @InjectRepository(UserSession)
    private readonly sessionRepository?: Repository<UserSession>,
    @Optional()
    private readonly mailService?: MailService,
  ) {}

  private async issueRefreshSession(
    user: User,
    normalizedRole: string,
    meta?: SessionClientMeta,
  ): Promise<string | null> {
    if (!this.sessionRepository) return null;

    const sessionId = randomUUID();
    const isStaff = isStaffRole(normalizedRole);
    const refreshToken = isStaff
      ? await this.adminJwtService.generateRefreshToken(
          { ...user, role: normalizedRole },
          sessionId,
        )
      : await this.userJwtService.generateRefreshToken(user, sessionId);

    const session = this.sessionRepository.create({
      id: sessionId,
      userId: user.id,
      tokenHash: hashSessionToken(refreshToken),
      tokenVersion: typeof user.tokenVersion === 'number' ? user.tokenVersion : 0,
      userAgent: meta?.userAgent ? String(meta.userAgent).slice(0, 300) : null,
      ipAddress: meta?.ipAddress ? String(meta.ipAddress).slice(0, 64) : null,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      lastUsedAt: new Date(),
      revokedAt: null,
    });

    await this.sessionRepository.save(session);
    return refreshToken;
  }

  private async revokeAllUserSessions(userId: number) {
    if (!this.sessionRepository) return;
    await this.sessionRepository.update(
      { userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
  }

  async sendOtp(email: string, phone: string) {
    return this.otpService.sendOtp(email, phone);
  }

  async resendOtp(email: string, phone: string) {
    return this.otpService.resendOtp(email, phone);
  }

  async verifyOtp(dto: VerifyOtpDto) {
    const { password, confirmPassword } = dto;

    if (password !== confirmPassword) {
      return {
        success: false,
        message: 'Password and confirm password do not match',
      };
    }

    const result = await this.otpService.verifyOtp(dto);

    if (!result.success) {
      return result;
    }

    return {
      success: true,
      message: 'OTP verified successfully',
      registerToken: result.registerToken,
    };
  }

  async completeRegister(dto: CreateUserDto, req: any) {
    try {
      const userId = req?.registerData?.id;

      if (!userId) {
        return {
          success: false,
          message: 'Registration session is invalid.',
        };
      }

      const updateDetails = await this.userService.addDetails(userId, dto);

      if (!updateDetails) {
        throw new Error('Registration details failed');
      }

      return {
        success: true,
        message: 'Registration completed successfully',
      };
    } catch (error) {
      return {
        success: false,
        message: 'server error!',
        error,
      };
    }
  }

  async loginUser(dto: LoginDto, meta?: SessionClientMeta) {
    try {
      const user = await this.userService.findByEmail(dto.email);

      if (!user) {
        return {
          success: false,
          message: 'User not found with this email',
        };
      }

      if (user.isActive === false) {
        return {
          success: false,
          message:
            'Your account has been suspended. Please contact the platform administrator.',
        };
      }

      const passwordMatch = await bcrypt.compare(dto.password, user.password);

      if (!passwordMatch) {
        return {
          success: false,
          message: 'Invalid email or password',
        };
      }

      const normalizedRole = normalizeUserRole(user.role);

      if (isStaffRole(normalizedRole)) {
        const accessToken = await this.adminJwtService.generateToken({
          ...user,
          role: normalizedRole,
        });
        const refreshToken = await this.issueRefreshSession(
          user,
          normalizedRole,
          meta,
        );

        return {
          success: true,
          message: 'login user successfully',
          token: accessToken,
          ...(refreshToken ? { refreshToken } : {}),
          role: normalizedRole,
          permissions: getEffectivePermissions(normalizedRole, user.permissions),
        };
      }

      if (normalizedRole === 'user') {
        const accessToken = await this.userJwtService.generateToken(user);
        const refreshToken = await this.issueRefreshSession(
          user,
          'user',
          meta,
        );

        return {
          success: true,
          message: 'login user successfully',
          token: accessToken,
          ...(refreshToken ? { refreshToken } : {}),
          role: 'user',
          permissions: null,
        };
      }

      return {
        success: false,
        message: 'Access denied. Invalid user role.',
      };
    } catch {
      return {
        success: false,
        message: 'server error..',
      };
    }
  }

  async refreshSession(rawRefreshToken: string, meta?: SessionClientMeta) {
    if (!this.sessionRepository || !rawRefreshToken) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    let payload: any = null;
    try {
      payload = await this.adminJwtService.verifyRefreshToken(rawRefreshToken);
    } catch {
      try {
        payload = await this.userJwtService.verifyRefreshToken(rawRefreshToken);
      } catch {
        throw new UnauthorizedException('Invalid or expired refresh token');
      }
    }

    const sessionId = String(payload?.sid || '').trim();
    if (!sessionId) {
      throw new UnauthorizedException('Invalid refresh session');
    }

    const session = await this.sessionRepository.findOne({
      where: { id: sessionId },
    });

    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedException('Session has expired or been revoked');
    }

    const incomingHash = hashSessionToken(rawRefreshToken);
    if (!hashesMatch(session.tokenHash, incomingHash)) {
      // Possible token reuse after rotation — revoke this session immediately
      session.revokedAt = new Date();
      await this.sessionRepository.save(session);
      throw new UnauthorizedException('Refresh token is no longer valid');
    }

    const user = await this.userRepository.findOne({
      where: { id: session.userId },
    });

    if (!user || user.isActive === false) {
      session.revokedAt = new Date();
      await this.sessionRepository.save(session);
      throw new UnauthorizedException('Account is inactive');
    }

    const liveTokenVersion =
      typeof user.tokenVersion === 'number' ? user.tokenVersion : 0;
    if (
      session.tokenVersion !== liveTokenVersion ||
      (typeof payload.tv === 'number' && payload.tv !== liveTokenVersion)
    ) {
      session.revokedAt = new Date();
      await this.sessionRepository.save(session);
      throw new UnauthorizedException('Session has been invalidated');
    }

    const normalizedRole = normalizeUserRole(user.role);
    if (!normalizedRole) {
      throw new UnauthorizedException('Invalid account role');
    }

    const isStaff = isStaffRole(normalizedRole);
    const accessToken = isStaff
      ? await this.adminJwtService.generateToken({ ...user, role: normalizedRole })
      : await this.userJwtService.generateToken(user);

    const rotatedRefreshToken = isStaff
      ? await this.adminJwtService.generateRefreshToken(
          { ...user, role: normalizedRole },
          session.id,
        )
      : await this.userJwtService.generateRefreshToken(user, session.id);

    session.tokenHash = hashSessionToken(rotatedRefreshToken);
    session.tokenVersion = liveTokenVersion;
    session.lastUsedAt = new Date();
    session.expiresAt = new Date(Date.now() + REFRESH_TTL_MS);
    if (meta?.userAgent) {
      session.userAgent = String(meta.userAgent).slice(0, 300);
    }
    if (meta?.ipAddress) {
      session.ipAddress = String(meta.ipAddress).slice(0, 64);
    }
    await this.sessionRepository.save(session);

    return {
      success: true,
      token: accessToken,
      refreshToken: rotatedRefreshToken,
      role: normalizedRole,
      permissions: isStaff
        ? getEffectivePermissions(normalizedRole, user.permissions)
        : null,
    };
  }

  async logoutSession(rawRefreshToken?: string) {
    if (rawRefreshToken && this.sessionRepository) {
      const tokenHash = hashSessionToken(rawRefreshToken);
      await this.sessionRepository.update(
        { tokenHash, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
    }
    return {
      success: true,
      message: 'Signed out successfully.',
    };
  }

  async logoutAllSessions(userId: number) {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (user) {
      user.tokenVersion = (typeof user.tokenVersion === 'number' ? user.tokenVersion : 0) + 1;
      await this.userRepository.save(user);
    }
    await this.revokeAllUserSessions(userId);
    return {
      success: true,
      message: 'Signed out of all active devices.',
    };
  }

  async forgotPassword(email: string) {
    const user = await this.userRepository.findOne({
      where: { email: ILike(email.trim()) },
    });

    if (!user) {
      return {
        success: false,
        message: 'No account found with this email address.',
      };
    }

    const smtpReady = Boolean(this.mailService?.isConfigured());
    if (process.env.NODE_ENV === 'production' && !smtpReady) {
      return {
        success: false,
        message: 'OTP delivery is not configured',
      };
    }

    const otp = randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    await this.otpRepository.delete({
      email: user.email,
      phone: user.phone,
    });

    const resetOtp = this.otpRepository.create({
      email: user.email,
      phone: user.phone,
      otp,
      verified: false,
      purpose: 'password_reset',
      expiresAt,
    });
    await this.otpRepository.save(resetOtp);

    const delivery = await this.mailService?.sendOtpEmail({
      to: user.email,
      otp,
      purpose: 'password_reset',
      expiresMinutes: 5,
    });
    const hideCodeInResponse = process.env.NODE_ENV === 'production' || Boolean(delivery?.sent);

    return {
      success: true,
      message: 'If an account exists for this email, a reset code has been sent.',
      ...(hideCodeInResponse ? {} : { otp }),
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    if (dto.password !== dto.confirmPassword) {
      return {
        success: false,
        message: 'Password and confirm password do not match',
      };
    }

    const user = await this.userRepository.findOne({
      where: { email: ILike(dto.email.trim()) },
    });
    if (!user) {
      return {
        success: false,
        message: 'Invalid or expired reset code',
      };
    }

    const resetOtp = await this.otpRepository.findOne({
      where: {
        email: user.email,
        phone: user.phone,
        otp: dto.otp,
        purpose: 'password_reset',
        verified: false,
      },
      order: { id: 'DESC' },
    });

    if (!resetOtp || resetOtp.expiresAt < new Date()) {
      return {
        success: false,
        message: 'Invalid or expired reset code',
      };
    }

    const consumedOtp = await this.otpRepository.delete({
      id: resetOtp.id,
      verified: false,
      purpose: 'password_reset',
    });
    if (!consumedOtp.affected) {
      return {
        success: false,
        message: 'Invalid or expired reset code',
      };
    }

    user.password = await bcrypt.hash(dto.password, 10);
    user.tokenVersion =
      (typeof user.tokenVersion === 'number' ? user.tokenVersion : 0) + 1;
    await this.userRepository.save(user);
    if (typeof user.id === 'number') {
      await this.revokeAllUserSessions(user.id);
    }

    return {
      success: true,
      message: 'Password reset successfully',
    };
  }

  async verifyUser() {
    return {
      success: true,
      message: 'Please fill required details to register!',
    };
  }
}
