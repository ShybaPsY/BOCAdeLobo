import type { FastifyPluginAsync } from 'fastify';
import type { RealtimeEvent } from '@bocadelobo/shared';
import { realtime } from '../services/events.js';

/**
 * WebSocket de eventos.
 *
 * O cliente recebe apenas notificacoes ("algo mudou no problema X do time Y")
 * e busca os dados pela API REST. Isso mantem o WebSocket enxuto e evita
 * vazar veredito congelado por um canal paralelo: a autorizacao continua toda
 * nas rotas REST.
 *
 * Times so recebem eventos que dizem respeito a eles ou ao placar; eventos de
 * fila de julgamento sao filtrados por perfil.
 */
const JUDGE_ONLY: ReadonlySet<RealtimeEvent['type']> = new Set([
  'JUDGE_HOST_UPDATED',
  'SUBMISSION_CREATED',
]);

/** O placar muda para todo mundo; o resto so interessa a quem e dono. */
function canTeamSee(event: RealtimeEvent, teamId: string | null): boolean {
  if (event.type === 'SCOREBOARD_UPDATED' || event.type === 'CONTEST_UPDATED') return true;
  if (JUDGE_ONLY.has(event.type)) return false;
  // Aviso geral da organizacao vai para todos os times; conversa privada so
  // chega ao time dono dela.
  if (event.type === 'CLARIFICATION_MESSAGE' && event.broadcast) return true;
  if ('teamId' in event && event.teamId) return event.teamId === teamId;
  return false;
}

export const realtimeRoutes: FastifyPluginAsync = async (app) => {
  app.get('/ws', { websocket: true }, (socket, request) => {
    const user = request.currentUser;

    const privileged =
      !!user && ['ADMIN', 'JUDGE', 'SITE', 'STAFF', 'SCORE'].includes(user.role);

    const unsubscribe = realtime.onEvent((event) => {
      if (socket.readyState !== socket.OPEN) return;

      if (!privileged && !canTeamSee(event, user?.id ?? null)) return;

      try {
        socket.send(JSON.stringify(event));
      } catch {
        // Socket morrendo: o handler de close cuida da limpeza.
      }
    });

    // Ping periodico: mantem a conexao viva atras de proxies e detecta queda.
    const ping = setInterval(() => {
      if (socket.readyState === socket.OPEN) socket.ping();
    }, 25_000);

    socket.on('close', () => {
      clearInterval(ping);
      unsubscribe();
    });
    socket.on('error', () => {
      clearInterval(ping);
      unsubscribe();
    });

    socket.send(JSON.stringify({ type: 'CONNECTED', at: new Date().toISOString() }));
  });
};
