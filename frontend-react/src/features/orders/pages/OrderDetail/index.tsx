import React from 'react';
import { useParams } from 'react-router-dom';
import { Typography, Space, Tag, Spin, Modal, Input, Button, Upload, message } from 'antd';
import {
  ArrowLeftOutlined,
  StarFilled,
  MessageOutlined,
} from '@ant-design/icons';
import BidModal from '../../components/BidModal';
import EditOrderModal from '../../components/Modals/EditOrderModal';
import { AppButton, AppCard } from '@/components/ui';
import { useOrderDetail } from './hooks/useOrderDetail';
import { ordersApi } from '@/features/orders/api/orders';
import OrderHeader from './OrderHeader';
import OrderContent from './OrderContent';
import { formatUserName } from '@/utils/formatters';
import OrderBids from './OrderBids';
import OrderTimeline from '@/features/orders/components/OrderTimeline';
import styles from '../OrderDetail.module.css';

const { Title, Text } = Typography;

const OrderDetail: React.FC = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const [clientReviewOpen, setClientReviewOpen] = React.useState(false);
  const [clientReviewRating, setClientReviewRating] = React.useState(5);
  const [clientReviewComment, setClientReviewComment] = React.useState('');
  const [clientReviewSubmitting, setClientReviewSubmitting] = React.useState(false);
  const clientReviewPromptedRef = React.useRef(false);
  const {
    isMobile,
    bidModalVisible, setBidModalVisible,
    reviewActionLoading,
    revisionModalOpen, setRevisionModalOpen,
    revisionComment, setRevisionComment,
    revisionSubmitting,
    reviewModalOpen, setReviewModalOpen,
    reviewRating, setReviewRating,
    reviewComment, setReviewComment,
    reviewSubmitting,
    assigningExpertId,
    uploadingFiles,
    dragActive,
    openingBidModal, setOpeningBidModal,
    editOrderModalVisible, setEditOrderModalVisible,
    userProfile,
    order, isLoading,
    currentUserBid,
    bids, bidsLoading,
    userHasBid,
    refreshOrderWithLists,
    handleConfirmReviewAndApprove,
    handleApproveWithoutReview,
    handleConfirmRevisionFromCard,
    revisionFiles,
    setRevisionFiles,
    handleRejectFromCard,
    handleAssignExpert,
    handleAcceptAssignment,
    handleDeclineAssignment,
    handleDownloadFile,
    handlePayRemaining,
    payRemainingLoading,
    handleDeleteOrderFile,
    handleDrag,
    handleDrop,
    handleFileInput,
    handleTaskFileInput,
    handleTaskFileDrop,
    navigate,
    location,
  } = useOrderDetail(orderId);

  const [deliveredFileIds, setDeliveredFileIds] = React.useState<number[]>([]);
  const [deliveredFilesResolved, setDeliveredFilesResolved] = React.useState(false);
  const [viewedDeliveredIds, setViewedDeliveredIds] = React.useState<Set<number>>(new Set());
  const handleDeliveredFilesResolved = React.useCallback((ids: number[]) => {
    setDeliveredFilesResolved(true);
    setDeliveredFileIds((prev) => (
      prev.length === ids.length && prev.every((v, i) => v === ids[i]) ? prev : ids
    ));
  }, []);
  React.useEffect(() => {
    const currentUserId = Number(userProfile?.id ?? 0);
    const expertId = Number(order?.expert?.id ?? (order as any)?.expert_id ?? 0);
    if (
      !order ||
      currentUserId <= 0 ||
      currentUserId !== expertId ||
      order.status !== 'completed' ||
      order.client_review ||
      clientReviewPromptedRef.current
    ) return;
    clientReviewPromptedRef.current = true;
    setClientReviewRating(5);
    setClientReviewComment('');
    setClientReviewOpen(true);
  }, [order, userProfile?.id]);

  const handleDeliveredFileViewed = React.useCallback((id: number) => {
    setViewedDeliveredIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  // Сервер возвращает сюда, если работу открыли до полной оплаты.
  // Без пояснения это выглядит как самопроизвольный переход.
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment_required') !== '1') return;
    const owed = Number(params.get('remaining') || 0);
    message.warning(
      owed > 0
        ? 'Работа станет доступна после полной оплаты. Осталось внести '
          + owed.toLocaleString('ru-RU') + ' \u20bd.'
        : 'Работа станет доступна после полной оплаты заказа.',
      6,
    );
    params.delete('payment_required');
    params.delete('remaining');
    const rest = params.toString();
    window.history.replaceState(
      {}, '', window.location.pathname + (rest ? `?${rest}` : ''),
    );
  }, []);

  if (isLoading) {
    return (
      <div className={styles.centered}>
        <Spin size="large" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className={styles.notFound}>
        <Title level={3}>Заказ не найден</Title>
        <AppButton variant="primary" onClick={() => navigate('/orders')}>
          Вернуться к заказам
        </AppButton>
      </div>
    );
  }

  const currentUserId = Number(userProfile?.id ?? 0);
  const orderClientId = Number(order.client?.id ?? (order as any)?.client_id ?? 0);
  const orderExpertId = Number(order.expert?.id ?? (order as any)?.expert_id ?? 0);
  const isOrderOwner = currentUserId > 0 && currentUserId === orderClientId;
  const isOrderExpert = currentUserId > 0 && currentUserId === orderExpertId;
  const availableActions = order.available_actions;
  const openedFromChat = (location.state as any)?.source === 'order-chat';
  const canSeeDeliveredWorkBlock = currentUserId > 0 && (isOrderOwner || currentUserId === orderExpertId);
  const isAwaitingExpertDecision = order.status === 'awaiting_expert_acceptance';
  const canRespondToAssignment =
    availableActions?.can_accept_assignment ??
    (isOrderExpert && isAwaitingExpertDecision && currentUserBid?.status === 'invited');
  const canReviewWork = availableActions?.can_approve_work ?? (isOrderOwner && order.status === 'review');
  const canRequestRevision = availableActions?.can_request_revision ?? (isOrderOwner && order.status === 'review');
  const canRejectWork = availableActions?.can_reject_work ?? (isOrderOwner && order.status === 'review');
  const canBid = availableActions?.can_bid ?? (
    userProfile?.role === 'expert' &&
    !order.expert &&
    !userHasBid &&
    order.client?.id !== userProfile?.id
  );
  const deliveredWorkReviewed = deliveredFilesResolved
    && deliveredFileIds.length > 0
    && deliveredFileIds.every((id) => viewedDeliveredIds.has(id)
      || order.files?.some((file: any) => Number(file.id) === id && file.client_downloaded_at));

  const expertReview = (() => {
    const raw = (order as any)?.rating ?? (order as any)?.expert_rating;
    const rating = Number((raw as any)?.rating);
    if (!raw || typeof raw !== 'object' || !Number.isFinite(rating) || rating <= 0) return null;
    return {
      rating,
      comment: typeof (raw as any)?.comment === 'string' ? (raw as any).comment : '',
      created_at: (raw as any)?.created_at,
    };
  })();

  const clientRating = (() => {
    const raw = (order.client as any)?.rating ?? (order.client as any)?.average_rating;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return null;
    return value;
  })();

  const clientDisplayName =
    order.client
      ? formatUserName(order.client)
      : order.client_name || 'Неизвестен';

  const getStatusText = (status: string) => {
    const texts: Record<string, string> = {
      new: 'Новый',
      awaiting_expert_acceptance: 'Ожидает ответа эксперта',
      in_progress: 'В работе',
      review: 'На проверке',
      revision: 'Доработка',
      completed: 'Завершен',
      cancelled: 'Отменен',
      ready_work_transfer: 'Передача готовой работы',
    };
    return texts[status] || status;
  };

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      new: 'purple',
      awaiting_expert_acceptance: 'blue',
      in_progress: 'orange',
      review: 'purple',
      revision: 'gold',
      completed: 'green',
      cancelled: 'red',
    };
    return colors[status] || 'default';
  };

  return (
    <div className={styles.page}>
      <div className={styles.pageInner}>
        <AppButton
          icon={<ArrowLeftOutlined />}
          onClick={() => {
            const from = (location.state as any)?.from;
            if (typeof from === 'string' && from.length > 0) {
              navigate(from);
              return;
            }
            navigate(-1);
          }}
          className={styles.backButton}
          size={isMobile ? 'middle' : 'large'}
        >
          Назад
        </AppButton>

        <AppCard className={styles.mainCard}>
          <Space direction="vertical" size={0} className={`${styles.fullWidth} ${styles.orderContent}`}>
            <OrderHeader
              order={order}
              availableActions={availableActions}
              orderId={orderId!}
              isMobile={isMobile}
              isOrderOwner={isOrderOwner}
              isOrderExpert={isOrderExpert}
              clientDisplayName={clientDisplayName}
              clientRoleLabel="Заказчик"
              clientRating={clientRating}
              onBack={() => navigate(-1)}
              onEditOrder={() => setEditOrderModalVisible(true)}
            />

            {(isOrderOwner || isOrderExpert) && (
              <div className={styles.sectionBlock}>
                <OrderTimeline order={order} onReviewClick={() => {
                  if (!deliveredWorkReviewed) {
                    Modal.warning({ title: 'Сначала скачайте работу', content: 'Скачайте все файлы готовой работы, затем нажмите итоговую кнопку «Подтвердить выполнение».' });
                    return;
                  }
                  setReviewModalOpen(true);
                }} />
              </div>
            )}

            {isOrderOwner && order.paid_amount != null && (
              <div className={styles.sectionBlock}>
                <Text>Внесено по заказу: <Text strong>{Number(order.paid_amount).toLocaleString('ru-RU')} ₽</Text></Text>
              </div>
            )}

            <OrderContent
              order={order}
              availableActions={availableActions}
              isMobile={isMobile}
              isOrderOwner={isOrderOwner}
              isOrderExpert={isOrderExpert}
              canSeeDeliveredWorkBlock={canSeeDeliveredWorkBlock}
              uploadingFiles={uploadingFiles}
              dragActive={dragActive}
              userProfileId={currentUserId}
              onDrag={handleDrag}
              onDrop={handleDrop}
              onFileInput={handleFileInput}
              onTaskFileInput={handleTaskFileInput}
              onTaskFileDrop={handleTaskFileDrop}
              onDownloadFile={handleDownloadFile}
              onDeleteOrderFile={handleDeleteOrderFile}
              onDeliveredFilesResolved={handleDeliveredFilesResolved}
              onDeliveredFileViewed={handleDeliveredFileViewed}
            />

            {isOrderExpert && Number(order.expert_reserved || 0) > 0 && (
              <div className={styles.sectionBlock}>
                <Text type="success">
                  По заказу за вами зарезервировано{' '}
                  <Text strong>
                    {Number(order.expert_reserved).toLocaleString('ru-RU')} ₽
                  </Text>
                  {order.expert_payout_after
                    ? `. Заказчик работу принял — деньги станут доступны к выводу `
                      + new Date(order.expert_payout_after).toLocaleDateString('ru-RU')
                      + '.'
                    : '. Деньги уже переведены вам и заморожены — они станут '
                      + 'доступны к выводу, когда заказчик примет работу.'}
                </Text>
              </div>
            )}

            {(canReviewWork || canRequestRevision || canRejectWork) ? (
              <div className={styles.sectionBlock}>
                {Number(order.remaining_payment || 0) > 0 && (
                  <div style={{ marginBottom: 12 }}>
                    <Text type="warning" style={{ display: 'block', marginBottom: 8 }}>
                      По заказу внесена предоплата. Чтобы принять работу, нужно
                      доплатить остаток — {Number(order.remaining_payment).toLocaleString('ru-RU')} ₽.
                    </Text>
                    <AppButton
                      variant="primary"
                      loading={payRemainingLoading}
                      onClick={handlePayRemaining}
                    >
                      Доплатить {Number(order.remaining_payment).toLocaleString('ru-RU')} ₽
                    </AppButton>
                  </div>
                )}
                {!deliveredWorkReviewed && (
                  <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
                    Скачайте работу и проверьте результат — после этого станут доступны «Подтвердить выполнение» и «Отклонить». Отправить на доработку можно сразу, не скачивая: например, если файл не открывается или прислали не то.
                  </Text>
                )}
                <Space className={styles.reviewActionsRow} wrap>
                  <AppButton
                    variant="success"
                    loading={reviewActionLoading === 'approve'}
                    disabled={
                      !canReviewWork
                      || !deliveredWorkReviewed
                      || Number(order.remaining_payment || 0) > 0
                    }
                    onClick={() => setReviewModalOpen(true)}
                  >
                    Подтвердить выполнение
                  </AppButton>
                  <AppButton
                    variant="secondary"
                    loading={reviewActionLoading === 'revision'}
                    disabled={!canRequestRevision}
                    onClick={() => setRevisionModalOpen(true)}
                  >
                    На доработку
                  </AppButton>
                  <AppButton
                    variant="danger"
                    loading={reviewActionLoading === 'reject'}
                    disabled={!canRejectWork || !deliveredWorkReviewed}
                    onClick={handleRejectFromCard}
                  >
                    Отклонить
                  </AppButton>
                </Space>
              </div>
            ) : null}

            {canRespondToAssignment ? (
              <Space className={`${styles.reviewActionsRow} ${styles.sectionBlock}`} wrap>
                <AppButton
                  variant="success"
                  loading={reviewActionLoading === 'accept_assignment'}
                  onClick={handleAcceptAssignment}
                >
                  Принять заказ
                </AppButton>
                <AppButton
                  variant="danger"
                  loading={reviewActionLoading === 'decline_assignment'}
                  onClick={handleDeclineAssignment}
                >
                  Отклонить заказ
                </AppButton>
              </Space>
            ) : null}

            {isOrderExpert && order.status === 'completed' && !order.client_review ? (
              <div className={styles.sectionBlock}>
                <AppButton variant="primary" onClick={() => setClientReviewOpen(true)}>
                  Оставить отзыв о клиенте
                </AppButton>
              </div>
            ) : null}

            {canBid && (
              <div className={`${styles.bidAction} ${styles.sectionBlock}`}>
                <AppButton
                  variant="primary"
                  size="large"
                  onClick={() => {
                    setOpeningBidModal(true);
                    setBidModalVisible(true);
                  }}
                  className={styles.bidButton}
                  loading={openingBidModal}
                  disabled={openingBidModal}
                >
                  Откликнуться на заказ
                </AppButton>
              </div>
            )}

            {userHasBid && currentUserBid?.status === 'active' && order.status === 'new' && !order.expert && (
              <div className={`${styles.bidAction} ${styles.sectionBlock}`}>
                <AppButton
                  variant="primary"
                  onClick={() => setBidModalVisible(true)}
                >
                  Изменить ставку
                </AppButton>
              </div>
            )}

            {userHasBid && currentUserBid?.status !== 'rejected' && currentUserBid?.status !== 'cancelled' && (
              <div className={`${styles.statusTagWrap} ${styles.sectionBlock}`}>
                <Tag
                  color={currentUserBid?.status === 'invited' ? 'blue' : currentUserBid?.status === 'accepted' ? 'green' : 'success'}
                  className={styles.statusTagLarge}
                >
                  {currentUserBid?.status === 'invited'
                    ? 'Заказчик выбрал вас'
                    : currentUserBid?.status === 'accepted'
                      ? 'Вы приняты исполнителем по этому заказу'
                      : 'Вы уже откликнулись на этот заказ'}
                </Tag>
              </div>
            )}

            <OrderBids
              order={order}
              bids={bids}
              bidsLoading={bidsLoading}
              isMobile={isMobile}
              isOrderOwner={isOrderOwner}
              viewerRole={userProfile?.role}
              openedFromChat={openedFromChat}
              assigningExpertId={assigningExpertId}
              expertReview={expertReview}
              onAssignExpert={handleAssignExpert}
            />
          </Space>
        </AppCard>
      </div>

      <BidModal
        visible={bidModalVisible}
        onClose={() => {
          setBidModalVisible(false);
          setOpeningBidModal(false);
        }}
        onBidSubmitted={async () => {
          setOpeningBidModal(false);
          await refreshOrderWithLists();
        }}
        orderId={order.id}
        orderTitle={order.title}
        orderBudget={order.budget ? Number(order.budget) : undefined}
        existingBid={currentUserBid && currentUserBid.status === 'active' ? currentUserBid : null}
      />

      <Modal
        open={revisionModalOpen}
        centered
        onCancel={() => {
          if (revisionSubmitting) return;
          setRevisionModalOpen(false);
          setRevisionComment('');
          setRevisionFiles([]);
        }}
        title="Отправить на доработку"
        okText="Отправить"
        cancelText="Отмена"
        onOk={handleConfirmRevisionFromCard}
        okButtonProps={{ loading: revisionSubmitting, disabled: !revisionComment.trim() }}
      >
        <Input.TextArea
          rows={4}
          placeholder="Опишите, что нужно исправить"
          value={revisionComment}
          onChange={(e) => setRevisionComment(e.target.value)}
          maxLength={2000}
        />
        <Upload
          multiple
          beforeUpload={(file) => {
            // Загружаем сами при отправке, а не по выбору файла.
            setRevisionFiles((prev) => [...prev, file]);
            return false;
          }}
          onRemove={(file) => {
            setRevisionFiles((prev) => prev.filter((f) => f !== (file as unknown as File)));
          }}
          fileList={revisionFiles.map((f, i) => ({
            uid: String(i),
            name: f.name,
            status: 'done' as const,
          }))}
        >
          <AppButton variant="secondary" style={{ marginTop: 12 }}>
            Прикрепить файлы
          </AppButton>
        </Upload>
      </Modal>

      <Modal
        open={reviewModalOpen}
        centered
        onCancel={() => {
          if (reviewSubmitting) return;
          setReviewModalOpen(false);
          setReviewRating(5);
          setReviewComment('');
        }}
        title="Подтвердить выполнение заказа"
        footer={null}
      >
        <Space direction="vertical" size={16} className={styles.fullWidth}>
          <div>
            <Text strong>Ваша оценка</Text>
            <div className={styles.reviewStarsRow}>
              {[1, 2, 3, 4, 5].map((star) => (
                <Button
                  key={star}
                  type="text"
                  icon={<StarFilled style={{ color: star <= reviewRating ? '#faad14' : '#d9d9d9' }} />}
                  onClick={() => setReviewRating(star)}
                />
              ))}
            </div>
          </div>
          <div>
            <Text strong>Комментарий</Text>
            <Input.TextArea
              rows={4}
              placeholder="Напишите пару слов о работе исполнителя"
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              maxLength={2000}
            />
          </div>
          <Space wrap>
            <AppButton variant="primary" onClick={handleConfirmReviewAndApprove} loading={reviewSubmitting}>
              Подтвердить и оставить отзыв
            </AppButton>
            <AppButton variant="secondary" onClick={handleApproveWithoutReview} loading={reviewSubmitting}>
              Подтвердить без отзыва
            </AppButton>
          </Space>
        </Space>
      </Modal>

      <Modal
        open={clientReviewOpen}
        centered
        title="Отзыв о клиенте"
        footer={null}
        onCancel={() => !clientReviewSubmitting && setClientReviewOpen(false)}
      >
        <Space direction="vertical" size={16} className={styles.fullWidth}>
          <div>
            <Text strong>Оценка клиента</Text>
            <div className={styles.reviewStarsRow}>
              {[1, 2, 3, 4, 5].map((star) => (
                <Button key={star} type="text" icon={<StarFilled style={{ color: star <= clientReviewRating ? '#faad14' : '#d9d9d9' }} />} onClick={() => setClientReviewRating(star)} />
              ))}
            </div>
          </div>
          <Input.TextArea rows={4} placeholder="Как проходило взаимодействие с клиентом" value={clientReviewComment} onChange={(e) => setClientReviewComment(e.target.value)} maxLength={2000} />
          <AppButton
            variant="primary"
            loading={clientReviewSubmitting}
            onClick={async () => {
              if (!orderId) return;
              try {
                setClientReviewSubmitting(true);
                await ordersApi.createClientReview(Number(orderId), clientReviewRating, clientReviewComment.trim());
                await refreshOrderWithLists();
                setClientReviewOpen(false);
                setClientReviewComment('');
                message.success('Отзыв о клиенте сохранён');
              } catch (e: any) {
                message.error(e?.response?.data?.error || e?.response?.data?.detail || 'Не удалось сохранить отзыв');
              } finally {
                setClientReviewSubmitting(false);
              }
            }}
          >
            Сохранить отзыв
          </AppButton>
        </Space>
      </Modal>

      <EditOrderModal
        visible={editOrderModalVisible}
        onClose={() => setEditOrderModalVisible(false)}
        order={order}
        onSuccess={async () => {
          await refreshOrderWithLists();
          setEditOrderModalVisible(false);
        }}
      />
    </div>
  );
};

export default OrderDetail;
