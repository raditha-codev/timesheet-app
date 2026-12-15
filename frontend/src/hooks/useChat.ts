import { useMutation } from '@tanstack/react-query';
import apiClient from '../api/client';
import type { ChatResponse } from '../types/api';

export function useChatMutation() {
  return useMutation<ChatResponse, unknown, string>({
    mutationFn: (message) => apiClient.sendChatMessage(message),
  });
}
