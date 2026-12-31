import assert from 'node:assert/strict'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { PingCrab } from '@pingcrab/sdk'
import { createAgent } from '../src/agent.ts'
import { createModel } from '../src/model.ts'
import { createWebhookServer } from '../src/server.ts'

// A fake PingCrab API and a fake model on localhost: no real keys or messages.
const secret = `whsec_${randomBytes(24).toString('base64')}`
const sent: { key: string | undefined; body: any }[] = []
const modelCalls: any[] = []
let handled: Promise<unknown> = Promise.resolve()
let url = ''
const servers: Server[] = []

const listen = async (server: Server) => {
  servers.push(server.listen(0, '127.0.0.1'))
  await once(server, 'listening')
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const fake = (handler: (path: string, body: any, headers: any) => unknown) =>
  createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += chunk
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(handler(request.url!, JSON.parse(raw), request.headers)))
  })

before(async () => {
  const api = await listen(
    fake((path, body, headers) => {
      assert.equal(path, '/v1/message/send')
      sent.push({ key: headers['idempotency-key'], body })
      return { messageId: 'OUT', status: 'PENDING' }
    }),
  )
  const model = await listen(
    fake((_path, body) => {
      modelCalls.push(body)
      return { choices: [{ message: { content: `answer ${modelCalls.length}` } }] }
    }),
  )
  const pingcrab = new PingCrab({ apiKey: 'test-key', baseUrl: api, webhookSecret: secret })
  const agent = createAgent({
    pingcrab,
    model: createModel({ apiUrl: model, apiKey: 'test-key', name: 'fake' }),
    systemPrompt: 'test',
    maxRepliesPerHour: 3,
    log: () => {},
  })
  url = `${await listen(createWebhookServer(pingcrab, (event) => (handled = agent(event))))}/webhook`
})

after(() => servers.forEach((server) => server.close()))

const message = (data: object = {}, type = 'message.received') => ({
  createdAt: new Date().toISOString(),
  type,
  data: {
    id: randomUUID(),
    type: 'text',
    timestamp: Math.floor(Date.now() / 1000),
    origin: 'personal',
    direction: 'INBOUND',
    chatId: '6281234567890@s.whatsapp.net',
    text: { content: 'hello' },
    ...data,
  },
})

const post = async (event: object, { key = secret, age = 0, tamper = false } = {}) => {
  const body = JSON.stringify(event)
  const id = `msg_${randomUUID()}`
  const timestamp = String(Math.floor(Date.now() / 1000) - age)
  const signature = createHmac('sha256', Buffer.from(key.slice(6), 'base64'))
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64')
  const response = await fetch(url, {
    method: 'POST',
    body: tamper ? body.replace('hello', 'hacked') : body,
    headers: { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signature}` },
  })
  await handled
  return response.status
}

test('rejects bad signatures and sends nothing', async () => {
  const wrongKey = `whsec_${randomBytes(24).toString('base64')}`
  assert.equal(await post(message(), { key: wrongKey }), 401)
  assert.equal(await post(message(), { tamper: true }), 401)
  assert.equal(await post(message(), { age: 3600 }), 401)
  assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 401)
  assert.equal(sent.length, 0)
  assert.equal(modelCalls.length, 0)
})

test('skips own, group, old, non-text and unrelated events', async () => {
  for (const event of [
    message({ direction: 'OUTBOUND' }),
    message({ origin: 'group', chatId: '120363000000000001@g.us' }),
    message({ chatId: '120363000000000001@g.us' }),
    message({ origin: 'unknown', chatId: '1@newsletter' }),
    message({ timestamp: Math.floor(Date.now() / 1000) - 3600 }),
    message({ text: undefined, type: 'image' }),
    message({}, 'message-personal.received'),
    message({}, 'message.sent'),
    { createdAt: new Date().toISOString(), type: 'webhook.test', data: {} },
  ]) {
    assert.equal(await post(event), 200)
  }
  assert.equal(sent.length, 0)
  assert.equal(modelCalls.length, 0)
})

test('replies once per message, keeps history, stops echoes and caps replies', async () => {
  const first = message()
  await post(first)
  await post(first)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0], {
    key: `agent-reply:${first.data.id}`,
    body: { chatId: first.data.chatId, text: { content: 'answer 1' } },
  })

  await post(message({ text: { content: 'answer 1' } }))
  assert.equal(sent.length, 1)

  await post(message({ text: { content: 'and then?' } }))
  assert.deepEqual(
    modelCalls[1].messages.map((turn: any) => turn.content),
    ['test', 'hello', 'answer 1', 'and then?'],
  )

  await post(message())
  await post(message())
  assert.equal(sent.length, 3)

  await post(message({ chatId: '99999@lid' }))
  assert.equal(sent.length, 4)
})
