-- Esclarecimentos viram CONVERSA em vez de pergunta unica.
--
-- Uma duvida de enunciado raramente se resolve numa unica troca: o professor
-- precisa entender o que o time entendeu errado antes de responder. Esta
-- migracao preserva as conversas existentes, transformando a pergunta e a
-- resposta antigas nas duas primeiras mensagens da conversa.

CREATE TYPE "ClarificationStatus" AS ENUM ('OPEN', 'ANSWERED', 'CLOSED');

CREATE TABLE "ClarificationMessage" (
    "id" TEXT NOT NULL,
    "clarificationId" TEXT NOT NULL,
    "authorId" TEXT,
    "fromStaff" BOOLEAN NOT NULL,
    "body" TEXT NOT NULL,
    "contestSeconds" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClarificationMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClarificationMessage_clarificationId_createdAt_idx"
    ON "ClarificationMessage"("clarificationId", "createdAt");

ALTER TABLE "ClarificationMessage"
    ADD CONSTRAINT "ClarificationMessage_clarificationId_fkey"
    FOREIGN KEY ("clarificationId") REFERENCES "Clarification"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClarificationMessage"
    ADD CONSTRAINT "ClarificationMessage_authorId_fkey"
    FOREIGN KEY ("authorId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- Colunas novas com valor provisorio, para poder preencher a partir das antigas.
ALTER TABLE "Clarification"
    ADD COLUMN "status" "ClarificationStatus" NOT NULL DEFAULT 'OPEN',
    ADD COLUMN "subject" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "unreadForTeam" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "unreadForStaff" BOOLEAN NOT NULL DEFAULT true;

-- A pergunta antiga vira o assunto da conversa e a primeira mensagem.
UPDATE "Clarification" SET
    "subject" = "question",
    "createdAt" = "questionAt",
    "lastMessageAt" = COALESCE("answeredAt", "questionAt"),
    "status" = CASE WHEN "answer" IS NOT NULL THEN 'ANSWERED'::"ClarificationStatus"
                    ELSE 'OPEN'::"ClarificationStatus" END,
    "unreadForTeam" = ("answer" IS NOT NULL AND "readByTeam" = false),
    "unreadForStaff" = ("answer" IS NULL);

INSERT INTO "ClarificationMessage" ("id", "clarificationId", "authorId", "fromStaff", "body", "contestSeconds", "createdAt")
SELECT gen_random_uuid()::text, "id", "authorId", false, "question", "contestSeconds", "questionAt"
FROM "Clarification"
WHERE "authorId" IS NOT NULL;

-- A resposta antiga vira a segunda mensagem.
INSERT INTO "ClarificationMessage" ("id", "clarificationId", "authorId", "fromStaff", "body", "contestSeconds", "createdAt")
SELECT gen_random_uuid()::text, "id", "answeredById", true, "answer", "contestSeconds",
       COALESCE("answeredAt", "questionAt")
FROM "Clarification"
WHERE "answer" IS NOT NULL;

-- Aviso geral sem pergunta previa: a unica mensagem e a da organizacao.
UPDATE "Clarification"
SET "subject" = COALESCE(NULLIF("subject", ''), 'Aviso da organizacao'),
    "status" = 'ANSWERED'
WHERE "authorId" IS NULL;

ALTER TABLE "Clarification" ALTER COLUMN "subject" DROP DEFAULT;

-- Fora as colunas antigas, ja migradas para as mensagens.
DROP INDEX IF EXISTS "Clarification_contestId_questionAt_idx";
DROP INDEX IF EXISTS "Clarification_contestId_answeredAt_idx";

ALTER TABLE "Clarification"
    DROP COLUMN "question",
    DROP COLUMN "questionAt",
    DROP COLUMN "answer",
    DROP COLUMN "answeredAt",
    DROP COLUMN "readByTeam";

CREATE INDEX "Clarification_contestId_lastMessageAt_idx"
    ON "Clarification"("contestId", "lastMessageAt");
CREATE INDEX "Clarification_contestId_status_idx"
    ON "Clarification"("contestId", "status");
