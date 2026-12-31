-- Desligamento limpo do autojudge.
--
-- Sem isso o painel nao sabia diferenciar a maquina que caiu da que foi
-- parada de proposito: as duas ficavam vermelhas como "sem resposta". E como
-- o nome do host em container e o id do container, cada `docker compose up`
-- criava uma linha nova e a antiga ficava para sempre.
--
-- Com stoppedAt o autojudge devolve a vaga ao sair, e o proximo a subir pega
-- o mesmo nome (autojudge-01, autojudge-02, ...) em vez de criar outra linha.
ALTER TABLE "JudgeHost" ADD COLUMN "stoppedAt" TIMESTAMP(3);
