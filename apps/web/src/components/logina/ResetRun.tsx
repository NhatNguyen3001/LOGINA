import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';
import { newKey, resetAttempt } from '@/lib/api';

/** Asks first, since a reset drops the answers; a full load then drops the page's task state. Opened from the student menu. */
export function ResetRun({ attemptId, open, onOpenChange, onClosed }: { attemptId: string; open: boolean; onOpenChange: (open: boolean) => void; onClosed?: () => void }) {
  const { t } = useTranslation();
  const reset = useMutation({
    mutationFn: () => resetAttempt(attemptId, newKey()),
    onSuccess: () => window.location.assign(`/s/attempts/${attemptId}/Q1`),
  });

  return (
    <AlertDialog open={open} onOpenChange={(next) => !reset.isPending && onOpenChange(next)}>
      <AlertDialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          if (!onClosed) return;
          event.preventDefault();
          onClosed();
        }}
      >
        <AlertDialogTitle>{t('student.shell.resetTitle')}</AlertDialogTitle>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={reset.isPending}>{t('student.shell.resetCancel')}</AlertDialogCancel>
          <button type="button" className={buttonVariants()} aria-busy={reset.isPending} disabled={reset.isPending} onClick={() => reset.mutate()}>{t('student.shell.resetConfirm')}</button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
