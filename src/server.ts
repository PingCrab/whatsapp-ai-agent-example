import { createServer, type IncomingMessage } from 'node:http'
import {
  type PingCrab,
  PingCrabWebhookParseError,
  PingCrabWebhookSignatureError,
  type PingCrabWebhookParsedEvent,
} from '@pingcrab/sdk'

const MAX_BODY_BYTES = 1024 * 1024

const readBody = async (request: IncomingMessage) => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(chunk)
  }
  // The signature covers the raw body, so parse only after verifying it.
  return Buffer.concat(chunks).toString('utf8')
}

export const createWebhookServer = (
  pingcrab: PingCrab,
  onEvent: (event: PingCrabWebhookParsedEvent) => unknown,
) =>
  createServer(async (request, response) => {
    const end = (status: number) => response.writeHead(status).end()
    try {
      if (request.method !== 'POST' || request.url !== '/webhook') return end(404)
      const body = await readBody(request)
      if (body === null) return end(413)

      const event = await pingcrab.webhooks.verifyAndParse(body, request.headers)
      // Answer first: PingCrab retries after 15 seconds and a model can be slower.
      end(200)
      void onEvent(event)
    } catch (error) {
      if (error instanceof PingCrabWebhookSignatureError) return end(401)
      // Signed by PingCrab but not an event this SDK knows, such as `webhook.test`.
      if (error instanceof PingCrabWebhookParseError) {
        console.log(`ignored: ${error.message}`)
        return end(200)
      }
      console.error(error)
      if (!response.headersSent) end(500)
    }
  })
