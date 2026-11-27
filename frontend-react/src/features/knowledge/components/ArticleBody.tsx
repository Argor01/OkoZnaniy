import React from 'react';
import { articleHtml } from './articleContent';
import styles from './ArticleEditor.module.css';
export default function ArticleBody({ value, format, className = '' }: { value: string; format?: string; className?: string }) {
  return <div className={`${styles.prose} ${className}`} dangerouslySetInnerHTML={{ __html: articleHtml(value, format) }} />;
}
