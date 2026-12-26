import { useRef, useState } from 'react';
import type { Q5Segment } from '@logina/contracts/study';

type TextProps = {
  segments: readonly Q5Segment[];
  initial: Record<string, string>;
  maxChars: number;
  onEdit: (id: string, value: string) => void;
  onBlur?: (id: string) => void;
  onComposition?: (id: string, composing: boolean) => void;
};

export function Q5Editor({ segments, initial, maxChars, onEdit, onBlur, onComposition }: TextProps) {
  return (
    <div className="study-blanks">
      {segments.map((part, index) => part.type === 'TEXT' ? <span key={index}>{part.text}</span> : (
        <Blank key={part.id} id={part.id} label={part.label} initial={initial[part.id] ?? ''} maxChars={maxChars}
          onEdit={onEdit} onBlur={onBlur} onComposition={onComposition}
        />
      ))}
    </div>
  );
}

function Blank({ id, label, initial, maxChars, onEdit, onBlur, onComposition }: Pick<TextProps, 'maxChars' | 'onEdit' | 'onBlur' | 'onComposition'> & { id: string; label: string; initial: string }) {
  const [text, setText] = useState(initial);
  const last = useRef(initial);
  const composing = useRef(false);
  function commit(value: string) {
    const clipped = value.slice(0, maxChars);
    setText(clipped);
    if (last.current !== clipped) {
      last.current = clipped;
      onEdit(id, clipped);
    }
  }
  return (
    <input aria-label={label} maxLength={maxChars} value={text} onCompositionStart={() => {
      composing.current = true;
      onComposition?.(id, true);
    }} onChange={(event) => {
      if (composing.current) setText(event.target.value);
      else commit(event.target.value);
    }} onCompositionEnd={(event) => {
      composing.current = false;
      commit(event.currentTarget.value);
      onComposition?.(id, false);
    }} onBlur={() => onBlur?.(id)} />
  );
}
