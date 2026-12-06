import { describe, it, expect } from 'vitest';
import {
  INSTRUCT_TEMPLATES,
  formatTextCompletionPrompt,
  resolveActiveModel,
  sanitizeSamplersForBackend,
  type ModelsRegistryData,
} from '../modelRegistry';

describe('modelRegistry', () => {
  it('migrates legacy adaptive_p to adaptive_target on llama.cpp and filters invalid keys', () => {
    const cleanLlama = sanitizeSamplersForBackend(
      { temperature: 0.9, adaptive_p: 0.4, adaptive_decay: 0.85, smoothing_factor: 0.3 },
      'llama.cpp',
    );
    expect(cleanLlama).toEqual({
      temperature: 0.9,
      adaptive_target: 0.4,
      adaptive_decay: 0.85,
    });
    expect(cleanLlama).not.toHaveProperty('adaptive_p');
    expect(cleanLlama).not.toHaveProperty('smoothing_factor');

    const cleanAnthropic = sanitizeSamplersForBackend(
      { temperature: 0.7, dry_multiplier: 0.8, top_k: 40 },
      'anthropic',
    );
    expect(cleanAnthropic).toEqual({ temperature: 0.7, top_k: 40 });
  });

  it('formats text completion prompts using SillyTavern-style instruct templates', () => {
    const chatml = INSTRUCT_TEMPLATES.find((t) => t.id === 'chatml')!;
    const out = formatTextCompletionPrompt(
      [
        { role: 'system', content: 'You are Sakura.' },
        { role: 'user', content: 'Hello!' },
      ],
      chatml,
    );
    expect(out).toBe(
      '<|im_start|>system\nYou are Sakura.<|im_end|>\n<|im_start|>user\nHello!<|im_end|>\n<|im_start|>assistant\n',
    );
  });

  it('resolves a Custom Model preset with connection credentials, samplers, and Text Completion mode', () => {
    const reg: ModelsRegistryData = {
      version: 1,
      connections: [
        {
          id: 'c1',
          name: 'Local llama-swap',
          backend: 'llama.cpp',
          provider: 'llama.cpp',
          baseUrl: 'http://127.0.0.1:8888/v1',
          apiKey: '',
          enabled: true,
        },
      ],
      customModels: [
        {
          id: 'cm1',
          name: 'Gemma Warm RP',
          connectionId: 'c1',
          baseModelId: 'gemma-3-27b',
          systemPrompt: 'Write vividly.',
          completionMode: 'text',
          instructTemplateId: 'gemma',
          samplers: { temperature: 1.05, adaptive_target: 0.5, adaptive_decay: 0.9 },
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      activeSelection: { kind: 'custom', customModelId: 'cm1' },
    };

    const resolved = resolveActiveModel(reg, null);
    expect(resolved?.displayName).toBe('Gemma Warm RP');
    expect(resolved?.config.model).toBe('gemma-3-27b');
    expect(resolved?.config.baseUrl).toBe('http://127.0.0.1:8888/v1');
    expect(resolved?.completionMode).toBe('text');
    expect(resolved?.instructTemplate?.id).toBe('gemma');
    expect(resolved?.samplers).toEqual({
      temperature: 1.05,
      adaptive_target: 0.5,
      adaptive_decay: 0.9,
    });
    expect(resolved?.systemPrompt).toBe('Write vividly.');
  });
});
