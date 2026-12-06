import express from 'express';
import { z } from 'zod';
import { notFound } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { idParam, optionalNumber, optionalText } from '../lib/schemas.js';
import { requireAdmin } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { notifyContactSubmission } from '../services/mailer.js';

const router = express.Router();

const CONTACT_WINDOW_MS = 60 * 60 * 1000;
const CONTACT_MAX_PER_WINDOW = 5;

const messageSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  phone: optionalText(30),
  type: z.enum(['GENERAL', 'RESERVATION', 'CATERING', 'FEEDBACK']).default('GENERAL'),
  message: z.string().trim().max(5000).default(''),
  date: z.preprocess(
    (value) => (value === '' || value === null ? undefined : value),
    z.coerce.date().optional(),
  ),
  guests: optionalNumber(z.number().int().min(1).max(100)),
  isNewsletter: z.boolean().optional(),
  website: z.string().optional(),
});

const contactLimiter = rateLimit({
  windowMs: CONTACT_WINDOW_MS,
  max: CONTACT_MAX_PER_WINDOW,
  key: (req) => req.ip ?? 'unknown',
});

router.get('/', requireAdmin, async (_req, res) => {
  const messages = await prisma.contactMessage.findMany({ orderBy: { createdAt: 'desc' } });
  res.setHeader('Cache-Control', 'no-store');
  res.json(messages);
});

router.post('/', contactLimiter, async (req, res) => {
  const { website, ...input } = messageSchema.parse(req.body);
  if (website) {
    res.status(201).json({ success: true });
    return;
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const isNewsletter =
    Boolean(input.isNewsletter) ||
    /newsletter|ニュースレター|メルマガ/i.test(`${input.name} ${input.message}`);

  if (isNewsletter) {
    const existing = await prisma.contactMessage.findFirst({
      where: {
        email: normalizedEmail,
        OR: [
          { name: { contains: 'newsletter' } },
          { message: { contains: 'newsletter' } },
          { name: { contains: 'ニュースレター' } },
          { message: { contains: 'ニュースレター' } },
          { message: { contains: 'メルマガ' } },
        ],
      },
      select: { id: true },
    }).catch(() => null);
    if (existing) {
      await prisma.contactMessage.update({
        where: { id: existing.id },
        data: { isRead: false, createdAt: new Date() },
      }).catch(() => undefined);
      res.status(200).json({
        success: true,
        alreadySubscribed: true,
        message: '既にニュースレターにご登録いただいております。',
      });
      return;
    }
    await prisma.customer.updateMany({
      where: { email: normalizedEmail },
      data: { newsletterOptIn: true, newsletterOptInAt: new Date() },
    }).catch(() => undefined);
  }

  const message = await prisma.contactMessage.create({
    data: {
      name: input.name,
      email: normalizedEmail,
      phone: input.phone ?? '',
      type: input.type as 'GENERAL' | 'RESERVATION' | 'CATERING' | 'FEEDBACK',
      message: input.message,
      date: input.date ?? null,
      guests: input.guests ?? null,
      isRead: false,
      ip: req.ip ?? null,
    },
  });
  void notifyContactSubmission(
    {
      name: input.name,
      email: normalizedEmail,
      phone: input.phone ?? '',
      type: input.type,
      message: input.message,
      date: input.date ?? null,
      guests: input.guests ?? null,
    },
    isNewsletter,
  ).catch((err) => logger.warn({ err }, 'Contact/reservation mail notify failed'));
  res.status(201).json({ success: true, id: message.id });
});

router.put('/:id', requireAdmin, async (req, res) => {
  const id = idParam(req.params);
  const { isRead } = z.object({ isRead: z.boolean() }).parse(req.body);
  try {
    await prisma.contactMessage.update({ where: { id }, data: { isRead } });
  } catch {
    throw notFound('Message');
  }
  res.json({ success: true });
});

router.post('/mark-read', requireAdmin, async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string()) }).parse(req.body);
  await prisma.contactMessage.updateMany({
    where: { id: { in: ids } },
    data: { isRead: true },
  });
  res.json({ success: true, count: ids.length });
});

router.delete('/:id', requireAdmin, async (req, res) => {
  const id = idParam(req.params);
  try {
    await prisma.contactMessage.delete({ where: { id } });
  } catch {
    throw notFound('Message');
  }
  res.json({ success: true });
});

export default router;

