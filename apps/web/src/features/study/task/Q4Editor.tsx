import { DndContext, MouseSensor, pointerWithin, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { GripVertical, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Choice } from '@logina/contracts/study';
import { useStudyText } from '../i18n';
import { applyQ4, type Q4Change } from './q4-actions';

export function Q4Editor({ slots, cards, placements, onEdit, disabled = false }: {
  slots: readonly Choice[];
  cards: readonly Choice[];
  placements: Record<string, string | null>;
  onEdit: (change: Q4Change) => void;
  disabled?: boolean;
}) {
  const uid = useId();
  const studyText = useStudyText();
  const [picked, setPicked] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 4 } }), useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }));
  const labels = new Map(cards.map(({ id, text }) => [id, text]));
  const bank = cards.filter(({ id }) => !Object.values(placements).includes(id));
  const moved = useRef<string | null>(null);
  useEffect(() => {
    if (moved.current) document.getElementById(uid + '-card-' + moved.current)?.focus({ preventScroll: true });
    moved.current = null;
  }, [placements, uid]);
  function move(cardId: string, toSlotId: string | null) {
    setPicked(null);
    if (disabled) return;
    const change = applyQ4(placements, { cardId, toSlotId });
    if (!change) return;
    moved.current = cardId;
    onEdit(change);
    const slot = slots.find(({ id }) => id === toSlotId);
    setAnnouncement(studyText(slot ? 'study.task.cardPlaced' : 'study.task.cardRemoved', {
      card: labels.get(cardId), slot: slot?.text,
    }));
  }
  function navigate(event: KeyboardEvent, index: number) {
    if (event.key === 'Escape') { setPicked(null); return; }
    if (!picked || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const shift = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
    const next = index < 0 ? (shift > 0 ? 0 : slots.length - 1) : (index + shift + slots.length) % slots.length;
    document.getElementById(uid + '-slot-' + next)?.focus();
  }
  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragEnd={({ active, over }) => {
      if (over) move(String(active.id), over.id === uid + '-bank' ? null : String(over.id));
    }}>
      <div className="study-q4" data-empty={!bank.length}>
        <ul className="study-stack">
          {slots.map(({ id, text }, index) => {
            const card = placements[id] ?? null;
            return (
              <li key={id} className="study-slot">
                <strong>{text}</strong>
                <Target id={id} className="study-drop">
                  {card && (
                    <><Card id={card} buttonId={uid + '-card-' + card} text={labels.get(card) ?? ''} picked={false} disabled={disabled} onPick={() => setPicked(card)} onKeyDown={(event) => navigate(event, index)} />
                      <button type="button" className="study-remove" disabled={disabled} aria-label={studyText('study.task.remove', { card: labels.get(card), slot: text })} onClick={() => move(card, null)}><X aria-hidden /></button></>
                  )}
                  {(!card || picked) && (
                    <button type="button" id={uid + '-slot-' + index} aria-label={text} className="study-slot-target" disabled={disabled || !picked}
                      onKeyDown={(event) => navigate(event, index)} onClick={() => { if (picked) move(picked, id); }}>
                      {!card && studyText(picked ? 'study.task.pickSlot' : 'study.task.emptySlot')}
                    </button>
                  )}
                </Target>
              </li>
            );
          })}
        </ul>
        <Target id={uid + '-bank'} className="study-bank">
          <p>{studyText(bank.length ? 'study.task.bank' : 'study.task.emptyBank')}</p>
          {bank.length > 0 && <small>{studyText('study.task.bankHint')}</small>}
          {bank.map(({ id, text }) => <Card key={id} id={id} buttonId={uid + '-card-' + id} text={text} picked={picked === id} disabled={disabled}
            onPick={() => setPicked(picked === id ? null : id)} onKeyDown={(event) => navigate(event, -1)} />)}
        </Target>
      </div>
      <span className="sr-only" role="status">{announcement}</span>
    </DndContext>
  );
}

function Target({ id, className, children }: { id: string; className: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return <div ref={setNodeRef} className={className} data-over={isOver}>{children}</div>;
}

function Card({ id, buttonId, text, picked, disabled, onPick, onKeyDown }: {
  id: string;
  buttonId: string;
  text: string;
  picked: boolean;
  disabled: boolean;
  onPick: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
}) {
  const drag = useDraggable({ id, disabled });
  const transform = drag.transform;
  return (
    <button type="button" id={buttonId} ref={drag.setNodeRef} {...drag.listeners} className="study-pick study-drag-card" aria-pressed={picked} data-picked={picked}
      style={transform ? { transform: 'translate3d(' + transform.x + 'px,' + transform.y + 'px,0)' } : undefined}
      disabled={disabled} onClick={onPick} onKeyDown={onKeyDown}>
      <GripVertical aria-hidden />{text}
    </button>
  );
}
