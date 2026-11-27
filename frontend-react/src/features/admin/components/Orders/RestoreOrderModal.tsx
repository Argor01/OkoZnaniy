import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Descriptions, Empty, Form, Input, Modal, Select, Spin, Typography, message } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { ordersApi, type OrderRestorationPayload } from '@/features/admin/api/orders';
import { AdminOrder } from '@/features/orders/types/orders';
import { QUERY_KEYS } from '@/features/admin/constants/adminConstants';
import styles from './RestoreOrderModal.module.css';

const moneyLabel = (value: string) => `${Number(value).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`;
const targetLabels: Record<string, string> = { new: 'В ленту', in_progress: 'В работу', revision: 'На доработку' };
const previewKey = (id: number | null) => ['admin-order-restoration', id];

export const OrderRestorationHistory: React.FC<{ orderId: number }> = ({ orderId }) => {
  const query = useQuery({ queryKey: previewKey(orderId), queryFn: () => ordersApi.getRestorationPreview(orderId), refetchOnMount: 'always' });
  if (query.isLoading) return <Spin tip="Загрузка истории" />;
  if (query.isError) return <Alert type="error" showIcon message="Не удалось загрузить историю восстановления" action={<Button onClick={() => void query.refetch()}>Повторить</Button>} />;
  if (!query.data?.history.length) return <Empty description="Заказ ещё не восстанавливали" image={Empty.PRESENTED_IMAGE_SIMPLE} />;
  return <div className={styles.history}>{query.data.history.map(row => <div className={styles.historyEntry} key={row.id}>
    <Typography.Text strong>{targetLabels[row.new_status] || row.new_status}</Typography.Text>
    <p>{dayjs(row.created_at).format('DD.MM.YYYY HH:mm')} · {row.actor_name}</p>
    <p>{row.reason}</p>
    {row.old_deadline !== row.new_deadline && <p>Срок сдачи: {dayjs(row.new_deadline).format('DD.MM.YYYY HH:mm')}</p>}
  </div>)}</div>;
};

