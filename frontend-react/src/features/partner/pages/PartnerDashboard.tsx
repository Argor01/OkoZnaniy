import AccountSecurityLink from '@/features/auth/components/AccountSecurityLink';
import React, { useState } from 'react';
import { Layout, Menu, Button, Typography, Space, message, Modal, Card, Row, Col, Statistic, Table, Tag, Input, Spin, Alert, Drawer, Grid, DatePicker } from 'antd';
import {
  TeamOutlined,
  DollarOutlined,
  LinkOutlined,
  UserAddOutlined,
  TrophyOutlined,
  LogoutOutlined,
  CopyOutlined,
  FileTextOutlined,
  MenuOutlined,
  CalendarOutlined,
  InfoCircleOutlined,
  MessageOutlined,
  FileImageOutlined,
  EnvironmentOutlined,
  QuestionCircleOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs, { Dayjs } from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '@/utils/constants';
import { authApi } from '@/features/auth/api/auth';
import { partnersApi, type PartnerDashboardData, type Referral, type PartnerEarning } from '@/features/partner/api/partners';
import { useTheme } from '@/contexts/ThemeContext';
import { PartnerProgram } from './PartnerProgram';
import { PartnerChatsSection } from '../components/InternalCommunication/PartnerChatsSection';
import { PromoMaterials } from '../components/PromoMaterials/PromoMaterials';
import PartnersMap from './PartnersMap';
import PartnerFaqModal from '../modals/PartnerFaqModal';
import { AppFooter } from '@/components/layout/AppFooter';
import { ThemeToggle } from '@/components/ui';
import ErrorBoundary from '@/features/common/components/ErrorBoundary';
import Wallet from '@/features/wallet/pages/Wallet';
import CreateForClient from '@/features/admin/components/Sections/CreateForClient';
import '@/styles/modal-overrides.css';
import { getDisplayUsername } from '@/utils/formatters';
import './PartnerDashboard.css';
import logoutStyles from '@/features/common/components/LogoutModal.module.css';
import { useCurrentUser } from '@/hooks/queries';

const { Header, Sider, Content, Footer } = Layout;
const { Title, Text, Paragraph } = Typography;
const { RangePicker } = DatePicker;


const StatisticsPanel: React.FC<{ 
  data: PartnerDashboardData;
  dateRange: [Dayjs, Dayjs] | null;
  onDateRangeChange: (dates: [Dayjs, Dayjs] | null) => void;
}> = ({ data, dateRange, onDateRangeChange }) => {
  const { isDark } = useTheme();
  const partnerInfo = data.partner_info;

  
  const summary = data.financial_summary;

  const rangePresets = [
    { label: 'Последние 7 дней', value: [dayjs().subtract(7, 'day'), dayjs()] as [Dayjs, Dayjs] },
    { label: 'Последние 30 дней', value: [dayjs().subtract(30, 'day'), dayjs()] as [Dayjs, Dayjs] },
    { label: 'Этот месяц', value: [dayjs().startOf('month'), dayjs()] as [Dayjs, Dayjs] },
    { label: 'Прошлый месяц', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] as [Dayjs, Dayjs] },
  ];

  return (
    <div className="partnerDashboardSection">
      <Card className="partnerDashboardCardSpacing">
        <Space direction="vertical" className="partnerDashboardSpaceFull" size="middle">
          <div className="partnerDashboardPanelHeader">
            <Title level={4} className="partnerDashboardTitleReset">
              <CalendarOutlined /> Выберите период
            </Title>
            {dateRange && (
              <Button onClick={() => onDateRangeChange(null)}>
                Сбросить фильтр
              </Button>
            )}
          </div>
          <RangePicker
            value={dateRange}
            onChange={(dates) => onDateRangeChange(dates as [Dayjs, Dayjs] | null)}
            format="DD.MM.YYYY"
            placeholder={['Начало периода', 'Конец периода']}
            className="partnerDashboardRangePicker"
            presets={rangePresets}
          />
          {dateRange && (
            <Text type="secondary">
              Показаны данные за период: {dateRange[0].format('DD.MM.YYYY')} - {dateRange[1].format('DD.MM.YYYY')}
            </Text>
          )}
        </Space>
      </Card>

      <Row gutter={[16, 16]} className="partnerDashboardStatsRow">
        <Col xs={24} sm={12} md={6}>
          <Card 
            style={{ 
              borderLeft: '4px solid #6435a5',
              background: isDark ? 'linear-gradient(135deg, #1e1a32 0%, #251a40 100%)' : 'linear-gradient(135deg, #ffffff 0%, #f8f0ff 100%)'
            }}
          >
            <Statistic
              title="Всего рефералов (всё время)"
              value={partnerInfo.total_referrals}
              prefix={<TeamOutlined style={{ color: '#6435a5' }} />}
              valueStyle={{ color: '#6435a5' }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card 
            style={{ 
              borderLeft: '4px solid #52c41a',
              background: isDark ? 'linear-gradient(135deg, #1e1a32 0%, #1a2e1a 100%)' : 'linear-gradient(135deg, #ffffff 0%, #f6ffed 100%)'
            }}
          >
            <Statistic
              title="Активных рефералов (всё время)"
              value={partnerInfo.active_referrals}
              prefix={<UserAddOutlined style={{ color: '#52c41a' }} />}
              valueStyle={{ color: '#52c41a' }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card 
            style={{ 
              borderLeft: '4px solid #faad14',
              background: isDark ? 'linear-gradient(135deg, #1e1a32 0%, #2e2a1a 100%)' : 'linear-gradient(135deg, #ffffff 0%, #fffbe6 100%)'
            }}
          >
            <Statistic
              title={dateRange ? "Начислено за период" : "Всего начислено"}
              value={summary.earned_total}
              precision={2}
              suffix="₽"
              prefix={<DollarOutlined style={{ color: '#faad14' }} />}
              valueStyle={{ color: '#faad14' }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card 
            style={{ 
              borderLeft: '4px solid #722ed1',
              background: isDark ? 'linear-gradient(135deg, #1e1a32 0%, #251a35 100%)' : 'linear-gradient(135deg, #ffffff 0%, #f9f0ff 100%)'
            }}
          >
            <Statistic
              title="Процент комиссии"
              value={partnerInfo.commission_rate}
              suffix="%"
              prefix={<TrophyOutlined style={{ color: '#722ed1' }} />}
              valueStyle={{ color: '#722ed1' }}
            />
          </Card>
        </Col>
        {[
          ['Начислено по заказам', summary.order_income],
          ['Бонусы и регистрации', summary.bonuses],
          ['В резерве, не к выводу', summary.reserved],
          ['Ожидает оплаты клиентом', summary.unfunded],
        ].map(([title, value]) => (
          <Col xs={24} sm={12} md={6} key={String(title)}>
            <Card><Statistic title={title} value={Number(value)} precision={2} suffix="₽" /></Card>
          </Col>
        ))}
      </Row>
      <Alert type="info" showIcon message="Начисления и резерв показаны отдельно"
        description={`Начислено = комиссии по заказам + бонусы. Это не доступный баланс: его смотрите в кошельке. Период применяется к дате начисления и дате создания расчёта резерва, часовой пояс: ${data.period.timezone}. Резерв показывает текущее состояние выбранных расчётов, не остаток на прошлую дату.`} />
    </div>
  );
};


const ReferralProgram: React.FC<{ data: PartnerDashboardData }> = ({ data }) => {
  const queryClient = useQueryClient();
  const [linkModalVisible, setLinkModalVisible] = useState(false);
  const [generatedLink, setGeneratedLink] = useState('');

  const generateLinkMutation = useMutation({
    mutationFn: () => partnersApi.generateReferralLink(),
    onSuccess: (response) => {
      setGeneratedLink(response.referral_link);
      setLinkModalVisible(true);
      queryClient.invalidateQueries({ queryKey: ['partner-dashboard'] });
      message.success('Реферальная ссылка сгенерирована');
    },
    onError: () => {
      message.error('Не удалось сгенерировать ссылку');
    },
  });

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      message.success('Ссылка скопирована в буфер обмена!');
    });
  };

  const partnerInfo = data.partner_info;

  return (
    <div className="partnerDashboardReferralSection">
      <Card title="Реферальная программа" className="partnerDashboardCardReset">
        <Space direction="vertical" className="partnerDashboardSpaceFull" size="large">
          <div>
            <Text strong>Ваш реферальный код: </Text>
            <Tag color="purple" className="partnerDashboardReferralCodeTag">
              {partnerInfo.referral_code}
            </Tag>
          </div>
          <Button
            type="primary"
            icon={<LinkOutlined />}
            onClick={() => generateLinkMutation.mutate()}
            loading={generateLinkMutation.isPending}
            size="large"
          >
            Сгенерировать реферальную ссылку
          </Button>
          <Paragraph type="secondary">
            Поделитесь реферальной ссылкой с друзьями и получайте {partnerInfo.commission_rate}% 
            с каждого их заказа. Вы также получаете бонус за регистрацию новых пользователей.
          </Paragraph>
        </Space>
      </Card>

      <Modal
        title="Ваша реферальная ссылка"
        open={linkModalVisible}
        onCancel={() => setLinkModalVisible(false)}
        footer={[
          <Button key="close" onClick={() => setLinkModalVisible(false)}>
            Закрыть
          </Button>,
          <Button
            key="copy"
            type="primary"
            icon={<CopyOutlined />}
            onClick={() => copyToClipboard(generatedLink)}
          >
            Скопировать
          </Button>,
        ]}
      >
        <Space direction="vertical" className="partnerDashboardSpaceFull" size="middle">
          <Text>Поделитесь этой ссылкой для привлечения новых пользователей:</Text>
          <Input.TextArea
            value={generatedLink}
            readOnly
            rows={3}
            className="partnerDashboardMonospaceInput"
          />
          <Text type="secondary">
            Когда пользователь зарегистрируется по этой ссылке, он автоматически станет вашим рефералом
          </Text>
        </Space>
      </Modal>
    </div>
  );
};


