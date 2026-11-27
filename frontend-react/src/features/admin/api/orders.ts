import apiClient from '@/api/client';
import { AdminOrder, ProblemOrder } from '@/features/orders/types/orders';
import { API_ENDPOINTS } from '@/config/endpoints';

export interface OrderRestorationHistory {
  id: number; actor_id: number | null; actor_name: string; old_status: string;
  new_status: string; reason: string; created_at: string; request_id: string;
  old_deadline: string | null; new_deadline: string;
}
export interface OrderRestorationPreview {
  order: { id: number; title: string; status: string; deadline: string | null;
    client: { id: number; name: string }; expert: { id: number; name: string } | null };
  allowed_targets: Array<{ value: 'new' | 'in_progress' | 'revision'; label: string }>;
  can_restore: boolean; blockers: string[]; deadline_required: boolean;
  active_hold: string; refunded_amount: string; financial_note: string;
  preview_token: string; history: OrderRestorationHistory[];
}
export interface OrderRestorationPayload {
  request_id: string; target_status: 'new' | 'in_progress' | 'revision'; reason: string;
  preview_token: string; deadline?: string;
}
export const ordersApi = {
  getRestorationPreview: async (orderId: number): Promise<OrderRestorationPreview> => {
    const response = await apiClient.get(`/admin-panel/orders/${orderId}/restore/`);
    return response.data;
  },
  restoreOrder: async (orderId: number, data: OrderRestorationPayload): Promise<{ order: AdminOrder; restoration_id: number; already_applied: boolean }> => {
    const response = await apiClient.post(`/admin-panel/orders/${orderId}/restore/`, data);
    return response.data;
  },
  getOrders: async (): Promise<AdminOrder[]> => {
    const response = await apiClient.get(API_ENDPOINTS.admin.orders.list);
    const data = response.data;
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object' && Array.isArray(data.results)) return data.results;
    if (data && typeof data === 'object' && Array.isArray(data.data)) return data.data;
    return [];
  },

  getProblemOrders: async (): Promise<ProblemOrder[]> => {
    const response = await apiClient.get(API_ENDPOINTS.admin.orders.problems);
    const data = response.data;
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object' && Array.isArray(data.results)) return data.results;
    if (data && typeof data === 'object' && Array.isArray(data.data)) return data.data;
    return [];
  },

  changeOrderStatus: async (orderId: number, status: string) => {
    const response = await apiClient.post(API_ENDPOINTS.admin.orders.changeStatus(orderId), { status });
    return response.data;
  },
};
