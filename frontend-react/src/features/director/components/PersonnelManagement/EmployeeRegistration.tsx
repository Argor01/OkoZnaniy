import React, { useState } from 'react';
import { Form, Input, Select, Button, Card, Space, message, Typography } from 'antd';
import { UserOutlined, MailOutlined, PhoneOutlined, LockOutlined, PlusOutlined, EnvironmentOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { registerEmployee } from '@/features/director/api/directorApi';
import type { RegisterEmployeeRequest } from '@/features/director/api/types';
import { logger } from '@/utils/logger';

const { Option } = Select;
const { Title } = Typography;

const EmployeeRegistration: React.FC = () => {
  const [form] = Form.useForm();
  const queryClient = useQueryClient();
  const [autoGeneratePassword, setAutoGeneratePassword] = useState(true);
  const [selectedRole, setSelectedRole] = useState<string>('');
  const isMobile = window.innerWidth <= 840;

  const generatePassword = () => {
    const length = 12;
    const charset = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*';
    let password = '';
    for (let i = 0; i < length; i++) {
      password += charset.charAt(Math.floor(Math.random() * charset.length));
    }
    return password;
  };

  const handleGeneratePassword = () => {
    const newPassword = generatePassword();
    form.setFieldsValue({ password: newPassword });
    setAutoGeneratePassword(false);
    message.success('Пароль сгенерирован');
  };

  const registerMutation = useMutation({
    mutationFn: (data: RegisterEmployeeRequest) => registerEmployee(data),
    onSuccess: () => {
      message.success('Сотрудник успешно зарегистрирован');
      form.resetFields();
      setAutoGeneratePassword(true);
      queryClient.invalidateQueries({ queryKey: ['director-personnel'] });
    },
    onError: (error: any) => {
      const errorMessage = error.response?.data?.message || error.response?.data?.detail || 'Ошибка при регистрации сотрудника';
      message.error(errorMessage);
    },
  });

  const onFinish = (values: any) => {
    
    if (values.phone) {
      const phoneRegex = /^\+?[1-9]\d{1,14}$/;
      const cleanPhone = values.phone.replace(/[^\d+]/g, '');
      
      if (!phoneRegex.test(cleanPhone)) {
        message.error('Некорректный формат номера телефона');
        return;
      }
      
      
      const digitsOnly = cleanPhone.replace(/^\+/, '');
      if (digitsOnly.length < 7 || digitsOnly.length > 15) {
        message.error('Номер телефона должен содержать от 7 до 15 цифр');
        return;
      }
    }

    const data: RegisterEmployeeRequest = {
      email: values.email,
      first_name: values.firstName,
      last_name: values.lastName,
      phone: values.phone ? values.phone.replace(/[^\d+]/g, '') : undefined,
      role: values.role,
      password: autoGeneratePassword ? undefined : values.password,
      ...(values.role === 'partner' && values.city ? { city: values.city } : {}), // Добавляем город только если роль партнер и город указан
    };

    registerMutation.mutate(data);
  };

  return (
    <div
      className={[
        'employeeRegistrationWrapper',
        isMobile ? 'employeeRegistrationWrapperMobile' : '',
      ].filter(Boolean).join(' ')}
    >
      <Card
        className={[
          'employeeRegistrationCard',
          isMobile ? 'employeeRegistrationCardMobile' : '',
        ].filter(Boolean).join(' ')}
      >
        <Title 
          level={isMobile ? 5 : 4} 
          className={[
            'employeeRegistrationTitle',
            isMobile ? 'employeeRegistrationTitleMobile' : '',
          ].filter(Boolean).join(' ')}
        >
          Регистрация нового сотрудника
        </Title>
        <Typography.Paragraph type="secondary">Новому сотруднику придёт письмо с логином и инструкцией по установке пароля.</Typography.Paragraph>
        <Form
          form={form}
          layout="vertical"
          onFinish={onFinish}
        >
          <Form.Item
            name="email"
            label="Email"
            rules={[
              { required: true, message: 'Введите email' },
              { type: 'email', message: 'Некорректный email' },
            ]}
          >
            <Input
              prefix={<MailOutlined />}
              placeholder="example@mail.com"
              size="large"
            />
          </Form.Item>

          <Form.Item
            name="firstName"
            label="Имя"
            rules={[{ required: true, message: 'Введите имя' }]}
          >
            <Input
              prefix={<UserOutlined />}
              placeholder="Иван"
              size="large"
            />
          </Form.Item>

          <Form.Item
            name="lastName"
            label="Фамилия"
            rules={[{ required: true, message: 'Введите фамилию' }]}
          >
            <Input
              prefix={<UserOutlined />}
              placeholder="Иванов"
              size="large"
            />
          </Form.Item>

          <Form.Item
            name="phone"
            label="Телефон"
            rules={[
              {
                pattern: /^\+?[1-9]\d{1,14}$/,
                message: 'Введите корректный номер телефона (только цифры, может начинаться с +)',
              },
            ]}
          >
            <Input
              prefix={<PhoneOutlined />}
              placeholder="+7 (999) 123-45-67"
              size="large"
              onChange={(e) => {
                
                const value = e.target.value.replace(/[^+\d\s()-]/g, '');
                form.setFieldsValue({ phone: value });
              }}
              onBlur={(e) => {
                
                const cleanValue = e.target.value.replace(/[^\d+]/g, '');
                form.setFieldsValue({ phone: cleanValue });
              }}
            />
          </Form.Item>

          <Form.Item
            name="role"
            label="Роль"
            rules={[{ required: true, message: 'Выберите роль' }]}
          >
            <Select
              placeholder="Выберите роль"
              size="large"
              onChange={(value) => setSelectedRole(value)}
            >
              <Option value="admin">Администратор</Option>
              <Option value="manager">Менеджер по партнёрам</Option>
              <Option value="partner">Партнёр</Option>
              <Option value="expert">Эксперт</Option>
            </Select>
          </Form.Item>

          {/* Поле города для партнеров */}
          {selectedRole === 'partner' && (
            <Form.Item
              name="city"
              label="Город проживания"
              rules={[
                { required: true, message: 'Введите город проживания' },
                { min: 2, message: 'Название города должно содержать минимум 2 символа' },
              ]}
            >
              <Input
                prefix={<EnvironmentOutlined />}
                placeholder="Москва"
                size="large"
              />
            </Form.Item>
          )}

          <Form.Item
            name="password"
            label="Пароль"
            rules={[
              { required: !autoGeneratePassword, message: 'Введите пароль или используйте автогенерацию' },
              { min: 6, message: 'Пароль должен содержать минимум 6 символов' },
            ]}
          >
            <Input.Password
              prefix={<LockOutlined />}
              placeholder={autoGeneratePassword ? 'Пароль будет сгенерирован автоматически' : 'Введите пароль'}
              size="large"
              disabled={autoGeneratePassword}
            />
          </Form.Item>

          <Form.Item>
            <Space 
              direction={isMobile ? 'vertical' : 'horizontal'}
              className={[
                'employeeRegistrationActions',
                isMobile ? 'employeeRegistrationActionsMobile' : '',
              ].filter(Boolean).join(' ')}
              size={isMobile ? 'middle' : 'small'}
            >
              <Button
                type="default"
                onClick={handleGeneratePassword}
                icon={<PlusOutlined />}
                className={[
                  'employeeRegistrationActionButton',
                  isMobile ? 'employeeRegistrationActionButtonMobile' : '',
                ].filter(Boolean).join(' ')}
                size={isMobile ? 'large' : 'middle'}
              >
                Сгенерировать пароль
              </Button>
              <Button
                type="link"
                onClick={() => {
                  setAutoGeneratePassword(!autoGeneratePassword);
                  if (autoGeneratePassword) {
                    form.setFieldsValue({ password: '' });
                  }
                }}
                className={[
                  'employeeRegistrationToggleButton',
                  isMobile ? 'employeeRegistrationToggleButtonMobile' : '',
                ].filter(Boolean).join(' ')}
                size={isMobile ? 'large' : 'middle'}
              >
                {autoGeneratePassword ? 'Ввести пароль вручную' : 'Автогенерация пароля'}
              </Button>
            </Space>
          </Form.Item>

          <Form.Item>
            <Button
              type="primary"
              htmlType="submit"
              loading={registerMutation.isPending}
              size="large"
              block
              className={[
                'employeeRegistrationSubmit',
                isMobile ? 'employeeRegistrationSubmitMobile' : '',
              ].filter(Boolean).join(' ')}
            >
              Зарегистрировать сотрудника
            </Button>
          </Form.Item>
        </Form>
      </Card>
    </div>
  );
};

export default EmployeeRegistration;
