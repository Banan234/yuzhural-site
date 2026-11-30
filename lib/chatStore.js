// Файл хранит диалоги сайта в памяти или JSON-файле и умеет связывать их с внешними manager-уведомлениями.

import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';
import { messages } from '../shared/messages.js';
import { acquirePriceImportLock as acquireFileLock } from '../scripts/lib/importLock.js';

const DEFAULT_CHAT_RETENTION_DAYS = 90;
const DEFAULT_MAX_CONVERSATIONS = 1_000;
const DEFAULT_MAX_MESSAGES_PER_CONVERSATION = 200;

function nowIso() {
  return new Date().toISOString();
}

function createMessage(role, text, meta = {}) {
  return {
    id: crypto.randomUUID(),
    role,
    text,
    createdAt: nowIso(),
    ...meta,
  };
}

function createGreetingMessage() {
  return {
    id: 'greeting',
    role: 'manager',
    text: messages.text.chatGreeting,
    createdAt: null,
  };
}

function createConversationRecord({
  customerPhone = '',
  customerName = '',
  source = '',
  consentEvidence = null,
  initialMessage,
}) {
  const createdAt = nowIso();

  return {
    id: crypto.randomUUID(),
    customerToken: crypto.randomBytes(16).toString('hex'),
    customerPhone,
    customerName: customerName || '',
    source: source || '',
    consentEvidence,
    createdAt,
    updatedAt: createdAt,
    managerNotifications: [],
    messages: [
      createGreetingMessage(),
      createMessage('customer', initialMessage, {
        managerDelivery: {
          status: 'pending',
          notifiedAt: null,
        },
      }),
    ],
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createInitialState() {
  return {
    conversations: [],
    manager: {
      processedEventIds: [],
    },
  };
}

function parseInteger(value, fallback, { min = 1, max = Infinity } = {}) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.floor(parsed), min), max);
}

function parseStoreOptions(options = {}) {
  return {
    retentionDays: parseInteger(
      options.retentionDays,
      DEFAULT_CHAT_RETENTION_DAYS,
      { min: 1, max: 3650 }
    ),
    maxConversations: parseInteger(
      options.maxConversations,
      DEFAULT_MAX_CONVERSATIONS,
      { min: 1, max: 100_000 }
    ),
    maxMessagesPerConversation: parseInteger(
      options.maxMessagesPerConversation,
      DEFAULT_MAX_MESSAGES_PER_CONVERSATION,
      { min: 2, max: 10_000 }
    ),
  };
}

function normalizeManagerNotifications(conversation) {
  const notifications = Array.isArray(conversation.managerNotifications)
    ? conversation.managerNotifications
    : (Array.isArray(conversation.telegramNotifications)
        ? conversation.telegramNotifications.map((item) => ({
            channel: 'telegram',
            peerId: item?.chatId,
            messageId: item?.messageId,
            createdAt: item?.createdAt,
          }))
        : []);
  return notifications
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      channel: String(item.channel || 'generic').trim() || 'generic',
      peerId: String(item.peerId || item.chatId || ''),
      messageId: Number(item.messageId) || 0,
      conversationMessageId: Number(item.conversationMessageId) || 0,
      createdAt: String(item.createdAt || nowIso()),
    }))
    .filter((item) => item.peerId && (item.messageId > 0 || item.conversationMessageId > 0));
}

function normalizeManagerMeta(message) {
  const { managerMeta, telegram } = message;
  const current = managerMeta && typeof managerMeta === 'object';
  const metadata = current ? managerMeta : telegram;
  if (!metadata || typeof metadata !== 'object') return undefined;
  return {
    channel: current
      ? String(metadata.channel || 'generic').trim() || 'generic'
      : 'telegram',
    eventId: current ? String(metadata.eventId || '').trim() : '',
    peerId: String((current && metadata.peerId) || metadata.chatId || ''),
    messageId: Number(metadata.messageId) || 0,
    conversationMessageId: current ? Number(metadata.conversationMessageId) || 0 : 0,
    fromId: String(metadata.fromId || ''),
    username: String(metadata.username || ''),
    name: String(metadata.name || ''),
  };
}

function normalizeMessage(message) {
  const delivery = message.managerDelivery && typeof message.managerDelivery === 'object'
    ? message.managerDelivery
    : {};
  return {
    id: String(message.id || crypto.randomUUID()),
    role: message.role === 'manager' ? 'manager' : 'customer',
    text: String(message.text || ''),
    createdAt: message.createdAt == null ? null : String(message.createdAt || ''),
    managerDelivery: message.role === 'customer'
      ? {
          status: String(delivery.status || '').trim() === 'pending' ? 'pending' : 'sent',
          notifiedAt: delivery.notifiedAt ? String(delivery.notifiedAt) : null,
        }
      : undefined,
    managerMeta: normalizeManagerMeta(message),
  };
}

