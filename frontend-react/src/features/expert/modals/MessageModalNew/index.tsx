import { MessageText } from '@/components/MessageText';
import { useChatAutoScroll } from '@/hooks/useChatAutoScroll';
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Modal, Input, Button, Avatar, Badge, Space, Typography, message as antMessage, Spin, Upload, Card, Rate, Tabs, Select, Carousel, DatePicker, Dropdown, Popover, MenuProps } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from '@/features/common';
import { getDisplayUsername } from '@/utils/formatters';
import {
  MessageOutlined,
  SearchOutlined,
  UserOutlined,
  ArrowLeftOutlined,
  CloseOutlined,
  CustomerServiceOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  SendOutlined,
  PaperClipOutlined,
  FileOutlined, FileDoneOutlined,
  FilePdfOutlined,
  FileWordOutlined,
  FileImageOutlined,
  FileZipOutlined,
  FileTextOutlined,
  CloseCircleOutlined,
  StopOutlined,
  UploadOutlined,
  ExclamationCircleOutlined,
  MoreOutlined,
  BookOutlined,
  ClockCircleOutlined,
  DownOutlined,
  UpOutlined,
  MenuOutlined,
  DollarOutlined,
  PercentageOutlined,
  PushpinOutlined,
  PushpinFilled,
  EyeInvisibleOutlined,
  EyeOutlined,
} from '@ant-design/icons';
import { SmileOutlined } from '@ant-design/icons';
import EmojiPicker, { type EmojiClickData, Theme as EmojiTheme } from 'emoji-picker-react';
import { useTheme } from '@/contexts/ThemeContext';
import dayjs, { type Dayjs } from 'dayjs';
import { chatApi, ChatListItem, ChatDetail, Message, ChatFrozenError } from '@/features/support/api/chat';
import { formatDistanceToNow } from 'date-fns';
import { ru } from 'date-fns/locale';
import { getMediaUrl } from '../../../../config/api';
import { IndividualOfferModal } from '@/features/orders';
import { ordersApi } from '@/features/orders/api/orders';
import { expertsApi } from '@/features/expert/api/experts';
import { SupportCenterPanel } from '@/features/support/components/SupportCenterPanel';
import { supportRequestsApi } from '@/features/support/api/requests';
import { ROUTES } from '@/utils/constants';
import styles from '../MessageModalNew.module.css';
import ChatSidebar from './ChatSidebar';
import ChatHeader from './ChatHeader';
import ChatActions from './ChatActions';
import MessageList from './MessageList';
import MessageInput from './MessageInput';
import { truncateFileName, getFileIconByName } from './utils/fileHelpers';
import { normalizeMessageText, hasVisibleMessageContent, getErrorDetail, parseContextTitle, formatRemaining, isDeadlineExpired, formatOrderStatus, formatTimestamp, formatMessageTime } from './utils/messageHelpers';
import { detectDeviceEmojiFamily, resolveEmojiVersionByDevice } from './utils/emojiHelpers';
import type { MessageModalProps, OfferData, WorkOfferData, OrderForChat, DeviceEmojiFamily, EmojiVersionLevel, GroupedMessage } from './types';
import { useChatWebSocket } from '@/hooks/useChatWebSocket';
import { useWebSocket } from '@/hooks/useWebSocket';
import { logger } from '@/utils/logger';

const { Text } = Typography;

const TECHNICAL_OFFER_DESCRIPTIONS = new Set([
  'new',
  'pending',
  'accepted',
  'rejected',
  'delivered',
  'awaiting_upload',
]);

const getVisibleOfferDescription = (description?: string | null) => {
  const trimmed = String(description || '').trim();
  return trimmed && !TECHNICAL_OFFER_DESCRIPTIONS.has(trimmed.toLowerCase()) ? trimmed : '';
};

/**
 * Стоимость предложения для показа: клиенту — с уже включённым сервисным
 * сбором (client_cost с бэкенда), эксперту — его собственная цена.
 * При неизвестной роли показываем клиентскую сумму: клиент не должен видеть
 * цену без комиссии ни при каких условиях.
 */
const offerCostText = (data: unknown, isExpertViewer: boolean): string => {
  const d = (data ?? {}) as { cost?: unknown; client_cost?: unknown };
  const raw = isExpertViewer ? d.cost : (d.client_cost ?? d.cost);
  const n = Number(raw);
  return Number.isFinite(n) ? n.toLocaleString('ru-RU') : String(raw ?? '');
};

