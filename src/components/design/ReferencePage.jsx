import '@/styles/reference-pages.css';
import { cn } from '@/lib/utils';

export function ReferencePage({ children, className, ...props }) {
  return <div className={cn('lf-reference-page', className)} {...props}>{children}</div>;
}

export function ReferencePageHeader({ eyebrow, title, description, subtitle, icon: Icon, actions, filters, children, className }) {
  return <header className={cn('lf-reference-header', className)}>
    <div className="lf-reference-heading">
      {Icon && <span className="lf-reference-heading-icon" aria-hidden="true"><Icon /></span>}
      <div className="min-w-0">{eyebrow && <p className="lf-reference-eyebrow">{eyebrow}</p>}<h1>{title}</h1>{(description || subtitle) && <p className="lf-reference-description">{description || subtitle}</p>}</div>
    </div>
    {(filters || actions) && <div className="lf-reference-header-controls">{filters && <div className="lf-reference-filters">{filters}</div>}{actions && <div className="lf-reference-actions">{actions}</div>}</div>}
    {children && <div className="lf-reference-header-extra">{children}</div>}
  </header>;
}

export function ReferenceMetric({ label, value, unit, caption, icon: Icon, tone = 'blue', children, className, valueProps }) {
  return <section className={cn('lf-reference-metric', className)} data-tone={tone}>
    {Icon && <span className="lf-reference-metric-icon" aria-hidden="true"><Icon /></span>}
    <div className="lf-reference-metric-content"><p className="lf-reference-metric-label">{label}</p><div className="lf-reference-metric-value" {...valueProps}>{value}{unit && <span>{unit}</span>}</div>{caption && <p className="lf-reference-metric-caption">{caption}</p>}{children}</div>
  </section>;
}

export function ReferencePanel({ title, description, subtitle, icon: Icon, actions, children, className, contentClassName, ...props }) {
  return <section className={cn('lf-reference-panel', className)} {...props}>
    {(title || description || actions) && <div className="lf-reference-panel-header"><div className="min-w-0">{title && <h2>{Icon && <Icon aria-hidden="true" />}{title}</h2>}{description && <p>{description}</p>}</div>{actions && <div className="lf-reference-panel-actions">{actions}</div>}</div>}
    <div className={cn('lf-reference-panel-content', contentClassName)}>{children}</div>
  </section>;
}

export function ReferenceToolbar({ children, className, ...props }) {
  return <div className={cn('lf-reference-toolbar', className)} {...props}>{children}</div>;
}
