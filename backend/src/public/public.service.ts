import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ContactInquiry, type ContactInquiryStatus } from './contact-inquiry.entity.js';
import { CreateContactInquiryDto } from './dto/create-contact-inquiry.dto.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MailService } from '../mail/mail.service.js';
import { parseEntityIdentifier, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';

@Injectable()
export class PublicService {
  constructor(
    @InjectRepository(ContactInquiry)
    private readonly inquiryRepository: Repository<ContactInquiry>,
    @Optional()
    private readonly notificationsService?: NotificationsService,
    @Optional()
    private readonly mailService?: MailService,
  ) {}

  async createContactInquiry(dto: CreateContactInquiryDto, ipAddress?: string | null) {
    const trimmedPhone = typeof dto.phone === 'string' ? dto.phone.trim() : '';
    const trimmedRef = typeof dto.referenceCode === 'string' ? dto.referenceCode.trim() : '';

    const inquiry = this.inquiryRepository.create({
      name: dto.name.trim(),
      email: dto.email.trim().toLowerCase(),
      phone: trimmedPhone || null,
      category: dto.category,
      subject: dto.subject.trim(),
      message: dto.message.trim(),
      referenceCode: trimmedRef || null,
      status: 'open',
      ipAddress: ipAddress ? String(ipAddress).slice(0, 64) : null,
    });

    const saved = await this.inquiryRepository.save(inquiry);

    if (this.notificationsService) {
      await this.notificationsService.notifySuperAdmins({
        type: 'visitor_contact_inquiry',
        category: 'support',
        severity: dto.category === 'technical' || dto.category === 'privacy' ? 'warning' : 'info',
        title: `New visitor inquiry (${saved.publicId})`,
        message: `${saved.name} (${saved.email}) — ${saved.subject}`,
        actionUrl: `/admin/support?tab=inquiries&inquiry=${encodeURIComponent(saved.publicId)}`,
        entityRef: saved.publicId,
        actorName: saved.name,
      });
    }

    if (this.mailService) {
      try {
        await this.mailService.sendMail({
          to: saved.email,
          subject: `[${saved.publicId}] We received your message: ${saved.subject}`,
          text: `Hi ${saved.name},\n\nWe received your inquiry (${saved.publicId}) regarding "${saved.subject}". Our team will review it and reply shortly.\n\n— Gather Support`,
          html: `<p>Hi ${saved.name.replace(/</g, '&lt;')},</p><p>We received your inquiry (<strong>${saved.publicId}</strong>) regarding <strong>${saved.subject.replace(/</g, '&lt;')}</strong>. Our team will review it and follow up shortly.</p><p>— Gather Support</p>`,
        });
      } catch {
        // Non-blocking acknowledgment email
      }
    }

    return {
      success: true,
      referenceId: saved.publicId,
      createdAt: saved.createdAt,
      message: 'Your message has been received. Our team will review it shortly.',
    };
  }

  async listInquiries(status?: ContactInquiryStatus) {
    const where = status ? { status } : {};
    return this.inquiryRepository.find({
      where,
      order: { createdAt: 'DESC', id: 'DESC' },
      take: 100,
    });
  }

  async updateInquiryStatus(idOrPublicId: string, status: ContactInquiryStatus) {
    const lookup = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.contactInquiry);
    const inquiry = await this.inquiryRepository.findOne({
      where: lookup.publicId ? { publicId: lookup.publicId } : { id: lookup.id },
    });
    if (!inquiry) {
      throw new NotFoundException('Inquiry not found');
    }
    inquiry.status = status;
    const saved = await this.inquiryRepository.save(inquiry);
    return {
      id: saved.id,
      publicId: saved.publicId,
      status: saved.status,
      updatedAt: saved.updatedAt,
    };
  }

  async deleteInquiry(idOrPublicId: string) {
    const lookup = parseEntityIdentifier(idOrPublicId, PUBLIC_ID_PREFIXES.contactInquiry);
    const inquiry = await this.inquiryRepository.findOne({
      where: lookup.publicId ? { publicId: lookup.publicId } : { id: lookup.id },
    });
    if (!inquiry) {
      throw new NotFoundException('Inquiry not found');
    }
    await this.inquiryRepository.delete({ id: inquiry.id });
    return {
      deleted: true as const,
      id: inquiry.id,
      publicId: inquiry.publicId,
    };
  }
}
