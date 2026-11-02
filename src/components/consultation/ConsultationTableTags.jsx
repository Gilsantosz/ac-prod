import { Badge } from '@/components/ui/badge';
import { CATEGORY_LABELS } from '@/lib/orderConsultationModel.mjs';
import ConsultationReferenceIcon from './ConsultationReferenceIcon';

/** The same decorated tags as the detail view, with reference-page color attributes. */
export default function ConsultationTableTags({ piece }) {
  return <div className="block1-table-tags flex flex-wrap gap-1.5">
    {piece.classification.categories.map(tag => <Badge key={tag} data-category={tag} variant="outline" className="gap-1 text-[10px]"><ConsultationReferenceIcon kind={tag} className="size-5 rounded-md" iconClassName="size-3" />{CATEGORY_LABELS[tag] || tag}</Badge>)}
    {piece.classification.packaging && <Badge data-packaging={piece.classification.packaging.code} variant="outline" className="max-w-full items-start gap-1 whitespace-normal text-[10px]"><ConsultationReferenceIcon kind={piece.classification.packaging.code} className="size-5 rounded-md" iconClassName="size-3" /><span className="min-w-0">{piece.classification.packaging.label}</span></Badge>}
    {piece.needs_review && <Badge data-category="review" variant="outline" className="text-[10px]">A revisar</Badge>}
    {piece.is_rework && <Badge data-category="rework" variant="outline" className="text-[10px]">Retrabalho</Badge>}
    {!piece.classification.categories.length && !piece.needs_review && <span className="text-xs text-muted-foreground">Sem destaque especial</span>}
  </div>;
}
