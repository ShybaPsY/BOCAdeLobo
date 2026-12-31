import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Role, User } from '@prisma/client';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { verifyPassword } from '../lib/password.js';

export const SESSION_COOKIE = 'bdl_session';

export interface AuthUser {
  id: string;
  username: string;
  role: Role;
  fullName: string;
  teamName: string | null;
  siteId: string | null;
  unofficial: boolean;
  mustChangePassword: boolean;
}

export function toAuthUser(user: User): AuthUser {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    fullName: user.fullName,
    teamName: user.teamName,
    siteId: user.siteId,
    unofficial: user.unofficial,
    mustChangePassword: user.mustChangePassword,
  };
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Sessoes sao tokens opacos aleatorios guardados no banco pelo hash.
 * Vantagem sobre JWT aqui: da para revogar na hora (time deixou a sessao
 * aberta, alguem logou onde nao devia) sem esperar expirar.
 */
export async function createSession(
  userId: string,
  ip: string | null,
  userAgent: string | null,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600 * 1000);
  await prisma.session.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      ip,
      userAgent: userAgent?.slice(0, 400) ?? null,
      expiresAt,
    },
  });
  return { token, expiresAt };
}

export async function resolveSession(
  token: string,
  ip: string | null,
): Promise<{ user: AuthUser; sessionId: string } | null> {
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) return null;
  if (!session.user.enabled) return null;

  // Trava de IP (opcional, como no BOCA): a sessao so vale do IP autorizado.
  if (session.user.allowedIp && ip && !ipMatches(session.user.allowedIp, ip)) return null;

  return { user: toAuthUser(session.user), sessionId: session.id };
}

export async function revokeSession(sessionId: string): Promise<void> {
  await prisma.session
    .update({ where: { id: sessionId }, data: { revokedAt: new Date() } })
    .catch(() => undefined);
}

export async function revokeAllSessionsOfUser(userId: string): Promise<void> {
  await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function purgeExpiredSessions(): Promise<number> {
  const result = await prisma.session.deleteMany({
    where: { expiresAt: { lt: new Date(Date.now() - 24 * 3600 * 1000) } },
  });
  return result.count;
}

/**
 * Autentica usuario e senha. Sempre executa uma verificacao de hash mesmo
 * quando o usuario nao existe, para o tempo de resposta nao revelar quais
 * usuarios sao validos.
 */
const DUMMY_HASH =
  'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$Ki7l1s0Rz3rL0oCk0hI0zJ0m3gk4wq0Jm0zqZ0m0m0k0m0z0q0Z0m0m0k0m0z0q0Z0m0m0k0m0z0q0Z0m0m0k0m0z0q0Z0m0m0k0=';

export async function authenticate(
  username: string,
  password: string,
  ip: string | null,
): Promise<User> {
  const user = await prisma.user.findUnique({ where: { username } });
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);

  if (!user || !ok) throw unauthorized('Usuário ou senha inválidos.');
  if (!user.enabled) throw forbidden('Este usuário está desativado. Procure a organização.');
  if (user.allowedIp && ip && !ipMatches(user.allowedIp, ip)) {
    throw forbidden('Este usuário só pode entrar da máquina autorizada.');
  }
  return user;
}

/**
 * Compara o IP autorizado com o IP da requisicao. Aceita lista separada por
 * virgula e prefixo terminado em "*" (ex.: "10.0.3.*").
 */
export function ipMatches(allowed: string, actual: string): boolean {
  const normalizedActual = normalizeIp(actual);
  return allowed
    .split(',')
    .map((value) => normalizeIp(value.trim()))
    .filter(Boolean)
    .some((pattern) => {
      if (pattern.endsWith('*')) return normalizedActual.startsWith(pattern.slice(0, -1));
      return constantTimeEquals(pattern, normalizedActual);
    });
}

function normalizeIp(ip: string): string {
  // ::ffff:10.0.0.1 (IPv4 mapeado em IPv6) vira 10.0.0.1
  return ip.replace(/^::ffff:/i, '');
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}
