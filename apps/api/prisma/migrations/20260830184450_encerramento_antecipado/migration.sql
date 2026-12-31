-- Encerramento antecipado da competicao.
--
-- Instante proprio em vez de encurtar a duracao: a duracao entra no filtro do
-- placar, entao mexer nela descartaria submissoes ja feitas e mudaria o
-- resultado depois da prova.
ALTER TABLE "Contest" ADD COLUMN "finishedAt" TIMESTAMP(3);
