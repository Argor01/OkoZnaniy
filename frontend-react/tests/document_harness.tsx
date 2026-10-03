import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { MessageText } from '../src/components/MessageText';
import { useChatAutoScroll } from '../src/hooks/useChatAutoScroll';
import { OrderCard } from '../src/components/ui/OrderCard';
import OrderHeader from '../src/features/orders/pages/OrderDetail/OrderHeader';
import CreateForClient from '../src/features/admin/components/Sections/CreateForClient';
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const order: any = { id: 624, title: 'Контрольная работа', description: 'Задание для проверки', budget: 1100, price_type: 'fixed', status: 'new', created_at: '2026-10-01T14:12:51Z', deadline: '2027-12-01T12:00:00Z', client: { id: 7001, username: 'client_demo' }, bids: [], files: [], subject: { id: 1, name: 'Математика' }, work_type: { id: 1, name: 'Контрольная' }, agreed_quote: { author_amount: '1100.00', service_fee: '275.00', client_amount: '1375.00', bank_fee: '48.13' } };
function Harness() {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  useChatAutoScroll(ref, open, 1);
  return <main style={{ maxWidth: 1100, margin: 'auto', padding: 16, font: '16px sans-serif' }}>
    <h1>Проверка компонентов</h1>
    <div data-testid="text" style={{ whiteSpace: 'pre-wrap', padding: 16, background: '#eee5f6' }}><MessageText text={'Пункт 1\nПункт 2: https://example.com/path?q=1&x=2.\nwww.example.org/test\n<script>alert(1)</script> javascript:alert(1) https://user:pass@example.com/'} /></div>
    <button onClick={() => { setOpen(!open); if (!open) setTimeout(() => setCount(80), 120); }}>Открыть/закрыть</button>
    <button onClick={() => setCount(c => c + 1)}>Добавить сообщение</button>
    {open && <div ref={ref} data-testid="scroll" style={{ height: 240, overflowY: 'auto', border: '1px solid #6435a5' }}><div>{Array.from({ length: count }, (_, i) => <p key={i} style={{ height: 30 }}>Сообщение {i + 1}</p>)}</div></div>}
    <div data-testid="order-card"><OrderCard order={order} userProfile={{ id: 7001, role: 'client' }} /></div>
    <div data-testid="order-header"><OrderHeader order={order} orderId="624" isMobile={false} isOrderOwner isOrderExpert={false} clientDisplayName="Клиент" clientRoleLabel="Клиент" clientRating={null} onBack={() => {}} onEditOrder={() => {}} /></div>
    <CreateForClient />
  </main>;
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={queryClient}><BrowserRouter><Harness /></BrowserRouter></QueryClientProvider>);
