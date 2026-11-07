/**
 * 上游 SSE 流解析。
 *
 * 单独抽出，便于用合成数据流做单元测试：真实厂商凭据无法在 CI 中稳定提供，
 * 但「分块边界、非 SSE 回退、reasoning/temperature 重试」这些分支必须可被覆盖。
 */
import { AIError } from './error';

export interface StreamResult {
  content: string;
  /** 上游未返回 usage 时为 null，由调用方按估算补齐 */
  inputTokens: number | null;
  outputTokens: number | null;
}

function createSSEParser(onData: (payload: string) => void) {
  let buffer = '';
  const emit = (raw: string) => {
    const line = raw.trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    onData(payload);
  };
  return {
    push(chunk: string) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) emit(line);
    },
    flush() {
      if (buffer) emit(buffer);
      buffer = '';
    },
  };
}

const EMPTY_MESSAGE = '模型返回为空，可能触发了内容审核，请调整提示词后重试';

/** Anthropic Messages SSE：message_start / content_block_delta / message_delta */
export async function parseAnthropicStream(
  body: ReadableStream<Uint8Array>,
  onDelta: (text: string) => void
): Promise<StreamResult> {
  let content = '';
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;

  const parser = createSSEParser((payload) => {
    let json: any;
    try {
      json = JSON.parse(payload);
    } catch {
      // 单行解析失败不影响整体流
      return;
    }
    if (json?.type === 'error') {
      throw new AIError(json?.error?.message || 'Anthropic 返回错误', 'PROVIDER_ERROR');
    }
    if (json?.type === 'message_start') {
      inputTokens = json?.message?.usage?.input_tokens ?? inputTokens;
    }
    if (json?.type === 'content_block_delta') {
      const delta = json?.delta;
      if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        content += delta.text;
        onDelta(delta.text);
      }
    }
    if (json?.type === 'message_delta') {
      outputTokens = json?.usage?.output_tokens ?? outputTokens;
    }
  });

  const reader = body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.push(decoder.decode(value, { stream: true }));
  }
  parser.flush();

  if (!content.trim()) throw new AIError(EMPTY_MESSAGE, 'EMPTY_RESPONSE');
  return { content, inputTokens, outputTokens };
}

/** OpenAI 兼容 chat/completions 流：choices[0].delta.content + usage */
export async function parseOpenAIStream(
  body: ReadableStream<Uint8Array>,
  onDelta: (text: string) => void
): Promise<StreamResult> {
  let content = '';
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;

  const parser = createSSEParser((payload) => {
    let json: any;
    try {
      json = JSON.parse(payload);
    } catch {
      // 单行解析失败不影响整体流
      return;
    }
    const delta = json?.choices?.[0]?.delta?.content;
    if (typeof delta === 'string' && delta) {
      content += delta;
      onDelta(delta);
    }
    if (json?.usage) {
      inputTokens = json.usage.prompt_tokens ?? inputTokens;
      outputTokens = json.usage.completion_tokens ?? outputTokens;
    }
  });

  const reader = body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.push(decoder.decode(value, { stream: true }));
  }
  parser.flush();

  if (!content.trim()) throw new AIError(EMPTY_MESSAGE, 'EMPTY_RESPONSE');
  return { content, inputTokens, outputTokens };
}
