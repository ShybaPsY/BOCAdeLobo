-- Pausa da competicao: alarme de incendio, queda de energia, rede caindo.
-- Enquanto pausada o cronometro para para todo mundo e nao se aceita
-- submissao. As competicoes existentes nunca foram pausadas, entao os
-- valores padrao ja descrevem o que esta no banco.
ALTER TABLE "Contest"
    ADD COLUMN "pausedAt" TIMESTAMP(3),
    ADD COLUMN "pausedSeconds" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "ContestPause" (
    "id" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "startedById" TEXT,
    CONSTRAINT "ContestPause_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ContestPause_contestId_startedAt_idx" ON "ContestPause"("contestId", "startedAt");

ALTER TABLE "ContestPause"
    ADD CONSTRAINT "ContestPause_contestId_fkey" FOREIGN KEY ("contestId")
    REFERENCES "Contest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContestPause"
    ADD CONSTRAINT "ContestPause_startedById_fkey" FOREIGN KEY ("startedById")
    REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
