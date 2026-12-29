import {
  BadRequestException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, unlink } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { memoryStorage } from 'multer';

export const EVENT_UPLOAD_URL_PREFIX = '/uploads/events/';
export const EVENT_IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export interface UploadedEventImageFile {
  buffer?: Buffer;
  mimetype?: string;
  originalname?: string;
  size?: number;
  filename?: string;
}

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

export function getEventUploadsDir(): string {
  const dir = join(process.cwd(), 'uploads', 'events');
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function getCloudinaryConfig(env: NodeJS.ProcessEnv = process.env): CloudinaryConfig | null {
  const folder = String(env.CLOUDINARY_FOLDER || 'visitorapp/events')
    .trim()
    .replace(/^\/+|\/+$/g, '') || 'visitorapp/events';

  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = env.CLOUDINARY_API_SECRET?.trim();

  if (cloudName && apiKey && apiSecret) {
    return { cloudName, apiKey, apiSecret, folder };
  }

  const cloudinaryUrl = env.CLOUDINARY_URL?.trim();
  if (cloudinaryUrl) {
    try {
      const parsed = new URL(cloudinaryUrl);
      if (parsed.protocol === 'cloudinary:' && parsed.hostname && parsed.username && parsed.password) {
        return {
          cloudName: decodeURIComponent(parsed.hostname),
          apiKey: decodeURIComponent(parsed.username),
          apiSecret: decodeURIComponent(parsed.password),
          folder,
        };
      }
    } catch {
      // Ignore malformed CLOUDINARY_URL and fall through to null
    }
  }

  return null;
}

export function createCloudinarySignature(
  params: Record<string, string | number | undefined>,
  apiSecret: string,
): string {
  const serialized = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== '')
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');

  return createHash('sha1').update(`${serialized}${apiSecret}`).digest('hex');
}

export function createEventImageMulterOptions() {
  return {
    limits: {
      fileSize: EVENT_IMAGE_MAX_BYTES,
      files: 2,
    },
    fileFilter: (
      _req: any,
      file: { mimetype?: string; originalname?: string },
      callback: (error: Error | null, acceptFile: boolean) => void,
    ) => {
      const mime = String(file?.mimetype || '').toLowerCase();
      if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
        callback(
          new BadRequestException(
            'Only JPG, PNG, WebP, and GIF image files are supported.',
          ),
          false,
        );
        return;
      }
      callback(null, true);
    },
    storage: memoryStorage(),
  };
}

