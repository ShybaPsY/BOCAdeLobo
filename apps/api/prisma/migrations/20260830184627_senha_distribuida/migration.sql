-- Senha distribuida pela organizacao, para o administrador poder consultar.
--
-- O hash e scrypt e nao da para reverter, mas a organizacao precisa atender o
-- time que perdeu o envelope no meio da prova. Como e ela quem define essa
-- senha, guardar o que ela mesma entregou nao revela nada novo. O campo e
-- apagado quando o time troca a propria senha.
ALTER TABLE "User" ADD COLUMN "distributedPassword" TEXT;
