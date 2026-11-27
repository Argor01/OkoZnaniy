import React, { useState, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Typography, message } from 'antd';
import { useNavigate } from 'react-router-dom';
import Filters from './components/Filters';
import WorksList from './components/WorksList';
import EmptyState from './components/EmptyState';
import { authApi } from '@/features/auth/api/auth';
import { FiltersState, PurchasedWork } from '@/features/shop/types';
import { shopApi, type Purchase } from '@/features/shop/api/shop';
import styles from './PurchasedWorks.module.css';
import { useCurrentUser, useSubjects, useWorkTypes } from '@/hooks/queries';

const { Title } = Typography;

const PurchasedWorks: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<FiltersState>({ sortBy: 'date' });

  
  const {data: _profile} = useCurrentUser();

  
  const {data: subjects = []} = useSubjects();

  const {data: workTypes = []} = useWorkTypes();

  
  const { data: purchasedWorks = [], isLoading } = useQuery({
    queryKey: ['purchased-works'],
    queryFn: async () => {
      try {
        const purchases = await shopApi.getPurchases();
        const mapped = (Array.isArray(purchases) ? purchases : []).map((p: Purchase): PurchasedWork => {
          const w = (p.work_detail ?? {}) as any;
          const subjectId = Number(w.subject ?? w.subject_id ?? 0);
          const workTypeId = Number(w.work_type ?? w.work_type_id ?? 0);
          return {
            id: p.id,
            purchaseId: p.id,
            workId: p.work,
            status: p.status || 'paid',
            subjectId: Number.isFinite(subjectId) ? subjectId : 0,
            workTypeId: Number.isFinite(workTypeId) ? workTypeId : 0,
            title: String(w.title ?? p.work_title ?? 'Работа'),
            description: String(w.description ?? ''),
            content_format: w.content_format,
            price: typeof p.price_paid === 'number' ? p.price_paid : Number(p.price_paid ?? 0),
            purchaseDate: p.created_at,
            isDownloaded: false,
            category: String(w.work_type_name ?? w.category ?? w.workType ?? 'Другое'),
            subject: String(w.subject_name ?? w.subject ?? '—'),
            workType: String(w.work_type_name ?? w.workType ?? 'Другое'),
            rating: typeof w.rating === 'number' ? w.rating : 0,
            userRating: typeof p.rating === 'number' ? p.rating : null,
            reviewsCount: typeof w.reviewsCount === 'number' ? w.reviewsCount : 0,
            viewsCount: typeof w.viewsCount === 'number' ? w.viewsCount : 0,
            purchasesCount: typeof w.purchasesCount === 'number' ? w.purchasesCount : 0,
            author: {
              id: Number(w.author?.id ?? 0),
              name: String(w.author?.name ?? w.author?.display_username ?? w.author?.username ?? w.author_name ?? 'Неизвестен'),
              username: w.author?.username ? String(w.author.username) : undefined,
              display_username: w.author?.display_username ? String(w.author.display_username) : undefined,
              avatar: w.author?.avatar,
              rating: typeof w.author?.rating === 'number' ? w.author.rating : 0,
            },
            preview: w.preview ?? undefined,
            deliveredFileAvailable: !!p.delivered_file_available,
            deliveredFileName: p.delivered_file_name || undefined,
            deliveredFileType: p.delivered_file_type || undefined,
            deliveredFileSize: typeof p.delivered_file_size === 'number' ? p.delivered_file_size : undefined,
            holdUntil: p.hold_until || undefined,
            secondsUntilHoldEnd: typeof p.seconds_until_hold_end === 'number' ? p.seconds_until_hold_end : null,
            tags: Array.isArray(w.tags) ? w.tags : [],
            createdAt: String(w.created_at ?? w.createdAt ?? p.created_at),
            updatedAt: String(w.updated_at ?? w.updatedAt ?? p.created_at),
            isFavorite: false,
          };
        });
        return mapped;
      } catch {
        return [];
      }
    },
  });

  
  const filteredWorks = useMemo(() => {
    let result = [...purchasedWorks];

    
    if (filters.search) {
      result = result.filter(
        (work) =>
          work.title.toLowerCase().includes(filters.search!.toLowerCase())
      );
    }

    
    if (typeof filters.subjectId === 'number') {
      result = result.filter((work) => work.subjectId === filters.subjectId);
    }

    
    if (typeof filters.workTypeId === 'number') {
      result = result.filter((work) => work.workTypeId === filters.workTypeId);
    }

    
    switch (filters.sortBy) {
      case 'price-asc':
        result.sort((a, b) => a.price - b.price);
        break;
      case 'price-desc':
        result.sort((a, b) => b.price - a.price);
        break;
      case 'rating':
        result.sort((a, b) => b.rating - a.rating);
        break;
      case 'date':
      default:
        result.sort((a, b) => new Date(b.purchaseDate).getTime() - new Date(a.purchaseDate).getTime());
        break;
    }

    return result;
  }, [purchasedWorks, filters]);

  const handleDownload = async (purchaseId: number) => {
    const work = purchasedWorks.find((w) => w.id === purchaseId);
    if (!work?.deliveredFileAvailable) return;
    try {
      const blob = await shopApi.downloadPurchaseFile(purchaseId);
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = work.deliveredFileName || 'file';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (e: unknown) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        message.error('Не авторизовано для скачивания файла');
      } else {
        message.error('Ошибка при скачивании файла');
      }
    }
  };

  const rateMutation = useMutation({
    mutationFn: ({ purchaseId, rating }: { purchaseId: number; rating: number }) =>
      shopApi.ratePurchase(purchaseId, rating),
    onSuccess: () => {
      message.success('Оценка сохранена');
      queryClient.invalidateQueries({ queryKey: ['purchased-works'] });
    },
    onError: () => {
      message.error('Не удалось сохранить оценку');
    },
  });

  const disputeMutation = useMutation({
    mutationFn: (purchaseId: number) => shopApi.disputePurchase(purchaseId),
    onSuccess: () => {
      message.success('Спор открыт. Средства заморожены до разрешения.');
      queryClient.invalidateQueries({ queryKey: ['purchased-works'] });
    },
    onError: (error: any) => {
      const detail = error?.response?.data?.detail;
      message.error(detail || 'Не удалось открыть спор');
    },
  });

  const handleRate = (purchaseId: number, rating: number) => {
    rateMutation.mutate({ purchaseId, rating });
  };

  const handleDispute = (purchaseId: number) => {
    disputeMutation.mutate(purchaseId);
  };

  const handleViewDetails = (workId: number) => {
    navigate(`/shop/works/${workId}`);
  };

  return (
    <div className={styles.container}>
      <Title level={2} className={styles.pageTitle}>
        Купленные работы
      </Title>
      
      <Filters
        filters={filters}
        onFilterChange={(next) => setFilters(next)}
        subjects={subjects}
        workTypes={workTypes}
      />
      
      {filteredWorks.length === 0 ? (
        <EmptyState />
      ) : (
        <WorksList
          works={filteredWorks}
          loading={isLoading}
          onDownload={handleDownload}
          onRate={handleRate}
          onDispute={handleDispute}
          onView={handleViewDetails}
        />
      )}
    </div>
  );
};

export default PurchasedWorks;
