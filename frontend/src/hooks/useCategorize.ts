import { useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '../api/client';
import type {
  CategoryName,
  SuggestCategoryRequest,
  SuggestCategoryResponse,
  UpdateCategoryResponse,
} from '../types/api';

export function useSuggestCategory() {
  return useMutation<SuggestCategoryResponse, unknown, SuggestCategoryRequest>({
    mutationFn: (payload) => apiClient.suggestCategory(payload),
  });
}

export function useUpdateWorkEntryCategory() {
  const queryClient = useQueryClient();

  return useMutation<UpdateCategoryResponse, unknown, { id: number; category: CategoryName }>({
    mutationFn: ({ id, category }) => apiClient.updateWorkEntryCategory(id, category),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      void queryClient.invalidateQueries({ queryKey: ['searchWorkEntries'] });
    },
  });
}
