# WhatsApp AI agent with PingCrab

A small server that answers WhatsApp messages with an AI model. It receives [PingCrab](https://pingcrab.com) webhooks, asks a model for a reply and sends it with [`@pingcrab/sdk`](https://pingcrab.com/docs/quickstart/nodejs/sdk).

> **Your number can be banned.** PingCrab uses an unofficial WhatsApp library, not Meta's official API. Reply only to people who wrote to you, do not send unsolicited or bulk messages, and do not use a number you cannot afford to lose.

## Setup

You need Node 22.18 or newer, a PingCrab session linked to your WhatsApp number, and a key for an OpenAI-compatible model API.

1. Install: `npm install`.
2. `cp .env.example .env` and fill in your keys. Use a session API key.
3. `npm start`, then expose port 3000 over public HTTPS (a reverse proxy or tunnel).
4. In the PingCrab dashboard, add a webhook for `https://your-host/webhook`, select only `message.received`, and put its signing secret in `.env`. Restart the server.

Now send your number a message from another phone.

## What it will not do

- Accept a webhook with a missing, wrong or expired signature.
- Reply to your own messages, groups, communities, channels or status updates.
- Reply to messages older than five minutes, or to anything but text.
- Reply twice to the same message.
- Send more than 10 replies per chat per hour (`MAX_REPLIES_PER_CHAT_PER_HOUR`), or answer a message that repeats its last reply. Against another bot, the hourly limit slows a loop but does not end it.

Conversation history, limits and seen message ids live in memory and reset on restart. A reply that fails to send is logged and not retried later. PingCrab paces sends per session (a newly linked number waits about 30 seconds between messages), so replies can arrive late or be refused when many chats write at once.

Message text goes to your model provider. The model has no tools: its output is only sent back to the chat that wrote.

## Test

```sh
npm test       # fake PingCrab API and fake model on localhost; no keys, no messages
npm run check  # type check
```

## License

MIT
