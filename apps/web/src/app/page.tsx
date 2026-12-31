'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { homeForRole, useSession } from '@/lib/session';

/**
 * Encaminha cada perfil para a sua tela inicial. Quem nao esta autenticado vai
 * para o login, nao para o placar -- o placar continua a um clique de la.
 */
export default function Home() {
  const { user, loading } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (user) router.replace(homeForRole(user.role));
    else router.replace('/login');
  }, [user, loading, router]);

  return (
    <div className="flex min-h-screen items-center justify-center text-base-400">Carregando...</div>
  );
}
