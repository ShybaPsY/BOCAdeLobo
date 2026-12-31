import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../db.js';
import { audit } from '../lib/audit.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { paginacao, paginationQuery } from '../lib/query.js';
import { clientIp } from '../plugins/auth.js';
import { contestStatus, resolveContest } from '../services/contest.service.js';
import { realtime, now } from '../services/events.js';

/**
 * Duvidas: uma conversa privada entre cada time e a organizacao, com os dois
 * lados podendo continuar. Nenhum time ve a conversa de outro.
 *
 * Quando a duvida revela ambiguidade real do enunciado, o professor publica a
 * conversa como aviso geral -- corrigir so para quem perguntou seria injusto.
 */
const idParam = z.object({ id: z.string().uuid() });

const ORGANIZERS = ['ADMIN', 'JUDGE', 'SITE'] as const;

function isOrganizer(role: string): boolean {
  return (ORGANIZERS as readonly string[]).includes(role);
}

interface AutorDaConversa {
  id: string;
  teamName: string | null;
  fullName: string;
  institution: string | null;
}

/** Conversa sem autor e aviso que a propria organizacao abriu. */
function donoDaConversa(autor: AutorDaConversa | null) {
  if (!autor) return { id: null, name: 'Organização' };
  return {
    id: autor.id,
    name: autor.teamName ?? autor.fullName,
    institution: autor.institution,
  };
}

/**
 * O time nunca ve quem da organizacao respondeu: a resposta e da organizacao,
 * nao de um professor especifico. Para a organizacao, o nome real aparece.
 */
function nomeDoAutor(
  mensagem: { fromStaff: boolean; author: { teamName: string | null; fullName: string } | null },
  organizer: boolean,
): string | null {
  if (organizer) return mensagem.author?.teamName ?? mensagem.author?.fullName ?? null;
  if (mensagem.fromStaff) return 'Organização';
  return mensagem.author?.teamName ?? 'Seu time';
}

