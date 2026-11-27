import apiClient from '@/api/client';
import { CreateWorkPayload, Purchase, Work } from '@/features/shop/types/shop';

export type { CreateWorkPayload, Purchase, Work };

export const shopApi = {
  getWorks: async (params?: { author?: number; is_favorite?: boolean }): Promise<Work[]> => {
    const response = await apiClient.get('/shop/works/', { params });
    return response.data.results || response.data;
  },

  getWork: async (id: number): Promise<Work> => {
    const response = await apiClient.get(`/shop/works/${id}/`);
    return response.data;
  },

  getMyWorks: async (): Promise<Work[]> => {
    const response = await apiClient.get('/shop/works/my_works/');
    return response.data.results || response.data;
  },

  toggleFavorite: async (id: number): Promise<{ status: string; is_favorite: boolean }> => {
    const response = await apiClient.post(`/shop/works/${id}/toggle_favorite/`);
    return response.data;
  },

  purchaseWork: async (workId: number): Promise<Purchase> => {
    const response = await apiClient.post(`/shop/works/${workId}/purchase/`);
    return response.data;
  },

  getPurchases: async (): Promise<Purchase[]> => {
    const response = await apiClient.get('/shop/purchases/');
    return response.data.results || response.data;
  },

  ratePurchase: async (purchaseId: number, rating: number): Promise<Purchase> => {
    const response = await apiClient.post(`/shop/purchases/${purchaseId}/rate/`, { rating });
    return response.data;
  },

  downloadPurchaseFile: async (purchaseId: number): Promise<Blob> => {
    const response = await apiClient.get(`/shop/purchases/${purchaseId}/download/`, {
      responseType: 'blob',
    });
    return response.data;
  },

  confirmPurchaseCompletion: async (purchaseId: number): Promise<Purchase> => {
    const response = await apiClient.post(`/shop/purchases/${purchaseId}/confirm-completion/`);
    return response.data;
  },

  disputePurchase: async (purchaseId: number): Promise<{ status: string; detail: string }> => {
    const response = await apiClient.post(`/shop/purchases/${purchaseId}/dispute/`);
    return response.data;
  },

  createWork: async (data: CreateWorkPayload): Promise<Work> => {
    const formData = new FormData();
    
    formData.append('title', data.title);
    formData.append('description', data.description);
    if (data.content_format) formData.append('content_format', data.content_format);
    formData.append('price', data.price.toString());
    formData.append('subject', data.subject);
    formData.append('work_type', data.work_type);
    
    if (data.preview) {
      formData.append('preview', data.preview);
    }
    
    if (data.files && data.files.length > 0) {
      data.files.forEach((file) => {
        formData.append(`work_files`, file);
      });
    }
    
    const response = await apiClient.post('/shop/works/', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    return response.data;
  },

  deleteWork: async (id: number): Promise<void> => {
    await apiClient.delete(`/shop/works/${id}/`);
  },
};
