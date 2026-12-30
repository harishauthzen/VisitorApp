import { Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';
import { User } from '../../users/user.entity.js';
import {
  getEffectivePermissions,
  isStaffRole,
  normalizeUserRole,
} from '../rbac.js';

@Injectable()
export class AdminJwtStrategy extends PassportStrategy(Strategy, 'admin-jwt') {
  constructor(
    @Optional()
    @InjectRepository(User)
    private readonly userRepository?: Repository<User>,
  ) {
    const secret = process.env.ADMIN_JWT_SECRET;

    if (!secret) {
      throw new Error('ADMIN_JWT_SECRET is not defined');
    }

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: any) {
    const tokenRole = normalizeUserRole(payload?.role);
    if (payload?.type !== 'ADMIN' || !isStaffRole(tokenRole)) {
      return null;
    }

    if (this.userRepository) {
      const user = await this.userRepository.findOne({
        where: { id: Number(payload.id) },
      });
      if (!user || user.isActive === false) {
        return null;
      }
      const userTokenVersion = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0;
      if (userTokenVersion > 0 && payload?.tv !== userTokenVersion) {
        return null;
      }
      if (typeof payload?.tv === 'number' && payload.tv !== userTokenVersion) {
        return null;
      }
      const liveRole = normalizeUserRole(user.role);
      if (!isStaffRole(liveRole)) {
        return null;
      }
      return {
        id: user.id,
        publicId: user.publicId ?? null,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        type: 'ADMIN',
        role: liveRole,
        isActive: true,
        managedByAdminId: user.managedByAdminId ?? null,
        permissions: getEffectivePermissions(liveRole, user.permissions),
      };
    }

    return {
      id: payload.id,
      email: payload.email,
      type: 'ADMIN',
      role: tokenRole,
      isActive: true,
      permissions: getEffectivePermissions(tokenRole),
    };
  }
}

@Injectable()
export class UserJwtStrategy extends PassportStrategy(Strategy, 'user-jwt') {
  constructor(
    @Optional()
    @InjectRepository(User)
    private readonly userRepository?: Repository<User>,
  ) {
    const secret = process.env.USER_JWT_SECRET;

    if (!secret) {
      throw new Error('USER_JWT_SECRET is not defined');
    }

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: any) {
    const tokenRole = normalizeUserRole(payload?.role);
    if (payload?.type !== 'USER' || tokenRole !== 'user') {
      return null;
    }

    if (this.userRepository) {
      const user = await this.userRepository.findOne({
        where: { id: Number(payload.id) },
      });
      if (!user || user.isActive === false) {
        return null;
      }
      const userTokenVersion = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0;
      if (userTokenVersion > 0 && payload?.tv !== userTokenVersion) {
        return null;
      }
      if (typeof payload?.tv === 'number' && payload.tv !== userTokenVersion) {
        return null;
      }
      const liveRole = normalizeUserRole(user.role);
      if (liveRole !== 'user') {
        return null;
      }
      return {
        id: user.id,
        publicId: user.publicId ?? null,
        email: user.email,
        phone: user.phone,
        firstName: user.firstName,
        lastName: user.lastName,
        type: 'USER',
        role: 'user',
        isActive: true,
        permissions: null,
      };
    }

    return {
      id: payload.id,
      email: payload.email,
      phone: payload.phone,
      type: 'USER',
      role: 'user',
      isActive: true,
      permissions: null,
    };
  }
}
