import { useState, type ReactNode } from 'react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { cn } from '@/lib/utils';

interface FoldProps {
  title: ReactNode;
  /** A few quiet words at the right of the title, so a closed fold still says what is inside. */
  hint?: ReactNode;
  startOpen?: boolean;
  /** Set both to open and close it from outside. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** `line` is a link-like title with no box, for an extra inside a card. */
  look?: 'box' | 'line';
  heading?: 'h2' | 'h3';
  children: ReactNode;
}

/** One section that starts folded. */
export function Fold({ title, hint, startOpen = false, open, onOpenChange, look = 'box', heading = 'h2', children }: FoldProps) {
  const [own, setOwn] = useState(startOpen);
  const isOpen = open ?? own;
  const change = (value: string) => {
    setOwn(value !== '');
    onOpenChange?.(value !== '');
  };
  const line = look === 'line';
  return (
    <Accordion type="single" collapsible value={isOpen ? 'fold' : ''} onValueChange={change} className={line ? 'fold-line' : undefined}>
      <AccordionItem value="fold" className={line ? 'border-0 bg-transparent' : undefined}>
        <AccordionTrigger heading={heading} className={cn(line && 'flex-initial justify-start gap-1.5 px-0 py-1 text-sm text-accent-ink hover:bg-transparent hover:underline')}>
          {hint ? (
            <span className="fold-title">
              <span>{title}</span>
              <span className="fold-hint">{hint}</span>
            </span>
          ) : title}
        </AccordionTrigger>
        <AccordionContent className={cn('gap-3.5', line && 'px-0 pb-1')}>{children}</AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
