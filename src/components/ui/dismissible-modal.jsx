import * as DialogPrimitive from '@radix-ui/react-dialog';

/** Preserve a custom modal's existing overlay/card layout while delegating
 * focus, nested portals, outside clicks and Escape to the shared dialog stack. */
export function DismissibleModal({ children, className, onClose, busy = false }) {
  const preventWhileBusy = event => { if (busy) event.preventDefault(); };
  return <DialogPrimitive.Root open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogPrimitive.Overlay className={className} data-ui-layer="modal">
      <DialogPrimitive.Content asChild aria-describedby={undefined}
        data-ui-layer="modal"
        onPointerDownOutside={preventWhileBusy}
        onEscapeKeyDown={preventWhileBusy}>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Overlay>
  </DialogPrimitive.Root>;
}

export const DismissibleModalTitle = DialogPrimitive.Title;
