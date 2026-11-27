import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Typography, Space, Tag, Avatar, Spin, message, List, Divider, Empty, Badge } from 'antd';
import {
  UserOutlined,
  DollarOutlined,
  CheckCircleOutlined,
  MessageOutlined,
  StarOutlined,
  StarFilled,
} from '@ant-design/icons';
import type { Bid, Order } from '@/features/orders/api/orders';
import { formatDistanceToNow } from 'date-fns';
import { ru } from 'date-fns/locale';
import { formatCurrency, getDisplayUsername } from '@/utils/formatters';
import { AppButton } from '@/components/ui';
import { useDashboard } from '@/contexts/DashboardContext';
import { logger } from '@/utils/logger';
import styles from '../OrderDetail.module.css';

const { Title, Text, Paragraph } = Typography;

const STAFF_ROLES = ['admin', 'director'];

interface OrderBidsProps {
  order: Order;
  bids: Bid[];
  bidsLoading: boolean;
  isMobile: boolean;
  isOrderOwner: boolean;
  /** Роль того, кто смотрит заказ: сотрудникам показываем обе суммы ставки. */
  viewerRole?: string;
  openedFromChat: boolean;
  assigningExpertId: number | null;
  expertReview: { rating: number; comment: string; created_at?: string } | null;
  onAssignExpert: (bidId: number, expertId: number, expertUsername: string) => void;
}

