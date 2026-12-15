export interface User {
  email: string;
  createdAt: string;
}

export interface Client {
  id: number;
  name: string;
  description: string | null;
  department: string | null;
  email: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkEntry {
  id: number;
  client_id: number;
  hours: number;
  description: string | null;
  date: string;
  category?: string | null;
  summary?: string | null;
  created_at: string;
  updated_at: string;
  client_name?: string;
}

export interface CategorizeWorkEntryResponse {
  workEntry: WorkEntry;
  category: string;
  summary: string | null;
  source: 'llm' | 'fallback';
  keptExisting: boolean;
}

export interface WorkEntryWithClient extends WorkEntry {
  client_name: string;
}

export type ProjectStatus = 'active' | 'completed' | 'on-hold';

export interface Project {
  id: number;
  name: string;
  description: string | null;
  client_id: number;
  client_name: string;
  start_date: string;
  status: ProjectStatus;
  created_at: string;
  updated_at: string;
}

export interface CreateProjectRequest {
  name: string;
  description?: string;
  clientId: number;
  startDate: string;
  status?: ProjectStatus;
}

export type UpdateProjectRequest = Partial<CreateProjectRequest>;

export interface ClientReport {
  client: Client;
  workEntries: WorkEntry[];
  totalHours: number;
  entryCount: number;
}

export interface CreateClientRequest {
  name: string;
  description?: string;
  department?: string;
  email?: string;
}

export interface UpdateClientRequest {
  name?: string;
  description?: string;
  department?: string;
  email?: string;
}

export interface CreateWorkEntryRequest {
  clientId: number;
  hours: number;
  description?: string;
  date: string;
}

export interface UpdateWorkEntryRequest {
  clientId?: number;
  hours?: number;
  description?: string;
  date?: string;
}

export interface LoginRequest {
  email: string;
}

export interface LoginResponse {
  message: string;
  user: User;
}

export interface ApiResponse<T> {
  data?: T;
  error?: string;
  message?: string;
}

export type CategoryName =
  | 'Development'
  | 'Meeting'
  | 'Admin'
  | 'Support'
  | 'Research'
  | 'Other';

export const CATEGORY_TAXONOMY: readonly CategoryName[] = [
  'Development',
  'Meeting',
  'Admin',
  'Support',
  'Research',
  'Other',
];

export interface SearchWorkEntry extends WorkEntry {
  client_name: string;
  rank: number;
}

export interface SearchWorkEntriesResponse {
  query: string;
  results: SearchWorkEntry[];
}

export interface SuggestCategoryRequest {
  description?: string;
  entry_id?: number;
}

export interface SuggestCategoryResponse {
  category: CategoryName;
  confidence: number;
  source: 'rules' | 'classifier';
  entry_id?: number;
}

export interface UpdateCategoryResponse {
  message: string;
  workEntry: WorkEntry;
}

export interface ChatToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatToolResult {
  tool: string;
  args: Record<string, unknown>;
  data: Record<string, unknown>;
  columns: string[];
  rows: Array<Record<string, string | number | null>>;
}

export interface ChatRequest {
  message: string;
}

export interface ChatResponse {
  answer: string;
  toolCalls: ChatToolCall[];
  results: ChatToolResult[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  results?: ChatToolResult[];
}
