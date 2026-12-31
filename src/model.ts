export type ChatTurn = { role: 'user' | 'assistant'; content: string }

export type Model = (system: string, turns: ChatTurn[]) => Promise<string>

/** Calls an OpenAI-compatible `/chat/completions` endpoint. */
export const createModel =
  (options: { apiUrl: string; apiKey: string; name: string }): Model =>
  async (system, turns) => {
    const response = await fetch(`${options.apiUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: options.name,
        messages: [{ role: 'system', content: system }, ...turns],
      }),
      signal: AbortSignal.timeout(60_000),
    })
    if (!response.ok) throw new Error(`Model request failed with HTTP ${response.status}`)
    const body = (await response.json()) as { choices?: { message?: { content?: unknown } }[] }
    const content = body.choices?.[0]?.message?.content
    return typeof content === 'string' ? content.trim() : ''
  }
