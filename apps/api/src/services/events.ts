import { EventEmitter } from 'node:events';
import { Client } from 'pg';
import { REALTIME_CHANNEL, type RealtimeEvent } from '@bocadelobo/shared';
import { env } from '../env.js';

/**
 * Barramento de eventos em tempo real.
 *
 * Usa LISTEN/NOTIFY do proprio PostgreSQL em vez de Redis: uma peca a menos
 * rodando no dia da prova, e o banco ja e obrigatorio. Eventos publicados por
 * qualquer processo da API chegam a todos os WebSockets conectados.
 *
 * Se a conexao de escuta cair, ela e refeita com backoff; enquanto isso os
 * eventos locais continuam funcionando (a API costuma rodar em processo unico).
 */
class RealtimeBus extends EventEmitter {
  private listener: Client | null = null;
  private notifier: Client | null = null;
  private reconnectDelayMs = 1000;
  private closing = false;

  constructor() {
    super();
    this.setMaxListeners(0);
  }

  async start(): Promise<void> {
    this.closing = false;
    await this.connectNotifier();
    await this.connectListener();
  }

  private async connectNotifier(): Promise<void> {
    const client = new Client({ connectionString: env.DATABASE_URL });
    client.on('error', (error) => {
      console.error('[realtime] conexão de publicação falhou:', error.message);
      this.notifier = null;
      if (!this.closing) setTimeout(() => void this.connectNotifier(), 2000);
    });
    try {
      await client.connect();
      this.notifier = client;
    } catch (error) {
      console.error('[realtime] não foi possível abrir a conexão de publicação:', error);
      if (!this.closing) setTimeout(() => void this.connectNotifier(), 2000);
    }
  }

  private async connectListener(): Promise<void> {
    if (this.closing) return;
    const client = new Client({ connectionString: env.DATABASE_URL });

    client.on('notification', (message) => {
      if (message.channel !== REALTIME_CHANNEL || !message.payload) return;
      try {
        const event = JSON.parse(message.payload) as RealtimeEvent & { __origin?: string };
        // Evita processar duas vezes o que este processo mesmo publicou.
        if (event.__origin === PROCESS_ID) return;
        super.emit('event', event);
      } catch {
        // Payload invalido: ignora em vez de derrubar a escuta.
      }
    });

    client.on('error', (error) => {
      console.error('[realtime] conexão de escuta falhou:', error.message);
      this.listener = null;
      this.scheduleReconnect();
    });

    client.on('end', () => {
      if (this.listener === client) {
        this.listener = null;
        this.scheduleReconnect();
      }
    });

    try {
      await client.connect();
      await client.query(`LISTEN ${REALTIME_CHANNEL}`);
      this.listener = client;
      this.reconnectDelayMs = 1000;
    } catch (error) {
      console.error('[realtime] não foi possível escutar eventos:', error);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.closing) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, 30000);
    setTimeout(() => void this.connectListener(), delay);
  }

  /** Publica um evento localmente e para os demais processos da API. */
  publish(event: RealtimeEvent): void {
    super.emit('event', event);
    const payload = JSON.stringify({ ...event, __origin: PROCESS_ID });
    // NOTIFY tem limite de 8000 bytes; nossos eventos sao pequenos por design.
    if (payload.length > 7000) {
      console.warn('[realtime] evento grande demais para NOTIFY, ficou apenas local');
      return;
    }
    this.notifier
      ?.query('SELECT pg_notify($1, $2)', [REALTIME_CHANNEL, payload])
      .catch((error: Error) => console.error('[realtime] falha ao publicar:', error.message));
  }

  onEvent(handler: (event: RealtimeEvent) => void): () => void {
    super.on('event', handler);
    return () => super.off('event', handler);
  }

  async stop(): Promise<void> {
    this.closing = true;
    await Promise.allSettled([this.listener?.end(), this.notifier?.end()]);
    this.listener = null;
    this.notifier = null;
  }
}

const PROCESS_ID = `${process.pid}-${Math.random().toString(36).slice(2, 10)}`;

export const realtime = new RealtimeBus();
export const now = () => new Date().toISOString();
