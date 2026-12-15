import axios, { type AxiosInstance, type AxiosResponse } from 'axios';
import type {
  CategorizeWorkEntryResponse,
  CategoryName,
  ChatResponse,
  CreateProjectRequest,
  Project,
  SearchWorkEntriesResponse,
  SuggestCategoryRequest,
  SuggestCategoryResponse,
  UpdateCategoryResponse,
  UpdateProjectRequest,
} from '../types/api';

// Use empty string to make requests relative to the current origin
// Vite proxy will forward /api requests to the backend
const API_BASE_URL = '';
const CATEGORIZE_TIMEOUT_MS = 30_000;

class ApiClient {
  private client: AxiosInstance;

  constructor() {
    this.client = axios.create({
      baseURL: API_BASE_URL,
      timeout: 10000,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // Request interceptor to add email header
    this.client.interceptors.request.use(
      (config) => {
        const userEmail = localStorage.getItem('userEmail');
        if (userEmail) {
          config.headers['x-user-email'] = userEmail;
        }
        return config;
      },
      (error) => {
        return Promise.reject(error);
      }
    );

    // Response interceptor for error handling
    this.client.interceptors.response.use(
      (response: AxiosResponse) => response,
      (error) => {
        if (error.response?.status === 401) {
          // Clear stored email on auth error
          localStorage.removeItem('userEmail');
          window.location.href = '/login';
        }
        return Promise.reject(error);
      }
    );
  }

  // Auth endpoints
  async login(email: string) {
    const response = await this.client.post('/api/auth/login', { email });
    return response.data;
  }

  async getCurrentUser() {
    const response = await this.client.get('/api/auth/me');
    return response.data;
  }

  // Client endpoints
  async getClients(includeArchived = false) {
    const response = await this.client.get('/api/clients', {
      params: includeArchived ? { includeArchived: 'true' } : {},
    });
    return response.data;
  }

  async getClient(id: number) {
    const response = await this.client.get(`/api/clients/${id}`);
    return response.data;
  }

  async createClient(clientData: { name: string; description?: string; department?: string; email?: string }) {
    const response = await this.client.post('/api/clients', clientData);
    return response.data;
  }

  async updateClient(id: number, clientData: { name?: string; description?: string; department?: string; email?: string }) {
    const response = await this.client.put(`/api/clients/${id}`, clientData);
    return response.data;
  }

  async archiveClient(id: number) {
    const response = await this.client.delete(`/api/clients/${id}`);
    return response.data;
  }

  async archiveAllClients() {
    const response = await this.client.delete('/api/clients');
    return response.data;
  }

  async restoreClient(id: number) {
    const response = await this.client.post(`/api/clients/${id}/restore`);
    return response.data;
  }

  // Work entry endpoints
  async getWorkEntries(clientId?: number) {
    const params = clientId ? { clientId } : {};
    const response = await this.client.get('/api/work-entries', { params });
    return response.data;
  }

  async getWorkEntry(id: number) {
    const response = await this.client.get(`/api/work-entries/${id}`);
    return response.data;
  }

  async createWorkEntry(entryData: { clientId: number; hours: number; description?: string; date: string }) {
    const response = await this.client.post('/api/work-entries', entryData);
    return response.data;
  }

  async updateWorkEntry(id: number, entryData: { clientId?: number; hours?: number; description?: string; date?: string }) {
    const response = await this.client.put(`/api/work-entries/${id}`, entryData);
    return response.data;
  }

  async deleteWorkEntry(id: number) {
    const response = await this.client.delete(`/api/work-entries/${id}`);
    return response.data;
  }

  async categorizeWorkEntry(id: number): Promise<CategorizeWorkEntryResponse> {
    // The backend may wait LLM_TIMEOUT_MS (default 10s) for the model, so allow longer than the default timeout.
    const response = await this.client.post(`/api/work-entries/${id}/categorize`, undefined, { timeout: CATEGORIZE_TIMEOUT_MS });
    return response.data;
  }

  async searchWorkEntries(q: string): Promise<SearchWorkEntriesResponse> {
    const response = await this.client.get('/api/search', { params: { q } });
    return response.data;
  }

  async suggestCategory(payload: SuggestCategoryRequest): Promise<SuggestCategoryResponse> {
    const response = await this.client.post('/api/categorize', payload);
    return response.data;
  }

  async updateWorkEntryCategory(id: number, category: CategoryName): Promise<UpdateCategoryResponse> {
    const response = await this.client.put(`/api/work-entries/${id}/category`, { category });
    return response.data;
  }

  async sendChatMessage(message: string): Promise<ChatResponse> {
    const now = new Date();
    const client_date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const response = await this.client.post('/api/chat', { message, client_date }, { timeout: CATEGORIZE_TIMEOUT_MS });
    return response.data;
  }

  // Project endpoints
  async getProjects(): Promise<{ projects: Project[] }> {
    const response = await this.client.get('/api/projects');
    return response.data;
  }

  async createProject(projectData: CreateProjectRequest): Promise<{ message: string; project: Project }> {
    const response = await this.client.post('/api/projects', projectData);
    return response.data;
  }

  async updateProject(id: number, projectData: UpdateProjectRequest): Promise<{ message: string; project: Project }> {
    const response = await this.client.put(`/api/projects/${id}`, projectData);
    return response.data;
  }

  async deleteProject(id: number): Promise<{ message: string }> {
    const response = await this.client.delete(`/api/projects/${id}`);
    return response.data;
  }

  // Report endpoints
  async getClientReport(clientId: number) {
    const response = await this.client.get(`/api/reports/client/${clientId}`);
    return response.data;
  }

  async exportClientReportCsv(clientId: number) {
    const response = await this.client.get(`/api/reports/export/csv/${clientId}`, {
      responseType: 'blob',
    });
    return response.data;
  }

  async exportClientReportPdf(clientId: number) {
    const response = await this.client.get(`/api/reports/export/pdf/${clientId}`, {
      responseType: 'blob',
    });
    return response.data;
  }

  // Health check
  async healthCheck() {
    const response = await this.client.get('/health');
    return response.data;
  }
}

export const apiClient = new ApiClient();
export default apiClient;