function normalizeConversation(conversation) {
  const messages = Array.isArray(conversation.messages)
    ? conversation.messages
        .filter((message) => message && typeof message === 'object')
        .map(normalizeMessage)
    : [createGreetingMessage()];
  return {
    id: String(conversation.id || ''),
    customerToken: String(conversation.customerToken || ''),
    customerPhone: String(conversation.customerPhone || ''),
    customerName: String(conversation.customerName || ''),
    source: String(conversation.source || ''),
    consentEvidence: conversation.consentEvidence || null,
    createdAt: String(conversation.createdAt || nowIso()),
    updatedAt: String(conversation.updatedAt || conversation.createdAt || nowIso()),
    managerNotifications: normalizeManagerNotifications(conversation),
    messages,
  };
}

function normalizeState(raw) {
  const state = raw && typeof raw === 'object' ? raw : {};
  const conversations = Array.isArray(state.conversations) ? state.conversations : [];
  const processedEventIds = Array.isArray(state.manager?.processedEventIds)
    ? state.manager.processedEventIds.map((value) => String(value || '').trim())
    : Array.isArray(state.telegram?.processedUpdateIds)
      ? state.telegram.processedUpdateIds.map((value) => String(Number(value) || '').trim())
      : [];
  return {
    conversations: conversations
      .filter((entry) => entry && typeof entry === 'object')
      .map(normalizeConversation)
      .filter((entry) => entry.id && entry.customerToken && entry.messages.length > 0),
    manager: { processedEventIds: processedEventIds.filter(Boolean).slice(-500) },
  };
}

function toCustomerConversation(conversation) {
  return {
    id: conversation.id,
    customerName: conversation.customerName,
    source: conversation.source,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    messages: conversation.messages.map((message) => ({
      id: message.id,
      role: message.role,
      text: message.text,
      createdAt: message.createdAt,
    })),
  };
}

function findConversation(state, conversationId) {
  return (
    state.conversations.find((entry) => entry.id === conversationId) || null
  );
}

function normalizeManagerEventId(value) {
  return String(value || '')
    .trim()
    .slice(0, 200);
}

function isDuplicateManagerMessage(existingMessage, incomingMeta = {}) {
  if (
    !existingMessage ||
    existingMessage.role !== 'manager' ||
    !existingMessage.managerMeta ||
    typeof existingMessage.managerMeta !== 'object'
  ) {
    return false;
  }

  const existingEventId = normalizeManagerEventId(
    existingMessage.managerMeta.eventId
  );
  const incomingEventId = normalizeManagerEventId(incomingMeta.eventId);
  if (
    existingEventId &&
    incomingEventId &&
    existingEventId === incomingEventId
  ) {
    return true;
  }

  const existingChannel =
    String(existingMessage.managerMeta.channel || 'generic').trim() ||
    'generic';
  const incomingChannel =
    String(incomingMeta.channel || 'generic').trim() || 'generic';
  const existingPeerId = String(existingMessage.managerMeta.peerId || '');
  const incomingPeerId = String(incomingMeta.peerId || '');
  const existingMessageId = Number(existingMessage.managerMeta.messageId) || 0;
  const incomingMessageId = Number(incomingMeta.messageId) || 0;
  const existingConversationMessageId =
    Number(existingMessage.managerMeta.conversationMessageId) || 0;
  const incomingConversationMessageId =
    Number(incomingMeta.conversationMessageId) || 0;

  if (
    existingChannel !== incomingChannel ||
    !existingPeerId ||
    existingPeerId !== incomingPeerId
  ) {
    return false;
  }

  return Boolean(
    (incomingConversationMessageId > 0 &&
      existingConversationMessageId === incomingConversationMessageId) ||
    (incomingMessageId > 0 && existingMessageId === incomingMessageId)
  );
}

function pruneState(state, options) {
  const retentionMs = options.retentionDays * 24 * 60 * 60 * 1000;
  const cutoffTs = Date.now() - retentionMs;

  state.conversations = state.conversations
    .filter((conversation) => {
      const updatedTs = Date.parse(
        conversation.updatedAt || conversation.createdAt
      );
      return Number.isFinite(updatedTs) && updatedTs >= cutoffTs;
    })
    .sort((a, b) => {
      const aTs = Date.parse(a.updatedAt || a.createdAt || 0);
      const bTs = Date.parse(b.updatedAt || b.createdAt || 0);
      return aTs - bTs;
    })
    .slice(-options.maxConversations)
    .map((conversation) => {
      conversation.messages = conversation.messages.slice(
        -options.maxMessagesPerConversation
      );
      conversation.managerNotifications =
        conversation.managerNotifications.slice(-50);
      return conversation;
    });

  return state;
}