const MessageModalNew: React.FC<MessageModalProps> = ({ 
  visible, 
  onClose,
  isMobile,
  isTablet,
  isDesktop,
  selectedUserId,
  selectedOrderId,
  chatContextTitle,
  userProfile,
  renderAsPage = false
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isDark } = useTheme();

  const [messageText, setMessageText] = useState<string>('');
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [selectedChat, setSelectedChat] = useState<ChatDetail | null>(null);
  const [supportCenterSelected, setSupportCenterSelected] = useState(false);
  const [chatList, setChatList] = useState<ChatListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [deletingChat, setDeletingChat] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [isDragOverChat, setIsDragOverChat] = useState(false);
  const [offerModalOpen, setOfferModalOpen] = useState(false);
  const [workOfferModalOpen, setWorkOfferModalOpen] = useState(false);
  const [orderPanelOpen, setOrderPanelOpen] = useState(false);
  const [orderLoading, setOrderLoading] = useState(false);
  const [order, setOrder] = useState<OrderForChat | null>(null);
  const [headerOrder, setHeaderOrder] = useState<{ id: number | null; title: string | null }>({ id: null, title: null });
  const [activeOrderId, setActiveOrderId] = useState<number | null>(null);
  const [orderStatusById, setOrderStatusById] = useState<Record<number, string>>({});
  const [orderIdsByChatId, setOrderIdsByChatId] = useState<Record<number, number[]>>({});
  const [closedOrderIdsByChatId, setClosedOrderIdsByChatId] = useState<Record<number, number[]>>({});
  const [workUploading, setWorkUploading] = useState(false);
  const [workOfferUploading, setWorkOfferUploading] = useState(false);
  const [deadlineTick, setDeadlineTick] = useState(0);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState<string>('');
  const [reviewOrderId, setReviewOrderId] = useState<number | null>(null);
  const [revisionModalOpen, setRevisionModalOpen] = useState(false);
  const [revisionComment, setRevisionComment] = useState('');
  const [revisionSubmitting, setRevisionSubmitting] = useState(false);
  const [claimModalOpen, setClaimModalOpen] = useState(false);
  const [claimText, setClaimText] = useState<string>('');
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  const [showClaimCategories, setShowClaimCategories] = useState(false);
  const [selectedClaimCategory, setSelectedClaimCategory] = useState<string>('');
  const [claimFiles, setClaimFiles] = useState<File[]>([]);
  const [expertViolationModalOpen, setExpertViolationModalOpen] = useState(false);
  const [lastViolationOrderId, setLastViolationOrderId] = useState<number | null>(null);
  const [overdueExtendModalOpen, setOverdueExtendModalOpen] = useState(false);
  const [overdueDeadlineValue, setOverdueDeadlineValue] = useState<Dayjs | null>(null);
  const [overdueExtending, setOverdueExtending] = useState(false);
  const [overdueCancelling, setOverdueCancelling] = useState(false);
  const [orderRelevance, setOrderRelevance] = useState<string>(''); 
  const [refundType, setRefundType] = useState<string>(''); 
  const [contextChat, setContextChat] = useState<{ userId: number; title: string } | null>(null);
  const [orderIntroByChatId, setOrderIntroByChatId] = useState<Record<number, string>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const messageInputRef = useRef<any>(null);
  const workFileInputRef = useRef<HTMLInputElement>(null);
  const workOfferFileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const pinnedMessageIndexRef = useRef(0);
  const hasCachedChatsRef = useRef(false);

  // iOS/Yandex: клавиатура меняет visualViewport. Фиксируем документ и
  // меняем только высоту оболочки чата, чтобы браузер не прокручивал всю страницу.
  useEffect(() => {
    if ((!isMobile && !isTablet) || (!visible && !renderAsPage)) return;

    const body = document.body;
    const html = document.documentElement;
    const scrollY = window.scrollY;
    const previousBodyStyle = body.getAttribute('style');
    const previousHtmlStyle = html.getAttribute('style');
    const initialViewportHeight = window.visualViewport?.height || window.innerHeight;

    body.style.position = 'fixed';
    // The chat owns the mobile viewport. Keeping the document at 0 prevents
    // iOS from revealing the page underneath when the keyboard opens.
    body.style.top = '0px';
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.height = '100%';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';
    html.style.width = '100%';
    html.style.height = '100%';
    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';

    let frame = 0;
    const updateViewport = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const viewport = window.visualViewport;
        const height = Math.round(viewport?.height || window.innerHeight);
        const keyboardHeight = Math.max(0, Math.round(initialViewportHeight - height));
        html.style.setProperty('--app-vh', `${height}px`);
        html.style.setProperty('--chat-modal-vh', `${height}px`);
        html.style.setProperty('--chat-viewport-offset-top', '0px');
        html.style.setProperty('--chat-keyboard-offset', `${keyboardHeight}px`);
        html.toggleAttribute('data-chat-keyboard-open', keyboardHeight > 120);
        if (keyboardHeight > 120) {
          body.style.height = `${height}px`;
          body.style.maxHeight = `${height}px`;
          window.scrollTo(0, 0);
        } else {
          body.style.height = '100%';
          body.style.maxHeight = '100%';
        }
      });
    };

    updateViewport();
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', updateViewport);
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', updateViewport);
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
      html.removeAttribute('data-chat-keyboard-open');
      if (previousBodyStyle === null) body.removeAttribute('style');
      else body.setAttribute('style', previousBodyStyle);
      if (previousHtmlStyle === null) html.removeAttribute('style');
      else html.setAttribute('style', previousHtmlStyle);
      window.requestAnimationFrame(() => window.scrollTo(0, scrollY));
    };
  }, [isMobile, isTablet, renderAsPage, visible]);

  // WebSocket для real-time обновлений чата
  const currentUserId = useMemo(() => {
    const profileId = Number((userProfile as { id?: unknown } | undefined)?.id);
    if (Number.isFinite(profileId) && profileId > 0) return profileId;
    const rawId = localStorage.getItem('user_id');
    const parsed = rawId ? Number(rawId) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    try {
      const raw = localStorage.getItem('user');
      if (!raw) return 0;
      const id = Number(JSON.parse(raw)?.id);
      return Number.isFinite(id) && id > 0 ? id : 0;
    } catch {
      return 0;
    }
  }, [userProfile]);

  const selectedChatIdRef = useRef<number | null>(null);
  selectedChatIdRef.current = selectedChat?.id ?? null;
  // Buffer our socket echoes until the HTTP response identifies this send.
  // Matching by text would incorrectly merge identical messages or other tabs.
  const pendingSendRef = useRef<{ chatId: number; echoes: Map<number, Message> } | null>(null);

  const handleNewMessage = useCallback((wsMessage: any) => {
    const currentChatId = selectedChatIdRef.current;
    if (!currentChatId) return;
    const eventChatId = Number(wsMessage.chat ?? wsMessage.chat_id ?? currentChatId);
    if (eventChatId !== currentChatId) return;
    const senderId = Number(wsMessage.sender?.id ?? wsMessage.sender_id);
    const isMine = currentUserId > 0 && senderId === currentUserId;

    // Добавляем новое сообщение в текущий чат
    const newMsg: Message = {
      ...wsMessage,
      id: Number(wsMessage.id),
      sender: wsMessage.sender || { id: senderId, username: '', first_name: '', last_name: '' },
      sender_id: senderId,
      text: wsMessage.text,
      message_type: wsMessage.message_type,
      created_at: wsMessage.created_at,
      is_read: wsMessage.is_read,
      is_mine: isMine,
      file_name: wsMessage.file_name ?? null,
      file_url: wsMessage.file_url ?? null,
    };

    const pending = pendingSendRef.current;
    if (isMine && pending?.chatId === currentChatId) {
      pending.echoes.set(newMsg.id, newMsg);
      return;
    }

    setSelectedChat((prev) => {
      if (!prev || prev.id !== currentChatId) return prev;
      const msgs = prev.messages || [];
      if (msgs.some((m) => m.id === newMsg.id)) return prev;
      return {
        ...prev,
        messages: [...msgs, newMsg],
      };
    });

    // Обновляем список чатов (последнее сообщение)
    setChatList((prev) => {
      return prev.map((chat) => {
        if (chat.id !== currentChatId) return chat;
        return {
          ...chat,
          last_message: {
            text: wsMessage.text,
            sender_id: senderId,
            created_at: wsMessage.created_at,
            file_name: wsMessage.file_name ?? null,
            file_url: wsMessage.file_url ?? null,
          },
          last_message_time: wsMessage.created_at,
        };
      });
    });

    // Автоскролл вниз
    setTimeout(() => {
      { const container = messagesScrollRef.current; if (container) container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' }); }
    }, 100);

    // Отмечаем входящее сообщение прочитанным, если чат открыт
    if (!newMsg.is_mine && !newMsg.is_read && currentChatId) {
      chatApi
        .markAsRead(currentChatId)
        .then(() => {
          queryClient.invalidateQueries({ queryKey: ['unread-messages-count'] });
        })
        .catch(() => {});
    }
  }, [queryClient, currentUserId]);

  const { isConnected: wsConnected } = useChatWebSocket(
    selectedChat?.id ?? null,
    handleNewMessage
  );

  const emojiVersion = useMemo<EmojiVersionLevel>(() => {
    const family = detectDeviceEmojiFamily();
    return resolveEmojiVersionByDevice(family);
  }, []);
  
  
  const claimCategories = [
    'Заказ не выполнен',
    'Заказ выполнен некачественно/частично', 
    'Заказ не оплачен',
    'Необоснованный отзыв',
    'Магазин готовых работ',
    'Другое'
  ];
  
  const toPositiveNumber = useCallback((raw: unknown): number | null => {
    const n =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string'
          ? Number(raw)
          : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  }, []);

  const extractOrderIdsFromChat = useCallback((chat: ChatDetail): number[] => {
    const ids: number[] = [];
    const messages = chat?.messages;
    if (Array.isArray(messages)) {
      for (const m of messages) {
        if (m?.message_type !== 'offer') continue;
        if ((m as { offer_data?: { status?: unknown } }).offer_data?.status !== 'accepted') continue;
        const id = toPositiveNumber((m as { offer_data?: { order_id?: unknown } }).offer_data?.order_id);
        if (!id) continue;
        if (!ids.includes(id)) ids.push(id);
      }
    }
    const chatOrderId = toPositiveNumber((chat as unknown as { order_id?: unknown }).order_id);
    if (chatOrderId && !ids.includes(chatOrderId)) ids.push(chatOrderId);
    const chatOrder = toPositiveNumber((chat as unknown as { order?: unknown }).order);
    if (chatOrder && !ids.includes(chatOrder)) ids.push(chatOrder);
    return ids;
  }, [toPositiveNumber]);

  const hydrateClosedOrdersForChat = useCallback(async (chat: ChatDetail): Promise<void> => {
    const chatId = chat?.id;
    if (!chatId) return;

    const orderIds = extractOrderIdsFromChat(chat);
    if (orderIds.length === 0) {
      setClosedOrderIdsByChatId((prev) => (Object.prototype.hasOwnProperty.call(prev, chatId) ? prev : { ...prev, [chatId]: [] }));
      setOrderIdsByChatId((prev) => (Object.prototype.hasOwnProperty.call(prev, chatId) ? prev : { ...prev, [chatId]: [] }));
      return;
    }

    const closedStatuses = new Set(['completed', 'cancelled', 'canceled', 'done']);
    const results = await Promise.all(
      orderIds.map(async (id) => {
        try {
          const data = await ordersApi.getById(id);
          return { id, status: (data as { status?: unknown } | undefined)?.status };
        } catch {
          return { id, status: undefined };
        }
      })
    );
    const closedIds = results
      .filter((r) => typeof r.status === 'string' && closedStatuses.has(r.status))
      .map((r) => r.id);
    const openIds = orderIds; // Keep completed/cancelled tabs for reading history.

    setOrderStatusById((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const result of results) {
        if (typeof result.status !== 'string') continue;
        if (next[result.id] === result.status) continue;
        next[result.id] = result.status;
        changed = true;
      }
      return changed ? next : prev;
    });
    setClosedOrderIdsByChatId((prev) => ({ ...prev, [chatId]: [] }));
    setOrderIdsByChatId((prev) => ({ ...prev, [chatId]: openIds }));
  }, [extractOrderIdsFromChat]);

  const offerToShow = (() => {
    const messages = selectedChat?.messages;
    if (!Array.isArray(messages) || messages.length === 0) return null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m?.message_type === 'offer' && m.offer_data) return m;
    }
    return null;
  })();

  const selectedChatMessages = selectedChat?.messages;
  const selectedChatOrderId = selectedChat?.order_id;
  const selectedChatOrder = (selectedChat as { order?: unknown } | null)?.order;

  const computedOrderIds = useMemo(() => {
    const messages = selectedChatMessages;
    const ids: number[] = [];
    if (Array.isArray(messages)) {
      for (const m of messages) {
        if (m?.message_type !== 'offer') continue;
        if (m.offer_data?.status !== 'accepted') continue;
        const id = toPositiveNumber(m.offer_data?.order_id);
        if (!id) continue;
        if (!ids.includes(id)) ids.push(id);
      }
    }
    const chatOrderId = toPositiveNumber(selectedChatOrderId);
    if (chatOrderId && !ids.includes(chatOrderId)) ids.push(chatOrderId);
    const chatOrder = toPositiveNumber(selectedChatOrder);
    if (chatOrder && !ids.includes(chatOrder)) ids.push(chatOrder);
    return ids;
  }, [selectedChatMessages, selectedChatOrderId, selectedChatOrder, toPositiveNumber]);

  useEffect(() => {
    if (!visible) return;
    if (!selectedChat?.id) return;
    if (computedOrderIds.length === 0) return;
    const closed = closedOrderIdsByChatId[selectedChat.id];
    const closedSet = new Set(Array.isArray(closed) ? closed : []);
    setOrderIdsByChatId((prev) => {
      const prevIds = prev[selectedChat.id] || [];
      let changed = false;
      const nextIds = [...prevIds];
      for (const id of computedOrderIds) {
        if (closedSet.has(id)) continue;
        if (!nextIds.includes(id)) {
          nextIds.push(id);
          changed = true;
        }
      }
      if (!changed) return prev;
      return { ...prev, [selectedChat.id]: nextIds };
    });
  }, [visible, selectedChat?.id, computedOrderIds, closedOrderIdsByChatId]);

  const orderIdsForTabs = useMemo(() => {
    if (!selectedChat?.id) return computedOrderIds;
    if (Object.prototype.hasOwnProperty.call(orderIdsByChatId, selectedChat.id)) {
      const stored = orderIdsByChatId[selectedChat.id];
      return Array.isArray(stored) ? stored : computedOrderIds;
    }
    return computedOrderIds;
  }, [selectedChat?.id, computedOrderIds, orderIdsByChatId]);

  const prevAcceptedOrderIdsRef = useRef<number[]>([]);
  const skipNextOrderIdSyncRef = useRef(false);
  useEffect(() => {
    if (!visible) return;
    if (skipNextOrderIdSyncRef.current) {
      skipNextOrderIdSyncRef.current = false;
      return;
    }
    prevAcceptedOrderIdsRef.current = orderIdsForTabs;
    const chatOrderId = toPositiveNumber(selectedChat?.order_id);
    setActiveOrderId((prev) => {
      if (chatOrderId !== null) return chatOrderId;
      if (prev !== null && orderIdsForTabs.includes(prev)) return prev;
      return chatOrderId;
    });
  }, [visible, orderIdsForTabs, selectedChat?.order_id, toPositiveNumber]);

  const effectiveOrderId = activeOrderId;

  useEffect(() => {
    if (!visible) {
      setContextChat(null);
      return;
    }
    if (chatContextTitle && selectedUserId) {
      setContextChat({ userId: selectedUserId, title: chatContextTitle });
    }
  }, [visible, chatContextTitle, selectedUserId]);

  const headerContextMeta = useMemo(() => {
    if (!selectedChat) return { title: '' as string, workId: undefined as number | undefined };
    if (effectiveOrderId) return { title: '' as string, workId: undefined as number | undefined };
    const chatStoredTitle =
      typeof (selectedChat as { context_title?: unknown }).context_title === 'string'
        ? String((selectedChat as { context_title?: unknown }).context_title).trim()
        : '';
    if (chatStoredTitle) return parseContextTitle(chatStoredTitle);
    if (!contextChat) return { title: '' as string, workId: undefined as number | undefined };
    if (selectedChat.other_user?.id !== contextChat.userId) return { title: '' as string, workId: undefined as number | undefined };
    return parseContextTitle(contextChat.title);
  }, [contextChat, effectiveOrderId, selectedChat]);

  const headerContextTitle = useMemo(() => {
    const title = headerContextMeta.title;
    return headerContextMeta.workId && title ? title : null;
  }, [headerContextMeta.title, headerContextMeta.workId]);

  const headerContextWorkId = useMemo(() => headerContextMeta.workId, [headerContextMeta.workId]);

  const toChatListItem = useCallback((detail: ChatDetail, previous?: ChatListItem): ChatListItem => {
    const messages = Array.isArray(detail.messages) ? detail.messages : [];
    const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;

    return {
      id: detail.id,
      order: detail.order,
      order_id: detail.order_id,
      order_status: detail.order_status ?? previous?.order_status ?? null,
      order_title: detail.order_title ?? previous?.order_title ?? null,
      context_title: detail.context_title ?? previous?.context_title ?? null,
      client: detail.client ?? previous?.client ?? null,
      expert: detail.expert ?? previous?.expert ?? null,
      participants: detail.participants ?? previous?.participants ?? [],
      other_user: detail.other_user ?? previous?.other_user,
      last_message: lastMessage
        ? {
            text: lastMessage.text,
            sender_id: lastMessage.sender_id,
            created_at: lastMessage.created_at,
            file_name: lastMessage.file_name ?? null,
            file_url: lastMessage.file_url ?? null,
          }
        : previous?.last_message ?? null,
      last_message_time: previous?.last_message_time || lastMessage?.created_at || '',
      unread_count: detail.unread_count ?? previous?.unread_count ?? 0,
      is_frozen: detail.is_frozen,
      frozen_reason: detail.frozen_reason,
      is_pinned: previous?.is_pinned,
      is_read: previous?.is_read,
    };
  }, []);

    const loadChats = useCallback(async (silent: boolean = false) => {
      if (!silent) setLoading(true);
      try {
        const data = await chatApi.getAll();

        setChatList((prev) => {
          if (!Array.isArray(prev) || prev.length !== data.length) return data;

          const prevById = new Map(prev.map((chat) => [chat.id, chat]));
          let changed = false;
          const merged = data.map((nextChat) => {
            const prevChat = prevById.get(nextChat.id);
            if (!prevChat) {
              changed = true;
              return nextChat;
            }

            const prevLast = prevChat.last_message;
            const nextLast = nextChat.last_message;
            const isSameLastMessage =
              prevLast?.created_at === nextLast?.created_at &&
              prevLast?.text === nextLast?.text &&
              prevLast?.sender_id === nextLast?.sender_id &&
              prevLast?.file_name === nextLast?.file_name &&
              prevLast?.file_url === nextLast?.file_url;

            const isSameChat =
              prevChat.unread_count === nextChat.unread_count &&
              prevChat.last_message_time === nextChat.last_message_time &&
              prevChat.order_id === nextChat.order_id &&
              prevChat.order === nextChat.order &&
              prevChat.is_frozen === nextChat.is_frozen &&
              prevChat.frozen_reason === nextChat.frozen_reason &&
              prevChat.is_pinned === nextChat.is_pinned &&
              isSameLastMessage;

            if (isSameChat) return prevChat;
            changed = true;
            return nextChat;
          });

          return changed ? merged : prev;
        });
      } catch (error: unknown) {
        if (!silent) antMessage.error('Не удалось загрузить чаты');
      } finally {
        if (!silent) setLoading(false);
      }
    }, []);

  const loadChatDetailForNotificationRef = useRef<((chatId: number) => Promise<any>) | null>(null);

  const handleNotificationEvent = useCallback((event: { data?: { chat_id?: number; text?: string; created_at?: string } }) => {
    const chatId = event.data?.chat_id;
    if (!chatId) return;
    if (selectedChatIdRef.current === chatId) {
      if (loadChatDetailForNotificationRef.current) {
        void loadChatDetailForNotificationRef.current(chatId);
      }
      return;
    }

    setChatList((prev) => {
      let found = false;
      const next = prev.map((chat) => {
        if (chat.id !== chatId) return chat;
        found = true;
        return {
          ...chat,
          unread_count: (chat.unread_count || 0) + 1,
          last_message: {
            text: event.data?.text || chat.last_message?.text || '',
            sender_id: chat.last_message?.sender_id || 0,
            created_at: event.data?.created_at || new Date().toISOString(),
            file_name: chat.last_message?.file_name ?? null,
            file_url: chat.last_message?.file_url ?? null,
          },
          last_message_time: event.data?.created_at || new Date().toISOString(),
        };
      });

      if (!found) return prev;
      return [...next].sort((a, b) => {
        const aPinned = a.is_pinned ? 1 : 0;
        const bPinned = b.is_pinned ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        return new Date(b.last_message_time || 0).getTime() - new Date(a.last_message_time || 0).getTime();
      });
    });

    void loadChats(true);
  }, [loadChats]);

  useWebSocket({
    enabled: visible,
    onNotification: handleNotificationEvent,
    onMessage: handleNotificationEvent,
    onConnect: () => { void loadChats(true); },
  });

  const syncChatListItemFromDetail = useCallback((detail: ChatDetail) => {
    setChatList((prev) => {
      let changed = false;
      let found = false;
      const next = prev.map((chat) => {
        if (chat.id !== detail.id) return chat;
        found = true;

        const nextItem = toChatListItem(detail, chat);

        const isSameLastMessage =
          chat.last_message?.created_at === nextItem.last_message?.created_at &&
          chat.last_message?.text === nextItem.last_message?.text &&
          chat.last_message?.sender_id === nextItem.last_message?.sender_id &&
          (chat.last_message?.file_name ?? null) === (nextItem.last_message?.file_name ?? null) &&
          (chat.last_message?.file_url ?? null) === (nextItem.last_message?.file_url ?? null);

        const isSameChat =
          chat.unread_count === nextItem.unread_count &&
          chat.last_message_time === nextItem.last_message_time &&
          chat.order_id === nextItem.order_id &&
          chat.order === nextItem.order &&
          chat.context_title === nextItem.context_title &&
          chat.order_title === nextItem.order_title &&
          chat.is_frozen === nextItem.is_frozen &&
          chat.frozen_reason === nextItem.frozen_reason &&
          isSameLastMessage;

        if (isSameChat) return chat;
        changed = true;
        return nextItem;
      });

      if (!found) {
        return [toChatListItem(detail), ...prev];
      }

      return changed ? next : prev;
    });
  }, [toChatListItem]);

  const loadChatDetail = useCallback(async (chatId: number) => {
    try {
      const data = await chatApi.getById(chatId);
      await hydrateClosedOrdersForChat(data);
      setSelectedChat((prev) => {
        if (!prev || prev.id !== data.id) return data;
        const prevMessages = Array.isArray(prev.messages) ? prev.messages : [];
        const nextMessages = Array.isArray(data.messages) ? data.messages : [];
        const prevLastId = prevMessages[prevMessages.length - 1]?.id;
        const nextLastId = nextMessages[nextMessages.length - 1]?.id;

        const same =
          prevMessages.length === nextMessages.length &&
          prevLastId === nextLastId &&
          prev.unread_count === data.unread_count &&
          prev.order_id === data.order_id &&
          prev.order === data.order &&
          prev.is_frozen === data.is_frozen &&
          prev.frozen_reason === data.frozen_reason;

        return same ? prev : data;
      });
      syncChatListItemFromDetail(data);
      setActiveOrderId(toPositiveNumber(data.order_id) ?? null);
      const orderIdFromContext = (() => {
        const ctx = typeof (data as { context_title?: unknown } | null)?.context_title === 'string'
          ? String((data as { context_title?: unknown }).context_title)
          : '';
        const m = ctx.match(/#(\d+)/);
        const parsed = m?.[1] ? Number(m[1]) : NaN;
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
      })();

      if (data.order_id) {
        setOrderIntroByChatId((prev) => {
          if (!Object.prototype.hasOwnProperty.call(prev, chatId)) return prev;
          const { [chatId]: _removed, ...rest } = prev;
          return rest;
        });
      } else if (orderIdFromContext) {
        try {
          const orderData = await ordersApi.getById(orderIdFromContext);
          const title =
            typeof (orderData as { title?: unknown } | undefined)?.title === 'string'
              ? String((orderData as { title?: unknown }).title).trim()
              : '';
          const subjectName =
            typeof (orderData as { subject?: { name?: unknown } | null } | undefined)?.subject?.name === 'string'
              ? String((orderData as { subject?: { name?: unknown } | null }).subject?.name).trim()
              : '';
          const workTypeName =
            typeof (orderData as { work_type?: { name?: unknown } | null } | undefined)?.work_type?.name === 'string'
              ? String((orderData as { work_type?: { name?: unknown } | null }).work_type?.name).trim()
              : '';
          const budgetRaw = (orderData as { budget?: unknown } | undefined)?.budget;
          const budgetText =
            typeof budgetRaw === 'number'
              ? `${budgetRaw.toLocaleString('ru-RU')} ₽`
              : typeof budgetRaw === 'string' && budgetRaw.trim()
                ? (() => {
                    const raw = budgetRaw.trim();
                    const asNumber = /^[0-9]+(?:\.[0-9]+)?$/.test(raw) ? Number(raw) : NaN;
                    if (Number.isFinite(asNumber)) return `${asNumber.toLocaleString('ru-RU')} ₽`;
                    return `${raw} ₽`;
                  })()
                : 'Договорная';
          const deadlineRaw = (orderData as { deadline?: unknown } | undefined)?.deadline;
          const deadlineText =
            typeof deadlineRaw === 'string' && deadlineRaw.trim()
              ? new Date(deadlineRaw).toLocaleDateString('ru-RU')
              : 'Не указан';

          const infoText = [
            `Этот чат по теме: ${title || `Заказ #${orderIdFromContext}`}`,
            `Предмет: ${subjectName || '—'}`,
            `Тип работы: ${workTypeName || '—'}`,
            `Бюджет: ${budgetText}`,
            `Срок сдачи: ${deadlineText}`,
          ].join('\n');

          setOrderIntroByChatId((prev) => ({ ...prev, [chatId]: infoText }));
        } catch {
          setOrderIntroByChatId((prev) => ({ ...prev, [chatId]: `Этот чат по теме: Заказ #${orderIdFromContext}` }));
        }
      }
      const hasUnreadIncomingMessages = Array.isArray(data.messages)
        ? data.messages.some((msg) => !msg.is_mine && !msg.is_read)
        : false;
      const peerId = toPositiveNumber(data.other_user?.id);
      const relatedChatIds = new Set<number>([chatId]);
      if (peerId) {
        chatList.forEach((chat) => {
          if (toPositiveNumber(chat.other_user?.id) === peerId) {
            relatedChatIds.add(chat.id);
          }
        });
      }
      const hasUnreadInConversation =
        hasUnreadIncomingMessages ||
        chatList.some((chat) => relatedChatIds.has(chat.id) && (chat.unread_count || 0) > 0);

      if (hasUnreadInConversation) {
        await chatApi.markAsRead(chatId);
        queryClient.invalidateQueries({ queryKey: ['unread-messages-count'] });
        setSelectedChat((prev) =>
          prev && relatedChatIds.has(prev.id)
            ? {
                ...prev,
                unread_count: 0,
                messages: Array.isArray(prev.messages)
                  ? prev.messages.map((msg) =>
                      msg.is_mine ? msg : { ...msg, is_read: true }
                    )
                  : prev.messages,
              }
            : prev
        );
        setChatList((prev) => {
          let changed = false;
          const next = prev.map((chat) => {
            if (!relatedChatIds.has(chat.id) || chat.unread_count === 0) return chat;
            changed = true;
            return { ...chat, unread_count: 0 };
          });
          return changed ? next : prev;
        });
      }
      return data;
    } catch (error: unknown) {
      antMessage.error('Не удалось загрузить чат');
      return null;
    }
  }, [hydrateClosedOrdersForChat, queryClient, syncChatListItemFromDetail, toPositiveNumber]);

  loadChatDetailForNotificationRef.current = loadChatDetail;

  const loadOrCreateChatByOrderAndUser = useCallback(async (orderId: number, userId: number) => {
    setLoading(true);
    try {
      const chatData = await chatApi.getOrCreateByOrderAndUser(orderId, userId);
      await hydrateClosedOrdersForChat(chatData);
      setSelectedChat(chatData);
      setActiveOrderId(toPositiveNumber(chatData.order_id) ?? null);
      if (!chatData.order_id) {
        try {
          const orderData = await ordersApi.getById(orderId);
          const title =
            typeof (orderData as { title?: unknown } | undefined)?.title === 'string'
              ? String((orderData as { title?: unknown }).title).trim()
              : '';
          const subjectName =
            typeof (orderData as { subject?: { name?: unknown } | null } | undefined)?.subject?.name === 'string'
              ? String((orderData as { subject?: { name?: unknown } | null }).subject?.name).trim()
              : '';
          const workTypeName =
            typeof (orderData as { work_type?: { name?: unknown } | null } | undefined)?.work_type?.name === 'string'
              ? String((orderData as { work_type?: { name?: unknown } | null }).work_type?.name).trim()
              : '';
          const budgetRaw = (orderData as { budget?: unknown } | undefined)?.budget;
          const budgetText =
            typeof budgetRaw === 'number'
              ? `${budgetRaw.toLocaleString('ru-RU')} ₽`
              : typeof budgetRaw === 'string' && budgetRaw.trim()
                ? (() => {
                    const raw = budgetRaw.trim();
                    const asNumber = /^[0-9]+(?:\.[0-9]+)?$/.test(raw) ? Number(raw) : NaN;
                    if (Number.isFinite(asNumber)) return `${asNumber.toLocaleString('ru-RU')} ₽`;
                    return `${raw} ₽`;
                  })()
                : 'Договорная';
          const deadlineRaw = (orderData as { deadline?: unknown } | undefined)?.deadline;
          const deadlineText =
            typeof deadlineRaw === 'string' && deadlineRaw.trim()
              ? new Date(deadlineRaw).toLocaleDateString('ru-RU')
              : 'Не указан';

          const infoText = [
            `Этот чат по теме: ${title || `Заказ #${orderId}`}`,
            `Предмет: ${subjectName || '—'}`,
            `Тип работы: ${workTypeName || '—'}`,
            `Бюджет: ${budgetText}`,
            `Срок сдачи: ${deadlineText}`,
          ].join('\n');

          setOrderIntroByChatId((prev) => ({ ...prev, [chatData.id]: infoText }));
        } catch {
          setOrderIntroByChatId((prev) => {
            if (Object.prototype.hasOwnProperty.call(prev, chatData.id)) return prev;
            return { ...prev, [chatData.id]: `Этот чат по теме: Заказ #${orderId}` };
          });
        }
      } else {
        setOrderIntroByChatId((prev) => {
          if (!Object.prototype.hasOwnProperty.call(prev, chatData.id)) return prev;
          const { [chatData.id]: _removed, ...rest } = prev;
          return rest;
        });
      }
      await loadChats();
      syncChatListItemFromDetail(chatData);
    } catch (error: unknown) {
      antMessage.error('Не удалось открыть чат по заказу');
    } finally {
      setLoading(false);
    }
  }, [hydrateClosedOrdersForChat, loadChats, syncChatListItemFromDetail, toPositiveNumber]);

  const loadOrCreateChatWithUser = useCallback(async (userId: number) => {
    logger.log('🔧 loadOrCreateChatWithUser called with userId:', userId, 'chatContextTitle:', chatContextTitle);
    setLoading(true);
    try {
      const chatData = await chatApi.getOrCreateByUser(userId, chatContextTitle);
      logger.log('🔧 Chat data received:', chatData);
      await hydrateClosedOrdersForChat(chatData);
      setSelectedChat(chatData);
      setActiveOrderId(toPositiveNumber(chatData.order_id) ?? null);
      logger.log('🔧 Selected chat set to:', chatData);
      await loadChats();
      syncChatListItemFromDetail(chatData);
    } catch (error: unknown) {
      logger.error('🔧 Error in loadOrCreateChatWithUser:', error);
      antMessage.error('Не удалось открыть чат с пользователем');
    } finally {
      setLoading(false);
    }
  }, [chatContextTitle, hydrateClosedOrdersForChat, loadChats, syncChatListItemFromDetail, toPositiveNumber]);

  const initialOpenRequestRef = useRef<string | null>(null);

  useEffect(() => {
    if (!visible) {
      initialOpenRequestRef.current = null;
      return;
    }

    void loadChats(hasCachedChatsRef.current);
    const requestKey = `${selectedOrderId || 0}:${selectedUserId || 0}`;
    if (initialOpenRequestRef.current === requestKey) return;
    initialOpenRequestRef.current = requestKey;

    if (selectedOrderId) {
      const openOrderChat = async () => {
        try {
          const orderData = await ordersApi.getById(selectedOrderId);
          const orderStatus = String((orderData as { status?: unknown } | undefined)?.status || '').toLowerCase();
          // Cancelled orders retain their original chat and message history.

          if (selectedUserId) {
            await loadOrCreateChatByOrderAndUser(selectedOrderId, selectedUserId);
            return;
          }

          const currentIdRaw = Number((userProfile as { id?: unknown } | undefined)?.id);
          const currentId = Number.isFinite(currentIdRaw) && currentIdRaw > 0 ? currentIdRaw : 0;
          const clientId = toPositiveNumber((orderData as { client?: { id?: unknown } | null; client_id?: unknown })?.client?.id)
            ?? toPositiveNumber((orderData as { client_id?: unknown })?.client_id);
          const expertId = toPositiveNumber((orderData as { expert?: { id?: unknown } | null; expert_id?: unknown })?.expert?.id)
            ?? toPositiveNumber((orderData as { expert_id?: unknown })?.expert_id);
          const otherUserId = currentId && clientId === currentId ? expertId : clientId;
          if (otherUserId) {
            await loadOrCreateChatByOrderAndUser(selectedOrderId, otherUserId);
          } else {
            setActiveOrderId(selectedOrderId);
          }
        } catch {
          setSelectedChat(null);
          setActiveOrderId(null);
          antMessage.warning('Заказ удалён или недоступен');
        }
      };
      void openOrderChat();
      return;
    }

    if (selectedUserId) {
      void loadOrCreateChatWithUser(selectedUserId);
    }
  }, [visible, selectedUserId, selectedOrderId, loadChats, loadOrCreateChatByOrderAndUser, loadOrCreateChatWithUser, toPositiveNumber, userProfile]);

    // Initial load of chat detail
  const loadChatDetailRef = useRef(loadChatDetail);
  loadChatDetailRef.current = loadChatDetail;
  useEffect(() => {
    if (!visible || !selectedChat?.id) return;
    loadChatDetailRef.current(selectedChat.id);
  }, [visible, selectedChat?.id]);

        // Fallback polling for messages when WS is disconnected (every 5s)
    useEffect(() => {
    if (!visible || !selectedChat?.id || wsConnected) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled || document.hidden) return;
      try {
        await loadChatDetailRef.current(selectedChat.id!);
      } catch { /* ignore */ }
    };
    const id = window.setInterval(poll, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [visible, selectedChat?.id, wsConnected]);

    // Polling for chat list every 30 seconds (reduced from 10s to prevent flickering)
    useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled || document.hidden) return;
      await loadChats(true);
    };
    const id = window.setInterval(poll, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [visible, loadChats]);

    // Recover polling and WS when tab becomes visible
    useEffect(() => {
    if (!visible) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadChats(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [visible, loadChats]);

  const safeChatList = useMemo(() => (Array.isArray(chatList) ? chatList : []), [chatList]);

  useEffect(() => {
    if (!selectedChat?.id) return;
    const listItem = safeChatList.find((c) => c.id === selectedChat.id);
    if (!listItem) return;
    if (listItem.is_frozen === selectedChat.is_frozen && listItem.frozen_reason === selectedChat.frozen_reason) return;
    setSelectedChat((prev) => prev ? { ...prev, is_frozen: listItem.is_frozen, frozen_reason: listItem.frozen_reason } : prev);
  }, [safeChatList, selectedChat?.id]);

  useEffect(() => {
    const handleOpenSupportCenter = () => {
      setSupportCenterSelected(true);
      setSelectedChat(null);
    };

    window.addEventListener('openSupportCenter', handleOpenSupportCenter);
    return () => window.removeEventListener('openSupportCenter', handleOpenSupportCenter);
  }, []);

    // Обработчик события для открытия чата по userId (после назначения исполнителя)
  useEffect(() => {
    const handleOpenChatById = async (event: Event) => {
      const customEvent = event as CustomEvent;
      const chatId = customEvent.detail?.chatId;
      const userId = customEvent.detail?.userId;
    
      logger.log('🔧 handleOpenChatById triggered, visible:', visible, 'chatId:', chatId, 'userId:', userId);
    
      // Если передан chatId, используем его
      if (chatId) {
        try {
          setLoading(true);
          const chatData = await chatApi.getById(chatId);
          await hydrateClosedOrdersForChat(chatData);
          setSelectedChat(chatData);
          setActiveOrderId(toPositiveNumber(chatData.order_id) ?? null);
          logger.log('🔧 Chat loaded by ID:', chatData);
          await loadChats();
          
          // Извлекаем order_id из сообщений с принятым оффером и открываем панель заказа
          const orderIdFromAcceptedOffer = (() => {
            const messages = chatData?.messages;
            if (!Array.isArray(messages) || messages.length === 0) return null;
            for (let i = messages.length - 1; i >= 0; i--) {
              const m = messages[i];
              if (m?.message_type === 'offer' && m.offer_data?.status === 'accepted') {
                const id = toPositiveNumber(m.offer_data?.order_id);
                if (id) return id;
              }
            }
            return null;
          })();
          
          if (orderIdFromAcceptedOffer) {
            logger.log('🔧 Found order_id from accepted offer:', orderIdFromAcceptedOffer);
            skipNextOrderIdSyncRef.current = true;
            setActiveOrderId(orderIdFromAcceptedOffer);
            setOrderPanelOpen(true);
          } else if (!toPositiveNumber(chatData.order_id)) {
            setActiveOrderId(null);
          }
        } catch (error: unknown) {
          logger.error('🔧 Error in handleOpenChatById (by chatId):', error);
          antMessage.error('Не удалось открыть чат');
        } finally {
          setLoading(false);
        }
        return;
      }
    
      // Если передан userId, создаем/открываем чат с этим пользователем
      if (userId) {
        try {
          setLoading(true);
          await loadOrCreateChatWithUser(userId);
          logger.log('🔧 Chat opened with userId:', userId);
        } catch (error: unknown) {
          logger.error('🔧 Error in handleOpenChatById (by userId):', error);
          antMessage.error('Не удалось открыть чат');
        } finally {
          setLoading(false);
        }
        return;
      }
    
      logger.error('🔧 No chatId or userId provided to handleOpenChatById');
    };

    window.addEventListener('messageModalOpenChatById', handleOpenChatById);
    return () => {
      window.removeEventListener('messageModalOpenChatById', handleOpenChatById);
    };
  }, [visible, hydrateClosedOrdersForChat, loadChats, loadOrCreateChatWithUser, toPositiveNumber]);

  useEffect(() => {
    if (!visible) return;
    const orderId = typeof effectiveOrderId === 'number' && effectiveOrderId > 0 ? effectiveOrderId : null;
    if (!orderId) {
      setHeaderOrder({ id: null, title: null });
      return;
    }
    if (headerOrder.id === orderId) return;
    let cancelled = false;
    ordersApi
      .getById(orderId)
      .then((data) => {
        if (cancelled) return;
        const title = (data as OrderForChat | undefined)?.title ?? null;
        setHeaderOrder({ id: orderId, title });
      })
      .catch(() => {
        if (cancelled) return;
        setHeaderOrder({ id: orderId, title: null });
      });
    return () => {
      cancelled = true;
    };
  }, [visible, effectiveOrderId, headerOrder.id]);

  useEffect(() => {
    if (!visible) return;
    setOrderPanelOpen(false);
    if (!effectiveOrderId) {
      setOrder(null);
      setOrderLoading(false);
      return;
    }
    let cancelled = false;
    setOrderLoading(true);
    setOrder(null);
    ordersApi
      .getById(effectiveOrderId)
      .then((data) => {
        if (cancelled) return;
        const nextOrder = data as OrderForChat;
        setOrder(nextOrder);
        if (typeof nextOrder.status === 'string') {
          setOrderStatusById((prev) => (prev[effectiveOrderId] === nextOrder.status ? prev : { ...prev, [effectiveOrderId]: nextOrder.status }));
        }
      })
      .catch(() => {
        if (!cancelled) setOrder(null);
      })
      .finally(() => {
        if (!cancelled) setOrderLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, effectiveOrderId]);

  const refreshOrder = async () => {
    if (!effectiveOrderId) return;
    try {
      setOrderLoading(true);
      const data = await ordersApi.getById(effectiveOrderId);
      const nextOrder = data as OrderForChat;
      setOrder(nextOrder);
      if (typeof nextOrder.status === 'string') {
        setOrderStatusById((prev) => (prev[effectiveOrderId] === nextOrder.status ? prev : { ...prev, [effectiveOrderId]: nextOrder.status }));
      }
    } catch {
      setOrder(null);
    } finally {
      setOrderLoading(false);
    }
  };

  const formatRemaining = (deadline?: string, status?: string, isFrozen?: boolean | null) => {
    if (isFrozen) return 'Срок заморожен';
    if (status === 'review') return 'На проверке';
    if (!deadline) return '';
    const baseEnd = new Date(deadline).getTime();
    // const reviewExtraMs = status === 'review' ? 5 * 24 * 60 * 60 * 1000 : 0;
    // const end = baseEnd + reviewExtraMs;
    const end = baseEnd; // Пока без учета reviewExtraMs, если нужно - раскомментировать
    if (Number.isNaN(end)) return '';
    
    const diff = end - Date.now();
    if (diff <= 0) return 'Срок истёк';
    
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);
    
    const dd = String(days).padStart(2, '0');
    const hh = String(hours).padStart(2, '0');
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    
    if (days > 0) {
      return `Осталось: ${dd} д. ${hh}:${mm}:${ss}`;
    }
    return `Осталось: ${hh}:${mm}:${ss}`;
  };

  const isDeadlineExpired = (deadline?: string | null, isFrozen?: boolean | null) => {
    if (isFrozen) return false;
    if (!deadline) return false;
    const end = new Date(deadline).getTime();
    if (Number.isNaN(end)) return false;
    return end <= Date.now();
  };

  useEffect(() => {
    if (!visible) return;
    const deadline = order?.deadline;
    if (!deadline) return;

    // Обновляем таймер каждую секунду для отображения секунд
    setDeadlineTick((v) => v + 1);
    const id = window.setInterval(() => setDeadlineTick((v) => v + 1), 1000);
    return () => window.clearInterval(id);
  }, [visible, order?.deadline]);

  const isClosedOrder = order?.status === 'completed' || order?.status === 'cancelled';

  useChatAutoScroll(messagesScrollRef, visible || !!renderAsPage, selectedChat?.id);


  
  const isChatInitiator = useMemo(() => {
    if (!selectedChat) return false;
    const chatClientId =
      (selectedChat as { client?: { id?: unknown } | null; client_id?: unknown } | null)?.client?.id ??
      (selectedChat as { client_id?: unknown } | null)?.client_id;
    if (chatClientId) return Number(chatClientId) === currentUserId;
    const chatExpertId =
      (selectedChat as { expert?: { id?: unknown } | null; expert_id?: unknown } | null)?.expert?.id ??
      (selectedChat as { expert_id?: unknown } | null)?.expert_id;
    if (chatExpertId && currentUserId > 0) return Number(chatExpertId) !== currentUserId;
    return false;
  }, [selectedChat, currentUserId]);
  
  const isChatExpert = useMemo(() => {
    if (!selectedChat) return false;
    const chatExpertId =
      (selectedChat as { expert?: { id?: unknown } | null; expert_id?: unknown } | null)?.expert?.id ??
      (selectedChat as { expert_id?: unknown } | null)?.expert_id;
    if (chatExpertId) return Number(chatExpertId) === currentUserId;
    const chatClientId =
      (selectedChat as { client?: { id?: unknown } | null; client_id?: unknown } | null)?.client?.id ??
      (selectedChat as { client_id?: unknown } | null)?.client_id;
    if (chatClientId && currentUserId > 0) return Number(chatClientId) !== currentUserId;
    const otherRole = String(selectedChat.other_user?.role ?? '').trim().toLowerCase();
    return otherRole === 'client';
  }, [selectedChat, currentUserId]);
  
  const currentUserRole = useMemo(() => {
    const roleFromProfile = String(userProfile?.role ?? '').trim().toLowerCase();
    if (roleFromProfile) return roleFromProfile;
    try {
      const raw = localStorage.getItem('user');
      if (!raw) return '';
      const parsed = JSON.parse(raw) as { role?: unknown };
      return String(parsed?.role ?? '').trim().toLowerCase();
    } catch {
      return '';
    }
  }, [userProfile]);
    const isGlobalExpert = currentUserRole === 'expert';
  const canUseExpertOfferButtons = isGlobalExpert && isChatExpert && !isChatInitiator;

  const chatClientId = useMemo(() => {
    if (!selectedChat) return null;
    const otherUserId = (selectedChat as { other_user?: { id?: unknown } | null } | null)?.other_user?.id;
    if (otherUserId) return Number(otherUserId);
    const clientId =
      (selectedChat as { client?: { id?: unknown } | null } | null)?.client?.id ??
      (selectedChat as { client_id?: unknown } | null)?.client_id;
    if (clientId && Number(clientId) !== currentUserId) return Number(clientId);
    const expertId =
      (selectedChat as { expert?: { id?: unknown } | null } | null)?.expert?.id ??
      (selectedChat as { expert_id?: unknown } | null)?.expert_id;
    if (expertId && Number(expertId) !== currentUserId) return Number(expertId);
    return clientId ? Number(clientId) : null;
  }, [selectedChat, currentUserId]);

  const isOrderClient = useMemo(() => {
    // Если заказ загружен, проверяем по ID клиента заказа
    const clientId = order?.client?.id ?? order?.client_id;
    if (clientId) return Number(clientId) === currentUserId;
    
    // Если заказ не загружен, но есть выбранный чат, проверяем инициатора чата
    // В большинстве случаев инициатор чата - это клиент
    if (selectedChat) return isChatInitiator;
    
    return false;
  }, [order?.client?.id, order?.client_id, currentUserId, selectedChat, isChatInitiator]);

  const isOrderExpert = useMemo(() => {
    // Если заказ загружен, проверяем, назначен ли этот пользователь исполнителем
    // (Поле expert в заказе может называться expert или expert_id)
    const expertId = (order as any)?.expert?.id ?? (order as any)?.expert_id;
    if (expertId) return Number(expertId) === currentUserId;

    if (selectedChat) return isChatExpert;
    return false;
  }, [order, currentUserId, selectedChat, isChatExpert]);

  const canOverdueClientActions = useMemo(() => {
    if (isClosedOrder || !order) return false;
    // Действия с просрочкой доступны только клиенту данного заказа
    if (!isOrderClient) return false;
    
    return isDeadlineExpired(order.deadline, order.is_frozen);
  }, [isClosedOrder, order, isOrderClient]);

  const showExpertUploadButton = useMemo(() => {
    // Кнопку видит ТОЛЬКО тот, кто является исполнителем (экспертом) в данном заказе
    if (!isOrderExpert) return false;

    // Если заказ не загружен или закрыт, тоже нет
    if (!order || isClosedOrder) return false;

    // Проверяем статус заказа: выгрузка возможна только "В работе" или "На доработке"
    const status = String(order?.status ?? '');
    return status === 'in_progress' || status === 'revision';
  }, [isOrderExpert, isClosedOrder, order]);

  const hasDeliveredWorkFiles = useMemo(() => {
    if (!Array.isArray(order?.files)) return false;
    return order.files.some((file: any) => {
      const fileType = String(file?.file_type || '').toLowerCase();
      const description = String(file?.description || '');
      return fileType === 'solution' || fileType === 'revision' || description.includes('chat_delivery_message_id:');
    });
  }, [order?.files]);

  const canUploadWorkAction = order?.available_actions?.can_upload_work ?? showExpertUploadButton;
  const canExtendOverdueOrder = order?.available_actions?.can_extend_deadline ?? canOverdueClientActions;
  const canCancelOverdueOrder = (
    order?.available_actions?.can_cancel_overdue ?? canOverdueClientActions
  ) && ['in_progress', 'revision'].includes(String(order?.status ?? '')) && !hasDeliveredWorkFiles;
  const canApproveWork = order?.available_actions?.can_approve_work ?? (isOrderClient && order?.status === 'review');
  const canRequestRevisionWork = order?.available_actions?.can_request_revision ?? (isOrderClient && order?.status === 'review');

  const remainingLabel = useMemo(() => {
    void deadlineTick;
    if (isClosedOrder) return '';
    if (!order?.deadline) return '';
    return formatRemaining(order.deadline, order.status, order.is_frozen);
  }, [order?.deadline, order?.status, deadlineTick, isClosedOrder]);

  useEffect(() => {
    if (!visible) return;
    if (!order?.id) return;
    if (!isOrderClient) return;
    if (!order.is_frozen) return;
    if (lastViolationOrderId === order.id) return;
    setLastViolationOrderId(order.id);
    setExpertViolationModalOpen(true);
  }, [visible, order?.id, order?.is_frozen, isOrderClient, lastViolationOrderId]);

  const handleOfferSubmit = async (data: OfferData) => {
    if (!selectedChat) return;

    const linkedOrderId = (data as any).linked_order_id;
    const cost = (data as any).cost;

    const doSend = async () => {
      try {
        await chatApi.sendMessage(selectedChat.id, '', undefined, 'offer', data);
        setOfferModalOpen(false);
        await loadChatDetail(selectedChat.id);
        await loadChats();
        antMessage.success('Предложение отправлено');
      } catch {
        antMessage.error('Не удалось отправить предложение');
      }
    };

    if (linkedOrderId) {
      Modal.confirm({
        title: 'Подтвердите привязку к заказу',
        content: (
          <div>
            <p>Вы уверены, что хотите привязать предложение к заказу <strong>#{linkedOrderId}</strong>?</p>
            <p>Стоимость: <strong>{cost} ₽</strong></p>
          </div>
        ),
        okText: 'Отправить',
        cancelText: 'Отмена',
        onOk: doSend,
      });
    } else {
      await doSend();
    }
  };

  const lastWorkOffer = useMemo(() => {
    const messages = selectedChat?.messages;
    if (!Array.isArray(messages) || messages.length === 0) return null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m?.message_type === 'work_offer' && m.offer_data) return m;
    }
    return null;
  }, [selectedChat?.messages]);

  const uploadableWorkOffer = useMemo(() => {
    const messages = selectedChat?.messages;
    if (!Array.isArray(messages) || messages.length === 0) return null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m?.message_type !== 'work_offer' || !m.offer_data) continue;
      if (!m.is_mine) continue;
      const status = (m.offer_data as WorkOfferData | null)?.status;
      const deliveryStatus = (m.offer_data as WorkOfferData | null)?.delivery_status;
      if (status === 'accepted' && deliveryStatus === 'awaiting_upload') return m;
    }
    return null;
  }, [selectedChat?.messages]);

  const handleWorkOfferSubmit = async (data: WorkOfferData) => {
    if (!selectedChat) return;
    setWorkOfferUploading(true);
    try {
      const title = headerContextTitle || chatContextTitle || '';
      const payload: WorkOfferData = {
        ...data,
        title: title || data.title,
        ...(headerContextWorkId ? { work_id: headerContextWorkId } : {}),
        status: 'new',
        delivery_status: 'pending',
      };
      await chatApi.sendMessage(selectedChat.id, '', undefined, 'work_offer', payload);
      setWorkOfferModalOpen(false);
      await Promise.all([loadChatDetail(selectedChat.id), loadChats()]);
      antMessage.success('Предложение отправлено');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Не удалось отправить предложение');
    } finally {
      setWorkOfferUploading(false);
    }
  };

  const handleAcceptWorkOffer = async (messageId: number) => {
    if (!selectedChat) return;
    try {
      await chatApi.acceptWorkOffer(selectedChat.id, messageId);
      await Promise.all([loadChatDetail(selectedChat.id), loadChats()]);
      antMessage.success('Предложение принято');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Ошибка принятия предложения');
    }
  };

  const handleRejectWorkOffer = async (messageId: number) => {
    if (!selectedChat) return;
    try {
      await chatApi.rejectWorkOffer(selectedChat.id, messageId);
      await Promise.all([loadChatDetail(selectedChat.id), loadChats()]);
      antMessage.success('Предложение отклонено');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Ошибка отклонения предложения');
    }
  };

  const handleDeliverWorkOffer = async (messageId: number, file: File) => {
    if (!selectedChat) return;
    setWorkOfferUploading(true);
    try {
      await chatApi.deliverWorkOffer(selectedChat.id, messageId, file);
      await Promise.all([loadChatDetail(selectedChat.id), loadChats()]);
      antMessage.success('Работа отправлена');
      setContextChat(null);
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Не удалось отправить работу');
    } finally {
      setWorkOfferUploading(false);
      if (workOfferFileInputRef.current) workOfferFileInputRef.current.value = '';
    }
  };

  const handleAcceptWorkDelivery = async (messageId: number) => {
    if (!selectedChat) return;
    try {
      await chatApi.acceptWorkDelivery(selectedChat.id, messageId);
      await Promise.all([loadChatDetail(selectedChat.id), loadChats()]);
      antMessage.success('Файл работы принят. Итогово примите заказ после скачивания.');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Ошибка принятия работы');
    }
  };

  const handleRejectWorkDelivery = async (messageId: number) => {
    if (!selectedChat) return;
    try {
      await chatApi.rejectWorkDelivery(selectedChat.id, messageId);
      await Promise.all([loadChatDetail(selectedChat.id), loadChats()]);
      antMessage.success('Работа отклонена');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Ошибка отклонения работы');
    }
  };

  const handleAcceptOffer = async (messageId: number) => {
    if (!selectedChat) return;
    try {
      const chatId = selectedChat.id;
      const result = await chatApi.acceptOffer(chatId, messageId);
      const createdOrderIdRaw = (result as { order_id?: unknown } | undefined)?.order_id;
      const createdChatIdRaw = (result as { chat_id?: unknown } | undefined)?.chat_id;
      const createdOrderId =
        typeof createdOrderIdRaw === 'number'
          ? createdOrderIdRaw
          : typeof createdOrderIdRaw === 'string'
            ? Number(createdOrderIdRaw)
            : NaN;
      const createdChatId =
        typeof createdChatIdRaw === 'number'
          ? createdChatIdRaw
          : typeof createdChatIdRaw === 'string'
            ? Number(createdChatIdRaw)
            : NaN;

      setSelectedChat((prev) =>
        prev
          ? {
              ...prev,
              messages: Array.isArray(prev.messages)
                ? prev.messages.map((m) => {
                    if (m.id !== messageId) return m;
                    return {
                      ...m,
                      offer_data: {
                        ...(m.offer_data || {}),
                        status: 'accepted',
                        order_id: Number.isFinite(createdOrderId) && createdOrderId > 0 ? createdOrderId : m.offer_data?.order_id,
                      },
                    };
                  })
                : prev.messages,
            }
          : prev
      );

      await loadChats();
      if (Number.isFinite(createdChatId) && createdChatId > 0) {
        await loadChatDetail(createdChatId);
      } else {
        await loadChatDetail(chatId);
      }
      antMessage.success('Предложение принято');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Ошибка принятия предложения');
    }
  };

  const handleRejectOffer = async (messageId: number) => {
    if (!selectedChat) return;
    try {
      setSelectedChat((prev) =>
        prev
          ? {
              ...prev,
              messages: Array.isArray(prev.messages)
                ? prev.messages.map((m) => {
                    if (m.id !== messageId) return m;
                    return {
                      ...m,
                      offer_data: {
                        ...(m.offer_data || {}),
                        status: 'rejected',
                      },
                    };
                  })
                : prev.messages,
            }
          : prev
      );
      await chatApi.rejectOffer(selectedChat.id, messageId);
      await loadChatDetail(selectedChat.id);
      await loadChats();
      antMessage.success('Предложение отклонено');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Ошибка отклонения предложения');
    }
  };

  const handleCancelOffer = async (messageId: number) => {
    if (!selectedChat) return;
    try {
      setSelectedChat((prev) =>
        prev
          ? {
              ...prev,
              messages: Array.isArray(prev.messages)
                ? prev.messages.map((m) => {
                    if (m.id !== messageId) return m;
                    return {
                      ...m,
                      offer_data: {
                        ...(m.offer_data || {}),
                        status: 'cancelled',
                      },
                    };
                  })
                : prev.messages,
            }
          : prev
      );
      await chatApi.cancelOffer(selectedChat.id, messageId);
      await loadChatDetail(selectedChat.id);
      await loadChats();
      antMessage.success('Предложение отменено');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Ошибка отмены предложения');
    }
  };

  const handleUploadWork = async (files: File[]) => {
    if (!selectedChat || !effectiveOrderId) return;
    if (!Array.isArray(files) || files.length === 0) return;
    if (isDeadlineExpired(order?.deadline)) {
      antMessage.error('Срок сдачи истёк');
      if (workFileInputRef.current) workFileInputRef.current.value = '';
      return;
    }
    setWorkUploading(true);
    try {
      const deliveryBatchId = `chat_delivery_batch_id:${Date.now()}`;
      const previouslyDeliveredFiles = Array.isArray(order?.files)
        ? order.files.filter((file: any) => {
            const fileType = String(file?.file_type || '').toLowerCase();
            return fileType === 'solution' || fileType === 'revision';
          })
        : [];
      if (previouslyDeliveredFiles.length > 0) {
        await Promise.all(
          previouslyDeliveredFiles
            .map((file: any) => Number(file?.id))
            .filter((fileId: number) => Number.isFinite(fileId) && fileId > 0)
            .map((fileId: number) => ordersApi.deleteOrderFile(effectiveOrderId, fileId))
        );
      }
      const uploadedFiles = [];
      for (const file of files) {
        const uploaded = await ordersApi.uploadOrderFile(effectiveOrderId, file, {
          file_type: 'solution',
          description: `chat_upload_order_id:${effectiveOrderId};${deliveryBatchId}`,
        });
        uploadedFiles.push({
          name: uploaded?.filename || uploaded?.file_name || file.name,
          url: uploaded?.file_url || uploaded?.file || '',
        });
      }
      await chatApi.sendMessage(
        selectedChat.id,
        'Работа отправлена на проверку',
        undefined,
        'work_delivery',
        { files: uploadedFiles.filter((f) => !!f.url) }
      );
      await ordersApi.submitOrder(effectiveOrderId);
      await Promise.all([loadChatDetail(selectedChat.id), loadChats(), refreshOrder()]);
      antMessage.success(files.length > 1 ? 'Работы отправлены на проверку' : 'Работа отправлена на проверку');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Не удалось отправить работу');
    } finally {
      setWorkUploading(false);
      if (workFileInputRef.current) workFileInputRef.current.value = '';
    }
  };

  const handleOfferWorkUpload = async (file: File) => {
    if (!selectedChat) return;
    const offerId = uploadableWorkOffer?.id ?? lastWorkOffer?.id;
    if (!offerId) {
      antMessage.error('Не найдено предложение для отправки работы');
      if (workOfferFileInputRef.current) workOfferFileInputRef.current.value = '';
      return;
    }
    await handleDeliverWorkOffer(offerId, file);
  };

  const handleApproveOrder = async () => {
    if (!effectiveOrderId) return;
    try {
      await ordersApi.approveOrder(effectiveOrderId);
      await Promise.all([refreshOrder(), loadChats()]);
      setReviewRating(5);
      setReviewComment('');
      setReviewOrderId(effectiveOrderId);
      setReviewModalOpen(true);
      antMessage.success('Заказ принят');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Не удалось принять заказ');
    }
  };

  const handleRequestRevision = () => {
    setRevisionModalOpen(true);
  };

  const handleConfirmRevision = async () => {
    if (!effectiveOrderId || !selectedChat) return;
    const comment = revisionComment.trim();
    if (!comment) {
      antMessage.warning('Добавьте комментарий для доработки');
      return;
    }
    try {
      setRevisionSubmitting(true);
      await ordersApi.requestRevision(effectiveOrderId, comment);
      await Promise.all([refreshOrder(), loadChats(), loadChatDetail(selectedChat.id)]);
      setRevisionModalOpen(false);
      setRevisionComment('');
      antMessage.success('Отправлено на доработку');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Не удалось отправить на доработку');
    } finally {
      setRevisionSubmitting(false);
    }
  };

  const handleSubmitReview = async () => {
    const orderId = reviewOrderId || effectiveOrderId;
    if (!orderId) {
      antMessage.error('Не удалось определить заказ для отзыва');
      return;
    }
    const rating = Math.max(1, Math.min(5, Math.round(reviewRating || 0)));
    if (rating < 1 || rating > 5) {
      antMessage.error('Оценка должна быть от 1 до 5');
      return;
    }

    setReviewSubmitting(true);
    try {
      await expertsApi.rateExpert({
        order: orderId,
        rating,
        comment: reviewComment.trim() || undefined,
      });
      setReviewModalOpen(false);
      setReviewOrderId(null);
      antMessage.success('Отзыв отправлен');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Не удалось отправить отзыв');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const handleSubmitClaim = async () => {
    if (!selectedClaimCategory) {
      antMessage.warning('Выберите категорию претензии');
      return;
    }

    if (selectedClaimCategory === 'Заказ не выполнен') {
      if (!orderRelevance) {
        antMessage.warning('Укажите актуальность заказа');
        return;
      }
      if (!refundType) {
        antMessage.warning('Выберите тип возврата средств');
        return;
      }
    }

    if (!claimText.trim()) {
      antMessage.warning('Введите текст претензии');
      return;
    }

    if (!selectedChat || !isSupportChatSelected) {
      antMessage.error('Претензию можно подать только в чате с технической поддержкой');
      return;
    }

    setClaimSubmitting(true);
    try {

      const claimTypeMap: Record<string, string> = {
        'Заказ не выполнен': 'refund',
        'Заказ выполнен некачественно/частично': 'quality',
        'Заказ не оплачен': 'refund',
        'Необоснованный отзыв': 'complaint',
        'Магазин готовых работ': 'complaint',
        'Другое': 'other',
      };
      
      const claimType = claimTypeMap[selectedClaimCategory] || 'other';
      const reasonMap: Record<string, string> = {
        'Заказ не выполнен': 'order_not_completed',
        'Заказ выполнен некачественно/частично': 'poor_quality',
        'Заказ не оплачен': 'payment_dispute',
        'Необоснованный отзыв': 'other',
        'Магазин готовых работ': 'ready_work_dispute',
        'Другое': 'other',
      };
      const requestedRefundType: 'full' | 'none' =
        refundType && refundType !== 'Возврат средств не требуется' ? 'full' : 'none';

      const claim = await supportRequestsApi.createClaim({
        order_id: effectiveOrderId || undefined,
        claim_type: claimType,
        subject: selectedClaimCategory,
        description: claimText.trim(),
        reason: reasonMap[selectedClaimCategory] || 'other',
        refund_type: requestedRefundType,
        refund_percentage: requestedRefundType === 'full' ? 100 : 0,
        deadline_relevant: orderRelevance === 'Заказ актуален',
      });

      let claimMessage = `🚨 ПРЕТЕНЗИЯ #${claim.id}: ${selectedClaimCategory}\n\n`;

      if (selectedClaimCategory === 'Заказ не выполнен') {
        claimMessage += `Актуальность заказа: ${orderRelevance}\n`;
        claimMessage += `Возврат средств: ${refundType}\n\n`;
      }
      
      claimMessage += claimText.trim();
      
      let createdMessages: Message[] = [];

      if (claimFiles.length > 0) {
        createdMessages = await chatApi.sendMessageWithFiles(selectedChat.id, claimMessage, claimFiles);
      } else {
        const msg = await chatApi.sendMessage(selectedChat.id, claimMessage);
        createdMessages = msg ? [msg] : [];
      }

      if (createdMessages.length > 0) {
        const lastMessage = createdMessages[createdMessages.length - 1];
        
        setSelectedChat(prev => prev ? {
          ...prev,
          messages: [...prev.messages, ...createdMessages]
        } : null);

        setChatList(prev => prev.map(chat =>
          chat.id === selectedChat.id
            ? {
                ...chat,
                last_message: {
                  text: claimMessage,
                  sender_id: lastMessage.sender_id,
                  created_at: lastMessage.created_at
                },
                last_message_time: lastMessage.created_at
              }
            : chat
        ));
      }

      setClaimModalOpen(false);
      setClaimText('');
      setSelectedClaimCategory('');
      setClaimFiles([]);
      setOrderRelevance('');
      setRefundType('');
      setShowClaimCategories(false);
      onClose();
      navigate(ROUTES.supportChat.root);
      antMessage.success('Претензия отправлена в техническую поддержку');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Не удалось отправить претензию');
    } finally {
      setClaimSubmitting(false);
    }
  };

  const handleClaimFileSelect = (file: File) => {
    if (typeof file.size === 'number' && file.size <= 0) {
      antMessage.error('Передаваемый файл пуст');
      return false;
    }

    const maxSize = 50 * 1024 * 1024;
    if (file.size > maxSize) {
      antMessage.error('Размер файла не должен превышать 50 МБ');
      return false;
    }

    if (claimFiles.find(f => f.name === file.name && f.size === file.size)) {
      antMessage.warning('Этот файл уже прикреплен');
      return false;
    }

    setClaimFiles(prev => [...prev, file]);
    antMessage.success(`Файл "${file.name}" прикреплен`);
    return false;
  };

  const removeClaimFile = (fileToRemove: File) => {
    setClaimFiles(prev => prev.filter(file => file !== fileToRemove));
    antMessage.info('Файл удален');
  };

  const sendMessage = async () => {
    if (pendingSendRef.current) return;
    if (!hasVisibleMessageContent(messageText) && attachedFiles.length === 0) {
      antMessage.warning('Введите сообщение или прикрепите файл');
      return;
    }

    if (!selectedChat) {
      antMessage.error('Чат не выбран');
      return;
    }

    setSending(true);
    const textForFirst = normalizeMessageText(messageText).trim();
    const filesToSend = [...attachedFiles].filter((f) => {
      if (!f) return false;
      if (typeof f.size === 'number' && f.size <= 0) {
        antMessage.error(`Файл "${f.name}" пустой и не будет отправлен`);
        return false;
      }
      return true;
    });

    const sendingChatId = selectedChat.id;
    const pending = { chatId: sendingChatId, echoes: new Map<number, Message>() };
    pendingSendRef.current = pending;
    const tempId = -Date.now();
    const optimisticMessage: GroupedMessage = {
      id: tempId,
      sender: { id: currentUserId } as Message['sender'],
      sender_id: currentUserId,
      text: textForFirst || '',
      is_read: false,
      is_mine: true,
      created_at: new Date().toISOString(),
      send_status: 'sending',
    };

    setSelectedChat(prev => prev ? {
      ...prev,
      messages: [...prev.messages, optimisticMessage]
    } : null);

    setMessageText('');
    setAttachedFiles([]);

    try {
      let createdMessages: Message[] = [];
      if (filesToSend.length > 0) {
        createdMessages = await chatApi.sendMessageWithFiles(selectedChat.id, textForFirst, filesToSend);
      } else {
        const msg = await chatApi.sendMessage(selectedChat.id, textForFirst);
        createdMessages = msg ? [msg] : [];
      }

      if (createdMessages.length > 0) {
        const lastMessage = createdMessages[createdMessages.length - 1];

        setSelectedChat(prev => {
          if (!prev || prev.id !== sendingChatId) return prev;
          const confirmed = new Map<number, Message>(pending.echoes);
          createdMessages.forEach(m => confirmed.set(Number(m.id), {
            ...m, id: Number(m.id), is_mine: true,
          }));
          const messages = prev.messages.filter(m => m.id !== tempId).map(m => {
            const update = confirmed.get(Number(m.id));
            if (!update) return m;
            confirmed.delete(Number(m.id));
            return { ...update, send_status: 'sent' as const };
          });
          messages.push(...confirmed.values());
          messages.sort((a, b) => Number(a.id) - Number(b.id));
          return { ...prev, messages };
        });

        setChatList(prev => prev.map(chat =>
          chat.id === selectedChat.id
            ? {
                ...chat,
                last_message: {
                  text: textForFirst || (attachedFiles.length > 0 ? `📎 ${attachedFiles.length} файл(ов)` : ''),
                  sender_id: lastMessage.sender_id,
                  created_at: lastMessage.created_at
                },
                last_message_time: lastMessage.created_at
              }
            : chat
        ));
      }

      const refreshedChat = selectedChatIdRef.current === sendingChatId
        ? await loadChatDetail(sendingChatId)
        : undefined;

      if (refreshedChat?.is_frozen) {
        antMessage.warning('Сообщение отклонено: переписка заморожена из-за проверки правил безопасности.');
      }
    } catch (error: unknown) {
      logger.error('Ошибка отправки сообщения:', error);

      setSelectedChat(prev => prev && prev.id === sendingChatId ? {
        ...prev,
        messages: prev.messages.map(m =>
          m.id === tempId ? { ...m, send_status: 'failed' as const } : m
        )
      } : prev);

      try {
        if (selectedChatIdRef.current === sendingChatId) {
          await loadChatDetail(sendingChatId);
        }
      } catch (updateError) {
        logger.error('Ошибка обновления данных чата:', updateError);
      }

      if (error instanceof ChatFrozenError) {
        antMessage.error(error.frozenReason || error.message);
      }
    } finally {
      // Preserve other-tab messages and late echoes, without duplicating IDs.
      const echoes = Array.from(pending.echoes.values());
      pendingSendRef.current = null;
      if (echoes.length > 0) {
        setSelectedChat(prev => {
          if (!prev || prev.id !== sendingChatId) return prev;
          const ids = new Set(prev.messages.map(m => Number(m.id)));
          const missing = echoes.filter(m => !ids.has(Number(m.id)));
          if (missing.length === 0) return prev;
          return { ...prev, messages: [...prev.messages, ...missing].sort((a, b) => Number(a.id) - Number(b.id)) };
        });
      }
      setSending(false);
    }
  };

  const handleEmojiClick = (emojiData: EmojiClickData) => {
    const currentText = messageText || '';
    const textArea = messageInputRef.current?.resizableTextArea?.textArea as HTMLTextAreaElement | undefined;
    if (textArea) {
      const start = textArea.selectionStart ?? currentText.length;
      const end = textArea.selectionEnd ?? currentText.length;
      const nextText = `${currentText.slice(0, start)}${emojiData.emoji}${currentText.slice(end)}`;
      setMessageText(nextText);
      setTimeout(() => {
        const position = start + emojiData.emoji.length;
        textArea.setSelectionRange(position, position);
        textArea.focus();
      }, 0);
    } else {
      setMessageText(`${currentText}${emojiData.emoji}`);
    }
    setEmojiPickerOpen(false);
  };

  const addAttachedFiles = useCallback((files: File[]) => {
    if (!Array.isArray(files) || files.length === 0) return;
    const maxSize = 50 * 1024 * 1024;
    const existing = new Set(attachedFiles.map((f) => `${f.name}_${f.size}`));
    const next: File[] = [];

    for (const file of files) {
      if (!file) continue;
      if (typeof file.size === 'number' && file.size <= 0) {
        antMessage.error(`Файл "${file.name}" пустой и не будет добавлен`);
        continue;
      }
      if (file.size > maxSize) {
        antMessage.error(`Файл "${file.name}" больше 10 МБ и не будет добавлен`);
        continue;
      }
      const key = `${file.name}_${file.size}`;
      if (existing.has(key) || next.some((f) => f.name === file.name && f.size === file.size)) {
        antMessage.warning(`Файл "${file.name}" уже прикреплен`);
        continue;
      }
      next.push(file);
    }

    if (next.length > 0) {
      setAttachedFiles((prev) => [...prev, ...next]);
      antMessage.success(
        next.length === 1
          ? `Файл "${next[0].name}" прикреплен`
          : `Прикреплено файлов: ${next.length}`
      );
    }
  }, [attachedFiles]);

  const handleFileSelect = (file: File) => {
    addAttachedFiles([file]);
    return false;
  };

  const handleChatDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!selectedChat || selectedChat.is_frozen || order?.is_frozen || sending) return;
    if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOverChat(true);
  }, [selectedChat, order?.is_frozen, sending]);

  const handleChatDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!selectedChat || selectedChat.is_frozen || order?.is_frozen || sending) return;
    if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOverChat) setIsDragOverChat(true);
  }, [selectedChat, order?.is_frozen, sending, isDragOverChat]);

  const handleChatDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!selectedChat || selectedChat.is_frozen || order?.is_frozen || sending) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOverChat(false);
    }
  }, [selectedChat, order?.is_frozen, sending]);

  const handleChatDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOverChat(false);
    if (!selectedChat || selectedChat.is_frozen || order?.is_frozen || sending) return;
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length === 0) return;
    addAttachedFiles(dropped);
  }, [selectedChat, order?.is_frozen, sending, addAttachedFiles]);

  const removeAttachedFile = (fileToRemove: File) => {
    setAttachedFiles(prev => prev.filter(file => file !== fileToRemove));
    antMessage.info('Файл удален');
  };

  useEffect(() => {
    if (!visible) {
      dragDepthRef.current = 0;
      setIsDragOverChat(false);
    }
  }, [visible]);

  const formatTimestamp = (dateString: string) => {
    try {
      const result = formatDistanceToNow(new Date(dateString), { addSuffix: true, locale: ru });
      return result
        .replace(/меньше минуты/gi, '1 м')
        .replace(/(\d+)\s+минут(?:а|ы|у)?/gi, '$1 м');
    } catch {
      return dateString;
    }
  };

  const formatMessageTime = (dateString: string) => {
    try {
      const date = new Date(dateString);
      return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return dateString;
    }
  };

  const formatMessageDay = useCallback((dateString: string) => {
    const date = dayjs(dateString);
    const today = dayjs().startOf('day');
    const diff = today.diff(date.startOf('day'), 'day');
    if (diff === 0) return 'Сегодня';
    if (diff === 1) return 'Вчера';
    return date.format('D MMMM');
  }, []);

  const handlePinMessage = useCallback(async (messageId: number) => {
    if (!selectedChat?.id) return;
    try {
      const result = await chatApi.pinMessage(selectedChat.id, messageId);
      setSelectedChat((prev) => prev ? {
        ...prev,
        messages: prev.messages.map((message) => message.id === messageId ? { ...message, is_pinned: result.is_pinned } : message),
      } : prev);
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Не удалось изменить закрепление');
    }
  }, [selectedChat?.id]);

  const showChatListLoading = loading && safeChatList.length === 0;

  useEffect(() => {
    hasCachedChatsRef.current = safeChatList.length > 0;
  }, [safeChatList.length]);

  const supportAvatarSrc = '/assets/icons/support.png';

  const isSupportChatSelected = supportCenterSelected;

  const hasActiveOffersInSelectedChat = useMemo(() => {
    const messages = selectedChat?.messages;
    if (!Array.isArray(messages) || messages.length === 0) return false;
    const now = Date.now();
    const twoDaysMs = 2 * 24 * 60 * 60 * 1000;
    return messages.some((m) => {
      if (m?.message_type !== 'offer') return false;
      const status = (m.offer_data?.status ?? 'new') as unknown;
      if (status !== 'new') return false;
      const createdAt = Date.parse(m.created_at);
      if (!Number.isFinite(createdAt)) return true;
      return createdAt + twoDaysMs > now;
    });
  }, [selectedChat?.messages]);

    const handleDeleteSelectedChat = useCallback(() => {
    if (!selectedChat) return;
    Modal.confirm({
      className: styles.deleteChatConfirmModal,
      title: 'Удалить чат?',
      icon: <ExclamationCircleOutlined />,
      content: hasActiveOffersInSelectedChat
        ? 'В этом чате есть активные индивидуальные предложения. Сначала дождитесь окончания действия предложения или отклоните/примите его.'
        : 'Чат будет удалён только для вас. У другого участника он останется, если он не удалит его у себя.',
      okText: 'Удалить',
      cancelText: 'Отмена',
      okButtonProps: { danger: true, disabled: hasActiveOffersInSelectedChat, loading: deletingChat },
      onOk: async () => {
        setDeletingChat(true);
        try {
          await chatApi.deleteChat(selectedChat.id);
          setSelectedChat(null);
          await loadChats();
          antMessage.success('Чат удалён только для вас');
        } catch (error: unknown) {
          antMessage.error(getErrorDetail(error) || 'Не удалось удалить чат');
        } finally {
          setDeletingChat(false);
        }
      },
    });
  }, [deletingChat, hasActiveOffersInSelectedChat, loadChats, selectedChat]);

    const handleTogglePin = useCallback(async (chatId: number) => {
    try {
      // Сначала обновляем состояние локально для мгновенного отклика
      setChatList((prev) =>
        prev.map((chat) =>
          chat.id === chatId
            ? { ...chat, is_pinned: !chat.is_pinned }
            : chat
        )
      );
      
      // Затем отправляем запрос на сервер
      await chatApi.togglePin(chatId);
      // Перезагружаем список для синхронизации с сервером (silent mode)
      await loadChats(true);
    } catch (error) {
      logger.error('Ошибка закрепления чата:', error);
      // Откатываем изменение при ошибке
      setChatList((prev) =>
        prev.map((chat) =>
          chat.id === chatId
            ? { ...chat, is_pinned: !chat.is_pinned }
            : chat
        )
      );
    }
  }, [loadChats]);

    const handleMarkAsUnread = useCallback(async (chatId: number) => {
      try {
        // Сначала получаем текущее состояние чата из локального состояния
        const currentChat = chatList.find(c => c.id === chatId);
        const currentUnread = currentChat?.unread_count ?? 0;
        const willMarkAsUnread = currentUnread === 0;
      
        // Обновляем состояние локально для мгновенного отклика
        setChatList((prev) =>
          prev.map((c) =>
            c.id === chatId
              ? { ...c, unread_count: willMarkAsUnread ? 1 : 0 }
              : c
          )
        );
      
        // Затем отправляем запрос на сервер
        if (currentUnread > 0) {
          // Помечаем как прочитанный
          await chatApi.markAsRead(chatId);
          antMessage.success('Чат помечен как прочитанный');
        } else {
          // Помечаем как непрочитанный
          await chatApi.markAsUnread(chatId);
          antMessage.success('Чат помечен как непрочитанный');
        }
        queryClient.invalidateQueries({ queryKey: ['unread-messages-count'] });
      
        // Перезагружаем список для синхронизации с сервером
        await loadChats(true);
      } catch (error) {
        logger.error('Ошибка изменения статуса прочтения:', error);
        antMessage.error('Не удалось изменить статус чата');
        // Откатываем изменение при ошибке
        setChatList((prev) =>
          prev.map((chat) =>
            chat.id === chatId
              ? { ...chat, unread_count: chat.unread_count > 0 ? 0 : 1 }
              : chat
          )
        );
      }
    }, [chatList, loadChats]);

  const openOverdueExtendModal = () => {
    setOverdueDeadlineValue(dayjs().add(1, 'day'));
    setOverdueExtendModalOpen(true);
  };

  const handleConfirmOverdueExtend = async () => {
    if (!effectiveOrderId) return;
    if (!overdueDeadlineValue) {
      antMessage.error('Выберите новый срок сдачи');
      return;
    }
    if (overdueDeadlineValue.valueOf() <= dayjs().valueOf()) {
      antMessage.error('Срок сдачи не может быть в прошлом');
      return;
    }

    setOverdueExtending(true);
    try {
      await ordersApi.extendDeadline(effectiveOrderId, overdueDeadlineValue.toISOString());
      setOverdueExtendModalOpen(false);
      await Promise.all([refreshOrder(), loadChats()]);
      antMessage.success('Срок сдачи продлён');
    } catch (error: unknown) {
      antMessage.error(getErrorDetail(error) || 'Не удалось продлить срок сдачи');
    } finally {
      setOverdueExtending(false);
    }
  };

  const handleCancelOverdueOrder = () => {
    if (!effectiveOrderId) return;
    Modal.confirm({
      title: 'Отменить заказ?',
      icon: <ExclamationCircleOutlined />,
      content: 'Эксперту заказ зачтётся как невыполненный.',
      okText: 'Отменить',
      okButtonProps: { danger: true, loading: overdueCancelling },
      cancelText: 'Назад',
      onOk: async () => {
        setOverdueCancelling(true);
        try {
          await ordersApi.cancelOverdue(effectiveOrderId);
          await Promise.all([refreshOrder(), loadChats()]);
          antMessage.success('Заказ отменён');
        } catch (error: unknown) {
          antMessage.error(getErrorDetail(error) || 'Не удалось отменить заказ');
        } finally {
          setOverdueCancelling(false);
        }
      },
    });
  };

