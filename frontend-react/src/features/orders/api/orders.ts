import apiClient from '@/api/client';
import { Bid, CreateOrderRequest, Order, OrderComment, OrderFile } from '@/features/orders/types/orders';
import { API_ENDPOINTS } from '@/config/endpoints';
import { logger } from '@/utils/logger';

const isDebugEnabled = () =>
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  window.localStorage?.getItem('debug_api') === '1';

export type { Bid, CreateOrderRequest, Order, OrderComment, OrderFile };

/** Списки заказов приходят постранично. Раньше бралась только первая
 *  страница (10 заказов), из-за чего в «Моих заказах» не было видно остальных. */
async function fetchAllPages<T>(url: string, params?: Record<string, unknown>): Promise<T[]> {
  const firstResponse = await apiClient.get(url, { params });
  const firstData = firstResponse.data;
  const firstResults = Array.isArray(firstData?.results)
    ? firstData.results
    : Array.isArray(firstData)
      ? firstData
      : [];
  const all: T[] = [...firstResults];
  let nextUrl = firstData?.next ? String(firstData.next) : null;
  let guard = 0;

  while (nextUrl && guard < 100) {
    const response = await apiClient.get(nextUrl);
    const data = response.data;
    if (!Array.isArray(data?.results)) break;
    all.push(...data.results);
    nextUrl = data.next ? String(data.next) : null;
    guard += 1;
  }

  return all;
}

