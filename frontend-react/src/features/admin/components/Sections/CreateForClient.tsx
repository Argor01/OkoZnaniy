// Existing violet dashboard language; the selected client stays visible above the familiar order form.
import React, { useEffect, useState } from 'react';
import { Alert, Card, Select, Space, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/api/client';
import CreateOrder from '@/features/orders/pages/CreateOrder';
type Client = { id: number; username: string; display_username?: string; email?: string; phone?: string; is_active: boolean; partner?: { id: number; username: string } | null };
export default function CreateForClient() {
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState<Client | null>(null);
  useEffect(() => { const timer = setTimeout(() => setTerm(search.trim()), 250); return () => clearTimeout(timer); }, [search]);
  const { data = [], isFetching, isError } = useQuery<Client[]>({
    queryKey: ['create-for-client-search', term],
    queryFn: async () => (await apiClient.get('/users/admin_all_users/', { params: { role: 'client', search: term } })).data,
    enabled: term.length > 0,
  });
  const options = data.filter(u => u.is_active).map(u => ({ value: u.id, label: `#${u.id} · @${u.username} · ${u.email || u.phone || 'без контактов'}` }));
  return <Space direction="vertical" size="large" style={{ width: '100%', minWidth: 0 }}>
    <Card title="Разместить задание за клиента">
      <Typography.Paragraph type="secondary">Найдите клиента по номеру, нику, почте, телефону или VK ID. Заказ появится в его профиле; ваше действие сохранится в журнале.</Typography.Paragraph>
      <Select aria-label="Найти клиента" showSearch allowClear filterOption={false} loading={isFetching}
        placeholder="Номер, @ник, email, телефон или vk.com/id…" style={{ width: '100%', maxWidth: 760 }}
        value={selected?.id} onSearch={setSearch} options={selected && !data.some(u => u.id === selected.id) ? [{ value: selected.id, label: `#${selected.id} · @${selected.username} · ${selected.email || ''}` }, ...options] : options}
        onChange={id => setSelected(data.find(u => u.id === id) || null)}
        notFoundContent={term ? (isFetching ? 'Ищем…' : 'Клиенты не найдены') : 'Введите данные клиента'} />
      {isError && <Alert type="error" showIcon message="Не удалось загрузить клиентов. Повторите поиск." style={{ marginTop: 16 }} />}
      {selected && <Alert type="info" showIcon style={{ marginTop: 16 }} message={`Заказ будет опубликован от имени @${selected.username} (#${selected.id})`}
        description={<Space wrap><span>{selected.email || selected.phone || 'Контакты не указаны'}</span><Tag color={selected.partner ? 'purple' : 'default'}>{selected.partner ? `Партнёр: @${selected.partner.username}` : 'Без партнёра'}</Tag></Space>} />}
    </Card>
    {selected && <CreateOrder key={selected.id} onBehalfOf={selected.id} />}
  </Space>;
}
