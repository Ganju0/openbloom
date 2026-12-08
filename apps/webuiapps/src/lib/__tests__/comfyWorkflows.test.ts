import { describe, expect, it } from 'vitest';
import {
  applyParamsToWorkflow,
  extractComfyWorkflowFromPng,
  inspectComfyWorkflow,
  isComfyApiWorkflow,
  type ComfyApiWorkflow,
} from '../comfyWorkflows';

function buildMinimalPngWithTextChunk(keyword: string, text: string): ArrayBuffer {
  const enc = new TextEncoder();
  const keyBytes = enc.encode(keyword);
  const textBytes = enc.encode(text);
  const payloadLen = keyBytes.length + 1 + textBytes.length;
  // PNG sig (8) + tEXt chunk (4+4+payload+4) + IEND chunk (12)
  const total = 8 + 12 + payloadLen + 12;
  const buf = new ArrayBuffer(total);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  let p = 8;
  view.setUint32(p, payloadLen, false);
  bytes.set(enc.encode('tEXt'), p + 4);
  bytes.set(keyBytes, p + 8);
  bytes[p + 8 + keyBytes.length] = 0;
  bytes.set(textBytes, p + 9 + keyBytes.length);
  p += 12 + payloadLen;
  view.setUint32(p, 0, false);
  bytes.set(enc.encode('IEND'), p + 4);
  return buf;
}

const SAMPLE_WORKFLOW: ComfyApiWorkflow = {
  '3': {
    class_type: 'KSampler',
    inputs: { seed: 42, steps: 20, cfg: 7.5, sampler_name: 'euler', scheduler: 'normal' },
  },
  '5': {
    class_type: 'EmptyLatentImage',
    inputs: { width: 1024, height: 1024, batch_size: 1 },
  },
  '6': {
    class_type: 'CLIPTextEncode',
    _meta: { title: 'Positive Prompt' },
    inputs: { text: 'a cozy cherry blossom garden' },
  },
  '7': {
    class_type: 'CLIPTextEncode',
    _meta: { title: 'Negative Prompt' },
    inputs: { text: 'ugly, blurry' },
  },
};

describe('comfyWorkflows', () => {
  it('validates ComfyUI API workflows vs UI graph workflows', () => {
    expect(isComfyApiWorkflow(SAMPLE_WORKFLOW)).toBe(true);
    expect(isComfyApiWorkflow({ nodes: [], links: [] })).toBe(false);
  });

  it('extracts ComfyUI API workflow JSON from PNG tEXt prompt chunk', () => {
    const png = buildMinimalPngWithTextChunk('prompt', JSON.stringify(SAMPLE_WORKFLOW));
    const res = extractComfyWorkflowFromPng(png);
    expect(res.apiWorkflow).toEqual(SAMPLE_WORKFLOW);
    expect(res.hasUiGraphOnly).toBe(false);
  });

  it('auto-detects and patches prompt, resolution, batch, steps, cfg, and seed', () => {
    const detected = inspectComfyWorkflow(SAMPLE_WORKFLOW);
    expect(detected.positiveNode?.nodeId).toBe('6');
    expect(detected.negativeNode?.nodeId).toBe('7');
    expect(detected.sizeNode).toMatchObject({ nodeId: '5', width: 1024, height: 1024 });
    expect(detected.batchNode).toMatchObject({ nodeId: '5', current: 1 });
    expect(detected.stepsNode).toMatchObject({ nodeId: '3', current: 20 });

    const patched = applyParamsToWorkflow(SAMPLE_WORKFLOW, {
      prompt: 'neon rainy tokyo',
      width: 1280,
      height: 720,
      batchSize: 3,
      steps: 12,
      cfg: 4.5,
      seed: 999,
    });
    expect(patched['6'].inputs.text).toBe('neon rainy tokyo');
    expect(patched['5'].inputs.width).toBe(1280);
    expect(patched['5'].inputs.height).toBe(720);
    expect(patched['5'].inputs.batch_size).toBe(3);
    expect(patched['3'].inputs.steps).toBe(12);
    expect(patched['3'].inputs.cfg).toBe(4.5);
    expect(patched['3'].inputs.seed).toBe(999);
  });
});