export const ordersApi = {
  
  getClientOrders: async (params?: { status?: string; ordering?: string; inactive?: string | boolean; include_available?: string }) =>
    fetchAllPages<Order>(API_ENDPOINTS.orders.clientOrders, params),

  getClientAvailableOrders: async (clientId: number): Promise<Order[]> => {
    const response = await apiClient.get(API_ENDPOINTS.orders.clientAvailableOrders, {
      params: { client_id: clientId },
    });
    return response.data;
  },

  
  getAvailableOrders: async (params?: { ordering?: string; page?: number }) => {
    const firstResponse = await apiClient.get(API_ENDPOINTS.orders.available, { params });
    const firstData = firstResponse.data;
    if (!firstData || !Array.isArray(firstData.results)) {
      return firstData?.results || firstData;
    }

    const all: Order[] = [...firstData.results];
    let nextUrl: string | null = String(firstData.next || '') || null;
    let guard = 0;

    while (nextUrl && guard < 100) {
      const response = await apiClient.get(nextUrl);
      const data = response.data;
      if (Array.isArray(data?.results)) {
        all.push(...data.results);
        nextUrl = String(data.next || '') || null;
      } else {
        nextUrl = null;
      }
      guard += 1;
    }

    return all;
  },

  
  getMyOrders: async (params?: { status?: string; ordering?: string }) =>
    fetchAllPages<Order>(API_ENDPOINTS.orders.clientOrders, params),

  
  createOrder: async (data: CreateOrderRequest) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.list, data);
    return response.data;
  },

  
  getById: async (id: number) => {
    const response = await apiClient.get(API_ENDPOINTS.orders.detail(id));
    return response.data;
  },

  
  getOrder: async (id: number) => {
    const response = await apiClient.get(API_ENDPOINTS.orders.detail(id));
    return response.data;
  },

  
  updateOrder: async (id: number, data: Partial<CreateOrderRequest>) => {
    const response = await apiClient.patch(API_ENDPOINTS.orders.detail(id), data);
    return response.data;
  },

  
  deleteOrder: async (id: number) => {
    const response = await apiClient.delete(API_ENDPOINTS.orders.detail(id));
    return response.data;
  },

  
  takeOrder: async (id: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.take(id));
    return response.data;
  },

  
  completeOrder: async (id: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.complete(id));
    return response.data;
  },

  
  submitOrder: async (id: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.submit(id));
    return response.data;
  },

  reactivateOrder: async (id: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.reactivate(id));
    return response.data;
  },

  
  approveOrder: async (id: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.approve(id));
    return response.data;
  },

  
  requestRevision: async (id: number, comment?: string) => {
    const normalizedComment = comment?.trim() || '';
    const payload = normalizedComment ? { comment: normalizedComment } : {};
    const response = await apiClient.post(API_ENDPOINTS.orders.revision(id), payload);
    return response.data;
  },

    rejectOrder: async (id: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.reject(id));
    return response.data;
  },

  createReview: async (orderId: number, rating: number, comment: string) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.createReview(orderId), { rating, comment });
    return response.data;
  },

  
  extendDeadline: async (id: number, deadline: string) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.extendDeadline(id), { deadline });
    return response.data;
  },

  
  cancelOverdue: async (id: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.cancelOverdue(id));
    return response.data;
  },

  
  uploadOrderFile: async (
    orderId: number,
    file: File,
    options?: { file_type?: 'task' | 'solution' | 'revision'; description?: string }
  ) => {
    if (isDebugEnabled()) {
      logger.log('📤 uploadOrderFile вызван:', {
        orderId,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type,
        options,
      });
    }
    
    const form = new FormData();
    form.append('file', file);
    form.append('file_type', options?.file_type || 'solution');
    if (options?.description) form.append('description', options.description);
    
    if (isDebugEnabled()) logger.log('📦 FormData подготовлена, отправляем на сервер...');
    
    const response = await apiClient.post(
      API_ENDPOINTS.orders.uploadFile(orderId),
      form
    );
    
    if (isDebugEnabled()) logger.log('✅ Файл успешно загружен на сервер:', response.data);
    return response.data;
  },

  
  getBids: async (orderId: number): Promise<Bid[]> => {
    const response = await apiClient.get(API_ENDPOINTS.orders.bids(orderId));
    if (response.data && Array.isArray(response.data.results)) {
      return response.data.results;
    }
    return Array.isArray(response.data) ? response.data : [];
  },

  
  updateBid: async (orderId: number, bidId: number, data: { amount: number; prepayment_percent: number; comment?: string }): Promise<Bid> => {
    const response = await apiClient.patch(`${API_ENDPOINTS.orders.bids(orderId)}${bidId}/`, data);
    return response.data;
  },

  placeBid: async (orderId: number, data: { amount: number; prepayment_percent: number; comment?: string }): Promise<Bid> => {
    const response = await apiClient.post(API_ENDPOINTS.orders.bids(orderId), data);
    return response.data;
  },

  
  acceptBid: async (orderId: number, bidId: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.acceptBid(orderId), { bid_id: bidId });
    return response.data;
  },

  createClientReview: async (orderId: number, rating: number, comment?: string) => {
    const response = await apiClient.post(`/orders/orders/${orderId}/create-client-review/`, { rating, comment });
    return response.data;
  },

  acceptAssignment: async (orderId: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.acceptAssignment(orderId));
    return response.data;
  },

  declineAssignment: async (orderId: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.declineAssignment(orderId));
    return response.data;
  },

  
  rejectBid: async (orderId: number, bidId: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.rejectBid(orderId), { bid_id: bidId });
    return response.data;
  },

  
  cancelBid: async (orderId: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.cancelBid(orderId));
    return response.data;
  },

  
  getComments: async (orderId: number): Promise<OrderComment[]> => {
    const response = await apiClient.get(API_ENDPOINTS.orders.comments(orderId));
    return response.data;
  },

  
  addComment: async (orderId: number, text: string): Promise<OrderComment> => {
    const response = await apiClient.post(API_ENDPOINTS.orders.comments(orderId), { text });
    return response.data;
  },

  /** Доплатить остаток по заказу: резерв доводится до 100%. */
  payRemaining: async (orderId: number): Promise<{ detail: string }> => {
    const { data } = await apiClient.post(`/orders/orders/${orderId}/pay-remaining/`);
    return data;
  },

  downloadOrderFile: async (orderId: number, fileId: number): Promise<Blob> => {
    const response = await apiClient.get(API_ENDPOINTS.orders.downloadFile(orderId, fileId), {
      responseType: 'blob',
    });
    return response.data;
  },

    deleteOrderFile: async (orderId: number, fileId: number) => {
    try {
      const response = await apiClient.delete(`${API_ENDPOINTS.orders.uploadFile(orderId)}${fileId}/`);
      return response.data;
    } catch (error: any) {
      if (error?.response?.status === 404) {
        return { deleted: true, already_deleted: true };
      }
      throw error;
    }
  },

  freezeOrder: async (id: number, reason?: string) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.freeze(id), { reason });
    return response.data;
  },

  unfreezeOrder: async (id: number) => {
    const response = await apiClient.post(API_ENDPOINTS.orders.unfreeze(id));
    return response.data;
  },
};
