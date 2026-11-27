import React, { useState } from 'react';
import { Typography, Tag, Space, Empty, Spin, Radio, Tooltip, message, Popconfirm, Avatar } from 'antd';
import { ClockCircleOutlined, UserOutlined, FilterOutlined, ShareAltOutlined, DeleteOutlined, FileOutlined, FilePdfOutlined, FileWordOutlined, FileImageOutlined, FileZipOutlined, DownloadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import ArticleBody from '@/features/knowledge/components/ArticleBody';
import { orderDescriptionHtml } from '@/features/orders/utils/description';
import { ordersApi } from '@/features/orders/api/orders';
import { authApi } from '@/features/auth/api/auth';
import { ORDER_STATUS_COLORS, ORDER_STATUS_LABELS } from '@/utils/constants';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/ru';
import styles from './OrdersTab.module.css';
import { AppCard } from '@/components/ui/AppCard';
import { AppButton } from '@/components/ui/AppButton';
import { logger } from '@/utils/logger';
import { useCurrentUser } from '@/hooks/queries';
import { getDisplayUsername, truncateFileName } from '@/utils/formatters';

dayjs.extend(relativeTime);
dayjs.locale('ru');

const { Text, Paragraph } = Typography;

interface OrdersTabProps {
  isMobile: boolean;
}

type OrdersListItem = {
  id: number;
  title: string;
  status: string;
  description?: string | null;
  budget?: string | number | null;
  deadline?: string | null;
  responses_count?: number;
  subject_name?: string | null;
  work_type_name?: string | null;
  custom_subject?: string | null;
  subject?: { name: string };
  custom_work_type?: string | null;
  work_type?: { name: string };
  topic?: { name: string };
  client?: {
    id: number;
    username: string;
    first_name?: string;
    last_name?: string;
    avatar?: string | null;
  };
  is_active?: boolean;
  deleted?: boolean;
  files?: Array<{
    id: number;
    filename: string;
    file_size?: string;
    file_url?: string;
  }>;
};

const isOrdersListItem = (o: unknown): o is OrdersListItem => {
  if (!o || typeof o !== 'object') return false;
  const obj = o as Record<string, unknown>;
  return typeof obj.id === 'number' && typeof obj.title === 'string' && typeof obj.status === 'string';
};

const OrdersTab: React.FC<OrdersTabProps> = ({ isMobile }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [orderFilter, setOrderFilter] = useState<'my' | 'available' | 'inactive'>('my');

  
  const {data: userProfile, isLoading: userProfileLoading} = useCurrentUser();

  const showAvailableTab = userProfile?.role === 'expert';

  
  React.useEffect(() => {
    if (userProfile?.role === 'client') {
      setOrderFilter('my');
    } else if (userProfile?.role === 'expert') {
      setOrderFilter('available');
    } else {
      setOrderFilter('my');
    }
  }, [userProfile?.role]);

  
  const { data: myOrdersData, isLoading: myOrdersLoading } = useQuery({
    queryKey: ['user-orders'],
    queryFn: () => ordersApi.getClientOrders(),
    enabled: !!userProfile,
  });

  
  const { data: availableOrdersData, isLoading: availableOrdersLoading } = useQuery({
    queryKey: ['available-orders'],
    queryFn: () => ordersApi.getAvailableOrders({ ordering: '-created_at' }),
    enabled: !!userProfile && showAvailableTab,
  });

  const { data: inactiveOrdersData, isLoading: inactiveOrdersLoading } = useQuery({
    queryKey: ['inactive-user-orders'],
    queryFn: () => ordersApi.getClientOrders({ inactive: 'true', ordering: '-created_at' }),
    enabled: !!userProfile && showAvailableTab,
  });

  const effectiveOrderFilter: 'my' | 'available' | 'inactive' = showAvailableTab ? orderFilter : 'my';

  
  const currentOrdersData =
    effectiveOrderFilter === 'my'
      ? myOrdersData
      : effectiveOrderFilter === 'inactive'
        ? inactiveOrdersData
        : availableOrdersData;
  const isLoading =
    effectiveOrderFilter === 'my'
      ? myOrdersLoading
      : effectiveOrderFilter === 'inactive'
        ? inactiveOrdersLoading
        : availableOrdersLoading;

  const sanitizeOrders = (items: unknown): OrdersListItem[] => {
    const results = (items && typeof items === 'object' && 'results' in items)
      ? (items as { results?: unknown }).results
      : undefined;
    const raw = Array.isArray(results) ? results : (Array.isArray(items) ? items : []);
    return raw.filter(isOrdersListItem).filter((order) => {
      if (order.is_active === false) return false;
      if (order.deleted === true) return false;
      return true;
    });
  };

  const orders = sanitizeOrders(currentOrdersData);

  const availableOrders = Array.isArray(availableOrdersData?.results)
    ? availableOrdersData.results
    : (Array.isArray(availableOrdersData) ? availableOrdersData : []);

  const availableOrdersSanitized = sanitizeOrders(availableOrders);

  const freshOrders = availableOrdersSanitized.slice(0, 5);

  
  const displayOrders = effectiveOrderFilter === 'available' ? freshOrders : orders;

  const getStatusColor = (status: string) => ORDER_STATUS_COLORS[status] || 'default';
  const getStatusText = (status: string) => ORDER_STATUS_LABELS[status] || status;

  const handleDownloadOrderFile = async (orderId: number, file: any) => {
    try {
      const blob = await ordersApi.downloadOrderFile(orderId, file.id);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', file.filename || 'file');
      document.body.appendChild(link);
      link.click();
      link.parentNode?.removeChild(link);
    } catch (error) {
      logger.error('Ошибка при скачивании файла:', error);
      message.error('Не удалось скачать файл');
    }
  };

  const isOrderOwner = (order: OrdersListItem) => {
    return order.client?.id === userProfile?.id;
  };

  const handleDeleteOrder = async (orderId: number) => {
    try {
      await ordersApi.deleteOrder(orderId);
      message.success('Заказ удален');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['available-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['orders-feed'] }),
      ]);
    } catch (error: unknown) {
      const errorMessage =
        (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Ошибка при удалении заказа';
      message.error(errorMessage);
    }
  };

  const handleReactivateOrder = async (orderId: number) => {
    try {
      await ordersApi.reactivateOrder(orderId);
      message.success('Заказ снова опубликован в ленте');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['inactive-user-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['available-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['orders-feed'] }),
      ]);
      setOrderFilter('my');
    } catch (error: unknown) {
      const errorMessage =
        (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Не удалось активировать заказ';
      message.error(errorMessage);
    }
  };

  if (userProfileLoading || isLoading) {
    return (
      <AppCard className={styles.sectionCard}>
        <div className={styles.ordersLoading}>
          <Spin size="large" />
        </div>
      </AppCard>
    );
  }

  return (
    <div>
      <AppCard className={styles.sectionCard}>
        <div className={`${styles.sectionCardHeader} ${styles.ordersHeader}`}>
          <h2 className={styles.sectionTitle}>
            Заказы
          </h2>
        </div>

        {showAvailableTab && (
          <div className={styles.ordersFilterRow}>
            <Radio.Group 
              value={orderFilter} 
              onChange={(e) => setOrderFilter(e.target.value)}
              className={styles.ordersFilterGroup}
            >
              <Radio.Button 
                value="my" 
                className={`${styles.ordersFilterButton} ${styles.ordersFilterButtonLeft} ${isMobile ? styles.ordersFilterButtonMobile : styles.ordersFilterButtonDesktop}`}
              >
                <Space>
                  <UserOutlined />
                  {isMobile ? 'Мои заказы' : 'Мои размещенные заказы'}
                </Space>
              </Radio.Button>
              <Radio.Button 
                value="available" 
                className={`${styles.ordersFilterButton} ${isMobile ? styles.ordersFilterButtonMobile : styles.ordersFilterButtonDesktop}`}
              >
                <Space>
                  <FilterOutlined />
                  {isMobile ? 'Доступные' : 'Доступные заказы'}
                </Space>
              </Radio.Button>
              <Radio.Button
                value="inactive"
                className={`${styles.ordersFilterButton} ${styles.ordersFilterButtonRight} ${isMobile ? styles.ordersFilterButtonMobile : styles.ordersFilterButtonDesktop}`}
              >
                <Space>
                  <ClockCircleOutlined />
                  {isMobile ? 'Неактивные' : 'Неактивные заказы'}
                </Space>
              </Radio.Button>
            </Radio.Group>
          </div>
        )}

        {displayOrders.length === 0 ? (
          <Empty
            description={
              <div>
                <Text className={styles.ordersEmptyText}>
                  {effectiveOrderFilter === 'my' 
                    ? 'У вас пока нет размещенных заказов'
                    : effectiveOrderFilter === 'inactive'
                      ? 'Нет неактивных заказов'
                      : 'Нет доступных заказов для отклика'}
                </Text>
              </div>
            }
            className={styles.ordersEmpty}
          />
        ) : (
          <div className={styles.ordersGrid}>
            {displayOrders.map((order) => (
              <AppCard
                key={order.id}
                hoverable
                className={styles.orderCard}
                onClick={() => navigate(`/orders/${order.id}`)}
              >
                {/* Top row: actions in top-right */}
                <div className={styles.orderCardTopRow}>
                  <div className={styles.orderTitleRow}>
                    <Text strong className={styles.orderTitle}>
                      {order.title}
                    </Text>
                    <Tag className={styles.statusTag} color={getStatusColor(order.status)}>
                      {getStatusText(order.status)}
                    </Tag>
                  </div>
                  <div className={styles.orderCardActionsRow}>
                    <Tooltip title="Скопировать ссылку на заказ">
                      <AppButton
                        variant="text"
                        size="small"
                        icon={<ShareAltOutlined />}
                        onClick={async (e) => {
                          e.stopPropagation();
                          const url = `${window.location.origin}/orders/${order.id}`;
                          try {
                            await navigator.clipboard.writeText(url);
                            message.success('Ссылка скопирована');
                          } catch {
                            message.error('Не удалось скопировать ссылку');
                          }
                        }}
                      />
                    </Tooltip>
                    {effectiveOrderFilter === 'my' && userProfile?.role === 'client' && (
                      <Popconfirm
                        title="Удалить заказ?"
                        okText="Удалить"
                        cancelText="Отмена"
                        onConfirm={(e) => {
                          e?.stopPropagation();
                          handleDeleteOrder(order.id);
                        }}
                      >
                        <AppButton
                          variant="text"
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </Popconfirm>
                    )}
                    {effectiveOrderFilter === 'inactive' && (
                      <AppButton
                        variant="primary"
                        size="small"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReactivateOrder(order.id);
                        }}
                      >
                        Активировать
                      </AppButton>
                    )}
                  </div>
                </div>

                {/* Tags row below title */}
                <Space size={8} wrap className={styles.orderTagsRow}>
                  {(order.custom_subject || order.subject?.name || order.subject_name) && (
                    <Tag className={styles.subjectTag}>
                      {order.custom_subject || order.subject?.name || order.subject_name}
                    </Tag>
                  )}
                  {(order.custom_work_type || order.work_type?.name || order.work_type_name) && (
                    <Tag className={styles.workTypeTag}>
                      {order.custom_work_type || order.work_type?.name || order.work_type_name}
                    </Tag>
                  )}
                  {order.topic?.name && (
                    <Tag className={styles.topicTag}>
                      Тема: {order.topic.name}
                    </Tag>
                  )}
                </Space>

                {order.description && (
                  <ArticleBody
                    className={styles.orderDescription}
                    value={orderDescriptionHtml(order.description, order.content_format)}
                    format="html"
                  />
                )}

                {order.files && order.files.length > 0 && (
                  <div className={styles.filesBlock}>
                    <Text type="secondary" className={styles.filesLabel}>
                      Прикрепленные файлы ({order.files.length}):
                    </Text>
                    <Space size={8} wrap>
                      {order.files.map((file) => {
                        const getFileIcon = (filename: string) => {
                          const ext = filename.split('.').pop()?.toLowerCase();
                          if (ext === 'pdf') return <FilePdfOutlined className={styles.fileIconPdf} />;
                          if (['doc', 'docx'].includes(ext || '')) return <FileWordOutlined className={styles.fileIconDoc} />;
                          if (['jpg', 'jpeg', 'png', 'gif', 'svg'].includes(ext || '')) return <FileImageOutlined className={styles.fileIconImage} />;
                          if (['zip', 'rar', '7z'].includes(ext || '')) return <FileZipOutlined className={styles.fileIconArchive} />;
                          return <FileOutlined className={styles.fileIconDefault} />;
                        };
                        const fileName = file.filename || 'file';

                        return (
                          <Tooltip
                            key={String(file.id ?? fileName)}
                            title={`Открыть ${fileName} (${file.file_size || 'размер неизвестен'})`}
                          >
                            <Tag 
                              icon={getFileIcon(fileName)}
                              className={styles.fileTag}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDownloadOrderFile(order.id, file);
                              }}
                            >
                              {isMobile ? truncateFileName(fileName) : fileName} <DownloadOutlined className={styles.fileDownloadIcon} />
                            </Tag>
                          </Tooltip>
                        );
                      })}
                    </Space>
                  </div>
                )}

                {/* Bottom row: client info left, price right */}
                <div className={styles.orderBottomRow}>
                  <div className={styles.orderBottomLeft}>
                    {order.client && (
                      <div className={styles.clientInfo}>
                        <Space size={12}>
                          <Avatar 
                            src={order.client.avatar} 
                            icon={<UserOutlined />} 
                            size={40}
                            className={styles.clientAvatar}
                          />
                          <Text className={styles.clientName}>
                            {getDisplayUsername(order.client)}
                          </Text>
                        </Space>
                      </div>
                    )}
                    <Space size={16} wrap>
                      {order.deadline && (
                        <Space size={4}>
                          <ClockCircleOutlined className={styles.orderMetaIcon} />
                          <Text type="secondary" className={styles.orderMetaText}>
                            {dayjs(order.deadline).fromNow()}
                          </Text>
                        </Space>
                      )}
                      {order.responses_count !== undefined && (
                        <Space size={4}>
                          <UserOutlined className={styles.orderMetaIcon} />
                          <Text type="secondary" className={styles.orderMetaText}>
                            {order.responses_count} откликов
                          </Text>
                        </Space>
                      )}
                    </Space>
                  </div>
                  <div className={styles.orderBottomRight}>
                    {effectiveOrderFilter === 'available' && userProfile?.role === 'expert' && (
                      (() => {
                        const hasMyBid =
                          typeof (order as unknown as { user_has_bid?: unknown }).user_has_bid === 'boolean'
                            ? (order as unknown as { user_has_bid: boolean }).user_has_bid
                            : Array.isArray((order as unknown as { bids?: unknown }).bids) && typeof userProfile?.id === 'number'
                              ? (order as unknown as { bids: Array<{ expert?: { id?: number } | null }> }).bids.some(
                                  (bid) => bid?.expert?.id === userProfile.id
                                )
                              : false;

                        const isMyOrder = order.client?.id === userProfile.id;

                        return (
                          <AppButton 
                            variant={hasMyBid || isMyOrder ? 'secondary' : 'success'}
                            size={isMobile ? 'middle' : 'large'}
                            disabled={hasMyBid || isMyOrder}
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate(`/orders/${order.id}`);
                            }}
                          >
                            {isMyOrder ? 'Ваш заказ' : (hasMyBid ? 'Вы уже откликнулись' : 'Откликнуться')}
                          </AppButton>
                        );
                      })()
                    )}
                    <div className={styles.orderBudget}>
                      {(() => {
                        const budgetNum = Number(order.budget);
                        if (!Number.isFinite(budgetNum) || budgetNum === 0) {
                          return 'Договорная';
                        }
                        return `${budgetNum.toLocaleString('ru-RU')} ₽`;
                      })()}
                    </div>
                  </div>
                </div>
              </AppCard>
            ))}
          </div>
        )}
      </AppCard>
    </div>
  );
};

export default OrdersTab;