const ReferralsList: React.FC<{ data: PartnerDashboardData }> = ({ data }) => {
  const referrals = data.referrals;

  const referralsColumns = [
    {
      title: 'Пользователь',
      dataIndex: 'username',
      key: 'username',
      render: (_username: string, record: Referral) => (
        <div>
          <div><strong>{getDisplayUsername(record)}</strong></div>
          <div className="partnerDashboardReferralEmail">{record.email}</div>
        </div>
      ),
    },
    {
      title: 'Роль',
      dataIndex: 'role',
      key: 'role',
      render: (role: string) => (
        <Tag color={role === 'client' ? 'purple' : 'green'}>
          {role === 'client' ? 'Клиент' : 'Эксперт'}
        </Tag>
      ),
    },
    {
      title: 'Заказов',
      dataIndex: 'orders_count',
      key: 'orders_count',
      align: 'center' as const,
    },
    {
      title: 'Дата регистрации',
      dataIndex: 'date_joined',
      key: 'date_joined',
      render: (date: string) => dayjs(date).format('DD.MM.YYYY'),
    },
  ];

  return (
    <Card>
      <Table
        columns={referralsColumns}
        dataSource={referrals}
        rowKey="id"
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: 'Пока нет рефералов' }}
        className="partnerDashboardReferralsTable"
        scroll={{ x: 700 }}
      />
    </Card>
  );
};