export const clarificationRoutes: FastifyPluginAsync = async (app) => {
  const requireJudge = app.requireRole('ADMIN', 'JUDGE');

  /**
   * Caixa de entrada.
   *
   * A organizacao ve todas as conversas; o time ve as proprias mais os avisos
   * gerais. Devolve apenas o resumo -- a conversa completa vem em outra rota,
   * para a listagem continuar leve com centenas de conversas abertas.
   */
  app.get('/', { onRequest: [app.requireAuth] }, async (request) => {
    const query = z
      .object({
        contestId: z.string().uuid().optional(),
        status: z.enum(['OPEN', 'ANSWERED', 'CLOSED']).optional(),
        ...paginationQuery,
      })
      .parse(request.query);

    const contest = await resolveContest(query.contestId);
    const user = request.currentUser!;
    const organizer = isOrganizer(user.role);

    const visiveis = {
      contestId: contest.id,
      ...(organizer
        ? {}
        : {
            OR: [
              { authorId: user.id },
              // Publicar como aviso e uma decisao deliberada do professor:
              // uma vez publicada, a conversa aparece para todos os times,
              // independentemente de ja ter resposta.
              { broadcast: true },
            ],
          }),
    };
    const where = { ...visiveis, ...(query.status ? { status: query.status } : {}) };

    const [total, naoLidas, abertas, clarifications] = await Promise.all([
      prisma.clarification.count({ where }),
      // Conta no banco, nao na pagina: com paginacao, contar so o que veio na
      // tela faria o badge encolher conforme o operador avanca as paginas.
      prisma.clarification.count({
        where: { ...visiveis, ...(organizer ? { unreadForStaff: true } : { unreadForTeam: true }) },
      }),
      // Idem para "aguardando resposta": e o numero que diz se ainda ha time
      // esperando, entao precisa valer para a competicao toda.
      prisma.clarification.count({ where: { ...visiveis, status: 'OPEN' } }),
      prisma.clarification.findMany({
        where,
        orderBy: [{ lastMessageAt: 'desc' }],
        include: {
          problem: { select: { id: true, letter: true, name: true } },
          author: { select: { id: true, teamName: true, fullName: true, institution: true } },
          messages: { orderBy: { createdAt: 'desc' }, take: 1 },
          _count: { select: { messages: true } },
        },
        ...paginacao(query),
      }),
    ]);

    return {
      contestId: contest.id,
      total,
      page: query.page,
      pageSize: query.pageSize,
      // Contador para o badge de "precisa da sua atencao".
      unread: naoLidas,
      open: abertas,
      items: clarifications.map((item) => {
        const last = item.messages[0];
        return {
          id: item.id,
          subject: item.subject,
          status: item.status,
          broadcast: item.broadcast,
          openedByStaff: item.openedByStaff,
          problem: item.problem,
          contestSeconds: item.contestSeconds,
          createdAt: item.createdAt.toISOString(),
          lastMessageAt: item.lastMessageAt.toISOString(),
          messageCount: item._count.messages,
          lastMessage: last
            ? {
                body: last.body.slice(0, 200),
                fromStaff: last.fromStaff,
                createdAt: last.createdAt.toISOString(),
              }
            : null,
          unread: organizer ? item.unreadForStaff : item.unreadForTeam,
          mine: item.authorId === user.id,
          team: organizer
            ? item.author
              ? {
                  id: item.author.id,
                  name: item.author.teamName ?? item.author.fullName,
                  institution: item.author.institution,
                }
              : { id: null, name: 'Organização' }
            : undefined,
        };
      }),
    };
  });

  /** Conversa completa. Abrir marca como lida para quem abriu. */
  app.get('/:id', { onRequest: [app.requireAuth] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const user = request.currentUser!;
    const organizer = isOrganizer(user.role);

    const clarification = await prisma.clarification.findUnique({
      where: { id },
      include: {
        problem: { select: { id: true, letter: true, name: true } },
        author: { select: { id: true, teamName: true, fullName: true, institution: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { author: { select: { username: true, fullName: true, teamName: true } } },
        },
      },
    });
    if (!clarification) throw notFound('Conversa não encontrada.');

    const isAuthor = clarification.authorId === user.id;
    const visible = organizer || isAuthor || clarification.broadcast;
    if (!visible) throw forbidden('Esta conversa é de outro time.');

    // Abrir a conversa e o ato de ler: zera o contador do lado certo.
    if (organizer ? clarification.unreadForStaff : isAuthor && clarification.unreadForTeam) {
      await prisma.clarification.update({
        where: { id },
        data: organizer ? { unreadForStaff: false } : { unreadForTeam: false },
      });
    }

    /**
     * Quem pode escrever nesta conversa.
     *
     * Decidido aqui, e nao na tela, porque a tela erraria: um time que abre um
     * aviso geral (visivel a todos) nao e dono da conversa e nao pode
     * responder nela. Mostrar a caixa de texto e receber 403 ao enviar seria
     * pior do que nao mostrar.
     */
    const canReply = organizer || (isAuthor && clarification.status !== 'CLOSED');

    return {
      id: clarification.id,
      subject: clarification.subject,
      status: clarification.status,
      broadcast: clarification.broadcast,
      openedByStaff: clarification.openedByStaff,
      problem: clarification.problem,
      contestSeconds: clarification.contestSeconds,
      createdAt: clarification.createdAt.toISOString(),
      mine: isAuthor,
      canReply,
      team: organizer ? donoDaConversa(clarification.author) : undefined,
      messages: clarification.messages.map((message) => ({
        id: message.id,
        body: message.body,
        fromStaff: message.fromStaff,
        contestSeconds: message.contestSeconds,
        createdAt: message.createdAt.toISOString(),
        author: nomeDoAutor(message, organizer),
      })),
    };
  });

  /** O time abre uma conversa nova. */
  app.post('/', { onRequest: [app.requireAuth] }, async (request, reply) => {
    const user = request.currentUser!;
    if (user.role !== 'TEAM') throw forbidden('Apenas times abrem dúvidas por aqui.');

    const contest = await resolveContest();
    if (!contest.allowClarifications) {
      throw forbidden('As dúvidas estão desativadas nesta competição.');
    }

    const status = contestStatus(contest);
    if (status.phase === 'BEFORE') throw forbidden('A competição ainda não começou.');
    if (status.phase === 'ENDED') throw forbidden('A competição já terminou.');

    const body = z
      .object({
        problemId: z.string().uuid().optional().nullable(),
        question: z.string().trim().min(3).max(4000),
      })
      .parse(request.body);

    if (body.problemId) {
      const problem = await prisma.problem.findUnique({ where: { id: body.problemId } });
      if (!problem || problem.contestId !== contest.id) throw notFound('Problema não encontrado.');
    }

    const contestSeconds = Math.max(0, status.elapsedSeconds);

    const clarification = await prisma.clarification.create({
      data: {
        contestId: contest.id,
        problemId: body.problemId ?? null,
        authorId: user.id,
        subject: body.question.slice(0, 200),
        contestSeconds,
        status: 'OPEN',
        unreadForStaff: true,
        unreadForTeam: false,
        messages: {
          create: {
            authorId: user.id,
            fromStaff: false,
            body: body.question,
            contestSeconds,
          },
        },
      },
    });

    realtime.publish({
      type: 'CLARIFICATION_MESSAGE',
      contestId: contest.id,
      clarificationId: clarification.id,
      teamId: user.id,
      fromStaff: false,
      broadcast: false,
      at: now(),
    });

    return reply.code(201).send({ id: clarification.id });
  });

  /**
   * Mensagem nova numa conversa existente. Serve para os dois lados: o time
   * complementa a duvida, o professor responde ou pede detalhe.
   */
  app.post('/:id/messages', { onRequest: [app.requireAuth] }, async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const body = z.object({ body: z.string().trim().min(1).max(4000) }).parse(request.body);
    const user = request.currentUser!;
    const organizer = isOrganizer(user.role);

    const clarification = await prisma.clarification.findUnique({ where: { id } });
    if (!clarification) throw notFound('Conversa não encontrada.');

    const isAuthor = clarification.authorId === user.id;
    if (!organizer && !isAuthor) throw forbidden('Esta conversa é de outro time.');
    if (!organizer && user.role !== 'TEAM') throw forbidden('Perfil sem acesso às dúvidas.');

    if (clarification.status === 'CLOSED' && !organizer) {
      throw badRequest('Esta conversa foi encerrada pela organização.');
    }

    const contest = await resolveContest(clarification.contestId);
    const status = contestStatus(contest);
    if (!organizer && status.phase === 'ENDED') {
      throw forbidden('A competição já terminou.');
    }

    const contestSeconds = Math.max(0, status.elapsedSeconds);
    const fromStaff = organizer;

    const message = await prisma.$transaction(async (tx) => {
      const created = await tx.clarificationMessage.create({
        data: { clarificationId: id, authorId: user.id, fromStaff, body: body.body, contestSeconds },
      });

      await tx.clarification.update({
        where: { id },
        data: {
          lastMessageAt: created.createdAt,
          // Quem escreveu ja leu; o outro lado passa a ter mensagem nova.
          unreadForTeam: fromStaff,
          unreadForStaff: !fromStaff,
          status: fromStaff ? 'ANSWERED' : 'OPEN',
          ...(fromStaff ? { answeredById: user.id } : {}),
        },
      });

      return created;
    });

    if (fromStaff) {
      await audit({
        actorId: user.id,
        action: 'CLARIFICATION_REPLIED',
        entityType: 'Clarification',
        entityId: id,
        detail: { broadcast: clarification.broadcast },
        ip: clientIp(request),
      });
    }

    realtime.publish({
      type: 'CLARIFICATION_MESSAGE',
      contestId: clarification.contestId,
      clarificationId: id,
      teamId: clarification.authorId,
      fromStaff,
      broadcast: clarification.broadcast,
      at: now(),
    });

    return reply.code(201).send({ id: message.id });
  });

  /**
   * Transforma a conversa em aviso geral (ou volta a ser privada).
   * E o que se faz quando a duvida de um time revela uma ambiguidade que
   * afeta todo mundo.
   */
  app.post('/:id/broadcast', { onRequest: [requireJudge] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const body = z.object({ broadcast: z.boolean().default(true) }).parse(request.body ?? {});

    const clarification = await prisma.clarification.update({
      where: { id },
      data: { broadcast: body.broadcast },
    });

    await audit({
      actorId: request.currentUser!.id,
      action: body.broadcast ? 'CLARIFICATION_BROADCAST' : 'CLARIFICATION_UNBROADCAST',
      entityType: 'Clarification',
      entityId: id,
      detail: { subject: clarification.subject.slice(0, 120) },
      ip: clientIp(request),
    });

    realtime.publish({
      type: 'CLARIFICATION_MESSAGE',
      contestId: clarification.contestId,
      clarificationId: id,
      teamId: clarification.authorId,
      fromStaff: true,
      broadcast: body.broadcast,
      at: now(),
    });

    return { ok: true, broadcast: clarification.broadcast };
  });

  /** Encerra a conversa. O time continua vendo, mas nao escreve mais nela. */
  app.post('/:id/close', { onRequest: [requireJudge] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const clarification = await prisma.clarification.update({
      where: { id },
      data: { status: 'CLOSED', unreadForStaff: false },
    });

    realtime.publish({
      type: 'CLARIFICATION_MESSAGE',
      contestId: clarification.contestId,
      clarificationId: id,
      teamId: clarification.authorId,
      fromStaff: true,
      broadcast: clarification.broadcast,
      at: now(),
    });

    return { ok: true };
  });

  /**
   * A organizacao inicia uma mensagem, sem pergunta previa do time.
   *
   * Sem `teamId`, e um aviso geral: todos os times veem e ninguem responde.
   * Com `teamId`, e uma conversa privada com aquele time -- para avisar algo
   * que so diz respeito a ele ("a maquina de voces caiu da rede", "faltou
   * assinar a lista"). Nesse caso o time e o dono da conversa e PODE
   * responder, senao o aviso viraria um beco sem saida.
   */
  app.post('/announce', { onRequest: [requireJudge] }, async (request, reply) => {
    const body = z
      .object({
        contestId: z.string().uuid().optional(),
        problemId: z.string().uuid().optional().nullable(),
        /** Destinatario. Ausente = todos os times. */
        teamId: z.string().uuid().optional().nullable(),
        message: z.string().trim().min(3).max(4000),
      })
      .parse(request.body);

    const contest = await resolveContest(body.contestId);
    const paraUmTime = Boolean(body.teamId);

    if (body.teamId) {
      const membership = await prisma.contestTeam.findUnique({
        where: { contestId_userId: { contestId: contest.id, userId: body.teamId } },
        include: { user: { select: { role: true } } },
      });
      if (!membership || membership.user.role !== 'TEAM') {
        throw notFound('Time não encontrado nesta competição.');
      }
    }

    const status = contestStatus(contest);
    const contestSeconds = Math.max(0, status.elapsedSeconds);

    const clarification = await prisma.clarification.create({
      data: {
        contestId: contest.id,
        problemId: body.problemId ?? null,
        // O time e o dono da conversa mesmo quando quem abriu foi a
        // organizacao: e ele quem precisa ver e poder responder.
        authorId: body.teamId ?? null,
        openedByStaff: true,
        subject: body.message.slice(0, 200),
        contestSeconds,
        status: 'ANSWERED',
        broadcast: !paraUmTime,
        unreadForTeam: true,
        unreadForStaff: false,
        answeredById: request.currentUser!.id,
        messages: {
          create: {
            authorId: request.currentUser!.id,
            fromStaff: true,
            body: body.message,
            contestSeconds,
          },
        },
      },
    });

    await audit({
      actorId: request.currentUser!.id,
      action: paraUmTime ? 'CLARIFICATION_DIRECT_MESSAGE' : 'CLARIFICATION_ANNOUNCED',
      entityType: 'Clarification',
      entityId: clarification.id,
      detail: { teamId: body.teamId ?? null, message: body.message.slice(0, 200) },
      ip: clientIp(request),
    });

    realtime.publish({
      type: 'CLARIFICATION_MESSAGE',
      contestId: contest.id,
      clarificationId: clarification.id,
      teamId: body.teamId ?? null,
      fromStaff: true,
      broadcast: !paraUmTime,
      at: now(),
    });

    return reply.code(201).send({ id: clarification.id });
  });
};
