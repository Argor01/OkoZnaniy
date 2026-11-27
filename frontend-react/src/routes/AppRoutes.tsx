import React, { lazy } from 'react';
import { Routes, Route } from 'react-router-dom';
import { DashboardLayout } from '@/features/layout';
import { ProtectedRoute } from '@/features/auth';
import { DashboardRedirect } from '@/features/auth/components/DashboardRedirect';
import { ROUTES } from '@/utils/constants';

import { authRoutes } from './authRoutes';
import { adminRoutes } from './adminRoutes';
import { directorRoutes } from './directorRoutes';
import { expertRoutes } from './expertRoutes';
import { orderRoutes } from './orderRoutes';
import { partnerRoutes } from './partnerRoutes';
import { shopRoutes } from './shopRoutes';
import { supportRoutes } from './supportRoutes';
import { knowledgeRoutes } from './knowledgeRoutes';
import { walletRoutes } from './walletRoutes';
import { legalRoutes } from './legalRoutes';

const ImprovementsSurveyPage = lazy(() => import('@/features/improvements/pages/ImprovementsSurveyPage'));
const PaymentResult = lazy(() => import('@/features/payments/pages/PaymentResult'));
const AccountSecurity = lazy(() => import('@/features/auth/pages/AccountSecurity'));
const ManagerDashboard = lazy(() => import('@/features/manager/pages/ManagerDashboard'));
const NotFound = lazy(() => import('@/features/common/pages/NotFound'));

export const AppRoutes: React.FC = () => {
  return (
    <Routes>
      {authRoutes}
      <Route path="/account/security" element={<ProtectedRoute><DashboardLayout><AccountSecurity /></DashboardLayout></ProtectedRoute>} />

      <Route path={ROUTES.dashboard} element={<DashboardRedirect />} />

      {expertRoutes}
      {orderRoutes}
      {partnerRoutes}
      <Route path={ROUTES.manager.root} element={<ProtectedRoute><ManagerDashboard /></ProtectedRoute>} />

      {/* Admin Routes */}
      {adminRoutes}
      {directorRoutes}

      {/* Shop Routes */}
      {shopRoutes}

      <Route
        path={ROUTES.improvements.survey}
        element={
          <ProtectedRoute>
            <DashboardLayout>
              <ImprovementsSurveyPage />
            </DashboardLayout>
          </ProtectedRoute>
        }
      />

      {/* Support Routes */}
      {supportRoutes}

      {/* Knowledge Routes */}
      {knowledgeRoutes}

      {/* Wallet Routes */}
      {walletRoutes}

      {/* Правовые страницы: реквизиты, оферта, оплата и возврат */}
      {legalRoutes}

      {/* Возврат с платёжной формы эквайера */}
      <Route
        path="/payment/result"
        element={
          <ProtectedRoute>
            <DashboardLayout>
              <PaymentResult />
            </DashboardLayout>
          </ProtectedRoute>
        }
      />

      {/* 404 */}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};
