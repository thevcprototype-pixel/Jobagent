import { getPreference } from '../db.js';

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatCompletionResponse {
  choices: Array<{
    message: {
      content: string;
    };
  }>;
}

/**
 * OpenAI-compatible LLM client that reads endpoint/model from preferences.
 * Works with Ollama, LM Studio, or any OpenAI-compatible API.
 */
export async function complete(
  prompt: string,
  systemPrompt?: string
): Promise<string> {
  const endpoint = getPreference('llm_endpoint') || 'http://localhost:11434/v1';
  const model = getPreference('llm_model') || 'qwen2.5:7b';

  const messages: ChatMessage[] = [];
  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt });
  }
  messages.push({ role: 'user', content: prompt });

  const url = `${endpoint.replace(/\/+$/, '')}/chat/completions`;

  let lastError: Error | null = null;
  const maxAttempts = 2; // 1 initial + 1 retry

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.7,
          max_tokens: 2048,
        }),
      });

      if (!response.ok) {
        const body = await response.text();
        throw new Error(`LLM API error ${response.status}: ${body}`);
      }

      const data = (await response.json()) as ChatCompletionResponse;

      if (!data.choices?.[0]?.message?.content) {
        throw new Error('Empty response from LLM');
      }

      return data.choices[0].message.content;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      console.error(`LLM request attempt ${attempt + 1} failed:`, lastError.message);

      // Wait briefly before retry
      if (attempt < maxAttempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  throw lastError ?? new Error('LLM request failed');
}
