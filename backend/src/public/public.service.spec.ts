import { describe, expect, it, vi } from 'vitest';
import { PublicService } from './public.service.js';

describe('PublicService', () => {
  it('creates a visitor contact inquiry with INQ publicId and notifies super admins', async () => {
    const savedEntity = {
      id: 1,
      publicId: 'ENQ-7K4M2P',
      name: 'Maya Patel',
      email: 'maya@example.com',
      phone: '9876543210',
      category: 'booking',
      subject: 'Need help with pass transfer',
      message: 'Hello team, I need assistance updating my attendee details.',
      referenceCode: 'REG-8W3Q5K',
      status: 'open',
      createdAt: new Date('2026-12-30T10:00:00.000Z'),
    };
    const inquiryRepository = {
      create: vi.fn((data) => ({ ...data, publicId: 'ENQ-7K4M2P' })),
      save: vi.fn().mockResolvedValue(savedEntity),
    };
    const notificationsService = {
      notifySuperAdmins: vi.fn().mockResolvedValue(undefined),
    };

    const service = new PublicService(inquiryRepository as any, notificationsService as any);
    const result = await service.createContactInquiry(
      {
        name: '  Maya Patel ',
        email: ' MAYA@Example.com ',
        phone: ' 9876543210 ',
        category: 'booking',
        subject: ' Need help with pass transfer ',
        message: '  Hello team, I need assistance updating my attendee details.  ',
        referenceCode: ' REG-8W3Q5K ',
      },
      '127.0.0.1',
    );

    expect(result.success).toBe(true);
    expect(result.referenceId).toBe('ENQ-7K4M2P');
    expect(inquiryRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Maya Patel',
        email: 'maya@example.com',
        phone: '9876543210',
        referenceCode: 'REG-8W3Q5K',
        ipAddress: '127.0.0.1',
      }),
    );
    expect(notificationsService.notifySuperAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'visitor_contact_inquiry',
        entityRef: 'ENQ-7K4M2P',
      }),
    );
  });
});
