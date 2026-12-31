'use client';

import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Shell } from '@/components/Shell';
import { Card, ErrorBox, SuccessBox } from '@/components/ui';

export default function TrocarSenhaPage() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (newPassword !== confirmation) {
      setError('A confirmação não confere com a nova senha.');
      return;
    }
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setDone(true);
      // A troca de senha derruba as sessoes; volta para o login.
      setTimeout(() => {
        window.location.href = '/login';
      }, 2000);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Não consegui trocar a senha.');
    }
  }

  return (
    <Shell allow={['ADMIN', 'JUDGE', 'STAFF', 'SCORE', 'SITE', 'TEAM']}>
      <div className="mx-auto max-w-md">
        <Card title="Trocar senha">
          {done ? (
            <SuccessBox>Senha alterada. Entre novamente com a nova senha.</SuccessBox>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="label" htmlFor="atual">
                  Senha atual
                </label>
                <input
                  id="atual"
                  type="password"
                  className="input"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor="nova">
                  Nova senha (mínimo 8 caracteres)
                </label>
                <input
                  id="nova"
                  type="password"
                  className="input"
                  minLength={8}
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor="confirma">
                  Repita a nova senha
                </label>
                <input
                  id="confirma"
                  type="password"
                  className="input"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  required
                />
              </div>
              {error && <ErrorBox message={error} />}
              <button type="submit" className="btn-primary w-full">
                Trocar senha
              </button>
            </form>
          )}
        </Card>
      </div>
    </Shell>
  );
}
