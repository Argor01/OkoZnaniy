// Existing violet dashboard language; the selected client stays visible above the familiar order form.
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Form, Input, Select, Space, Tag, Typography, message } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import CreateOrder from '@/features/orders/pages/CreateOrder';
import { useCurrentUser } from '@/hooks/queries';
type Partner = { id: number; username: string; display_username?: string; first_name: string; last_name: string };
type Registration = { email: string; partnerMode?: 'none' | 'code' | 'search'; referral_code?: string; partner_id?: number };
type Credentials = { email: string; password: string };
type Client = { id: number; username: string; display_username?: string; email?: string; phone?: string; is_active: boolean; role: 'client' | 'expert'; partner?: { id: number; username: string; display_username?: string } | null };
export default function CreateForClient({ scope = 'staff' }: { scope?: 'staff' | 'partner' }) {
  const partnerMode = scope === 'partner';
  const { data: currentUser } = useCurrentUser();
  const queryClient = useQueryClient();
  const [registrationForm] = Form.useForm<Registration>();
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [registering, setRegistering] = useState(false);
  const registrationPending = useRef(false);
  const [registrationError, setRegistrationError] = useState('');
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [messageApi, messageContext] = message.useMessage();
  const canRegister = !partnerMode && ['admin', 'director'].includes(currentUser?.role || '');
  const registrationMode = Form.useWatch('partnerMode', registrationForm) || 'none';
  const [partnerSearch, setPartnerSearch] = useState('');
  const [partnerTerm, setPartnerTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setPartnerTerm(partnerSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [partnerSearch]);
  const { data: partners = [], isFetching: partnersLoading, isError: partnersError } = useQuery<Partner[]>({
    queryKey: ['registration-partners', currentUser?.id, partnerTerm],
    queryFn: async ({ signal }) => (await apiClient.get('/users/admin_register_client/', {
      params: { search: partnerTerm }, signal,
    })).data,
    enabled: canRegister && registrationOpen && registrationMode === 'search' && Boolean(partnerTerm),
  });
  const partnerLabel = (p: Partner) =>
    `#${p.id} · @${p.display_username || p.username} · ${[p.last_name, p.first_name].filter(Boolean).join(' ') || 'ФИО не указано'}`;
  const partnerWaiting = partnersLoading || partnerSearch.trim() !== partnerTerm;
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
  const registerClient = async ({ email, partnerMode: mode, partner_id, referral_code }: Registration) => {
    if (registrationPending.current) return;
    registrationPending.current = true;
    setRegistering(true);
    setRegistrationError('');
    try {
      const response = await apiClient.post<{ user: Client; email: string; password: string }>(
        '/users/admin_register_client/', {
          email: email.trim(),
          ...(mode === 'search' ? { partner_id } : {}),
          ...(mode === 'code' ? { referral_code: referral_code?.trim() } : {}),
        });
      setCredentials({ email: response.data.email, password: response.data.password });
      setSelected(response.data.user);
      setSearch('');
      setRegistrationOpen(false);
      registrationForm.resetFields();
      setPartnerSearch('');
      void queryClient.invalidateQueries({ queryKey: ['create-for-customer-search'] });
    } catch (error: unknown) {
      const body = (error as { response?: { data?: { email?: string[]; partner_id?: string[]; referral_code?: string[]; detail?: string; non_field_errors?: string[] } } }).response?.data;
      setRegistrationError(body?.email?.[0] || body?.partner_id?.[0] || body?.referral_code?.[0] || body?.detail || body?.non_field_errors?.[0]
        || 'Не удалось подтвердить регистрацию. Проверьте клиента в поиске по почте перед повторной попыткой.');
    } finally {
      registrationPending.current = false;
      setRegistering(false);
    }
  };
  const copyCredentials = async () => {
    if (!credentials) return;
    try {
      await navigator.clipboard.writeText(`Почта: ${credentials.email}\nПароль: ${credentials.password}`);
      messageApi.success('Почта и пароль скопированы');
    } catch {
      messageApi.warning('Не удалось скопировать автоматически. Выделите почту и пароль и скопируйте вручную.');
    }
  };
  const waiting = search.trim() !== term || isFetching;
  const matches = (partnerMode || term) && !waiting && !isError ? data : [];
  const label = (u: Client) => `#${u.id} · @${u.username} · ${u.email || u.phone || 'без контактов'} · ${u.role === 'expert' ? 'Эксперт' : 'Клиент'}`;
  const options = matches.map(u => ({ value: u.id, label: label(u) }));
  return <Space direction="vertical" size="large" style={{ width: '100%', minWidth: 0 }}>
    {messageContext}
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
      {canRegister && !credentials && <div style={{ marginTop: 20 }}>
        {!registrationOpen ? <Button onClick={() => { setRegistrationError(''); setRegistrationOpen(true); }}>
          Зарегистрировать клиента
        </Button> : <Form form={registrationForm} layout="vertical" onFinish={registerClient} initialValues={{ partnerMode: 'none' }}
          style={{ maxWidth: 520 }} requiredMark={false}>
          <Typography.Title level={5} style={{ marginTop: 0 }}>Зарегистрировать клиента</Typography.Title>
          <Typography.Paragraph type="secondary">Укажите почту. Пароль создадим автоматически и покажем для копирования.</Typography.Paragraph>
          <Form.Item name="email" label="Почта клиента" rules={[
            { required: true, whitespace: true, message: 'Введите почту клиента' },
            { type: 'email', transform: value => typeof value === 'string' ? value.trim() : value, message: 'Введите корректный email' },
          ]}>
            <Input type="email" autoComplete="off" placeholder="client@example.ru" maxLength={254} disabled={registering} />
          </Form.Item>
          <Form.Item name="partnerMode" label="Привязка к партнёру">
            <Select disabled={registering} options={[
              { value: 'none', label: 'Без партнёра' },
              { value: 'code', label: 'По реферальному коду' },
              { value: 'search', label: 'Поиск по нику или ФИО' },
            ]} onChange={() => {
              registrationForm.setFieldsValue({ partner_id: undefined, referral_code: undefined });
              setPartnerSearch('');
              setRegistrationError('');
            }} />
          </Form.Item>
          {registrationMode === 'code' && <Form.Item name="referral_code" label="Реферальный код партнёра"
            preserve={false} rules={[{ required: true, whitespace: true, message: 'Введите реферальный код' }]}>
            <Input disabled={registering} maxLength={20} autoComplete="off" placeholder="Введите код партнёра" />
          </Form.Item>}
          {registrationMode === 'search' && <Form.Item name="partner_id" label="Партнёр"
            preserve={false} rules={[{ required: true, message: 'Выберите партнёра из результатов поиска' }]}>
            <Select showSearch allowClear filterOption={false} disabled={registering} loading={partnerWaiting}
              placeholder="@ник или ФИО партнёра" onSearch={setPartnerSearch}
              options={partnerWaiting ? [] : partners.map(p => ({ value: p.id, label: partnerLabel(p) }))}
              notFoundContent={partnerWaiting ? 'Ищем…' : partnersError ? 'Ошибка поиска. Повторите запрос.'
                : partnerTerm ? 'Действующие партнёры не найдены' : 'Введите ник или ФИО партнёра'} />
          </Form.Item>}
          {registrationError && <Alert type="error" showIcon message={registrationError} style={{ marginBottom: 16 }} />}
          <Space wrap>
            <Button type="primary" htmlType="submit" loading={registering}>Создать клиента</Button>
            <Button disabled={registering} onClick={() => setRegistrationOpen(false)}>Отмена</Button>
          </Space>
        </Form>}
      </div>}
      {canRegister && credentials && <Alert type="success" showIcon style={{ marginTop: 20 }}
        message="Клиент зарегистрирован" description={<div style={{ minWidth: 0 }}>
          <Typography.Paragraph style={{ marginBottom: 8, overflowWrap: 'anywhere' }}>
            Почта: <Typography.Text copyable={{ text: credentials.email }}>{credentials.email}</Typography.Text>
          </Typography.Paragraph>
          <Typography.Paragraph style={{ marginBottom: 12, overflowWrap: 'anywhere' }}>
            Пароль: <Typography.Text code copyable={{ text: credentials.password }}>{credentials.password}</Typography.Text>
          </Typography.Paragraph>
          <Typography.Paragraph type="secondary">Скопируйте данные сейчас: пароль доступен только здесь до закрытия страницы или этого блока.</Typography.Paragraph>
          <Space wrap>
            <Button type="primary" onClick={copyCredentials}>Скопировать почту и пароль</Button>
            <Button onClick={() => setCredentials(null)}>Скрыть данные</Button>
          </Space>
        </div>} />}
      {selected && <Alert type="info" showIcon style={{ marginTop: 16 }} message={`Заказ будет опубликован от имени @${selected.username} (#${selected.id})`}
        description={<Space wrap><span>{selected.email || selected.phone || 'Контакты не указаны'}</span><Tag>{selected.role === 'expert' ? 'Эксперт' : 'Клиент'}</Tag><Tag color={partnerMode || selected.partner ? 'purple' : 'default'}>{partnerMode ? 'Ваш реферал' : selected.partner ? `Партнёр: @${selected.partner.display_username || selected.partner.username}` : 'Без партнёра'}</Tag></Space>} />}
    </Card>
    {selected && <CreateOrder key={selected.id} onBehalfOf={selected.id} />}
  </Space>;
}
