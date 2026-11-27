import React, { useState } from 'react';
import ArticleBody from '@/features/knowledge/components/ArticleBody';
import ArticleEditor from '@/features/knowledge/components/ArticleEditor';
import { articleText, cleanArticleHtml } from '@/features/knowledge/components/articleContent';
import { shopDescriptionHtml, shopDescriptionText } from '@/features/shop/utils/description';
import {
  ArrowLeftOutlined,
  CalendarOutlined,
  DeleteOutlined,
  EditOutlined,
  UploadOutlined,
  DollarOutlined,
  DownloadOutlined,
  EyeOutlined,
  FileOutlined,
  LockOutlined,
  ShoppingCartOutlined,
  StarOutlined,
  UserOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Avatar, Button, Form, Input, InputNumber, List, Modal, Popconfirm, Rate, Select, Space, Spin, Tag, Tooltip, Typography, Upload, message } from 'antd';
import type { UploadFile } from 'antd';
import apiClient from '@/api/client';
import { ALLOWED_FILE_EXTENSIONS } from '@/constants/files';
import { useSortedSubjects, useSortedWorkTypes } from '@/hooks';
import { format } from 'date-fns';
import { ru } from 'date-fns/locale';
import { useNavigate, useParams } from 'react-router-dom';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { useDashboard } from '@/contexts/DashboardContext';
import { shopApi } from '@/features/shop/api/shop';
import type { Work, WorkFile } from '@/features/shop/types';
import { useCurrentUser } from '@/hooks/queries';
import { formatCurrency, getDisplayUsername, isEmailLike, truncateFileName } from '@/utils/formatters';
import styles from './ShopWorkDetail.module.css';
import { SEO } from '@/features/common';

const { Title, Text } = Typography;

const READY_WORK_PURCHASE_WARNING = 'Файл будет доступен для скачивания сразу после оплаты. Готовые работы возврату не подлежат, дальнейшие корректировки и доработки — за дополнительную плату.';


type EditValues = {
  title: string; description: string; price: number; subject: number; work_type: number;
};

