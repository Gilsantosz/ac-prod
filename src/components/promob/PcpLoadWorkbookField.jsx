import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { parsePcpLoadWorkbook } from '@/lib/pcpLoadWorkbook';

export default function PcpLoadWorkbookField({ value, onChange, disabled, onReadingChange, children }) {
  const picker = useRef(null);
  const request = useRef(0);
  useEffect(() => () => { request.current += 1; }, []);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');

  async function select(file) {
    if (!file) return;
    const turn = ++request.current;
    setError('');
    setReading(true);
    onReadingChange?.(true);
    try {
      const rows = await parsePcpLoadWorkbook(file);
      if (request.current === turn) onChange({ name: file.name, rows });
    } catch (failure) {
      if (request.current === turn) {
        onChange(null);
        setError(failure.message || 'Não foi possível ler a planilha de carga.');
      }
    } finally {
      if (request.current === turn) {
        setReading(false);
        onReadingChange?.(false);
      }
    }
  }

  return <div className="space-y-3">
    <input ref={picker} type="file" accept=".xlsm,.xlsx" className="hidden" aria-label="Planilha de carga"
      onChange={event => { const file = event.target.files[0]; event.target.value = ''; void select(file); }} />
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" disabled={disabled || reading} onClick={() => picker.current?.click()}>
        <FileSpreadsheet className="mr-2 size-4" />{reading ? 'Lendo planilha…' : 'Selecionar planilha de carga'}
      </Button>
      {value && <Button type="button" size="sm" variant="outline" disabled={disabled || reading}
        onClick={() => { setError(''); onChange(null); }}>Remover planilha</Button>}
    </div>
    {value && <p className="break-words text-sm">{value.name} · {value.rows.length} pedido(s) na planilha</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {children}
  </div>;
}
