/**
 * Claude Agent SDK backend for the coding-agent abstraction.
 */

import type {
  AgentConfig,
  CodingAgent,
  CodingAgentEvent,
  CodingAgentRunOptions,
} from '../codingAgent';
import { toolPreview } from '../codingAgent';

export class ClaudeAgent implements CodingAgent {
  readonly id = 'claude';

  constructor(private readonly config: AgentConfig) {}

  async *run(options: CodingAgentRunOptions): AsyncIterable<CodingAgentEvent> {
    const sdk = await import('@anthropic-ai/claude-agent-sdk');
    const queryFn = sdk.query;

    const abortController = new AbortController();
    if (options.signal) {
      if (options.signal.aborted) abortController.abort();
      else options.signal.addEventListener('abort', () => abortController.abort(), { once: true });
    }

    for await (const message of queryFn({
      prompt: options.prompt,
      options: {
        cwd: options.cwd,
        allowedTools: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'Skill'],
        settingSources: ['user', 'project', 'local'],
        permissionMode: 'bypassPermissions',
        allowDangerouslySkipPermissions: true,
        maxTurns: options.maxTurns ?? this.config.maxTurns ?? 100,
        systemPrompt: options.systemPrompt,
        abortController,
        ...(options.model || this.config.model
          ? { model: options.model ?? this.config.model }
          : {}),
      },
    })) {
      if ('result' in message) {
        yield { type: 'result', result: String(message.result) };
        continue;
      }

      const msg = message as Record<string, unknown>;
      if (msg.type !== 'assistant') continue;

      const content = (msg.message as Record<string, unknown> | undefined)?.content;
      if (!Array.isArray(content)) continue;

      for (const block of content) {
        const b = block as Record<string, unknown>;
        if (b.type === 'tool_use') {
          yield {
            type: 'tool',
            name: String(b.name ?? ''),
            preview: toolPreview(String(b.name ?? ''), (b.input as Record<string, unknown>) ?? {}),
          };
        } else if (b.type === 'text' && b.text) {
          yield { type: 'text', text: String(b.text) };
        }
      }
    }
  }
}