const ReadyWorkEditor: React.FC<{ work: Work; onClose: () => void; onSaved: (work: Work) => void }> = ({
  work, onClose, onSaved,
}) => {
  const [form] = Form.useForm<EditValues>();
  const [removed, setRemoved] = useState<number[]>([]);
  const [uploads, setUploads] = useState<UploadFile[]>([]);
  const [cover, setCover] = useState<UploadFile[]>([]);
  const [removeCover, setRemoveCover] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { data: subjects = [] } = useSortedSubjects();
  const { data: workTypes = [] } = useSortedWorkTypes();
  const kept = (work.files || []).filter(file => !removed.includes(file.id));
  const optionsWithCurrent = (items: { id: number; name: string }[], id: number, name?: string) =>
    (items.some(item => item.id === id) ? items : [{ id, name: name || String(id) }, ...items])
      .map(item => ({ value: item.id, label: item.name }));

  const cancel = () => {
    if (saving) return;
    if (!dirty) { onClose(); return; }
    Modal.confirm({
      title: 'Закрыть без сохранения?',
      content: 'Изменения полей и файлов не будут сохранены.',
      okText: 'Закрыть', cancelText: 'Продолжить редактирование', onOk: onClose,
    });
  };

  const save = async () => {
    if (saving) return;
    let values: EditValues;
    try { values = await form.validateFields(); } catch { return; }
    if (kept.length + uploads.length < 1 || kept.length + uploads.length > 5) {
      setError('В работе должно быть от 1 до 5 файлов.'); return;
    }
    setSaving(true); setError('');
    const data = new FormData();
    data.append('title', values.title.trim());
    data.append('description', cleanArticleHtml(values.description || ''));
    data.append('content_format', 'html');
    data.append('price', String(values.price));
    data.append('subject', String(values.subject));
    data.append('work_type', String(values.work_type));
    if (work.updated_at) data.append('expected_updated_at', work.updated_at);
    removed.forEach(id => data.append('remove_file_ids', String(id)));
    uploads.forEach(file => { if (file.originFileObj) data.append('work_files', file.originFileObj); });
    if (cover[0]?.originFileObj) data.append('preview', cover[0].originFileObj);
    else if (removeCover) data.append('remove_preview', 'true');
    try {
      const response = await apiClient.patch<Work>(`/shop/works/${work.id}/`, data, { timeout: 180000 });
      onSaved(response.data);
    } catch (cause) {
      const body = (cause as { response?: { data?: Record<string, unknown> } })?.response?.data;
      const labels: Record<string, string> = {
        title: 'Название', description: 'Описание', price: 'Цена', subject: 'Предмет',
        work_type: 'Тип работы', preview: 'Обложка', work_files: 'Файлы', remove_file_ids: 'Файлы',
      };
      setError(body && typeof body === 'object'
        ? Object.entries(body).map(([key, value]) =>
          `${labels[key] ? labels[key] + ': ' : ''}${Array.isArray(value) ? value.join(' ') : String(value)}`
        ).join('\n')
        : 'Не удалось сохранить работу. Проверьте соединение и попробуйте снова.');
    } finally { setSaving(false); }
  };

  return (
    <Modal open title="Редактировать готовую работу" width={760}
      onCancel={cancel} onOk={save} okText="Сохранить изменения" cancelText="Отмена"
      confirmLoading={saving} cancelButtonProps={{ disabled: saving }}
      closable={!saving} keyboard={!saving} maskClosable={false}>
      <Form form={form} layout="vertical" disabled={saving} onValuesChange={() => setDirty(true)}
        initialValues={{ title: work.title, description: shopDescriptionHtml(work.description, work.content_format), price: Number(work.price),
          subject: work.subject, work_type: work.work_type }}>
        {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16, whiteSpace: 'pre-line' }} />}
        <Form.Item name="title" label="Название работы"
          rules={[{ required: true, whitespace: true, message: 'Введите название' }, { max: 200 }]}>
          <Input maxLength={200} />
        </Form.Item>
        <Form.Item name="price" label="Стоимость, ₽"
          rules={[{ required: true, message: 'Укажите стоимость' }, { type: 'number', min: 0.01, max: 99999999.99 }]}>
          <InputNumber min={0.01} max={99999999.99} precision={2} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="subject" label="Предмет" rules={[{ required: true, message: 'Выберите предмет' }]}>
          <Select showSearch optionFilterProp="label"
            options={optionsWithCurrent(subjects, work.subject, work.subject_name)} />
        </Form.Item>
        <Form.Item name="work_type" label="Тип работы" rules={[{ required: true, message: 'Выберите тип работы' }]}>
          <Select showSearch optionFilterProp="label"
            options={optionsWithCurrent(workTypes, work.work_type, work.work_type_name)} />
        </Form.Item>
        <Form.Item name="description"
          rules={[{ validator: (_, value) => (articleText(value || '', 'html') ? Promise.resolve() : Promise.reject(new Error('Добавьте описание'))) }]}>
          {/* value и onChange подставляет Form.Item */}
          <ArticleEditor label="Описание" allowImages={false} value="" onChange={() => undefined}
            placeholder="Содержание, объём и что внутри работы. Заголовки, списки и абзацы сохранятся." />
        </Form.Item>
        <Form.Item label="Обложка работы">
          {work.preview && !removeCover && !cover.length && (
            <div style={{ marginBottom: 12 }}>
              <img src={work.preview} alt="Текущая обложка"
                style={{ maxWidth: '100%', maxHeight: 160, display: 'block', objectFit: 'contain' }} />
              <Button type="text" danger disabled={saving} onClick={() => { setRemoveCover(true); setDirty(true); }}>
                Убрать обложку
              </Button>
            </div>
          )}
          {removeCover && !cover.length && <Space wrap style={{ marginBottom: 8 }}>
            <Text type="secondary">Обложка будет убрана после сохранения.</Text>
            <Button type="link" disabled={saving} onClick={() => setRemoveCover(false)}>Вернуть обложку</Button>
          </Space>}
          <Upload accept="image/*" listType="picture" fileList={cover} maxCount={1} disabled={saving}
            beforeUpload={file => {
              if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) {
                message.error('Выберите изображение до 5 МБ.'); return Upload.LIST_IGNORE;
              }
              return false;
            }}
            onChange={({ fileList }) => { setCover(fileList); setDirty(true); }}>
            <Button icon={<UploadOutlined />} disabled={saving}>Выбрать обложку</Button>
          </Upload>
        </Form.Item>
        <Form.Item label={`Файлы работы (${kept.length + uploads.length}/5)`}>
          <List size="small" dataSource={work.files || []} renderItem={file => {
            const isRemoved = removed.includes(file.id);
            return <List.Item actions={[
              <Button key="remove" type="link" danger={!isRemoved} disabled={saving}
                aria-label={`${isRemoved ? 'Вернуть' : 'Убрать'} файл ${file.name}`}
                onClick={() => {
                  setRemoved(ids => isRemoved ? ids.filter(id => id !== file.id) : [...ids, file.id]);
                  setDirty(true);
                }}>{isRemoved ? 'Вернуть' : 'Убрать'}</Button>,
            ]}>
              <Text delete={isRemoved} style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
                {file.name}{isRemoved ? ' (будет убран)' : ''}
              </Text>
            </List.Item>;
          }} />
          <Upload multiple fileList={uploads} disabled={saving}
            accept={ALLOWED_FILE_EXTENSIONS.map(ext => `.${ext}`).join(',')}
            beforeUpload={file => {
              const ext = file.name.split('.').pop()?.toLowerCase() || '';
              if (!ALLOWED_FILE_EXTENSIONS.includes(ext) || file.size > 50 * 1024 * 1024) {
                message.error('Неподдерживаемый формат или файл больше 50 МБ.'); return Upload.LIST_IGNORE;
              }
              return false;
            }}
            onChange={({ fileList }) => { setUploads(fileList); setDirty(true); }}>
            <Button icon={<UploadOutlined />} disabled={saving} style={{ marginTop: 12 }}>Добавить файлы</Button>
          </Upload>
          <Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
            До 5 файлов, каждый до 50 МБ. Файлы изменятся только после сохранения.
          </Text>
        </Form.Item>
      </Form>
    </Modal>
  );
};

