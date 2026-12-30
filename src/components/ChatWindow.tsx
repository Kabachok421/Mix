import { NetworkTitle } from './NetworkTitle';
import React, { useEffect, useLayoutEffect, useState, useRef } from 'react';
import { PinnedBar, SelectionBar } from './ChatBars';
import { Pin, watchPins, pinMessage, unpinMessage, watchHidden, hideMessages } from '../services/chatExtras';
import { useAuth } from '../hooks/useAuth';
import { chatService } from '../services/chatService';
import { p2p } from '../services/p2pFirestore';
import { MAX_FILE_BYTES } from '../services/p2pCore';
import { PendingAttachments, type PendingFile } from './PendingAttachments';
import { isMediaFile } from '../lib/fileUtils';
import { Chat, Message, UserProfile, ReplyRef } from '../types';
import { MessageContextMenu, ContextMenuItem } from './ContextMenu';
import { LinkifiedText } from './LinkifiedText';
import { LinkEmbedCard } from './LinkEmbedCard';
import { useLinkPreview } from '../hooks/useLinkPreview';
import { sanitizeEmbed } from '../lib/linkUtils';
import { Send, Smile, Paperclip, MoreVertical, MessageSquare, Trash2, ChevronLeft, Mic, X, Image as ImageIcon, File as FileIcon, Loader2, Video, Cloud, Share2, Users, Info, UserPlus, UploadCloud, Reply, MoreHorizontal, Copy, Pencil, CheckCircle2, Pin as PinIcon, Phone as PhoneIcon } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn, getUserDisplayName, formatLastSeen, generateThumbnail, isUserOnline } from '../lib/utils';
import { UserName } from './UserName';
import { format } from 'date-fns';
import { ru } from 'date-fns/locale';
import UserProfileModal from './UserProfileModal';
import { Avatar } from './Avatar';
import { UserStatus } from './UserStatus';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { VoiceMessage } from './VoiceMessage';
import { FileMessage } from './FileMessage';
import TypingIndicator from './TypingIndicator';
import { calls } from '../services/callService';
import { GroupCallButtons } from './GroupCallButtons';
import { takeShared } from '../services/share';
import { isLocked, toggleLock } from '../lib/chatLock';
import { isAndroidApp } from '../lib/platform';
import { ForwardDialog, MediaDialog, SearchBar } from './ChatExtras';
import { REACTIONS, toggleReaction, watchMuted, setMuted, getDraft, setDraft, isSaved, forwardMessages } from '../services/features';
import { setBlocked, watchBlocked } from '../services/blockService';
import { MessageStatusIndicator } from './MessageStatusIndicator';
import { GroupInfoModal } from './GroupInfoModal';

interface ChatWindowProps {
  chatId: string;
  onClose?: () => void;
}

// Сообщение можно изменить в течение 10 минут после отправки (то же ограничение стоит в правилах Firestore)
const EDIT_WINDOW_MS = 10 * 60 * 1000;

