import { useQuery } from '@tanstack/react-query';
import apiClient from '../api/client';
import type { SearchWorkEntriesResponse } from '../types/api';

export function useSearchWorkEntries(query: string) {
  const trimmed = query.trim();

  return useQuery<SearchWorkEntriesResponse>({
    queryKey: ['searchWorkEntries', trimmed],
    queryFn: () => apiClient.searchWorkEntries(trimmed),
    enabled: trimmed.length > 0,
  });
}