const ShopWorkDetail: React.FC = () => {
  const { workId } = useParams<{ workId: string }>();
  const navigate = useNavigate();
  const dashboard = useDashboard();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  const { data: userProfile, isLoading: isUserLoading } = useCurrentUser();

  React.useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const { data: work, isLoading: isWorkLoading, isError } = useQuery({
    queryKey: ['shop-work', workId],
    queryFn: () => shopApi.getWork(Number(workId)),
    enabled: !!workId,
    staleTime: 5 * 60 * 1000,
  });

  const { data: purchases = [] } = useQuery({
    queryKey: ['shop-purchases'],
    queryFn: () => shopApi.getPurchases(),
  });

  const purchase = React.useMemo(() => {
    const list = Array.isArray(purchases) ? purchases : [];
    const id = Number(workId);
    if (!Number.isFinite(id) || id <= 0) return undefined;
    return list.find((p) => p.work === id);
  }, [purchases, workId]);

  const deleteMutation = useMutation({
    mutationFn: (targetWorkId: number) => shopApi.deleteWork(targetWorkId),
    onSuccess: () => {
      message.success('Работа успешно удалена');
      queryClient.invalidateQueries({ queryKey: ['shop-works'] });
      queryClient.invalidateQueries({ queryKey: ['shop-work', Number(workId)] });
      navigate('/shop/ready-works');
    },
    onError: () => {
      message.error('Ошибка при удалении работы');
    },
  });

  const rateMutation = useMutation({
    mutationFn: ({ purchaseId, rating }: { purchaseId: number; rating: number }) =>
      shopApi.ratePurchase(purchaseId, rating),
    onSuccess: () => {
      message.success('Оценка сохранена');
      queryClient.invalidateQueries({ queryKey: ['shop-purchases'] });
    },
    onError: () => {
      message.error('Не удалось сохранить оценку');
    },
  });

  const confirmMutation = useMutation({
    mutationFn: (purchaseId: number) => shopApi.confirmPurchaseCompletion(purchaseId),
    onSuccess: () => {
      message.success('Выполнение подтверждено, средства разблокированы');
      queryClient.invalidateQueries({ queryKey: ['shop-purchases'] });
    },
    onError: (error: any) => message.error(error?.response?.data?.detail || 'Не удалось подтвердить выполнение'),
  });

  const disputeMutation = useMutation({
    mutationFn: (purchaseId: number) => shopApi.disputePurchase(purchaseId),
    onSuccess: () => {
      message.success('Спор открыт. Средства заморожены до разрешения.');
      queryClient.invalidateQueries({ queryKey: ['shop-purchases'] });
    },
    onError: (error: any) => {
      const detail = error?.response?.data?.detail;
      message.error(detail || 'Не удалось открыть спор');
    },
  });

  const handleDispute = () => {
    if (!purchase) return;
    Modal.confirm({
      title: 'Открыть спор?',
      content: 'Вы уверены, что хотите открыть спор? Доступ к файлу будет отозван до разрешения спора.',
      okText: 'Да, открыть спор',
      cancelText: 'Отмена',
      okType: 'danger',
      centered: true,
      onOk: () => disputeMutation.mutate(purchase.id),
    });
  };

  if (isWorkLoading) {
    return (
      <div className={styles.centered}>
        <Spin size="large" />
      </div>
    );
  }

  if (isError || !work) {
    return (
      <div className={styles.notFound}>
        <Title level={3}>Работа не найдена</Title>
        <AppButton variant="primary" onClick={() => navigate('/shop/ready-works')}>
          Вернуться к магазину
        </AppButton>
      </div>
    );
  }

  const authorName = work.author?.name?.trim();
  const fallbackAuthorName = work.author_name?.trim();
  const authorDisplayName = work.author
    ? getDisplayUsername(work.author)
    : authorName && !isEmailLike(authorName)
      ? authorName
      : fallbackAuthorName && !isEmailLike(fallbackAuthorName)
        ? fallbackAuthorName
        : 'Неизвестен';

  const handleDelete = () => {
    deleteMutation.mutate(work.id);
  };

  const processPurchase = () => {
    shopApi
      .purchaseWork(work.id)
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ['shop-purchases'] });
        message.success('Работа куплена! Файл доступен для скачивания.');
      })
      .catch((error: unknown) => {
        const detail = (error as { response?: { data?: { error?: string; detail?: string } } })?.response?.data?.error ||
          (error as { response?: { data?: { error?: string; detail?: string } } })?.response?.data?.detail;
        message.error(detail || 'Не удалось купить работу');
      });
  };

  const handlePurchase = () => {
    Modal.confirm({
      title: 'Покупка готовой работы',
      content: READY_WORK_PURCHASE_WARNING,
      okText: 'Купить',
      cancelText: 'Отмена',
      centered: true,
      onOk: processPurchase,
    });
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
  };

  return (
    <div className={styles.page}>
      {editing && userProfile?.id === work.author?.id && (
        <ReadyWorkEditor work={work} onClose={() => setEditing(false)} onSaved={updated => {
          queryClient.setQueryData(['shop-work', workId], updated);
          queryClient.invalidateQueries({ queryKey: ['shop-works'] });
          queryClient.invalidateQueries({ queryKey: ['shop-my-works'] });
          queryClient.invalidateQueries({ queryKey: ['shop-purchases'] });
          setEditing(false);
          message.success(updated.moderation_status === 'pending'
            ? 'Изменения сохранены. Работа отправлена на модерацию.'
            : 'Изменения сохранены.');
        }} />
      )}
      <SEO
        title={`${work.title} — Магазин | Око Знаний`}
        description={shopDescriptionText(work.description, work.content_format).slice(0, 160) || work.title}
        canonical={`https://okoznaniy.ru/shop/works/${workId}`}
      />
      <div className={styles.pageInner}>
        <AppButton
          icon={<ArrowLeftOutlined />}
          onClick={() => navigate(-1)}
          className={styles.backButton}
          size={isMobile ? 'middle' : 'large'}
        >
          Назад
        </AppButton>

        <AppCard className={styles.mainCard}>
          <Space direction="vertical" size="large" className={styles.fullWidth}>
            <div>
              <Space align="start" className={`${styles.fullWidth} ${styles.headerRow}`}>
                <Title level={isMobile ? 3 : 2} className={styles.workTitle}>{work.title}</Title>
                <Tag color="purple" className={styles.typeTag}>
                  {work.work_type_name || work.category || 'Тип работы'}
                </Tag>
              </Space>
            </div>

            {work.preview && (
              <div className={styles.preview}>
                <img src={work.preview} alt={work.title} className={styles.previewImage} />
              </div>
            )}

            <div className={styles.sectionStack}>
              <div className={styles.clientInfo}>
                <Space
                  size={12}
                  style={{ cursor: work.author?.username ? 'pointer' : 'default' }}
                  onClick={() => {
                    if (work.author?.username) {
                      navigate(`/user/${work.author.username}`);
                    }
                  }}
                >
                  <Avatar
                    size={48}
                    src={work.author?.avatar || work.author_avatar}
                    icon={<UserOutlined />}
                    className={styles.clientAvatar}
                  />
                  <div>
                    <Text strong className={styles.clientName} style={{ cursor: work.author?.username ? 'pointer' : 'default' }}>
                      {authorDisplayName}
                    </Text>
                    <Text type="secondary" className={styles.clientOrders} style={{ display: 'block' }}>
                      Рейтинг: {work.author?.rating || 0}
                    </Text>
                  </div>
                </Space>
              </div>

              <div className={styles.infoGrid}>
                <AppCard size="small" className={styles.infoCard}>
                  <div className={styles.centeredStat}>
                    <Text type="secondary" className={styles.statLabel}>Просмотры</Text>
                    <Space align="center" className={styles.centeredRow}>
                      <EyeOutlined className={styles.mutedIcon} />
                      <Text className={styles.mutedValue}>{work.viewsCount || 0}</Text>
                    </Space>
                  </div>
                </AppCard>

                <AppCard size="small" className={styles.infoCard}>
                  <Space direction="vertical" size={4} className={styles.fullWidth}>
                    <Text type="secondary" className={styles.infoLabel}>Предмет</Text>
                    <Text className={styles.subjectValue}>
                      {work.subject_name || work.subject || 'Не указан'}
                    </Text>
                  </Space>
                </AppCard>

                <AppCard size="small" className={styles.infoCard}>
                  <Space direction="vertical" size={4} className={styles.fullWidth}>
                    <Text type="secondary" className={styles.infoLabel}>Цена</Text>
                    <Space align="center">
                      <DollarOutlined className={styles.priceIcon} />
                      <Text className={styles.priceValue}>{formatCurrency(work.price)}</Text>
                    </Space>
                  </Space>
                </AppCard>

                <AppCard size="small" className={styles.infoCard}>
                  <Space direction="vertical" size={4} className={styles.fullWidth}>
                    <Text type="secondary" className={styles.infoLabel}>Рейтинг</Text>
                    <Space align="center" wrap className={styles.ratingRow}>
                      <StarOutlined className={styles.ratingIcon} />
                      <Rate disabled value={work.rating} className={styles.rateSmall} />
                      <Text className={styles.ratingCount}>({work.reviewsCount || 0})</Text>
                    </Space>
                  </Space>
                </AppCard>

                <AppCard size="small" className={styles.infoCard}>
                  <Space direction="vertical" size={4} className={styles.fullWidth}>
                    <Text type="secondary" className={styles.infoLabel}>Создана</Text>
                    <Space align="center">
                      <CalendarOutlined className={styles.createdIcon} />
                      <Text className={styles.createdValue}>
                        {work.created_at ? format(new Date(work.created_at), 'dd.MM.yyyy', { locale: ru }) : 'Недавно'}
                      </Text>
                    </Space>
                  </Space>
                </AppCard>
              </div>
            </div>

            <div>
              <Title level={4}>Описание работы</Title>
              <ArticleBody
                className={styles.description}
                value={shopDescriptionHtml(work.description, work.content_format) || '<p>Описание отсутствует</p>'}
                format="html"
              />
            </div>

            {purchase && purchase.delivered_file_available && (
              <div>
                <Title level={4}>Ваша оценка</Title>
                {purchase.rating ? (
                  <Rate disabled value={purchase.rating} />
                ) : (
                  <Rate
                    value={0}
                    onChange={(value) => {
                      if (purchase) {
                        rateMutation.mutate({ purchaseId: purchase.id, rating: value });
                      }
                    }}
                  />
                )}
              </div>
            )}

            {purchase && purchase.status === 'paid' && purchase.seconds_until_hold_end && purchase.seconds_until_hold_end > 0 && (
              <AppCard size="small" style={{ background: '#fff7e6', borderColor: '#ffd591' }}>
                <Space>
                  <WarningOutlined style={{ color: '#fa8c16', fontSize: 16 }} />
                  <Text>
                    Возврат возможен ещё{' '}
                    <Text strong style={{ color: '#fa8c16' }}>
                      {Math.floor(purchase.seconds_until_hold_end / 86400)}д {Math.floor((purchase.seconds_until_hold_end % 86400) / 3600)}ч
                    </Text>
                  </Text>
                </Space>
              </AppCard>
            )}

            {work.files && work.files.length > 0 && (
              <div>
                <Title level={4}>Прикрепленные файлы</Title>
                <List
                  dataSource={work.files}
                  renderItem={(file: WorkFile) => (
                    <List.Item
                      actions={
                        purchase && purchase.delivered_file_available
                          ? [
                              <AppButton
                                key={`open-${file.id}`}
                                variant="link"
                                icon={<DownloadOutlined />}
                                onClick={async () => {
                                  if (!purchase) return;
                                  try {
                                    const blob = await shopApi.downloadPurchaseFile(purchase.id);
                                    const objectUrl = window.URL.createObjectURL(blob);
                                    const link = document.createElement('a');
                                    link.href = objectUrl;
                                    link.download = file.name || 'work';
                                    document.body.appendChild(link);
                                    link.click();
                                    link.remove();
                                    window.URL.revokeObjectURL(objectUrl);
                                  } catch {
                                    message.error('Не удалось скачать файл');
                                  }
                                }}
                              >
                                Скачать
                              </AppButton>,
                            ]
                          : userProfile?.id === work.author?.id
                            ? []
                            : [
                                <AppButton
                                  key={`buy-${file.id}`}
                                  variant="link"
                                  icon={<LockOutlined />}
                                  onClick={handlePurchase}
                                >
                                  Купить, чтобы скачать
                                </AppButton>,
                              ]
                      }
                    >
                      <List.Item.Meta
                        avatar={<FileOutlined className={styles.fileIcon} />}
                        title={truncateFileName(file.name)}
                        description={`${file.file_type || 'Неизвестный тип'} • ${formatFileSize(file.file_size || 0)}`}
                      />
                    </List.Item>
                  )}
                />
              </div>
            )}

            {userProfile?.id === work.author?.id && (
              <AppButton variant="primary" size="large" icon={<EditOutlined />}
                onClick={() => setEditing(true)}>Редактировать работу</AppButton>
            )}

            <div className={styles.actionRow}>
              {isUserLoading ? (
                <div className={styles.centered}>
                  <Spin />
                </div>
              ) : userProfile?.id === work.author?.id ? (
                <Popconfirm
                  title="Удалить работу?"
                  description="Вы уверены, что хотите удалить эту работу? Это действие нельзя отменить."
                  onConfirm={handleDelete}
                  okText="Да"
                  cancelText="Нет"
                >
                  <AppButton
                    variant="danger"
                    size="large"
                    icon={<DeleteOutlined />}
                    loading={deleteMutation.isPending}
                    className={styles.actionButton}
                  >
                    Удалить работу
                  </AppButton>
                </Popconfirm>
              ) : purchase ? (
                <Space>
                  {purchase.status === 'paid' && (
                    <AppButton
                      variant="primary"
                      size="large"
                      loading={confirmMutation.isPending}
                      onClick={() => Modal.confirm({
                        title: 'Подтвердить выполнение?',
                        content: 'Средства автора и партнёра будут разблокированы сразу. Отменить действие нельзя.',
                        okText: 'Подтвердить', cancelText: 'Отмена',
                        onOk: () => confirmMutation.mutate(purchase.id),
                      })}
                      className={styles.actionButton}
                    >Подтвердить выполнение</AppButton>
                  )}
                  {purchase.status === 'paid' && purchase.seconds_until_hold_end && purchase.seconds_until_hold_end > 0 && (
                    <AppButton
                      variant="outline"
                      danger
                      size="large"
                      onClick={handleDispute}
                      loading={disputeMutation.isPending}
                      className={styles.actionButton}
                    >
                      Спор
                    </AppButton>
                  )}
                  <AppButton
                    variant="primary"
                    size="large"
                    disabled={!purchase.delivered_file_available || purchase.status === 'disputed'}
                    onClick={async () => {
                      if (!purchase.delivered_file_available) return;
                      try {
                        const blob = await shopApi.downloadPurchaseFile(purchase.id);
                        const blobUrl = window.URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = blobUrl;
                        a.download = purchase.delivered_file_name || 'file';
                        document.body.appendChild(a);
                        a.click();
                        a.remove();
                        window.URL.revokeObjectURL(blobUrl);
                      } catch (e: unknown) {
                        const status = (e as { response?: { status?: number } })?.response?.status;
                        if (status === 401) {
                          message.error('Не авторизовано для скачивания файла');
                        } else {
                          message.error('Ошибка при скачивании файла');
                        }
                      }
                    }}
                    className={`${styles.actionButton} ${styles.downloadButton}`}
                  >
                    Скачать
                  </AppButton>
                </Space>
              ) : (
                <AppButton
                  variant="primary"
                  size="large"
                  icon={<ShoppingCartOutlined />}
                  onClick={handlePurchase}
                  className={styles.actionButton}
                >
                  Купить за {formatCurrency(work.price)}
                </AppButton>
              )}
            </div>
          </Space>
        </AppCard>
      </div>
    </div>
  );
};

export default ShopWorkDetail;