const OrderBids: React.FC<OrderBidsProps> = ({
  order,
  bids,
  bidsLoading,
  isMobile,
  isOrderOwner,
  viewerRole,
  openedFromChat,
  assigningExpertId,
  expertReview,
  onAssignExpert,
}) => {
  const navigate = useNavigate();
  const dashboard = useDashboard();
  const isStaffViewer = STAFF_ROLES.includes(viewerRole || '');

  return (
    <>
      {!openedFromChat && Array.isArray(bids) && bids.length > 0 && (
        <div className={styles.sectionBlock}>
          <Divider />
          <Title level={4} className={`${styles.sectionTitle} ${styles.bidsTitle}`}>
            <span>Отклики экспертов</span>
            <Badge count={bids.length} size="small" className={styles.bidsBadge} />
          </Title>

          {bidsLoading ? (
            <Spin />
          ) : bids.length === 0 ? (
            <Empty description="Пока нет откликов" />
          ) : (
            <>
              {!isOrderOwner && !isStaffViewer && (
                <Text type="secondary" className={styles.bidsNotice}>
                  Вы просматриваете заказы других клиентов. Отклики доступны только владельцу заказа.
                </Text>
              )}
              <List
                className={styles.bidsList}
                dataSource={Array.isArray(bids) ? bids.filter((bid: Bid) => bid?.id && bid?.expert?.id && ['active', 'invited', 'accepted'].includes(bid.status || 'active')) : []}
                renderItem={(bid: Bid) => {
                  const expert = bid?.expert;
                  if (!expert?.id) return null;
                  // Клиенту показываем итоговую сумму с уже включённым сервисным
                  // сбором (именно она спишется), эксперту — его собственную ставку.
                  // Сотрудникам — тоже сумма для клиента (по ней считается предоплата),
                  // а ставка автора отдельной плашкой, чтобы не переключаться между кабинетами.
                  const bidAmount = Number(((isOrderOwner || isStaffViewer) ? bid.client_amount : undefined) ?? bid.amount ?? 0);
                  const authorAmount = Number(bid.amount ?? 0);
                  const showAuthorAmount = isStaffViewer && Number.isFinite(authorAmount) && authorAmount > 0
                    && bid.client_amount != null && Number(bid.client_amount) !== authorAmount;
                  const prepaymentPercent = Number(bid.prepayment_percent ?? 0);
                  const bidAmountText = !Number.isFinite(bidAmount) || bidAmount === 0
                    ? 'Договорная'
                    : formatCurrency(bidAmount);
                  const prepaymentText = !Number.isFinite(bidAmount) || bidAmount === 0
                    ? `${prepaymentPercent}%`
                    : formatCurrency((bidAmount * prepaymentPercent) / 100);
                  const hasValidPrice = Number.isFinite(bidAmount) && bidAmount > 0;
                  const bidStatus = bid.status || 'active';
                  const isAssignedBid = bidStatus === 'accepted' || (
                    order.expert?.id === expert.id &&
                    ['awaiting_expert_acceptance', 'in_progress', 'review', 'revision', 'completed'].includes(order.status)
                  );
                  const canAssignBid = isOrderOwner && bidStatus === 'active' && !isAssignedBid && (
                    !order.expert ||
                    ['new', 'open', 'published'].includes(order.status)
                  );

                  return (
                    <List.Item
                      key={bid.id}
                      className={isAssignedBid ? styles.bidItemSelected : styles.bidItem}
                      actions={
                        bid.status === 'accepted'
                          ? [<Tag color="success" icon={<CheckCircleOutlined />}>Принял заказ</Tag>]
                          : bid.status === 'invited'
                            ? [<Tag color="blue" icon={<CheckCircleOutlined />}>Ожидается ответ</Tag>]
                            : isAssignedBid
                              ? [<Tag color="success" icon={<CheckCircleOutlined />}>Выбран</Tag>]
                            : canAssignBid
                            ? [
                                <AppButton
                                  size={isMobile ? 'small' : 'middle'}
                                  className={styles.bidActionButton}
                                  icon={<MessageOutlined />}
                                  onClick={async () => {
                                    dashboard.openOrderChat(order.id, expert.id);
                                  }}
                                >
                                  Написать
                                </AppButton>,
                                <AppButton
                                  key="assign"
                                  size={isMobile ? 'small' : 'middle'}
                                  type="primary"
                                  className={`${styles.bidActionButton} ${styles.assignButton}`}
                                  loading={assigningExpertId === expert.id}
                                  onClick={async () => {
                                    onAssignExpert(bid.id, expert.id, expert.username || expert.display_username || 'Эксперт');
                                  }}
                                >
                                  Назначить исполнителем
                                </AppButton>
                              ]
                            : isOrderOwner && !hasValidPrice
                              ? [
                                  <AppButton
                                    size={isMobile ? 'small' : 'middle'}
                                    icon={<MessageOutlined />}
                                    onClick={async () => {
                                      dashboard.openOrderChat(order.id, expert.id);
                                    }}
                                  >
                                    Написать
                                  </AppButton>
                                ]
                              : []
                      }
                    >
                      <List.Item.Meta
                        avatar={
                          <Avatar
                            size={isMobile ? 48 : 64}
                            src={expert.avatar}
                            icon={<UserOutlined />}
                            className={styles.bidAvatar}
                            onClick={() => {
                              const username = expert.username;
                              if (username) {
                                navigate(`/user/${username}`);
                              } else {
                                logger.error('Expert username not available:', expert);
                                message.error('Не удалось открыть профиль эксперта');
                              }
                            }}
                          />
                        }
                        title={
                          <Space direction="vertical" size={4} className={styles.bidHeader}>
                            <Space className={styles.bidIdentityRow} wrap>
                              <AppButton
                                variant="link"
                                onClick={() => {
                                  const username = expert.username;
                                  if (username) {
                                    navigate(`/user/${username}`);
                                  } else {
                                    logger.error('Expert username not available:', expert);
                                    message.error('Не удалось открыть профиль эксперта');
                                  }
                                }}
                                className={styles.bidUserLink}
                              >
                                <Text strong>{getDisplayUsername(expert)}</Text>
                              </AppButton>
                              <Space size={4} className={styles.bidRatingRow}>
                                <StarOutlined className={styles.ratingStar} />
                                <Text>{bid.expert_rating || 0}</Text>
                              </Space>
                            </Space>
                            {expert.bio && (
                              <Text type="secondary" className={styles.bidBio}>
                                {expert.bio}
                              </Text>
                            )}
                          </Space>
                        }
                        description={
                          <Space direction="vertical" size={8} className={styles.bidMeta}>
                            <div className={styles.bidChipsRow}>
                              <Tag color="purple" className={styles.bidAmountTag}>
                                <DollarOutlined /> {showAuthorAmount ? `Клиенту: ${bidAmountText}` : bidAmountText}
                              </Tag>
                              {showAuthorAmount && (
                                <Tag color="geekblue" className={styles.bidAmountTag}>
                                  Автору: {formatCurrency(authorAmount)}
                                </Tag>
                              )}
                              <Tag color="gold" className={styles.bidPrepaymentTag}>
                                Предоплата: {prepaymentText}
                              </Tag>
                              <span className={styles.bidTimeWrap}>
                                <Text type="secondary" className={styles.bidMetaText}>
                                  {formatDistanceToNow(new Date(bid.created_at), { addSuffix: true, locale: ru })}
                                </Text>
                              </span>
                            </div>
                            {bid.comment && (
                              <Paragraph className={styles.bidComment}>
                                {bid.comment}
                              </Paragraph>
                            )}
                          </Space>
                        }
                      />
                    </List.Item>
                  );
                }}
              />
            </>
          )}
        </div>
      )}

      {order.expert && (
        <div className={styles.sectionBlock}>
          <Divider />
          <Title level={4}>Исполнитель</Title>
          <div className={styles.expertRow}>
            <Avatar
              size={isMobile ? 48 : 64}
              src={order.expert.avatar}
              icon={<UserOutlined />}
              className={styles.expertAvatar}
            />
            <div className={styles.expertMeta}>
              <AppButton
                variant="link"
                onClick={() => {
                  const username = order.expert?.username;
                  if (username) {
                    navigate(`/user/${username}`);
                  } else {
                    logger.error('Expert username not available:', order.expert);
                    message.error('Не удалось открыть профиль эксперта');
                  }
                }}
                className={styles.expertLink}
              >
                <Text strong className={styles.expertName}>{getDisplayUsername(order.expert)}</Text>
              </AppButton>
              <div className={styles.expertReviewBlock}>
                <span className={styles.expertReviewRating}>
                  <StarFilled className={styles.clientRatingIcon} />
                  {Number(order.expert.average_rating || 0).toFixed(1)}
                </span>
                {expertReview?.comment?.trim() ? (
                  <Text type="secondary" className={styles.expertReviewText}>
                    Отзыв по этой работе: {expertReview.comment.trim()}
                  </Text>
                ) : null}
              </div>
            </div>
            {isOrderOwner && (
              <AppButton
                className={styles.expertWriteButton}
                size={isMobile ? 'small' : 'middle'}
                icon={<MessageOutlined />}
                onClick={() => dashboard.openOrderChat(order.id, order.expert.id)}
              >
                Написать
              </AppButton>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default OrderBids;
