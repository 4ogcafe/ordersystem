/**
 * Creates an admin account, or resets the password of an existing one.
 *
 *   ADMIN_EMAIL=owner@example.com ADMIN_PASSWORD='a long passphrase' pnpm --filter api create-admin
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/lib/prisma.js';

const MIN_PASSWORD_LENGTH = 12;
const BCRYPT_COST = 12;

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? '';
  const name = process.env.ADMIN_NAME?.trim() || 'Admin';

  if (!email) throw new Error('Set ADMIN_EMAIL');
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`);

  try {
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    await prisma.user.upsert({
      where: { email },
      create: { email, name, role: 'ADMIN', isActive: true, passwordHash },
      update: { passwordHash, role: 'ADMIN', isActive: true },
    });
    console.log(existing ? `Reset password and admin role for ${email}` : `Created admin ${email}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
