/**
 * Eventos em tempo real publicados pela API no WebSocket.
 * O frontend usa isso para atualizar placar, fila do juiz e painel de baloes
 * sem polling.
 */
export type RealtimeEvent =
  | { type: 'SCOREBOARD_UPDATED'; contestId: string; at: string }
  | {
      type: 'SUBMISSION_CREATED';
      contestId: string;
      submissionId: string;
      teamId: string;
      problemId: string;
      at: string;
    }
  | {
      type: 'SUBMISSION_UPDATED';
      contestId: string;
      submissionId: string;
      teamId: string;
      problemId: string;
      verdict: string;
      released: boolean;
      at: string;
    }
  | {
      type: 'BALLOON_CREATED';
      contestId: string;
      balloonId: string;
      teamId: string;
      problemId: string;
      firstToSolve: boolean;
      at: string;
    }
  | { type: 'BALLOON_UPDATED'; contestId: string; balloonId: string; status: string; at: string }
  | {
      /** Mensagem nova numa conversa de duvidas, de qualquer um dos lados. */
      type: 'CLARIFICATION_MESSAGE';
      contestId: string;
      clarificationId: string;
      /** Time dono da conversa; nulo em aviso geral sem pergunta previa. */
      teamId: string | null;
      /** Quem escreveu: organizacao (true) ou time (false). */
      fromStaff: boolean;
      /** A conversa e um aviso para todos os times. */
      broadcast: boolean;
      at: string;
    }
  | { type: 'PRINT_JOB_CREATED'; contestId: string; printJobId: string; teamId: string; at: string }
  | { type: 'PRINT_JOB_UPDATED'; contestId: string; printJobId: string; status: string; at: string }
  | { type: 'CONTEST_UPDATED'; contestId: string; at: string }
  | { type: 'JUDGE_HOST_UPDATED'; hostname: string; at: string };

export type RealtimeEventType = RealtimeEvent['type'];

/** Canal Postgres usado no LISTEN/NOTIFY. */
export const REALTIME_CHANNEL = 'bocadelobo_events';
