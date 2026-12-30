import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { normalizeUserRole } from '../auth/rbac.js';

function getAccessTtl(): string {
  const raw = (process.env.JWT_ACCESS_EXPIRES_IN || '').trim();
  return raw || '30m';
}

function getRefreshTtl(): string {
  const raw = (process.env.JWT_REFRESH_EXPIRES_IN || '').trim();
  return raw || '14d';
}

function getRefreshSecret(): string {
  const explicit = (process.env.ADMIN_REFRESH_JWT_SECRET || process.env.REFRESH_JWT_SECRET || '').trim();
  if (explicit) return explicit;
  const base = process.env.ADMIN_JWT_SECRET;
  if (!base) {
    throw new Error('ADMIN_JWT_SECRET is not defined');
  }
  return `${base}:refresh`;
}

@Injectable()
export class AdminJwtService {
  constructor(private readonly jwtService: JwtService) {}

  async generateToken(admin: any) {
    const resolvedRole = normalizeUserRole(admin?.role) ?? 'organizer';

    const payload = {
      id: admin.id,
      email: admin.email,
      type: 'ADMIN',
      role: resolvedRole,
      tv: typeof admin?.tokenVersion === 'number' ? admin.tokenVersion : 0,
    };

    return await this.jwtService.signAsync(payload, {
      secret: process.env.ADMIN_JWT_SECRET,
      expiresIn: getAccessTtl() as any,
    });
  }

  async generateRefreshToken(admin: any, sessionId: string) {
    const resolvedRole = normalizeUserRole(admin?.role) ?? 'organizer';
    const payload = {
      id: admin.id,
      email: admin.email,
      type: 'ADMIN_REFRESH',
      role: resolvedRole,
      sid: sessionId,
      tv: typeof admin?.tokenVersion === 'number' ? admin.tokenVersion : 0,
    };

    return await this.jwtService.signAsync(payload, {
      secret: getRefreshSecret(),
      expiresIn: getRefreshTtl() as any,
    });
  }

  async verifyToken(token: string) {
    try {
      return await this.jwtService.verifyAsync(token, {
        secret: process.env.ADMIN_JWT_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  async verifyRefreshToken(token: string) {
    try {
      const payload = await this.jwtService.verifyAsync(token, {
        secret: getRefreshSecret(),
      });
      if (payload?.type !== 'ADMIN_REFRESH' || !payload?.sid) {
        throw new UnauthorizedException('Invalid refresh token');
      }
      return payload;
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }
}
