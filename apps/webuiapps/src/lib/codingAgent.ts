/**
 * Coding-agent abstraction.
 *
 * The app generator used to be hard-wired to the Claude Agent SDK. This module
 * defines a small interface both backends implement, plus a factory that picks
 * one from `~/.openroom/config.json`.
 */

import * as fs from 'node:fs';
import { PiCliAgent } from './agents/piCliAgent';
import { ClaudeAgent } from './agents/claudeAgent';

export interface CodingAgentRunOptions {
  prompt: string;
  systemPrompt: string;
  /** Working directory for the agent. */
  cwd: string;
  maxTurns?: number;
  /** Model override; the agent's own config is used when omitted. */
  model?: string;
  signal?: AbortSignal;
}

export type CodingAgentEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; preview: string }
  | { type: 'result'; result: string }
  | { type: 'error'; message: string };

export interface CodingAgent {
  readonly id: string;
  run(options: CodingAgentRunOptions): AsyncIterable<CodingAgentEvent>;
}

export interface AgentConfig {
  provider?: 'pi' | 'claude';
  model?: string;
  thinking?: string;
  maxTurns?: number;
  piBin?: string;
}

/** Short one-line preview of a tool call, for logging and SSE. */
export function toolPreview(name: string, input: Record<string, unknown>): string {
  const n = name.toLowerCase();
  switch (n) {
    case 'write':
    case 'edit':
      return `file=${input.file_path || input.path || ''}`;
    case 'read':
      return `file=${input.file_path || input.path || ''}`;
    case 'bash':
      return `cmd=${String(input.command || '').slice(0, 80)}`;
    case 'glob':
    case 'grep':
      return `pattern=${input.pattern || ''}`;
    default:
      return JSON.stringify(input).slice(0, 80);
  }
}

/**
 * Read the `agent` block from `~/.openroom/config.json`.
 * Defaults to pi, because pi is the backend this fork targets.
 */
export function loadAgentConfig(configFile: string): AgentConfig {
  try {
    if (!fs.existsSync(configFile)) return { provider: 'pi' };
    const cfg = JSON.parse(fs.readFileSync(configFile, 'utf-8')) as {
      agent?: AgentConfig;
    };
    return { provider: 'pi', ...cfg.agent };
  } catch (err) {
    console.error('[codingAgent] Failed to read agent config:', err);
    return { provider: 'pi' };
  }
}

export function createCodingAgent(config: AgentConfig): CodingAgent {
  return config.provider === 'claude' ? new ClaudeAgent(config) : new PiCliAgent(config);
}
