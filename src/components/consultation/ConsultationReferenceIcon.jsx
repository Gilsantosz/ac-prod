import { AlertCircle, DoorClosed, FileText, Hammer, Layers } from 'lucide-react';
import { getVisualIdentity } from '@/lib/visualIdentity';
import { cn } from '@/lib/utils';

// Reference-page glyphs only; the shared product identity and detail dialogs stay intact.
const referenceIcons = { special: Layers, pending: AlertCircle, review: FileText,
  sorrento: DoorClosed, pivotante: DoorClosed, maranello: DoorClosed, joinery: Hammer };
export default function ConsultationReferenceIcon({ kind, category = 'product', className, iconClassName }) {
  const identity = getVisualIdentity({ kind, category });
  const Icon = referenceIcons[kind] || identity.Icon;
  return <span aria-hidden="true" className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', identity.tone, className)}>
    <Icon className={cn('size-5', iconClassName)} />
  </span>;
}