const EarningsHistory: React.FC<{ data: PartnerDashboardData }> = ({ data }) => {
  const earnings = data.recent_earnings;

  const earningsColumns = [
    {
      title: 'Сумма',
      dataIndex: 'amount',
      key: 'amount',
      render: (amount: number) => `${amount.toLocaleString('ru-RU')} ₽`,
      sorter: (a: PartnerEarning, b: PartnerEarning) => a.amount - b.amount,
    },
    {
      title: 'От реферала',
      dataIndex: 'referral',
      key: 'referral',
    },
    {
      title: 'Тип',
      dataIndex: 'earning_type',
      key: 'earning_type',
      render: (type: string) => {
        const typeMap: Record<string, { label: string; color: string }> = {
          order: { label: 'Заказ', color: 'purple' },
          registration: { label: 'Регистрация', color: 'green' },
          bonus: { label: 'Бонус', color: 'purple' },
        };
        const typeInfo = typeMap[type] || { label: type, color: 'default' };
        return <Tag color={typeInfo.color}>{typeInfo.label}</Tag>;
      },
    },
    {
      title: 'Статус',
      dataIndex: 'is_paid',
      key: 'is_paid',
      render: (isPaid: boolean, row: PartnerEarning) => (
        <Tag color={row.is_frozen ? 'blue' : isPaid ? 'green' : 'orange'}>
          {row.is_frozen ? 'В резерве' : isPaid ? 'Начислено в кошелёк' : 'Ожидает начисления'}
        </Tag>
      ),
    },
    {
      title: 'Дата',
      dataIndex: 'created_at',
      key: 'created_at',
      render: (date: string) => dayjs(date).format('DD.MM.YYYY HH:mm'),
      sorter: (a: PartnerEarning, b: PartnerEarning) => 
        dayjs(a.created_at).valueOf() - dayjs(b.created_at).valueOf(),
    },
  ];

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Alert type="info" message={data.period.start_date || data.period.end_date ? `История за выбранный в статистике период: ${data.period.start_date || "начало"} - ${data.period.end_date || "сегодня"}` : "История за всё время"} />
      <Card title="Помесячная история начислений (без резервов)">
        <Table
          dataSource={data.monthly_history}
          rowKey={(row) => row.month}
          pagination={false}
          columns={[
            { title: 'Месяц', dataIndex: 'month', render: (month: string) => dayjs(month).format('MMMM YYYY') },
            { title: 'Доход за месяц', dataIndex: 'total', render: (total: number) => `${Number(total).toLocaleString('ru-RU')} ₽` },
          ]}
          locale={{ emptyText: 'Пока нет операций' }}
        />
      </Card>
      <Card title="История начислений">
      <Table
        columns={earningsColumns}
        dataSource={earnings}
        rowKey="id"
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: 'Пока нет начислений' }}
        className="partnerDashboardEarningsTable"
        scroll={{ x: 800 }}
      />
      </Card>
    </Space>
  );
};