function createStore({
  readState,
  writeState,
  storeOptions,
  withWriteLock = (task) => task(),
}) {
  const options = parseStoreOptions(storeOptions);
  let queue = Promise.resolve();

  function runExclusive(task) {
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async function mutate(mutator) {
    return runExclusive(() =>
      withWriteLock(async () => {
        const state = pruneState(normalizeState(await readState()), options);
        const result = await mutator(state);
        pruneState(state, options);
        await writeState(state);
        return result;
      })
    );
  }

  async function read() {
    return pruneState(normalizeState(await readState()), options);
  }

  return {
    async createConversation(payload) {
      return mutate(async (state) => {
        const conversation = createConversationRecord(payload);
        state.conversations.push(conversation);
        return {
          conversation: clone(conversation),
          customerConversation: toCustomerConversation(conversation),
          customerToken: conversation.customerToken,
        };
      });
    },

    async listConversations() {
      const state = await read();
      return state.conversations
        .map(({ id, customerName, customerPhone, updatedAt, messages }) => {
          const lastMessage = messages.at(-1);
          return {
            id,
            customerName,
            customerPhone,
            updatedAt,
            lastMessage: lastMessage?.text.slice(0, 160) ?? '',
            awaitingReply: lastMessage?.role === 'customer',
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    async getConversation(conversationId) {
      const state = await read();
      const conversation = findConversation(state, conversationId);
      return conversation ? clone(conversation) : null;
    },

    async getConversationForCustomer(conversationId, token) {
      const state = await read();
      const conversation = findConversation(state, conversationId);
      if (!conversation || conversation.customerToken !== token) {
        return null;
      }
      return toCustomerConversation(conversation);
    },

    async appendCustomerMessage(conversationId, token, text) {
      return mutate(async (state) => {
        const conversation = findConversation(state, conversationId);
        if (!conversation || conversation.customerToken !== token) {
          return null;
        }

        conversation.messages.push(
          createMessage('customer', text, {
            managerDelivery: {
              status: 'pending',
              notifiedAt: null,
            },
          })
        );
        conversation.updatedAt = nowIso();

        return {
          conversation: clone(conversation),
          customerConversation: toCustomerConversation(conversation),
        };
      });
    },

    async appendManagerMessage(conversationId, text, managerMeta = null) {
      return mutate(async (state) => {
        const conversation = findConversation(state, conversationId);
        if (!conversation) {
          return null;
        }

        const normalizedManagerMeta = managerMeta
          ? {
              ...managerMeta,
              channel:
                String(managerMeta.channel || 'generic').trim() || 'generic',
              eventId: normalizeManagerEventId(managerMeta.eventId),
              peerId: String(managerMeta.peerId || ''),
              messageId: Number(managerMeta.messageId) || 0,
              conversationMessageId:
                Number(managerMeta.conversationMessageId) || 0,
            }
          : null;

        if (
          normalizedManagerMeta &&
          conversation.messages.some((message) =>
            isDuplicateManagerMessage(message, normalizedManagerMeta)
          )
        ) {
          return {
            conversation: clone(conversation),
            customerConversation: toCustomerConversation(conversation),
          };
        }

        conversation.messages.push(
          createMessage(
            'manager',
            text,
            normalizedManagerMeta
              ? {
                  managerMeta: normalizedManagerMeta,
                }
              : {}
          )
        );
        conversation.updatedAt = nowIso();

        return {
          conversation: clone(conversation),
          customerConversation: toCustomerConversation(conversation),
        };
      });
    },

    async registerManagerNotification(conversationId, notification) {
      return mutate(async (state) => {
        const conversation = findConversation(state, conversationId);
        if (!conversation) return null;

        const entry = {
          channel:
            String(notification.channel || 'generic').trim() || 'generic',
          peerId: String(notification.peerId || notification.chatId || ''),
          messageId: Number(notification.messageId) || 0,
          conversationMessageId:
            Number(notification.conversationMessageId) || 0,
          createdAt: nowIso(),
        };

        const alreadyRegistered = conversation.managerNotifications.some(
          (item) =>
            item.channel === entry.channel &&
            item.peerId === entry.peerId &&
            item.messageId === entry.messageId &&
            item.conversationMessageId === entry.conversationMessageId
        );

        if (!alreadyRegistered) {
          conversation.managerNotifications.push(entry);
        }
        conversation.managerNotifications =
          conversation.managerNotifications.slice(-50);
        conversation.updatedAt = nowIso();

        return clone(conversation);
      });
    },

    async findConversationByManagerNotification({
      channel = 'generic',
      peerId,
      messageId,
      conversationMessageId,
    }) {
      const state = await read();
      const normalizedChannel =
        String(channel || 'generic').trim() || 'generic';
      const normalizedPeerId = String(peerId || '');
      const normalizedMessageId = Number(messageId) || 0;
      const normalizedConversationMessageId =
        Number(conversationMessageId) || 0;
      const conversation =
        state.conversations.find((entry) =>
          entry.managerNotifications.some(
            (item) =>
              item.channel === normalizedChannel &&
              item.peerId === normalizedPeerId &&
              ((normalizedConversationMessageId > 0 &&
                item.conversationMessageId ===
                  normalizedConversationMessageId) ||
                (normalizedMessageId > 0 &&
                  item.messageId === normalizedMessageId))
          )
        ) || null;

      return conversation ? clone(conversation) : null;
    },

    async getPendingCustomerMessages(conversationId = null, limit = 20) {
      const state = await read();
      const maxItems = parseInteger(limit, 20, { min: 1, max: 500 });
      const conversations = conversationId
        ? state.conversations.filter((entry) => entry.id === conversationId)
        : state.conversations;

      const pending = [];
      for (const conversation of conversations) {
        for (const message of conversation.messages) {
          if (
            message.role === 'customer' &&
            message.managerDelivery?.status === 'pending'
          ) {
            pending.push({
              conversation: clone(conversation),
              message: clone(message),
            });
          }

          if (pending.length >= maxItems) {
            return pending;
          }
        }
      }

      return pending;
    },

    async markCustomerMessageNotified(
      conversationId,
      customerMessageId,
      notification = null
    ) {
      return mutate(async (state) => {
        const conversation = findConversation(state, conversationId);
        if (!conversation) return null;

        const message = conversation.messages.find(
          (entry) => entry.id === customerMessageId && entry.role === 'customer'
        );
        if (!message) return null;

        if (message.managerDelivery?.status === 'sent') {
          return clone(conversation);
        }

        message.managerDelivery = {
          status: 'sent',
          notifiedAt: nowIso(),
        };

        if (notification) {
          const entry = {
            channel:
              String(notification.channel || 'generic').trim() || 'generic',
            peerId: String(notification.peerId || notification.chatId || ''),
            messageId: Number(notification.messageId) || 0,
            conversationMessageId:
              Number(notification.conversationMessageId) || 0,
            createdAt: nowIso(),
          };
          const alreadyRegistered = conversation.managerNotifications.some(
            (item) =>
              item.channel === entry.channel &&
              item.peerId === entry.peerId &&
              item.messageId === entry.messageId &&
              item.conversationMessageId === entry.conversationMessageId
          );

          if (!alreadyRegistered) {
            conversation.managerNotifications.push(entry);
          }
          conversation.managerNotifications =
            conversation.managerNotifications.slice(-50);
        }

        conversation.updatedAt = nowIso();
        return clone(conversation);
      });
    },

    async markManagerEventProcessed(eventId) {
      return mutate(async (state) => {
        const normalized = normalizeManagerEventId(eventId);
        if (!normalized) {
          return false;
        }

        if (state.manager.processedEventIds.includes(normalized)) {
          return false;
        }

        state.manager.processedEventIds.push(normalized);
        state.manager.processedEventIds =
          state.manager.processedEventIds.slice(-500);
        return true;
      });
    },

    async hasManagerEventProcessed(eventId) {
      const normalized = normalizeManagerEventId(eventId);
      if (!normalized) return false;

      const state = await read();
      return state.manager.processedEventIds.includes(normalized);
    },

    async registerTelegramNotification(conversationId, notification) {
      return this.registerManagerNotification(conversationId, {
        channel: 'telegram',
        peerId: notification?.chatId,
        messageId: notification?.messageId,
      });
    },

    async findConversationByTelegramNotification(chatId, messageId) {
      return this.findConversationByManagerNotification({
        channel: 'telegram',
        peerId: chatId,
        messageId,
      });
    },

    async markTelegramUpdateProcessed(updateId) {
      return this.markManagerEventProcessed(`telegram:${updateId}`);
    },
  };
}

export function createInMemoryChatStore(
  initialState = createInitialState(),
  options = {}
) {
  let state = normalizeState(initialState);

  return createStore({
    async readState() {
      return clone(state);
    },
    async writeState(nextState) {
      state = normalizeState(clone(nextState));
    },
    storeOptions: options,
  });
}

export class ChatStoreError extends Error {
  constructor(code, operation, ioCode) {
    // Never include JSON snippets, tokens or filesystem error text in diagnostics.
    super(
      `Chat storage ${operation} failed (${code}${ioCode ? `:${ioCode}` : ''})`
    );
    this.name = 'ChatStoreError';
    this.code = code;
    this.operation = operation;
    if (ioCode) this.ioCode = ioCode;
  }
}

function validatePersistedState(raw) {
  const object = (value) =>
    value && typeof value === 'object' && !Array.isArray(value);
  const invalid =
    !object(raw) ||
    !Array.isArray(raw.conversations) ||
    raw.conversations.some(
      (c) =>
        !object(c) ||
        typeof c.id !== 'string' ||
        !c.id ||
        typeof c.customerToken !== 'string' ||
        !c.customerToken ||
        !Array.isArray(c.messages) ||
        !c.messages.length ||
        c.messages.some(
          (m) =>
            !object(m) ||
            typeof m.id !== 'string' ||
            !m.id ||
            !['manager', 'customer'].includes(m.role) ||
            typeof m.text !== 'string'
        ) ||
        [c.createdAt, c.updatedAt].some(
          (date) => date != null && !Number.isFinite(Date.parse(date))
        )
    ) ||
    (raw.manager != null &&
      (!object(raw.manager) || !Array.isArray(raw.manager.processedEventIds)));
  if (invalid) throw new ChatStoreError('CHAT_STORE_CORRUPT', 'validate');
  return raw;
}

async function readFileState(filePath) {
  let text;
  try {
    text = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      // A dangling symlink is an unavailable store, not a new installation.
      try {
        await fs.lstat(filePath);
      } catch (statError) {
        if (statError.code === 'ENOENT') return createInitialState();
        throw new ChatStoreError('CHAT_STORE_IO', 'read', statError.code);
      }
    }
    throw new ChatStoreError('CHAT_STORE_IO', 'read', error.code);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ChatStoreError('CHAT_STORE_CORRUPT', 'parse');
  }
  return validatePersistedState(parsed);
}

async function atomicWriteState(filePath, state) {
  const temporary = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`
  );
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(state, null, 2), 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(temporary, filePath);
  } catch (error) {
    throw new ChatStoreError('CHAT_STORE_IO', 'write', error.code);
  } finally {
    if (handle) await handle.close().catch(() => {});
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

function resolveChatStorePath(env = process.env) {
  const configuredPath = String(env.CHAT_STORE_FILE || '').trim();
  return configuredPath || path.resolve(process.cwd(), 'data/chat-store.json');
}

export function createFileChatStore({
  filePath = resolveChatStorePath(),
  lockTimeoutMs = 2000,
  retentionDays = process.env.CHAT_RETENTION_DAYS,
  maxConversations = process.env.CHAT_MAX_CONVERSATIONS,
  maxMessagesPerConversation = process.env.CHAT_MAX_MESSAGES_PER_CONVERSATION,
} = {}) {
  filePath = path.resolve(filePath);
  let writePath = filePath;
  return createStore({
    readState: () => readFileState(filePath),
    writeState: (state) => atomicWriteState(writePath, state),
    async withWriteLock(task) {
      // Reuse the existing live-owner-safe file lock protocol, on a separate chat lock.
      let release;
      const deadline = Date.now() + Math.max(0, lockTimeoutMs);
      try {
        await fs.mkdir(path.dirname(filePath), {
          recursive: true,
          mode: 0o700,
        });
        const entry = await fs.lstat(filePath).catch((error) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        writePath = entry?.isSymbolicLink()
          ? await fs.realpath(filePath)
          : path.join(
              await fs.realpath(path.dirname(filePath)),
              path.basename(filePath)
            );
        do {
          release = await acquireFileLock(`${writePath}.lock`);
          if (release) break;
          if (Date.now() >= deadline)
            throw new ChatStoreError('CHAT_STORE_BUSY', 'lock');
          await new Promise((resolve) => setTimeout(resolve, 10));
        } while (true);
        return await task();
      } catch (error) {
        if (error instanceof ChatStoreError) throw error;
        throw new ChatStoreError('CHAT_STORE_IO', 'lock', error.code);
      } finally {
        if (release) await release();
      }
    },
    storeOptions: {
      retentionDays,
      maxConversations,
      maxMessagesPerConversation,
    },
  });
}
