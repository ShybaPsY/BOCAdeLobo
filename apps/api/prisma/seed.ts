import { PrismaClient } from '@prisma/client';
import { DEFAULT_LANGUAGES } from '@bocadelobo/shared';
import { hashPassword } from '../src/lib/password.js';

/**
 * Popula o banco com o minimo para o sistema subir usavel:
 *  - as cinco linguagens da Maratona;
 *  - um usuario administrador;
 *  - uma competicao de treino desativada, para o admin editar.
 *
 * Roda de forma idempotente: pode ser executado de novo sem duplicar nada.
 */
const prisma = new PrismaClient();

async function main(): Promise<void> {
  for (const language of DEFAULT_LANGUAGES) {
    await prisma.language.upsert({
      where: { code: language.code },
      create: {
        code: language.code,
        name: language.name,
        extensions: language.extensions,
        sourceFileName: language.sourceFileName,
        compileCommand: language.compileCommand,
        runCommand: language.runCommand,
        compileTimeLimitSeconds: language.compileTimeLimitSeconds,
        timeLimitMultiplier: language.timeLimitMultiplier,
        memoryOverheadMb: language.memoryOverheadMb,
        applyAddressSpaceLimit: language.applyAddressSpaceLimit,
        mainClassDetection: language.mainClassDetection,
        enabled: language.enabled,
        order: language.order,
      },
      // Nao sobrescreve ajustes feitos pelo admin: so garante que existe.
      update: {},
    });
  }

  const adminUsername = process.env.ADMIN_USERNAME ?? 'admin';
  const adminPassword = process.env.ADMIN_PASSWORD;

  const existingAdmin = await prisma.user.findUnique({ where: { username: adminUsername } });
  if (!existingAdmin) {
    if (!adminPassword) throw new Error('Defina ADMIN_PASSWORD antes de criar o administrador.');
    await prisma.user.create({
      data: {
        username: adminUsername,
        passwordHash: await hashPassword(adminPassword),
        role: 'ADMIN',
        fullName: 'Administrador',
        // Forca a troca no primeiro acesso: a senha inicial fica escrita no .env.
        mustChangePassword: true,
      },
    });
    console.log(`Administrador criado: ${adminUsername} (senha: a do ADMIN_PASSWORD).`);
    console.log('TROQUE ESTA SENHA NO PRIMEIRO ACESSO.');
  }

  const contestCount = await prisma.contest.count();
  if (contestCount === 0) {
    const startsAt = new Date();
    startsAt.setMinutes(0, 0, 0);
    startsAt.setHours(startsAt.getHours() + 1);

    await prisma.contest.create({
      data: {
        name: 'Competição de treino',
        startsAt,
        durationSeconds: 5 * 3600,
        freezeDurationSeconds: 3600,
        penaltyMinutesPerWrongAnswer: 20,
        judgingMode: 'REVIEW',
        active: false,
      },
    });
    console.log('Competição de treino criada (desativada).');
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
