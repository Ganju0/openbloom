/**
 * pi CLI backend for the coding-agent abstraction.
 *
 * Runs `pi --mode json` as a child process and maps its JSONL events onto the
 * shared CodingAgentEvent stream.
 */

import { spawn } from 'node:child_process';
import type {
  AgentConfig,
  CodingAgent,
  CodingAgentEvent,
  CodingAgentRunOptions,
} from '../codingAgent';
import { toolPreview } from '../codingAgent';

function decodePiLine(line: string): CodingAgentEvent | undefined {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return undefined;
  }

  const type = parsed.type;

  if (type === 'message_update') {
    const ev = parsed.assistantMessageEvent as Record<string, unknown> | undefined;
    if (!ev) return undefined;
    if (ev.type === 'text_end' && typeof ev.content === 'string' && ev.content.trim()) {
      return { type: 'text', text: ev.content };
    }
    if (ev.type === 'error') {
      return { type: 'error', message: String(ev.reason ?? ev.error ?? 'provider error') };
    }
    return undefined;
  }

  if (type === 'tool_execution_start') {
    const name = String(parsed.toolName ?? '');
    return {
      type: 'tool',
      name,
      preview: toolPreview(name, (parsed.args as Record<string, unknown>) ?? {}),
    };
  }

  if (type === 'agent_end') {
    const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
    const last = [...messages]
      .reverse()
      .find((m) => (m as Record<string, unknown>)?.role === 'assistant') as
      | Record<string, unknown>
      | undefined;
    const content = last?.content;
    let text = '';
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) {
      text = content
        .filter((b) => (b as Record<string, unknown>)?.type === 'text')
        .map((b) => String((b as Record<string, unknown>).text ?? ''))
        .join('');
    }
    return { type: 'result', result: text };
  }

  if (type === 'agent_settled' && parsed.aborted) {
    return { type: 'error', message: 'aborted' };
  }

  return undefined;
}

export class PiCliAgent implements CodingAgent {
  readonly id = 'pi';

  constructor(private readonly config: AgentConfig) {}

  async *run(options: CodingAgentRunOptions): AsyncIterable<CodingAgentEvent> {
    const bin = this.config.piBin ?? 'pi';
    const args = ['--mode', 'json', '--no-session', '--approve'];

    const model = options.model ?? this.config.model;
    if (model) args.push('--model', model);
    if (this.config.thinking) args.push('--thinking', this.config.thinking);

    args.push('--append-system-prompt', options.systemPrompt);
    args.push('--', options.prompt);

    const child = spawn(bin, args, { cwd: options.cwd, env: process.env });

    const queue: CodingAgentEvent[] = [];
    let closed = false;
    let wake: (() => void) | undefined;

    const push = (event: CodingAgentEvent) => {
      queue.push(event);
      if (wake) {
        const resolve = wake;
        wake = undefined;
        resolve();
      }
    };

    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      for (;;) {
        const index = buffer.indexOf('\n');
        if (index < 0) break;
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        if (!line.trim()) continue;
        const event = decodePiLine(line);
        if (event) push(event);
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        if (line.trim()) console.log(`[pi] ${line}`);
      }
    });

    child.on('error', (err) => {
      push({ type: 'error', message: String(err) });
    });

    child.on('close', (code) => {
      if (buffer.trim()) {
        const event = decodePiLine(buffer.trim());
        if (event) push(event);
      }
      closed = true;
      if (code !== 0) push({ type: 'error', message: `pi exited with code ${code}` });
      if (wake) {
        const resolve = wake;
        wake = undefined;
        resolve();
      }
    });

    const onAbort = () => child.kill('SIGTERM');
    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      for (;;) {
        if (closed && queue.length === 0) break;
        if (queue.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          continue;
        }
        const event = queue.shift();
        if (event) yield event;
      }
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
      if (!closed) child.kill('SIGTERM');
    }
  }
}
