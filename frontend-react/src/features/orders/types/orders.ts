import { OrderSubject, OrderTopic, OrderWorkType, OrderComplexity } from '@/features/common/types/catalog';

export type { OrderSubject, OrderTopic, OrderWorkType, OrderComplexity };

export interface OrderFile {
  id: number;
  file_url: string | null;
  view_url?: string | null;
  download_url?: string | null;
  /** Остаток до полной оплаты: пока больше нуля, работу принять нельзя. */
  remaining_payment?: string | null;
  /** Сколько по заказу зарезервировано за автором до приёмки. */
  expert_reserved?: string | null;
  /** Когда деньги автора выйдут из выдержки после приёмки. */
  expert_payout_after?: string | null;
  filename: string;
  file_type: string;
  file_type_display: string;
  uploaded_by: { id: number; username: string; display_username?: string };
  description?: string | null;
  created_at: string;
  expert_viewed_at?: string | null;
  client_downloaded_at?: string | null;
  file_size?: string;
}

export interface OrderClient {
  id: number;
  username: string;
  display_username?: string;
  first_name?: string;
  last_name?: string;
  avatar?: string;
  email?: string;
  phone?: string;
}

export interface OrderExpert {
  id: number;
  username: string;
  display_username?: string;
  first_name?: string;
  last_name?: string;
  avatar?: string;
  bio?: string;
  average_rating?: number;
  phone?: string;
  email?: string;
}

// OrderSubject, OrderTopic, OrderWorkType, OrderComplexity are imported from ./catalog

export interface Bid {
  /** Итоговая сумма для клиента: ставка автора + сервисный сбор. */
  client_amount?: string;
  id: number;
  order: number;
  expert: OrderExpert;
  amount: string;
  prepayment_percent: number;
  comment?: string;
  created_at: string;
  status: 'active' | 'invited' | 'accepted' | 'rejected' | 'cancelled';
  expert_rating: number;
}

export interface OrderAvailableActions {
  can_reactivate?: boolean;
  can_view?: boolean;
  can_edit?: boolean;
  can_delete?: boolean;
  can_bid?: boolean;
  can_cancel_bid?: boolean;
  can_accept_bid?: boolean;
  can_accept_assignment?: boolean;
  can_decline_assignment?: boolean;
  can_upload_task_files?: boolean;
  can_upload_work?: boolean;
  can_submit_work?: boolean;
  can_approve_work?: boolean;
  can_request_revision?: boolean;
  can_reject_work?: boolean;
  can_extend_deadline?: boolean;
  can_cancel_overdue?: boolean;
  can_open_dispute?: boolean;
  can_create_review?: boolean;
  can_open_order_chat?: boolean;
}

export interface Order {
  partner?: { id: number; username: string; display_username?: string; first_name?: string; last_name?: string } | null;
  agreed_quote?: { author_amount: string; service_fee: string; client_amount: string; bank_fee: string } | null;
  paid_amount?: string | null;
  remaining_payment?: string | null;
  expert_reserved?: string | null;
  expert_payout_after?: string | null;
  current_delivery_file_ids?: number[];
  id: number;
  title: string;
  description: string;
  content_format?: 'plain' | 'html';
  budget: string | number;
  price_type?: 'fixed' | 'negotiable';
  deadline: string;
  status: string;
  is_overdue?: boolean;
  is_frozen?: boolean;
  frozen_reason?: string;
  frozen_at?: string;
  client?: OrderClient;
  client_id?: number;
  client_name?: string;
  subject: OrderSubject;
  topic: OrderTopic;
  work_type: OrderWorkType;
  complexity: OrderComplexity;
  expert?: OrderExpert;
  created_at: string;
  updated_at: string;
  files?: OrderFile[];
  bids?: Bid[];
  client_review?: {
    id: number;
    rating: number;
    comment?: string;
    created_at: string;
  };
  expert_rating?: {
    id: number;
    rating: number;
    comment?: string;
    created_at: string;
  };
  dispute?: {
    id: number;
    resolved: boolean;
  };
  client_note?: string;
  available_actions?: OrderAvailableActions;
}

export interface CreateOrderRequest {
  on_behalf_of?: number;
  title: string;
  description: string;
  content_format?: 'plain' | 'html';
  deadline: string;
  subject_id: number;
  custom_topic: string;
  work_type_id: number;
  budget: number | null;
  price_type?: 'fixed' | 'negotiable';
  additional_requirements?: any;
  client_note?: string;
}

export interface OrderComment {
  id: number;
  text: string;
  created_at: string;
  author: { id: number; username: string };
}

type NamedEntity = { name: string };

export interface AdminOrder {
  author_amount?: string | number;
  paid_amount?: string | null;
  partner?: { id: number; username: string; first_name: string; last_name: string } | null;
  order_amount?: string | number;
  admin_status?: string;
  id: number;
  title: string;
  description: string;
  subject: string | NamedEntity | null;
  work_type: string | NamedEntity | null;
  status: string;
  priority: string;
  budget: number;
  deadline: string;
  created_at: string;
  updated_at: string;
  client: {
    id: number;
    username: string;
    first_name: string;
    last_name: string;
    email: string;
  };
  expert?: {
    id: number;
    username: string;
    first_name: string;
    last_name: string;
    email: string;
  };
  files_count: number;
  messages_count: number;
  is_urgent: boolean;
  completion_percentage: number;
  price?: number;
}

export interface ProblemOrder {
  id: number;
  title: string;
  description: string;
  subject: string | NamedEntity | null;
  work_type: string | NamedEntity | null;
  status: string;
  problem_type: string;
  problem_severity: string;
  problem_description: string;
  budget: number;
  deadline: string;
  created_at: string;
  problem_detected_at: string;
  days_overdue: number;
  client: {
    id: number;
    username: string;
    first_name: string;
    last_name: string;
    email: string;
    phone?: string;
  };
  expert?: {
    id: number;
    username: string;
    first_name: string;
    last_name: string;
    email: string;
    phone?: string;
  };
  files_count: number;
  messages_count: number;
  last_activity: string;
  completion_percentage: number;
  admin_notes?: string;
  resolution_attempts: number;
}
