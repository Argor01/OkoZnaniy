import React, { useCallback, useEffect, useState } from 'react';
import { Button, Drawer, Menu, Result, Spin, Tag, Typography } from 'antd';
import { LogoutOutlined, TeamOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { authApi } from '@/features/auth/api/auth';
import { CURRENT_USER_KEY } from '@/hooks/queries';
import { ROUTES } from '@/utils/constants';
import { PartnersSection } from '@/features/admin/components/Sections/PartnersSection';
import { PartnerModal } from '@/features/admin/components/Modals/PartnerModal';
import type { Partner } from '@/features/admin/types';
import { ThemeToggle } from '@/components/ui';
import styles from './ManagerDashboard.module.css';
import AgenciesPage from './AgenciesPage';
import RegistrationPage from './RegistrationPage';
import TurnoversPage from './TurnoversPage';

export default function ManagerDashboard() {
  const navigate = useNavigate();
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 840px)').matches);
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 840px)');
    const sync = () => { setIsMobile(media.matches); if (!media.matches) setDrawerOpen(false); };
    sync(); media.addEventListener('change', sync); return () => media.removeEventListener('change', sync);
  }, []);
  const readSection = () => { const value = new URLSearchParams(window.location.search).get('section'); return value === 'agencies' || value === 'registration' || value === 'turnovers' ? value : 'partners'; };
  const [section, setSection] = useState(readSection);
  useEffect(() => { const sync = () => setSection(readSection()); window.addEventListener('popstate', sync); return () => window.removeEventListener('popstate', sync); }, []);
  const changeSection = (next: 'partners' | 'agencies' | 'registration' | 'turnovers', agencyId?: number) => { setSection(next); setDrawerOpen(false); navigate(next === 'partners' ? '/manager' : `/manager?section=${next}${agencyId ? '&agency=' + agencyId : ''}`); };
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Partner | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const profile = useQuery({ queryKey: [...CURRENT_USER_KEY], queryFn: authApi.getCurrentUser, refetchInterval: 15000 });
  const syncSelected = useCallback((rows: Partner[]) => {
    setSelected(previous => previous ? rows.find(row => row.id === previous.id) || null : null);
  }, []);
  const logout = async () => {
    setLoggingOut(true);
    try { await authApi.logout(); } finally { queryClient.clear(); navigate(ROUTES.login, { replace: true }); }
  };
  if (profile.isPending) return <div className={styles.center}><Spin size="large" /></div>;
  if (profile.isError) return <Result status="error" title="Не удалось проверить доступ" extra={<Button onClick={() => profile.refetch()}>Повторить</Button>} />;
  const user = profile.data;
  if (user.role !== 'manager') return <Result status="403" title="Кабинет доступен только менеджерам" extra={<Button onClick={() => navigate(ROUTES.dashboard)}>В свой кабинет</Button>} />;
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.display_username || user.username;
  const navigation = <nav aria-label="Разделы кабинета менеджера">
    <div className="manager-sider-heading"><TeamOutlined aria-hidden="true" /><Typography.Title level={4}>ЛК менеджера</Typography.Title></div>
    <Menu mode="inline" selectedKeys={[section]} onClick={({ key }) => changeSection(key as 'partners' | 'agencies' | 'registration' | 'turnovers')} items={[
      { key: 'turnovers', icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 20V12M10 20V4M16 20V8M22 20H2" /></svg>, label: 'Обороты' },
      { key: 'registration', icon: <span aria-hidden="true">＋</span>, label: 'Регистрация' },
      { key: 'partners', icon: <TeamOutlined aria-hidden="true" />, label: 'Партнёры' },
      { key: 'agencies', icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M4 21V5h10v16M14 11h6v10M2 21h20M7 8h4M7 12h4M7 16h4M17 14h1M17 17h1" /></svg>, label: 'Агентства' },
    ]} />
  </nav>;
  return <div className={`${styles.shell} manager-layout`}>
    <style>{`.manager-layout{min-height:100vh}.manager-layout .manager-workspace{display:flex;min-height:calc(100vh - 84px);align-items:stretch}.manager-layout .manager-sider{flex:0 0 250px;width:250px;background:var(--color-sidebar-bg,var(--color-bg-container,#fff));border-right:1px solid var(--color-border-secondary,#e2e8f0);box-shadow:2px 0 8px rgba(0,0,0,.04)}.manager-layout .manager-sider-inner{position:sticky;top:0;max-height:100dvh;overflow:auto}.manager-sider-heading{padding:24px;text-align:center;border-bottom:1px solid var(--color-border-secondary,#e2e8f0)}.manager-sider-heading>.anticon{font-size:32px;color:#6435a5;margin-bottom:8px}.manager-sider-heading h4.ant-typography{font-size:16px;margin:0}.manager-layout .manager-sider .ant-menu,.manager-nav-drawer .ant-menu{border-inline-end:0;background:transparent;padding:8px 0}.manager-layout .manager-sider .ant-menu-item,.manager-nav-drawer .ant-menu-item{min-height:44px;line-height:44px}.manager-layout .manager-main{flex:1;min-width:0;width:100%;padding:32px}.manager-layout .manager-topbar{gap:16px}.manager-nav-drawer .ant-drawer-body{padding:0!important}.manager-nav-drawer .ant-drawer-close{min-width:44px;min-height:44px}[data-theme=dark] .manager-layout .manager-sider .ant-menu-item-selected,[data-theme=dark] .manager-nav-drawer .ant-menu-item-selected{color:#ddc5ff;background:rgba(168,116,244,.16)}.manager-layout .manager-menu-trigger{min-width:44px;min-height:44px}@media(min-width:841px) and (max-width:1100px){.manager-layout .manager-sider{flex-basis:200px;width:200px}.manager-layout .manager-main{padding:24px}.manager-sider-heading{padding:20px 12px}}@media(max-width:840px){.manager-layout .manager-main{padding:24px 16px}.manager-layout .manager-workspace{min-height:calc(100vh - 84px)}.manager-layout .manager-topbar{padding:16px;flex-wrap:wrap}}`}</style>
    <header className={`${styles.header} manager-topbar`}>
      <div className={styles.brand}>{isMobile && <Button className="manager-menu-trigger" aria-label="Открыть меню" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)} icon={<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>} />}<TeamOutlined aria-hidden="true" /><span>Око Знаний</span><Tag color="purple">Менеджер</Tag></div>
      <div className={styles.account}><span className={styles.name} title={user.email}>{name}</span><ThemeToggle /><Button icon={<LogoutOutlined />} onClick={logout} loading={loggingOut}>Выйти</Button></div>
    </header>
    <div className="manager-workspace">
      {!isMobile && <aside className="manager-sider"><div className="manager-sider-inner">{navigation}</div></aside>}
      <Drawer title="Меню" placement="left" width={280} open={isMobile && drawerOpen} onClose={() => setDrawerOpen(false)} className="manager-nav-drawer" styles={{ body: { padding: 0 } }}>{navigation}</Drawer>
      <main className="manager-main">
      {section === 'turnovers' ? <TurnoversPage userId={user.id} /> : section === 'registration' ? <RegistrationPage userId={user.id} /> : section === 'agencies' ? <AgenciesPage userId={user.id} onRegister={id => changeSection('registration', id)} /> : <>
      <div className={styles.title}>
        <Typography.Title level={1}>Партнёры</Typography.Title>
        <Typography.Paragraph>Кабинет менеджера по партнёрам. Здесь только партнёры, которых назначил вам директор.</Typography.Paragraph>
      </div>
      <PartnersSection partners={[]} loading={false} scope="manager" userId={user.id} onView={setSelected} onRowsChange={syncSelected} />
      <PartnerModal visible={selected !== null} partner={selected} onCancel={() => setSelected(null)} onUpdate={() => {}} mode="view" />
      </>}

    </main>
    </div>
  </div>;
}
