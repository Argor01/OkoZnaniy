import React, { useRef, useState, useEffect } from 'react';
import { Form, Typography, message, Modal, Upload } from 'antd';
import type { UploadFile } from 'antd';
import { PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';

import ArticleEditor from '@/features/knowledge/components/ArticleEditor';
import { articleText, cleanArticleHtml } from '@/features/knowledge/components/articleContent';
import { orderDescriptionHtml } from '@/features/orders/utils/description';
import { catalogApi } from '@/features/common/api/catalog';
import { ordersApi, Order } from '@/features/orders/api/orders';
import { AppInput } from '@/components/ui/AppInput';
import { AppSelect } from '@/components/ui/AppSelect';
import { AppButton } from '@/components/ui/AppButton';
import { DeadlinePicker } from '@/components/ui/DeadlinePicker';
import { AddNewItemModal } from '@/components/ui/AddNewItemModal';
import { useDeviceType } from '@/hooks/useDeviceType';
import { useSortedSubjects, useSortedWorkTypes } from '@/hooks';

import styles from './EditOrderModal.module.css';
import { logger } from '@/utils/logger';

interface EditOrderFormValues {
  title: string;
  description: string;
  deadline: dayjs.Dayjs;
  subject: number;
  work_type: number;
  price_type: 'fixed' | 'negotiable';
  budget?: number | null;
  client_note?: string;
}

interface DeadlineTimeValues {
  hours: number;
  minutes: number;
}

interface EditOrderModalProps {
  visible: boolean;
  onClose: () => void;
  order: Order | null;
  onSuccess?: () => void;
}

const EditOrderModal: React.FC<EditOrderModalProps> = ({
  visible,
  onClose,
  order,
  onSuccess,
}) => {
  const [form] = Form.useForm<EditOrderFormValues>();
  const queryClient = useQueryClient();
  const { isMobile, isTablet, isDesktop } = useDeviceType();
  const [submitLocked, setSubmitLocked] = useState(false);
  const [newWorkTypeModalVisible, setNewWorkTypeModalVisible] = useState(false);
  const [newSubjectModalVisible, setNewSubjectModalVisible] = useState(false);
  const [deadlineTime, setDeadlineTime] = useState<{ hours: number; minutes: number }>({ hours: 12, minutes: 0 });
  const submitGuardRef = useRef(false);
  const initializedOrderRef = useRef<number | null>(null);
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [removedFileIds, setRemovedFileIds] = useState<number[]>([]);
  const canManageFiles = Boolean(canEditFiles());

  function canEditFiles() {
    return order && order.available_actions?.can_edit
      && order.available_actions?.can_upload_task_files !== false;
  }

  const closeModal = () => {
    if (!submitGuardRef.current) onClose();
  };


  const lockSubmit = () => {
    submitGuardRef.current = true;
    setSubmitLocked(true);
  };

  const unlockSubmit = () => {
    submitGuardRef.current = false;
    setSubmitLocked(false);
  };

  const canEdit = Boolean(order?.available_actions?.can_edit);
  const priceLocked = Boolean(order?.expert);

  // Загрузка данных предмета и типа работы
  const {data: subjects = []} = useSortedSubjects();

  const {data: workTypes = []} = useSortedWorkTypes();

  // Инициализация формы данными заказа
  useEffect(() => {
    if (!visible) {
      initializedOrderRef.current = null;
      return;
    }
    if (order && initializedOrderRef.current !== order.id) {
      initializedOrderRef.current = order.id;
      setFileList((order.files || []).filter(file => file.file_type === 'task').map(file => ({
        uid: `existing-${file.id}`,
        name: file.filename,
        status: 'done' as const,
      })));
      setRemovedFileIds([]);
      // Устанавливаем значения формы
      const deadlineDate = order.deadline ? dayjs(order.deadline) : dayjs().add(7, 'day');
      setDeadlineTime({
        hours: deadlineDate.hour(),
        minutes: deadlineDate.minute(),
      });

      form.setFieldsValue({
        title: order.title,
        description: orderDescriptionHtml(order.description || '', order.content_format),
        deadline: deadlineDate.startOf('day'),
        subject: typeof order.subject === 'object' ? order.subject?.id : order.subject,
        work_type: typeof order.work_type === 'object' ? order.work_type?.id : order.work_type,
        price_type: order.price_type || 'fixed',
        budget: order.budget ? Number(order.budget) : undefined,
        client_note: order.client_note || '',
      });
    }
  }, [visible, order, form]);

  // Создание нового типа работы
  const createWorkTypeMutation = useMutation({
    mutationFn: (name: string) => catalogApi.createWorkType(name),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['workTypes'] });
      setNewWorkTypeModalVisible(false);
      message.success('Новый тип работы добавлен');
      if (data?.id) {
        form.setFieldValue('work_type', data.id);
      }
    },
    onError: () => {
      message.error('Ошибка при добавлении типа работы');
    },
  });

  // Создание нового предмета
  const createSubjectMutation = useMutation({
    mutationFn: (name: string) => catalogApi.createSubject(name),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['subjects'] });
      setNewSubjectModalVisible(false);
      message.success('Новый предмет добавлен');
      if (data?.id) {
        form.setFieldValue('subject', data.id);
      }
    },
    onError: () => {
      message.error('Ошибка при добавлении предмета');
    },
  });

  // Обновление заказа
  const updateOrderMutation = useMutation({
    mutationFn: async ({ orderId, data }: { orderId: number; data: Partial<Order> }) => {
      await ordersApi.updateOrder(orderId, data as any);
      // Keep successful operations in local state so retry never reuploads them.
      // Upload replacements first: a failed upload must not delete original files.
      for (const entry of fileList) {
        if (!entry.originFileObj) continue;
        const uploaded = await ordersApi.uploadOrderFile(orderId, entry.originFileObj, { file_type: 'task' });
        setFileList(current => current.map(file => file.uid === entry.uid ? {
          uid: `existing-${uploaded.id}`,
          name: uploaded.filename || entry.name,
          status: 'done' as const,
        } : file));
      }
      for (const fileId of removedFileIds) {
        await ordersApi.deleteOrderFile(orderId, fileId);
        setRemovedFileIds(current => current.filter(id => id !== fileId));
      }
    },
    onSuccess: () => {
      message.success('Заказ успешно обновлен!');
      queryClient.invalidateQueries({ queryKey: ['order'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      onSuccess?.();
      onClose();
    },
    onError: (error: Error) => {
      logger.error('Ошибка обновления заказа:', error);
      // The catch below explains partial success without closing the editor.
    },
  });

  const onFinish = async (values: EditOrderFormValues) => {
    if (!order || !canEdit || submitGuardRef.current) return;

    // Validate budget for fixed price
    if (!priceLocked && values.price_type === 'fixed' && (!values.budget || Number(values.budget) <= 0)) {
      message.error('Для фиксированной цены укажите стоимость');
      return;
    }

    lockSubmit();

    try {
      const deadlineWithTime = values.deadline
        .hour(deadlineTime.hours)
        .minute(deadlineTime.minutes)
        .second(0)
        .millisecond(0);

      const orderData: any = {
        title: values.title,
        description: cleanArticleHtml(values.description || ''),
        content_format: 'html',
        deadline: deadlineWithTime.toISOString(),
        subject_id: values.subject,
        work_type_id: values.work_type,
        price_type: values.price_type,
        budget: values.price_type === 'fixed' && values.budget ? String(values.budget) : null,
        client_note: values.client_note || '',
      };

      if (dayjs(order.deadline).isSame(deadlineWithTime, 'minute')) {
        delete orderData.deadline;
      }
      if (priceLocked) {
        delete orderData.price_type;
        delete orderData.budget;
      }
      await updateOrderMutation.mutateAsync({ orderId: order.id, data: orderData });

      await queryClient.invalidateQueries({ queryKey: ['order', String(order.id)] });
    } catch (error) {
      logger.error('❌ Ошибка при обновлении заказа:', error);
      const errMsg =
        (error as any)?.response?.data?.detail ||
        (error as any)?.response?.data?.deadline?.[0] ||
        (error as any)?.response?.data?.budget?.[0] ||
        (error as Error)?.message;
      message.error(`Не удалось сохранить все изменения. Успешные изменения сохранены; повторите сохранение оставшихся. ${errMsg || ''}`);
      queryClient.invalidateQueries({ queryKey: ['order'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
    } finally {
      unlockSubmit();
    }
  };

  if (!order) return null;

  return (
    <>
      <Modal
        title={
          <div className={styles.modalTitle}>
            Редактировать заказ №{order.id}
          </div>
        }
        open={visible}
        onCancel={closeModal}
        closable={!submitLocked}
        maskClosable={!submitLocked}
        keyboard={!submitLocked}
        onOk={() => form.submit()}
        width={isMobile ? '100%' : isTablet ? 700 : 900}
        style={isMobile ? { top: 0, paddingBottom: 0 } : { top: 20 }}
        bodyStyle={isMobile ? { height: '100vh', overflow: 'auto', padding: '16px' } : {}}
        okText="Сохранить изменения"
        cancelText="Отмена"
        okButtonProps={{
          loading: submitLocked || updateOrderMutation.isPending,
          disabled: !canEdit || submitLocked || updateOrderMutation.isPending,
          size: isMobile ? 'large' : 'large',
        }}
        cancelButtonProps={{
          onClick: closeModal,
          disabled: submitLocked,
          size: isMobile ? 'large' : 'large',
        }}
        wrapClassName={`${styles.editOrderModalWrap} ${isMobile ? styles.editOrderModalMobile : isTablet ? styles.editOrderModalTablet : styles.editOrderModalDesktop}`}
      >
        {!canEdit && (
          <div className={styles.editDisabledWarning}>
            <Typography.Text type="warning" strong>
              Редактирование недоступно для текущего состояния заказа
            </Typography.Text>
          </div>
        )}

        {priceLocked && canEdit && (
          <Typography.Paragraph type="secondary">
            Исполнитель получит уведомление об изменении задания. Согласованная стоимость сохраняется.
          </Typography.Paragraph>
        )}

        <Form
          form={form}
          layout="vertical"
          onFinish={onFinish}
          onFinishFailed={unlockSubmit}
          disabled={!canEdit || submitLocked}
        >
          <div className={styles.orderSection}>
            <Form.Item
              name="title"
              label="Название работы"
              rules={[{ required: true, message: 'Введите название работы' }]}
            >
              <AppInput
                placeholder="Введите название работы"
                className={styles.titleInput}
              />
            </Form.Item>

            <div className={styles.typeSubjectDateRow}>
              <Form.Item
                name="work_type"
                label="Тип работы"
                rules={[{ required: true, message: 'Выберите тип работы' }]}
                className={styles.typeField}
              >
                <AppSelect
                  placeholder="Тип работы"
                  className={styles.selectField}
                  showSearch
                  optionFilterProp="children"
                  filterOption={(input, option) =>
                    String(option?.children ?? '').toLowerCase().includes(input.toLowerCase())
                  }
                  getPopupContainer={() => document.body}
                  popupRender={(menu) => (
                    <>
                      {menu}
                      <div className={styles.selectDropdownFooter}>
                        <AppButton
                          variant="text"
                          icon={<PlusOutlined />}
                          onClick={() => setNewWorkTypeModalVisible(true)}
                          className={styles.selectDropdownButton}
                        >
                          Добавить новый тип работы
                        </AppButton>
                      </div>
                    </>
                  )}
                >
                  {workTypes.map((type) => (
                    <AppSelect.Option key={type.id} value={type.id}>
                      {type.name}
                    </AppSelect.Option>
                  ))}
                </AppSelect>
              </Form.Item>

              <Form.Item
                name="subject"
                label="Предмет"
                rules={[{ required: true, message: 'Выберите предмет' }]}
                className={styles.subjectField}
              >
                <AppSelect
                  placeholder="Предмет"
                  className={styles.selectField}
                  showSearch
                  optionFilterProp="children"
                  filterOption={(input, option) =>
                    String(option?.children ?? '').toLowerCase().includes(input.toLowerCase())
                  }
                  getPopupContainer={() => document.body}
                  popupRender={(menu) => (
                    <>
                      {menu}
                      <div className={styles.selectDropdownFooter}>
                        <AppButton
                          variant="text"
                          icon={<PlusOutlined />}
                          onClick={() => setNewSubjectModalVisible(true)}
                          className={styles.selectDropdownButton}
                        >
                          Добавить новый предмет
                        </AppButton>
                      </div>
                    </>
                  )}
                >
                  {subjects.map((subject) => (
                    <AppSelect.Option key={subject.id} value={subject.id}>
                      {subject.name}
                    </AppSelect.Option>
                  ))}
                </AppSelect>
              </Form.Item>

              <div className={styles.dateField}>
                <Form.Item
                  name="deadline"
                  label="Дата сдачи"
                  rules={[
                    { required: true, message: 'Выберите дату сдачи' },
                    {
                      validator: (_, value: dayjs.Dayjs | null) => {
                        if (!value) return Promise.resolve();
                        const now = dayjs();
                        const selectedDateTime = value.hour(deadlineTime.hours).minute(deadlineTime.minutes);
                        if (selectedDateTime.isAfter(now) || selectedDateTime.isSame(dayjs(order.deadline), 'minute')) return Promise.resolve();
                        return Promise.reject(new Error('Выберите дату и время позже текущего'));
                      },
                    },
                  ]}
                  className={styles.dateInputItem}
                >
                  <DeadlinePicker
                    timeValue={deadlineTime}
                    onTimeChange={setDeadlineTime}
                    className={styles.dateInput}
                    timeClassName={styles.timeSelectors}
                  />
                </Form.Item>
              </div>
            </div>

            <Form.Item
              name="description"
              rules={[
                {
                  validator: (_, value: string) =>
                    articleText(value || '', 'html')
                      ? Promise.resolve()
                      : Promise.reject(new Error('Введите описание работы')),
                },
              ]}
            >
              <ArticleEditor
                label="Описание работы"
                placeholder="Опишите задание: абзацы, списки, заголовки и выделение текста сохранятся."
                allowImages={false}
                value=""
                onChange={() => undefined}
              />
            </Form.Item>

            <Form.Item
              label="Файлы заказа"
              extra="До 50 МБ на файл. Добавление и удаление применяются после нажатия «Сохранить изменения». Кнопка «Отмена» не меняет файлы."
            >
              <Upload
                multiple
                fileList={fileList}
                disabled={!canManageFiles || submitLocked}
                accept=".doc,.docx,.pdf,.rtf,.txt,.ppt,.pptx,.xls,.xlsx,.csv,.dwg,.dxf,.cdr,.cdw,.bak,.jpg,.jpeg,.png,.bmp,.svg,.zip,.rar,.7z"
                beforeUpload={(file) => {
                  if (file.size >= 50 * 1024 * 1024) {
                    message.error('Максимальный размер файла: 50 МБ');
                    return Upload.LIST_IGNORE;
                  }
                  const allowed = ['doc', 'docx', 'pdf', 'rtf', 'txt', 'ppt', 'pptx', 'xls', 'xlsx', 'csv', 'dwg', 'dxf', 'cdr', 'cdw', 'bak', 'jpg', 'jpeg', 'png', 'bmp', 'svg', 'zip', 'rar', '7z'];
                  if (!allowed.includes(file.name.split('.').pop()?.toLowerCase() || '')) {
                    message.error('Неподдерживаемый формат файла');
                    return Upload.LIST_IGNORE;
                  }
                  setFileList(current => [...current, {
                    uid: file.uid, name: file.name, originFileObj: file,
                  }]);
                  return false;
                }}
                onRemove={(file) => {
                  if (submitGuardRef.current || !canManageFiles) return false;
                  if (file.uid.startsWith('existing-')) {
                    const id = Number(file.uid.slice('existing-'.length));
                    setRemovedFileIds(current => current.includes(id) ? current : [...current, id]);
                  }
                  setFileList(current => current.filter(entry => entry.uid !== file.uid));
                  return true;
                }}
                showUploadList={{ showRemoveIcon: canManageFiles && !submitLocked }}
              >
                <AppButton variant="secondary" icon={<UploadOutlined />} disabled={!canManageFiles || submitLocked}>
                  Добавить файлы
                </AppButton>
              </Upload>
              {removedFileIds.length > 0 && (
                <Typography.Text type="warning">
                  Будет удалено файлов: {removedFileIds.length}
                </Typography.Text>
              )}
            </Form.Item>

            <Form.Item
              name="price_type"
              label="Тип цены"
              rules={[{ required: true, message: 'Выберите тип цены' }]}
            >
              <AppSelect
                disabled={priceLocked}
                placeholder="Тип цены"
                className={styles.selectField}
                getPopupContainer={() => document.body}
              >
                <AppSelect.Option value="fixed">Фиксированная цена</AppSelect.Option>
                <AppSelect.Option value="negotiable">Договорная цена</AppSelect.Option>
              </AppSelect>
            </Form.Item>

            <Form.Item
              noStyle
              shouldUpdate={(prev, next) => prev.price_type !== next.price_type}
            >
              {({ getFieldValue }) => {
                const priceType = getFieldValue('price_type');
                if (priceType !== 'fixed') return null;
                return (
                  <Form.Item
                    name="budget"
                    label="Стоимость (₽)"
                    rules={[
                      {
                        validator: (_, value) => {
                          if (priceType === 'fixed' && (value === undefined || value === null || Number(value) <= 0)) {
                            return Promise.reject(new Error('Для фиксированной цены укажите стоимость'));
                          }
                          return Promise.resolve();
                        }
                      }
                    ]}
                  >
                    <AppInput.Number
                      disabled={priceLocked}
                      placeholder="Стоимость"
                      min={1}
                      className={`${styles.priceInput} ${styles.fullWidth}`}
                    />
                  </Form.Item>
                );
              }}
            </Form.Item>

            <Form.Item
              name="client_note"
              label="Поле, видимое только для вас"
              tooltip="Эта заметка будет видна только вам при просмотре заказа"
            >
              <AppInput.TextArea
                placeholder="Добавьте заметку к заказу (видна только вам)"
                rows={3}
                className={styles.descriptionTextarea}
              />
            </Form.Item>
          </div>
        </Form>
      </Modal>

      {/* Модалка для нового типа работы */}
      <AddNewItemModal
        title="Добавить новый тип работы"
        placeholder="Название типа работы"
        emptyMessage="Введите название типа работы"
        open={newWorkTypeModalVisible}
        onOk={(name) => createWorkTypeMutation.mutate(name)}
        onCancel={() => setNewWorkTypeModalVisible(false)}
        confirmLoading={createWorkTypeMutation.isPending}
      />

      {/* Модалка для нового предмета */}
      <AddNewItemModal
        title="Добавить новый предмет"
        placeholder="Название предмета"
        emptyMessage="Введите название предмета"
        open={newSubjectModalVisible}
        onOk={(name) => createSubjectMutation.mutate(name)}
        onCancel={() => setNewSubjectModalVisible(false)}
        confirmLoading={createSubjectMutation.isPending}
      />
    </>
  );
};

export default EditOrderModal;
