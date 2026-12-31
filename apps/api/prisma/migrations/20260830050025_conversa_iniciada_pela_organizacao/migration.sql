-- A organizacao passa a poder iniciar uma conversa com um time especifico,
-- e nao apenas responder o que o time perguntou.
--
-- As conversas existentes foram todas abertas por times, entao o padrao
-- "false" ja descreve corretamente o que esta no banco.
ALTER TABLE "Clarification"
    ADD COLUMN "openedByStaff" BOOLEAN NOT NULL DEFAULT false;
