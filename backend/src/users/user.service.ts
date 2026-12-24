import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import bcrypt from 'bcrypt';

import { User } from './user.entity.js';
import { CreateUserDto } from './dto/createUser.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { EventRegistration } from '../events/event-registration.entity.js';
import { parseEntityIdentifier, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';

type UserProfile = Pick<
    User,
    'id' | 'publicId' | 'email' | 'phone' | 'firstName' | 'lastName' | 'gender' | 'city' | 'company'
>;

function toUserProfile(user: User): UserProfile {
    return {
        id: user.id,
        publicId: user.publicId ?? null,
        email: user.email,
        phone: user.phone,
        firstName: user.firstName,
        lastName: user.lastName,
        gender: user.gender,
        city: user.city,
        company: user.company,
    };
}

@Injectable()
export class UsersService {
    constructor(
        @InjectRepository(User)
        private readonly userRepository: Repository<User>,
        @InjectRepository(EventRegistration)
        private readonly registrationRepository: Repository<EventRegistration>,
    ) { }

    async getUser(userId: number) {
        if (!this.userRepository) {
            throw new Error('User repository is not configured');
        }

        const user = await this.userRepository.findOne({
            where: {
                id: userId
            }
        });

        if (!user) {
            return {
                success: false,
                message: "User not found"
            }
        }
        return toUserProfile(user);
    }

    async addDetails(id: number, dto: CreateUserDto): Promise<UserProfile> {
        if (!this.userRepository) {
            throw new Error('User repository is not configured');
        }
        const user = await this.userRepository.findOne({
            where: {
                id: id
            }
        });

        if (!user) {
            throw new NotFoundException('User not found');
        }

        const normalizedCompany =
            dto.company === undefined
                ? user.company
                : dto.company.trim() || null;

        Object.assign(user, {
            firstName: dto.firstName.trim(),
            lastName: dto.lastName.trim(),
            gender: dto.gender,
            city: dto.city.trim(),
            company: normalizedCompany,
        });
        const savedUser = await this.userRepository.save(user);
        return toUserProfile(savedUser);
    }

    async changePassword(userId: number, dto: ChangePasswordDto) {
        if (!this.userRepository) {
            throw new Error('User repository is not configured');
        }
        if (dto.newPassword !== dto.confirmPassword) {
            throw new BadRequestException('New password and confirm password do not match');
        }

        const user = await this.userRepository.findOne({
            where: { id: userId },
        });
        if (!user || !user.password) {
            throw new NotFoundException('User not found');
        }

        const currentMatches = await bcrypt.compare(dto.currentPassword, user.password);
        if (!currentMatches) {
            throw new BadRequestException('Current password is incorrect');
        }

        const isSamePassword = await bcrypt.compare(dto.newPassword, user.password);
        if (isSamePassword) {
            throw new BadRequestException('New password must be different from your current password');
        }

        user.password = await bcrypt.hash(dto.newPassword, 10);
        await this.userRepository.save(user);

        return {
            success: true,
            message: 'Your password has been updated.',
        };
    }


    async getRegisteredEvents(userId: number) {
        const registratedEvents = await this.registrationRepository.find({
            where: {
                userId: userId
            },
            relations: { event: true, pass: true, timeSlot: true },
            order: { createdAt: 'DESC', id: 'DESC' },
        });

        if (!registratedEvents || registratedEvents.length === 0) {
            return {
                success: false,
                message: "No registered events found"
            }
        }

        const events = registratedEvents.map((registration) => ({
            id: registration.id,
            publicId: registration.publicId ?? null,
            eventId: registration.eventId,
            userId: registration.userId,
            attendeeName: registration.attendeeName,
            phone: registration.phone,
            event: {
                id: registration.eventId,
                publicId: registration.event?.publicId ?? null,
                name: registration.event?.name ??
                    registration.eventNameSnapshot ??
                    'Deleted event',
                location: registration.event?.location ?? null,
            },
            pass: {
                id: registration.passId,
                publicId: registration.pass?.publicId ?? null,
                name: registration.pass?.name ??
                    registration.passNameSnapshot ??
                    'Deleted pass',
                price: registration.passPriceSnapshot ??
                    registration.pass?.price,
            },
            amount: registration.amount,
            selectedDate: registration.selectedDate,
            slotStartTime: registration.slotStartTimeSnapshot,
            slotEndTime: registration.slotEndTimeSnapshot,
            holdExpiresAt: registration.holdExpiresAt,
            basePriceSnapshot: registration.basePriceSnapshot,
            priceIncreasePercentSnapshot: registration.priceIncreasePercentSnapshot,
            status: registration.status,
            quantity: registration.quantity,
        }));

        return events;
    }

    async getRegisteredEventDetails(userId: number, registrationIdOrPublicId: number | string) {
        const lookup = parseEntityIdentifier(registrationIdOrPublicId, PUBLIC_ID_PREFIXES.registration);
        const registration = await this.registrationRepository.findOne({
            where: lookup.publicId ? { publicId: lookup.publicId } : { id: lookup.id },
            relations: { event: true, pass: true, timeSlot: true }
        });

        if (!registration || registration.userId !== userId) {
            throw new NotFoundException('Registration not found or access denied');
        }

        const registrationDetails = {
            id: registration.id,
            publicId: registration.publicId ?? null,
            eventId: registration.eventId,
            userId: registration.userId,
            attendeeName: registration.attendeeName,
            email: registration.email,
            phone: registration.phone,
            event: {
                id: registration.eventId,
                publicId: registration.event?.publicId ?? null,
                name: registration.event?.name ??
                    registration.eventNameSnapshot ??
                    'Deleted event',
                location: registration.event?.location ?? null,
            },
            pass: {
                id: registration.passId,
                publicId: registration.pass?.publicId ?? null,
                name: registration.pass?.name ??
                    registration.passNameSnapshot ??
                    'Deleted pass',
                price: registration.passPriceSnapshot ??
                    registration.pass?.price,
            },
            amount: registration.amount,
            selectedDate: registration.selectedDate,
            slotStartTime: registration.slotStartTimeSnapshot,
            slotEndTime: registration.slotEndTimeSnapshot,
            holdExpiresAt: registration.holdExpiresAt,
            basePriceSnapshot: registration.basePriceSnapshot,
            priceIncreasePercentSnapshot: registration.priceIncreasePercentSnapshot,
            status: registration.status,
            quantity: registration.quantity,
            qrToken: registration.status === 'confirmed' ? registration.qrToken : undefined,
            createdAt: registration.createdAt,
        }

        return registrationDetails;
    }

    // async createUser(createUserDto: CreateUserDto) {

    //     try {
    //         console.log('createUserDto service:>> ', createUserDto);
    //         const existingUser = await this.userRepository.findOne({
    //             where: {
    //                 email: createUserDto.email,
    //                 phone: createUserDto.phone
    //             },
    //         });

    //         console.log('existingUser :>> ', existingUser);

    //         if (existingUser) {
    //             throw new ConflictException(
    //                 'User already exists with same email or phone number',
    //             );
    //         }

    //         const verifiedUser = await this.otpRepository.findOne({
    //             where: {
    //                 email: createUserDto.email,
    //                 phone: createUserDto.phone,
    //                 verified: true
    //             }
    //         })

    //         if (!verifiedUser) {
    //             return {
    //                 success: false,
    //                 message: "Email or Phone number not verified"
    //             }
    //         }
    //         const user = this.userRepository.create({
    //             ...createUserDto,
    //             emailVerified: true,
    //             phoneVerified: true,
    //         });

    //         return await this.userRepository.save(user);

    //     } catch (error) {
    //         return {
    //             success: false,
    //             message: "server error! Try again",
    //             error: error
    //         }
    //     }
    // }

    async findByEmail(email: string) {
        return await this.userRepository.findOne({
            where: {
                email: email
            }
        });
    }
}
