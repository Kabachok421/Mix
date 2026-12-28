import { 
  collection, 
  query, 
  where, 
  orderBy, 
  addDoc, 
  serverTimestamp, 
  doc, 
  updateDoc, 
  onSnapshot, 
  getDocs,
  getDoc,
  setDoc,
  deleteDoc,
  limit,
  writeBatch
} from 'firebase/firestore';
import { sendPush } from './pushService';
import { accountRef, codeRef, isFriendCode } from './account';
import { db, auth, handleFirestoreError } from '../lib/firebase';
import { Chat, Message, UserProfile, ChangelogItem } from '../types';
import { sanitizeEmbed } from '../lib/linkUtils';

export const chatService = {
  // Get active chats for current user
  subscribeToChats: (userId: string, callback: (chats: Chat[]) => void) => {
    const q = query(
      collection(db, 'chats'),
      where('participantIds', 'array-contains', userId),
      orderBy('updatedAt', 'desc')
    );

    return onSnapshot(q, (snapshot) => {
      const chats = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      } as Chat));
      callback(chats);
    }, (error) => handleFirestoreError(error, 'list', 'chats'));
  },

  // Subscribe to the last message of a chat dynamically
  subscribeToLastMessage: (chatId: string, callback: (message: Message | null) => void) => {
    const q = query(
      collection(db, 'chats', chatId, 'messages'),
      orderBy('timestamp', 'desc'),
      limit(1)
    );
    return onSnapshot(q, (snapshot) => {
      if (!snapshot.empty) {
        callback({ id: snapshot.docs[0].id, ...snapshot.docs[0].data() } as Message);
      } else {
        callback(null);
      }
    }, (error) => {
      console.warn("Last message listener error:", error);
    });
  },

  // Get messages for a chat
  // Последние `count` сообщений чата в порядке от старых к новым.
  // Раньше запрос брал ПЕРВЫЕ 100 сообщений переписки, и когда их становилось больше, новые переставали появляться в окне чата.
  subscribeToMessages: (chatId: string, callback: (messages: Message[]) => void, count: number = 100) => {
    const q = query(
      collection(db, 'chats', chatId, 'messages'),
      orderBy('timestamp', 'desc'),
      limit(count)
    );

    return onSnapshot(q, (snapshot) => {
      const messages = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      } as Message)).reverse();
      callback(messages);
    }, (error) => handleFirestoreError(error, 'list', `chats/${chatId}/messages`));
  },
  
  sendMessage: async (chatId: string, senderId: string, senderName: string, data: Partial<Message>) => {
    try {
      const messagesRef = collection(db, 'chats', chatId, 'messages');
      const chatRef = doc(db, 'chats', chatId);

      const timestamp = serverTimestamp();
      
      const messageData: any = {
        senderId,
        senderName,
        timestamp,
        type: data.type || 'text',
        readBy: [senderId],
        deliveredTo: [senderId]
      };
      
      if (data.text) messageData.text = data.text;
      if (data.url) messageData.url = data.url;
      if (data.thumbnail) messageData.thumbnail = data.thumbnail;
      if (data.fileName) messageData.fileName = data.fileName;
      if (data.fileSize) messageData.fileSize = data.fileSize;
      if (data.duration) messageData.duration = data.duration;
      if (data.mimeType) messageData.mimeType = String(data.mimeType).slice(0, 120);
      if (data.forwardedFrom) messageData.forwardedFrom = String(data.forwardedFrom).slice(0, 60);
      if (data.p2p) messageData.p2p = true; // файл передаётся напрямую между устройствами, в сообщении только описание
      const embed = sanitizeEmbed(data.embed);
      if (embed) messageData.embed = embed;
      if (data.replyTo) {
        messageData.replyTo = {
          id: String(data.replyTo.id).slice(0, 128),
          senderId: data.replyTo.senderId,
          senderName: String(data.replyTo.senderName || '').slice(0, 60),
          text: String(data.replyTo.text || '').slice(0, 120),
          type: data.replyTo.type || 'text',
        };
      }

      const messageRef = await addDoc(messagesRef, messageData);
      void sendPush({ chatId, messageId: messageRef.id });

      let lastMessageText = '';
      switch (messageData.type) {
        case 'image': lastMessageText = '📷 Фото'; break;
        case 'voice': lastMessageText = '🎤 Голосовое сообщение'; break;
        case 'file': lastMessageText = `📁 ${messageData.fileName || 'Файл'}`; break;
        default: lastMessageText = messageData.text || '';
      }

      try {
        await updateDoc(chatRef, {
          lastMessage: lastMessageText,
          lastMessageSenderId: senderId,
          lastMessageSenderName: senderName,
          updatedAt: timestamp
        });
      } catch (updateErr) {
        console.warn('Could not update chat lastMessage summary:', updateErr);
      }
      return messageRef.id;
    } catch (error) {
      handleFirestoreError(error, 'create', `chats/${chatId}/messages`);
    }
  },

  // Mark messages as read by current user
  // Изменение текста своего сообщения. Сервер разрешает это только автору и только в течение 10 минут.
  editMessage: async (chatId: string, messageId: string, newText: string, isLastMessage: boolean) => {
    const text = newText.trim();
    if (!text) throw new Error('Сообщение не может быть пустым');
    if (text.length > 5000) throw new Error('Сообщение длиннее 5000 символов');
    try {
      await updateDoc(doc(db, 'chats', chatId, 'messages', messageId), { text, editedAt: serverTimestamp() });
    } catch (error) {
      console.warn('Message edit failed', error);
      throw new Error('Не удалось изменить сообщение. Возможно, прошло больше 10 минут');
    }
    if (isLastMessage) {
      // Подпись в списке чатов обновляем, только если изменили последнее сообщение
      try {
        await updateDoc(doc(db, 'chats', chatId), { lastMessage: text, updatedAt: serverTimestamp() });
      } catch (e) {
        console.warn('Could not update chat lastMessage after edit:', e);
      }
    }
  },

  markMessagesAsRead: async (chatId: string, currentUserId: string, messages: Message[]) => {
    try {
      const unreadMessages = messages.filter(
        msg => msg.id && msg.senderId !== currentUserId && (!msg.readBy || !msg.readBy.includes(currentUserId))
      );

      if (unreadMessages.length === 0) return;

      const updatePromises = unreadMessages.map(async (msg) => {
        try {
          const msgRef = doc(db, 'chats', chatId, 'messages', msg.id);
          const currentReadBy = Array.isArray(msg.readBy) ? msg.readBy : [];
          const currentDeliveredTo = Array.isArray(msg.deliveredTo) ? msg.deliveredTo : [];
          
          const newReadBy = currentReadBy.includes(currentUserId) ? currentReadBy : [...currentReadBy, currentUserId];
          const newDeliveredTo = currentDeliveredTo.includes(currentUserId) ? currentDeliveredTo : [...currentDeliveredTo, currentUserId];
          
          await updateDoc(msgRef, {
            readBy: newReadBy,
            deliveredTo: newDeliveredTo
          });
        } catch (err) {
          console.warn('Failed to mark message as read:', msg.id, err);
        }
      });

      await Promise.all(updatePromises);
    } catch (e) {
      console.warn('Error marking messages as read:', e);
    }
  },

  // Mark messages as delivered to current user
  markMessagesAsDelivered: async (chatId: string, currentUserId: string, messages: Message[]) => {
    try {
      const undeliveredMessages = messages.filter(
        msg => msg.id && msg.senderId !== currentUserId && (!msg.deliveredTo || !msg.deliveredTo.includes(currentUserId))
      );

      if (undeliveredMessages.length === 0) return;

      const updatePromises = undeliveredMessages.map(async (msg) => {
        try {
          const msgRef = doc(db, 'chats', chatId, 'messages', msg.id);
          const currentDeliveredTo = Array.isArray(msg.deliveredTo) ? msg.deliveredTo : [];
          if (!currentDeliveredTo.includes(currentUserId)) {
            await updateDoc(msgRef, {
              deliveredTo: [...currentDeliveredTo, currentUserId]
            });
          }
        } catch (err) {
          console.warn('Failed to mark message as delivered:', msg.id, err);
        }
      });

      await Promise.all(updatePromises);
    } catch (e) {
      console.warn('Error marking messages as delivered:', e);
    }
  },

  // Create a new group chat
  createGroupChat: async (
    currentUserId: string,
    creatorName: string,
    groupName: string,
    groupAvatar: string,
    memberUserIds: string[]
  ): Promise<string> => {
    try {
      const allParticipantIds = Array.from(new Set([currentUserId, ...memberUserIds]));
      const chatId = `group_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const chatRef = doc(db, 'chats', chatId);

      const timestamp = serverTimestamp();
      await setDoc(chatRef, {
        isGroup: true,
        groupName: groupName.trim(),
        groupAvatar: groupAvatar || '',
        createdBy: currentUserId,
        adminIds: [currentUserId],
        participantIds: allParticipantIds,
        lastMessage: `Группа «${groupName.trim()}» создана`,
        lastMessageSenderId: currentUserId,
        lastMessageSenderName: creatorName,
        updatedAt: timestamp
      });

      // Add system message into the chat
      const messagesRef = collection(db, 'chats', chatId, 'messages');
      await addDoc(messagesRef, {
        senderId: currentUserId,
        senderName: creatorName,
        timestamp,
        type: 'system',
        text: `${creatorName} создал(а) группу «${groupName.trim()}»`,
        readBy: [currentUserId],
        deliveredTo: [currentUserId]
      });

      return chatId;
    } catch (error) {
      handleFirestoreError(error, 'create', 'chats');
      throw error;
    }
  },

  // Update group chat info (e.g. name, avatar, or participants)
  updateGroupChat: async (
    chatId: string,
    data: {
      groupName?: string;
      groupAvatar?: string;
      participantIds?: string[];
      adminIds?: string[];
      systemMessage?: string;
      senderId?: string;
      senderName?: string;
    }
  ) => {
    try {
      const chatRef = doc(db, 'chats', chatId);
      const updateData: any = {
        updatedAt: serverTimestamp()
      };
      if (data.groupName !== undefined) updateData.groupName = data.groupName.trim();
      if (data.groupAvatar !== undefined) updateData.groupAvatar = data.groupAvatar;
      if (data.participantIds !== undefined) updateData.participantIds = data.participantIds;
      if (data.adminIds !== undefined) updateData.adminIds = data.adminIds;
      if (data.systemMessage) {
        updateData.lastMessage = data.systemMessage;
        updateData.lastMessageSenderId = data.senderId;
        updateData.lastMessageSenderName = data.senderName;
      }

      await updateDoc(chatRef, updateData);

      if (data.systemMessage && data.senderId) {
        const messagesRef = collection(db, 'chats', chatId, 'messages');
        await addDoc(messagesRef, {
          senderId: data.senderId,
          senderName: data.senderName || 'Система',
          timestamp: serverTimestamp(),
          type: 'system',
          text: data.systemMessage,
          readBy: [data.senderId],
          deliveredTo: [data.senderId]
        });
      }
    } catch (error) {
      handleFirestoreError(error, 'update', `chats/${chatId}`);
      throw error;
    }
  },

  // Subscribe to single chat document
  subscribeToChat: (chatId: string, callback: (chat: Chat | null) => void) => {
    const chatRef = doc(db, 'chats', chatId);
    return onSnapshot(chatRef, (docSnap) => {
      if (docSnap.exists()) {
        callback({ id: docSnap.id, ...docSnap.data() } as Chat);
      } else {
        callback(null);
      }
    }, (error) => {
      console.warn('Error subscribing to chat:', error);
    });
  },

  // Find or create a chat with another user
  getOrCreateChat: async (currentUserId: string, targetUserId: string) => {
    try {
      // Sort IDs to ensure unique chat between two users
      const participantIds = [currentUserId, targetUserId].sort();
      const chatId = participantIds.join('_');
      
      const chatRef = doc(db, 'chats', chatId);
      const chatDoc = await getDoc(chatRef);

      if (!chatDoc.exists()) {
        await setDoc(chatRef, {
          participantIds,
          updatedAt: serverTimestamp(),
          lastMessage: 'Chat started'
        });
      }
      
      return chatId;
    } catch (error) {
      handleFirestoreError(error, 'write', 'chats');
    }
  },

  // Search users by username
    // Найти человека можно только по точному коду друга
    searchUsers: async (input: string, currentUserId: string) => {
    const code = input.trim().toUpperCase();
    if (!isFriendCode(code)) return [];
    try {
      const uid = (await getDoc(codeRef(code))).data()?.uid as string | undefined;
      if (!uid || uid === currentUserId) return [];
      const snap = await getDoc(doc(db, 'users', uid));
      return snap.exists() ? [{ uid: snap.id, ...snap.data() } as UserProfile] : [];
    } catch (error) {
      handleFirestoreError(error, 'get', 'friendCodes');
    }
  },

  // Друзья: те, с кем уже есть личный чат. Только их можно добавлять в группы.
  getFriends: async (userId: string) => {
    try {
      const chats = await getDocs(query(collection(db, 'chats'), where('participantIds', 'array-contains', userId)));
      const ids = new Set<string>();
      chats.docs.forEach(c => {
        const data = c.data();
        if (!data.isGroup) (data.participantIds as string[]).forEach(id => id !== userId && ids.add(id));
      });
      const snaps = await Promise.all([...ids].map(id => getDoc(doc(db, 'users', id))));
      return snaps.filter(s => s.exists()).map(s => ({ uid: s.id, ...s.data() } as UserProfile));
    } catch (error) {
      handleFirestoreError(error, 'list', 'chats');
    }
  },

  // Только для админ-панели: правила не дают остальным читать список пользователей
  getAllUsers: async () => {
    try {
      const snapshot = await getDocs(query(collection(db, 'users'), limit(500)));
      return await Promise.all(snapshot.docs.map(async d => {
        const account = await getDoc(accountRef(d.id));
        return { uid: d.id, ...d.data(), ...account.data() } as UserProfile;
      }));
    } catch (error) {
      handleFirestoreError(error, 'list', 'users');
    }
  },

  updateUserAdmin: async (userId: string, data: Partial<UserProfile>) => {
    try {
      const userRef = doc(db, 'users', userId);
      await updateDoc(userRef, data);
    } catch (error) {
      handleFirestoreError(error, 'update', 'users');
    }
  },
  // Subscribe to user profile (status, lastSeen, etc)
  subscribeToUserProfile: (userId: string, callback: (profile: UserProfile | null) => void) => {
    const docRef = doc(db, 'users', userId);
    return onSnapshot(docRef, (docSnap) => {
      if (docSnap.exists()) {
        callback({ uid: docSnap.id, ...docSnap.data() } as UserProfile);
      } else {
        callback(null);
      }
    }, (error) => {
      const errInfo = {
        error: error instanceof Error ? error.message : String(error),
        authInfo: { userId: auth.currentUser?.uid },
        operationType: 'get',
        path: `users/${userId}`
      };
      console.error('Firestore Error: ', JSON.stringify(errInfo));
    });
  },

  // Get user profile
  getUserProfile: async (userId: string) => {
    try {
      const docRef = doc(db, 'users', userId);
      const docSnap = await getDoc(docRef);
      if (docSnap.exists()) {
        return { uid: docSnap.id, ...docSnap.data() } as UserProfile;
      }
      return null;
    } catch (error) {
      handleFirestoreError(error, 'get', `users/${userId}`);
    }
  },

  // Typing indicator
  setTypingStatus: async (chatId: string, userId: string, isTyping: boolean) => {
    try {
      const typingRef = doc(db, 'chats', chatId, 'typing', userId);
      await setDoc(typingRef, {
        isTyping,
        updatedAt: serverTimestamp()
      });
    } catch (error) {
      // Typing errors are non-critical, usually silented in production
      console.error('Typing indicator error:', error);
    }
  },

  subscribeToTyping: (chatId: string, otherUserId: string, callback: (isTyping: boolean) => void) => {
    const typingRef = doc(db, 'chats', chatId, 'typing', otherUserId);
    return onSnapshot(typingRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        // Check if the typing indicator is recent (within 10 seconds)
        const isRecent = data.updatedAt && (Date.now() - data.updatedAt.toMillis() < 10000);
        callback(data.isTyping && isRecent);
      } else {
        callback(false);
      }
    }, (error) => {
      console.warn("Typing listener error:", error);
    });
  },

  deleteMessage: async (chatId: string, messageId: string) => {
    try {
      const msgRef = doc(db, 'chats', chatId, 'messages', messageId);
      await deleteDoc(msgRef);

      // Query the latest message to update the chat's lastMessage
      const q = query(
        collection(db, 'chats', chatId, 'messages'),
        orderBy('timestamp', 'desc'),
        limit(2)
      );
      const snapshot = await getDocs(q);
      const validDocs = snapshot.docs.filter(d => d.id !== messageId);
      
      const chatRef = doc(db, 'chats', chatId);
      if (validDocs.length > 0) {
        const lastMsgData = validDocs[0].data();
        let lastMessageText = '';
        switch (lastMsgData.type) {
          case 'image': lastMessageText = '📷 Фото'; break;
          case 'voice': lastMessageText = '🎤 Голосовое сообщение'; break;
          case 'file': lastMessageText = `📁 ${lastMsgData.fileName || 'Файл'}`; break;
          default: lastMessageText = lastMsgData.text || '';
        }
        await updateDoc(chatRef, {
          lastMessage: lastMessageText,
          lastMessageSenderId: lastMsgData.senderId,
          updatedAt: serverTimestamp()
        });
      } else {
        await updateDoc(chatRef, {
          lastMessage: '',
          lastMessageSenderId: null,
          updatedAt: serverTimestamp()
        });
      }
    } catch (error) {
      handleFirestoreError(error, 'delete', `chats/${chatId}/messages/${messageId}`);
    }
  },

  deleteChat: async (chatId: string) => {
    try {
      const chatRef = doc(db, 'chats', chatId);
      await deleteDoc(chatRef);
    } catch (error) {
      handleFirestoreError(error, 'delete', `chats/${chatId}`);
    }
  },

  deleteUserAdmin: async (userId: string) => {
    try {
      const code = (await getDoc(accountRef(userId))).data()?.friendCode;
      const batch = writeBatch(db);
      if (code && isFriendCode(code)) batch.delete(codeRef(code));
      batch.delete(accountRef(userId));
      batch.delete(doc(db, 'users', userId));
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, 'delete', `users/${userId}`);
    }
  },

  getAllGroupChats: async (): Promise<Chat[]> => {
    try {
      const q = query(collection(db, 'chats'), limit(300));
      const snapshot = await getDocs(q);
      const chats = snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() } as Chat))
        .filter(c => c.isGroup);
      return chats;
    } catch (error) {
      handleFirestoreError(error, 'list', 'chats');
      return [];
    }
  },

  getChangelogs: async (): Promise<ChangelogItem[]> => {
    try {
      const q = query(
        collection(db, 'changelogs'),
        orderBy('createdAt', 'desc'),
        limit(50)
      );
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ id: d.id, ...d.data() } as ChangelogItem));
    } catch (error) {
      handleFirestoreError(error, 'list', 'changelogs');
      return [];
    }
  },

  subscribeToChangelogs: (callback: (items: ChangelogItem[]) => void) => {
    const q = query(
      collection(db, 'changelogs'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    return onSnapshot(q, (snap) => {
      const items = snap.docs.map(d => ({ id: d.id, ...d.data() } as ChangelogItem));
      callback(items);
    }, (error) => {
      console.warn("Changelogs listener error:", error);
    });
  },

  addChangelog: async (data: { version: string; title: string; content: string; authorName?: string; broadcastToChats?: boolean }) => {
    try {
      const changelogCol = collection(db, 'changelogs');
      const docRef = await addDoc(changelogCol, {
        version: data.version.trim(),
        title: data.title.trim(),
        content: data.content.trim(),
        authorName: data.authorName || 'Администрация',
        createdBy: auth.currentUser?.uid || 'admin',
        createdAt: serverTimestamp()
      });

      // If requested, broadcast to group chats as system announcement
      if (data.broadcastToChats && auth.currentUser) {
        try {
          const chatsQ = query(collection(db, 'chats'), limit(50));
          const snap = await getDocs(chatsQ);
          const groupChats = snap.docs.filter(d => d.data().isGroup);
          
          for (const gDoc of groupChats) {
            const msgsCol = collection(db, 'chats', gDoc.id, 'messages');
            await addDoc(msgsCol, {
              senderId: auth.currentUser.uid,
              senderName: 'Система',
              type: 'system',
              text: `📢 Обновление мессенджера (${data.version}): ${data.title}\n${data.content}`,
              timestamp: serverTimestamp(),
              readBy: [auth.currentUser.uid]
            });
            await updateDoc(doc(db, 'chats', gDoc.id), {
              lastMessage: `📢 Обновление (${data.version}): ${data.title}`,
              lastMessageSenderId: auth.currentUser.uid,
              lastMessageSenderName: 'Система',
              updatedAt: serverTimestamp()
            });
          }
        } catch (bErr) {
          console.warn("Broadcast announcement error:", bErr);
        }
      }

      return docRef.id;
    } catch (error) {
      handleFirestoreError(error, 'create', 'changelogs');
    }
  },

  deleteChangelog: async (id: string) => {
    try {
      const docRef = doc(db, 'changelogs', id);
      await deleteDoc(docRef);
    } catch (error) {
      handleFirestoreError(error, 'delete', `changelogs/${id}`);
    }
  }
};
