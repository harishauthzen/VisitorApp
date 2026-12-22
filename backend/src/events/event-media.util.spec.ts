import { describe, expect, it } from 'vitest';
import {
  createCloudinarySignature,
  extractCloudinaryPublicId,
  getCloudinaryConfig,
} from './event-media.util.js';

describe('event-media.util (Cloudinary)', () => {
  it('resolves Cloudinary config from individual env variables or CLOUDINARY_URL', () => {
    expect(
      getCloudinaryConfig({
        CLOUDINARY_CLOUD_NAME: 'my-cloud',
        CLOUDINARY_API_KEY: 'key123',
        CLOUDINARY_API_SECRET: 'sec456',
        CLOUDINARY_FOLDER: '/custom/events/',
      }),
    ).toEqual({
      cloudName: 'my-cloud',
      apiKey: 'key123',
      apiSecret: 'sec456',
      folder: 'custom/events',
    });

    expect(
      getCloudinaryConfig({
        CLOUDINARY_URL: 'cloudinary://mykey:mysecret@urlcloud',
      }),
    ).toEqual({
      cloudName: 'urlcloud',
      apiKey: 'mykey',
      apiSecret: 'mysecret',
      folder: 'visitorapp/events',
    });

    expect(getCloudinaryConfig({})).toBeNull();
  });

  it('computes sorted SHA-1 Cloudinary signatures accurately', () => {
    // Verified against Cloudinary docs example:
    // public_id=sample_image&timestamp=1315060510abcd -> b4ad47fb4e25c7bf5f92a20089f9db59bc302313
    const sig = createCloudinarySignature(
      { timestamp: 1315060510, public_id: 'sample_image' },
      'abcd',
    );
    expect(sig).toBe('b4ad47fb4e25c7bf5f92a20089f9db59bc302313');
  });

  it('extracts public_id from Cloudinary secure URLs and ignores other clouds/hosts', () => {
    expect(
      extractCloudinaryPublicId(
        'https://res.cloudinary.com/demo/image/upload/v1734850000/visitorapp/events/event-12-card-abc.webp',
        'demo',
      ),
    ).toBe('visitorapp/events/event-12-card-abc');

    expect(
      extractCloudinaryPublicId(
        'https://res.cloudinary.com/other/image/upload/v1734850000/visitorapp/events/event-12-card-abc.webp',
        'demo',
      ),
    ).toBeNull();

    expect(extractCloudinaryPublicId('/uploads/events/local.jpg', 'demo')).toBeNull();
  });
});
