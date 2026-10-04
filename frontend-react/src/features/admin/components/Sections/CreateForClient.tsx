// Existing violet dashboard language; the selected client stays visible above the familiar order form.
import React, { useEffect, useState } from 'react';
import { Alert, Card, Select, Space, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/api/client';
import CreateOrder from '@/features/orders/pages/CreateOrder';
import { useCurrentUser } from '@/hooks/queries';
type Client = { id: number; username: string; display_username?: string; email?: string; phone?: string; is_active: boolean; role: 'client' | 'expert'; partner?: { id: number; username: string } | null };
export default function CreateForClient({ scope = 'staff' }: { scope?: 'staff' | 'partner' }) {
  const partnerMode = scope === 'partner';
  const { data: currentUser } = useCurrentUser();
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState<Client | null>(null);
  useEffect(() => { const timer = setTimeout(() => setTerm(search.trim()), 250); return () => clearTimeout(timer); }, [search]);
  const { data = [], isFetching, isError } = useQuery<Client[]>({
    queryKey: ['create-for-customer-search', scope, currentUser?.id, term],
    queryFn: async ({ signal }) => {
      if (partnerMode) {
        const response = await apiClient.get('/orders/orders/partner_customers/', { params: { search: term }, signal });
        return response.data;
      }
      const responses = await Promise.all(['client', 'expert'].map(role =>
        apiClient.get('/users/admin_all_users/', { params: { role, search: term }, signal })));
      return responses.flatMap(response => response.data).filter((u: Client) =>
        u.is_active && ['client', 'expert'].includes(u.role));
    },
    enabled: Boolean(currentUser?.id) && (partnerMode || term.length > 0),
  });
  const waiting = search.trim() !== term || isFetching;
  const matches = (partnerMode || term) && !waiting && !isError ? data : [];
  const label = (u: Client) => `#${u.id} · @${u.username} · ${u.email || u.phone || 'без контактов'} · ${u.role === 'expert' ? 'Эксперт' : 'Клиент'}`;
  const options = matches.map(u => ({ value: u.id, label: label(u) }));
  return <Space direction="vertical" size="large" style={{ width: '100%', minWidth: 0 }}>
    <Card title="Разместить задание за клиента или эксперта">
      <Typography.Paragraph type="secondary">{partnerMode
        ? 'Выберите своего клиента или эксперта из списка либо найдите по номеру, нику, почте, телефону или VK ID. Он станет заказчиком без смены роли аккаунта; публикация сохранится в журнале.'
        : 'Найдите клиента или эксперта по номеру, нику, почте, телефону или VK ID. Он станет заказчиком без смены роли аккаунта; ваше действие сохранится в журнале.'}</Typography.Paragraph>
      <Select aria-label="Найти клиента или эксперта" showSearch allowClear filterOption={false} loading={waiting}
        placeholder="Номер, @ник, email, телефон или vk.com/id…" style={{ width: '100%', maxWidth: 760 }}
        value={selected?.id} labelRender={() => selected ? label(selected) : null} onSearch={setSearch} options={options}
        onChange={id => setSelected(matches.find(u => u.id === id) || null)}
        notFoundContent={waiting ? 'Ищем…' : term ? 'Клиенты и эксперты не найдены' : partnerMode ? 'У вас пока нет доступных клиентов и экспертов' : 'Введите данные заказчика'} />
      {isError && <Alert type="error" showIcon message="Не удалось загрузить заказчиков. Повторите поиск." style={{ marginTop: 16 }} />}
      {selected && <Alert type="info" showIcon style={{ marginTop: 16 }} message={`Заказ будет опубликован от имени @${selected.username} (#${selected.id})`}
        description={<Space wrap><span>{selected.email || selected.phone || 'Контакты не указаны'}</span><Tag>{selected.role === 'expert' ? 'Эксперт' : 'Клиент'}</Tag><Tag color={partnerMode || selected.partner ? 'purple' : 'default'}>{partnerMode ? 'Ваш реферал' : selected.partner ? `Партнёр: @${selected.partner.username}` : 'Без партнёра'}</Tag></Space>} />}
    </Card>
    {selected && <CreateOrder key={selected.id} onBehalfOf={selected.id} />}
  </Space>;
}
