import React from 'react';
export const PublishedAt = ({ value }: { value?: string }) => {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return <time dateTime={value} style={{ fontSize: 14, opacity: 0.8, display: 'block', marginTop: 6 }}>
    Опубликовано: {new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}
  </time>;
};
