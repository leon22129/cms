import { useEffect, useId, useLayoutEffect, useRef, useState, type HTMLAttributes } from 'react';
import { MessageSquareText, Pencil } from 'lucide-react';

export function AssetLaptopTile({
  name,
  note,
  editLabel,
  onEdit,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  name: string;
  note: string;
  editLabel: string;
  onEdit: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const noteId = useId();
  const hasNote = Boolean(note?.trim());
  const show = () => {
    clearTimeout(closeTimer.current);
    if (hasNote) setOpen(true);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  useLayoutEffect(() => {
    const panel = bubble.current;
    const anchor = card.current;
    if (!open || !hasNote || !panel || !anchor) return;
    panel.showPopover();
    const bounds = panel.getBoundingClientRect();
    const tile = anchor.getBoundingClientRect();
    const left = Math.max(12, Math.min(tile.left, window.innerWidth - bounds.width - 12));
    const below = tile.bottom + 8;
    const top =
      below + bounds.height <= window.innerHeight - 12 ? below : tile.top - bounds.height - 8;
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.max(12, Math.min(top, window.innerHeight - bounds.height - 12))}px`;
    const dismiss = (event: Event) => {
      // Long notes can scroll without dismissing their own popup.
      if (event.target instanceof Node && panel.contains(event.target)) return;
      setOpen(false);
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.contains(event.target)) setOpen(false);
    };
    const anotherTile = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target.closest('.asset-laptop') : null;
      if (target && target !== anchor) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('pointerover', anotherTile);
    document.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('pointerover', anotherTile);
      document.removeEventListener('keydown', escape);
      if (panel.matches(':popover-open')) panel.hidePopover();
    };
  }, [open, hasNote, note]);

  return (
    <div
      {...props}
      ref={card}
      tabIndex={hasNote ? 0 : undefined}
      aria-describedby={open && hasNote ? noteId : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') show();
      }}
      onPointerLeave={() => {
        if (card.current?.contains(document.activeElement)) return;
        closeTimer.current = setTimeout(() => setOpen(false), 120);
      }}
      onFocus={show}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onClickCapture={(event) => {
        const button = (event.target as HTMLElement).closest('button');
        if (button && !button.hasAttribute('data-note-button')) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false);
      }}
    >
      <div className="asset-laptop-heading">
        <h4>{name}</h4>
        <div className="asset-laptop-actions">
          {hasNote && (
            <button
              type="button"
              className="icon-button asset-note-button"
              data-note-button
              aria-label={`View notes for ${name}`}
              aria-describedby={open ? noteId : undefined}
              onClick={show}
            >
              <MessageSquareText size={14} />
            </button>
          )}
          <button type="button" className="icon-button" aria-label={editLabel} onClick={onEdit}>
            <Pencil size={14} />
          </button>
        </div>
      </div>
      {children}
      {hasNote && open && (
        <div
          ref={bubble}
          id={noteId}
          popover="manual"
          role="tooltip"
          className="asset-note-popover"
          onPointerEnter={show}
          onToggle={(event) => {
            if (!event.currentTarget.matches(':popover-open')) setOpen(false);
          }}
        >
          <strong>Notes</strong>
          <p>{note}</p>
        </div>
      )}
    </div>
  );
}
