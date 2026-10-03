export type PartnerEarningType = 'order' | 'registration' | 'bonus';

export interface PartnerEarning {
  id: number;
  amount: number;
  referral: string;
  earning_type: PartnerEarningType;
  created_at: string;
  is_paid: boolean;
  is_frozen?: boolean;
  expected_commission?: number;
  unfunded_commission?: number;
  partner?: string;
  order_id?: number;
  is_cancelled?: boolean;
}

export interface Referral {
  id: number;
  username: string;
  display_username?: string;
  email: string;
  role: string;
  date_joined: string;
  orders_count: number;
}

export interface PartnerInfo {
  referral_code: string;
  commission_rate: number;
  total_referrals: number;
  active_referrals: number;
  total_earnings: number;
  pending_balance: number;
  expected_income: number;
}

export interface PartnerDashboardData {
  financial_summary: {
    earned_total: number; order_income: number; bonuses: number;
    reserved: number; unfunded: number;
  };
  period: { start_date?: string; end_date?: string; timezone: string; reserve_basis: string };
  partner_info: PartnerInfo;
  referrals: Referral[];
  recent_earnings: PartnerEarning[];
  monthly_history: Array<{ month: string; total: number }>;
}

export interface ReferralLinkResponse {
  referral_code: string;
  referral_link: string;
}

// Тип для партнера в карте
export interface MapPartner {
  id: number;
  username: string;
  display_username?: string;
  email: string;
  city: string;
  phone?: string;
  role: string;
  date_joined: string;
  total_referrals: number;
  active_referrals: number;
}
