import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';

/**
 * Trilha de auditoria. Tudo que muda resultado de time precisa ficar
 * registrado -- e o que sustenta a resposta a um recurso depois da prova.
 * Nunca lanca excecao: falhar a auditoria nao pode derrubar a operacao.
 */
export async function audit(entry: {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  detail?: Prisma.InputJsonValue;
  ip?: string | null;
}): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: entry.actorId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        detail: entry.detail,
        ip: entry.ip ?? null,
      },
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[audit] falha ao registrar', entry.action, error);
  }
}
