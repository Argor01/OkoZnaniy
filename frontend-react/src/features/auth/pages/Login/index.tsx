import React, { useState, useEffect, useRef } from 'react';
import { Tabs, App } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { authApi, type LoginRequest, type RegisterRequest } from '@/features/auth/api/auth';
import EmailVerificationModal from '../../components/EmailVerificationModal';
import PasswordResetModal from '../../components/PasswordResetModal';
import { useAuthNavigation } from './hooks/useAuthNavigation';
import LoginForm from './LoginForm';
import RegisterForm from './RegisterForm';
import ChatBubbles from './ChatBubbles';
import { logger } from '@/utils/logger';
import styles from '@/features/auth/Login.module.css';

const Login: React.FC = () => {
  const { message } = App.useApp();
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<string>(() => {
    const saved = sessionStorage.getItem('auth_active_tab');
    return saved === 'login' || saved === 'register' ? saved : 'register';
  });
  const { navigate, isAdminLogin, isDirectorLogin, navigateByRole } = useAuthNavigation();
  const location = window.location;

  const debugEnabled =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    window.localStorage?.getItem('debug_api') === '1';

  const [verificationModalVisible, setVerificationModalVisible] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState<string | undefined>(undefined);
  const [verificationCode, setVerificationCode] = useState<string[]>(['', '', '', '', '', '']);
  const [verificationLoading, setVerificationLoading] = useState(false);

  const [passwordResetModalVisible, setPasswordResetModalVisible] = useState(false);
  const [resetStep, setResetStep] = useState<'email' | 'code' | 'password'>('email');
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState(['', '', '', '', '', '']);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const autoVerifyRef = useRef(false);

  const [referralCode, setReferralCode] = useState<string>('');

  const clearStoredReferralCode = () => {
    localStorage.removeItem('referral_code');
    sessionStorage.removeItem('referral_code');
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('error') === 'vk_auth_failed') {
      const reason = params.get('reason');
      const detail = reason === 'ambiguous_email_use_username'
        ? 'На эту почту зарегистрировано несколько аккаунтов. Войдите по нику нужного аккаунта.'
        : reason === 'existing_email_login_required'
          ? 'Аккаунт с этой почтой уже существует. Войдите по нику или восстановите пароль. Новый аккаунт не создан.'
          : reason === 'account_inactive' ? 'Аккаунт заблокирован. Обратитесь в поддержку.' : 'Не удалось войти через VK. Попробуйте снова.';
      message.error({ key: 'vk-auth-error', content: detail, duration: 10 });
    }
    const tab = params.get('tab');
    if (tab === 'login' || tab === 'register') {
      setActiveTab(tab);
      sessionStorage.setItem('auth_active_tab', tab);
    }
    const refCode = params.get('ref');
    if (refCode) {
      setReferralCode(refCode);
      setActiveTab('register');
      sessionStorage.setItem('auth_active_tab', 'register');
    } else {
      clearStoredReferralCode();
    }
    const token = localStorage.getItem('access_token');
    if (token) {
      fetch('/api/users/me/', {
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      })
        .then(response => {
          if (response.ok) {
            navigate('/dashboard');
          } else {
            localStorage.removeItem('access_token');
            localStorage.removeItem('refresh_token');
            localStorage.removeItem('user_role');
          }
        })
        .catch(() => {
          localStorage.removeItem('access_token');
          localStorage.removeItem('refresh_token');
          localStorage.removeItem('user_role');
        });
    }
  }, [location.search, navigate]);

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (token) navigate('/dashboard');
  }, [navigate]);

  const getLoginErrorMessage = (error: any): string => {
    const status = error?.response?.status;
    const data = error?.response?.data;

    if (status === 400 || status === 401) {
      return 'Неверный email или пароль. Проверьте данные и попробуйте ещё раз.';
    }

    if (typeof data === 'string' && data.trim()) return data;
    if (data?.detail) return String(data.detail);
    if (Array.isArray(data?.non_field_errors) && data.non_field_errors[0]) {
      return String(data.non_field_errors[0]);
    }

    return 'Не удалось войти. Проверьте данные и попробуйте ещё раз.';
  };

  const queryClient = useQueryClient();

  const onLogin = async (values: LoginRequest) => {
    setLoading(true);
    try {
      const auth = await authApi.login(values);
      // Кэш запросов держит данные прежнего пользователя (профиль живёт 5
      // минут), поэтому без очистки после входа открывался чужой кабинет, а
      // у админа срабатывал гейт «Доступ запрещён». Чистим до перехода.
      queryClient.clear();

      message.success('Успешный вход!');
      setVerificationModalVisible(false);
      const role = auth?.user?.role;
      if (isAdminLogin && role !== 'admin') {
        message.error('У вас нет доступа к панели администратора');
      }
      if (isDirectorLogin && role !== 'director') {
        message.error('У вас нет доступа к панели директора');
      }
      navigateByRole(role);
    } catch (error: any) {
      if (error?.response?.status === 429) return;
      if (error?.response?.status === 400 || error?.response?.status === 401) {
        message.error(getLoginErrorMessage(error));
        setTimeout(() => {
          message.info('Забыли пароль? Используйте ссылку «Забыли пароль?» ниже.');
        }, 1000);
        return;
      }
      const errorData = error.response?.data;
      const errorMessage = errorData?.detail || errorData?.non_field_errors?.[0] || 'Ошибка входа';
      message.error(errorMessage);
      if (errorMessage.includes('Неверный пароль') || errorMessage.includes('неверный пароль') || errorMessage.includes('учетные данные') || errorMessage.includes('credentials')) {
        setTimeout(() => { message.info('Забыли пароль? Используйте функцию "Забыли пароль?" ниже'); }, 1000);
      } else if (errorMessage.includes('Аккаунт не найден') || errorMessage.includes('не найден')) {
        setTimeout(() => { message.info('Аккаунт не найден. Проверьте данные или зарегистрируйтесь.'); }, 1000);
      }
    } finally {
      setLoading(false);
    }
  };

  const onRegister = async (values: RegisterRequest) => {
    setLoading(true);
    try {
      const cleanValues = {
        email: values.email || undefined,
        phone: values.phone || undefined,
        password: values.password,
        password2: values.password2,
        role: values.role || 'client',
        referral_code: values.referral_code || referralCode || undefined,
      } as RegisterRequest;
      if (debugEnabled) logger.log('[Registration] Sending data:', cleanValues);
      await authApi.register(cleanValues);
      clearStoredReferralCode();
      setReferralCode('');
      const params = new URLSearchParams(location.search);
      if (params.has('ref')) {
        params.delete('ref');
        const nextSearch = params.toString();
        window.history.replaceState(null, '', `${location.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
      }
      if (values.email) {
        message.success('Регистрация успешна! Мы отправили вам код на email.');
        setVerificationEmail(values.email);
        setVerificationCode(['', '', '', '', '', '']);
        setVerificationModalVisible(true);
      } else {
        message.success('Регистрация успешна!');
        await onLogin({ username: values.phone || values.email, password: values.password } as LoginRequest);
      }
    } catch (error: any) {
      if (error?.response?.status === 429) return;
      if (debugEnabled) logger.error('Registration error:', error);
      const errorData = error?.response?.data;
      if (errorData && typeof errorData === 'object') {
        const entries = Object.entries(errorData as Record<string, any>);
        if (entries.length === 0) {
          message.error('Ошибка регистрации');
        } else {
          entries.forEach(([field, v]) => {
            if (Array.isArray(v)) {
              v.forEach((msg) => {
                const errorMsg = String(msg);
                message.error(errorMsg);
                if (field === 'email' && errorMsg.includes('уже существует')) {
                  setTimeout(() => { message.info('Попробуйте войти с этим email на вкладке "Вход"'); }, 1000);
                }
              });
            } else if (typeof v === 'string') {
              message.error(v);
            } else if (v && typeof v === 'object' && 'detail' in v) {
              message.error(String(v.detail));
            }
          });
        }
      } else {
        message.error(error?.message || 'Ошибка регистрации');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmailCode = async () => {
    const codeString = verificationCode.join('');
    if (!verificationEmail) { message.error('Не указан email для подтверждения'); return; }
    if (codeString.length !== 6) { message.error('Введите 6-значный код'); return; }
    setVerificationLoading(true);
    try {
      const auth = await authApi.verifyEmailCode(verificationEmail, codeString);
      message.success('Email подтвержден! Вход выполнен.');
      setVerificationModalVisible(false);
      navigateByRole(auth?.user?.role);
    } catch (error: any) {
      if (error?.response?.status === 429) return;
      message.error(error?.response?.data?.detail || 'Не удалось подтвердить email');
    } finally {
      setVerificationLoading(false);
    }
  };

  const handleVerificationCodeChange = (index: number, value: string) => {
    if (value && !/^\d$/.test(value)) return;
    setVerificationCode((prevCode) => {
      const newCode = [...prevCode];
      newCode[index] = value;
      return newCode;
    });
    if (value && index < 5) {
      const nextInput = document.getElementById(`verify-code-${index + 1}`);
      if (nextInput) (nextInput as HTMLInputElement).focus();
    }
  };

  const handleResendCode = async () => {
    if (!verificationEmail) return;
    try {
      await authApi.resendVerificationCode(verificationEmail);
      message.success('Код отправлен повторно');
    } catch (error: any) {
      message.error(error?.response?.data?.detail || 'Не удалось отправить код');
    }
  };

  const handleRequestPasswordReset = async () => {
    if (!resetEmail) { message.error('Введите email'); return; }
    if (resendCooldown > 0) { message.warning(`Подождите ${resendCooldown} сек. перед повторной отправкой`); return; }
    setResetLoading(true);
    try {
      await authApi.requestPasswordReset(resetEmail);
      message.success('Код отправлен на ваш email');
      setResetStep('code');
      setResendCooldown(60);
      const timer = setInterval(() => {
        setResendCooldown((prev) => {
          if (prev <= 1) { clearInterval(timer); return 0; }
          return prev - 1;
        });
      }, 1000);
    } catch (error: any) {
      if (error?.response?.status === 429) return;
      message.error(error?.response?.data?.error || 'Ошибка отправки кода');
    } finally {
      setResetLoading(false);
    }
  };

  const handleResetCodeChange = (index: number, value: string) => {
    if (value && !/^\d$/.test(value)) return;
    const newCode = [...resetCode];
    newCode[index] = value;
    setResetCode(newCode);
    if (value && index < 5) {
      const nextInput = document.getElementById(`reset-code-${index + 1}`);
      if (nextInput) (nextInput as HTMLInputElement).focus();
    }
    const newCodeString = newCode.join('');
    if (newCodeString.length === 6 && newCode.every(d => d.length === 1) && !autoVerifyRef.current) {
      autoVerifyRef.current = true;
      setTimeout(() => doVerifyResetCode(resetEmail, newCodeString), 0);
    }
  };

  const doVerifyResetCode = async (email: string, codeString: string) => {
    if (codeString.length !== 6) { message.error('Введите 6-значный код'); autoVerifyRef.current = false; return; }
    setResetLoading(true);
    try {
      await authApi.verifyResetCode(email, codeString);
      setResetStep('password');
    } catch (error: any) {
      if (error?.response?.status === 429) return;
      message.error(error?.response?.data?.error || 'Неверный или истекший код');
      autoVerifyRef.current = false;
    } finally {
      setResetLoading(false);
    }
  };

  const handleResetCodePaste = (digits: string[]) => {
    const nextCode = [...resetCode];
    digits.slice(0, nextCode.length).forEach((digit, index) => {
      nextCode[index] = digit;
    });
    setResetCode(nextCode);
  };

  const handleVerifyResetCode = async () => {
    const codeString = resetCode.join('');
    await doVerifyResetCode(resetEmail, codeString);
  };

  const handleResetPassword = async () => {
    if (newPassword !== confirmPassword) { message.error('Пароли не совпадают'); return; }
    if (newPassword.length < 8) { message.error('Пароль должен содержать минимум 8 символов'); return; }
    const codeString = resetCode.join('');
    if (codeString.length !== 6) { message.error('Введите 6-значный код'); return; }
    setResetLoading(true);
    try {
      const auth = await authApi.resetPasswordWithCode(resetEmail, codeString, newPassword);
      localStorage.setItem('access_token', auth.access);
      localStorage.setItem('refresh_token', auth.refresh);
      if (auth.user?.role) {
        localStorage.setItem('user_role', auth.user.role);
      }
      message.success('Пароль успешно изменен!');
      setPasswordResetModalVisible(false);
      setResetStep('email');
      setResetEmail('');
      setResetCode(['', '', '', '', '', '']);
      setNewPassword('');
      setConfirmPassword('');
      autoVerifyRef.current = false;
      navigateByRole(auth?.user?.role);
    } catch (error: any) {
      if (error?.response?.status === 429) return;
      message.error(error?.response?.data?.error || 'Ошибка сброса пароля');
      setResetCode(['', '', '', '', '', '']);
      setResetStep('code');
      autoVerifyRef.current = false;
    } finally {
      setResetLoading(false);
    }
  };

  const handleTelegramAuth = async (user: any) => {
    message.success('Успешный вход через Telegram!');
    navigateByRole(user?.role);
  };

  const handleTelegramError = (error: string) => {
    message.error(`Ошибка авторизации через Telegram: ${error}`);
  };

  return (
    <div className={styles.loginPage}>
      <div className={styles.authCard}>
        <div className={styles.authLeft}>
          <div className={styles.hero}>
            {activeTab === 'register' && <ChatBubbles />}
            <img className={styles.heroImage} src="/assets/first-screen/first-screen-students.png" alt="hero" />
          </div>
        </div>
        <div className={styles.authRight}>
          <div className={styles.authPanel}>
            <div className={styles.panelBody}>
              <Tabs
                className={styles.antdTabsClean}
                activeKey={activeTab}
                onChange={(key) => {
                  setActiveTab(key);
                  sessionStorage.setItem('auth_active_tab', key);
                }}
                items={[
                  {
                    key: 'register',
                    label: 'Зарегистрироваться',
                    children: (
                      <RegisterForm
                        loading={loading}
                        referralCode={referralCode}
                        onRegister={onRegister}
                        onTelegramAuth={handleTelegramAuth}
                        onTelegramError={handleTelegramError}
                      />
                    ),
                  },
                  {
                    key: 'login',
                    label: 'Войти',
                    children: (
                      <LoginForm
                        loading={loading}
                        onLogin={onLogin}
                        onForgotPassword={() => setPasswordResetModalVisible(true)}
                        onTelegramAuth={handleTelegramAuth}
                        onTelegramError={handleTelegramError}
                      />
                    ),
                  },
                ]}
              />
              <EmailVerificationModal
                open={verificationModalVisible}
                email={verificationEmail}
                code={verificationCode}
                loading={verificationLoading}
                onChangeCode={handleVerificationCodeChange}
                onVerify={handleVerifyEmailCode}
                onResend={handleResendCode}
                onCancel={() => {
                  setVerificationModalVisible(false);
                  setVerificationCode(['', '', '', '', '', '']);
                }}
              />
              <PasswordResetModal
                open={passwordResetModalVisible}
                step={resetStep}
                email={resetEmail}
                code={resetCode}
                newPassword={newPassword}
                confirmPassword={confirmPassword}
                loading={resetLoading}
                cooldown={resendCooldown}
                onEmailChange={setResetEmail}
                onCodeChange={handleResetCodeChange}
                onCodePaste={handleResetCodePaste}
                onNewPasswordChange={setNewPassword}
                onConfirmPasswordChange={setConfirmPassword}
                onRequestCode={handleRequestPasswordReset}
                onVerifyCode={handleVerifyResetCode}
                onResetPassword={handleResetPassword}
                onBackToEmail={() => { setResetStep('email'); autoVerifyRef.current = false; }}
                onBackToCode={() => { setResetStep('code'); autoVerifyRef.current = false; }}
                onCancel={() => {
                  setPasswordResetModalVisible(false);
                  setResetStep('email');
                  setResetEmail('');
                  setResetCode(['', '', '', '', '', '']);
                  setNewPassword('');
                  setConfirmPassword('');
                  autoVerifyRef.current = false;
                }}
              />
            </div>
          </div>
        </div>
        <svg
          className={styles.bottomWave}
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 1440 140"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0,64 C240,120 480,8 720,64 C960,120 1200,8 1440,64 L1440,140 L0,140 Z"
            fill="#ffffff"
          />
        </svg>
      </div>
    </div>
  );
};

export default Login;


