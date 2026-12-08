import { describe, expect, it } from 'vitest';
import {
  applyParamsToWorkflow,
  convertUiGraphToApiWorkflow,
  extractComfyWorkflowFromPng,
  inspectComfyWorkflow,
  isComfyApiWorkflow,
  type ComfyApiWorkflow,
  type ComfyObjectInfoMap,
  type ComfyUiWorkflow,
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

  it('converts a ComfyUI UI-format graph to API format using /object_info', () => {
    const uiGraph: ComfyUiWorkflow = {
      nodes: [
        {
          id: 1,
          type: 'EmptyLatentImage',
          widgets_values: [1280, 720, 1],
          inputs: [],
        },
        {
          id: 2,
          type: 'KSampler',
          widgets_values: [12345, 'randomize', 8, 1.0, 'euler', 'simple', 1.0],
          inputs: [{ name: 'latent_image', link: 10 }],
        },
        {
          id: 99,
          type: 'Note',
          widgets_values: ['ignore me'],
        },
      ],
      links: [[10, 1, 0, 2, 0, 'LATENT']],
    };
    const objInfo: ComfyObjectInfoMap = {
      EmptyLatentImage: {
        input: { required: { width: ['INT'], height: ['INT'], batch_size: ['INT'] } },
      },
      KSampler: {
        input: {
          required: {
            seed: ['INT'],
            steps: ['INT'],
            cfg: ['FLOAT'],
            sampler_name: [['euler', 'dpmpp']],
            scheduler: [['simple', 'normal']],
            latent_image: ['LATENT'],
            denoise: ['FLOAT'],
          },
        },
      },
    };
    const api = convertUiGraphToApiWorkflow(uiGraph, objInfo);
    expect(api['99']).toBeUndefined();
    expect(api['1'].inputs).toEqual({ width: 1280, height: 720, batch_size: 1 });
    expect(api['2'].inputs).toEqual({
      seed: 12345,
      steps: 8,
      cfg: 1.0,
      sampler_name: 'euler',
      scheduler: 'simple',
      latent_image: ['1', 0],
      denoise: 1.0,
    });
  });

  it('flattens ComfyUI definitions.subgraphs nodes into API format', () => {
    const uiGraph = {
      nodes: [
        {
          id: 30,
          type: 'sg-uuid-1',
          mode: 0,
          inputs: [{ name: 'prompt_in', link: null, widget: { name: 'prompt_in' } }],
          widgets_values: ['cyberpunk whale'],
        },
        {
          id: 29,
          type: 'SaveImage',
          mode: 0,
          inputs: [{ name: 'images', link: 44 }],
          widgets_values: ['Krea2_turbo'],
        },
      ],
      links: [[44, 30, 0, 29, 0, 'IMAGE']] as [number, number, number, number, number, string][],
      definitions: {
        subgraphs: [
          {
            id: 'sg-uuid-1',
            inputNode: { id: -10 },
            outputNode: { id: -20 },
            inputs: [{ name: 'prompt_in', linkIds: [1] }],
            outputs: [{ name: 'IMAGE', linkIds: [2] }],
            nodes: [
              {
                id: 6,
                type: 'CLIPTextEncode',
                mode: 0,
                inputs: [{ name: 'text', link: 1, widget: { name: 'text' } }],
                widgets_values: ['placeholder'],
              },
            ],
            links: [
              { id: 1, origin_id: -10, origin_slot: 0, target_id: 6, target_slot: 0 },
              { id: 2, origin_id: 6, origin_slot: 0, target_id: -20, target_slot: 0 },
            ],
          },
        ],
      },
    };
    const objInfo = {
      CLIPTextEncode: { input: { required: { text: ['STRING'] } } },
      SaveImage: { input: { required: { images: ['IMAGE'], filename_prefix: ['STRING'] } } },
    };
    const api = convertUiGraphToApiWorkflow(uiGraph, objInfo);
    expect(api['30']).toBeUndefined();
    expect(api['30:6'].class_type).toBe('CLIPTextEncode');
    expect(api['30:6'].inputs.text).toBe('cyberpunk whale');
    expect(api['29'].inputs.images).toEqual(['30:6', 0]);
    expect(api['29'].inputs.filename_prefix).toBe('Krea2_turbo');
  });

  it('handles COMFY_DYNAMICCOMBO_V3 widgets without misaligning subsequent INT inputs', () => {
    const uiGraph = {
      nodes: [
        {
          id: 1,
          type: 'Krea2ImageNode',
          mode: 0,
          inputs: [],
          widgets_values: [
            'neon whale',
            'Krea 2 Medium',
            '16:9',
            '1K',
            'medium',
            123456,
            'randomize',
          ],
        },
      ],
      links: [],
    };
    const objInfo = {
      Krea2ImageNode: {
        input: {
          required: {
            prompt: ['STRING'],
            model: [
              'COMFY_DYNAMICCOMBO_V3',
              {
                options: [
                  {
                    key: 'Krea 2 Medium',
                    inputs: {
                      required: {
                        aspect_ratio: ['COMBO'],
                        resolution: ['COMBO'],
                        creativity: ['COMBO'],
                      },
                    },
                  },
                ],
              },
            ],
            seed: ['INT'],
          },
        },
      },
    };
    const api = convertUiGraphToApiWorkflow(uiGraph, objInfo);
    expect(api['1'].inputs).toEqual({
      prompt: 'neon whale',
      model: 'Krea 2 Medium',
      'model.aspect_ratio': '16:9',
      'model.resolution': '1K',
      'model.creativity': 'medium',
      seed: 123456,
    });
  });
});