const handleOverdueComplaint = async () => {
    if (!effectiveOrderId) return;
    onClose();
    navigate(`/support/claim-form?mode=arbitration&orderId=${effectiveOrderId}`);
  };

  const handleGoToOrder = useCallback(() => {
    if (!effectiveOrderId) return;
    const path = ROUTES.orders.detail.replace(':orderId', String(effectiveOrderId));
    const sourcePath = `${window.location.pathname}${window.location.search}`;

    onClose();

    window.setTimeout(() => {
      navigate(path, {
        state: {
          from: sourcePath,
          source: 'order-chat',
        },
      });
    }, 0);
  }, [effectiveOrderId, navigate, onClose]);

  const handleContactSupport = useCallback(async () => {
    setSupportCenterSelected(true);
    setSelectedChat(null);
  }, []);

  const handleBackToChatList = useCallback(() => {
    setSelectedChat(null);
    setSupportCenterSelected(false);
  }, []);

  const closedOrderStatuses = useMemo(() => new Set(['completed', 'cancelled', 'canceled', 'done']), []);

  const conversationGroups = useMemo(() => {
    const groups = new Map<number, {
      key: number;
      otherUser: ChatListItem['other_user'];
      chats: ChatListItem[];
      mainChat: ChatListItem | null;
      orderChats: ChatListItem[];
      representative: ChatListItem;
      unreadCount: number;
      lastMessage: ChatListItem['last_message'];
      lastMessageTime: string;
      isPinned: boolean;
    }>();

    for (const chat of safeChatList) {
      const key = Number(chat.other_user?.id ?? 0);
      if (!Number.isFinite(key) || key <= 0) continue;

      const existing = groups.get(key);
      if (existing) {
        existing.chats.push(chat);
        if ((chat.order_id ?? chat.order) && !existing.orderChats.some((item) => item.id === chat.id)) {
          existing.orderChats.push(chat);
        }
        if (!(chat.order_id ?? chat.order) && !existing.mainChat) {
          existing.mainChat = chat;
        }
        continue;
      }

      groups.set(key, {
        key,
        otherUser: chat.other_user,
        chats: [chat],
        mainChat: (chat.order_id ?? chat.order) ? null : chat,
        orderChats: (chat.order_id ?? chat.order) ? [chat] : [],
        representative: chat,
        unreadCount: 0,
        lastMessage: chat.last_message,
        lastMessageTime: chat.last_message_time,
        isPinned: Boolean(chat.is_pinned),
      });
    }

    return Array.from(groups.values())
      .map((group) => {
        const sortedChats = [...group.chats].sort((a, b) => {
          const aPinned = a.is_pinned ? 1 : 0;
          const bPinned = b.is_pinned ? 1 : 0;
          if (aPinned !== bPinned) return bPinned - aPinned;
          return new Date(b.last_message_time || 0).getTime() - new Date(a.last_message_time || 0).getTime();
        });
        const representative = sortedChats[0] || group.chats[0];
        const latestMessageChat = group.chats.filter(chat => chat.last_message).sort((a, b) =>
          new Date(b.last_message!.created_at).getTime() - new Date(a.last_message!.created_at).getTime()
        )[0];
        const mainChat = group.mainChat || sortedChats.find((chat) => !(chat.order_id ?? chat.order)) || null;
        const orderChats = [...group.orderChats].sort(
          (a, b) => new Date(b.last_message_time || 0).getTime() - new Date(a.last_message_time || 0).getTime()
        );
        return {
          ...group,
          id: mainChat?.id ?? representative?.id ?? group.key,
          representative,
          mainChat,
          orderChats,
          other_user: group.otherUser,
          unreadCount: group.chats.reduce((sum, chat) => sum + (chat.unread_count || 0), 0),
          unread_count: group.chats.reduce((sum, chat) => sum + (chat.unread_count || 0), 0),
          lastMessage: latestMessageChat?.last_message ?? null,
          last_message: latestMessageChat?.last_message ?? null,
          lastMessageTime: latestMessageChat?.last_message?.created_at ?? '',
          last_message_time: latestMessageChat?.last_message?.created_at ?? '',
          isPinned: group.chats.some((chat) => Boolean(chat.is_pinned)),
          is_pinned: group.chats.some((chat) => Boolean(chat.is_pinned)),
        };
      })
      .sort((a, b) => {
        const aPinned = a.isPinned ? 1 : 0;
        const bPinned = b.isPinned ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        return new Date(b.lastMessageTime || 0).getTime() - new Date(a.lastMessageTime || 0).getTime();
      });
  }, [safeChatList]);

  const selectedConversationUserId = useMemo(() => {
    const directId = Number(selectedChat?.other_user?.id ?? 0);
    if (Number.isFinite(directId) && directId > 0) return directId;
    const externalId = Number(selectedUserId ?? 0);
    return Number.isFinite(externalId) && externalId > 0 ? externalId : null;
  }, [selectedChat?.other_user?.id, selectedUserId]);

  const selectedConversationGroup = useMemo(() => {
    if (!selectedConversationUserId) return null;
    return conversationGroups.find((group) => group.key === selectedConversationUserId) ?? null;
  }, [conversationGroups, selectedConversationUserId]);

  const selectedConversationOrderChats = useMemo(() => {
    if (!selectedConversationGroup) return [];
    return selectedConversationGroup.orderChats.filter((chat) => {
      const orderId = toPositiveNumber(chat.order_id ?? chat.order);
      return Boolean(orderId);
    });
  }, [selectedConversationGroup, toPositiveNumber]);

  // History remains reachable after completion, cancellation and arbitration.
  const activeConversationOrderChats = selectedConversationOrderChats;

  const unreadByOrderId = useMemo(() => {
    const map = new Map<number, number>();
    if (!selectedConversationGroup) return map;
    selectedConversationGroup.chats.forEach((chat) => {
      const unread = chat.unread_count || 0;
      if (!unread) return;
      const directId = toPositiveNumber(chat.order_id ?? chat.order);
      if (directId) map.set(directId, (map.get(directId) || 0) + unread);
      (orderIdsByChatId[chat.id] || []).forEach((raw) => {
        const id = toPositiveNumber(raw);
        if (id) map.set(id, (map.get(id) || 0) + unread);
      });
    });
    return map;
  }, [selectedConversationGroup, orderIdsByChatId, toPositiveNumber]);

  const tabsOrderIds = useMemo(() => {
    if (!selectedConversationGroup) return [];

    const ids: number[] = [];
    const addOrderId = (raw: unknown, fallbackStatus?: string | null) => {
      const id = toPositiveNumber(raw);
      if (!id || ids.includes(id)) return;
      const knownStatus = orderStatusById[id] ?? fallbackStatus;
      // Closed orders are read-only history, not missing conversations.
      ids.push(id);
    };

    selectedConversationOrderChats.forEach((chat) => addOrderId(chat.order_id ?? chat.order, chat.order_status));

    selectedConversationGroup.chats.forEach((chat) => {
      addOrderId(chat.order_id ?? chat.order, chat.order_status);
      (orderIdsByChatId[chat.id] || []).forEach((id) => addOrderId(id, orderStatusById[id]));
    });

    const selectedPeerId = toPositiveNumber(selectedChat?.other_user?.id);
    if (selectedPeerId && selectedPeerId === selectedConversationGroup.key) {
      computedOrderIds.forEach((id) => addOrderId(id, orderStatusById[id]));
    }

    // Заказы с непрочитанным — в начало: иначе их ищут пролистыванием вкладок,
    // когда у одного автора много активных заказов.
    return [...ids].sort((a, b) => {
      const aUnread = unreadByOrderId.has(a) ? 1 : 0;
      const bUnread = unreadByOrderId.has(b) ? 1 : 0;
      return bUnread - aUnread;
    });
  }, [
    closedOrderStatuses,
    computedOrderIds,
    orderIdsByChatId,
    orderStatusById,
    selectedChat?.other_user?.id,
    selectedConversationGroup,
    selectedConversationOrderChats,
    toPositiveNumber,
    unreadByOrderId,
  ]);

  const primaryOrderChatId = useMemo(() => {
    const directMatch = activeConversationOrderChats.find(
      (chat) => toPositiveNumber(chat.order_id ?? chat.order) === effectiveOrderId
    );
    if (directMatch) return directMatch.id;
    return activeConversationOrderChats[0]?.id ?? null;
  }, [activeConversationOrderChats, effectiveOrderId, toPositiveNumber]);

  const primaryOrderId = useMemo(() => {
    if (!primaryOrderChatId) return null;
    const targetChat = activeConversationOrderChats.find((chat) => chat.id === primaryOrderChatId);
    return toPositiveNumber(targetChat?.order_id ?? targetChat?.order) ?? null;
  }, [activeConversationOrderChats, primaryOrderChatId, toPositiveNumber]);

  const hasMainChat = Boolean(selectedConversationGroup?.mainChat);

  const isMainChatLocked = false;

  const handleOpenMainConversation = useCallback(() => {
    if (!selectedConversationGroup?.key) return;
    setOrderPanelOpen(false);
    void loadOrCreateChatWithUser(selectedConversationGroup.key);
  }, [loadOrCreateChatWithUser, selectedConversationGroup?.key]);

  const handleOpenOrderConversation = useCallback((orderId: number) => {
    const existingChat = activeConversationOrderChats.find(
      (chat) => toPositiveNumber(chat.order_id ?? chat.order) === orderId
    );
    setOrderPanelOpen(true);
    if (existingChat) {
      void loadChatDetail(existingChat.id);
      return;
    }
    if (selectedConversationGroup?.key) {
      void loadOrCreateChatByOrderAndUser(orderId, selectedConversationGroup.key);
    }
  }, [
    loadChatDetail,
    loadOrCreateChatByOrderAndUser,
    activeConversationOrderChats,
    selectedConversationGroup?.key,
    toPositiveNumber,
  ]);

  const filteredChats = useMemo(() => conversationGroups.filter((chat) => {
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      const userName = chat.otherUser?.username?.toLowerCase() || '';
      const lastMessage = chat.lastMessage?.text?.toLowerCase() || '';
      return userName.includes(query) || lastMessage.includes(query);
    }
    return true;
  }), [conversationGroups, searchQuery]);

  useEffect(() => {
    if (!selectedChat?.order_id || activeConversationOrderChats.length > 0) return;
    const activeOrderStillOpen = activeConversationOrderChats.some(
      (c) => toPositiveNumber(c.order_id ?? c.order) === toPositiveNumber(selectedChat.order_id)
    );
    if (activeOrderStillOpen) return;
    void handleOpenMainConversation();
  }, [selectedChat?.order_id, activeConversationOrderChats, handleOpenMainConversation, toPositiveNumber]);

  useEffect(() => {
    if (!visible) return;
    const missingOrderIds = selectedConversationOrderChats
      .map((chat) => toPositiveNumber(chat.order_id ?? chat.order))
      .filter((id): id is number => Boolean(id) && !orderStatusById[id]);
    if (missingOrderIds.length === 0) return;

    let cancelled = false;
    Promise.all(
      missingOrderIds.map(async (id) => {
        try {
          const data = await ordersApi.getById(id);
          return { id, status: typeof (data as { status?: unknown } | undefined)?.status === 'string' ? String((data as { status?: unknown }).status) : undefined };
        } catch {
          return { id, status: undefined };
        }
      })
    ).then((results) => {
      if (cancelled) return;
      setOrderStatusById((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const result of results) {
          if (!result.status || next[result.id] === result.status) continue;
          next[result.id] = result.status;
          changed = true;
        }
        return changed ? next : prev;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [orderStatusById, selectedConversationOrderChats, toPositiveNumber, visible]);
  
  const groupedMessages = useMemo(() => {
    if (!selectedChat?.messages) return [];
    
    const result: (Message & { attached_files?: { name: string; url: string }[] })[] = [];
    let currentGroup: (Message & { attached_files?: { name: string; url: string }[] }) | null = null;

    selectedChat.messages.forEach((msg) => {
      const isSimpleMessage = !msg.message_type || msg.message_type === 'text';
      const hasFile = !!(msg.file_url && msg.file_name);
      
      if (isSimpleMessage && hasFile) {
        if (currentGroup && 
            currentGroup.sender_id === msg.sender_id && 
            currentGroup.is_mine === msg.is_mine &&
            (currentGroup.attached_files?.length || 0) < 5 &&
            (new Date(msg.created_at).getTime() - new Date(currentGroup.created_at).getTime() < 60000)
           ) {
          
          if (!currentGroup.attached_files) {
             currentGroup.attached_files = [];
             if (currentGroup.file_url && currentGroup.file_name) {
               currentGroup.attached_files.push({ name: currentGroup.file_name, url: currentGroup.file_url });
             }
          }
          currentGroup.attached_files.push({ name: msg.file_name!, url: msg.file_url! });
          
          if (msg.text) {
             currentGroup.text = currentGroup.text ? `${currentGroup.text}\n${msg.text}` : msg.text;
          }
          return;
        } else {
             if (currentGroup) result.push(currentGroup);
             currentGroup = { ...msg, attached_files: [{ name: msg.file_name!, url: msg.file_url! }] };
             return;
        }
      }
      
      if (currentGroup) {
         result.push(currentGroup);
         currentGroup = null;
      }
      result.push(msg);
    });
    
    if (currentGroup) {
      result.push(currentGroup);
    }
    
    return result;
  }, [selectedChat?.messages]);

  const displayMessages = useMemo(() => {
    const result: any[] = [];
    let previousDay = '';
    groupedMessages.forEach((message) => {
      const dayKey = dayjs(message.created_at).format('YYYY-MM-DD');
      if (dayKey !== previousDay) {
        result.push({ __dateDivider: true, id: `day-${dayKey}`, label: formatMessageDay(message.created_at) });
        previousDay = dayKey;
      }
      result.push(message);
    });
    return result;
  }, [formatMessageDay, groupedMessages]);

  const pinnedMessages = useMemo(
    () => groupedMessages.filter((message) => message.is_pinned && message.message_type !== 'system'),
    [groupedMessages],
  );

  const scrollToNextPinnedMessage = useCallback(() => {
    if (pinnedMessages.length === 0) return;
    const index = pinnedMessageIndexRef.current % pinnedMessages.length;
    const target = document.querySelector(`[data-chat-message-id="${pinnedMessages[index].id}"]`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target?.classList.add(styles.messagePinnedHighlight);
    window.setTimeout(() => target?.classList.remove(styles.messagePinnedHighlight), 1600);
    pinnedMessageIndexRef.current = (index + 1) % pinnedMessages.length;
  }, [pinnedMessages]);

  const isChatFrozen = Boolean(selectedChat?.is_frozen || order?.is_frozen);
  const hasActiveConversation = Boolean(selectedChat || isSupportChatSelected);
  const useStackedConversationLayout = isMobile || isTablet;
  const useCompactSidebar = false;
  const showSidebar = !isSupportChatSelected && (!useStackedConversationLayout || !hasActiveConversation);
  const showChatPanel = !useStackedConversationLayout || hasActiveConversation;
  const showTabletBackRail = !isSupportChatSelected && isTablet && hasActiveConversation;
  const modalWidth = isMobile ? '100%' : (isDesktop ? 'min(1840px, calc(100vw - 32px))' : 'calc(100vw - 32px)');
  const pageContainerStyle = renderAsPage
    ? {
        width: '100%',
        margin: '0 auto',
        height: (isMobile || isTablet) ? 'var(--chat-modal-vh, 100dvh)' : 'calc(100vh - 64px)',
        minHeight: 0,
        maxHeight: (isMobile || isTablet) ? 'var(--chat-modal-vh, 100dvh)' : 'calc(100vh - 64px)',
      }
    : undefined;

  const chatShell = (
    <ErrorBoundary>
      <div
        className={`${styles.chatModalContainer} ${isMobile ? styles.chatModalContainerMobile : ''}`}
        style={pageContainerStyle}
      >
        <div
          className={`${styles.chatSidebar} ${isMobile ? styles.chatSidebarMobile : isTablet ? styles.chatSidebarTablet : styles.chatSidebarDesktop} ${useCompactSidebar ? styles.chatSidebarCompact : ''} ${(isMobile || isTablet) && showSidebar ? styles.chatSidebarStackedFullscreen : ''} ${!showSidebar ? styles.chatSidebarHidden : ''}`}
        >
          
          <div className={`${styles.chatSearchHeader} ${isMobile ? styles.chatSearchHeaderMobile : ''}`}>
            <Input
              prefix={<SearchOutlined className={`${styles.chatSearchIcon} ${isMobile ? styles.chatSearchIconMobile : ''}`} />}
              placeholder={isMobile ? 'Поиск...' : 'Поиск пользователя'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={`${styles.chatSearchInput} ${isMobile ? styles.chatSearchInputMobile : ''}`}
              size={isMobile ? 'small' : 'middle'}
            />
            {isMobile && (
              <Button
                type="text"
                icon={<CloseOutlined />}
                onClick={onClose}
                className={styles.chatSearchCloseButton}
                aria-label="Закрыть список чатов"
              />
            )}
          </div>

          
          <div className={styles.chatList}>
            {showChatListLoading ? (
              <div className={styles.chatListLoading}>
                <Spin />
              </div>
            ) : filteredChats.length === 0 ? (
              <div className={`${styles.chatListEmpty} ${isMobile ? styles.chatListEmptyMobile : ''}`}>
                <MessageOutlined className={`${styles.chatListEmptyIcon} ${isMobile ? styles.chatListEmptyIconMobile : ''}`} />
                {searchQuery ? 'Ничего не найдено' : 'Нет чатов'}
              </div>
            ) : (
              filteredChats.map((chat) => {
                const menuChatId = chat.mainChat?.id ?? chat.representative.id;
                const isConversationSelected = selectedConversationUserId === chat.key;
                const menuItems: MenuProps['items'] = [
                  {
                    key: 'pin',
                    icon: chat.isPinned ? <PushpinFilled /> : <PushpinOutlined />,
                    label: chat.is_pinned ? 'Открепить' : 'Закрепить',
                    onClick: () => handleTogglePin(chat.id),
                  },
                  {
                    key: 'unread',
                    icon: chat.unread_count > 0 ? <EyeOutlined /> : <EyeInvisibleOutlined />,
                    label: chat.unread_count > 0 ? 'Пометить прочитанным' : 'Пометить непрочитанным',
                    onClick: () => handleMarkAsUnread(chat.id),
                  },
                ];

                const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
                  e.preventDefault();
                  e.stopPropagation();
                };
                const openConversation = () => {
                  setSupportCenterSelected(false);
                  const mainUnread = chat.mainChat?.unread_count || 0;
                  // Непрочитанное обычно лежит в чате конкретного заказа, а не
                  // в "Основном чате" — открываем его напрямую, без пролистывания.
                  const unreadOrderChat = mainUnread === 0
                    ? chat.orderChats.find((oc) => (oc.unread_count || 0) > 0)
                    : null;
                  if (unreadOrderChat) {
                    void loadChatDetail(unreadOrderChat.id);
                  } else if (chat.mainChat?.id) {
                    void loadChatDetail(chat.mainChat.id);
                  } else {
                    void loadOrCreateChatWithUser(chat.key);
                  }
                };

                return (
                  <Dropdown
                    key={chat.id}
                    menu={{ items: menuItems }}
                    trigger={['contextMenu']}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`Открыть чат с ${getDisplayUsername(chat.other_user || {})}`}
                      onClick={openConversation}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openConversation();
                        }
                      }}
                      onContextMenu={handleContextMenu}
                      className={`${styles.chatListItem} ${isMobile ? styles.chatListItemMobile : ''} ${useCompactSidebar ? styles.chatListItemCompact : ''} ${isConversationSelected ? styles.chatListItemSelected : ''} ${chat.unread_count > 0 ? styles.chatListItemUnread : ''} ${chat.is_pinned ? styles.chatListItemPinned : ''}`}
                      title={getDisplayUsername(chat.other_user || {})}
                    >
                      {chat.is_pinned && (
                        <PushpinFilled className={styles.chatListItemPinIcon} />
                      )}
                      <Badge
                        dot={chat.unread_count > 0}
                        offset={useCompactSidebar ? [-8, 38] : [-4, 30]}
                        className={`${styles.chatBadge} oko-unread-indicator ${useCompactSidebar ? styles.chatBadgeCompact : ''}`}
                      >
                        <Avatar
                          size={isMobile ? 36 : useCompactSidebar ? 46 : 40}
                          icon={<UserOutlined />}
                          src={getMediaUrl(chat.other_user?.avatar)}
                          className={`${styles.chatAvatar} ${useCompactSidebar ? styles.chatAvatarCompact : ''}`}
                        />
                      </Badge>
                      <div className={`${styles.chatListContent} ${isMobile ? styles.chatListContentMobile : ''} ${useCompactSidebar ? styles.chatListContentCompact : ''}`}>
                        <div className={styles.chatListHeaderRow}>
                          <Text
                            strong
                            ellipsis
                            className={`${styles.chatListName} ${isMobile ? styles.chatListNameMobile : ''} ${useCompactSidebar ? styles.chatListTextHidden : ''} ${chat.unread_count > 0 ? styles.chatListNameUnread : ''}`}
                          >
                            {getDisplayUsername(chat.other_user || {})}
                          </Text>
                          <Text type="secondary" className={`${styles.chatListTime} ${isMobile ? styles.chatListTimeMobile : ''} ${useCompactSidebar ? styles.chatListTextHidden : ''}`}>
                            {chat.last_message ? formatTimestamp(chat.last_message.created_at) : ''}
                          </Text>
                        </div>
                        <div className={`${styles.chatListMetaRow} ${useCompactSidebar ? styles.chatListMetaRowCompact : ''}`}>
                          <Text
                            ellipsis
                            className={`${styles.chatListPreview} ${isMobile ? styles.chatListPreviewMobile : styles.chatListPreviewDesktop} ${useCompactSidebar ? styles.chatListTextHidden : ''} ${chat.unread_count > 0 ? styles.chatListPreviewUnread : ''}`}
                          >
                            {chat.last_message?.text || 'Нет сообщений'}
                          </Text>
                          {chat.unread_count > 0 && !useCompactSidebar && (
                            <Badge
                              count={chat.unread_count}
                              className={`${styles.chatBadge} oko-unread-indicator`}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  </Dropdown>
                );
              })
            )}
          </div>
        </div>

        
        {showTabletBackRail && (
          <button
            type="button"
            className={styles.chatTabletBackRail}
            onClick={handleBackToChatList}
            aria-label="Открыть список чатов"
          >
            <ArrowLeftOutlined className={styles.chatTabletBackRailIcon} />
          </button>
        )}

        <div 
          key={selectedChat ? `chat-${selectedChat.id}` : (isSupportChatSelected ? 'support-center' : 'no-chat')}
          className={`${styles.chatPanel} ${!showChatPanel ? styles.chatPanelHidden : ''} ${showTabletBackRail ? styles.chatPanelTabletActive : ''}`}
        >
          
          <div
            className={`${styles.chatHeader} ${(selectedChat || isSupportChatSelected) ? styles.chatHeaderActive : styles.chatHeaderEmpty} ${
              (selectedChat || isSupportChatSelected)
                ? (isMobile ? styles.chatHeaderPaddingMobileActive : styles.chatHeaderPaddingDesktopActive)
                : (isMobile ? styles.chatHeaderPaddingMobileEmpty : styles.chatHeaderPaddingDesktopEmpty)
            }`}
          >
            {selectedChat || isSupportChatSelected ? (
              <>
                <div className={styles.chatHeaderMain}>
                  {isMobile && (
                    <Button
                      type="text"
                      icon={<ArrowLeftOutlined />}
                      onClick={handleBackToChatList}
                      size="small"
                    />
                  )}
                  <Avatar
                    size={isMobile ? 32 : 36}
                    icon={isSupportChatSelected ? <CustomerServiceOutlined /> : <UserOutlined />}
                    src={isSupportChatSelected ? supportAvatarSrc : getMediaUrl(selectedChat?.other_user?.avatar)}
                    className={isSupportChatSelected ? 'support-avatar' : styles.chatHeaderAvatar}
                    style={!isSupportChatSelected ? { cursor: 'pointer' } : undefined}
                    onClick={() => {
                      if (!isSupportChatSelected && selectedChat?.other_user?.username) {
                        onClose();
                        const role = selectedChat.other_user.role || 'user';
                        const profilePath = role === 'expert' 
                          ? `/expert/${selectedChat.other_user.username}`
                          : `/user/${selectedChat.other_user.username}`;
                        navigate(profilePath);
                      }
                    }}
                  />
                  <div className={styles.chatHeaderTextBlock}>
                    <Text 
                      className={`${styles.chatHeaderTitle} ${isMobile ? styles.chatHeaderTitleMobile : ''}`}
                      ellipsis
                      style={!isSupportChatSelected ? { cursor: 'pointer' } : undefined}
                      onClick={() => {
                        if (!isSupportChatSelected && selectedChat?.other_user?.username) {
                          onClose();
                          const role = selectedChat.other_user.role || 'user';
                          const profilePath = role === 'expert' 
                            ? `/expert/${selectedChat.other_user.username}`
                            : `/user/${selectedChat.other_user.username}`;
                          navigate(profilePath);
                        }
                      }}
                    >
                      {isSupportChatSelected ? 'Центр обращений' : getDisplayUsername(selectedChat?.other_user || {})}
                    </Text>
                    {!isSupportChatSelected ? (
                      effectiveOrderId && !isClosedOrder ? (
                        <Text ellipsis className={`${styles.chatHeaderSubtitle} ${isMobile ? styles.chatHeaderSubtitleMobile : ''}`}>
                          {headerOrder.title || order?.title || `Заказ #${effectiveOrderId}`}
                        </Text>
                      ) : headerContextTitle ? (
                        <Text ellipsis className={`${styles.chatHeaderTitle} ${isMobile ? styles.chatHeaderTitleMobile : ''}`}>
                          {headerContextTitle}
                        </Text>
                      ) : (
                        <Text ellipsis className={`${styles.chatHeaderSubtitle} ${isMobile ? styles.chatHeaderSubtitleMobile : ''}`}>
                          Без заказа
                        </Text>
                      )
                    ) : null}
                  </div>
                </div>
                <input
                  ref={workOfferFileInputRef}
                  type="file"
                  className={styles.hiddenInput}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleOfferWorkUpload(f);
                  }}
                />
                <div className={styles.chatHeaderActions}>
                  {canUseExpertOfferButtons && !isSupportChatSelected && !headerContextTitle && !isChatInitiator ? (
                    <Button
                      type="primary"
                      size={isMobile ? 'small' : 'middle'}
                      icon={<FileTextOutlined />}
                      className={`${styles.buttonSuccess} ${isMobile ? styles.chatHeaderActionButtonMobile : styles.chatHeaderActionButton}`}
                      onClick={() => setOfferModalOpen(true)}
                      title="Индивидуальное предложение"
                      aria-label="Индивидуальное предложение"
                    >
                      {isMobile ? null : 'Индивидуальное предложение'}
                    </Button>
                  ) : null}
                  <input
                    ref={workOfferFileInputRef}
                    type="file"
                    className={styles.hiddenInput}
                  />
                  {canUseExpertOfferButtons && !isSupportChatSelected && headerContextTitle ? (
                    <Button
                      type="primary"
                      size={isMobile ? 'small' : 'middle'}
                      icon={uploadableWorkOffer ? <UploadOutlined /> : <FileTextOutlined />}
                      loading={workOfferUploading}
                      onClick={() => {
                        if (uploadableWorkOffer) {
                          workOfferFileInputRef.current?.click();
                        } else {
                          setWorkOfferModalOpen(true);
                        }
                      }}
                      className={`${styles.buttonSuccess} ${isMobile ? styles.chatHeaderActionButtonMobile : styles.chatHeaderActionButton}`}
                      title={uploadableWorkOffer ? 'Отправить работу' : 'Предложить работу'}
                      aria-label={uploadableWorkOffer ? 'Отправить работу' : 'Предложить работу'}
                    >
                      {isMobile
                        ? (uploadableWorkOffer ? 'Работа' : 'Работа')
                        : (uploadableWorkOffer ? 'Отправить работу' : 'Предложить работу')}
                    </Button>
                  ) : null}
                  {selectedChat && !isSupportChatSelected && (
                    <Dropdown
                      key={`dropdown-${selectedChat.id}`}
                      trigger={['click']}
                      overlayStyle={{ zIndex: 2101 }}
                      menu={{
                        items: [
                          {
                            key: 'delete',
                            label: 'Удалить чат',
                            danger: true,
                            disabled: deletingChat || hasActiveOffersInSelectedChat,
                          },
                        ],
                        onClick: ({ key }) => {
                          if (key === 'delete') handleDeleteSelectedChat();
                        },
                      }}
                    >
                      <Button
                        type="text"
                        icon={<MoreOutlined />}
                        className={styles.chatMenuButton}
                      />
                    </Dropdown>
                  )}
                  {isMobile && (
                    <Button
                      type="text"
                      icon={<CloseOutlined />}
                      onClick={onClose}
                      className={styles.chatCloseButton}
                      aria-label="Закрыть чат"
                    />
                  )}
                  {isSupportChatSelected ? (
                    <Button
                      key={`support-claim-${selectedChat?.id || 'none'}`}
                      type="text"
                      danger
                      icon={<ExclamationCircleOutlined />}
                      size={isMobile ? 'middle' : 'large'}
                      onClick={() => {
                        onClose();
                        navigate('/support/claim-form?mode=support');
                      }}
                      className={`${styles.chatClaimButton} ${isMobile ? styles.chatClaimButtonMobile : ''}`}
                      title="Подать претензию"
                    />
                  ) : null}
                </div>
              </>
            ) : (
              <Space>
                <Text className={`${styles.chatHeaderEmptyText} ${isMobile ? styles.chatHeaderEmptyTextMobile : ''}`}>
                  Выберите чат
                </Text>
              </Space>
            )}
          </div>

          {selectedConversationGroup && (tabsOrderIds.length > 0 || hasMainChat) && !isSupportChatSelected ? (
            <>
              <input
                ref={workFileInputRef}
                type="file"
                multiple
                className={styles.hiddenInput}
                onChange={(e) => {
                  const selectedFiles = Array.from(e.target.files || []);
                  if (selectedFiles.length > 0) handleUploadWork(selectedFiles);
                }}
              />
              <div className={`${styles.orderTabsHeader} ${isMobile ? styles.orderTabsHeaderMobile : ''}`}>
                <Tabs
                  size="small"
                  activeKey={effectiveOrderId && !isClosedOrder ? String(effectiveOrderId) : 'main'}
                  onChange={(key) => {
                    if (key === 'main') {
                      handleOpenMainConversation();
                      return;
                    }
                    const next = Number(key);
                    if (Number.isFinite(next) && next > 0) {
                      void handleOpenOrderConversation(next);
                    }
                  }}
                  className={styles.orderTabs}
                  items={[
                    {
                      key: 'main',
                      label: (selectedConversationGroup?.mainChat?.unread_count || 0) > 0
                        ? <Badge dot className="oko-unread-indicator">Основной чат</Badge>
                        : 'Основной чат',
                    },
                    ...tabsOrderIds.map((id) => {
                      const unread = unreadByOrderId.get(id) || 0;
                      const text = `Заказ #${id}`;
                      return {
                        key: String(id),
                        label: unread > 0
                          ? <Badge dot className="oko-unread-indicator">{text}</Badge>
                          : text,
                      };
                    }),
                  ]}
                />
              </div>
              
              {effectiveOrderId && !isClosedOrder && (
                <div className={styles.orderSummaryContainer}>
                  {orderLoading ? (
                    <div className={styles.orderLoading}>
                      <Spin size="small" />
                    </div>
                  ) : order ? (
                    <>
                      {/* Compact Header (Always Visible) */}
                      <div 
                        className={`${styles.orderSummaryHeader} ${orderPanelOpen ? styles.orderSummaryHeaderOpen : ''}`} 
                        onClick={() => setOrderPanelOpen(!orderPanelOpen)}
                      >
                        <div className={styles.orderSummaryLeft}>
                          <div className={styles.orderSummaryId}>#{order.id}</div>
                          <div className={`${styles.orderSummaryStatus} ${({'new': styles.statusNew, 'auction': styles.statusAuction, 'in_progress': styles.statusInProgress, 'review': styles.statusReview, 'revision': styles.statusRevision, 'completed': styles.statusCompleted, 'canceled': styles.statusCanceled} as Record<string, string>)[order.status] || ''}`}>
                            {formatOrderStatus(order.status)}
                          </div>
                        </div>
                        
                        <div className={styles.orderSummaryCenter} />

                        <div className={styles.orderSummaryRight}>
                          <ClockCircleOutlined className={remainingLabel === 'Срок истёк' ? styles.iconDanger : styles.iconWarning} /> 
                          <span className={styles.orderTimerText}>
                            {remainingLabel}
                          </span>
                          <div className={styles.orderToggleIcon}>
                            {orderPanelOpen ? <UpOutlined /> : <DownOutlined />}
                          </div>
                        </div>
                      </div>

                      {/* Expanded Details */}
                      {orderPanelOpen && (
                        <div className={styles.orderSummaryDetails}>
                          <div className={styles.orderGrid}>
                            <div className={styles.orderGridItem}>
                              <div className={styles.gridIcon}><BookOutlined /></div>
                              <div>
                                <div className={styles.gridLabel}>Предмет</div>
                                <div className={styles.gridValue}>{order.subject?.name || order.custom_subject || '—'}</div>
                              </div>
                            </div>
                            <div className={styles.orderGridItem}>
                              <div className={styles.gridIcon}><FileTextOutlined /></div>
                              <div>
                                <div className={styles.gridLabel}>Тип работы</div>
                                <div className={styles.gridValue}>{order.work_type?.name || order.custom_work_type || '—'}</div>
                              </div>
                            </div>
                            <div className={styles.orderGridItem}>
                              <div className={styles.gridIcon}><ClockCircleOutlined /></div>
                              <div>
                                <div className={styles.gridLabel}>Срок сдачи</div>
                                <div className={styles.gridValue}>
                                  {order.deadline ? new Date(order.deadline).toLocaleDateString('ru-RU') : 'не указан'}
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className={styles.orderActionsBar}>
                             <div className={styles.primaryActionsRow}>
                              <Button 
                                onClick={handleGoToOrder}
                                className={styles.goToOrderButton}
                              >
                                Перейти в заказ
                              </Button>
                              {canUploadWorkAction && (
                                <Button
                                  type="primary"
                                  icon={<UploadOutlined />}
                                  loading={workUploading}
                                  disabled={isDeadlineExpired(order?.deadline)}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    workFileInputRef.current?.click();
                                  }}
                                  className={styles.actionButtonPrimary}
                                >
                                  Выгрузить работу
                                </Button>
                              )}
                             </div>
                             
                             {canOverdueClientActions && (canExtendOverdueOrder || canCancelOverdueOrder) && (
                                <div className={styles.secondaryActions}>
                                  <Button
                                    size="small"
                                    disabled={overdueCancelling || !canExtendOverdueOrder}
                                    loading={overdueExtending}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openOverdueExtendModal();
                                    }}
                                  >
                                    Продлить срок сдачи
                                  </Button>
                                  <Button
                                    danger
                                    size="small"
                                    disabled={overdueExtending || !canCancelOverdueOrder}
                                    loading={overdueCancelling}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleCancelOverdueOrder();
                                    }}
                                  >
                                    Отменить
                                  </Button>
                                  <Button
                                    size="small"
                                    disabled={overdueExtending || overdueCancelling}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOverdueComplaint();
                                    }}
                                    icon={<ExclamationCircleOutlined />}
                                  >
                                    Жалоба
                                  </Button>
                                </div>
                             )}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className={styles.orderError}>Не удалось загрузить данные</div>
                  )}
                </div>
              )}
            </>
          ) : null}

          
          <div
            ref={messagesScrollRef}
            className={`${styles.chatMessages} ${isMobile ? styles.chatMessagesMobile : ''} ${isDragOverChat ? styles.chatMessagesDragOver : ''}`}
            onDragEnter={handleChatDragEnter}
            onDragOver={handleChatDragOver}
            onDragLeave={handleChatDragLeave}
            onDrop={handleChatDrop}
          >
            {isSupportChatSelected ? (
              <div className={`${styles.chatMessagesContent} ${isMobile ? styles.chatMessagesContentMobile : ''}`}>
                <SupportCenterPanel
                  active={visible && isSupportChatSelected}
                  compact
                  onNavigateToForm={(mode) => {
                    onClose();
                    navigate(`/support/claim-form?mode=${mode}`);
                  }}
                />
              </div>
            ) : selectedChat ? (
              <div className={`${styles.chatMessagesContent} ${isMobile ? styles.chatMessagesContentMobile : ''}`}>
                {isChatFrozen ? (
                  <div className={styles.chatFrozenNotice}>
                    <Text className={styles.chatFrozenTitle}>Переписка временно недоступна</Text>
                    <Text className={styles.chatFrozenReason}>Обнаружен обмен контактами</Text>
                    <Button size="small" onClick={handleContactSupport} className={styles.chatFrozenSupportButton}>
                      Написать в поддержку
                    </Button>
                  </div>
                ) : (
                  <>
                    {effectiveOrderId && orderIntroByChatId[selectedChat.id] ? (
                      <div className={styles.chatIntroWrapper}>
                        <div
                          className={`${styles.chatIntroBubble} ${isMobile ? styles.chatIntroBubbleMobile : ''}`}
                        >
                          {orderIntroByChatId[selectedChat.id]}
                        </div>
                      </div>
                    ) : null}
                    {pinnedMessages.length > 0 && (
                      <button type="button" className={styles.pinnedMessagesButton} onClick={scrollToNextPinnedMessage}>
                        <PushpinFilled /> <span>Закреплено: {pinnedMessages.length}</span>
                      </button>
                    )}
                    {displayMessages.map((msg: any, idx: number) => {
                  if (msg.__dateDivider) {
                    return <div key={msg.id} className={styles.messageDateDivider}><span>{msg.label}</span></div>;
                  }
                  const isOffer = msg.message_type === 'offer' && !!msg.offer_data;
                  const isWorkOffer = msg.message_type === 'work_offer' && !!msg.offer_data;
                  const workDeliveryFiles = Array.isArray(msg.offer_data?.files) ? msg.offer_data.files : [];
                  const isWorkDelivery = msg.message_type === 'work_delivery' && (!!msg.file_url || workDeliveryFiles.length > 0);
                  const isSystemMessage = msg.message_type === 'system';
                  const revisionSystemPrefix = 'Клиент вернул работу на доработку';
                  const structuredRevisionComment = String(msg.offer_data?.revision_comment || '').trim();
                  const isRevisionSystemMessage = isSystemMessage && (
                    !!structuredRevisionComment ||
                    String(msg.text || '').startsWith(revisionSystemPrefix)
                  );
                  const revisionCommentText = isRevisionSystemMessage
                    ? (() => {
                        if (structuredRevisionComment) return structuredRevisionComment;
                        const rawText = String(msg.text || '').replace(/\r\n/g, '\n').trim();
                        const explicitCommentMatch = rawText.match(/Комментарий:\s*([\s\S]*)$/);
                        if (explicitCommentMatch?.[1]) return explicitCommentMatch[1].trim();
                        const withoutPrefix = rawText.replace(revisionSystemPrefix, '').replace(/^[:\s\n-]+/, '').trim();
                        return withoutPrefix;
                      })()
                    : '';
                  const showWorkActions =
                    isWorkDelivery &&
                    (canApproveWork || canRequestRevisionWork) &&
                    !!effectiveOrderId &&
                    order?.status === 'review' &&
                    !msg.is_mine &&
                    (!!msg.file_url || workDeliveryFiles.length > 0);
                  const isCardMessage = isOffer || isWorkOffer || isWorkDelivery || showWorkActions;
                  const offerExpired = isOffer
                    ? new Date(msg.created_at).getTime() + 2 * 24 * 60 * 60 * 1000 < Date.now()
                    : false;
                  const offerStatus = isOffer ? (msg.offer_data?.status || 'new') : 'new';
                  const offerDescription = getVisibleOfferDescription(msg.offer_data?.description);
                  const showOfferActions = isOffer && !msg.is_mine && offerStatus === 'new' && !offerExpired;
                  const workOfferStatus = isWorkOffer ? ((msg.offer_data as WorkOfferData | null)?.status || 'new') : 'new';
                  const workOfferDescription = getVisibleOfferDescription((msg.offer_data as WorkOfferData | null)?.description);
const workDeliveryStatus = isWorkOffer
                      ? ((msg.offer_data as WorkOfferData | null)?.delivery_status || 'pending')
                      : (isWorkDelivery ? (msg.offer_data?.delivery_status || 'delivered') : 'pending');
                    const showWorkOfferActions =
                      isWorkOffer && !msg.is_mine && isOrderClient && workOfferStatus === 'new';
                    const showWorkDeliveryActions =
                      isWorkDelivery &&
                      !msg.is_mine &&
                      isOrderClient &&
                      workDeliveryStatus !== 'accepted' &&
                      workDeliveryStatus !== 'rejected';
                  const showExpertUploadForWorkOffer =
                    isWorkOffer &&
                    msg.is_mine &&
                    isOrderExpert &&
                    workOfferStatus === 'accepted' &&
                    workDeliveryStatus === 'awaiting_upload';
                  
                  // System message styling
                  if (isSystemMessage || isRevisionSystemMessage) {
                    if (isRevisionSystemMessage) {
                      const revisionRowClass = `${styles.messageRow} ${msg.is_mine ? styles.messageRowMine : styles.messageRowOther}`;
                      // Карточкам цветной пузырь не наносится (см. messageBubbleClass
                      // ниже): из-за него у доработки получалась фиолетовая рамка со
                      // скруглением, отличным от самой карточки.
                      const revisionBubbleClass = `${styles.messageBubble} ${styles.messageBubbleCard}`;
                      return (
                        <div
                          key={msg.id}
                          className={revisionRowClass}
                        >
                          <div className={revisionBubbleClass}>
                            <Card
                              size="small"
                              className={`${styles.messageCard} ${isMobile ? styles.messageCardMobile : styles.messageCardDesktop} ${styles.offerCard}`}
                            >
                              <div className={styles.offerCardHeader}>
                                <div className={styles.offerCardHeaderIcon}>
                                  <ExclamationCircleOutlined />
                                </div>
                                <div className={styles.offerCardTitle}>Доработка по заказу</div>
                              </div>
                              <div className={styles.offerCardBody}>
                                <div className={styles.offerDescription}>
                                  {revisionCommentText || 'Комментарий не указан'}
                                </div>
                                <div className={styles.messageCardTime}>
                                  <Text type="secondary" className={styles.messageCardTimeText}>
                                    {formatMessageTime(msg.created_at)}
                                  </Text>
                                </div>
                              </div>
                            </Card>
                          </div>
                        </div>
                      );
                    }
                    const systemText = String(msg.text || '');
                    const systemTextLower = systemText.toLowerCase();
                    const isDangerSystemEvent = /наруш|контакт|заморож|нельзя|блок|violation|blocked/.test(systemTextLower);
                    const isSuccessSystemEvent = /принят|разморож|заверш|оплачен|назнач|accepted|completed|paid/.test(systemTextLower);
                    const SystemEventIcon = isDangerSystemEvent
                      ? ExclamationCircleOutlined
                      : isSuccessSystemEvent
                        ? CheckCircleOutlined
                        : FileDoneOutlined;
                    return (
                      <div
                        key={msg.id}
                        className={styles.messageRowSystem}
                      >
                        <div className={styles.messageBubbleSystem}>
                          <div className={`${styles.messageSystemCard} ${styles.messageSystemCardEvent} ${isDangerSystemEvent ? styles.messageSystemCardDanger : isSuccessSystemEvent ? styles.messageSystemCardSuccess : styles.messageSystemCardInfo}`}>
                            <SystemEventIcon className={styles.messageSystemIcon} />
                            <Text className={`${styles.messageSystemText} ${isMobile ? styles.messageSystemTextMobile : ''}`}>
                              {systemText}
                            </Text>
                            <div className={styles.messageSystemTime}>
                              Событие заказа • {formatMessageTime(msg.created_at)}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }
                  
                  const messageRowClass = `${styles.messageRow} ${msg.is_mine ? styles.messageRowMine : styles.messageRowOther}`;
                  const messageBubbleClass = `${styles.messageBubble} ${
                    isCardMessage ? styles.messageBubbleCard : styles.messageBubbleRegular
                  } ${
                    isCardMessage
                      ? (isMobile ? styles.messageBubbleCardMobile : styles.messageBubbleCardDesktop)
                      : (isMobile ? styles.messageBubbleRegularMobile : styles.messageBubbleRegularDesktop)
                  } ${
                    !isCardMessage ? (msg.is_mine ? styles.messageBubbleMine : styles.messageBubbleOther) : ''
                  }`;
                  const messageCardClass = `${styles.messageCard} ${isMobile ? styles.messageCardMobile : styles.messageCardDesktop}`;

                  return (
                    <div
                      key={msg.id}
                      data-chat-message-id={msg.id}
                      className={`${messageRowClass} ${msg.is_pinned ? styles.messageRowPinned : ''}`}
                    >
                      <div className={messageBubbleClass}>
                        <div className={styles.messagePinControls}>
                          {msg.is_pinned && <span className={styles.messagePinnedBadge}><PushpinFilled /> Закреплено</span>}
                          <Button
                            type="text"
                            size="small"
                            icon={msg.is_pinned ? <PushpinFilled /> : <PushpinOutlined />}
                            aria-label={msg.is_pinned ? 'Открепить сообщение' : 'Закрепить сообщение'}
                            onClick={() => void handlePinMessage(msg.id)}
                            className={styles.messagePinButton}
                          />
                        </div>
                        {isWorkDelivery ? (
                          <Card size="small" className={messageCardClass}>
                            <div className={styles.messageCardTitle}>Готовая работа</div>
                            <div className={styles.messageCardSection}>
                              <Text type="secondary">Файлы</Text>
                              <div className={styles.attachedFilesGrid}>
                                {(workDeliveryFiles.length > 0
                                  ? workDeliveryFiles
                                  : [{ name: msg.file_name || 'Скачать файл', url: msg.file_url }])
                                  .filter((file: any) => !!file?.url)
                                  .map((file: any, fileIdx: number) => (
                                    <a
                                      key={`${msg.id}-work-file-${fileIdx}`}
                                      href={file.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={`${styles.messageFileBlock} ${!msg.is_mine ? styles.messageFileBlockOther : ''}`}
                                      title={file.name}
                                    >
                                      <div className={`${styles.messageFileIconBox} ${!msg.is_mine ? styles.messageFileIconBoxOther : ''}`}>
                                        {getFileIconByName(file.name)}
                                      </div>
                                      <div className={`${styles.messageFileName} ${msg.is_mine ? styles.messageFileNameMine : styles.messageFileNameOther}`}>
                                        {truncateFileName(file.name || 'Скачать файл')}
                                      </div>
                                    </a>
                                  ))}
                              </div>
                            </div>
                            <div className={styles.messageCardInfo}>
                              {msg.is_mine
                                ? 'Вы отправили работу на проверку'
                                : 'Эксперт отправил работу на проверку'}
                            </div>
                            {showWorkDeliveryActions ? (
                              <div className={styles.messageCardActions}>
                                <Button
                                  type="primary"
                                  className={styles.buttonSuccess}
                                  onClick={() => handleAcceptWorkDelivery(msg.id)}
                                  block
                                >
                                  Принять
                                </Button>
                                <Button
                                  danger
                                  onClick={() => handleRejectWorkDelivery(msg.id)}
                                  block
                                >
                                  Отказаться
                                </Button>
                              </div>
                            ) : showWorkActions ? (
                              <div className={styles.messageCardActions}>
                                <Button
                                  type="primary"
                                  className={styles.buttonSuccess}
                                  onClick={handleGoToOrder}
                                  block
                                >
                                  Перейти в заказ
                                </Button>
                              </div>
                            ) : null}
                            <div className={styles.messageCardTime}>
                              <Text type="secondary" className={styles.messageCardTimeText}>
                                {formatMessageTime(msg.created_at)}
                              </Text>
                            </div>
                          </Card>
                        ) : showWorkActions ? (
                          <Card size="small" className={messageCardClass}>
                            <div className={styles.messageCardTitle}>Работа по заказу</div>
                            <div className={styles.messageCardSection}>
                              <Text type="secondary">Файл</Text>
                              <div className={styles.messageCardSectionTop}>
                                <a
                                  href={msg.file_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`${styles.messageCardLink} ${isMobile ? styles.messageCardLinkMobile : ''}`}
                                >
                                  📎 {msg.file_name || 'Скачать файл'}
                                </a>
                              </div>
                            </div>
                            <div className={styles.messageCardInfo}>
                              Работа отправлена, ожидает решения заказчика
                            </div>
                            <div className={styles.messageCardActions}>
                              <Button
                                type="primary"
                                className={styles.buttonSuccess}
                                  onClick={handleGoToOrder}
                                block
                              >
                                Перейти в заказ
                              </Button>
                            </div>
                            <div className={styles.messageCardTime}>
                              <Text type="secondary" className={styles.messageCardTimeText}>
                                {formatMessageTime(msg.created_at)}
                              </Text>
                            </div>
                          </Card>
                        ) : isOffer ? (
                          <Card size="small" className={`${messageCardClass} ${styles.offerCard}`}>
                            <div className={styles.offerCardHeader}>
                              <div className={styles.offerCardHeaderIcon}><FileTextOutlined /></div>
                              <div className={styles.offerCardTitle}>Индивидуальное предложение</div>
                            </div>
                            
                            <div className={styles.offerCardBody}>
                              <div className={styles.offerGrid}>
                                <div className={styles.offerGridItem}>
                                  <div className={styles.offerGridIcon}><BookOutlined /></div>
                                  <div>
                                    <div className={styles.offerLabel}>Предмет</div>
                                    <div className={styles.offerValue}>{msg.offer_data?.subject}</div>
                                  </div>
                                </div>
                                <div className={styles.offerGridItem}>
                                  <div className={styles.offerGridIcon}><FileTextOutlined /></div>
                                  <div>
                                    <div className={styles.offerLabel}>Тип работы</div>
                                    <div className={styles.offerValue}>{msg.offer_data?.work_type}</div>
                                  </div>
                                </div>
                                <div className={styles.offerGridItem}>
                                  <div className={styles.offerGridIcon}><ClockCircleOutlined /></div>
                                  <div>
                                    <div className={styles.offerLabel}>Срок выполнения</div>
                                    <div className={styles.offerValue}>
                                      {msg.offer_data?.deadline ? new Date(msg.offer_data.deadline).toLocaleDateString('ru-RU') : 'Не указан'}
                                    </div>
                                  </div>
                                </div>
                                <div className={styles.offerGridItem}>
                                  <div className={`${styles.offerGridIcon} ${styles.offerGridIconGreen}`}><DollarOutlined /></div>
                                  <div>
                                    <div className={styles.offerLabel}>Стоимость</div>
                                    <div className={styles.offerValue}>
                                      {offerCostText(msg.offer_data, currentUserRole === 'expert')} ₽
                                    </div>
                                  </div>
                                </div>
                                <div className={styles.offerGridItem}>
                                  <div className={styles.offerGridIcon}><PercentageOutlined /></div>
                                  <div>
                                    <div className={styles.offerLabel}>Предоплата</div>
                                    <div className={styles.offerValue}>
                                      {Number(msg.offer_data?.prepayment_percent ?? 0)}%
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {offerDescription ? (
                                <div className={styles.offerDescription}>
                                  {offerDescription}
                                </div>
                              ) : null}

                              {offerStatus === 'accepted' ? (
                                <div className={`${styles.messageStatusSuccess} ${styles.messageCardActionsTop}`}>
                                  <CheckCircleOutlined /> Предложение принято
                                </div>
                              ) : offerStatus === 'rejected' ? (
                                <div className={`${styles.messageStatusDanger} ${styles.messageCardActionsTop}`}>
                                  <CloseCircleOutlined /> Предложение отклонено
                                </div>
                              ) : offerStatus === 'cancelled' ? (
                                <div className={`${styles.messageStatusMuted} ${styles.messageCardActionsTop}`}>
                                  <StopOutlined /> Предложение отменено
                                </div>
                              ) : offerExpired ? (
                                <div className={`${styles.messageStatusMuted} ${styles.messageCardActionsTop}`}>Срок предложения истек</div>
                              ) : showOfferActions ? (
                                <div className={`${styles.messageCardActions} ${styles.messageCardActionsTop}`}>
                                  <Button
                                    type="primary"
                                    className={styles.buttonSuccess}
                                    onClick={() => handleAcceptOffer(msg.id)}
                                    block
                                  >
                                    Принять
                                  </Button>
                                  <Button danger onClick={() => handleRejectOffer(msg.id)} block>
                                    Отказаться
                                  </Button>
                                </div>
                              ) : msg.is_mine && offerStatus === 'new' && !offerExpired ? (
                                <div className={`${styles.messageCardActions} ${styles.messageCardActionsTop}`}>
                                  <Button danger onClick={() => handleCancelOffer(msg.id)} block>
                                    Отменить предложение
                                  </Button>
                                </div>
                              ) : (
                                <div className={`${styles.messageStatusMuted} ${styles.messageCardActionsTop}`}>Ожидает решения получателя</div>
                              )}
                            </div>
                          </Card>
                        ) : isWorkOffer ? (
                          <Card size="small" className={messageCardClass}>
                            <div className={styles.messageCardTitle}>Предложение готовой работы</div>
                            <div className={styles.messageCardSection}>
                              <Text type="secondary">Название</Text>
                              <div className={styles.messageCardDescription}>
                                {(msg.offer_data as WorkOfferData | null)?.title || headerContextTitle || 'Готовая работа'}
                              </div>
                            </div>
                            {workOfferDescription ? (
                              <div className={styles.messageCardSection}>
                                <Text type="secondary">Описание</Text>
                                <div className={styles.messageCardDescription}>
                                  {workOfferDescription}
                                </div>
                              </div>
                            ) : null}
                            {typeof (msg.offer_data as WorkOfferData | null)?.cost === 'number' ? (
                              <div className={styles.messageCardSection}>
                                <Text type="secondary">Стоимость</Text>
                                <div>
                                  <Text strong className={styles.textSuccess}>
                                    {offerCostText(msg.offer_data, currentUserRole === 'expert')} ₽
                                  </Text>
                                </div>
                              </div>
                            ) : null}

                            {workOfferStatus === 'rejected' ? (
                              <div className={styles.messageStatusDanger}>
                                <CloseCircleOutlined /> Предложение отклонено
                              </div>
                            ) : workOfferStatus === 'accepted' && workDeliveryStatus === 'accepted' ? (
                              <div className={styles.messageStatusSuccess}>
                                <CheckCircleOutlined /> Работа принята
                              </div>
                            ) : workOfferStatus === 'accepted' && workDeliveryStatus === 'rejected' ? (
                              <div className={styles.messageStatusDanger}>
                                <CloseCircleOutlined /> Работа отклонена
                              </div>
                            ) : (isWorkDelivery && (msg.offer_data?.delivery_status === 'delivered' || msg.offer_data?.delivery_status === 'pending')) ? (
                              <div className={styles.messageStatusInfo}>
                                Работа отправлена, ожидает решения покупателя
                              </div>
                            ) : workOfferStatus === 'accepted' && workDeliveryStatus === 'delivered' ? (
                              <div className={styles.messageStatusInfo}>
                                Работа отправлена, ожидает решения покупателя
                              </div>
                            ) : workOfferStatus === 'accepted' && workDeliveryStatus === 'awaiting_upload' ? (
                              <div className={styles.messageStatusInfo}>
                                Ожидается отправка работы экспертом
                              </div>
                            ) : (
                              <div className={styles.messageStatusMuted}>Ожидает решения покупателя</div>
                            )}

                            {showWorkOfferActions ? (
                              <div className={`${styles.messageCardActions} ${styles.messageCardActionsTop}`}>
                                <Button
                                  type="primary"
                                  className={styles.buttonSuccess}
                                  onClick={() => handleAcceptWorkOffer(msg.id)}
                                  block
                                >
                                  Принять
                                </Button>
                                <Button danger onClick={() => handleRejectWorkOffer(msg.id)} block>
                                  Отказаться
                                </Button>
                              </div>
                            ) : null}

                            {showExpertUploadForWorkOffer ? (
                              <div className={styles.messageCardActionsTop}>
                                <Button
                                  type="primary"
                                  icon={<UploadOutlined />}
                                  className={styles.buttonSuccess}
                                  onClick={() => workOfferFileInputRef.current?.click()}
                                  loading={workOfferUploading}
                                  block
                                >
                                  Отправить работу
                                </Button>
                              </div>
                            ) : null}

                            {showWorkDeliveryActions ? (
                              <div className={`${styles.messageCardActions} ${styles.messageCardActionsTop}`}>
                                <Button
                                  type="primary"
                                  className={styles.buttonSuccess}
                                  onClick={() => handleAcceptWorkDelivery(msg.id)}
                                  block
                                >
                                  Принять
                                </Button>
                                <Button danger onClick={() => handleRejectWorkDelivery(msg.id)} block>
                                  Отказаться
                                </Button>
                              </div>
                            ) : null}

                            <div className={styles.messageCardTime}>
                              <Text type="secondary" className={styles.messageCardTimeText}>
                                {formatMessageTime(msg.created_at)}
                              </Text>
                            </div>
                          </Card>
                        ) : (
                          <>
                            {msg.text ? (
                              <Text
                                className={`${styles.messageText} ${isMobile ? styles.messageTextMobile : ''} ${
                                  msg.is_mine ? styles.messageTextMine : styles.messageTextOther
                                }`}
                              >
                                <MessageText text={msg.text} />
                              </Text>
                            ) : null}
                            {msg.attached_files && msg.attached_files.length > 0 ? (
                              <div className={styles.attachedFilesGrid}>
                                {msg.attached_files.map((file: any, fIdx: number) => (
                                  <a
                                    key={fIdx}
                                    href={file.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`${styles.messageFileBlock} ${!msg.is_mine ? styles.messageFileBlockOther : ''}`}
                                    title={file.name}
                                  >
                                    <div className={`${styles.messageFileIconBox} ${!msg.is_mine ? styles.messageFileIconBoxOther : ''}`}>
                                      <FileOutlined />
                                    </div>
                                    <div className={`${styles.messageFileName} ${msg.is_mine ? styles.messageFileNameMine : styles.messageFileNameOther}`}>
                                      {truncateFileName(file.name)}
                                    </div>
                                  </a>
                                ))}
                              </div>
                            ) : msg.file_url && msg.file_name ? (
                              <div className={`${styles.messageFile} ${msg.text ? styles.messageFileWithText : ''}`}>
                                <a
                                  href={msg.file_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`${styles.messageFileBlock} ${!msg.is_mine ? styles.messageFileBlockOther : ''}`}
                                  title={msg.file_name}
                                >
                                  <div className={`${styles.messageFileIconBox} ${!msg.is_mine ? styles.messageFileIconBoxOther : ''}`}>
                                    <FileOutlined />
                                  </div>
                                  <div className={`${styles.messageFileName} ${msg.is_mine ? styles.messageFileNameMine : styles.messageFileNameOther}`}>
                                    {truncateFileName(msg.file_name)}
                                  </div>
                                </a>
                              </div>
                            ) : null}
                            {showWorkActions ? (
                              <div className={styles.messageActions}>
                                <Button
                                  type="primary"
                                  onClick={handleGoToOrder}
                                  block
                                >
                                  Перейти в заказ
                                </Button>
                              </div>
                            ) : null}
                            <Text
                              className={`${styles.messageTime} ${isMobile ? styles.messageTimeMobile : ''} ${
                                msg.is_mine ? styles.messageTimeMine : styles.messageTimeOther
                              }`}
                            >
                              {formatMessageTime(msg.created_at)}
                              {msg.is_mine && (
                                <span
                                  className={`${styles.messageReadStatus} ${
                                    msg.is_read ? styles.messageReadStatusRead : styles.messageReadStatusUnread
                                  }`}
                                >
                                  {msg.is_read ? (
                                    <span
                                      className={`${styles.messageReadIcons} ${
                                        isMobile ? styles.messageReadIconsMobile : styles.messageReadIconsDesktop
                                      }`}
                                    >
                                      <CheckOutlined
                                        className={`${styles.messageReadCheck} ${styles.messageReadCheckFirst} ${
                                          isMobile ? styles.messageReadCheckMobile : styles.messageReadCheckDesktop
                                        }`}
                                      />
                                      <CheckOutlined
                                        className={`${styles.messageReadCheck} ${styles.messageReadCheckSecond} ${
                                          isMobile ? styles.messageReadCheckSecondMobile : styles.messageReadCheckSecondDesktop
                                        } ${isMobile ? styles.messageReadCheckMobile : styles.messageReadCheckDesktop}`}
                                      />
                                    </span>
                                  ) : (
                                    <CheckOutlined className={`${styles.messageReadCheckSingle} ${isMobile ? styles.messageReadCheckMobile : styles.messageReadCheckDesktop}`} />
                                  )}
                                </span>
                              )}
                            </Text>
                          </>
                        )}
                      </div>
                    </div>
                  );
                    })}
                    <div ref={messagesEndRef} />
                  </>
                )}
              </div>
            ) : (
              <div className={`${styles.chatEmptyState} ${isMobile ? styles.chatEmptyStateMobile : ''}`}>
                <MessageOutlined className={`${styles.chatEmptyStateIcon} ${isMobile ? styles.chatEmptyStateIconMobile : ''}`} />
                Выберите чат для начала общения
              </div>
            )}
          </div>

          
          {selectedChat && !isChatFrozen && (
            <div 
              key={`chat-input-${selectedChat.id}-${isChatFrozen}`}
              className={`${styles.chatInputContainer} ${isMobile ? styles.chatInputContainerMobile : ''}`}
            >
              
              {isSupportChatSelected && (
                <div className={`${styles.claimCarouselWrapper} ${isMobile ? styles.claimCarouselWrapperMobile : ''}`}>
                  <div className={styles.claimCarouselTrack}>
                    
                    {[...claimCategories, ...claimCategories].map((category, index) => (
                      <Button
                        key={index}
                        type="default"
                        size="small"
                        onClick={() => {
                          setSelectedClaimCategory(category);
                          setClaimModalOpen(true);
                        }}
                        className={`${styles.claimCarouselButton} ${isMobile ? styles.claimCarouselButtonMobile : ''}`}
                      >
                        {category}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              
              <div className={`${styles.chatInputContainer2} ${isMobile ? styles.chatInputContainer2Mobile : ''}`}>
                <div className={styles.chatInputField}>
                  <Input.TextArea
                    ref={messageInputRef}
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    placeholder="Введите сообщение..."
                    autoSize={{ minRows: isMobile ? 1 : 1, maxRows: isMobile ? 4 : 4 }}
                    className={`${styles.chatInput} ${isMobile ? styles.chatInputMobile : ''}`}
                    onKeyPress={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        sendMessage();
                      }
                    }}
                    onFocus={() => {
                      if (!isMobile && !isTablet) return;
                      const keepChatAnchored = () => {
                        window.scrollTo(0, 0);
                        document.documentElement.scrollTop = 0;
                        document.body.scrollTop = 0;
                        const container = messagesScrollRef.current;
                        if (container) container.scrollTop = container.scrollHeight;
                      };
                      window.requestAnimationFrame(keepChatAnchored);
                      window.setTimeout(keepChatAnchored, 80);
                      window.setTimeout(keepChatAnchored, 220);
                      window.setTimeout(keepChatAnchored, 480);
                      window.setTimeout(keepChatAnchored, 760);
                    }}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="sentences"
                    spellCheck={false}
                    inputMode="text"
                    enterKeyHint="send"
                    disabled={sending}
                  />
                </div>

                <div className={`${styles.chatInputActions2} ${isMobile ? styles.chatInputActions2Mobile : ''}`}>
                  <Upload
                    beforeUpload={handleFileSelect}
                    showUploadList={false}
                    multiple
                    accept=".doc,.docx,.pdf,.rtf,.txt,.odt,.ppt,.pptx,.xls,.xlsx,.csv,.dwg,.dxf,.cdr,.cdw,.bak,.jpg,.jpeg,.png,.gif,.bmp,.svg,.zip,.rar,.7z"
                  >
                    <Button
                      type="text"
                      icon={<PaperClipOutlined />}
                      className={`${styles.chatAttachButton2} ${isMobile ? styles.chatAttachButton2Mobile : ''}`}
                      disabled={sending}
                      title="Прикрепить файл"
                    />
                  </Upload>

                  <div className={styles.chatInputActions2Right}>
                    <Popover
                      overlayClassName={styles.chatEmojiPopover}
                      content={
                        <EmojiPicker
                          onEmojiClick={handleEmojiClick}
                          width={isMobile && typeof window !== 'undefined' ? Math.min(336, Math.max(280, window.innerWidth - 32)) : 320}
                          height={isMobile ? 320 : 380}
                          emojiVersion={emojiVersion as any}
                          theme={isDark ? EmojiTheme.DARK : EmojiTheme.LIGHT}
                        />
                      }
                      trigger="click"
                      open={emojiPickerOpen}
                      onOpenChange={setEmojiPickerOpen}
                      placement={isMobile ? 'top' : 'topRight'}
                      getPopupContainer={() => document.body}
                      zIndex={1060}
                    >
                      <Button
                        type="text"
                        icon={<SmileOutlined />}
                        className={`${styles.chatEmojiButton2} ${isMobile ? styles.chatEmojiButton2Mobile : ''}`}
                        disabled={sending}
                        title="Добавить эмодзи"
                      />
                    </Popover>

                    <Button
                      type="primary"
                      icon={<SendOutlined />}
                      className={`${styles.chatSendButton2} ${isMobile ? styles.chatSendButton2Mobile : ''} ${
                        (!hasVisibleMessageContent(messageText) && attachedFiles.length === 0) ? styles.chatSendButton2Disabled : ''
                      }`}
                      onClick={sendMessage}
                      loading={sending}
                      disabled={!hasVisibleMessageContent(messageText) && attachedFiles.length === 0}
                    />
                  </div>
                </div>
              </div>

              {attachedFiles.length > 0 && (
                <div className={styles.attachedFiles}>
                  {attachedFiles.map((file, index) => (
                    <div
                      key={`${file.name}-${file.size}-${index}`}
                      className={styles.attachedFileItem}
                    >
                      <FileOutlined className={styles.attachedFileIcon} />
                      <Text
                        className={`${styles.attachedFileName} ${isMobile ? styles.attachedFileNameMobile : ''}`}
                        ellipsis
                      >
                        {file.name}
                      </Text>
                      <Text className={styles.attachedFileSize}>
                        {(file.size / 1024 / 1024).toFixed(2)} МБ
                      </Text>
                      <Button
                        type="text"
                        size="small"
                        onClick={() => removeAttachedFile(file)}
                        icon={<span className={styles.attachedFileRemoveIcon}>×</span>}
                        className={styles.attachedFileRemoveButton}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </ErrorBoundary>
  );

  return (
    <>
      {renderAsPage ? (
        <div
          className={`${styles.chatModalWrap} ${styles.chatPageWrap}`}
          style={{ padding: '0' }}
        >
          {chatShell}
        </div>
      ) : (
        <Modal
          open={visible}
          centered={!useStackedConversationLayout}
          closable={false}
          onCancel={onClose}
          footer={null}
          destroyOnHidden
          width={modalWidth}
          wrapClassName={`${styles.chatModalWrap} ${isMobile ? styles.chatModalWrapMobile : isDesktop ? styles.chatModalWrapDesktop : styles.chatModalWrapTablet}`}
        >
          {chatShell}
        </Modal>
      )}

      <Modal
        open={overdueExtendModalOpen}
        centered
        onCancel={() => {
          setOverdueExtendModalOpen(false);
          setOverdueDeadlineValue(null);
        }}
        onOk={handleConfirmOverdueExtend}
        okButtonProps={{ loading: overdueExtending }}
        okText="Продлить"
        cancelText="Отмена"
        title="Продлить срок сдачи"
        destroyOnHidden
        width={isMobile ? '90%' : 520}
      >
        <div className={styles.simpleModalContent}>
          <Text type="secondary">Выберите новый срок сдачи</Text>
          <DatePicker
            showTime
            className={styles.fullWidth}
            value={overdueDeadlineValue}
            onChange={(v) => setOverdueDeadlineValue(v)}
            format="DD.MM.YYYY HH:mm"
          />
        </div>
      </Modal>
      
      <Modal
        open={expertViolationModalOpen}
        centered
        className={styles.expertViolationModal}
        onCancel={() => setExpertViolationModalOpen(false)}
        onOk={() => setExpertViolationModalOpen(false)}
        okText="Понятно"
        cancelButtonProps={{ style: { display: 'none' } }}
        title={
          <div className={styles.claimModalTitle}>
            <ExclamationCircleOutlined className={styles.claimModalTitleIcon} />
            Нарушение правил платформы
          </div>
        }
        destroyOnHidden
        width={isMobile ? '90%' : 560}
      >
        <div className={styles.claimModalContent}>
          <div className={styles.claimWarningBox}>
            <Text className={styles.claimWarningText}>
              Эксперт нарушил правила платформы, чат и сроки заказа временно заморожены. 
              Пожалуйста, дождитесь решения администратора.
            </Text>
          </div>
          {order?.frozen_reason && (
            <div>
              <Text type="secondary">{order.frozen_reason}</Text>
            </div>
          )}
        </div>
      </Modal>
      
      
      <Modal
        open={claimModalOpen}
        onCancel={() => {
          setClaimModalOpen(false);
          setSelectedClaimCategory('');
          setClaimText('');
          setClaimFiles([]);
          setOrderRelevance('');
          setRefundType('');
        }}
        onOk={handleSubmitClaim}
        okButtonProps={{ 
          loading: claimSubmitting,
          danger: true
        }}
        okText="Подать претензию"
        cancelText="Отмена"
        title={
          <div className={styles.claimModalTitle}>
            <ExclamationCircleOutlined className={styles.claimModalTitleIcon} />
            Подача претензии
          </div>
        }
        destroyOnHidden
        width={isMobile ? '90%' : 600}
      >
        <div className={styles.claimModalContent}>
          <div className={styles.claimWarningBox}>
            <Text className={styles.claimWarningText}>
              Претензия будет отправлена в техническую поддержку для рассмотрения. 
              Опишите подробно суть вашей проблемы.
            </Text>
          </div>
          
          
          <div>
            <Text className={styles.formLabel}>
              Категория претензии *
            </Text>
            <Select
              value={selectedClaimCategory || undefined}
              onChange={(value) => {
                setSelectedClaimCategory(value);

                if (value !== 'Заказ не выполнен') {
                  setOrderRelevance('');
                  setRefundType('');
                }
              }}
              placeholder="Выберите категорию претензии"
              size="large"
              className={styles.fullWidth}
              options={claimCategories.map(category => ({
                label: category,
                value: category
              }))}
            />
          </div>
          
          
          {selectedClaimCategory === 'Заказ не выполнен' && (
            <>
              <div>
                <Text className={styles.formLabel}>
                  Актуальность заказа *
                </Text>
                <Select
                  value={orderRelevance || undefined}
                  onChange={(value) => setOrderRelevance(value)}
                  placeholder="Выберите актуальность заказа"
                  size="large"
                  className={styles.fullWidth}
                  options={[
                    { label: 'Заказ актуален', value: 'Заказ актуален' },
                    { label: 'Заказ не актуален', value: 'Заказ не актуален' }
                  ]}
                />
              </div>
              
              <div>
                <Text className={styles.formLabel}>
                  Возврат средств *
                </Text>
                <Select
                  value={refundType || undefined}
                  onChange={(value) => setRefundType(value)}
                  placeholder="Выберите тип возврата средств"
                  size="large"
                  className={styles.fullWidth}
                  options={[
                    { label: 'Возврат предоплаты', value: 'Возврат предоплаты' },
                    { label: 'Возврат предоплаты и неустойка', value: 'Возврат предоплаты и неустойка' },
                    { label: 'Возврат средств не требуется', value: 'Возврат средств не требуется' }
                  ]}
                />
              </div>
            </>
          )}
          
          
          <div>
            <Text className={styles.formLabel}>
              Описание претензии *
            </Text>
            <Input.TextArea
              value={claimText}
              onChange={(e) => setClaimText(e.target.value)}
              placeholder="Опишите подробно суть проблемы, укажите детали ситуации..."
              autoSize={{ minRows: 4, maxRows: 8 }}
              maxLength={1000}
              showCount
              className={styles.claimTextArea}
            />
          </div>
          
          
          <div>
            <Text className={styles.formLabel}>
              Прикрепить файлы (необязательно)
            </Text>
            <Upload
              beforeUpload={handleClaimFileSelect}
              showUploadList={false}
              multiple
              accept=".doc,.docx,.pdf,.rtf,.txt,.odt,.ppt,.pptx,.xls,.xlsx,.csv,.dwg,.dxf,.cdr,.cdw,.bak,.jpg,.jpeg,.png,.gif,.bmp,.svg,.zip,.rar,.7z"
            >
              <Button
                icon={<PaperClipOutlined />}
                className={styles.fullWidth}
              >
                Выбрать файлы
              </Button>
            </Upload>
            
            {claimFiles.length > 0 && (
              <div className={styles.claimFiles}>
                {claimFiles.map((file, index) => (
                  <div
                    key={`${file.name}-${file.size}-${index}`}
                    className={styles.claimFileItem}
                  >
                    <FileOutlined className={styles.claimFileIcon} />
                    <Text
                      className={styles.claimFileName}
                      ellipsis
                    >
                      {file.name}
                    </Text>
                    <Text className={styles.claimFileSize}>
                      {(file.size / 1024 / 1024).toFixed(2)} МБ
                    </Text>
                    <Button
                      type="text"
                      size="small"
                      onClick={() => removeClaimFile(file)}
                      className={styles.claimFileRemoveButton}
                    >
                      ×
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>
      
      <Modal
        open={revisionModalOpen}
        centered
        onCancel={() => {
          setRevisionModalOpen(false);
          setRevisionComment('');
        }}
        onOk={handleConfirmRevision}
        okButtonProps={{ loading: revisionSubmitting }}
        okText="Отправить"
        cancelText="Отмена"
        title="Комментарий для доработки"
        destroyOnHidden
      >
        <div className={styles.revisionModalSpacing}>
          <Input.TextArea
            value={revisionComment}
            onChange={(e) => setRevisionComment(e.target.value)}
            placeholder="Опишите, что нужно исправить"
            autoSize={{ minRows: 4, maxRows: 8 }}
            maxLength={1500}
            showCount
          />
        </div>
      </Modal>
      <Modal
        open={reviewModalOpen}
        centered
        onCancel={() => {
          setReviewModalOpen(false);
          setReviewOrderId(null);
        }}
        onOk={handleSubmitReview}
        okButtonProps={{ loading: reviewSubmitting }}
        okText="Отправить"
        cancelText="Позже"
        title="Оставьте отзыв об эксперте"
        destroyOnHidden
      >
        <div className={styles.simpleModalContent}>
          <div>
            <Text className={styles.formLabelSmall}>Оценка</Text>
            <Rate value={reviewRating} onChange={(v) => setReviewRating(v)} />
          </div>
          <div>
            <Text className={styles.formLabelSmall}>Комментарий</Text>
            <Input.TextArea
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              placeholder="Напишите пару слов (необязательно)"
              autoSize={{ minRows: 3, maxRows: 6 }}
            />
          </div>
        </div>
      </Modal>
      <IndividualOfferModal
        open={offerModalOpen}
        onClose={() => setOfferModalOpen(false)}
        onSubmit={handleOfferSubmit}
        clientId={chatClientId ?? undefined}
      />
      <IndividualOfferModal
        open={workOfferModalOpen}
        onClose={() => setWorkOfferModalOpen(false)}
        onSubmit={(data) => handleWorkOfferSubmit(data as unknown as WorkOfferData)}
        loading={workOfferUploading}
        variant="work_offer"
        workTitle={headerContextTitle || chatContextTitle || undefined}
      />
    </>
  );
};

export default MessageModalNew;
