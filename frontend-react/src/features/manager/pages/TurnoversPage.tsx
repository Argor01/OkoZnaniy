import React, { useState } from 'react';
import { Alert, Button, Card, Input, Select, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/api/client';
interface Row { key: string; id: number; kind: 'partner' | 'agency'; name: string; username: string | null; status: string; is_active: boolean | null; turnover: string | null; turnover_state: string; }
interface Report { results: Row[]; count: number; partner_count: number; agency_count: number; partner_turnover: string | null; agency_turnover: string | null; missing_prices: number; }
const money = (value: string) => Number(value).toLocaleString('ru-RU', { style: 'currency', currency: 'RUB' });
const agencyStatuses: Record<string, string> = { new: 'Новый', review: 'На рассмотрении', rejected: 'Отказ', accepted: 'Принят' };
export default function TurnoversPage({ userId }: { userId: number }) {
  const [search, setSearch] = useState(''); const [kind, setKind] = useState('all'); const [page, setPage] = useState(1);
  const report = useQuery({ queryKey: ['manager-turnovers', userId], queryFn: async ({ signal }) => (await apiClient.get('/users/manager_turnovers/', { signal })).data as Report, refetchInterval: 15000 });
  // On a failed refresh, don't display stale assignment or financial totals as current.
  const data = report.isError ? undefined : report.data;
  const query = search.trim().toLocaleLowerCase('ru');
  const rows = (data?.results || []).filter(row => (kind === 'all' || row.kind === kind) && (!query || `${row.name} ${row.username || ''}`.toLocaleLowerCase('ru').includes(query)));
  const change = (value: string, filter = false) => { if (filter) setKind(value); else setSearch(value); setPage(1); };
  return <section className="manager-turnovers" aria-labelledby="turnovers-heading">
    <style>{`.manager-turnovers{max-width:1120px;margin:0 auto}.manager-turnovers h1{margin-top:0!important;font-size:32px!important}.manager-turnovers .turnovers-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin:24px 0}.manager-turnovers .summary-label{display:block;color:#596579;font-size:14px;margin-bottom:8px}.manager-turnovers .summary-value{font-size:24px;line-height:1.35;font-weight:600;overflow-wrap:anywhere}.manager-turnovers .summary-description{margin:8px 0 0;color:#596579;font-size:14px;line-height:1.5}.manager-turnovers .turnovers-tools{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:20px}.manager-turnovers .turnovers-search{width:320px;max-width:100%}.manager-turnovers .turnovers-kind{width:180px}.manager-turnovers .ant-btn,.manager-turnovers .ant-input-affix-wrapper,.manager-turnovers .ant-select{min-height:44px}.manager-turnovers .ant-input::placeholder{color:#68758a!important}.manager-turnovers .ant-table-cell{vertical-align:top}.manager-turnovers .entity-name{font-weight:600;overflow-wrap:anywhere}.manager-turnovers .entity-subtitle{margin-top:4px;color:#596579;font-size:14px;overflow-wrap:anywhere}.manager-turnovers .unknown-amount{color:#596579;white-space:normal}.manager-turnovers .turnovers-scroll-hint{display:none}.manager-turnovers .turnovers-table{max-width:100%;outline-offset:4px}.manager-turnovers .method-note{margin:20px 0 0;font-size:14px;line-height:1.6;color:#596579}[data-theme=dark] .manager-turnovers .summary-label,[data-theme=dark] .manager-turnovers .summary-description,[data-theme=dark] .manager-turnovers .entity-subtitle,[data-theme=dark] .manager-turnovers .unknown-amount,[data-theme=dark] .manager-turnovers .method-note,[data-theme=dark] .manager-turnovers .ant-input::placeholder{color:#aeb9cc!important}@media(max-width:840px){.manager-turnovers .turnovers-scroll-hint{display:block;color:#596579;font-size:14px;line-height:1.5;margin:0 0 16px}[data-theme=dark] .manager-turnovers .turnovers-scroll-hint{color:#aeb9cc}}@media(max-width:600px){.manager-turnovers h1{font-size:28px!important}.manager-turnovers .turnovers-summary{grid-template-columns:1fr;gap:12px}.manager-turnovers .ant-card-body{padding:16px}.manager-turnovers .turnovers-search{width:100%}.manager-turnovers .turnovers-kind{flex:1;min-width:140px}}`}</style>
    <Typography.Title level={1} id="turnovers-heading">Обороты</Typography.Title>
    <Typography.Paragraph>Партнёры и агентства, закреплённые за вами. Оборот — стоимость только завершённых сделок за всё время, независимо от покупки или продажи.</Typography.Paragraph>
    <div className="turnovers-summary" aria-live="polite">
      <Card><span className="summary-label">Закреплено за вами</span><div className="summary-value">{data ? data.count : report.isError ? 'Недоступно' : 'Загрузка…'}</div>{data && <p className="summary-description">Партнёры: {data.partner_count} · Агентства: {data.agency_count}</p>}</Card>
      <Card><span className="summary-label">Оборот партнёров за всё время</span><div className="summary-value">{data ? data.partner_turnover === null ? 'Не указаны цены' : money(data.partner_turnover) : report.isError ? 'Недоступен' : 'Загрузка…'}</div><p className="summary-description">Завершённые покупки и продажи рефералов. Не размер комиссии.</p></Card>
      <Card><span className="summary-label">Оборот агентств за всё время</span><div className="summary-value">{data ? data.agency_turnover === null ? 'Не указаны цены' : money(data.agency_turnover) : report.isError ? 'Недоступен' : 'Загрузка…'}</div><p className="summary-description">Завершённые заказы и покупки связанных клиентских аккаунтов.</p></Card>
    </div>
    <Card>
      <div className="turnovers-tools">
        <Input className="turnovers-search" aria-label="Поиск партнёра или агентства" placeholder="Имя, название или логин" allowClear value={search} onChange={event => change(event.target.value)} />
        <Select className="turnovers-kind" aria-label="Тип записи" value={kind} onChange={value => change(value, true)} options={[{ value: 'all', label: 'Все' }, { value: 'partner', label: 'Партнёры' }, { value: 'agency', label: 'Агентства' }]} />
        <Button onClick={() => void report.refetch()} loading={report.isFetching}>Обновить</Button>
      </div>
      {report.isError && <Alert style={{ marginBottom: 16 }} type="error" showIcon message="Не удалось загрузить обороты. Нажмите «Обновить», чтобы повторить." />}
      {!!data?.missing_prices && <Alert style={{ marginBottom: 16 }} type="warning" showIcon message="У некоторых завершённых сделок не указана цена. Их оборот не подменяется нулём — сначала нужно уточнить стоимость." />}
      <p className="turnovers-scroll-hint" id="turnovers-scroll-hint">Таблица прокручивается по горизонтали. Оборот и статус находятся справа.</p>
      <div className="turnovers-table" role="region" aria-label="Обороты закреплённых партнёров и агентств" aria-describedby="turnovers-scroll-hint" tabIndex={0}>
        <Table<Row> rowKey="key" dataSource={rows} loading={report.isPending} scroll={{ x: 820 }} showSorterTooltip={false}
          locale={{ emptyText: report.isError ? 'Данные недоступны' : search.trim() || kind !== 'all' ? 'По выбранным условиям ничего не найдено' : 'За вами пока не закреплены партнёры и агентства' }}
          pagination={{ current: Math.min(page, Math.max(1, Math.ceil(rows.length / 20))), pageSize: 20, total: rows.length, showSizeChanger: false, onChange: setPage, showTotal: total => `Записей: ${total}` }}
          columns={[
            { title: 'Партнёр / агентство', dataIndex: 'name', width: 300, render: (_, row) => <><div className="entity-name">{row.name}</div>{row.username && <div className="entity-subtitle">@{row.username}</div>}</>, sorter: (a, b) => a.name.localeCompare(b.name, 'ru') },
            { title: 'Тип', dataIndex: 'kind', width: 130, render: value => <Tag color={value === 'partner' ? 'purple' : 'blue'}>{value === 'partner' ? 'Партнёр' : 'Агентство'}</Tag> },
            { title: 'Оборот', dataIndex: 'turnover', width: 210, render: value => value === null ? <span className="unknown-amount">Не указана цена</span> : <strong>{money(value)}</strong> },
            { title: 'Статус', key: 'status', width: 180, render: (_, row) => row.kind === 'agency' ? agencyStatuses[row.status] || row.status : !row.is_active ? 'Неактивен' : row.status === 'verified' ? 'Верифицирован' : 'Не верифицирован' },
          ]} />
      </div>
      <p className="method-note">Учитываются только завершённые заказы и завершённые сделки магазина. Стоимость заказа — итоговая цена с учётом скидки, а если она не указана — бюджет; для магазина — цена покупки. У партнёра учитываются сделки его рефералов как заказчиков и исполнителей. Одна сделка считается один раз для каждого партнёра. У агентства учитываются сделки связанного клиентского аккаунта, в том числе размещённые менеджером. Незавершённые, отменённые сделки и бонусы за регистрацию не входят в оборот. Итоги сверху не меняются от поиска.</p>
    </Card>
  </section>;
}
