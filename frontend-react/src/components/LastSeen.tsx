import { useEffect, useState } from 'react';
import { Typography } from 'antd';

export interface PresenceData { last_seen?: string | null; is_online?: boolean }

export const LastSeen = ({ user, compact = false }: { user: PresenceData; compact?: boolean }) => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  const stamp = user.last_seen ? Date.parse(user.last_seen) : NaN;
  const known = Number.isFinite(stamp);
  const online = known && user.is_online === true && now - stamp < 300000;
  const date = known ? new Date(stamp).toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : '';
  const label = online ? 'В сети' : known
    ? (compact ? date : `Был(а) в сети: ${date}`)
    : 'Нет данных об активности';
  const title = online ? 'Активность за последние 5 минут'
    : known ? `${date} (${Intl.DateTimeFormat().resolvedOptions().timeZone})` : label;
  return <Typography.Text data-testid="last-seen" type={online ? 'success' : 'secondary'} title={title} style={{ fontSize: 14 }}>{online ? '● ' : ''}{label}</Typography.Text>;
};
