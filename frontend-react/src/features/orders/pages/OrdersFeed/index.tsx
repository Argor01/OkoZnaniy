import React, { useState } from 'react';
import { Typography, Tag, Space, Empty, Spin, Select, Row, Col, InputNumber, message, Avatar, Tooltip, Pagination, Segmented } from 'antd';
import { ClockCircleOutlined, SearchOutlined, FilterOutlined, UserOutlined, DeleteOutlined, FileOutlined, FilePdfOutlined, FileWordOutlined, FileImageOutlined, FileZipOutlined, DownloadOutlined, ShareAltOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { articleText } from '@/features/knowledge/components/articleContent';
import { ordersApi, type Order, type OrderFile } from '@/features/orders/api/orders';
import { catalogApi, type Subject, type WorkType } from '@/features/common/api/catalog';
import { authApi } from '@/features/auth/api/auth';
import { ORDER_STATUS_COLORS, ORDER_STATUS_LABELS } from '@/utils/constants';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/ru';
import styles from './OrdersFeed.module.css';
import scopeStyles from './FeedScope.module.css';
import { formatCurrency } from '@/utils/formatters';
import BidModal from '../../components/BidModal';
import { AppButton, AppCard, AppInput, AppSpinner, AppEmpty } from '@/components/ui';
import { AppSelect } from '@/components/ui/AppSelect';
import { OrderCard } from '@/components/ui/OrderCard';
import { logger } from '@/utils/logger';
import { useCurrentUser, useSubjects, useWorkTypes } from '@/hooks/queries';

dayjs.extend(relativeTime);
dayjs.locale('ru');

const { Title, Text, Paragraph } = Typography;

type OrdersFeedOrder = Order & {
  subject_id?: number;
  work_type_id?: number;
  responses_count?: number;
  user_has_bid?: boolean;
  is_active?: boolean;
  deleted?: boolean;
  subject_name?: string;
  work_type_name?: string;
  client_avatar?: string;
  client_orders_count?: number;
  custom_subject?: string;
  custom_work_type?: string;
  files?: Array<
    Partial<OrderFile> & {
      id?: number | string;
      filename?: string;
      file_name?: string;
      file_size?: string;
      file_url?: string | null;
      view_url?: string | null;
      download_url?: string | null;
      file?: string | null;
      file_type?: string;
    }
  >;
};

const OrdersFeed: React.FC = () => {
  const ORDERS_PER_PAGE = 10;
  const navigate = useNavigate();
  const debugEnabled =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    window.localStorage?.getItem('debug_api') === '1';
  const [feedScope, setFeedScope] = useState<'all' | 'my-bids'>('all');
  const [searchText, setSearchText] = useState('');
  const [orderIdSearch, setOrderIdSearch] = useState('');
  const [selectedSubject, setSelectedSubject] = useState<number | undefined>();
  const [selectedWorkType, setSelectedWorkType] = useState<number | undefined>();
  const [budgetRange, setBudgetRange] = useState<[number, number]>([0, 0]);
  const [responsesFilter, setResponsesFilter] = useState<string>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 840);
  const [bidModalVisible, setBidModalVisible] = useState(false);
  const [editingBid, setEditingBid] = useState<
    { id: number; amount?: string | number; prepayment_percent?: number; comment?: string | null } | null
  >(null);
  const [selectedOrderForBid, setSelectedOrderForBid] = useState<OrdersFeedOrder | null>(null);
  const [myBidsByOrderId, setMyBidsByOrderId] = useState<Record<number, boolean | 'loading'>>({});
  const [currentPage, setCurrentPage] = useState(1);
  const ordersTopRef = React.useRef<HTMLDivElement | null>(null);
  const shouldScrollAfterPageChangeRef = React.useRef(false);

  
  const {data: userProfile} = useCurrentUser();

  React.useEffect(() => {
    setFeedScope('all');
    setMyBidsByOrderId({});
    setCurrentPage(1);
  }, [userProfile?.id]);


  const {data: fetchedSubjects = []} = useSubjects();

  React.useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 840);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  
  const { data: ordersData, isLoading: ordersLoading } = useQuery<OrdersFeedOrder[]>({
    queryKey: ['orders-feed', userProfile?.id, userProfile?.role],
    queryFn: async () => {
  if (debugEnabled) {
    logger.log('🔄 Загрузка заказов из API...');
    logger.log('👤 Текущий пользователь:', userProfile);
    logger.log('🎭 Роль пользователя:', userProfile?.role);
  }
  const normalizeOrders = (raw: unknown): OrdersFeedOrder[] => {
    if (Array.isArray(raw)) return raw as OrdersFeedOrder[];
    if (raw && typeof raw === 'object' && Array.isArray((raw as { results?: unknown[] }).results)) {
      return (raw as { results: OrdersFeedOrder[] }).results;
    }
    return [];
  };
  
  // Для клиентов загружаем свои заказы + доступные заказы других клиентов (новые, без эксперта)
  // Для экспертов - доступные для отклика заказы
  const [available, own] = await Promise.all([
    userProfile?.role === 'client'
      ? ordersApi.getClientOrders({ ordering: '-created_at', include_available: 'true' }).then(normalizeOrders).catch((): OrdersFeedOrder[] => [])
      : ordersApi.getAvailableOrders().then(normalizeOrders).catch((): OrdersFeedOrder[] => []),
    // Дополнительно для клиентов загружаем все их заказы
    userProfile?.role === 'client'
      ? ordersApi.getMyOrders({ ordering: '-created_at' }).then(normalizeOrders).catch((): OrdersFeedOrder[] => [])
      : Promise.resolve([] as OrdersFeedOrder[]),
  ]);
  
      const merged = [...(Array.isArray(available) ? available : []), ...own];
      const byId = new Map<number, OrdersFeedOrder>();
      merged.forEach((item: OrdersFeedOrder) => {
        if (typeof item?.id === 'number') byId.set(item.id, item);
      });
      const data = Array.from(byId.values());
      if (debugEnabled) {
        logger.log('📦 Получены заказы:', data);
        logger.log('📊 Количество заказов:', data.length);
      }
      if (data.length === 0) {
        if (debugEnabled) logger.warn('⚠️ Заказов нет! Возможные причины:');
        if (userProfile?.role === 'client') {
          if (debugEnabled) {
            logger.warn('   У клиента не вернулись заказы из API');

          }
        } else {
          if (debugEnabled) {
            logger.warn('   1. Все заказы уже взяты в работу');
            logger.warn('   2. Нет заказов в статусе "new"');
            logger.warn('   3. Нет заказов от других клиентов');
          }
        }
      }
      return Array.isArray(data)
        ? [...data].sort((a, b) => {
            const left = new Date(a?.created_at || 0).getTime();
            const right = new Date(b?.created_at || 0).getTime();
            return right - left;
          })
        : data;
    },
    // Добавляем зависимость от userProfile для автоматического обновления
    enabled: !!userProfile,
    staleTime: 0, // Данные сразу считаются устаревшими
    refetchOnMount: true, // Перезагружать при монтировании
    refetchOnWindowFocus: true, // Перезагружать при фокусе окна
    // Лента — витрина свободных заказов. Как только клиент выбирает
    // исполнителя, заказ перестаёт быть свободным, и висеть в ленте он не
    // должен. Раньше он пропадал только после перезахода на страницу.
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  
  const {data: workTypes = []} = useWorkTypes();

  
  const orders = React.useMemo(() => {
    if (!Array.isArray(ordersData)) return [];
    return ordersData.filter((order) => {
      if (!order) return false;
      if (order.is_active === false) return false;
      if (order.deleted === true) return false;
      return !!order.id && !!order.title;
    }).sort((a, b) => {
      const left = new Date(a?.created_at || 0).getTime();
      const right = new Date(b?.created_at || 0).getTime();
      return right - left;
    });
  }, [ordersData]);

  React.useEffect(() => {
    if (userProfile?.role !== 'expert') return;
    if (typeof userProfile?.id !== 'number') return;
    if (!Array.isArray(orders) || orders.length === 0) return;

    let cancelled = false;
    const toFetch = orders.filter((o) => {
      if (typeof o?.id !== 'number') return false;
      if (typeof o.user_has_bid === 'boolean') return false;
      if (Array.isArray(o.bids)) return false;
      return myBidsByOrderId[o.id] === undefined;
    });

    if (toFetch.length === 0) return;

    setMyBidsByOrderId((prev) => {
      const next = { ...prev };
      for (const o of toFetch) next[o.id] = 'loading';
      return next;
    });

    (async () => {
      for (const o of toFetch) {
        try {
          const bids = await ordersApi.getBids(o.id);
          const hasBid = Array.isArray(bids)
            ? bids.some((bid) => bid.expert?.id === userProfile.id && (bid.status || 'active') === 'active')
            : false;
          if (!cancelled) {
            setMyBidsByOrderId((prev) => ({ ...prev, [o.id]: hasBid }));
          }
        } catch {
          if (!cancelled) {
            setMyBidsByOrderId((prev) => ({ ...prev, [o.id]: false }));
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [orders, userProfile?.role, userProfile?.id, myBidsByOrderId]);

  
  const orderHasMyBid = (order: OrdersFeedOrder) => {
    if (userProfile?.role !== 'expert') return false;
    // The server scopes this flag to the authenticated user. The local cache
    // makes a newly submitted bid visible without waiting for the next refresh.
    const cached = myBidsByOrderId[order.id];
    if (typeof cached === 'boolean') return cached;
    if (typeof order.user_has_bid === 'boolean') return order.user_has_bid;
    return Array.isArray(order.bids) &&
      order.bids.some((bid) => bid.expert?.id === userProfile.id);
  };

  const filteredOrders = orders.filter((order) => {
    if (userProfile?.role === 'expert' && feedScope === 'my-bids' && !orderHasMyBid(order)) {
      return false;
    }

    const matchesSearch = !searchText || 
      order.title?.toLowerCase().includes(searchText.toLowerCase()) ||
      articleText(order.description || '', order.content_format).toLowerCase().includes(searchText.toLowerCase());

    const normalizedOrderIdSearch = orderIdSearch.trim();
    const matchesOrderId =
      !normalizedOrderIdSearch ||
      String(order.id) === normalizedOrderIdSearch;
    
    const matchesSubject = !selectedSubject || order.subject_id === selectedSubject;
    const matchesWorkType = !selectedWorkType || order.work_type_id === selectedWorkType;
    
        const orderBudget = Number(order.budget);
    const matchesBudget =
      !Number.isFinite(orderBudget) || orderBudget === 0 || 
      (orderBudget >= budgetRange[0] && (budgetRange[1] <= 0 || orderBudget <= budgetRange[1]));
    
    const matchesResponses = 
      responsesFilter === 'all' ||
      (responsesFilter === 'none' && order.responses_count === 0) ||
      (responsesFilter === 'few' && order.responses_count > 0 && order.responses_count <= 5) ||
      (responsesFilter === 'many' && order.responses_count > 5);

    return matchesSearch && matchesOrderId && matchesSubject && matchesWorkType && matchesBudget && matchesResponses;
  });

  React.useEffect(() => {
    setCurrentPage(1);
  }, [feedScope, searchText, orderIdSearch, selectedSubject, selectedWorkType, budgetRange, responsesFilter]);

  React.useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(filteredOrders.length / ORDERS_PER_PAGE));
    setCurrentPage((page) => Math.min(page, lastPage));
  }, [filteredOrders.length]);


  const paginatedOrders = React.useMemo(() => {
    const start = (currentPage - 1) * ORDERS_PER_PAGE;
    return filteredOrders.slice(start, start + ORDERS_PER_PAGE);
  }, [filteredOrders, currentPage, ORDERS_PER_PAGE]);

  const handlePaginationChange = React.useCallback((page: number) => {
    if (page === currentPage) return;
    shouldScrollAfterPageChangeRef.current = true;
    setCurrentPage(page);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, [currentPage]);

  React.useEffect(() => {
    if (!shouldScrollAfterPageChangeRef.current) return;
    shouldScrollAfterPageChangeRef.current = false;

    window.setTimeout(() => {
      const target = ordersTopRef.current;
      if (!target) return;

      const scrollingElement = document.scrollingElement as HTMLElement | null;
      if (scrollingElement) {
        scrollingElement.scrollTo({ top: 0, behavior: 'smooth' });
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });

      let parent = target.parentElement;
      while (parent) {
        const style = window.getComputedStyle(parent);
        const canScroll =
          (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
          parent.scrollHeight > parent.clientHeight;
        if (canScroll) {
          parent.scrollTo({ top: 0, behavior: 'smooth' });
        }
        parent = parent.parentElement;
      }
    }, 40);
  }, [currentPage]);

  const getStatusColor = (status: string) => ORDER_STATUS_COLORS[status] || 'default';
  const getStatusText = (status: string) => ORDER_STATUS_LABELS[status] || status;

  
  const isOrderOwner = (order: OrdersFeedOrder) => {
    return order.client?.id === userProfile?.id || 
           order.client_id === userProfile?.id;
  };

  
  const handleDeleteOrder = async (orderId: number) => {
    try {
      await ordersApi.deleteOrder(orderId);
      message.success('Заказ успешно удален');
      
      window.location.reload();
    } catch (error: unknown) {
      const errorMessage =
        (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Ошибка при удалении заказа';
      message.error(errorMessage);
    }
  };

  const handleDownloadOrderFile = React.useCallback(
    async (orderId: number, file: OrdersFeedOrder['files'][number]) => {
    try {
      const fileIdNum = Number(file?.id);
      const filename = file?.filename || file?.file_name || 'file';

      if (!fileIdNum || Number.isNaN(fileIdNum)) {
        message.error('Не удалось скачать файл');
        return;
      }

      const blob = await ordersApi.downloadOrderFile(orderId, fileIdNum);
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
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
    },
    []
  );

  return (
    <div className={styles.contentContainer}>
      {!isMobile && (
        <div className={styles.pageHeader}>
          <div className={styles.headerContent}>
            <Title level={2} className={styles.pageTitle}>
              Лента заказов
            </Title>
                        <Text type="secondary" className={styles.pageSubtitle}>
              {userProfile?.role === 'client' 
                ? 'Изучайте заказы других клиентов и создавайте свои'
                : 'Найдите подходящий заказ для работы'}
            </Text>
          </div>
        </div>
      )}

      {userProfile?.role === 'expert' && (
        <div className={scopeStyles.scopeSwitcher}>
          <Segmented
            aria-label="Раздел ленты заказов"
            size="large"
            block={isMobile}
            value={feedScope}
            options={[
              { label: 'Все заказы', value: 'all' },
              { label: 'Мои отклики', value: 'my-bids' },
            ]}
            onChange={(value) => {
              setFeedScope(value as 'all' | 'my-bids');
              setCurrentPage(1);
            }}
          />
        </div>
      )}

      <AppCard 
        className={styles.filterCard}
      >
        <Row gutter={[16, 16]} className={styles.filtersGrid}>
          <Col xs={24} sm={12} md={12} lg={12}>
            <AppInput
              size="large"
              placeholder="Поиск по названию или описанию..."
              prefix={<SearchOutlined />}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              allowClear
            />
          </Col>
          <Col xs={24} sm={12} md={12} lg={12}>
            <AppInput
              size="large"
              placeholder="Номер заказа"
              prefix="№"
              value={orderIdSearch}
              onChange={(e) => setOrderIdSearch(e.target.value.replace(/[^\d]/g, ''))}
              allowClear
            />
          </Col>
          <Col xs={24} sm={12} md={12} lg={12}>
            <AppSelect
              size="large"
              placeholder="Предмет"
              className={styles.fullWidth}
              value={selectedSubject}
              onChange={setSelectedSubject}
              allowClear
              suffixIcon={<FilterOutlined />}
            >
              {(fetchedSubjects || []).map((subject: Subject) => (
                <AppSelect.Option key={subject.id} value={subject.id}>
                  {subject.name}
                </AppSelect.Option>
              ))}
            </AppSelect>
          </Col>
          <Col xs={24} sm={12} md={12} lg={12}>
            <AppSelect
              size="large"
              placeholder="Тип работы"
              className={styles.fullWidth}
              value={selectedWorkType}
              onChange={setSelectedWorkType}
              allowClear
              suffixIcon={<FilterOutlined />}
            >
              {(workTypes || []).map((workType: WorkType) => (
                <AppSelect.Option key={workType.id} value={workType.id}>
                  {workType.name}
                </AppSelect.Option>
              ))}
            </AppSelect>
          </Col>
        </Row>

        <div className={styles.filtersRow}>
          <AppButton 
            variant="link" 
            onClick={() => setShowFilters(!showFilters)}
            className={showFilters ? styles.filterToggleExpanded : styles.filterToggle}
          >
            {showFilters ? 'Скрыть фильтры' : 'Показать больше фильтров'}
          </AppButton>
        </div>

        {showFilters && (
          <Row gutter={[24, 16]} className={styles.expandedFilters}>
            <Col xs={24} sm={24} md={8}>
              <div className={styles.filterLabel}>
                <Text strong>Бюджет</Text>
              </div>
              <div className={styles.budgetRow}>
                <div className={styles.budgetInputGroup}>
                  <Text className={styles.nowrap}>От</Text>
                  <AppInput.Number
                    size="large"
                    min={0}
                    max={budgetRange[1] > 0 ? budgetRange[1] : 100000}
                    value={budgetRange[0]}
                    onChange={(value) => setBudgetRange([Number(value) || 0, budgetRange[1]])}
                    placeholder="0"
                    controls={false}
                    className={styles.budgetInput}
                    formatter={(value) => `${value} ₽`}
                    parser={(value) => {
                      const num = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
                      return Number.isFinite(num) ? num : 0;
                    }}
                  />
                </div>
                <div className={styles.budgetInputGroup}>
                  <Text className={styles.nowrap}>До</Text>
                  <AppInput.Number
                    size="large"
                    min={budgetRange[0]}
                    max={100000}
                    value={budgetRange[1]}
                    onChange={(value) => setBudgetRange([budgetRange[0], Number(value) || 0])}
                    placeholder="Не ограничено"
                    controls={false}
                    className={styles.budgetInput}
                    formatter={(value) => `${value} ₽`}
                    parser={(value) => {
                      const num = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
                      return Number.isFinite(num) ? num : 0;
                    }}
                  />
                </div>
              </div>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <div className={styles.filterLabel}>
                <Text strong>Количество откликов</Text>
              </div>
              <AppSelect
                size="large"
                placeholder="Все заказы"
                className={styles.fullWidth}
                popupClassName={styles.responsesPopup}
                value={responsesFilter}
                onChange={setResponsesFilter}
              >
                <AppSelect.Option value="all">Все заказы</AppSelect.Option>
                <AppSelect.Option value="none">Без откликов</AppSelect.Option>
                <AppSelect.Option value="few">1-5 откликов</AppSelect.Option>
                <AppSelect.Option value="many">Более 5 откликов</AppSelect.Option>
              </AppSelect>
            </Col>
            <Col xs={24} sm={12} md={8}>
              <div className={styles.filterLabel}>
                <Text strong>Найдено заказов</Text>
              </div>
              <div className={styles.ordersCount}>
                {filteredOrders.length}
              </div>
            </Col>
          </Row>
        )}
      </AppCard>

      <div ref={ordersTopRef} />

      {ordersLoading ? (
        <div className={styles.loadingBlock}>
          <AppSpinner size="large" />
        </div>
      ) : filteredOrders.length === 0 ? (
        <AppEmpty
          description={
            <div>
              <Text className={styles.emptyText}>
                                {searchText || orderIdSearch || selectedSubject || selectedWorkType || budgetRange[0] > 0 || budgetRange[1] > 0 || responsesFilter !== 'all'
                  ? 'Заказы не найдены. Попробуйте изменить фильтры.'
                  : userProfile?.role === 'expert' && feedScope === 'my-bids'
                    ? 'В ленте пока нет заказов с вашими откликами. Откликнитесь на заказ в разделе «Все заказы».'
                  : userProfile?.role === 'client' 
                    ? 'В ленте пока нет заказов'
                    : 'Пока нет доступных заказов'}
              </Text>
            </div>
          }
          className={styles.loadingBlock}
        />
      ) : (
        <div className={styles.ordersGrid}>
          {paginatedOrders.map((order: OrdersFeedOrder) => {

            if (order.files) {
              if (debugEnabled) {
                logger.log(`Заказ #${order.id} имеет ${order.files.length} файлов:`, order.files);
              }
            }

            const cachedMyBid = typeof order.id === 'number' ? myBidsByOrderId[order.id] : undefined;
            const checkingMyBid = cachedMyBid === 'loading';
            const hasMyBid = orderHasMyBid(order);
            const canBid =
              typeof order.available_actions?.can_bid === 'boolean'
                ? order.available_actions.can_bid
                : userProfile?.role === 'expert' && !hasMyBid && order.client?.id !== userProfile?.id;
            return (
              <OrderCard
                key={order.id}
                order={order}
                userProfile={userProfile}
                onDelete={(id) => {
                  if (window.confirm('Вы уверены, что хотите удалить этот заказ?')) {
                    handleDeleteOrder(id);
                  }
                }}
                onBid={async (order) => {
                  setSelectedOrderForBid(order);
                  setEditingBid(null);
                  // Отклик уже есть — подтягиваем свою ставку одним запросом и
                  // открываем модалку на редактирование, а не на новый отклик.
                  if (hasMyBid) {
                    try {
                      const bids = await ordersApi.getBids(order.id);
                      const mine = bids.find(
                        (b) =>
                          Number(b?.expert?.id) === Number(userProfile?.id) &&
                          (b?.status ?? 'active') === 'active'
                      );
                      if (mine) setEditingBid(mine as unknown as { id: number });
                    } catch {
                      // не получилось — откроется обычная форма отклика
                    }
                  }
                  setBidModalVisible(true);
                }}
                onClick={(id) => navigate(`/orders/${id}`)}
                onDownloadFile={handleDownloadOrderFile}
                hasMyBid={hasMyBid}
                canBid={canBid}
                checkingMyBid={checkingMyBid}
                isMobile={isMobile}
              />
            );
          })}
        </div>
      )}
      {!ordersLoading && filteredOrders.length > 0 && (
        <div className={styles.ordersPagination}>
          <Pagination
            current={currentPage}
            pageSize={ORDERS_PER_PAGE}
            total={filteredOrders.length}
            onChange={handlePaginationChange}
            showSizeChanger={false}
            hideOnSinglePage={false}
            itemRender={(page, type, originalElement) => {
              if (type === 'prev') return <span>←</span>;
              if (type === 'next') return <span>→</span>;
              return originalElement;
            }}
          />
        </div>
      )}

      {selectedOrderForBid && (
        <BidModal
          visible={bidModalVisible}
          onClose={() => {
            setBidModalVisible(false);
            setSelectedOrderForBid(null);
            setEditingBid(null);
          }}
          onBidSubmitted={(orderId) => {
            setMyBidsByOrderId((prev) => ({ ...prev, [orderId]: true }));
          }}
          orderId={selectedOrderForBid.id}
          orderTitle={selectedOrderForBid.title}
          orderBudget={Number.isFinite(Number(selectedOrderForBid.budget)) ? Number(selectedOrderForBid.budget) : undefined}
          existingBid={editingBid}
        />
      )}
    </div>
  );
};

export default OrdersFeed;
