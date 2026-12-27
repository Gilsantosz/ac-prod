import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useReportContacts } from '@/hooks/useReportContacts';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramReportAction } from '@/lib/telegramReports';
import ReportExternalContactForm from './ReportExternalContactForm';

export default function WhatsAppContactDialog({ open, onOpenChange, onSaved }) {
  const { user } = useAuth();
  const context = getWorkspaceContext();
  const state = useReportContacts({ enabled: open });
  const scope = `${context?.id}:${context?.generation}:${user?.id}:${user?.permission_version}`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const savedContact = useRef(null);
  const current = useRef({ open, scope, mounted: true });
  current.current.open = open;
  current.current.scope = scope;

  useEffect(() => {
    current.current.mounted = true;
    return () => { current.current.mounted = false; };
  }, []);

  useEffect(() => {
    if (open) {
      setError('');
      savedContact.current = null;
    }
  }, [open, scope]);

  function changeOpen(nextOpen) {
    if (!pending.current) onOpenChange(nextOpen);
  }

  async function saveContact(body, afterSave) {
    if (pending.current) return;
    const captured = getWorkspaceContext();
    if (!open || !captured?.id || !user?.id) {
      setError('Selecione um setor antes de cadastrar o contato.');
      return;
    }
    const capturedScope = scope;
    const stillCurrent = () => current.current.mounted && current.current.open
      && current.current.scope === capturedScope
      && getWorkspaceContext()?.generation === captured.generation;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      // If the save succeeds but refreshing the list fails, another attempt
      // updates that confirmed contact instead of creating a second record.
      const result = await telegramReportAction({
        ...body,
        action: 'save_external_contact',
        contactId: body.contactId || savedContact.current?.id,
      });
      if (!stillCurrent()) throw workspaceError();
      if (!result?.contact?.id) throw new Error('O sistema não confirmou o cadastro do contato.');
      savedContact.current = result.contact;
      const refreshed = await state.refetch({ throwOnError: true });
      if (!stillCurrent()) throw workspaceError();
      if (refreshed.error) throw refreshed.error;
      await afterSave?.(result);
      if (!stillCurrent()) throw workspaceError();
      await onSaved?.(result.contact);
      if (stillCurrent()) onOpenChange(false);
    } catch (cause) {
      if (stillCurrent()) {
        setError(savedContact.current
          ? `O contato foi salvo, mas não foi possível atualizar a seleção. Tente novamente. ${cause.message || ''}`.trim()
          : cause.message || 'Não foi possível salvar o contato. Tente novamente.');
      }
    } finally {
      pending.current = false;
      if (current.current.mounted) setBusy(false);
    }
  }

  return <Dialog open={open} onOpenChange={changeOpen}>
    {open && <DialogContent
      className="leoflow-design-dialog w-[calc(100vw-2rem)] min-w-0 max-w-2xl"
      aria-busy={busy}
      onEscapeKeyDown={event => { if (pending.current) event.preventDefault(); }}
      onInteractOutside={event => { if (pending.current) event.preventDefault(); }}
    >
      <DialogHeader>
        <DialogTitle>Adicionar contato do WhatsApp</DialogTitle>
        <DialogDescription>Cadastre o celular com DDD e escolha as células permitidas. O contato ficará selecionado para você conferir o relatório.</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
      {!state.data && state.isPending && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Carregando contatos do setor…</p>}
      {state.error && !state.data && <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive">{state.error.message || 'Não foi possível consultar os contatos deste setor.'}</p>
        <Button type="button" variant="outline" disabled={busy || state.isFetching} onClick={() => state.refetch()}>Tentar novamente</Button>
      </div>}
      {state.data && <ReportExternalContactForm
        key={scope}
        data={state.data}
        action={saveContact}
        busy={busy}
        closeAfterSave
        saveLabel={busy ? 'Salvando contato…' : 'Salvar e selecionar contato'}
        onCancel={() => changeOpen(false)}
      />}
    </DialogContent>}
  </Dialog>;
}
