import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Form, Input, Select, Spin, Typography, message } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/api/client';
import CreateOrder from '@/features/orders/pages/CreateOrder';
interface Agency { id: number; name: string; updated_at: string; client_registered: boolean; client_account: { id: number; email: string; is_active: boolean; can_order: boolean } | null; }
export default function RegistrationPage({ userId }: { userId: number }) {
  const cache = useQueryClient(); const [form] = Form.useForm<{ email: string }>();
  const [selected, setSelected] = useState<number | undefined>(() => { const id = Number(new URLSearchParams(window.location.search).get('agency')); return id > 0 ? id : undefined; });
  const [saving, setSaving] = useState(false); const busy = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [credentials, setCredentials] = useState<{ agency: number; email: string; password: string } | null>(null);
  const rows = useQuery({ queryKey: ['manager-registration', userId], queryFn: async () => {
    let next: string | null = '/users/agencies/registration-candidates/?page_size=100'; const all: Agency[] = [];
    while (next) { const data: { results: Agency[]; next: string | null } = (await apiClient.get(next)).data; all.push(...data.results); next = data.next; }
    return all;
  }, refetchInterval: 15000 });
  const agency = rows.data?.find(row => row.id === selected);
  useEffect(() => { if (!selected && rows.data?.length === 1) setSelected(rows.data[0].id); }, [rows.data, selected]);
  useEffect(() => { setCredentials(null); form.resetFields(); setUncertain(false); }, [selected]);
  const refresh = async () => { const result = await rows.refetch(); if (!result.isError) setUncertain(false); };
  const register = async () => {
    if (!agency || busy.current || uncertain || agency.client_registered) return;
    let values: { email: string }; try { values = await form.validateFields(); } catch { return; }
    busy.current = true; setSaving(true); setCredentials(null);
    try {
      const result = (await apiClient.post(`/users/agencies/${agency.id}/register-client/`, { email: values.email.trim(), version: agency.updated_at })).data;
      setCredentials({ agency: agency.id, email: result.email, password: result.password });
      cache.setQueryData<Agency[]>(['manager-registration', userId], old => old?.map(row => row.id === agency.id ? result.agency : row));
      void cache.invalidateQueries({ queryKey: ['manager-agencies', userId] });
      message.success({ key: 'agency-register', content: 'Агентство зарегистрировано. Сохраните пароль клиента.' });
    } catch (error: any) {
      const data = error.response?.data;
      if (data?.email) form.setFields([{ name: 'email', errors: Array.isArray(data.email) ? data.email : [String(data.email)] }]);
      else message.error({ key: 'agency-register', content: data?.detail || 'Не удалось подтвердить регистрацию. Обновите данные перед повторной попыткой.' });
      if (!error.response || error.response.status >= 500) setUncertain(true);
      else if ([403, 409].includes(error.response.status) && !data?.email) void refresh();
    } finally { busy.current = false; setSaving(false); }
  };
  const copy = async () => {
    if (!credentials) return;
    try { await navigator.clipboard.writeText(`Почта: ${credentials.email}\nПароль: ${credentials.password}`); message.success({ key: 'agency-register', content: 'Данные скопированы' }); }
    catch { message.warning({ key: 'agency-register', content: 'Не удалось скопировать. Скопируйте данные вручную.' }); }
  };
  return <section className="manager-registration" aria-labelledby="registration-heading">
    <style>{`.manager-registration{max-width:1120px;margin:0 auto}.manager-registration .ant-form-item-extra,.manager-registration .ant-typography-secondary{color:#596579}.manager-registration input::placeholder,.manager-registration textarea::placeholder,.manager-registration .ant-select-selection-placeholder{color:#68758a!important;opacity:1}[data-theme=dark] .manager-registration .ant-form-item-extra,[data-theme=dark] .manager-registration .ant-typography-secondary,[data-theme=dark] .manager-registration input::placeholder,[data-theme=dark] .manager-registration textarea::placeholder,[data-theme=dark] .manager-registration .ant-select-selection-placeholder{color:#aeb9cc!important}.manager-registration h1{font-size:32px!important;margin-top:0!important}.manager-registration .registration-stack{display:grid;gap:24px}.manager-registration .registration-picker{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.manager-registration .registration-picker>.ant-select{flex:1;min-width:220px;max-width:680px}.manager-registration .ant-btn,.manager-registration .ant-input,.manager-registration .ant-select{min-height:44px}.manager-registration .registration-form{max-width:560px}.manager-registration .registration-credentials{margin:20px 0 0;padding:20px;border-radius:12px;border:1px solid var(--color-border-secondary,#d9d5e3);background:var(--color-bg-layout,#f5f2fa)}.manager-registration .credential-value{overflow-wrap:anywhere;font-family:monospace;font-size:16px;user-select:all}.manager-registration .registration-actions{display:flex;gap:8px;flex-wrap:wrap}.manager-registration .registration-order{min-width:0}.manager-registration .registration-order>div{max-width:100%}.manager-registration .ant-alert{overflow-wrap:anywhere}@media(max-width:600px){.manager-registration .ant-card-body{padding:16px}.manager-registration .registration-picker>.ant-select{min-width:0;width:100%;flex-basis:100%}.manager-registration h1{font-size:28px!important}}`}</style>
    <Typography.Title level={1} id="registration-heading">Регистрация</Typography.Title>
    <Typography.Paragraph>Зарегистрируйте принятое агентство как клиента и разместите заказ от его имени. Здесь только агентства, в которых вы назначены менеджером и установлен статус «Принят».</Typography.Paragraph>
    <div className="registration-stack">
      <Card title="1. Агентство и аккаунт клиента">
        <div className="registration-picker">
          <Select aria-label="Принятое агентство" placeholder="Выберите агентство" showSearch optionFilterProp="label" value={agency?.id} disabled={saving} loading={rows.isPending} onChange={setSelected} options={(rows.data || []).map(row => ({ value: row.id, label: row.name }))} />
          <Button onClick={() => void refresh()} loading={rows.isFetching} disabled={saving}>Обновить</Button>
        </div>
        {rows.isPending && <Spin style={{ marginTop: 20 }} />}
        {rows.isError && <Alert type="error" showIcon style={{ marginTop: 20 }} message="Не удалось загрузить агентства. Обновите данные." />}
        {!rows.isPending && !rows.isError && !rows.data?.length && <Alert type="info" showIcon style={{ marginTop: 20 }} message="Нет доступных агентств" description="Выберите себя менеджером агентства и установите статус «Принят» в разделе «Агентства»." />}
        {selected && rows.data && !agency && rows.data.length > 0 && <Alert type="warning" showIcon style={{ marginTop: 20 }} message="Выбранное агентство недоступно" description="Проверьте назначенного менеджера и статус или выберите другое агентство." />}
        {agency && !agency.client_registered && <Form className="registration-form" form={form} layout="vertical" onFinish={() => void register()} disabled={saving} style={{ marginTop: 24 }}>
          <Form.Item label="Email клиента" name="email" rules={[{ required: true, message: 'Укажите почту клиента.' }, { type: 'email', message: 'Введите корректный email.' }, { max: 254 }]} extra="Как в админке: пароль будет создан автоматически и показан один раз."><Input type="email" autoComplete="off" placeholder="client@example.ru" /></Form.Item>
          {uncertain && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Результат регистрации не подтверждён" description="Нажмите «Обновить», прежде чем повторять. Если аккаунт создан, откроется размещение заказа. Пароль, который не удалось получить, можно восстановить на странице входа." />}
          <Button type="primary" htmlType="submit" loading={saving} disabled={uncertain}>Зарегистрировать клиента</Button>
        </Form>}
        {agency?.client_registered && <Alert type={agency.client_account?.can_order ? 'success' : 'warning'} showIcon style={{ marginTop: 24 }} message="Агентство уже зарегистрировано" description={agency.client_account?.can_order ? `Аккаунт: ${agency.client_account.email}. Можно размещать заказ ниже.` : 'Аккаунт клиента недоступен для размещения заказа. Обратитесь к администратору.'} />}
        {credentials && credentials.agency === agency?.id && <div className="registration-credentials" role="region" aria-label="Данные нового аккаунта">
          <Typography.Title level={4} style={{ marginTop: 0 }}>Сохраните данные для входа</Typography.Title>
          <p>Пароль показывается только сейчас. Передайте данные клиенту безопасным способом.</p>
          <div>Email: <span className="credential-value">{credentials.email}</span></div><p>Пароль: <span className="credential-value">{credentials.password}</span></p>
          <div className="registration-actions"><Button onClick={() => void copy()}>Скопировать данные</Button><Button onClick={() => setCredentials(null)}>Скрыть пароль</Button></div>
        </div>}
      </Card>
      {agency?.client_account?.can_order && <div className="registration-order"><Typography.Title level={2} style={{ fontSize: 24 }}>2. Разместить заказ</Typography.Title><Typography.Paragraph>Заказ будет создан от имени агентства «{agency.name}» ({agency.client_account.email}).</Typography.Paragraph><CreateOrder key={agency.client_account.id} onBehalfOf={agency.client_account.id} /></div>}
    </div>
  </section>;
}
