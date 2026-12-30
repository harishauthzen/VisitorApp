import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

function getAccessTtl(): string {
  const raw = (process.env.JWT_ACCESS_EXPIRES_IN || '').trim();
  return raw || '30m';
}

function getRefreshTtl(): string {
  const raw = (process.env.JWT_REFRESH_EXPIRES_IN || '').trim();
  return raw || '14d';
}

function getRefreshSecret(): string {
  const explicit = (process.env.USER_REFRESH_JWT_SECRET || process.env.REFRESH_JWT_SECRET || '').trim();
  if (explicit) return explicit;
  const base = process.env.USER_JWT_SECRET;
  if (!base) {
    throw new Error('USER_JWT_SECRET is not defined');
  }
  return `${base}:refresh`;
}

@Injectable()
export class UserJwtService {
  constructor(private readonly jwtService: JwtService) {}

  async generateToken(user: any) {
    const payload = {
      id: user.id,
      email: user.email,
      phone: user.phone,
      type: 'USER',
      role: user.role || 'user',
      tv: typeof user?.tokenVersion === 'number' ? user.tokenVersion : 0,
    };

    const secret = process.env.USER_JWT_SECRET;

    if (!secret) {
      throw new Error('USER_JWT_SECRET is not defined');
    }

    return this.jwtService.signAsync(payload, {
      secret,
      expiresIn: getAccessTtl() as any,
    });
  }

  async generateRefreshToken(user: any, sessionId: string) {
    const payload = {
      id: user.id,
      email: user.email,
      phone: user.phone,
      type: 'USER_REFRESH',
      role: user.role || 'user',
      sid: sessionId,
      tv: typeof user?.tokenVersion === 'number' ? user.tokenVersion : 0,
    };

    return this.jwtService.signAsync(payload, {
      secret: getRefreshSecret(),
      expiresIn: getRefreshTtl() as any,
    });
  }

  async verifyToken(token: string) {
    try {
      const payload = await this.jwtService.verifyAsync(token, {
        secret: process.env.USER_JWT_SECRET,
      });

      if (payload.type !== 'USER') {
        throw new UnauthorizedException('Invalid user token');
      }

      return payload;
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  async verifyRefreshToken(token: string) {
    try {
      const payload = await this.jwtService.verifyAsync(token, {
        secret: getRefreshSecret(),
      });

      if (payload?.type !== 'USER_REFRESH' || !payload?.sid) {
        throw new UnauthorizedException('Invalid refresh token');
      }

      return payload;
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }
}
