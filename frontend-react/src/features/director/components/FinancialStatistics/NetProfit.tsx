import React, { useState, useEffect } from 'react';
import { Card, Statistic, Row, Col, DatePicker, Space, Button, Spin, Alert, Tooltip as AntTooltip } from 'antd';
import { ArrowUpOutlined, ArrowDownOutlined, WalletOutlined, CreditCardOutlined, RollbackOutlined } from '@ant-design/icons';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import dayjs, { Dayjs } from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import { getNetProfit, getFinanceSummary, getIncomeDetail, getExpenseDetail } from '@/features/director/api/directorApi';
import mobileStyles from '@/features/director/components/shared/MobileDatePicker.module.css';
import styles from '@/features/director/DirectorDashboard.module.css';
import reportStyles from './NetProfit.module.css';

const { RangePicker } = DatePicker;

const NetProfit: React.FC = () => {
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs]>([
    dayjs().startOf('month'),
    dayjs().endOf('month'),
  ]);
  const [isMobile, setIsMobile] = useState(false);

  const startDate = dateRange[0].format('YYYY-MM-DD');
  const endDate = dateRange[1].format('YYYY-MM-DD');

  const { data: netProfitData, isLoading: profitLoading, isError: profitError, refetch: refreshProfit } = useQuery({
    queryKey: ['net-profit-real', startDate, endDate],
    queryFn: () => getNetProfit(startDate, endDate),
  });

  const { data: summaryData, isLoading: summaryLoading, isError: summaryError, refetch: refreshSummary } = useQuery({
    queryKey: ['finance-summary', startDate, endDate],
    queryFn: () => getFinanceSummary(startDate, endDate),
    refetchInterval: 60000,
  });

  const { data: incomeData, isLoading: incomeLoading } = useQuery({
    queryKey: ['income-detail-profit', startDate, endDate],
    queryFn: () => getIncomeDetail(startDate, endDate),
  });

  const { data: expenseData, isLoading: expenseLoading } = useQuery({
    queryKey: ['expense-detail-profit', startDate, endDate],
    queryFn: () => getExpenseDetail(startDate, endDate),
  });

  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth <= 840);
    };
    
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const isLoading = profitLoading || summaryLoading || incomeLoading || expenseLoading;
  const reserves = summaryData?.reserves_snapshot;
  const reserveTime = reserves?.as_of ? new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short',
  }).format(new Date(reserves.as_of)) : null;

  const chartData = React.useMemo(() => {
    if (!netProfitData?.daily_data) return [];
    return netProfitData.daily_data.map((d: any) => ({
      date: d.date,
      profit: d.profit,
      income: d.income,
      expense: d.expense,
      expertPayouts: d.expert_payouts || 0,
    }));
  }, [netProfitData]);

  const handleQuickSelect = (type: string) => {
    const today = dayjs();
    let start: Dayjs, end: Dayjs;

    switch (type) {
      case 'thisWeek':
        start = today.startOf('week');
        end = today.endOf('week');
        break;
      case 'thisMonth':
        start = today.startOf('month');
        end = today.endOf('month');
        break;
      case 'lastMonth':
        start = today.subtract(1, 'month').startOf('month');
        end = today.subtract(1, 'month').endOf('month');
        break;
      case 'thisYear':
        start = today.startOf('year');
        end = today.endOf('year');
        break;
      default:
        return;
    }
    setDateRange([start, end]);
  };

  if (isLoading) {
    return (
      <div className={styles.netProfitLoading}>
        <Spin size="large" />
      </div>
    );
  }

  return (
    <div className={reportStyles.report}>
      {(profitError || summaryError) && <Alert style={{ marginBottom: 16 }} type="error" showIcon
        action={<Button onClick={() => { void refreshProfit(); void refreshSummary(); }}>Повторить</Button>}
        message="Не удалось обновить финансовый отчёт"
        description="Не загруженные показатели недоступны, а не равны нулю. Ранее загруженные значения могут быть устаревшими." />}
      <Card
        className={[
          'netProfitFiltersCard',
          isMobile ? 'netProfitFiltersCardMobile' : '',
        ].filter(Boolean).join(' ')}
      >
        {isMobile ? (
          <div className={mobileStyles.datePickerContainer}>
            <RangePicker
              value={dateRange}
              onChange={(dates) => {
                if (dates && dates[0] && dates[1]) {
                  setDateRange([dates[0], dates[1]]);
                }
              }}
              format="DD.MM.YYYY"
              className={mobileStyles.mobileRangePicker}
              size="large"
              popupClassName="director-finance-date-popup"
            />
            <Row gutter={[8, 8]} className={mobileStyles.quickSelectButtons}>
              <Col span={12}>
                <Button onClick={() => handleQuickSelect('thisWeek')} className={mobileStyles.quickSelectButton}>Эта неделя</Button>
              </Col>
              <Col span={12}>
                <Button onClick={() => handleQuickSelect('thisMonth')} className={mobileStyles.quickSelectButton}>Этот месяц</Button>
              </Col>
              <Col span={12}>
                <Button onClick={() => handleQuickSelect('lastMonth')} className={mobileStyles.quickSelectButton}>Прошлый месяц</Button>
              </Col>
              <Col span={12}>
                <Button onClick={() => handleQuickSelect('thisYear')} className={mobileStyles.quickSelectButton}>Этот год</Button>
              </Col>
            </Row>
          </div>
        ) : (
          <Space wrap size="middle">
            <RangePicker
              value={dateRange}
              onChange={(dates) => {
                if (dates && dates[0] && dates[1]) {
                  setDateRange([dates[0], dates[1]]);
                }
              }}
              format="DD.MM.YYYY"
            />
            <Button onClick={() => handleQuickSelect('thisWeek')}>Эта неделя</Button>
            <Button onClick={() => handleQuickSelect('thisMonth')}>Этот месяц</Button>
            <Button onClick={() => handleQuickSelect('lastMonth')}>Прошлый месяц</Button>
            <Button onClick={() => handleQuickSelect('thisYear')}>Этот год</Button>
          </Space>
        )}
      </Card>

      <Row gutter={[isMobile ? 12 : 16, isMobile ? 12 : 16]} className={styles.netProfitStatsRow}>
        <Col xs={24} sm={12} lg={6}>
          <Card className={[isMobile ? 'netProfitStatCardMobile' : ''].filter(Boolean).join(' ')}>
            <Statistic
              title="Учтённая комиссия платформы"
              value={netProfitData ? netProfitData.income : 'Недоступно'}
              prefix="₽"
              precision={2}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className={[isMobile ? 'netProfitStatCardMobile' : ''].filter(Boolean).join(' ')}>
            <Statistic
              title="Разморожено экспертам"
              value={netProfitData ? (netProfitData.expert_payments ?? 0) : 'Недоступно'}
              prefix="₽"
              precision={2}
              valueStyle={{ color: '#ff4d4f' }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className={[isMobile ? 'netProfitStatCardMobile' : ''].filter(Boolean).join(' ')}>
            <Statistic
              title="Учтённая чистая прибыль"
              value={netProfitData ? netProfitData.total : 'Недоступно'}
              prefix="₽"
              precision={2}
              valueStyle={{ color: netProfitData ? (netProfitData.total >= 0 ? '#2f7a35' : '#d4380d') : undefined }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card><Statistic title="Разморожено партнёрам" value={netProfitData ? (netProfitData.partner_payments ?? 0) : 'Недоступно'} precision={2} suffix="₽" /></Card>
        </Col>
      </Row>
      <Alert style={{ marginBottom: 16 }} type="info" showIcon
        message="Пополнения кошельков — не прибыль платформы"
        description="В прибыль входят учтённые комиссии платформы и ручные доходы за вычетом ручных расходов. Комиссия по заказу учитывается после разморозки расчёта. Суммы экспертов и партнёров показываются отдельно: повторно вычитать их из комиссии нельзя. Переводы на карты отражены в «Выплачено по заявкам»." />
      <Card title="Текущие резервы — все периоды" style={{ marginBottom: 16 }}>
        <p>Фактически замороженные суммы на кошельках сейчас. Календарь выше фильтрует операции, но не этот снимок. Резервы не включены в чистую прибыль.{reserveTime ? ` Снимок: ${reserveTime}, Москва.` : ''}</p>
        <Row gutter={[16, 16]}>
          {[
            ['Комиссия платформы в резерве', reserves?.platform_frozen],
            ['Начисления экспертам в резерве', reserves?.expert_frozen],
            ['Начисления партнёрам в резерве', reserves?.partner_frozen],
          ].map(([title, amount]) => <Col xs={24} md={8} key={String(title)}>
            <Statistic title={title} value={amount === undefined ? 'Недоступно' : amount} precision={2} suffix="₽" />
          </Col>)}
        </Row>
        {!!reserves?.other_frozen && <Alert style={{ marginTop: 16 }} type="warning" showIcon message={`Резервы прочих ролей: ${reserves.other_frozen.toLocaleString('ru-RU')} ₽. Требуется отдельная сверка.`} />}
        {(reserves?.overdue_unreleased_count ?? 0) > 0 && <Alert style={{ marginTop: 16 }} type="warning" showIcon
          message={`Просроченных разморозок: ${reserves.overdue_unreleased_count}`}
          description={`Срок выплаты прошёл более 40 минут назад, расчёт не разморожен и заказ не заблокирован спором.${reserves.overdue_order_ids?.length ? ` Заказы: ${reserves.overdue_order_ids.map((id: number) => `№${id}`).join(', ')}.` : ''} Проверьте резерв и журнал выплат. Отчёт не начисляет деньги автоматически.`} />}
      </Card>

      <Row gutter={[isMobile ? 12 : 16, isMobile ? 12 : 16]} className={styles.netProfitStatsRow}>
        <Col xs={24} sm={8}>
          <Card className={[isMobile ? 'netProfitStatCardMobile' : ''].filter(Boolean).join(' ')}>
            <Statistic
              title="Пополнения без возвратов выводов"
              value={summaryData ? (summaryData.topups?.total ?? 0) : 'Недоступно'}
              prefix={<WalletOutlined />}
              suffix={<span style={{ fontSize: 12, color: '#999' }}>({summaryData ? (summaryData.topups?.count ?? 0) : '—'})</span>}
              precision={2}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card className={[isMobile ? 'netProfitStatCardMobile' : ''].filter(Boolean).join(' ')}>
            <Statistic
              title="Выплачено по заявкам"
              value={summaryData ? (summaryData.withdrawals?.total ?? 0) : 'Недоступно'}
              prefix={<CreditCardOutlined />}
              suffix={<span style={{ fontSize: 12, color: '#999' }}>({summaryData ? (summaryData.withdrawals?.count ?? 0) : '—'})</span>}
              precision={2}
              valueStyle={{ color: '#ff4d4f' }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card className={[isMobile ? 'netProfitStatCardMobile' : ''].filter(Boolean).join(' ')}>
            <Statistic
              title="Возвраты (арбитраж)"
              value={summaryData ? (summaryData.refunds?.total ?? 0) : 'Недоступно'}
              prefix={<RollbackOutlined />}
              suffix={<span style={{ fontSize: 12, color: '#999' }}>({summaryData ? (summaryData.refunds?.count ?? 0) : '—'})</span>}
              precision={2}
              valueStyle={{ color: '#ff4d4f' }}
            />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} className={styles.netProfitStatsRow}>
        {[
          ['Заявки на вывод (созданы)', summaryData?.withdrawal_requests],
          ['Ожидают выплаты (из созданных)', summaryData?.pending_withdrawals],
          ['Отклонённые заявки', summaryData?.rejected_withdrawals],
          ['Возвраты отклонённых выводов', summaryData?.withdrawal_returns],
        ].map(([title, metric]) => (
          <Col xs={24} sm={12} lg={6} key={String(title)}>
            <Card><Statistic title={title} value={summaryData ? (metric?.total ?? 0) : 'Недоступно'} precision={2} suffix="₽" />
              <span>Операций: {summaryData ? (metric?.count ?? 0) : '—'}</span>
            </Card>
          </Col>
        ))}
      </Row>
      <Alert style={{ marginBottom: 16 }} type="info" showIcon
        message="Выплаты считаются по дате обработки заявки и сумме к выплате"
        description="Отклонённые заявки не входят в выплаченное. Их возвраты на кошелёк показаны отдельно от пополнений и арбитража. Заявки считаются по дате создания, возвраты по дате операции. Часовой пояс: Москва." />
      {((summaryData?.unlinked_withdrawals?.count ?? 0) > 0 || (summaryData?.unclassified_topups?.count ?? 0) > 0) && (
        <Alert style={{ marginBottom: 16 }} type="warning" showIcon message="Есть операции для отдельной сверки"
          description={`Выводов без заявки: ${summaryData?.unlinked_withdrawals?.count ?? 0}; нераспознанных возвратов: ${summaryData?.unclassified_topups?.count ?? 0}. Они не включены в подтверждённые выплаты и пополнения.`} />
      )}
      <Card 
        title="Динамика доходов, расходов и прибыли"
        className={[
          'netProfitChartCard',
          isMobile ? 'netProfitChartCardMobile' : '',
        ].filter(Boolean).join(' ')}
      >
        {chartData.length > 0 ? (
          <div
            className={[
              'netProfitChartContainer',
              isMobile ? 'netProfitChartContainerMobile' : '',
            ].filter(Boolean).join(' ')}
            style={{ minHeight: 300 }}
          >
            <ResponsiveContainer width="100%" height="100%" minHeight={300}>
              <AreaChart 
                data={chartData}
                margin={{
                  top: 20,
                  right: isMobile ? 10 : 30,
                  left: isMobile ? 10 : 20,
                  bottom: 5,
                }}
              >
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis 
                  dataKey="date" 
                  fontSize={isMobile ? 10 : 12}
                  interval={isMobile ? 1 : 0}
                />
                <YAxis 
                  fontSize={isMobile ? 10 : 12}
                  tickFormatter={(value) => Math.abs(value) >= 1000 ? `${(value / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}k` : value.toLocaleString('ru-RU')}
                />
                <Tooltip 
                  formatter={(value: number) => `${value.toLocaleString('ru-RU')} ₽`}
                />
                <Legend />
                <Area type="monotone" dataKey="income" stroke="#52c41a" fill="#52c41a" fillOpacity={0.6} name="Доходы платформы" />
                <Area type="monotone" dataKey="expense" stroke="#ff4d4f" fill="#ff4d4f" fillOpacity={0.6} name="Ручные расходы" />
                <Area type="monotone" dataKey="expertPayouts" stroke="#fa8c16" fill="#fa8c16" fillOpacity={0.25} name="Разморожено экспертам" />
                <Area type="monotone" dataKey="profit" stroke="#1890ff" fill="#1890ff" fillOpacity={0.3} name="Прибыль" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--color-text-base, #2c2c2b)' }}>
            <p style={{ fontSize: 16, marginBottom: 8 }}>{profitError ? 'График недоступен' : 'Нет данных за выбранный период'}</p>
            <p style={{ fontSize: 14 }}>{profitError ? 'Не удалось загрузить операции.' : 'Учтённых операций за период нет.'}</p>
          </div>
        )}
      </Card>

      {(incomeData && incomeData.length > 0) || (expenseData && expenseData.length > 0) ? (
        <Card title="Ручные доходы и расходы" style={{ marginTop: 16 }}>
          <Row gutter={[16, 16]}>
            <Col xs={24} sm={12}>
              <Statistic
                title="Ручные доходы"
                value={incomeData?.reduce((sum: number, item: any) => sum + item.amount, 0) || 0}
                prefix="₽"
                precision={2}
                valueStyle={{ color: '#52c41a' }}
              />
            </Col>
            <Col xs={24} sm={12}>
              <Statistic
                title="Ручные расходы"
                value={expenseData?.reduce((sum: number, item: any) => sum + item.amount, 0) || 0}
                prefix="₽"
                precision={2}
                valueStyle={{ color: '#ff4d4f' }}
              />
            </Col>
          </Row>
        </Card>
      ) : null}
    </div>
  );
};

export default NetProfit;