// Новый компонент для детальной статистики по заказам
const OrdersStatisticsTable: React.FC<{ data: PartnerDashboardData }> = ({ data }) => {
  // Фильтруем только заказы (не регистрации и бонусы)
  const orderEarnings = data.recent_earnings.filter(earning => earning.earning_type === 'order');

  const columns = [
    {
      title: '№ Заказа',
      dataIndex: 'order_id',
      key: 'order_id',
      render: (orderId: number | undefined) => orderId ? `#${orderId}` : '-',
    },
    {
      title: 'От реферала',
      dataIndex: 'referral',
      key: 'referral',
    },
    {
      title: 'Тип операции',
      dataIndex: 'is_cancelled',
      key: 'is_cancelled',
      render: (_: boolean | undefined, record: PartnerEarning) => (
        <Tag color={record.is_frozen ? 'blue' : record.amount < 0 ? 'red' : 'green'}>
          {record.is_frozen ? 'Резерв' : record.amount < 0 ? 'Корректировка' : 'Начисление'}
        </Tag>
      ),
    },
    {
      title: 'Сумма',
      dataIndex: 'amount',
      key: 'amount',
      render: (amount: number, record: PartnerEarning) => {
        const displayAmount = Number(amount);
        const color = record.is_frozen ? '#1677ff' : displayAmount < 0 ? '#ff4d4f' : '#52c41a';
        return (
          <span style={{ color, fontWeight: 'bold' }}>
            {displayAmount > 0 ? '+' : ''}{displayAmount.toLocaleString('ru-RU')} ₽
          </span>
        );
      },
      sorter: (a: PartnerEarning, b: PartnerEarning) => {
        const amountA = a.is_cancelled ? -a.amount : a.amount;
        const amountB = b.is_cancelled ? -b.amount : b.amount;
        return amountA - amountB;
      },
    },
    {
      title: 'Статус начисления',
      dataIndex: 'is_paid',
      key: 'is_paid',
      render: (isPaid: boolean, record: PartnerEarning) => {
        if (record.is_frozen) {
          return <Space direction="vertical" size={0}>
            <Tag color="blue">В резерве</Tag>
            <Text type="secondary">Комиссия: {Number(record.expected_commission).toLocaleString('ru-RU')} ₽</Text>
            <Text type="secondary">Ожидает оплаты: {Number(record.unfunded_commission).toLocaleString('ru-RU')} ₽</Text>
          </Space>;
        }
        if (record.is_cancelled) {
          return <Tag color="default">Не применимо</Tag>;
        }
        return (
          <Tag color={isPaid ? 'green' : 'orange'}>
            {isPaid ? 'Начислено в кошелёк' : 'Ожидает начисления'}
          </Tag>
        );
      },
    },
    {
      title: 'Дата',
      dataIndex: 'created_at',
      key: 'created_at',
      render: (date: string) => dayjs(date).format('DD.MM.YYYY HH:mm'),
      sorter: (a: PartnerEarning, b: PartnerEarning) => 
        dayjs(a.created_at).valueOf() - dayjs(b.created_at).valueOf(),
      defaultSortOrder: 'descend' as const,
    },
  ];

  const totalIncome = data.financial_summary.order_income;
  const totalReserved = data.financial_summary.reserved;
  const totalUnfunded = data.financial_summary.unfunded;

  return (
    <Card title="Детальная статистика по заказам" className="partnerDashboardOrdersStatsCard">
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <Row gutter={[8, 8]} className="partnerDashboardOrdersStatsRow">
          <Col xs={24} sm={8}>
            <Card size="small" className="partnerDashboardCompactCard">
              <Statistic
                title="Начислено по заказам"
                precision={2}
                value={totalIncome}
                suffix="₽"
                valueStyle={{ color: '#52c41a', fontSize: '18px' }}
                prefix="+"
              />
            </Card>
          </Col>
          <Col xs={24} sm={8}>
            <Card size="small" className="partnerDashboardCompactCard">
              <Statistic
                title="В резерве"
                precision={2}
                value={totalReserved}
                suffix="₽"
                valueStyle={{ color: '#ff4d4f', fontSize: '18px' }}
              />
            </Card>
          </Col>
          <Col xs={24} sm={8}>
            <Card size="small" className="partnerDashboardCompactCard">
              <Statistic
                title="Ожидает оплаты"
                value={totalUnfunded}
                precision={2}
                suffix="₽"
                valueStyle={{ fontSize: '18px' }}
              />
            </Card>
          </Col>
        </Row>
        
        <Table
          columns={columns}
          dataSource={orderEarnings}
          rowKey="id"
          pagination={{ pageSize: 10 }}
          locale={{ emptyText: 'Пока нет операций по заказам' }}
          className="partnerDashboardOrdersTable"
          scroll={{ x: 800 }}
        />
      </Space>
    </Card>
  );
};

