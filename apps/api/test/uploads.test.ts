import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { monorepoRoot, resolveMenuItemImageUrl } from '../src/lib/uploads.js';

const uploadDir = path.join(monorepoRoot(), 'uploads');

describe('resolveMenuItemImageUrl', () => {
  it('keeps an existing local upload file intact', () => {
    const res = resolveMenuItemImageUrl(uploadDir, {
      imageUrl: '/uploads/1793364796541-e24db3a9f2cf9f55.png',
      nameEn: 'Chicken Curry Set',
    });
    expect(res).toBe('/uploads/1793364796541-e24db3a9f2cf9f55.png');
  });

  it('resolves missing sha256 filename when matching bytes exist in uploads/', () => {
    const res = resolveMenuItemImageUrl(uploadDir, {
      imageUrl: '/uploads/3c0790ad56201281fc69e31103ae0b51aa065a096c1f6c88048703fe49405d2b.webp',
      nameEn: 'Lunch Set',
    });
    expect(res).toBe('/uploads/1791641732788-717737592.webp');
  });

  it('falls back to matching real dish images when imageUrl is empty or missing', () => {
    const cases = [
      {
        item: { imageUrl: '', nameEn: 'Adarsha Butter Paneer', nameJa: 'アダルサバターパニール' },
        category: { nameEn: 'Curry Menu', nameJa: 'カレーメニュー' },
        expected: '/uploads/1792268800986-e39305dca03d0356.jpg',
      },
      {
        item: { imageUrl: '/uploads/0000000000000000000000000000000000000000000000000000000000000000.webp', nameEn: 'Cheese Nan', nameJa: 'チーズナン' },
        category: { nameEn: 'Naan Menu', nameJa: 'ナンメニュー' },
        expected: '/uploads/1792268536580-63d0de07a313adc1.jpg',
      },
      {
        item: { imageUrl: null, nameEn: 'Cheese Nan Set', nameJa: 'チーズナンセット' },
        category: { nameEn: 'Lunch Set', nameJa: 'ランチセット' },
        expected: '/uploads/1792268440842-f33c95588ddc7e21.webp',
      },
      {
        item: { imageUrl: null, nameEn: 'Chicken Biryani', nameJa: 'チキンビリヤニ' },
        category: { nameEn: 'Rice & Biryani', nameJa: 'ライス＆ビリヤニ' },
        expected: '/uploads/1792053035256-2666e0d9cfb39ec0.jpg',
      },
      {
        item: { imageUrl: null, nameEn: 'Seekh Kabab', nameJa: 'シクカバブ' },
        category: { nameEn: 'Tandoori Menu', nameJa: 'タンドリーメニュー' },
        expected: '/uploads/1791533118966-784150207.webp',
      },
      {
        item: { imageUrl: null, nameEn: 'Indian Salad', nameJa: 'インドサラダ' },
        category: { nameEn: 'Salad Menu', nameJa: 'サラダメニュー' },
        expected: '/uploads/1793707977-52b4ff533e02d77d.webp',
      },
    ];

    for (const c of cases) {
      const resolved = resolveMenuItemImageUrl(uploadDir, c.item, c.category);
      expect(resolved).toBe(c.expected);
      const filename = path.basename(resolved);
      expect(fs.existsSync(path.join(uploadDir, filename))).toBe(true);
    }
  });

  it('preserves external http/https image URLs', () => {
    const res = resolveMenuItemImageUrl(uploadDir, {
      imageUrl: 'https://cdn.example.com/custom-dish.webp',
      nameEn: 'Custom Curry',
    });
    expect(res).toBe('https://cdn.example.com/custom-dish.webp');
  });
});
