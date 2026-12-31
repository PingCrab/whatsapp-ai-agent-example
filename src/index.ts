import { PingCrab } from '@pingcrab/sdk'
import { createAgent } from './agent.ts'
import { createModel } from './model.ts'
import { createWebhookServer } from './server.ts'

const env = (name: string, fallback?: string) => {
  const value = process.env[name]?.trim() || fallback
  if (!value) {
    console.error(`Missing environment variable ${name} (see .env.example)`)
    process.exit(1)
  }
  return value
}

env('PINGCRAB_API_KEY')
env('PINGCRAB_WEBHOOK_SECRET')

const maxRepliesPerHour = Number(env('MAX_REPLIES_PER_CHAT_PER_HOUR', '10'))
if (!Number.isInteger(maxRepliesPerHour) || maxRepliesPerHour < 1) {
  console.error('MAX_REPLIES_PER_CHAT_PER_HOUR must be a positive whole number')
  process.exit(1)
}

// The SDK reads PINGCRAB_API_KEY, PINGCRAB_WEBHOOK_SECRET and PINGCRAB_API_URL itself.
const pingcrab = new PingCrab()

const agent = createAgent({
  pingcrab,
  model: createModel({
    apiUrl: env('MODEL_API_URL', 'https://api.openai.com/v1'),
    apiKey: env('MODEL_API_KEY'),
    name: env('MODEL_NAME'),
  }),
  systemPrompt: env('SYSTEM_PROMPT', 'You are a helpful assistant replying on WhatsApp. Keep replies short.'),
  maxRepliesPerHour,
})

const port = Number(env('PORT', '3000'))
const host = env('HOST', '127.0.0.1')
createWebhookServer(pingcrab, agent).listen(port, host, () => {
  console.log(`Listening for webhooks on http://${host}:${port}/webhook`)
})