export async function uploadEventImageToCloudinary(
  eventId: number,
  slot: 'card' | 'banner',
  file: UploadedEventImageFile,
): Promise<string> {
  const config = getCloudinaryConfig();
  if (!config) {
    throw new ServiceUnavailableException(
      'Cloudinary image storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET (or CLOUDINARY_URL).',
    );
  }

  if (!file?.buffer || file.buffer.length === 0) {
    throw new BadRequestException('Uploaded image file is empty.');
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const publicId = `event-${eventId}-${slot}-${Date.now()}-${randomBytes(6).toString('hex')}`;
  const signature = createCloudinarySignature(
    {
      folder: config.folder,
      public_id: publicId,
      timestamp,
    },
    config.apiSecret,
  );

  const formData = new FormData();
  const mimeType = String(file.mimetype || 'image/jpeg').toLowerCase();
  const blob = new Blob([new Uint8Array(file.buffer)], { type: mimeType });
  formData.append('file', blob, file.originalname || `${publicId}.jpg`);
  formData.append('api_key', config.apiKey);
  formData.append('timestamp', String(timestamp));
  formData.append('folder', config.folder);
  formData.append('public_id', publicId);
  formData.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`;
  const response = await fetch(endpoint, {
    method: 'POST',
    body: formData,
  });

  const payload: any = await response.json().catch(() => null);
  if (!response.ok || !payload?.secure_url) {
    const reason = payload?.error?.message || `Cloudinary upload failed (${response.status})`;
    throw new InternalServerErrorException(reason);
  }

  return String(payload.secure_url);
}

export async function uploadHighlightImageToCloudinary(
  eventId: number,
  highlightId: number,
  file: UploadedEventImageFile,
): Promise<string> {
  const config = getCloudinaryConfig();
  if (!config) {
    throw new ServiceUnavailableException(
      'Cloudinary image storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET (or CLOUDINARY_URL).',
    );
  }

  if (!file?.buffer || file.buffer.length === 0) {
    throw new BadRequestException('Uploaded image file is empty.');
  }

  const folder = `${config.folder}/highlights`;
  const timestamp = Math.floor(Date.now() / 1000);
  const publicId = `event-${eventId}-highlight-${highlightId}-${Date.now()}-${randomBytes(6).toString('hex')}`;
  const signature = createCloudinarySignature(
    {
      folder,
      public_id: publicId,
      timestamp,
    },
    config.apiSecret,
  );

  const formData = new FormData();
  const mimeType = String(file.mimetype || 'image/jpeg').toLowerCase();
  const blob = new Blob([new Uint8Array(file.buffer)], { type: mimeType });
  formData.append('file', blob, file.originalname || `${publicId}.jpg`);
  formData.append('api_key', config.apiKey);
  formData.append('timestamp', String(timestamp));
  formData.append('folder', folder);
  formData.append('public_id', publicId);
  formData.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`;
  const response = await fetch(endpoint, {
    method: 'POST',
    body: formData,
  });

  const payload: any = await response.json().catch(() => null);
  if (!response.ok || !payload?.secure_url) {
    const reason = payload?.error?.message || `Cloudinary upload failed (${response.status})`;
    throw new InternalServerErrorException(reason);
  }

  return String(payload.secure_url);
}

export async function uploadSupportAttachmentToCloudinary(
  ticketRef: string,
  file: UploadedEventImageFile,
): Promise<string> {
  const config = getCloudinaryConfig();
  if (!config) {
    throw new ServiceUnavailableException(
      'Cloudinary image storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET (or CLOUDINARY_URL).',
    );
  }

  if (!file?.buffer || file.buffer.length === 0) {
    throw new BadRequestException('Uploaded image file is empty.');
  }

  const folder = `${config.folder}/support`;
  const timestamp = Math.floor(Date.now() / 1000);
  const safeRef = String(ticketRef || 'ticket')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '');
  const publicId = `support-${safeRef}-${Date.now()}-${randomBytes(6).toString('hex')}`;
  const signature = createCloudinarySignature(
    {
      folder,
      public_id: publicId,
      timestamp,
    },
    config.apiSecret,
  );

  const formData = new FormData();
  const mimeType = String(file.mimetype || 'image/jpeg').toLowerCase();
  const blob = new Blob([new Uint8Array(file.buffer)], { type: mimeType });
  formData.append('file', blob, file.originalname || `${publicId}.jpg`);
  formData.append('api_key', config.apiKey);
  formData.append('timestamp', String(timestamp));
  formData.append('folder', folder);
  formData.append('public_id', publicId);
  formData.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`;
  const response = await fetch(endpoint, {
    method: 'POST',
    body: formData,
  });

  const payload: any = await response.json().catch(() => null);
  if (!response.ok || !payload?.secure_url) {
    const reason = payload?.error?.message || `Cloudinary upload failed (${response.status})`;
    throw new InternalServerErrorException(reason);
  }

  return String(payload.secure_url);
}

export function extractCloudinaryPublicId(
  imageUrl?: string | null,
  expectedCloudName?: string,
): string | null {
  if (!imageUrl) return null;
  try {
    const parsed = new URL(imageUrl);
    if (parsed.hostname !== 'res.cloudinary.com') return null;

    const segments = parsed.pathname.split('/').filter(Boolean);
    // Expected: [cloudName, 'image', 'upload', ...optionalVersionOrFolder, filename]
    const uploadIndex = segments.indexOf('upload');
    if (uploadIndex < 2) return null;

    const cloudName = decodeURIComponent(segments[0]);
    if (expectedCloudName && cloudName !== expectedCloudName) return null;

    let assetSegments = segments.slice(uploadIndex + 1);
    if (assetSegments.length > 0 && /^v\d+$/.test(assetSegments[0])) {
      assetSegments = assetSegments.slice(1);
    }
    if (assetSegments.length === 0) return null;

    const joined = assetSegments.map((seg) => decodeURIComponent(seg)).join('/');
    const withoutExt = joined.replace(/\.[a-z0-9]{2,5}$/i, '');
    return withoutExt || null;
  } catch {
    return null;
  }
}

export async function deleteStoredEventImage(imageUrl?: string | null): Promise<void> {
  if (!imageUrl) return;

  // 1. Delete from Cloudinary if this is a Cloudinary URL
  const config = getCloudinaryConfig();
  if (config) {
    const publicId = extractCloudinaryPublicId(imageUrl, config.cloudName);
    if (publicId) {
      try {
        const timestamp = Math.floor(Date.now() / 1000);
        const signature = createCloudinarySignature(
          {
            invalidate: 'true',
            public_id: publicId,
            timestamp,
          },
          config.apiSecret,
        );
        const body = new URLSearchParams({
          public_id: publicId,
          api_key: config.apiKey,
          timestamp: String(timestamp),
          invalidate: 'true',
          signature,
        });
        const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/destroy`;
        await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        });
      } catch {
        // Best-effort remote cleanup
      }
      return;
    }
  }

  // 2. Fallback: cleanup legacy local /uploads/events/* files if present
  if (!imageUrl.startsWith(EVENT_UPLOAD_URL_PREFIX)) {
    return;
  }
  const safeName = basename(imageUrl.slice(EVENT_UPLOAD_URL_PREFIX.length));
  if (!safeName || safeName.includes('..')) {
    return;
  }
  const uploadsDir = resolve(getEventUploadsDir());
  const targetPath = resolve(join(uploadsDir, safeName));
  if (!targetPath.startsWith(uploadsDir)) {
    return;
  }
  unlink(targetPath, () => {
    // Best-effort cleanup; ignore missing files
  });
}
