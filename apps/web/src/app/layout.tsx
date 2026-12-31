import type { Metadata, Viewport } from 'next';
// Fontes embarcadas no pacote, servidas pelo proprio sistema: o servidor da
// competicao pode estar sem internet, entao nada de CDN.
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './globals.css';
import { AvisosProvider } from '@/components/Avisos';
import { NotificacoesProvider } from '@/lib/notificacoes';
import { SessionProvider } from '@/lib/session';

export const metadata: Metadata = {
  title: 'BOCAdeLobo',
  description: 'Sistema de juiz para competições de programação no formato ICPC',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#12100e',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <AvisosProvider>
          {/* A central fica DENTRO da sessao: e o papel da pessoa que decide
              quais eventos interessam a ela. */}
          <SessionProvider>
            <NotificacoesProvider>{children}</NotificacoesProvider>
          </SessionProvider>
        </AvisosProvider>
      </body>
    </html>
  );
}
