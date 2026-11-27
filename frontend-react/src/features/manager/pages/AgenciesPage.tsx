import React, { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Modal, Select, Table, Tag, Typography, message } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/api/client';
import AvitoImport from '../components/AvitoImport';
interface Manager { id: number; name: string; active: boolean; }
type AgencyStatus = 'new' | 'review' | 'rejected' | 'accepted';
interface Agency { id: number; name: string; assigned_manager: number | null; manager: Manager | null; client_registered?: boolean; status: AgencyStatus; comments: string; updated_at: string; source?: string; avito_url?: string; city?: string; avito_listings_count?: number; }
interface Values { name: string; assigned_manager?: number; comments?: string; }
const statuses = [
  { value: 'new', label: <Tag color="green">Новый</Tag> },
  { value: 'review', label: <Tag color="gold">На рассмотрении</Tag> },
  { value: 'rejected', label: <Tag color="red">Отказ</Tag> },
  { value: 'accepted', label: <Tag color="blue">Принят</Tag> },
];
const errorMessage = (error: any) => error.response?.data?.detail || 'Не удалось сохранить агентство. Проверьте данные и попробуйте ещё раз.';
export default function AgenciesPage({ userId, onRegister }: { userId: number; onRegister?: (id: number) => void }) {
  const client = useQueryClient();
  const [search, setSearch] = useState(''); const [debounced, setDebounced] = useState(''); const [page, setPage] = useState(1);
  const [source, setSource] = useState<'' | 'avito' | 'manual'>('');
  const [open, setOpen] = useState(false); const [editing, setEditing] = useState<Agency | null>(null);
  const [saving, setSaving] = useState(false); const [savingId, setSavingId] = useState<number | null>(null); const [form] = Form.useForm<Values>();
  const selectedManager = Form.useWatch('assigned_manager', form);
  useEffect(() => { const timer = window.setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300); return () => window.clearTimeout(timer); }, [search]);
  const rows = useQuery({ queryKey: ['manager-agencies', userId, debounced, page, source], queryFn: async () => (await apiClient.get('/users/agencies/', { params: { search: debounced, page, ...(source ? { source } : {}) } })).data as { count: number; results: Agency[] }, refetchInterval: 15000 });
  const managers = useQuery({ queryKey: ['agency-manager-options', userId], queryFn: async () => (await apiClient.get('/users/agencies/managers/')).data as Manager[] });
  const options = (managers.data || []).map(manager => ({ value: manager.id, label: `${manager.name}${manager.id === userId ? ' (это вы)' : ''}${manager.active ? '' : ' (неактивен)'}`, disabled: manager.id !== userId || !manager.active }));
  const rowOptions = (row: Agency) => row.manager && !options.some(option => option.value === row.manager!.id)
    ? [...options, { value: row.manager.id, label: `${row.manager.name} (недоступен)`, disabled: true }] : options;
  const invalidate = () => client.invalidateQueries({ queryKey: ['manager-agencies', userId] });
  const handleError = (error: any) => {
    if ([403, 409].includes(error.response?.status)) { message.warning({ key: 'agency-update', content: errorMessage(error) }); setOpen(false); void invalidate(); }
    else message.error({ key: 'agency-update', content: errorMessage(error) });
  };
  const changeRow = async (row: Agency, values: { assigned_manager?: number; status?: AgencyStatus }) => {
    setSavingId(row.id);
    try { await apiClient.patch(`/users/agencies/${row.id}/`, { ...values, version: row.updated_at }); await invalidate(); message.success({ key: 'agency-update', content: values.assigned_manager !== undefined ? 'Вы назначены менеджером агентства' : 'Статус обновлён' }); }
    catch (error: any) { handleError(error); }
    finally { setSavingId(null); }
  };
  const show = (row: Agency | null) => {
    if (row && row.assigned_manager !== userId) return;
    setEditing(row); form.setFieldsValue({ name: row?.name || '', assigned_manager: row?.assigned_manager ?? undefined, comments: row?.comments || '' }); setOpen(true);
  };
  const save = async () => {
    let values: Values; try { values = await form.validateFields(); } catch { return; }
    setSaving(true);
    try {
      const payload = { name: values.name.trim(), comments: values.comments || '', ...(editing ? { version: editing.updated_at } : { assigned_manager: values.assigned_manager ?? null }) };
      if (editing) await apiClient.patch(`/users/agencies/${editing.id}/`, payload); else await apiClient.post('/users/agencies/', payload);
      message.success({ key: 'agency-update', content: editing ? 'Агентство обновлено' : 'Агентство добавлено' }); setOpen(false); await invalidate();
    } catch (error: any) {
      const data = error.response?.data;
      if (data && ['name','comments','assigned_manager'].some(key => data[key])) form.setFields(Object.entries(data).filter(([key]) => ['name','comments','assigned_manager'].includes(key)).map(([name, errors]) => ({ name: name as keyof Values, errors: Array.isArray(errors) ? errors.map(String) : [String(errors)] })));
      else handleError(error);
    } finally { setSaving(false); }
  };
  return <section className="manager-agencies" aria-labelledby="agencies-heading">
    <style>{`.manager-agency-modal .ant-modal-content{background:var(--color-bg-elevated,#fff)!important}[data-theme=dark] .manager-agencies .ant-input::placeholder{color:#aeb9cc!important}.manager-agencies .ant-btn{min-height:44px}.manager-agencies .ant-table-cell{vertical-align:top}.manager-agencies .ant-select{min-height:44px}.manager-agencies .ant-input-affix-wrapper{min-height:44px}.manager-agencies .ant-card-body{min-width:0}.manager-agencies .ant-input::placeholder{color:var(--color-text-secondary,#596579);opacity:1}.manager-agencies .agency-tools{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:20px}.manager-agencies .agency-scroll-hint{display:none}.manager-agencies .agency-search{width:280px;max-width:100%}.manager-agencies .ant-select-disabled .ant-select-selection-item{color:var(--color-text-base,#273244)}.manager-agencies .agency-note{margin:8px 0 0;font-size:14px;line-height:1.5;color:var(--color-text-secondary,#596579)}.manager-agencies .agency-table{max-width:100%;outline-offset:4px}@media(max-width:840px){.manager-agencies .agency-scroll-hint{display:block;font-size:14px;line-height:1.5;margin:0 0 16px;color:var(--color-text-secondary,#596579)}}@media(max-width:600px){.manager-agencies .ant-card-body{padding:16px}.manager-agencies .agency-search{width:100%}}`}</style>
    <Typography.Title level={1} id="agencies-heading" style={{ marginTop: 0, fontSize: 32 }}>Агентства</Typography.Title>
    <Typography.Paragraph>Выберите себя в столбце «Назначенный менеджер», чтобы менять статус и данные агентства. Забрать агентство у другого менеджера можно только при статусе «Новый».</Typography.Paragraph>
    <Card>
      <div className="agency-tools">
        <Input className="agency-search" aria-label="Поиск агентства" allowClear placeholder="Название или комментарий" value={search} onChange={event => setSearch(event.target.value)} />
        <Select aria-label="Источник агентств" style={{ width: 170 }} value={source} onChange={value => { setSource(value); setPage(1); }}
          options={[{ value: '', label: 'Все агентства' }, { value: 'avito', label: 'С Авито' }, { value: 'manual', label: 'Добавлены вручную' }]} />
        <Button type="primary" onClick={() => show(null)}>Добавить агентство</Button>
        <AvitoImport onImported={() => { void invalidate(); }} />
        <Button onClick={() => void rows.refetch()} loading={rows.isFetching}>Обновить</Button>
      </div>
      <p className="agency-scroll-hint" id="agency-scroll-hint">Таблица прокручивается по горизонтали. Менеджер, статус и комментарии находятся справа.</p>
      {managers.isError && <Alert style={{ marginBottom: 16 }} type="warning" showIcon message="Не удалось загрузить список менеджеров" action={<Button onClick={() => void managers.refetch()}>Повторить</Button>} />}
      {rows.isError ? <Alert showIcon type="error" message="Не удалось загрузить агентства" action={<Button onClick={() => void rows.refetch()}>Повторить</Button>} /> : <div className="agency-table" role="region" aria-label="Список агентств" aria-describedby="agency-scroll-hint" tabIndex={0}><Table<Agency>
        rowKey="id" dataSource={rows.data?.results || []} loading={rows.isPending} scroll={{ x: 1290 }}
        locale={{ emptyText: debounced ? 'По вашему запросу ничего не найдено' : 'Агентства пока не добавлены' }}
        pagination={{ current: page, pageSize: 20, total: rows.data?.count || 0, showSizeChanger: false, onChange: setPage, showTotal: total => `Агентств: ${total}` }}
        columns={[
          { title: 'Название агентства', dataIndex: 'name', width: 230, render: value => <strong style={{ overflowWrap: 'anywhere' }}>{value}</strong> },
          { title: 'Ссылка на Авито', key: 'avito', width: 170, render: (_, row) => row.avito_url
            ? <div><a href={row.avito_url} target="_blank" rel="noopener noreferrer">Открыть на Авито</a>
                {!!row.avito_listings_count && row.avito_listings_count > 1 && <p className="agency-note">Объявлений: {row.avito_listings_count}</p>}
                {row.city && <p className="agency-note">{row.city}</p>}</div>
            : <span aria-label="Ссылки на Авито нет">—</span> },
          { title: 'Назначенный менеджер', key: 'manager', width: 260, render: (_, row) => <>
            <Select style={{ width: '100%' }} aria-label={`Назначенный менеджер: ${row.name}`} value={row.assigned_manager ?? undefined} placeholder="Выберите себя" showSearch optionFilterProp="label" options={rowOptions(row)} loading={managers.isPending || savingId === row.id}
              disabled={row.status !== 'new' || savingId !== null || managers.isError || managers.isPending}
              onChange={value => { if (value === userId && value !== row.assigned_manager) void changeRow(row, { assigned_manager: value }); }} />
            <p className="agency-note">{row.status === 'new' ? 'Можно выбрать себя из списка.' : 'Переназначение — после статуса «Новый».'}</p>
          </> },
          { title: 'Статус', key: 'status', width: 210, render: (_, row) => <Select style={{ width: '100%' }} aria-label={`Статус: ${row.name}`} value={row.status} options={statuses} disabled={row.assigned_manager !== userId || savingId !== null}
              loading={savingId === row.id} onChange={value => { if (value !== row.status) void changeRow(row, { status: value }); }} /> },
          { title: 'Комментарии', dataIndex: 'comments', width: 290, render: value => <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value || '—'}</div> },
          { title: 'Действия', key: 'actions', width: 150, render: (_, row) => <><Button onClick={() => show(row)} disabled={row.assigned_manager !== userId || savingId !== null}>Изменить</Button>{row.assigned_manager === userId && row.status === 'accepted' && onRegister && <Button style={{ marginTop: 8 }} type="primary" onClick={() => onRegister(row.id)}>{row.client_registered ? 'Разместить заказ' : 'Регистрация'}</Button>}{row.assigned_manager !== userId && <p className="agency-note">Только назначенный менеджер.</p>}</> },
        ]}
      /></div>}
      <Typography.Paragraph style={{ marginBottom: 0, marginTop: 16 }}>Столбец «Ссылка на Авито» пока оставлен пустым. Чтобы передать агентство, назначенный менеджер должен сначала вернуть статус «Новый».</Typography.Paragraph>
    </Card>
    <Modal className="manager-agency-modal" centered open={open} title={editing ? 'Изменить агентство' : 'Добавить агентство'} okText="Сохранить" cancelText="Отмена" confirmLoading={saving} onOk={() => void save()} onCancel={() => { if (!saving) setOpen(false); }} maskClosable={!saving} closable={!saving} cancelButtonProps={{ disabled: saving }}>
      <Form form={form} layout="vertical" disabled={saving}>
        <Form.Item name="name" label="Название агентства" rules={[{ required: true, whitespace: true, message: 'Укажите название агентства.' }, { max: 300 }]}><Input aria-label="Название агентства" maxLength={300} /></Form.Item>
        {!editing && <><Form.Item name="assigned_manager" label="Назначенный менеджер" extra="Найдите себя в списке. Назначать других менеджеров нельзя."><Select aria-label="Назначенный менеджер нового агентства" showSearch optionFilterProp="label" placeholder="Выберите себя" loading={managers.isPending} options={options} /></Form.Item><p>Начальный статус: «Новый».</p></>}
        <Form.Item name="comments" label="Комментарии" extra={!editing && selectedManager !== userId ? 'Для добавления комментария сначала выберите себя менеджером.' : undefined} rules={[{ max: 5000 }]}><Input.TextArea aria-label="Комментарии" disabled={saving || (!editing && selectedManager !== userId)} rows={4} maxLength={5000} showCount /></Form.Item>
      </Form>
    </Modal>
  </section>;
}
