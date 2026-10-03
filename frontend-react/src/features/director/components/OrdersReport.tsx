import React, { useMemo, useState } from 'react';
import { Alert, Button, Card, DatePicker, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import apiClient from '@/api/client';
import type { Order } from '@/features/orders/types/orders';
import { ORDER_STATUS_LABELS, ORDER_STATUS_COLORS } from '@/utils/constants';
const cash = (value?: string | number | null) => value == null ? 'Не согласовано' : Number(value).toLocaleString('ru-RU', { style: 'currency', currency: 'RUB' });
export default function OrdersReport() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [dates, setDates] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const { data = [], isLoading, isError, refetch } = useQuery<Order[]>({ queryKey: ['director-orders-report'],
    queryFn: async () => (await apiClient.get('/users/admin_order_report/')).data });
  const rows = useMemo(() => data.filter(o => {
    const q = search.trim().toLowerCase().replace(/^[#№]/, '');
    return (!q || String(o.id) === q || [o.title, o.client?.username, o.expert?.username].some(v => v?.toLowerCase().includes(q)))
      && (!status || o.status === status)
      && (!dates?.[0] || !dayjs(o.created_at).isBefore(dates[0].startOf('day')))
      && (!dates?.[1] || !dayjs(o.created_at).isAfter(dates[1].endOf('day')));
  }), [data, search, status, dates]);
  return <Card title="Заказы и согласованные суммы">
    <Typography.Paragraph type="secondary">Ставка автора и сервисный сбор показаны раздельно. Цена для клиента не включает комиссию банка при пополнении; оплаченная сумма не равна доходу партнёра.</Typography.Paragraph>
    <Space wrap style={{ marginBottom: 20 }}>
      <Input aria-label="Поиск заказа" placeholder="Номер, название, клиент или автор" value={search} onChange={e => setSearch(e.target.value)} style={{ width: 280 }} />
      <Select aria-label="Статус заказа" allowClear placeholder="Все статусы" style={{ width: 200 }} value={status} onChange={setStatus} options={Object.entries(ORDER_STATUS_LABELS).map(([value, label]) => ({ value, label }))} />
      <DatePicker.RangePicker value={dates} onChange={setDates} format="DD.MM.YYYY" />
      <Button onClick={() => refetch()}>Обновить</Button>
    </Space>
    {isError ? <Alert type="error" showIcon message="Не удалось загрузить заказы" action={<Button onClick={() => refetch()}>Повторить</Button>} /> :
    <Table<Order> rowKey="id" dataSource={rows} loading={isLoading} scroll={{ x: 1320 }} pagination={{ pageSize: 20, showSizeChanger: true, showTotal: n => `Заказов: ${n}` }} columns={[
      { title: 'Заказ', key: 'order', width: 240, render: (_, o) => <Link to={`/orders/${o.id}`}>#{o.id} · {o.title}</Link> },
      { title: 'Опубликован', dataIndex: 'created_at', width: 155, render: value => dayjs(value).format('DD.MM.YYYY HH:mm') },
      { title: 'Клиент', key: 'client', render: (_, o) => o.client?.username || 'Не указан' },
      { title: 'Автор', key: 'expert', render: (_, o) => o.expert?.username || 'Не выбран' },
      { title: 'Статус', dataIndex: 'status', render: value => <Tag color={ORDER_STATUS_COLORS[value]}>{ORDER_STATUS_LABELS[value] || value}</Tag> },
      { title: 'Ставка автора', key: 'author', render: (_, o) => cash(o.agreed_quote?.author_amount) },
      { title: 'Сервисный сбор', key: 'fee', render: (_, o) => cash(o.agreed_quote?.service_fee) },
      { title: 'Цена клиенту', key: 'total', render: (_, o) => cash(o.agreed_quote?.client_amount) },
      { title: 'Оплачено', dataIndex: 'paid_amount', render: value => cash(value) },
    ]} />}
  </Card>;
}