interface Props { orderId: number | null; onClose: () => void; onRestored: (order: AdminOrder) => void; }
export const RestoreOrderModal: React.FC<Props> = ({ orderId, onClose, onRestored }) => {
  const [form] = Form.useForm();
  const requestId = useRef('');
  const [submitError, setSubmitError] = useState('');
  const target = Form.useWatch('target_status', form);
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: previewKey(orderId), queryFn: () => ordersApi.getRestorationPreview(orderId!), enabled: orderId !== null, refetchOnMount: 'always', staleTime: 0 });
  const preview = query.data;
  const mutation = useMutation({
    mutationFn: (payload: OrderRestorationPayload) => ordersApi.restoreOrder(orderId!, payload), retry: false,
    onSuccess: async response => {
      message.success(response.already_applied ? 'Это восстановление уже выполнено; данные обновлены' : 'Заказ восстановлен');
      for (const key of [QUERY_KEYS.ADMIN_ORDERS, QUERY_KEYS.ADMIN_PROBLEM_ORDERS, ['director-orders-report'], ['user-orders'], ['inactive-user-orders'], ['available-orders'], ['orders-feed'], ['order'], previewKey(orderId)]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
      onRestored(response.order); onClose();
    },
    onError: (error: any) => {
      const detail = error?.response?.data?.detail;
      setSubmitError(typeof detail === 'string' ? detail : 'Не удалось подтвердить результат операции. Обновите проверку; повторное подтверждение с теми же данными не создаст второе восстановление.');
      if (error?.response?.status === 409) void query.refetch();
    },
  });
  useEffect(() => {
    form.resetFields(); requestId.current = orderId === null ? '' : crypto.randomUUID(); setSubmitError(''); mutation.reset();
  }, [orderId]);
  useEffect(() => {
    if (!preview || preview.order.id !== orderId) return;
    const current = form.getFieldValue('target_status');
    if (!current) form.setFieldValue('target_status', preview.allowed_targets[0]?.value);
    else if (!preview.allowed_targets.some(item => item.value === current)) form.setFieldValue('target_status', undefined);
  }, [preview, orderId, form]);
  const submit = async () => {
    if (!preview?.can_restore || query.isError || query.isFetching || mutation.isPending) return;
    try {
      const values = await form.validateFields(); setSubmitError('');
      const payload: OrderRestorationPayload = { request_id: requestId.current, target_status: values.target_status, reason: values.reason.trim(), preview_token: preview.preview_token };
      if (values.deadline) payload.deadline = dayjs(values.deadline).toISOString();
      mutation.mutate(payload);
    } catch { /* Form renders its own validation messages. */ }
  };
  return <Modal centered open={orderId !== null} title={`Восстановить заказ №${orderId ?? ''}`} width={640} className={styles.modal}
    maskClosable={!mutation.isPending} closable={!mutation.isPending} keyboard={!mutation.isPending}
    onCancel={() => { if (!mutation.isPending) onClose(); }}
    footer={[
      <Button key="cancel" onClick={onClose} disabled={mutation.isPending}>Отмена</Button>,
      <Button key="restore" type="primary" onClick={submit} loading={mutation.isPending} disabled={!preview?.can_restore || query.isError || query.isFetching}>Подтвердить восстановление</Button>,
    ]}>
    {query.isLoading ? <div className={styles.loading}><Spin /><p>Проверяем заказ и резерв…</p></div> : query.isError ?
      <Alert type="error" showIcon message="Проверка заказа недоступна" description="Без проверки восстановление заблокировано." action={<Button onClick={() => void query.refetch()}>Повторить</Button>} /> : preview ? <>
      <Descriptions column={1} size="small" className={styles.summary}>
        <Descriptions.Item label="Заказ">{preview.order.title || `№${preview.order.id}`}</Descriptions.Item>
        <Descriptions.Item label="Заказчик">{preview.order.client.name}</Descriptions.Item>
        <Descriptions.Item label="Исполнитель">{preview.order.expert?.name || 'Не назначен'}</Descriptions.Item>
        <Descriptions.Item label="Текущий срок">{preview.order.deadline ? dayjs(preview.order.deadline).format('DD.MM.YYYY HH:mm') : 'Не указан'}</Descriptions.Item>
        <Descriptions.Item label="Сохранённый резерв">{moneyLabel(preview.active_hold)}</Descriptions.Item>
        {Number(preview.refunded_amount) > 0 && <Descriptions.Item label="Возвращено заказчику">{moneyLabel(preview.refunded_amount)}</Descriptions.Item>}
      </Descriptions>
      {preview.blockers.length > 0 ? <Alert type="warning" showIcon message="Восстановление заблокировано" description={<ul className={styles.blockers}>{preview.blockers.map(item => <li key={item}>{item}</li>)}</ul>} /> :
        <Alert type="info" showIcon message="Без движения денег" description={preview.financial_note} />}
      {submitError && <Alert type="error" showIcon message={submitError} className={styles.alert} />}
      <Form form={form} layout="vertical" className={styles.form} disabled={mutation.isPending || !preview.can_restore}>
        <Form.Item name="target_status" label="Куда вернуть заказ" rules={[{ required: true, message: 'Выберите статус восстановления.' }]}>
          <Select options={preview.allowed_targets} />
        </Form.Item>
        {target === 'new' && <p>Заказ снова появится в ленте, дата публикации обновится. Номер, переписка и вложения сохранятся.</p>}
        <Form.Item name="reason" label="Причина восстановления" rules={[{ required: true, whitespace: true, message: 'Укажите причину восстановления.' }, { max: 2000, message: 'Не более 2000 символов.' }]}>
          <Input.TextArea aria-label="Причина восстановления" rows={3} maxLength={2000} showCount placeholder="Почему отмену нужно исправить?" />
        </Form.Item>
        <Form.Item name="deadline" label="Новый срок сдачи (по времени вашего устройства)"
          extra={preview.deadline_required ? 'Старый срок истёк. Для продолжения работы необходим новый срок.' : 'Необязательно: оставьте пустым, чтобы сохранить текущий срок.'}
          rules={[{ required: preview.deadline_required, message: 'Укажите новый срок сдачи.' }, { validator: async (_, value) => { if (value && (!dayjs(value).isValid() || !dayjs(value).isAfter(dayjs()))) throw new Error('Срок должен быть в будущем.'); } }]}>
          <Input aria-label="Новый срок сдачи (по времени вашего устройства)" type="datetime-local" step={60} />
        </Form.Item>
      </Form>
      <p className={styles.note}>Причина и сотрудник будут записаны в историю. Заказчик и исполнитель получат уведомления. Чат и файлы не удаляются.</p>
      <Button type="link" disabled={mutation.isPending || query.isFetching} onClick={() => void query.refetch()}>Обновить проверку</Button>
    </> : null}
  </Modal>;
};
