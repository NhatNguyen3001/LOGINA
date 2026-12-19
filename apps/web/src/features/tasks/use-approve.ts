import { useMutation, useQueryClient } from '@tanstack/react-query';
import { approveTask, newKey } from '@/lib/api';
import type { ApprovalTask } from './row-state';

/**
 * Approves the given tasks one after another, each as its own approval of exactly the version on screen.
 * One that fails does not stop the rest; its error shows once the others are done.
 */
export function useApproveTasks(lessonId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (tasks: ApprovalTask[]) => {
      const failures: unknown[] = [];
      for (const { slot, draftVersion, previewHash, candidateSetVersion, translation } of tasks) {
        try {
          await approveTask(lessonId, slot, { expectedDraftVersion: draftVersion, previewHash, candidateSetVersion, confirmed: true, ...(translation ? { translationVersion: translation.version } : {}) }, newKey());
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length > 0) throw failures[0];
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['lesson', lessonId] }),
  });
}
