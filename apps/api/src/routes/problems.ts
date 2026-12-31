import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { problemInputSchema } from '@bocadelobo/shared';
import { prisma } from '../db.js';
import { audit } from '../lib/audit.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import {
  problemFolder,
  removeStoredPath,
  safeFileName,
  statementPath,
  storeFile,
  requireStoredFile,
  streamStoredFile,
  testCaseInputPath,
  testCaseOutputPath,
} from '../lib/storage.js';
import { clientIp } from '../plugins/auth.js';
import { requireContest, resolveContest } from '../services/contest.service.js';
import { invalidateScoreboard } from '../services/scoreboard.service.js';

const idParam = z.object({ id: z.string().uuid() });

export const problemRoutes: FastifyPluginAsync = async (app) => {
  const requireAdmin = app.requireRole('ADMIN');
  const requireOrganizer = app.requireRole('ADMIN', 'JUDGE');

  /**
   * Lista de problemas. Times recebem apenas letra, nome, cor e limites --
   * nunca a contagem de casos de teste nem o checker.
   */
  app.get('/', { onRequest: [app.requireAuth] }, async (request) => {
    const query = z.object({ contestId: z.string().uuid().optional() }).parse(request.query);
    const contest = await resolveContest(query.contestId);
    const user = request.currentUser!;
    const organizer = ['ADMIN', 'JUDGE', 'SITE'].includes(user.role);

    const problems = await prisma.problem.findMany({
      where: { contestId: contest.id, ...(organizer ? {} : { visible: true }) },
      orderBy: [{ order: 'asc' }, { letter: 'asc' }],
      include: organizer ? { _count: { select: { testCases: true, submissions: true } } } : undefined,
    });

    return {
      contestId: contest.id,
      items: problems.map((problem) => ({
        id: problem.id,
        letter: problem.letter,
        name: problem.name,
        colorName: problem.colorName,
        colorHex: problem.colorHex,
        timeLimitMs: problem.timeLimitMs,
        memoryLimitMb: problem.memoryLimitMb,
        hasStatement: Boolean(problem.statementPath),
        ...(organizer
          ? {
              visible: problem.visible,
              order: problem.order,
              outputLimitKb: problem.outputLimitKb,
              comparisonMode: problem.comparisonMode,
              floatAbsoluteTolerance: problem.floatAbsoluteTolerance,
              floatRelativeTolerance: problem.floatRelativeTolerance,
              reportPresentationError: problem.reportPresentationError,
              caseSensitive: problem.caseSensitive,
              hasChecker: Boolean(problem.checkerSource),
              testCaseCount: (problem as { _count?: { testCases: number } })._count?.testCases ?? 0,
              submissionCount:
                (problem as { _count?: { submissions: number } })._count?.submissions ?? 0,
            }
          : {}),
      })),
    };
  });

  app.get('/:id/statement', { onRequest: [app.requireAuth] }, async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const problem = await prisma.problem.findUnique({ where: { id } });
    if (!problem?.statementPath) throw notFound('Enunciado não disponível.');
    if (!problem.visible && request.currentUser!.role === 'TEAM') {
      throw notFound('Enunciado não disponível.');
    }

    await requireStoredFile(problem.statementPath);
    reply.header('Content-Type', 'application/pdf');
    reply.header(
      'Content-Disposition',
      `inline; filename="${(problem.statementFileName ?? 'enunciado.pdf').replace(/"/g, '')}"`,
    );
    return reply.send(streamStoredFile(problem.statementPath));
  });

  app.post('/', { onRequest: [requireAdmin] }, async (request, reply) => {
    const body = problemInputSchema
      .extend({ contestId: z.string().uuid() })
      .parse(request.body);
    await requireContest(body.contestId);

    const { contestId, ...data } = body;
    const problem = await prisma.problem.create({ data: { ...data, contestId } });

    await audit({
      actorId: request.currentUser!.id,
      action: 'PROBLEM_CREATED',
      entityType: 'Problem',
      entityId: problem.id,
      detail: { letter: problem.letter, name: problem.name },
      ip: clientIp(request),
    });

    invalidateScoreboard(contestId);
    return reply.code(201).send(problem);
  });

  app.put('/:id', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const body = problemInputSchema.partial().parse(request.body);
    const before = await prisma.problem.findUnique({ where: { id } });
    if (!before) throw notFound('Problema não encontrado.');

    const problem = await prisma.problem.update({ where: { id }, data: body });

    await audit({
      actorId: request.currentUser!.id,
      action: 'PROBLEM_UPDATED',
      entityType: 'Problem',
      entityId: id,
      detail: {
        letter: problem.letter,
        // Mudanca de limite altera resultado: precisa ficar registrada.
        timeLimitMs: { before: before.timeLimitMs, after: problem.timeLimitMs },
        memoryLimitMb: { before: before.memoryLimitMb, after: problem.memoryLimitMb },
      },
      ip: clientIp(request),
    });

    invalidateScoreboard(problem.contestId);
    return problem;
  });

  app.delete('/:id', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const problem = await prisma.problem.findUnique({
      where: { id },
      include: { _count: { select: { submissions: true } } },
    });
    if (!problem) throw notFound('Problema não encontrado.');
    if (problem._count.submissions > 0) {
      throw badRequest(
        'Já existem submissões para este problema. Desmarque "visível" em vez de apagar.',
      );
    }

    await prisma.problem.delete({ where: { id } });
    await removeStoredPath(problemFolder(id));
    invalidateScoreboard(problem.contestId);
    return { ok: true };
  });

  /** Envio do PDF do enunciado. */
  app.post('/:id/statement', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const problem = await prisma.problem.findUnique({ where: { id } });
    if (!problem) throw notFound('Problema não encontrado.');

    const file = await request.file();
    if (!file) throw badRequest('Envie o PDF do enunciado.');
    const buffer = await file.toBuffer();
    if (buffer.subarray(0, 4).toString('latin1') !== '%PDF') {
      throw badRequest('O enunciado precisa ser um arquivo PDF.');
    }

    const fileName = safeFileName(file.filename, 'enunciado.pdf');
    const stored = await storeFile(statementPath(id, fileName), buffer);
    await prisma.problem.update({
      where: { id },
      data: { statementPath: stored.relativePath, statementFileName: fileName },
    });

    return { ok: true, fileName, bytes: stored.bytes };
  });

  /** Casos de teste: listagem (somente organizacao). */
  app.get('/:id/testcases', { onRequest: [requireOrganizer] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const testCases = await prisma.testCase.findMany({
      where: { problemId: id },
      orderBy: { index: 'asc' },
    });
    return {
      items: testCases.map((test) => ({
        id: test.id,
        index: test.index,
        name: test.name,
        sample: test.sample,
        inputBytes: test.inputBytes,
        expectedBytes: test.expectedBytes,
        inputHash: test.inputHash,
        expectedHash: test.expectedHash,
      })),
    };
  });

  /**
   * Upload de casos de teste em lote.
   *
   * Aceita pares de arquivos com o mesmo nome-base e extensoes .in/.out
   * (ou .sol / .ans), que e como os pacotes de problema costumam vir.
   * Os pares sao ordenados pelo nome, entao "01.in/01.out" mantem a ordem.
   */
  app.post('/:id/testcases', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const problem = await prisma.problem.findUnique({ where: { id } });
    if (!problem) throw notFound('Problema não encontrado.');

    const inputs = new Map<string, Buffer>();
    const outputs = new Map<string, Buffer>();
    let replaceAll = false;
    const sampleNames = new Set<string>();

    for await (const part of request.parts()) {
      if (part.type === 'field') {
        if (part.fieldname === 'replaceAll') replaceAll = String(part.value) === 'true';
        if (part.fieldname === 'samples') {
          for (const name of String(part.value).split(',')) {
            const trimmed = name.trim();
            if (trimmed) sampleNames.add(trimmed);
          }
        }
        continue;
      }

      const name = safeFileName(part.filename, 'teste');
      const buffer = await part.toBuffer();
      const dot = name.lastIndexOf('.');
      const base = dot > 0 ? name.slice(0, dot) : name;
      const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';

      if (['in', 'input', 'dat'].includes(extension)) inputs.set(base, buffer);
      else if (['out', 'ans', 'sol', 'expected'].includes(extension)) outputs.set(base, buffer);
      else throw badRequest(`Arquivo "${name}" não parece entrada (.in) nem saída (.out).`);
    }

    const bases = [...inputs.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (bases.length === 0) throw badRequest('Nenhum caso de teste enviado.');

    const missing = bases.filter((base) => !outputs.has(base));
    if (missing.length > 0) {
      throw badRequest(`Sem saída esperada para: ${missing.slice(0, 10).join(', ')}.`);
    }
    const orphanOutputs = [...outputs.keys()].filter((base) => !inputs.has(base));
    if (orphanOutputs.length > 0) {
      throw badRequest(`Sem entrada para: ${orphanOutputs.slice(0, 10).join(', ')}.`);
    }

    if (replaceAll) {
      await prisma.testCase.deleteMany({ where: { problemId: id } });
      await removeStoredPath(`problems/${id}/tests`);
    }

    const existingMax = await prisma.testCase.findFirst({
      where: { problemId: id },
      orderBy: { index: 'desc' },
      select: { index: true },
    });
    let index = (existingMax?.index ?? -1) + 1;

    const created: Array<{ index: number; name: string }> = [];
    for (const base of bases) {
      const inputBuffer = inputs.get(base)!;
      const outputBuffer = outputs.get(base)!;
      const storedInput = await storeFile(testCaseInputPath(id, index), inputBuffer);
      const storedOutput = await storeFile(testCaseOutputPath(id, index), outputBuffer);

      await prisma.testCase.create({
        data: {
          problemId: id,
          index,
          name: base,
          sample: sampleNames.has(base),
          inputPath: storedInput.relativePath,
          inputHash: storedInput.hash,
          inputBytes: storedInput.bytes,
          expectedPath: storedOutput.relativePath,
          expectedHash: storedOutput.hash,
          expectedBytes: storedOutput.bytes,
        },
      });

      created.push({ index, name: base });
      index += 1;
    }

    await audit({
      actorId: request.currentUser!.id,
      action: 'TESTCASES_UPLOADED',
      entityType: 'Problem',
      entityId: id,
      detail: { count: created.length, replaceAll },
      ip: clientIp(request),
    });

    return { ok: true, created: created.length, replaceAll, testCases: created };
  });

  app.delete('/:id/testcases', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const result = await prisma.testCase.deleteMany({ where: { problemId: id } });
    await removeStoredPath(`problems/${id}/tests`);
    await audit({
      actorId: request.currentUser!.id,
      action: 'TESTCASES_DELETED',
      entityType: 'Problem',
      entityId: id,
      detail: { count: result.count },
      ip: clientIp(request),
    });
    return { ok: true, deleted: result.count };
  });

  /** Download de um caso de teste, para o juiz conferir um recurso. */
  app.get('/testcases/:testId/:kind', { onRequest: [requireOrganizer] }, async (request, reply) => {
    const params = z
      .object({ testId: z.string().uuid(), kind: z.enum(['input', 'expected']) })
      .parse(request.params);
    const test = await prisma.testCase.findUnique({ where: { id: params.testId } });
    if (!test) throw notFound('Caso de teste não encontrado.');

    const path = params.kind === 'input' ? test.inputPath : test.expectedPath;
    await requireStoredFile(path);
    reply.header('Content-Type', 'text/plain; charset=utf-8');
    return reply.send(streamStoredFile(path));
  });

  /** Checker especial (fonte C++ no estilo testlib). */
  app.put('/:id/checker', { onRequest: [requireAdmin] }, async (request) => {
    const { id } = idParam.parse(request.params);
    const body = z
      .object({ source: z.string().max(200000).nullable() })
      .parse(request.body);

    const problem = await prisma.problem.update({
      where: { id },
      data: {
        checkerSource: body.source,
        ...(body.source ? { comparisonMode: 'CUSTOM' as const } : {}),
      },
    });

    if (!body.source && problem.comparisonMode === 'CUSTOM') {
      throw badRequest(
        'O problema está em modo CUSTOM: defina outro modo de comparação antes de remover o checker.',
      );
    }

    await audit({
      actorId: request.currentUser!.id,
      action: 'PROBLEM_CHECKER_UPDATED',
      entityType: 'Problem',
      entityId: id,
      detail: { hasChecker: Boolean(body.source) },
      ip: clientIp(request),
    });

    return { ok: true };
  });

  /** Cores dos baloes de todos os problemas, para o painel do staff. */
  app.get('/colors', { onRequest: [app.requireAuth] }, async (request) => {
    const query = z.object({ contestId: z.string().uuid().optional() }).parse(request.query);
    const contest = await resolveContest(query.contestId);
    if (request.currentUser!.role === 'SCORE') throw forbidden();

    const problems = await prisma.problem.findMany({
      where: { contestId: contest.id, visible: true },
      orderBy: [{ order: 'asc' }, { letter: 'asc' }],
      select: { id: true, letter: true, name: true, colorName: true, colorHex: true },
    });
    return { items: problems };
  });
};
