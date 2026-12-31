import type { PingCrab, SendableWebhookParsedEvent } from '@pingcrab/sdk'
import type { ChatTurn, Model } from './model.ts'

const HOUR_MS = 60 * 60 * 1000
const MAX_MESSAGE_AGE_SECONDS = 5 * 60
const HISTORY_TURNS = 20
const MAX_CHATS = 1000
const MAX_SEEN_IDS = 5000
const MAX_INPUT_CHARS = 4000
const MAX_REPLY_CHARS = 4000

export type IncomingText = { id: string; chatId: string; text: string }

/**
 * The only door to the model: a recent, one-to-one text message that someone
 * else sent to this number. Everything else returns why it was skipped.
 */
export const readIncomingText = (
  event: SendableWebhookParsedEvent,
  now = Date.now(),
): IncomingText | { skip: string } => {
  // `message-personal.received` carries the same message, so one type is enough.
  if (event.type !== 'message.received') return { skip: `event ${event.type}` }
  const data = event.data as Record<string, unknown> & typeof event.data & { text?: { content?: unknown } }
  const { id, chatId } = data
  if (data.direction !== 'INBOUND') return { skip: 'not an incoming message' }
  // Groups, communities, channels and status updates never get a reply.
  if (data.origin !== 'personal' || !chatId || !/@(s\.whatsapp\.net|lid)$/.test(chatId)) {
    return { skip: 'not a direct chat' }
  }
  if (!id) return { skip: 'no message id' }
  if (data.catchUp || !data.timestamp || now / 1000 - data.timestamp > MAX_MESSAGE_AGE_SECONDS) {
    return { skip: 'old message' }
  }
  const text = data.text?.content
  if (typeof text !== 'string' || !text.trim()) return { skip: 'no text' }
  return { id, chatId, text: text.trim().slice(0, MAX_INPUT_CHARS) }
}

type Chat = { turns: ChatTurn[]; replies: number[]; queue: Promise<void> }

export const createAgent = (options: {
  pingcrab: PingCrab
  model: Model
  systemPrompt: string
  maxRepliesPerHour: number
  log?: (line: string) => void
}) => {
  const log = options.log ?? console.log
  // In memory: a restart forgets history, limits and seen ids.
  const chats = new Map<string, Chat>()
  const seen = new Set<string>()

  const chatFor = (chatId: string) => {
    const chat = chats.get(chatId) ?? { turns: [], replies: [], queue: Promise.resolve() }
    chats.delete(chatId)
    chats.set(chatId, chat)
    if (chats.size > MAX_CHATS) chats.delete(chats.keys().next().value as string)
    return chat
  }

  const reply = async (chat: Chat, { id, chatId, text }: IncomingText) => {
    // Our own words coming back means something is echoing us.
    const last = chat.turns.at(-1)
    if (last?.role === 'assistant' && last.content === text) return log(`skip ${id}: echo of our reply`)

    const now = Date.now()
    chat.replies = chat.replies.filter((at) => now - at < HOUR_MS)
    if (chat.replies.length >= options.maxRepliesPerHour) return log(`skip ${id}: hourly reply limit`)
    chat.replies.push(now)

    const turns: ChatTurn[] = [...chat.turns, { role: 'user', content: text }]
    const answer = (await options.model(options.systemPrompt, turns)).slice(0, MAX_REPLY_CHARS)
    if (!answer) return log(`skip ${id}: empty model reply`)

    await options.pingcrab.messages.send(
      { chatId, text: { content: answer } },
      // A redelivered webhook cannot send the same reply twice.
      { idempotencyKey: `agent-reply:${id}`, maxRetries: 2 },
    )
    chat.turns = [...turns, { role: 'assistant' as const, content: answer }].slice(-HISTORY_TURNS)
    log(`replied to ${id}`)
  }

  /** Resolves when the message is handled. Never rejects. */
  return (event: SendableWebhookParsedEvent): Promise<void> => {
    const message = readIncomingText(event)
    if ('skip' in message) {
      log(`skip: ${message.skip}`)
      return Promise.resolve()
    }
    // Webhook delivery is at-least-once.
    if (seen.has(message.id)) return Promise.resolve()
    seen.add(message.id)
    if (seen.size > MAX_SEEN_IDS) seen.delete(seen.values().next().value as string)

    // One message at a time per chat, so history stays in order.
    const chat = chatFor(message.chatId)
    chat.queue = chat.queue
      .then(() => reply(chat, message))
      .catch((error: unknown) => {
        log(`failed ${message.id}: ${error instanceof Error ? error.message : String(error)}`)
      })
    return chat.queue
  }
}
