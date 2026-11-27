import React, { useMemo, useState } from 'react';
import { Alert, Button, Card, DatePicker, Input, Modal, Select, Space, Table, Tag, Typography, message } from 'antd';
import { DownloadOutlined, HistoryOutlined, UndoOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import apiClient from '@/api/client';
import type { Order } from '@/features/orders/types/orders';
import { ORDER_STATUS_LABELS, ORDER_STATUS_COLORS } from '@/utils/constants';
import { createExcelWorkbook } from '@/utils/xlsx';
import { RestoreOrderModal, OrderRestorationHistory } from '@/features/admin/components/Orders/RestoreOrderModal';
const cash = (value?: string | number | null) => value == null ? 'Не согласовано' : Number(value).toLocaleString('ru-RU', { style: 'currency', currency: 'RUB' });
const partnerName = (o: Order) => {
  if (!o.partner) return 'Не указан';
  return [o.partner.first_name, o.partner.last_name]
    .map(name => name?.trim())
    .filter(Boolean)
    .join(' ') || 'Имя и фамилия не указаны';
};
const excelMoney = (value?: string | number | null) => value == null || !Number.isFinite(Number(value)) ? 'Не согласовано' : Number(value);
export default function OrdersReport() {
  const [restoreOrderId, setRestoreOrderId] = useState<number | null>(null);
  const [historyOrderId, setHistoryOrderId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [dates, setDates] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [exporting, setExporting] = useState(false);
  const { data = [], isLoading, isFetching, isError, refetch } = useQuery<Order[]>({ queryKey: ['director-orders-report'],
    queryFn: async () => (await apiClient.get('/users/admin_order_report/')).data });
  const rows = useMemo(() => data.filter(o => {
    const q = search.trim().toLowerCase().replace(/^[#№]/, '');
    return (!q || String(o.id) === q || [o.title, o.client?.username, o.expert?.username].some(v => v?.toLowerCase().includes(q)))
      && (!status || o.status === status)
      && (!dates?.[0] || !dayjs(o.created_at).isBefore(dates[0].startOf('day')))
      && (!dates?.[1] || !dayjs(o.created_at).isAfter(dates[1].endOf('day')));
  }), [data, search, status, dates]);
  const handleExport = async () => {
    if (isFetching || isError || exporting || !rows.length) return;
    setExporting(true);
    try {
      // Let React paint the loading state before creating the workbook.
      await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      const bytes = createExcelWorkbook(
        ['Номер заказа', 'Название', 'Опубликован', 'Клиент', 'Партнер', 'Автор', 'Статус', 'Ставка автора', 'Комиссия 25%', 'Цена клиенту', 'Оплачено'],
        rows.map(o => [o.id, o.title, dayjs(o.created_at).format('DD.MM.YYYY HH:mm'),
          o.client?.username || 'Не указан', partnerName(o), o.expert?.username || 'Не выбран',
          ORDER_STATUS_LABELS[o.status] || o.status, excelMoney(o.agreed_quote?.author_amount),
          excelMoney(o.agreed_quote?.service_fee), excelMoney(o.agreed_quote?.client_amount), excelMoney(o.paid_amount)])
      );
      const href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const link = document.createElement('a');
      const period = dates?.[0] && dates?.[1] ? `${dates[0].format('DD.MM.YYYY')}-${dates[1].format('DD.MM.YYYY')}` : 'За_весь_период';
      try {
        link.href = href;
        link.download = `Заказы_${period}.xlsx`;
        document.body.appendChild(link);
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      }
      message.success(`Экспортировано заказов: ${rows.length}`);
    } catch {
      message.error('Не удалось выгрузить заказы. Попробуйте ещё раз.');
    } finally {
      setExporting(false);
    }
  };
  const choosePeriod = (period: string) => {
    const now = dayjs();
    const monday = now.subtract((now.day() + 6) % 7, 'day').startOf('day');
    const presets: Record<string, [Dayjs, Dayjs]> = {
      today: [now.startOf('day'), now.endOf('day')],
      yesterday: [now.subtract(1, 'day').startOf('day'), now.subtract(1, 'day').endOf('day')],
      week: [monday, monday.add(6, 'day').endOf('day')],
      month: [now.startOf('month'), now.endOf('month')],
      lastMonth: [now.subtract(1, 'month').startOf('month'), now.subtract(1, 'month').endOf('month')],
      year: [now.startOf('year'), now.endOf('year')],
      lastYear: [now.subtract(1, 'year').startOf('year'), now.subtract(1, 'year').endOf('year')],
    };
    setDates(presets[period]);
  };
  return <Card title="Заказы и согласованные суммы">
    <Typography.Paragraph type="secondary">Ставка автора и сервисный сбор показаны раздельно. Цена для клиента не включает комиссию банка при пополнении; оплаченная сумма не равна доходу партнёра.</Typography.Paragraph>
    <Space wrap style={{ marginBottom: 12 }}>
      <Input aria-label="Поиск заказа" placeholder="Номер, название, клиент или автор" value={search} onChange={e => setSearch(e.target.value)} style={{ width: 280 }} />
      <Select aria-label="Статус заказа" allowClear placeholder="Все статусы" style={{ width: 200 }} value={status} onChange={setStatus} options={Object.entries(ORDER_STATUS_LABELS).map(([value, label]) => ({ value, label }))} />
      <Button onClick={() => refetch()}>Обновить</Button>
    </Space>
    <div style={{ marginBottom: 12 }}>
      <Space wrap>
        <DatePicker.RangePicker value={dates} onChange={setDates} format="DD.MM.YYYY" placeholder={['Дата публикации с', 'Дата публикации по']} style={{ maxWidth: '100%' }} />
        <Button type="primary" icon={<DownloadOutlined />} onClick={handleExport} loading={exporting} disabled={isFetching || isError || !rows.length}>Экспорт в Excel</Button>
      </Space>
    </div>
    <Space wrap size={[8, 8]} style={{ marginBottom: 12 }}>
      {Object.entries({ today: 'Сегодня', yesterday: 'Вчера', week: 'Эта неделя', month: 'Этот месяц', lastMonth: 'Прошлый месяц', year: 'Этот год', lastYear: 'Прошлый год' }).map(([key, label]) =>
        <Button key={key} size="small" onClick={() => choosePeriod(key)}>{label}</Button>
      )}
    </Space>
    <Typography.Paragraph type="secondary">Excel (.xlsx): все заказы за выбранный период публикации, с учётом поиска и статуса, со всех страниц. Без дат выгружается весь период.</Typography.Paragraph>
    {isError ? <Alert type="error" showIcon message="Не удалось загрузить заказы" action={<Button onClick={() => refetch()}>Повторить</Button>} /> :
    <Table<Order> rowKey="id" dataSource={rows} loading={isLoading} scroll={{ x: 1740 }} pagination={{ pageSize: 20, showSizeChanger: true, showTotal: n => `Заказов: ${n}` }} columns={[
      { title: 'Заказ', key: 'order', width: 240, render: (_, o) => <Link to={`/orders/${o.id}`}>#{o.id} · {o.title}</Link> },
      { title: 'Опубликован', dataIndex: 'created_at', width: 155, render: value => dayjs(value).format('DD.MM.YYYY HH:mm') },
      { title: 'Клиент', key: 'client', render: (_, o) => o.client?.username || 'Не указан' },
      { title: 'Партнер', key: 'partner', width: 180, render: (_, o) => partnerName(o) },
      { title: 'Автор', key: 'expert', render: (_, o) => o.expert?.username || 'Не выбран' },
      { title: 'Статус', dataIndex: 'status', render: value => <Tag color={ORDER_STATUS_COLORS[value]}>{ORDER_STATUS_LABELS[value] || value}</Tag> },
      { title: 'Ставка автора', key: 'author', render: (_, o) => cash(o.agreed_quote?.author_amount) },
      { title: 'Комиссия 25%', key: 'fee', render: (_, o) => cash(o.agreed_quote?.service_fee) },
      { title: 'Цена клиенту', key: 'total', render: (_, o) => cash(o.agreed_quote?.client_amount) },
      { title: 'Оплачено', dataIndex: 'paid_amount', render: value => cash(value) },
      { title: 'Действия', key: 'actions', width: 168, fixed: 'right', render: (_, o) => <Space direction="vertical" size={4}>
        {['cancelled', 'canceled'].includes(o.status) && <Button icon={<UndoOutlined />} style={{ minHeight: 44 }} onClick={() => setRestoreOrderId(o.id)}>Восстановить</Button>}
        <Button type="text" icon={<HistoryOutlined />} style={{ minHeight: 44 }} onClick={() => setHistoryOrderId(o.id)} aria-label={`История восстановления заказа ${o.id}`}>История</Button>
      </Space> },
    ]} />}
    <RestoreOrderModal orderId={restoreOrderId} onClose={() => setRestoreOrderId(null)} onRestored={() => { void refetch(); }} />
    <Modal centered open={historyOrderId !== null} title={`История восстановления заказа №${historyOrderId ?? ''}`} onCancel={() => setHistoryOrderId(null)} footer={<Button style={{ minHeight: 44 }} onClick={() => setHistoryOrderId(null)}>Закрыть</Button>}>
      {historyOrderId !== null && <OrderRestorationHistory orderId={historyOrderId} />}
    </Modal>
  </Card>;
}
