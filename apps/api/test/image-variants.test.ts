import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { optimizeUpload, parseVariantWidth, snapWidth } from '../src/lib/image-variants.js';

describe('image variant widths', () => {
  it('snaps requests up to the nearest cached width', () => {
    expect(snapWidth(90)).toBe(160);
    expect(snapWidth(160)).toBe(160);
    expect(snapWidth(400)).toBe(480);
    expect(snapWidth(5000)).toBe(1920);
    expect(parseVariantWidth('480')).toBe(480);
    expect(parseVariantWidth('20')).toBe(160);
    expect(parseVariantWidth('nope')).toBeNull();
    expect(parseVariantWidth('10')).toBeNull();
  });
});

describe('upload optimization', () => {
  it('stores a smaller webp when the original is a large jpeg', async () => {
    const raw = Buffer.alloc(1400 * 900 * 3);
    for (let i = 0; i < raw.length; i += 3) {
      raw[i] = i % 256;
      raw[i + 1] = (i * 3) % 256;
      raw[i + 2] = (i * 7) % 256;
    }
    const jpeg = await sharp(raw, { raw: { width: 1400, height: 900, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
    const stored = await optimizeUpload(jpeg, '.jpg');
    expect(stored.extension).toBe('.webp');
    expect(stored.buffer.length).toBeLessThan(jpeg.length);
    const meta = await sharp(stored.buffer).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBeLessThanOrEqual(1400);
  });
});

describe('GET /uploads?w=', () => {
  let tmp = '';
  let dish = Buffer.alloc(0);
  let app: ReturnType<Awaited<typeof import('../src/app.js')>['createApp']> | null = null;

  beforeAll(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'adarsha-img-'));
    process.env.UPLOAD_DIR = tmp;
    dish = await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: 180, g: 80, b: 40 } },
    }).jpeg({ quality: 90 }).toBuffer();
    await fs.writeFile(path.join(tmp, 'dish.jpg'), dish);
    const mod = await import('../src/app.js');
    app = mod.createApp();
  });

  afterAll(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('serves a cached webp no wider than requested, and keeps the original without ?w=', async () => {
    const resized = await request(app!).get('/uploads/dish.jpg?w=160');
    expect(resized.status).toBe(200);
    expect(resized.headers['content-type']).toMatch(/image\/webp/);
    expect(resized.headers['cache-control']).toMatch(/max-age=2592000/);
    const bytes = Buffer.isBuffer(resized.body) ? resized.body : Buffer.from(resized.body);
    const meta = await sharp(bytes).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBeLessThanOrEqual(160);
    expect(bytes.length).toBeLessThan(20_000);

    const again = await request(app!).get('/uploads/dish.jpg?w=160');
    expect(again.status).toBe(200);
    expect(again.body.length).toBe(resized.body.length);

    const original = await request(app!).get('/uploads/dish.jpg');
    expect(original.status).toBe(200);
    expect(original.headers['content-type']).toMatch(/image\/jpeg/);
    const originalBody = Buffer.isBuffer(original.body) ? original.body : Buffer.from(original.body);
    expect(originalBody.equals(dish)).toBe(true);
  });

  it('serves the original file when a resize cannot be made', async () => {
    const bytes = Buffer.from('not-a-real-jpeg-but-the-link-must-still-work');
    await fs.writeFile(path.join(tmp, 'plain.jpg'), bytes);

    const resized = await request(app!).get('/uploads/plain.jpg?w=480');
    expect(resized.status).toBe(200);
    expect(resized.headers['content-type']).toMatch(/image\/jpeg/);
    expect(resized.headers['content-type']).not.toMatch(/webp/);
    const body = Buffer.isBuffer(resized.body) ? resized.body : Buffer.from(resized.body);
    expect(body.equals(bytes)).toBe(true);

    const original = await request(app!).get('/uploads/plain.jpg');
    expect(original.status).toBe(200);
    expect(original.headers['content-type']).toMatch(/image\/jpeg/);
    const originalBody = Buffer.isBuffer(original.body) ? original.body : Buffer.from(original.body);
    expect(originalBody.equals(bytes)).toBe(true);
  });

  it('answers a missing image the same way with or without ?w=', async () => {
    const resized = await request(app!).get('/uploads/missing-dish.jpg?w=160');
    const original = await request(app!).get('/uploads/missing-dish.jpg');
    expect(resized.status).toBe(original.status);
    expect(String(resized.headers['content-type'])).not.toMatch(/webp/);
  });
});
