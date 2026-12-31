import { Button } from '@/components/ui/button';

/** Ação só com ícone: o nome aparece ao passar o mouse e é lido pelo leitor de tela. */
export default function IconAction({ label, destructive = false, ...props }) {
  return <Button type="button" variant="ghost" size="icon" aria-label={label} title={label} className="cl-icon-action" data-destructive={destructive} {...props} />;
}
