import { cn } from '@/lib/utils';
import { getVisualIdentity } from '@/lib/visualIdentity';

export default function VisualIcon({ name, kind, category, className, iconClassName }) {
  const { Icon, tone } = getVisualIdentity({ name, kind, category });
  return <span aria-hidden="true" className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', tone, className)}>
    <Icon className={cn('size-5', iconClassName)} />
  </span>;
}