export default function ChatWindow({ chatId, onClose }: ChatWindowProps) {
  const { user, profile } = useAuth();
  const [currentChat, setCurrentChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [otherUser, setOtherUser] = useState<UserProfile | null>(null);
  const [groupMembersMap, setGroupMembersMap] = useState<Record<string, UserProfile>>({});
  const [isOtherTyping, setIsOtherTyping] = useState(false);
  const [input, setInput] = useState('');
  const [showProfile, setShowProfile] = useState(false);
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [blocked, setBlockedState] = useState(false);
  const [searching, setSearching] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [muted, setMutedState] = useState(false);
  const [forwarding, setForwarding] = useState<Message[] | null>(null);
  const draftChatRef = useRef('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const typingActiveRef = useRef(false); // «печатает» уже отправлено
  const typingSentAtRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [replyingTo, setReplyingTo] = useState<ReplyRef | null>(null);
  const [editing, setEditing] = useState<{ id: string; original: string } | null>(null);
  // Выбранные файлы: сначала лежат над полем ввода, отправляются кнопкой, к каждому можно добавить подпись
  const [pending, setPending] = useState<PendingFile[]>([]);
  // Сколько последних сообщений показано. По кнопке «Показать более ранние сообщения» растёт на 100; при смене чата сбрасывается.
  const PAGE_SIZE = 100;
  const [limitState, setLimitState] = useState({ chatId, n: PAGE_SIZE });
  const messageLimit = limitState.chatId === chatId ? limitState.n : PAGE_SIZE;
  const skipScrollRef = useRef(false); // при подгрузке старых сообщений не прокручиваем чат вниз
  const listRef = useRef<HTMLDivElement>(null);
  const loadedChatRef = useRef(''); // чей список сейчас в messages
  const openedRef = useRef({ chat: '', at: 0 });
  const atBottomRef = useRef(true);
  const openedAt = React.useMemo(() => Date.now(), [chatId]);
  const [pins, setPins] = useState<Pin[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string> | null>(null); // null — режим выбора выключен
  const jumpRef = useRef<string | null>(null);
  // Вложение для первой ссылки в вводимом тексте (до отправки его можно открепить)
  const linkPreview = useLinkPreview(input, !editing);

  // В другом чате ответ не переносим
  useEffect(() => {
    setReplyingTo(null);
  }, [chatId]);
  
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounter = useRef(0);
  const { isRecording, duration, startRecording, stopRecording, cancelRecording } = useVoiceRecorder();

  const handleDeleteChat = async () => {
    if (!user) return;
    if (currentChat?.isGroup) {
      const isCreator = user.uid === currentChat.createdBy;
      if (isCreator) {
        if (window.confirm(`Вы уверены, что хотите удалить группу «${currentChat.groupName || 'Группа'}» для всех? Это действие нельзя отменить.`)) {
          await chatService.deleteChat(chatId);
          if (onClose) onClose();
        }
      } else {
        if (window.confirm('Вы уверены, что хотите покинуть эту группу?')) {
          const updated = currentChat.participantIds.filter(id => id !== user.uid);
          const userName = getUserDisplayName(profile as UserProfile) || user.displayName || 'Участник';
          await chatService.updateGroupChat(chatId, {
            participantIds: updated,
            systemMessage: `${userName} покинул(а) группу`,
            senderId: user.uid,
            senderName: userName
          });
          if (onClose) onClose();
        }
      }
    } else {
      if (window.confirm('Вы уверены, что хотите удалить чат? Это действие нельзя отменить.')) {
        await chatService.deleteChat(chatId);
        if (onClose) onClose();
      }
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    try {
      await chatService.deleteMessage(chatId, messageId);
      if (pins.some((p) => p.id === messageId)) await unpinMessage(chatId, messageId);
    } catch (e) {
      console.error('Failed to delete message:', e);
    }
  };

  useEffect(() => {
    if (!chatId || !user) return;

    // Load messages and automatically mark as read
    const unsubscribeMessages = chatService.subscribeToMessages(chatId, (newMessages) => {
      loadedChatRef.current = chatId;
      setMessages(newMessages);
      chatService.markMessagesAsRead(chatId, user.uid, newMessages);
    }, messageLimit);

    const memberUnsubs: Record<string, () => void> = {};

    // Load chat metadata
    const unsubscribeChat = chatService.subscribeToChat(chatId, (chatData) => {
      if (chatData) {
        setCurrentChat(chatData);
        // Subscribe to all participants' profiles
        chatData.participantIds?.forEach(uid => {
          if (!memberUnsubs[uid]) {
            memberUnsubs[uid] = chatService.subscribeToUserProfile(uid, (p) => {
              if (p) setGroupMembersMap(prev => ({ ...prev, [uid]: p }));
            });
          }
        });
      }
    });

    // 1-on-1 other user info
    const participantIds = isSaved(chatId) ? [] : chatId.split('_');
    const otherUserId = participantIds.find(id => id !== user.uid);

    let unsubscribeProfile: (() => void) | undefined;
    let unsubscribeTyping: (() => void) | undefined;
    if (otherUserId && !chatId.startsWith('group_')) {
      unsubscribeProfile = chatService.subscribeToUserProfile(otherUserId, (profile) => {
        setOtherUser(profile);
      });
      unsubscribeTyping = chatService.subscribeToTyping(chatId, otherUserId, (typing) => {
        setIsOtherTyping(typing);
      });
    }

    // Subscribe to incoming P2P transfers

    return () => {
      unsubscribeMessages();
      unsubscribeChat();
      Object.values(memberUnsubs).forEach(unsub => unsub());
      if (unsubscribeProfile) unsubscribeProfile();
      if (unsubscribeTyping) unsubscribeTyping();
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (typingActiveRef.current) {
        typingActiveRef.current = false;
        chatService.setTypingStatus(chatId, user.uid, false);
      }
    };
  }, [chatId, user, messageLimit]);

  // Чат открывается сразу в конце. Плавно прокручиваем только к сообщениям, пришедшим уже после открытия.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || loadedChatRef.current !== chatId || !messages.length) return;
    if (skipScrollRef.current) {
      skipScrollRef.current = false;
      return;
    }
    if (openedRef.current.chat !== chatId) openedRef.current = { chat: chatId, at: Date.now() };
    // Первые полторы секунды список ещё дополняется с сервера: переходим вниз мгновенно
    if (Date.now() - openedRef.current.at < 1500) el.scrollTop = el.scrollHeight;
    else el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, chatId]);

  useEffect(() => {
    setBlockedState(false);
    const other = chatId.startsWith('group_') || isSaved(chatId) ? undefined : chatId.split('_').find((id) => id !== user?.uid);
    if (user && other) return watchBlocked(user.uid, other, setBlockedState);
  }, [chatId, user]);

  useEffect(() => {
    atBottomRef.current = true;
    setSelected(null);
    setPins([]);
    setHidden(new Set());
    if (!user) return;
    const stopHidden = watchHidden(user.uid, chatId, setHidden);
    const stopPins = chatId.startsWith('group_') || currentChat?.isGroup ? watchPins(chatId, setPins) : undefined;
    return () => {
      stopHidden();
      stopPins?.();
    };
  }, [chatId, user, currentChat?.isGroup]);

  // Переход к закреплённому, которого ещё нет в загруженной части: дождались и прокрутили
  useEffect(() => {
    const id = jumpRef.current;
    if (!id || !document.getElementById(`msg-${id}`)) return;
    jumpRef.current = null;
    jumpToMessage(id);
  }, [messages]);

  const jumpToPin = (id: string) => {
    if (document.getElementById(`msg-${id}`)) return jumpToMessage(id);
    if (hidden.has(id) || messages.length < messageLimit) return;
    jumpRef.current = id;
    skipScrollRef.current = true;
    setLimitState({ chatId, n: messageLimit + 500 });
  };

  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const chosen = messages.filter((m) => selected?.has(m.id));

  const deleteChosen = async (forEveryone: boolean) => {
    const ids = chosen.map((m) => m.id);
    setSelected(null);
    if (forEveryone) for (const id of ids) await handleDeleteMessage(id);
    else if (user) await hideMessages(user.uid, chatId, ids).catch((e) => console.error('Failed to hide:', e));
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInput(e.target.value);
    
    if (user && chatId && !editing) {
      // «Печатает» пишем в Firestore один раз, а не на каждую клавишу (экономит дневной лимит записей).
      // Повтор раз в 5 секунд, пока человек печатает: собеседник считает признак свежим 10 секунд.
      const now = Date.now();
      if (!typingActiveRef.current || now - typingSentAtRef.current > 5000) {
        typingActiveRef.current = true;
        typingSentAtRef.current = now;
        chatService.setTypingStatus(chatId, user.uid, true);
      }

      // Сбрасываем признак после 3 секунд без ввода (одна запись)
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        if (typingActiveRef.current) {
          typingActiveRef.current = false;
          chatService.setTypingStatus(chatId, user.uid, false);
        }
      }, 3000);
    }
  };

  // --- Контекстное меню сообщения (правый клик, кнопка «⋯», долгое нажатие) ---
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; items: ContextMenuItem[]; msg?: Message } | null>(null);
  const longPressRef = useRef<number | null>(null);

  useEffect(() => {
    setCtxMenu(null);
    setEditing(null);
    setPending((prev) => {
      prev.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl));
      return [];
    });
  }, [chatId]);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        // буфер обмена недоступен
      }
      document.body.removeChild(ta);
    }
  };

  // Изменить можно только свой текст и только в течение 10 минут после отправки
  const canEdit = (msg: Message): boolean => {
    if (msg.senderId !== user?.uid || msg.type !== 'text' || !msg.text) return false;
    const sentAt = msg.timestamp?.toMillis ? msg.timestamp.toMillis() : null;
    return sentAt !== null && Date.now() - sentAt < EDIT_WINDOW_MS;
  };

  const startEdit = (msg: Message) => {
    setReplyingTo(null);
    setEditing({ id: msg.id, original: msg.text || '' });
    setInput(msg.text || '');
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const cancelEdit = () => {
    setEditing(null);
    setInput('');
  };

  const menuItemsFor = (msg: Message): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [
      { id: 'reply', label: 'Ответить', icon: <Reply className="w-4 h-4" />, onClick: () => startReply(msg) },
    ];
    const selected = window.getSelection()?.toString().trim();
    const copyable = selected || (msg.type === 'text' ? msg.text || '' : '');
    if (copyable) {
      items.push({
        id: 'copy',
        label: selected ? 'Копировать выделенное' : 'Копировать текст',
        icon: <Copy className="w-4 h-4" />,
        onClick: () => void copyText(copyable),
      });
    }
    if (canEdit(msg)) {
      items.push({ id: 'edit', label: 'Изменить', icon: <Pencil className="w-4 h-4" />, onClick: () => startEdit(msg) });
    }
    if (isGroup) {
      const pinned = pins.some((p) => p.id === msg.id);
      items.push({
        id: 'pin',
        label: pinned ? 'Открепить' : 'Закрепить',
        icon: <PinIcon className="w-4 h-4" />,
        onClick: () => {
          const done = pinned
            ? unpinMessage(chatId, msg.id)
            : pinMessage(chatId, user!.uid, {
                id: msg.id,
                text: replyPreview(msg),
                senderName: replyNameOf(msg),
                messageTime: msg.timestamp?.toMillis?.() ?? Date.now(),
              });
          done.catch((e) => setUploadError(`Не удалось изменить закрепление: ${e.message}`));
        },
      });
    }
    if (!msg.p2p && msg.type !== 'system') {
      items.push({ id: 'forward', label: 'Переслать', icon: <Share2 className="w-4 h-4" />, onClick: () => setForwarding([msg]) });
    }
    items.push({ id: 'select', label: 'Выбрать', icon: <CheckCircle2 className="w-4 h-4" />, onClick: () => setSelected(new Set([msg.id])) });
    items.push({
      id: 'hide',
      label: 'Удалить у себя',
      icon: <Trash2 className="w-4 h-4" />,
      danger: true,
      onClick: () => void hideMessages(user!.uid, chatId, [msg.id]).catch((e) => setUploadError(`Не удалось удалить: ${e.message}`)),
    });
    if (msg.senderId === user?.uid) {
      items.push({
        id: 'delete',
        label: 'Удалить у всех',
        icon: <Trash2 className="w-4 h-4" />,
        danger: true,
        onClick: () => void handleDeleteMessage(msg.id),
      });
    }
    return items;
  };

  const openMessageMenu = (msg: Message, x: number, y: number) => {
    if (!selected) setCtxMenu({ x, y, items: menuItemsFor(msg), msg });
  };

  const cancelLongPress = () => {
    if (longPressRef.current !== null) {
      clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  };

  const startLongPress = (msg: Message, e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    const { clientX, clientY } = t;
    cancelLongPress();
    longPressRef.current = window.setTimeout(() => {
      longPressRef.current = null;
      openMessageMenu(msg, clientX, clientY);
    }, 500);
  };

  // --- Ответ на сообщение ---
  const replyNameOf = (m: Message): string => {
    if (m.senderId === user?.uid) {
      return getUserDisplayName(profile as UserProfile) || user?.displayName || m.senderName || 'Вы';
    }
    const p = groupMembersMap[m.senderId] || (otherUser && otherUser.uid === m.senderId ? otherUser : null);
    return (p ? getUserDisplayName(p as UserProfile) : '') || m.senderName || 'Пользователь';
  };

  const replyPreview = (m: Message): string => {
    if (m.type === 'image') return '📷 Фото';
    if (m.type === 'voice') return '🎤 Голосовое сообщение';
    if (m.type === 'file') return `📁 ${m.fileName || 'Файл'}`;
    return (m.text || '').slice(0, 120);
  };

  const startReply = (m: Message) => {
    setReplyingTo({ id: m.id, senderId: m.senderId, senderName: replyNameOf(m), text: replyPreview(m), type: m.type });
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const jumpToMessage = (id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return; // оригинал удалён или ещё не загружен
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('msg-flash');
    void el.offsetWidth; // перезапуск анимации
    el.classList.add('msg-flash');
    setTimeout(() => el.classList.remove('msg-flash'), 1400);
  };

  useEffect(() => {
    if (user && !editing && draftChatRef.current === chatId) setDraft(user.uid, chatId, input);
  }, [input]);

  useEffect(() => {
    setSearching(false);
    setMediaOpen(false);
    setForwarding(null);
    if (!user) return;
    draftChatRef.current = chatId;
    setInput(getDraft(user.uid, chatId));
    return watchMuted(user.uid, (ids) => setMutedState(ids.has(chatId)));
  }, [chatId, user]);

  const forwardTo = async (target: string) => {
    const list = forwarding || [];
    setForwarding(null);
    setSelected(null);
    if (!user) return;
    const name = getUserDisplayName(profile as UserProfile) || user.displayName || 'Anonymous';
    try {
      const skipped = await forwardMessages(target, user.uid, name, list);
      if (skipped) setUploadError(`Не переслано файлов: ${skipped}. Скачайте их и отправьте заново.`);
    } catch (err) {
      console.warn('forward:', err);
      setUploadError('Не удалось переслать сообщение');
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!input.trim() && pending.length === 0) || !user) return;

    const text = input.trim();

    // Режим правки: отправляем изменение, а не новое сообщение
    if (editing) {
      const target = editing;
      if (text === target.original.trim()) {
        cancelEdit();
        return;
      }
      const original = messages.find((m) => m.id === target.id);
      if (original && !canEdit(original)) {
        setUploadError('Время редактирования истекло: сообщение можно изменить в течение 10 минут');
        cancelEdit();
        return;
      }
      setEditing(null);
      setInput('');
      try {
        await chatService.editMessage(chatId, target.id, text, messages[messages.length - 1]?.id === target.id);
      } catch (err: any) {
        setUploadError(err?.message || 'Не удалось изменить сообщение');
      }
      return;
    }

    // Есть выбранные файлы: отправляем их (текст из поля ввода станет подписью к первому)
    if (pending.length > 0) {
      await sendPendingFiles(text);
      return;
    }

    const reply = replyingTo;
    setInput('');
    setReplyingTo(null);
    
    // Убираем «печатает» сразу, но только если оно было отправлено
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (typingActiveRef.current) {
      typingActiveRef.current = false;
      chatService.setTypingStatus(chatId, user.uid, false);
    }

    try {
      await chatService.sendMessage(chatId, user.uid, getUserDisplayName(profile as UserProfile) || user.displayName || 'Anonymous', { text, type: 'text', replyTo: reply || undefined, embed: linkPreview.embed || undefined });
    } catch (err) {
      console.warn('send:', err);
      setInput(text);
      setUploadError('Сообщение не отправлено. Возможно, собеседник ограничил переписку.');
    }
  };

  // --- Вложения ---
  const MAX_FILES = 10;
  const revokePreview = (p: PendingFile) => p.previewUrl && URL.revokeObjectURL(p.previewUrl);

  const addFiles = (files: File[]) => {
    if (!files.length) return;
    const problems: string[] = [];
    const room = MAX_FILES - pending.length;
    const accepted: PendingFile[] = [];
    for (const file of files) {
      if (file.size === 0) problems.push(`${file.name}: файл пустой`);
      else if (file.size > MAX_FILE_BYTES) problems.push(`${file.name}: больше 10 ГБ`);
      else if (accepted.length >= room) {
        if (!problems.some((x) => x.startsWith('Не больше'))) problems.push(`Не больше ${MAX_FILES} файлов за раз`);
      } else {
        accepted.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          caption: '',
          previewUrl: file.type.startsWith('image/') && file.size < 30 * 1024 * 1024 ? URL.createObjectURL(file) : null,
        });
      }
    }
    if (accepted.length) setPending((prev) => [...prev, ...accepted]);
    if (problems.length) {
      setUploadError(problems.join('. '));
      setTimeout(() => setUploadError(null), 6000);
    } else {
      setUploadError(null);
    }
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const removePending = (id: string) =>
    setPending((prev) => {
      const gone = prev.find((p) => p.id === id);
      if (gone) revokePreview(gone);
      return prev.filter((p) => p.id !== id);
    });
  const clearPending = () => {
    pending.forEach(revokePreview);
    setPending([]);
  };
  const setCaption = (id: string, caption: string) => setPending((prev) => prev.map((p) => (p.id === id ? { ...p, caption } : p)));

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files || []);
    e.target.value = ''; // чтобы тот же файл можно было выбрать повторно
    addFiles(list);
  };

  // Отправка вложений: в чат уходит описание файла (имя, размер, превью, подпись), а сам файл остаётся у вас и
  // передаётся получателю напрямую, когда он нажмёт «Скачать»
  const sendPendingFiles = async (mainText: string) => {
    if (!user) return;
    const items = pending;
    const reply = replyingTo;
    setPending([]);
    setInput('');
    setReplyingTo(null);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (typingActiveRef.current) {
      typingActiveRef.current = false;
      chatService.setTypingStatus(chatId, user.uid, false);
    }
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      revokePreview(it);
      const caption = (it.caption.trim() || (i === 0 ? mainText : '')).slice(0, 1000);
      try {
        let thumbnail: string | undefined;
        if (it.file.type.startsWith('image/')) {
          try {
            thumbnail = await generateThumbnail(it.file, 360, 360);
          } catch {
            thumbnail = undefined; // без превью
          }
        }
        const id = await chatService.sendMessage(chatId, user.uid, getUserDisplayName(profile as UserProfile) || user.displayName || 'Anonymous', {
          type: isMediaFile(it.file) ? 'image' : 'file',
          url: 'p2p',
          p2p: true,
          fileName: it.file.name,
          fileSize: it.file.size,
          mimeType: it.file.type || 'application/octet-stream',
          thumbnail,
          text: caption || undefined,
          replyTo: i === 0 ? reply || undefined : undefined,
        });
        if (id) p2p.host.register(chatId, id, it.file);
      } catch (err: any) {
        setUploadError(`Не удалось отправить «${it.file.name}»: ${err?.message || 'ошибка'}`);
        setTimeout(() => setUploadError(null), 6000);
      }
    }
  };

  // Присланное через «Поделиться»: файлы попадают во вложения, отправить остаётся кнопкой
  useEffect(() => {
    void takeShared(chatId)
      .then((s) => {
        if (!s) return;
        if (s.files.length) addFiles(s.files);
        if (s.text) setInput(s.text);
      })
      .catch(() => setUploadError('Не удалось прочитать присланный файл'));
  }, [chatId]);

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].kind === 'file') {
        const file = items[i].getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      addFiles(pastedFiles);
    }
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    const hasFiles = e.dataTransfer.types ? Array.from(e.dataTransfer.types).includes('Files') : false;
    if (hasFiles || (e.dataTransfer.items && e.dataTransfer.items.length > 0)) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current--;
    if (dragCounter.current <= 0) {
      dragCounter.current = 0;
      setIsDraggingOver(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current = 0;
    setIsDraggingOver(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const droppedFiles = Array.from(e.dataTransfer.files) as File[];
      addFiles(droppedFiles);
    }
  };

  const handleVoiceSend = async () => {
    const recording = await stopRecording();
    if (!recording || !user) return;

    try {
      setUploadError(null);
      // Голосовое хранится прямо в сообщении, поэтому оно приходит сразу, даже если вы потом выйдете из сети
      const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Не удалось прочитать запись'));
        reader.readAsDataURL(recording.blob);
      });
      if (dataUrl.length > 900_000) throw new Error('Голосовое сообщение слишком длинное. Максимум около 3 минут.');

      await chatService.sendMessage(
        chatId,
        user.uid,
        getUserDisplayName(profile as UserProfile) || user.displayName || 'Anonymous',
        {
          type: 'voice',
          url: dataUrl,
          fileName: `voice_${Date.now()}.webm`,
          duration: recording.duration,
          replyTo: replyingTo || undefined,
        }
      );
      setReplyingTo(null);
    } catch (error: any) {
      console.error('Voice send failed:', error);
      setUploadError(error?.message || 'Ошибка при отправке голосового сообщения');
      setTimeout(() => setUploadError(null), 4000);
    }
  };

  const handleStartCall = (e: React.MouseEvent, video: boolean) => {
    e.stopPropagation();
    if (user && otherUser) void calls.start(otherUser.uid, video);
  };

  const renderGroupHeaderAvatar = () => {
    const avatar = currentChat?.groupAvatar;
    if (avatar?.startsWith('preset:')) {
      const [, emoji, bg] = avatar.split(':');
      return (
        <div className={`w-10 h-10 rounded-2xl ${bg} flex items-center justify-center text-lg shadow-sm border border-white/40 dark:border-white/10 shrink-0`}>
          {emoji}
        </div>
      );
    }
    if (avatar) {
      return (
        <img src={avatar} alt={currentChat?.groupName} className="mix-avatar w-10 h-10 rounded-2xl object-cover shadow-sm shrink-0" />
      );
    }
    return (
      <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-500 to-indigo-600 flex items-center justify-center text-white shadow-sm shrink-0">
        <Users className="w-5 h-5" />
      </div>
    );
  };

  const isGroup = !!currentChat?.isGroup;
  const changeBlock = (value: boolean) => {
    if (!user || !otherUser) return;
    setBlocked(user.uid, otherUser.uid, value).catch((e) => setUploadError(`Не удалось изменить чёрный список: ${e.message}`));
  };
  const onlineCount = (Object.values(groupMembersMap) as UserProfile[]).filter(m => isUserOnline(m)).length;

  return (
    <div 
      className="flex-1 min-w-0 flex flex-col bg-white dark:bg-[#0d0d0d] overflow-hidden transition-colors duration-500 relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag & Drop Visual Overlay with Rich Animations */}
      <AnimatePresence>
        {isDraggingOver && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className="absolute inset-0 z-50 p-4 sm:p-8 flex items-center justify-center bg-blue-600/15 dark:bg-blue-500/20 backdrop-blur-md cursor-pointer"
          >
            <motion.div
              initial={{ scale: 0.88, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 10 }}
              transition={{ type: "spring", damping: 22, stiffness: 320 }}
              className="w-full max-w-md bg-white/95 dark:bg-[#161616]/95 border-2 border-dashed border-blue-500 dark:border-blue-400 rounded-3xl p-7 shadow-2xl flex flex-col items-center text-center relative overflow-hidden backdrop-saturate-150"
            >
              {/* Radial gradient ambient lights */}
              <div className="absolute -top-12 -right-12 w-40 h-40 bg-blue-500/20 rounded-full blur-2xl" />
              <div className="absolute -bottom-12 -left-12 w-40 h-40 bg-indigo-500/20 rounded-full blur-2xl" />

              {/* Animated Floating Upload Icon with Pulsing Rings */}
              <div className="relative mb-5 flex items-center justify-center">
                <motion.div
                  animate={{ scale: [1, 1.45, 1], opacity: [0.35, 0, 0.35] }}
                  transition={{ repeat: Infinity, duration: 2, ease: "easeInOut" }}
                  className="absolute w-24 h-24 rounded-full bg-blue-500/25"
                />
                <motion.div
                  animate={{ scale: [1, 1.25, 1], opacity: [0.5, 0.1, 0.5] }}
                  transition={{ repeat: Infinity, duration: 2, ease: "easeInOut", delay: 0.3 }}
                  className="absolute w-20 h-20 rounded-full bg-blue-500/30"
                />
                <motion.div
                  animate={{ y: [0, -7, 0] }}
                  transition={{ repeat: Infinity, duration: 1.8, ease: "easeInOut" }}
                  className="relative w-16 h-16 rounded-2xl bg-gradient-to-tr from-blue-600 via-blue-500 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-500/40"
                >
                  <UploadCloud className="w-8 h-8 stroke-[2.2]" />
                </motion.div>
              </div>

              <h3 className="text-lg font-bold text-gray-900 dark:text-white tracking-tight">
                Отпустите файлы для отправки
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5 max-w-xs leading-relaxed">
                Файлы будут автоматически загружены и добавлены в диалог
              </p>

              {/* Supported format badges */}
              <div className="flex flex-wrap items-center justify-center gap-2 mt-5">
                <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-300 border border-blue-200/60 dark:border-blue-900/40 flex items-center gap-1.5">
                  <ImageIcon className="w-3 h-3" />
                  Фото и видео
                </span>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-900/40 flex items-center gap-1.5">
                  <FileIcon className="w-3 h-3" />
                  Документы
                </span>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-300 border border-purple-200/60 dark:border-purple-900/40 flex items-center gap-1.5">
                  <Cloud className="w-3 h-3" />
                  До 100 МБ
                </span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <div 
        className="absolute top-3 left-3 right-3 z-20 isolate px-4 py-3 rounded-[28px] flex items-center justify-between cursor-pointer group"
        onClick={() => { 
          if (isGroup) {
            setShowGroupInfo(true);
          } else if (otherUser) {
            setShowProfile(true); 
          }
        }}
      >
        <div aria-hidden="true" className="glass-bar absolute inset-0 -z-10 rounded-[28px] pointer-events-none" />
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (onClose) onClose();
            }}
            className="sm:hidden p-2 -ml-2 hover:bg-gray-100 dark:hover:bg-[#222] rounded-full transition-colors text-gray-500 flex-shrink-0"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          
          {isGroup ? (
            renderGroupHeaderAvatar()
          ) : (
            <Avatar 
              src={otherUser?.photoURL} 
              className="w-10 h-10 border border-gray-100 dark:border-[#333] shadow-sm group-hover:opacity-80 transition-opacity flex-shrink-0" 
            />
          )}

          <div className="flex-1 min-w-0">
            <h2 className="font-medium text-[#1a1a1a] dark:text-white transition-colors truncate">
              {isGroup ? (currentChat.groupName || 'Групповой чат') : (otherUser ? <UserName user={otherUser} /> : isSaved(chatId) ? 'Избранное' : 'Переписка')}
            </h2>
            <NetworkTitle>
            <AnimatePresence mode="wait">
              {isGroup ? (
                <div className="text-[10px] text-gray-400 font-sans font-medium uppercase tracking-wider flex items-center gap-1.5">
                  <span>{currentChat.participantIds?.length || 0} участников</span>
                  {onlineCount > 0 && (
                    <span className="text-emerald-500 font-semibold">• {onlineCount} в сети</span>
                  )}
                </div>
              ) : isOtherTyping ? (
                <motion.div 
                  key="typing"
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -5 }}
                  className="text-[13px] text-blue-500 font-sans font-medium italic flex items-center gap-1"
                >
                  <span className="text-[10px] text-blue-500 dark:text-blue-400 uppercase tracking-widest font-sans font-bold italic">печатает</span>
                  <span className="flex gap-[2px] mt-1">
                    <motion.span animate={{ opacity: [0.3, 1, 0.3] }} transition={{ repeat: Infinity, duration: 1, delay: 0 }} className="w-1 h-1 bg-blue-500 dark:bg-blue-400 rounded-full" />
                    <motion.span animate={{ opacity: [0.3, 1, 0.3] }} transition={{ repeat: Infinity, duration: 1, delay: 0.2 }} className="w-1 h-1 bg-blue-500 dark:bg-blue-400 rounded-full" />
                    <motion.span animate={{ opacity: [0.3, 1, 0.3] }} transition={{ repeat: Infinity, duration: 1, delay: 0.4 }} className="w-1 h-1 bg-blue-500 dark:bg-blue-400 rounded-full" />
                  </span>
                </motion.div>
              ) : (
                <motion.div 
                  key="status"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <UserStatus 
                    user={otherUser} 
                    className="text-[10px] uppercase tracking-widest font-sans font-semibold inline-block" 
                  />
                </motion.div>
              )}
            </AnimatePresence>
            </NetworkTitle>
          </div>
        </div>
        <div className="relative flex items-center">
          {isGroup && <GroupCallButtons key={chatId} chatId={chatId} members={currentChat.participantIds} />}
          {isGroup ? (
            <button
              onClick={(e) => { e.stopPropagation(); setShowGroupInfo(true); }}
              className="p-2 mr-1 hover:bg-gray-100 dark:hover:bg-[#222] rounded-full transition-colors text-gray-400 hover:text-blue-500"
              title="Информация о группе"
            >
              <Users className="w-5 h-5" />
            </button>
          ) : otherUser && !blocked ? (
            <>
              <button
                type="button"
                aria-label="Позвонить"
                title="Позвонить"
                onClick={(e) => handleStartCall(e, false)}
                className="p-2 mr-1 hover:bg-gray-100 dark:hover:bg-[#222] rounded-full transition-colors text-gray-400 hover:text-green-500"
              >
                <PhoneIcon className="w-5 h-5" />
              </button>
              <button
                type="button"
                aria-label="Видеозвонок"
                title="Видеозвонок"
                onClick={(e) => handleStartCall(e, true)}
                className="p-2 mr-1 hover:bg-gray-100 dark:hover:bg-[#222] rounded-full transition-colors text-gray-400 hover:text-green-500"
              >
                <Video className="w-5 h-5" />
              </button>
            </>
          ) : null}

          <button 
            onClick={(e) => { e.stopPropagation(); setShowMenu(!showMenu); }}
            className="p-2 hover:bg-gray-100 dark:hover:bg-[#222] rounded-full transition-colors text-gray-400"
          >
            <MoreVertical className="w-5 h-5" />
          </button>
          
          <AnimatePresence>
            {showMenu && (
              <>
                <div 
                  className="fixed inset-0 z-40" 
                  onClick={(e) => { e.stopPropagation(); setShowMenu(false); }}
                />
                <motion.div
                  initial={{ opacity: 0, scale: 0.95, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 10 }}
                  className="absolute right-0 top-full mt-2 w-48 bg-white dark:bg-[#1a1a1a] rounded-xl shadow-lg border border-gray-100 dark:border-[#333] overflow-hidden z-50 origin-top-right"
                >
                  {isGroup && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowMenu(false);
                        setShowGroupInfo(true);
                      }}
                      className="w-full text-left px-4 py-3 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#222] transition-colors flex items-center gap-2 border-b border-gray-100 dark:border-[#2a2a2a]"
                    >
                      <Info className="w-4 h-4 text-blue-500" />
                      О группе
                    </button>
                  )}
                  {[
                    { label: 'Поиск', run: () => setSearching(true) },
                    { label: 'Вложения', run: () => setMediaOpen(true) },
                    ...(isAndroidApp()
                      ? [{ label: isLocked(chatId) ? 'Убрать вход по отпечатку' : 'Вход по отпечатку', run: () => void toggleLock(chatId).then((ok) => !ok && setUploadError('Отпечаток не подтверждён. Проверьте, настроена ли блокировка экрана.')) }]
                      : []),
                    {
                      label: muted ? 'Включить уведомления' : 'Выключить уведомления',
                      run: () => user && void setMuted(user.uid, chatId, !muted).catch((e) => setUploadError(`Не удалось: ${e.message}`)),
                    },
                  ].map((entry) => (
                    <button
                      key={entry.label}
                      onClick={(e) => { e.stopPropagation(); setShowMenu(false); entry.run(); }}
                      className="w-full text-left px-4 py-3 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#222] border-b border-gray-100 dark:border-[#2a2a2a]"
                    >
                      {entry.label}
                    </button>
                  ))}
                  {!isGroup && !isSaved(chatId) && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowMenu(false);
                        changeBlock(!blocked);
                      }}
                      className="w-full text-left px-4 py-3 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 border-b border-gray-100 dark:border-[#2a2a2a]"
                    >
                      {blocked ? 'Разблокировать' : 'Заблокировать'}
                    </button>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowMenu(false);
                      handleDeleteChat();
                    }}
                    className="w-full text-left px-4 py-3 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors flex items-center gap-2"
                  >
                    <Trash2 className="w-4 h-4" />
                    {isGroup 
                      ? (user?.uid === currentChat?.createdBy ? 'Удалить группу' : 'Покинуть группу') 
                      : 'Удалить друга'}
                  </button>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>

      <AnimatePresence>
        {showProfile && otherUser && (
          <UserProfileModal user={otherUser} onClose={() => setShowProfile(false)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showGroupInfo && currentChat && (
          <GroupInfoModal
            chat={currentChat}
            onClose={() => setShowGroupInfo(false)}
            onLeaveGroup={() => { if (onClose) onClose(); }}
          />
        )}
      </AnimatePresence>

      {selected && (
        <SelectionBar
          count={chosen.length}
          allMine={chosen.every((m) => m.senderId === user?.uid)}
          onCancel={() => setSelected(null)}
          onCopy={() => {
            void copyText(chosen.map((m) => `${replyNameOf(m)}: ${m.type === 'text' ? m.text : replyPreview(m)}`).join('\n'));
            setSelected(null);
          }}
          onDelete={(all) => void deleteChosen(all)}
        />
      )}
      {!selected && (
        <PinnedBar
          key={chatId}
          pins={pins.filter((p) => !hidden.has(p.id))}
          onJump={jumpToPin}
          onUnpin={(id) => void unpinMessage(chatId, id).catch(console.warn)}
        />
      )}

      {searching && (
        <SearchBar
          messages={messages.filter((m) => !hidden.has(m.id))}
          onJump={jumpToMessage}
          onMore={messages.length >= messageLimit ? () => { skipScrollRef.current = true; setLimitState({ chatId, n: messageLimit + 500 }); } : undefined}
          onClose={() => setSearching(false)}
        />
      )}
      {mediaOpen && user && (
        <MediaDialog
          messages={messages.filter((m) => !hidden.has(m.id))}
          chatId={chatId}
          myId={user.uid}
          onMore={messages.length >= messageLimit ? () => { skipScrollRef.current = true; setLimitState({ chatId, n: messageLimit + 500 }); } : undefined}
          onClose={() => setMediaOpen(false)}
        />
      )}
      {forwarding && user && <ForwardDialog uid={user.uid} onClose={() => setForwarding(null)} onPick={(id) => void forwardTo(id)} />}
      {selected && chosen.length > 0 && (
        <button type="button" onClick={() => setForwarding(chosen)} className="absolute top-[84px] left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-blue-500 text-white text-sm shadow-md">
          Переслать
        </button>
      )}

      {/* Messages */}
      <div
            ref={listRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}
            onLoadCapture={() => {
              // Догрузилась картинка: остаёмся в конце, если были там
              const el = listRef.current;
              if (el && atBottomRef.current) el.scrollTop = el.scrollHeight;
            }}
            className={cn("chat-surface flex-1 min-w-0 overflow-y-auto overflow-x-hidden flex flex-col px-3 sm:px-4 pt-24 space-y-4 bg-[#fafafa] dark:bg-[#080808] custom-scrollbar", "pb-28")}
            style={{ ...(pins.length ? { paddingTop: 152 } : {}), paddingBottom: 112 + ((replyingTo || editing) ? 64 : 0) + ((linkPreview.embed || linkPreview.loading) && pending.length === 0 ? (linkPreview.embed?.image ? 168 : 112) : 0) + (pending.length > 0 ? 96 + Math.min(pending.length, 3) * 70 : 0) }}>
        {messages.length >= messageLimit && (
          <button
            type="button"
            onClick={() => {
              skipScrollRef.current = true;
              setLimitState({ chatId, n: messageLimit + PAGE_SIZE });
            }}
            className="self-center shrink-0 px-4 py-1.5 rounded-full text-xs font-medium bg-black/5 dark:bg-white/10 text-gray-600 dark:text-gray-300 hover:bg-black/10 dark:hover:bg-white/15 transition-colors"
          >
            Показать более ранние сообщения
          </button>
        )}

        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-gray-300 dark:text-gray-700 gap-4">
            <div className="w-20 h-20 rounded-full bg-gray-50 dark:bg-[#111] flex items-center justify-center border border-gray-100 dark:border-[#222] shadow-inner">
              <MessageSquare className="w-8 h-8" />
            </div>
            <p className="italic font-light">Напишите первое сообщение...</p>
          </div>
        ) : (
          messages.filter((m) => !hidden.has(m.id)).map((msg) => {
            // System message render
            if (msg.type === 'system') {
              return (
                <div key={msg.id} className="flex justify-center my-2">
                  <span className="px-3.5 py-1 rounded-full text-xs bg-gray-100 dark:bg-[#1c1c1c] text-gray-600 dark:text-gray-300 border border-gray-200/60 dark:border-[#2e2e2e] shadow-xs text-center font-medium max-w-[90%]">
                    {msg.text}
                  </span>
                </div>
              );
            }

            const isMe = msg.senderId === user?.uid;
            const senderProfile = groupMembersMap[msg.senderId];
            const senderDisplayName = senderProfile?.customName || senderProfile?.displayName || msg.senderName;
            // У текста время стоит в углу рядом с последней строкой, у файлов, фото и голосовых под содержимым
            const embed = sanitizeEmbed(msg.embed);
            const inlineMeta = msg.type !== 'voice' && msg.type !== 'image' && msg.type !== 'file' && !embed;

            return (
              <motion.div
                initial={msg.timestamp?.toMillis?.() < openedAt ? false : { opacity: 0, scale: 0.9, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                key={msg.id}
                id={`msg-${msg.id}`}
                onClickCapture={(e) => {
                  if (!selected) return;
                  e.preventDefault();
                  e.stopPropagation();
                  toggleSelected(msg.id);
                }}
                className={cn(
                  selected && "cursor-pointer rounded-2xl p-1",
                  selected?.has(msg.id) && "bg-blue-500/20 ring-2 ring-blue-500",
                  "group/msg flex flex-col min-w-0 max-w-[85%] sm:max-w-[80%] gap-1",
                  isMe ? "self-end items-end" : "self-start items-start"
                )}
              >
                {!isMe && (
                  <div className="flex items-center gap-1.5 ml-2 select-none">
                    {isGroup && (
                      <Avatar 
                        src={senderProfile?.photoURL} 
                        className="w-4 h-4 rounded-full border border-gray-200 dark:border-[#333]" 
                      />
                    )}
                    <span className="text-[10px] text-gray-400 dark:text-gray-500 uppercase font-sans font-medium">
                      {isGroup 
                        ? senderDisplayName 
                        : (otherUser ? <UserName user={otherUser} fallback={msg.senderName} /> : msg.senderName)}
                    </span>
                  </div>
                )}
                <div
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openMessageMenu(msg, e.clientX, e.clientY);
                  }}
                  onTouchStart={(e) => startLongPress(msg, e)}
                  onTouchMove={cancelLongPress}
                  onTouchEnd={cancelLongPress}
                  onTouchCancel={cancelLongPress}
                  className={cn(
                    "px-3.5 py-2 rounded-2xl shadow-sm text-sm leading-snug relative min-w-0 max-w-full transition-all duration-300",
                    isMe 
                      ? "msg-mine bg-[#1a1a1a] dark:bg-[#e5e5e0] text-white dark:text-black rounded-tr-none shadow-md" 
                      : "msg-theirs bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-[#333] text-gray-800 dark:text-gray-200 rounded-tl-none shadow-sm",
                    (msg.type === 'image' || msg.type === 'voice' || msg.type === 'file') && "p-1.5"
                  )}
                >
                  {msg.replyTo && (
                    <button
                      type="button"
                      onClick={() => jumpToMessage(msg.replyTo!.id)}
                      className="block w-full text-left mb-1.5 pl-2.5 pr-2 py-1 rounded-lg overflow-hidden"
                      style={{ background: 'color-mix(in srgb, currentColor 14%, transparent)', borderLeft: '3px solid currentColor' }}
                    >
                      <span className="block text-[11px] font-semibold opacity-90 truncate">
                        {msg.replyTo.senderId === user?.uid ? 'Вы' : msg.replyTo.senderName}
                      </span>
                      <span className="block text-xs opacity-75 truncate">{msg.replyTo.text}</span>
                    </button>
                  )}
                  {msg.type === 'voice' ? (
                    <VoiceMessage url={msg.url!} duration={msg.duration} isMe={isMe} />
                  ) : msg.type === 'image' || msg.type === 'file' ? (
                    <FileMessage message={msg} chatId={chatId} isMe={isMe} />
                  ) : (
                    <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{msg.forwardedFrom && <span className="block text-[11px] italic opacity-70">Переслано от {msg.forwardedFrom}</span>}<LinkifiedText text={msg.text || ''} /></span>
                  )}
                  {embed && <LinkEmbedCard embed={embed} className="mt-2" />}
                  {msg.reactions && Object.keys(msg.reactions).length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5 mb-3">
                      {REACTIONS.map((emoji) => {
                        const who = Object.entries(msg.reactions!).filter(([, v]) => v === emoji);
                        return who.length ? (
                          <button
                            key={emoji}
                            type="button"
                            onClick={(e) => { e.stopPropagation(); void toggleReaction(chatId, msg, user!.uid, emoji).catch(console.warn); }}
                            className={cn('px-2 py-0.5 rounded-full text-xs bg-gray-500/20', msg.reactions![user!.uid] === emoji && 'ring-1 ring-blue-500')}
                          >
                            {emoji} {who.length}
                          </button>
                        ) : null;
                      })}
                    </div>
                  )}
                  {/* Пустое место под время: если в последней строке текста нет места, время уходит на новую строку */}
                  {inlineMeta && <span aria-hidden="true" className={cn("inline-block h-0 select-none", isMe ? (msg.editedAt ? "w-[88px]" : "w-14") : (msg.editedAt ? "w-[72px]" : "w-10"))} />}
                  <div className={cn(
                    "msg-meta select-none flex flex-row items-center text-[10px] font-sans leading-none gap-1",
                    inlineMeta ? "absolute bottom-[7px] right-3.5" : "justify-end mt-1 text-right",
                    isMe ? "text-white/80 dark:text-black/80" : "text-gray-400 dark:text-gray-500"
                  )}>
                    {msg.editedAt && <span title="Сообщение изменено">изм.</span>}
                    <span>{msg.timestamp && format(msg.timestamp.toDate(), 'HH:mm', { locale: ru })}</span>
                    {isMe && (
                      <MessageStatusIndicator
                        message={msg}
                        currentUserId={user.uid}
                        totalParticipants={currentChat?.participantIds?.length || 2}
                        isDarkBubble={isMe}
                      />
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })
        )}
        {isOtherTyping && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="flex justify-start mt-2 mb-4"
          >
            <TypingIndicator />
          </motion.div>
        )}
        <div ref={scrollRef} />
      </div>

      {/* Input */}
      <div className="absolute bottom-0 left-0 right-0 z-20 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {uploadError && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="mb-2 p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-xl text-xs text-red-600 dark:text-red-400 flex items-center justify-between"
          >
            <span>{uploadError}</span>
            <button type="button" onClick={() => setUploadError(null)} className="p-0.5 hover:text-red-700 dark:hover:text-red-300">
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}

        {!isRecording && !editing && (
          <PendingAttachments
            items={pending}
            onCaption={setCaption}
            onRemove={removePending}
            onAddMore={() => fileInputRef.current?.click()}
            onClear={clearPending}
            onSend={() => handleSend({ preventDefault() {} } as React.FormEvent)}
          />
        )}

        {(linkPreview.embed || linkPreview.loading) && !isRecording && !editing && pending.length === 0 && (
          <div className="mb-2 flex justify-start">
            <LinkEmbedCard embed={linkPreview.embed} loading={linkPreview.loading} onDismiss={linkPreview.dismiss} className="embed-compose" />
          </div>
        )}

        {editing && !isRecording && (
          <div className="relative isolate flex items-center gap-3 mb-2 pl-4 pr-2 py-2 rounded-[22px]">
            <div aria-hidden="true" className="glass-bar absolute inset-0 -z-10 rounded-[22px] pointer-events-none" />
            <Pencil className="w-4 h-4 text-blue-500 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-blue-500 truncate">Редактирование сообщения</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{editing.original}</p>
            </div>
            <button
              type="button"
              onClick={cancelEdit}
              aria-label="Отменить редактирование"
              className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-gray-400 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {replyingTo && !isRecording && (
          <div className="relative isolate flex items-center gap-3 mb-2 pl-4 pr-2 py-2 rounded-[22px]">
            <div aria-hidden="true" className="glass-bar absolute inset-0 -z-10 rounded-[22px] pointer-events-none" />
            <Reply className="w-4 h-4 text-blue-500 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-blue-500 truncate">Ответ: {replyingTo.senderId === user?.uid ? 'себе' : replyingTo.senderName}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{replyingTo.text}</p>
            </div>
            <button
              type="button"
              onClick={() => setReplyingTo(null)}
              aria-label="Отменить ответ"
              className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-gray-400 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {blocked && !isGroup ? (
          <button type="button" onClick={() => changeBlock(false)} className="w-full py-4 rounded-[28px] text-sm font-medium text-blue-500 bg-gray-100 dark:bg-[#1a1a1a]">
            Вы заблокировали пользователя. Разблокировать
          </button>
        ) : isRecording ? (
          <div className="flex items-center gap-3 bg-blue-50 dark:bg-blue-900/10 p-2 rounded-[24px] border border-blue-100 dark:border-blue-900/30 transition-all">
            <div className="flex-1 flex items-center gap-3 px-3">
              <motion.div
                animate={{ opacity: [1, 0.5, 1] }}
                transition={{ repeat: Infinity, duration: 1 }}
                className="w-2.5 h-2.5 rounded-full bg-red-500"
              />
              <span className="text-sm font-medium text-blue-600 dark:text-blue-400">
                {Math.floor(duration / 60)}:{(duration % 60).toString().padStart(2, '0')}
              </span>
              <div className="flex-1 overflow-hidden">
                <motion.div 
                  className="flex gap-1"
                  animate={{ x: [0, -20, 0] }}
                  transition={{ repeat: Infinity, duration: 2 }}
                >
                  {[...Array(20)].map((_, i) => (
                    <div key={i} className="w-1 h-4 bg-blue-300 dark:bg-blue-700/50 rounded-full" />
                  ))}
                </motion.div>
              </div>
            </div>
            <button 
              onClick={cancelRecording}
              className="p-2 text-gray-400 hover:text-red-500 transition-colors"
            >
              <Trash2 className="w-5 h-5" />
            </button>
            <button 
              onClick={handleVoiceSend}
              className="p-3 bg-blue-500 text-white rounded-full hover:bg-blue-600 transition-all shadow-md active:scale-95 flex items-center justify-center"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <form onSubmit={handleSend} data-snow-ledge className="relative isolate flex items-center gap-3 p-2 rounded-[28px] transition-all">
            <div aria-hidden="true" className="glass-bar absolute inset-0 -z-10 rounded-[28px] pointer-events-none" />
            <button type="button" className="p-2 hover:bg-gray-200 dark:hover:bg-[#222] rounded-full text-gray-400 transition-colors">
              <Smile className="w-5 h-5" />
            </button>
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={handleInputChange}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && (replyingTo || editing)) {
                  if (editing) cancelEdit();
                  else setReplyingTo(null);
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend(e as any);
                }
              }}
              placeholder="Напишите сообщение..."
              className="flex-1 min-w-0 w-full bg-transparent border-none outline-none text-base sm:text-sm py-2 dark:text-white"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Прикрепить файл"
              aria-label="Прикрепить файл"
              className={cn(
                "p-2 rounded-full transition-colors shrink-0",
                pending.length > 0 ? "text-blue-500 bg-blue-500/10" : "text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/10"
              )}
            >
              <Paperclip className="w-5 h-5" />
            </button>

            {input.trim() || pending.length > 0 ? (
              <button 
                type="submit" 
                disabled={!input.trim() && pending.length === 0}
                className="p-3 rounded-full transition-all shadow-md active:scale-95 flex items-center justify-center gap-1 min-w-[44px] bg-[#1a1a1a] dark:bg-[#e5e5e0] text-white dark:text-black hover:bg-black dark:hover:bg-white disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
              </button>
            ) : (
              <button 
                type="button"
                onClick={startRecording}
                className="p-3 bg-blue-500 text-white rounded-full hover:bg-blue-600 transition-all shadow-md active:scale-95"
              >
                <Mic className="w-4 h-4" />
              </button>
            )}
          </form>
        )}
      </div>

      <AnimatePresence>
        {ctxMenu && (
          <MessageContextMenu
            key={`${ctxMenu.x}-${ctxMenu.y}`}
            x={ctxMenu.x}
            y={ctxMenu.y}
            items={ctxMenu.items}
            header={ctxMenu.msg && ctxMenu.msg.type !== 'system' && (
              <div className="flex gap-1 px-2 pb-1">
                {REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="w-8 h-8 rounded-full text-lg hover:bg-black/10 dark:hover:bg-white/15"
                    onClick={() => {
                      const target = ctxMenu.msg!;
                      setCtxMenu(null);
                      void toggleReaction(chatId, target, user!.uid, emoji).catch(() => setUploadError('Не удалось поставить реакцию'));
                    }}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
            onClose={() => setCtxMenu(null)}
          />
        )}
      </AnimatePresence>

      {/* Выбор файлов: любые типы, несколько сразу */}
      <input type="file" ref={fileInputRef} onChange={handleFilePick} multiple className="hidden" />
    </div>
  );
}
