import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

/**
 * Ensures a working staff ADMIN exists.
 *
 * - Development: only creates/resets an admin when DEV_ADMIN_PASSWORD or
 *   ADMIN_BOOTSTRAP_PASSWORD is explicitly set.
 * - Production: only when BOTH ADMIN_BOOTSTRAP_PASSWORD and
 *   ADMIN_BOOTSTRAP_ENABLED=true are set (explicit, temporary recovery mode).
 *   Remove these env vars after you can sign in.
 */
export async function ensureAdminBootstrap(): Promise<void> {
  const bootstrapPassword = (process.env.ADMIN_BOOTSTRAP_PASSWORD || '').trim();
  const bootstrapEnabled = /^(1|true|yes|on)$/i.test((process.env.ADMIN_BOOTSTRAP_ENABLED || '').trim());
  const devPassword = (process.env.DEV_ADMIN_PASSWORD || '').trim();
  const isDev = !config.isProduction;

  if (!isDev && (!bootstrapPassword || !bootstrapEnabled)) return;
  if (isDev && !bootstrapPassword && !devPassword) return;
  if (bootstrapPassword && bootstrapPassword.length < 8) {
    logger.warn('ADMIN_BOOTSTRAP_PASSWORD ignored (must be at least 8 characters)');
    return;
  }
  if (!bootstrapPassword && devPassword && devPassword.length < 8) {
    logger.warn('DEV_ADMIN_PASSWORD ignored (must be at least 8 characters)');
    return;
  }

  const email = (
    process.env.ADMIN_BOOTSTRAP_EMAIL ||
    process.env.DEV_ADMIN_EMAIL ||
    (isDev ? 'admin@example.com' : 'admin@adarsha.jp')
  )
    .trim()
    .toLowerCase();

  const password =
    bootstrapPassword ||
    devPassword;

  if (!email || !password) return;

  try {
    if (!isDev) {
      const activeAdmins = await prisma.user.count({
        where: { role: 'ADMIN', isActive: true },
      });
      // Production bootstrap is recovery-only: never reset passwords once an active admin exists.
      if (activeAdmins > 0) return;
    }

    const existing = await prisma.user.findFirst({
      where: { email },
      select: { id: true, passwordHash: true, isActive: true, role: true },
    });
    const passwordHash = await bcrypt.hash(password, 10);

    if (!existing) {
      await prisma.user.create({
        data: {
          email,
          name: 'Adarsha Admin',
          role: 'ADMIN',
          isActive: true,
          passwordHash,
        },
      });
      logger.info({ email }, isDev ? 'Created local admin account' : 'Bootstrapped production admin account');
      return;
    }

    const passwordOk = await bcrypt.compare(password, existing.passwordHash);
    const needsRepair = !passwordOk || !existing.isActive || existing.role !== 'ADMIN';
    if (!needsRepair) return;

    await prisma.user.update({
      where: { id: existing.id },
      data: {
        passwordHash,
        isActive: true,
        role: 'ADMIN',
      },
    });
    logger.info(
      { email },
      isDev ? 'Reset local admin password for development' : 'Reactivated production admin via ADMIN_BOOTSTRAP_PASSWORD',
    );
  } catch (err) {
    logger.warn({ err }, 'Could not ensure admin bootstrap account');
  }
}