type MenuItem = {
  key: string;
  icon: React.ReactNode;
  label: string;
  component: React.ReactNode;
};

const PartnerDashboard: React.FC = () => {
  const navigate = useNavigate();
  const { useBreakpoint } = Grid;
  const screens = useBreakpoint();
  const [selectedMenu, setSelectedMenu] = useState<string>('program');
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [faqModalVisible, setFaqModalVisible] = useState(false);

  const isMobile = !screens.md;
  const isTablet = screens.md && !screens.lg;

  const {data: userProfile} = useCurrentUser();

  const { data, isLoading, error } = useQuery({
    queryKey: ['partner-dashboard', dateRange?.[0].format('YYYY-MM-DD'), dateRange?.[1].format('YYYY-MM-DD')],
    refetchInterval: 10000,
    refetchOnWindowFocus: true,
    queryFn: () => partnersApi.getDashboard(dateRange ? {
      start_date: dateRange[0].format('YYYY-MM-DD'),
      end_date: dateRange[1].format('YYYY-MM-DD'),
    } : undefined),
    retry: false,
    retryOnMount: false,
  });

  const menuItems: MenuItem[] = data ? [
    {
      key: 'program',
      icon: <InfoCircleOutlined />,
      label: 'Партнерская программа',
      component: (
        <ErrorBoundary>
          <PartnerProgram 
            referralLink={`https://okoznaniy.ru/ref/${data.partner_info.referral_code}`}
          />
        </ErrorBoundary>
      ),
    },
    {
      key: 'map',
      icon: <EnvironmentOutlined />,
      label: 'Карта партнеров',
      component: <ErrorBoundary><PartnersMap /></ErrorBoundary>,
    },
    {
      key: 'promo',
      icon: <FileImageOutlined />,
      label: 'Промоматериалы',
      component: <ErrorBoundary><PromoMaterials /></ErrorBoundary>,
    },
    {
      key: 'chats',
      icon: <MessageOutlined />,
      label: 'Внутренняя коммуникация',
      component: <ErrorBoundary><PartnerChatsSection /></ErrorBoundary>,
    },
    {
      key: 'statistics',
      icon: <DollarOutlined />,
      label: 'Статистика',
      component: (
        <ErrorBoundary>
          <div>
            <StatisticsPanel 
              data={data} 
              dateRange={dateRange}
              onDateRangeChange={setDateRange}
            />
            <OrdersStatisticsTable data={data} />
          </div>
        </ErrorBoundary>
      ),
    },
    {
      key: 'create_for_client',
      icon: <FileTextOutlined />,
      label: 'Размещение заказа',
      component: <ErrorBoundary><CreateForClient scope="partner" /></ErrorBoundary>,
    },
    {
      key: 'referrals',
      icon: <TeamOutlined />,
      label: 'Мои рефералы',
      component: <ErrorBoundary><ReferralsList data={data} /></ErrorBoundary>,
    },
    {
      key: 'wallet',
      icon: <WalletOutlined />,
      label: 'Кошелёк',
      component: <ErrorBoundary><Wallet /></ErrorBoundary>,
    },
    {
      key: 'earnings',
      icon: <FileTextOutlined />,
      label: 'История начислений',
      component: <ErrorBoundary><EarningsHistory data={data} /></ErrorBoundary>,
    },
    {
      key: 'faq',
      icon: <QuestionCircleOutlined />,
      label: 'FAQ',
      component: null, // FAQ открывается в модальном окне
    },
  ] : [];

  const [logoutModalVisible, setLogoutModalVisible] = useState(false);

  const handleLogout = () => {
    setLogoutModalVisible(true);
  };

  const confirmLogout = async () => {
    try {
      authApi.logout();
      message.success('Вы вышли из системы');
      navigate(ROUTES.admin.root);
    } catch (error) {
      authApi.logout();
      message.success('Вы вышли из системы');
      navigate(ROUTES.admin.root);
    }
  };

  const currentMenuItem = menuItems.find((item) => item.key === selectedMenu);

  const handleMenuClick = (key: string) => {
    if (key === 'faq') {
      setFaqModalVisible(true);
      return;
    }
    setSelectedMenu(key);
    if (isMobile) {
      setDrawerVisible(false);
    }
  };

  const renderMenu = () => (
    <Menu
      mode="inline"
      selectedKeys={[selectedMenu]}
      onClick={({ key }) => handleMenuClick(key)}
      className={`partnerDashboardMenu ${isMobile ? 'partnerDashboardMenuMobile' : 'partnerDashboardMenuDesktop'}`}
      items={menuItems.map((item) => ({
        key: item.key,
        icon: item.icon,
        label: item.label,
      }))}
    />
  );

  if (isLoading) {
    return (
      <Layout className="partnerDashboardLayout">
        <Content className="partnerDashboardCenteredContent">
          <Spin size="large" />
        </Content>
      </Layout>
    );
  }

  if (error) {
    return (
      <Layout className="partnerDashboardLayout">
        <Content className="partnerDashboardErrorContent">
          <Title level={3}>Ошибка загрузки</Title>
          <Button onClick={() => navigate('/login')}>Войти в систему</Button>
        </Content>
      </Layout>
    );
  }

  if (!data) {
    return null;
  }

  return (
    <Layout className="partnerDashboardLayout">
      {!isMobile && (
        <Sider
          width={isTablet ? 200 : 250}
          className="partnerDashboardSider"
          breakpoint="lg"
          collapsedWidth="0"
        >
          <div
            className={`partnerDashboardSiderHeader ${isTablet ? 'partnerDashboardSiderHeaderTablet' : ''}`}
          >
            <UserAddOutlined className={`partnerDashboardSiderIcon ${isTablet ? 'partnerDashboardSiderIconTablet' : ''}`} />
            <Title level={4} className={`partnerDashboardSiderTitle ${isTablet ? 'partnerDashboardSiderTitleTablet' : ''}`}>
              {isTablet ? 'ЛК партнера' : 'Партнерский кабинет'}
            </Title>
          </div>
          {renderMenu()}
        </Sider>
      )}

      
      <Drawer
        title="Меню"
        placement="left"
        onClose={() => setDrawerVisible(false)}
        open={drawerVisible}
        width={280}
        className="partnerDashboardDrawer"
      >
        <div
          className="partnerDashboardDrawerHeader"
        >
          <UserAddOutlined className="partnerDashboardDrawerIcon" />
          <Title level={5} className="partnerDashboardDrawerTitle">
            ЛК партнера
          </Title>
        </div>
        {renderMenu()}
      </Drawer>

      <Layout className="partnerDashboardMainLayout">
        <Header
          className="partnerDashboardHeader"
        >
          <div className="partnerDashboardHeaderLeft">
            {isMobile && (
              <Button
                type="text"
                icon={<MenuOutlined />}
                onClick={() => setDrawerVisible(true)}
              />
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AccountSecurityLink />
            <ThemeToggle size={isMobile ? 'small' : 'middle'} />
            <Button
              icon={<LogoutOutlined />}
              onClick={handleLogout}
            >
              Выйти
            </Button>
          </div>
        </Header>
        <Content
          className={`partnerDashboardContent ${isMobile ? 'partnerDashboardContentMobile' : ''}`}
        >
          {currentMenuItem?.component}
        </Content>
        <AppFooter userRole="partner" />
      </Layout>
      
      {/* FAQ Modal */}
      <PartnerFaqModal
        visible={faqModalVisible}
        onClose={() => setFaqModalVisible(false)}
        isMobile={isMobile}
      />

      <Modal
        open={logoutModalVisible}
        onCancel={() => setLogoutModalVisible(false)}
        footer={null}
        centered
        width={400}
        closable={false}
        className={logoutStyles.logoutModal}
        wrapClassName={logoutStyles.logoutModalWrap}
      >
        <div className={logoutStyles.logoutModalBody}>
          <div className={logoutStyles.logoutModalIcon}>
            <LogoutOutlined />
          </div>
          <h3 className={logoutStyles.logoutModalTitle}>Выход из системы</h3>
          <p className={logoutStyles.logoutModalText}>Вы уверены, что хотите выйти из аккаунта?</p>
          <div className={logoutStyles.logoutModalActions}>
            <button className={`${logoutStyles.logoutModalBtn} ${logoutStyles.logoutModalBtnCancel}`} onClick={() => setLogoutModalVisible(false)}>Отмена</button>
            <button className={`${logoutStyles.logoutModalBtn} ${logoutStyles.logoutModalBtnConfirm}`} onClick={confirmLogout}>Выйти</button>
          </div>
        </div>
      </Modal>
    </Layout>
  );
};

export default PartnerDashboard;
