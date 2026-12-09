/**
 * ComfyUI Workflow-in-a-Box utilities:
 *  - Extract embedded ComfyUI API workflow JSON from PNG tEXt/iTXt metadata
 *  - Auto-detect standard inputs (prompt, negative, resolution, batch, steps, cfg, seed, frames)
 *  - Patch parameters cleanly into any ComfyUI API workflow
 *  - Discover & load workflows directly from a connected ComfyUI server (/api/userdata)
 *  - Execute raw ComfyUI API workflows via /api/comfy proxy and collect all image/video outputs
 */

export interface ComfyApiNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: { title?: string };
}

export type ComfyApiWorkflow = Record<string, ComfyApiNode>;

export interface ComfyWorkflowParams {
  prompt?: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  batchSize?: number;
  steps?: number;
  cfg?: number;
  seed?: number;
  frames?: number;
  imageName?: string;
}

export interface DetectedWorkflowBindings {
  positiveNode?: { nodeId: string; key: string; current: string };
  negativeNode?: { nodeId: string; key: string; current: string };
  sizeNode?: { nodeId: string; widthKey: string; heightKey: string; width: number; height: number };
  batchNode?: { nodeId: string; key: string; current: number };
  framesNode?: { nodeId: string; key: string; current: number };
  stepsNode?: { nodeId: string; key: string; current: number };
  cfgNode?: { nodeId: string; key: string; current: number };
  seedNode?: { nodeId: string; key: string; current: number };
  loadImageNode?: { nodeId: string; key: string; current: string };
  isVideo: boolean;
}

export interface SavedComfyWorkflow {
  id: string;
  name: string;
  source: 'json' | 'png' | 'server' | 'raw';
  workflow: ComfyApiWorkflow;
  createdAt: number;
}

export interface ComfyRunOutput {
  filename: string;
  subfolder: string;
  type: string;
  mimeType: string;
  base64: string;
  isVideo: boolean;
}

const STORAGE_KEY = 'openroom-comfy-workflows';
const COMFY_PROXY_PATH = '/api/comfy';

export interface ComfyUiNode {
  id: number | string;
  type: string;
  mode?: number;
  title?: string;
  widgets_values?: unknown[];
  inputs?: Array<{ name: string; type?: string; link?: number | null; widget?: { name?: string } }>;
}

export interface ComfyUiSubgraphLink {
  id: number;
  origin_id: number | string;
  origin_slot: number;
  target_id: number | string;
  target_slot: number;
  type?: string;
}

export interface ComfyUiSubgraph {
  id: string;
  name?: string;
  inputNode?: { id: number | string };
  outputNode?: { id: number | string };
  inputs?: Array<{ name: string; linkIds?: number[] }>;
  outputs?: Array<{ name: string; linkIds?: number[] }>;
  nodes?: ComfyUiNode[];
  links?: Array<
    ComfyUiSubgraphLink | [number, number | string, number, number | string, number, string?]
  >;
}

export interface ComfyUiWorkflow {
  nodes: ComfyUiNode[];
  links: Array<
    ComfyUiSubgraphLink | [number, number | string, number, number | string, number, string?]
  >;
  definitions?: {
    subgraphs?: ComfyUiSubgraph[];
  };
}

export function isComfyUiWorkflow(obj: unknown): obj is ComfyUiWorkflow {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const rec = obj as Record<string, unknown>;
  return Array.isArray(rec.nodes) && Array.isArray(rec.links);
}

const SKIP_UI_NODE_TYPES = new Set([
  'Note',
  'MarkdownNote',
  'Reroute',
  'PrimitiveNode',
  'SetNode',
  'GetNode',
]);

const SEED_CONTROL_VALUES = new Set(['fixed', 'increment', 'decrement', 'randomize']);

export interface ComfyObjectInfoEntry {
  input?: {
    required?: Record<string, unknown[]>;
    optional?: Record<string, unknown[]>;
  };
}

export type ComfyObjectInfoMap = Record<string, ComfyObjectInfoEntry>;

const objectInfoCache = new Map<string, ComfyObjectInfoMap>();

/**
 * Fetch ComfyUI /object_info (cached per baseUrl) so UI-format workflow graphs
 * can be converted programmatically into API-format prompts.
 */
export async function fetchComfyObjectInfo(baseUrl: string): Promise<ComfyObjectInfoMap> {
  const base = normalizeBaseUrl(baseUrl);
  const cached = objectInfoCache.get(base);
  if (cached) return cached;
  const res = await fetch(COMFY_PROXY_PATH, {
    method: 'GET',
    headers: { 'X-Comfy-Target-URL': `${base}/object_info` },
  });
  if (!res.ok) {
    throw new Error(`ComfyUI /object_info failed (${res.status})`);
  }
  const data = (await res.json()) as ComfyObjectInfoMap;
  objectInfoCache.set(base, data);
  return data;
}

function parseUiLink(
  link: ComfyUiSubgraphLink | [number, number | string, number, number | string, number, string?],
): {
  id: number;
  originId: string;
  originSlot: number;
  targetId: string;
  targetSlot: number;
} | null {
  if (Array.isArray(link) && link.length >= 5) {
    return {
      id: Number(link[0]),
      originId: String(link[1]),
      originSlot: Number(link[2]),
      targetId: String(link[3]),
      targetSlot: Number(link[4]),
    };
  }
  if (link && typeof link === 'object' && !Array.isArray(link) && 'id' in link) {
    return {
      id: Number(link.id),
      originId: String(link.origin_id),
      originSlot: Number(link.origin_slot),
      targetId: String(link.target_id),
      targetSlot: Number(link.target_slot),
    };
  }
  return null;
}

/**
 * Convert a ComfyUI UI-format workflow ({ nodes, links, definitions?.subgraphs })
 * into ComfyUI API format using /object_info metadata to map widgets_values to named inputs.
 */
export function convertUiGraphToApiWorkflow(
  ui: ComfyUiWorkflow,
  objectInfo: ComfyObjectInfoMap,
): ComfyApiWorkflow {
  const subgraphMap = new Map<string, ComfyUiSubgraph>();
  for (const sg of ui.definitions?.subgraphs || []) {
    if (sg?.id) subgraphMap.set(sg.id, sg);
  }

  type ResolvedSource =
    | { kind: 'link'; fromNode: string; fromSlot: number }
    | { kind: 'value'; value: unknown };

  const api: ComfyApiWorkflow = {};

  function processGraph(
    nodes: ComfyUiNode[],
    links: ComfyUiWorkflow['links'],
    idPrefix: string,
    externalInputResolver?: (slotIndex: number) => ResolvedSource | null,
  ): Map<number, { fromNode: string; fromSlot: number }> {
    const rawLinkMap = new Map<
      number,
      { originId: string; originSlot: number; targetId: string; targetSlot: number }
    >();
    for (const raw of links || []) {
      const parsed = parseUiLink(raw);
      if (parsed) {
        rawLinkMap.set(parsed.id, {
          originId: parsed.originId,
          originSlot: parsed.originSlot,
          targetId: parsed.targetId,
          targetSlot: parsed.targetSlot,
        });
      }
    }

    // Track output remapping for any subgraph nodes inside this graph
    const subgraphOutputRemap = new Map<
      string,
      Map<number, { fromNode: string; fromSlot: number }>
    >();

    const resolveLinkSource = (linkId: number): ResolvedSource | null => {
      const l = rawLinkMap.get(linkId);
      if (!l) return null;
      if (externalInputResolver && l.originId === '-10') {
        return externalInputResolver(l.originSlot);
      }
      const sgOuts = subgraphOutputRemap.get(l.originId);
      if (sgOuts) {
        const mapped = sgOuts.get(l.originSlot);
        if (mapped) return { kind: 'link', fromNode: mapped.fromNode, fromSlot: mapped.fromSlot };
      }
      return {
        kind: 'link',
        fromNode: idPrefix ? `${idPrefix}:${l.originId}` : l.originId,
        fromSlot: l.originSlot,
      };
    };

    // Pass 1: Flatten any subgraph nodes first so downstream nodes can resolve their outputs
    for (const node of nodes || []) {
      if (!node || !node.type) continue;
      if (node.mode === 2 || node.mode === 4) continue;
      const sg = subgraphMap.get(node.type);
      if (!sg) continue;

      const nodeKey = String(node.id);
      const nestedPrefix = idPrefix ? `${idPrefix}:${nodeKey}` : nodeKey;
      const outerWidgets = Array.isArray(node.widgets_values) ? node.widgets_values : [];
      const outerInputsByName = new Map<string, { link?: number | null }>();
      for (const inp of node.inputs || []) {
        outerInputsByName.set(inp.name, inp);
      }

      const sgInputs = sg.inputs || [];
      const childResolver = (slotIndex: number): ResolvedSource | null => {
        const sgInp = sgInputs[slotIndex];
        if (sgInp) {
          const outerInp = outerInputsByName.get(sgInp.name);
          if (outerInp && outerInp.link !== null && outerInp.link !== undefined) {
            return resolveLinkSource(Number(outerInp.link));
          }
        }
        if (slotIndex < outerWidgets.length) {
          return { kind: 'value', value: outerWidgets[slotIndex] };
        }
        return null;
      };

      const sgOutputs = processGraph(sg.nodes || [], sg.links || [], nestedPrefix, childResolver);
      subgraphOutputRemap.set(nodeKey, sgOutputs);
    }

    // Pass 2: Emit normal executable nodes
    for (const node of nodes || []) {
      if (!node || !node.type || SKIP_UI_NODE_TYPES.has(node.type)) continue;
      if (node.mode === 2 || node.mode === 4) continue;
      if (subgraphMap.has(node.type)) continue;

      const info = objectInfo[node.type];
      const inputs: Record<string, unknown> = {};
      const linkedInputNames = new Set<string>();

      for (const inp of node.inputs || []) {
        if (inp.link !== null && inp.link !== undefined) {
          const src = resolveLinkSource(Number(inp.link));
          if (src) {
            if (src.kind === 'link') {
              inputs[inp.name] = [src.fromNode, src.fromSlot];
            } else {
              inputs[inp.name] = src.value;
            }
            linkedInputNames.add(inp.name);
          }
        }
      }

      const widgetVals = Array.isArray(node.widgets_values) ? node.widgets_values : [];
      const schemaEntries: Array<[string, unknown[]]> = [];
      if (info?.input?.required) {
        schemaEntries.push(...Object.entries(info.input.required));
      }
      if (info?.input?.optional) {
        schemaEntries.push(...Object.entries(info.input.optional));
      }

      let wIdx = 0;
      const consumeSchemaEntries = (entries: Array<[string, unknown[]]>, keyPrefix = ''): void => {
        for (const [rawName, spec] of entries) {
          const inputName = keyPrefix ? `${keyPrefix}.${rawName}` : rawName;
          const typeSpec = Array.isArray(spec) ? spec[0] : undefined;
          const metaSpec =
            Array.isArray(spec) && spec[1] && typeof spec[1] === 'object'
              ? (spec[1] as Record<string, unknown>)
              : null;

          if (typeSpec === 'COMFY_DYNAMICCOMBO_V3') {
            let selectedVal: unknown;
            if (!linkedInputNames.has(inputName) && wIdx < widgetVals.length) {
              selectedVal = widgetVals[wIdx];
              inputs[inputName] = selectedVal;
              wIdx++;
            } else if (linkedInputNames.has(inputName)) {
              const hasWidgetSlot = (node.inputs || []).some(
                (i) => i.name === inputName && i.widget,
              );
              if (hasWidgetSlot && wIdx < widgetVals.length) {
                selectedVal = widgetVals[wIdx];
                wIdx++;
              }
            }
            const opts = Array.isArray(metaSpec?.options)
              ? (metaSpec.options as Array<{
                  key?: unknown;
                  inputs?: {
                    required?: Record<string, unknown[]>;
                    optional?: Record<string, unknown[]>;
                  };
                }>)
              : [];
            const matchedOpt = opts.find((o) => o?.key === selectedVal) || opts[0];
            if (matchedOpt?.inputs) {
              const subEntries: Array<[string, unknown[]]> = [];
              if (matchedOpt.inputs.required) {
                subEntries.push(...Object.entries(matchedOpt.inputs.required));
              }
              if (matchedOpt.inputs.optional) {
                subEntries.push(...Object.entries(matchedOpt.inputs.optional));
              }
              consumeSchemaEntries(subEntries, inputName);
            }
            continue;
          }

          const isWidgetType =
            Array.isArray(typeSpec) ||
            typeSpec === 'INT' ||
            typeSpec === 'FLOAT' ||
            typeSpec === 'STRING' ||
            typeSpec === 'BOOLEAN' ||
            typeSpec === 'COMBO';

          if (!isWidgetType) continue;

          if (linkedInputNames.has(inputName)) {
            const hasWidgetSlot = (node.inputs || []).some((i) => i.name === inputName && i.widget);
            if (hasWidgetSlot && wIdx < widgetVals.length) {
              wIdx++;
              if (
                (rawName === 'seed' || rawName === 'noise_seed') &&
                wIdx < widgetVals.length &&
                typeof widgetVals[wIdx] === 'string' &&
                SEED_CONTROL_VALUES.has(String(widgetVals[wIdx]))
              ) {
                wIdx++;
              }
            }
            continue;
          }

          if (wIdx < widgetVals.length) {
            inputs[inputName] = widgetVals[wIdx];
            wIdx++;
            if (
              (rawName === 'seed' || rawName === 'noise_seed') &&
              wIdx < widgetVals.length &&
              typeof widgetVals[wIdx] === 'string' &&
              SEED_CONTROL_VALUES.has(String(widgetVals[wIdx]))
            ) {
              wIdx++;
            }
          }
        }
      };

      consumeSchemaEntries(schemaEntries);

      const fullId = idPrefix ? `${idPrefix}:${node.id}` : String(node.id);
      api[fullId] = {
        class_type: node.type,
        inputs,
        ...(node.title ? { _meta: { title: node.title } } : {}),
      };
    }

    // Collect output links going to subgraph outputNode (-20)
    const graphOutputs = new Map<number, { fromNode: string; fromSlot: number }>();
    for (const l of rawLinkMap.values()) {
      if (l.targetId === '-20') {
        const sgOuts = subgraphOutputRemap.get(l.originId);
        const mappedOut = sgOuts?.get(l.originSlot);
        if (mappedOut) {
          graphOutputs.set(l.targetSlot, mappedOut);
        } else {
          graphOutputs.set(l.targetSlot, {
            fromNode: idPrefix ? `${idPrefix}:${l.originId}` : l.originId,
            fromSlot: l.originSlot,
          });
        }
      }
    }
    return graphOutputs;
  }

  processGraph(ui.nodes || [], ui.links || [], '');
  return api;
}

export function isComfyApiWorkflow(obj: unknown): obj is ComfyApiWorkflow {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const record = obj as Record<string, unknown>;
  // UI graph workflows have top-level "nodes" array and "links" array.
  if (Array.isArray(record.nodes) && Array.isArray(record.links)) return false;
  const entries = Object.values(record);
  if (entries.length === 0) return false;
  return entries.some(
    (v) =>
      !!v &&
      typeof v === 'object' &&
      typeof (v as ComfyApiNode).class_type === 'string' &&
      !!(v as ComfyApiNode).inputs &&
      typeof (v as ComfyApiNode).inputs === 'object',
  );
}

/**
 * Keep only nodes that feed an output node (SaveImage, PreviewImage, video combine).
 * Saved ComfyUI graphs often carry dead branches whose custom nodes are not installed;
 * those must not fail pre-flight or /prompt validation.
 */
export function pruneUnreachableNodes(workflow: ComfyApiWorkflow): ComfyApiWorkflow {
  const outputIds = Object.keys(workflow).filter((id) => {
    const cls = workflow[id].class_type;
    return /^(Save|Preview)/i.test(cls) || /VideoCombine/i.test(cls);
  });
  if (outputIds.length === 0) return workflow;

  const refsOf = (value: unknown, out: string[] = []): string[] => {
    if (Array.isArray(value)) {
      if (value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number') {
        out.push(value[0]);
      } else {
        for (const item of value) refsOf(item, out);
      }
    } else if (value && typeof value === 'object') {
      for (const item of Object.values(value as Record<string, unknown>)) refsOf(item, out);
    }
    return out;
  };

  const keep = new Set<string>();
  const stack = [...outputIds];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (keep.has(id) || !workflow[id]) continue;
    keep.add(id);
    stack.push(...refsOf(workflow[id].inputs));
  }

  const pruned: ComfyApiWorkflow = {};
  for (const id of Object.keys(workflow)) {
    if (keep.has(id)) pruned[id] = workflow[id];
  }
  return pruned;
}

/**
 * Parse a PNG binary buffer and extract ComfyUI's embedded `prompt` (API workflow)
 * or `workflow` metadata chunk without external dependencies.
 */
export function extractComfyWorkflowFromPng(buffer: ArrayBuffer): {
  apiWorkflow: ComfyApiWorkflow | null;
  uiWorkflow: ComfyUiWorkflow | null;
  hasUiGraphOnly: boolean;
} {
  const bytes = new Uint8Array(buffer);
  // Check PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return { apiWorkflow: null, uiWorkflow: null, hasUiGraphOnly: false };
  }

  const view = new DataView(buffer);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let offset = 8;
  let promptJson: string | null = null;
  let workflowJson: string | null = null;

  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > bytes.length) break;

    if (type === 'tEXt' || type === 'iTXt') {
      const chunk = bytes.subarray(dataStart, dataEnd);
      const nullIdx = chunk.indexOf(0);
      if (nullIdx > 0) {
        const keyword = decoder.decode(chunk.subarray(0, nullIdx)).trim().toLowerCase();
        let text = '';
        if (type === 'tEXt') {
          text = decoder.decode(chunk.subarray(nullIdx + 1));
        } else {
          // iTXt: keyword \0 compressionFlag(1) compressionMethod(1) langTag \0 translatedKey \0 text
          const compFlag = chunk[nullIdx + 1];
          if (compFlag === 0) {
            let p = nullIdx + 3;
            const z1 = chunk.indexOf(0, p);
            if (z1 >= 0) {
              p = z1 + 1;
              const z2 = chunk.indexOf(0, p);
              if (z2 >= 0) {
                text = decoder.decode(chunk.subarray(z2 + 1));
              }
            }
          }
        }
        if (keyword === 'prompt' && text) promptJson = text;
        if (keyword === 'workflow' && text) workflowJson = text;
      }
    }

    if (type === 'IEND') break;
    offset = dataEnd + 4; // skip CRC
  }

  if (promptJson) {
    try {
      const parsed = JSON.parse(promptJson);
      if (isComfyApiWorkflow(parsed)) {
        return { apiWorkflow: parsed, uiWorkflow: null, hasUiGraphOnly: false };
      }
    } catch {
      // ignore invalid JSON
    }
  }

  if (workflowJson) {
    try {
      const parsed = JSON.parse(workflowJson);
      if (isComfyApiWorkflow(parsed)) {
        return { apiWorkflow: parsed, uiWorkflow: null, hasUiGraphOnly: false };
      }
      if (isComfyUiWorkflow(parsed)) {
        return { apiWorkflow: null, uiWorkflow: parsed, hasUiGraphOnly: true };
      }
      return { apiWorkflow: null, uiWorkflow: null, hasUiGraphOnly: true };
    } catch {
      // ignore
    }
  }

  return { apiWorkflow: null, uiWorkflow: null, hasUiGraphOnly: false };
}

/**
 * Inspect any ComfyUI API workflow and auto-detect standard user-facing parameters.
 */
export function inspectComfyWorkflow(workflow: ComfyApiWorkflow): DetectedWorkflowBindings {
  const bindings: DetectedWorkflowBindings = { isVideo: false };
  const promptCandidates: Array<{ nodeId: string; key: string; text: string; title: string }> = [];

  for (const [nodeId, node] of Object.entries(workflow)) {
    if (!node || typeof node !== 'object' || !node.inputs) continue;
    const ct = (node.class_type || '').toLowerCase();
    const title = (node._meta?.title || '').toLowerCase();
    const inputs = node.inputs;

    if (
      ct.includes('video') ||
      ct.includes('animatedwebp') ||
      ct.includes('vhs_') ||
      ct.includes('ltxv') ||
      ct.includes('hunyuan') ||
      ct.includes('wan')
    ) {
      bindings.isVideo = true;
    }

    // Prompt text nodes
    if (
      ct.includes('cliptextencode') ||
      ct.includes('textencode') ||
      ct.includes('prompt') ||
      ct.includes('stringmultiline')
    ) {
      for (const key of ['text', 'prompt', 'string', 'positive']) {
        if (typeof inputs[key] === 'string') {
          promptCandidates.push({ nodeId, key, text: inputs[key] as string, title });
          break;
        }
      }
    }

    // Width / Height (Resolution)
    if (
      !bindings.sizeNode &&
      typeof inputs.width === 'number' &&
      typeof inputs.height === 'number'
    ) {
      bindings.sizeNode = {
        nodeId,
        widthKey: 'width',
        heightKey: 'height',
        width: inputs.width,
        height: inputs.height,
      };
    }

    // Batch size (Number of images)
    if (!bindings.batchNode && typeof inputs.batch_size === 'number') {
      bindings.batchNode = { nodeId, key: 'batch_size', current: inputs.batch_size };
    }

    // Video frame count / length
    if (!bindings.framesNode) {
      for (const fKey of ['length', 'num_frames', 'frame_count', 'frames']) {
        if (typeof inputs[fKey] === 'number' && (inputs[fKey] as number) > 1) {
          bindings.framesNode = { nodeId, key: fKey, current: inputs[fKey] as number };
          bindings.isVideo = true;
          break;
        }
      }
    }

    // Steps
    if (!bindings.stepsNode && typeof inputs.steps === 'number') {
      bindings.stepsNode = { nodeId, key: 'steps', current: inputs.steps };
    }

    // CFG
    if (!bindings.cfgNode && typeof inputs.cfg === 'number') {
      bindings.cfgNode = { nodeId, key: 'cfg', current: inputs.cfg };
    }

    // Seed
    if (!bindings.seedNode) {
      for (const sKey of ['seed', 'noise_seed']) {
        if (typeof inputs[sKey] === 'number') {
          bindings.seedNode = { nodeId, key: sKey, current: inputs[sKey] as number };
          break;
        }
      }
    }

    // Reference / input image loader (LoadImage)
    if (
      !bindings.loadImageNode &&
      /loadimage/i.test(node.class_type) &&
      typeof inputs.image === 'string'
    ) {
      bindings.loadImageNode = { nodeId, key: 'image', current: inputs.image };
    }
  }

  // Pick positive vs negative prompt node
  if (promptCandidates.length > 0) {
    const explicitNeg = promptCandidates.find(
      (c) =>
        c.title.includes('negative') ||
        c.title.includes('neg') ||
        /\b(ugly|blurry|bad anatomy|watermark|lowres)\b/i.test(c.text),
    );
    const explicitPos = promptCandidates.find(
      (c) => c !== explicitNeg && (c.title.includes('positive') || c.title.includes('prompt')),
    );
    const pos =
      explicitPos || promptCandidates.find((c) => c !== explicitNeg) || promptCandidates[0];
    bindings.positiveNode = { nodeId: pos.nodeId, key: pos.key, current: pos.text };
    const neg = explicitNeg || promptCandidates.find((c) => c !== pos);
    if (neg && neg !== pos) {
      bindings.negativeNode = { nodeId: neg.nodeId, key: neg.key, current: neg.text };
    }
  }

  return bindings;
}

/**
 * Return a deep-cloned ComfyUI API workflow with user parameters applied.
 */
export function applyParamsToWorkflow(
  workflow: ComfyApiWorkflow,
  params: ComfyWorkflowParams,
): ComfyApiWorkflow {
  const cloned: ComfyApiWorkflow = JSON.parse(JSON.stringify(workflow));
  const b = inspectComfyWorkflow(cloned);

  if (params.prompt !== undefined && b.positiveNode) {
    cloned[b.positiveNode.nodeId].inputs[b.positiveNode.key] = params.prompt;
  }
  if (params.negativePrompt !== undefined && b.negativeNode) {
    cloned[b.negativeNode.nodeId].inputs[b.negativeNode.key] = params.negativePrompt;
  }
  if (b.sizeNode) {
    if (typeof params.width === 'number' && params.width >= 64) {
      cloned[b.sizeNode.nodeId].inputs[b.sizeNode.widthKey] = Math.round(params.width);
    }
    if (typeof params.height === 'number' && params.height >= 64) {
      cloned[b.sizeNode.nodeId].inputs[b.sizeNode.heightKey] = Math.round(params.height);
    }
  }
  if (b.batchNode && typeof params.batchSize === 'number' && params.batchSize >= 1) {
    cloned[b.batchNode.nodeId].inputs[b.batchNode.key] = Math.min(8, Math.round(params.batchSize));
  }
  if (b.framesNode && typeof params.frames === 'number' && params.frames >= 1) {
    cloned[b.framesNode.nodeId].inputs[b.framesNode.key] = Math.round(params.frames);
  }
  if (b.loadImageNode && typeof params.imageName === 'string' && params.imageName.trim()) {
    cloned[b.loadImageNode.nodeId].inputs[b.loadImageNode.key] = params.imageName.trim();
  }
  if (b.stepsNode && typeof params.steps === 'number' && params.steps >= 1) {
    cloned[b.stepsNode.nodeId].inputs[b.stepsNode.key] = Math.round(params.steps);
  }
  if (b.cfgNode && typeof params.cfg === 'number' && params.cfg >= 0) {
    cloned[b.cfgNode.nodeId].inputs[b.cfgNode.key] = params.cfg;
  }
  if (b.seedNode) {
    const resolvedSeed =
      typeof params.seed === 'number' && params.seed >= 0
        ? Math.floor(params.seed)
        : Math.floor(Math.random() * 1e14);
    cloned[b.seedNode.nodeId].inputs[b.seedNode.key] = resolvedSeed;
  }

  return cloned;
}

export function loadSavedWorkflows(): SavedComfyWorkflow[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveWorkflowPreset(entry: SavedComfyWorkflow): SavedComfyWorkflow[] {
  const existing = loadSavedWorkflows().filter((w) => w.id !== entry.id);
  const next = [entry, ...existing].slice(0, 30);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function deleteWorkflowPreset(id: string): SavedComfyWorkflow[] {
  const next = loadSavedWorkflows().filter((w) => w.id !== id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

function normalizeBaseUrl(baseUrl: string): string {
  return (baseUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '');
}

/**
 * Query a running ComfyUI server for saved workflow files via /api/userdata?dir=workflows.
 * Throws if ComfyUI is unreachable or returns an error status.
 */
export async function fetchComfyServerWorkflows(baseUrl: string): Promise<string[]> {
  const base = normalizeBaseUrl(baseUrl);
  let lastError = '';
  for (const path of [
    '/api/userdata?dir=workflows&recurse=true',
    '/userdata?dir=workflows&recurse=true',
  ]) {
    try {
      const res = await fetch(COMFY_PROXY_PATH, {
        method: 'GET',
        headers: { 'X-Comfy-Target-URL': `${base}${path}` },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        lastError = `HTTP ${res.status}${body ? `: ${body.slice(0, 120)}` : ''}`;
        continue;
      }
      const data = await res.json();
      if (Array.isArray(data)) {
        return data
          .map((item) => (typeof item === 'string' ? item : String(item?.path || item?.name || '')))
          .filter((name) => name.toLowerCase().endsWith('.json'));
      }
      return [];
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(
    `Could not reach ComfyUI at ${base} (${lastError || 'no response'}). Check that ComfyUI is running and the URL in Settings matches.`,
  );
}

/**
 * Fetch a single workflow JSON file from the ComfyUI server.
 */
export async function fetchComfyServerWorkflow(
  baseUrl: string,
  workflowFile: string,
): Promise<unknown> {
  const base = normalizeBaseUrl(baseUrl);
  const cleanName = workflowFile.replace(/^workflows\//, '');
  const encoded = encodeURIComponent(`workflows/${cleanName}`);
  for (const path of [`/api/userdata/${encoded}`, `/userdata/${encoded}`]) {
    const res = await fetch(COMFY_PROXY_PATH, {
      method: 'GET',
      headers: { 'X-Comfy-Target-URL': `${base}${path}` },
    });
    if (res.ok) {
      return res.json();
    }
  }
  throw new Error(`Could not load workflow "${workflowFile}" from ComfyUI`);
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * Fetch an image URL (same-origin /api/session-data, data URL, or public path) and upload it
 * to ComfyUI /upload/image so it can be referenced by a LoadImage node.
 */
export async function uploadImageUrlToComfy(
  baseUrl: string,
  imageUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const base = normalizeBaseUrl(baseUrl);
  const res = await fetch(imageUrl, { signal });
  if (!res.ok) {
    throw new Error(`Could not fetch reference image (${res.status}): ${imageUrl.slice(0, 80)}`);
  }
  const blob = await res.blob();
  const mime = blob.type || 'image/png';
  const ext =
    mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
  const filename = `openbloom_ref_${Date.now()}.${ext}`;
  const form = new FormData();
  form.append('image', blob, filename);
  form.append('overwrite', 'true');

  const upRes = await fetch(COMFY_PROXY_PATH, {
    method: 'POST',
    headers: { 'X-Comfy-Target-URL': `${base}/upload/image` },
    body: form,
    signal,
  });
  if (!upRes.ok) {
    const errText = await upRes.text().catch(() => '');
    throw new Error(`ComfyUI /upload/image failed (${upRes.status}): ${errText.slice(0, 200)}`);
  }
  const data = (await upRes.json()) as { name?: string; subfolder?: string };
  if (!data?.name) throw new Error('ComfyUI /upload/image returned no filename');
  return data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
}

/**
 * Submit a ComfyUI API workflow, poll /history until completion, and fetch all output images/videos.
 */
export async function runComfyApiWorkflow(
  baseUrl: string,
  workflow: ComfyApiWorkflow,
  onStatus?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<ComfyRunOutput[]> {
  const base = normalizeBaseUrl(baseUrl);
  const clientId = `openbloom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const active = pruneUnreachableNodes(workflow);

  onStatus?.('Validating workflow nodes…');
  try {
    const objInfo = await fetchComfyObjectInfo(base);
    const missingNodes = Array.from(
      new Set(
        Object.values(active)
          .map((n) => n?.class_type)
          .filter((ct): ct is string => typeof ct === 'string' && !objInfo[ct]),
      ),
    );
    if (missingNodes.length > 0) {
      throw new Error(
        `ComfyUI pre-flight failed: missing node class(es) not installed on server: ${missingNodes.join(', ')}`,
      );
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('ComfyUI pre-flight failed:')) {
      throw e;
    }
    // If /object_info couldn't be fetched, let /prompt validate directly
  }

  onStatus?.('Submitting workflow to ComfyUI…');
  const submitRes = await fetch(COMFY_PROXY_PATH, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Comfy-Target-URL': `${base}/prompt`,
    },
    body: JSON.stringify({ prompt: active, client_id: clientId }),
    signal,
  });

  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => '');
    let formatted = errText.slice(0, 1600);
    try {
      const parsed = JSON.parse(errText) as {
        error?: { type?: string; message?: string; details?: string };
        node_errors?: Record<
          string,
          {
            class_type?: string;
            errors?: Array<{
              type?: string;
              message?: string;
              details?: string;
              extra_info?: Record<string, unknown>;
            }>;
          }
        >;
      };
      const lines: string[] = [];
      if (parsed.error?.message) {
        lines.push(
          `${parsed.error.message}${parsed.error.details ? ` (${parsed.error.details})` : ''}`,
        );
      }
      if (parsed.node_errors && typeof parsed.node_errors === 'object') {
        for (const [nodeId, info] of Object.entries(parsed.node_errors)) {
          const sentNode = workflow[nodeId];
          const cls = info.class_type || sentNode?.class_type || 'unknown';
          const errs = (info.errors || [])
            .map((e) => {
              const field = e.extra_info?.input_name ? ` [${e.extra_info.input_name}]` : '';
              const got =
                e.extra_info?.received_value !== undefined
                  ? ` (got ${JSON.stringify(e.extra_info.received_value)})`
                  : '';
              return `${e.type || 'error'}${field}: ${e.message || ''}${e.details ? ` — ${e.details}` : ''}${got}`;
            })
            .join('; ');
          const sentSummary = sentNode
            ? ` | sent_inputs=${JSON.stringify(sentNode.inputs).slice(0, 400)}`
            : '';
          lines.push(`node ${nodeId} (${cls}): ${errs}${sentSummary}`);
        }
      }
      if (lines.length > 0) formatted = lines.join('\n');
    } catch {
      // keep raw text fallback
    }
    throw new Error(`ComfyUI /prompt failed (${submitRes.status}):\n${formatted}`);
  }

  const submitted = (await submitRes.json()) as { prompt_id?: string; error?: unknown };
  const promptId = submitted.prompt_id;
  if (!promptId) {
    throw new Error(`ComfyUI rejected workflow: ${JSON.stringify(submitted.error || submitted)}`);
  }

  onStatus?.('Running in ComfyUI…');
  const deadline = Date.now() + 10 * 60 * 1000;
  let entry: {
    status?: { status_str?: string; messages?: unknown[] };
    outputs?: Record<
      string,
      {
        images?: Array<{ filename: string; subfolder?: string; type?: string }>;
        gifs?: Array<{ filename: string; subfolder?: string; type?: string }>;
        videos?: Array<{ filename: string; subfolder?: string; type?: string }>;
      }
    >;
  } | null = null;

  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('Cancelled');
    await new Promise((r) => setTimeout(r, 1000));
    const histRes = await fetch(COMFY_PROXY_PATH, {
      method: 'GET',
      headers: { 'X-Comfy-Target-URL': `${base}/history/${encodeURIComponent(promptId)}` },
      signal,
    });
    if (!histRes.ok) continue;
    const hist = (await histRes.json()) as Record<string, typeof entry>;
    if (hist && hist[promptId]) {
      entry = hist[promptId];
      if (entry?.status?.status_str === 'error') {
        const rawMsg = JSON.stringify(entry.status.messages || '');
        const vramMatch = /VRAM grow failed:\s*(\d+)\s*bytes/i.exec(rawMsg);
        if (vramMatch || /OutOfMemoryError|CUDA out of memory/i.test(rawMsg)) {
          const mbShort = vramMatch ? Math.round(Number(vramMatch[1]) / (1024 * 1024)) : null;
          const hint = mbShort
            ? `GPU VRAM exhausted (~${mbShort} MB short).`
            : 'GPU VRAM exhausted (CUDA out of memory).';
          throw new Error(
            `${hint} Try unloading/switching the LLM model, lowering resolution, or using an int8 workflow. Raw error: ${rawMsg.slice(0, 600)}`,
          );
        }
        throw new Error(`ComfyUI execution error: ${rawMsg.slice(0, 1000)}`);
      }
      if (entry?.outputs && Object.keys(entry.outputs).length > 0) {
        break;
      }
    }
  }

  if (!entry?.outputs) {
    throw new Error('ComfyUI workflow timed out or produced no outputs.');
  }

  const mediaRefs: Array<{ filename: string; subfolder: string; type: string; isVideo: boolean }> =
    [];
  for (const nodeOut of Object.values(entry.outputs)) {
    for (const img of nodeOut.images || []) {
      mediaRefs.push({
        filename: img.filename,
        subfolder: img.subfolder || '',
        type: img.type || 'output',
        isVideo: /\.(mp4|webm|mov|gif)$/i.test(img.filename),
      });
    }
    for (const vid of [...(nodeOut.gifs || []), ...(nodeOut.videos || [])]) {
      mediaRefs.push({
        filename: vid.filename,
        subfolder: vid.subfolder || '',
        type: vid.type || 'output',
        isVideo: true,
      });
    }
  }

  if (mediaRefs.length === 0) {
    const statusInfo = entry?.status ? JSON.stringify(entry.status).slice(0, 600) : 'none';
    const outputKeys = entry?.outputs ? Object.keys(entry.outputs).join(', ') : 'none';
    throw new Error(
      `ComfyUI finished but returned no output images or videos. outputNodes=[${outputKeys}] status=${statusInfo}`,
    );
  }

  onStatus?.(`Downloading ${mediaRefs.length} output(s)…`);
  const results: ComfyRunOutput[] = [];
  for (const ref of mediaRefs) {
    const qs = new URLSearchParams({
      filename: ref.filename,
      subfolder: ref.subfolder,
      type: ref.type,
    });
    const viewRes = await fetch(COMFY_PROXY_PATH, {
      method: 'GET',
      headers: { 'X-Comfy-Target-URL': `${base}/view?${qs.toString()}` },
      signal,
    });
    if (!viewRes.ok) continue;
    const mimeType =
      viewRes.headers.get('content-type') ||
      (ref.isVideo ? 'video/mp4' : ref.filename.endsWith('.webp') ? 'image/webp' : 'image/png');
    const buf = await viewRes.arrayBuffer();
    results.push({
      ...ref,
      mimeType,
      base64: arrayBufferToBase64(buf),
    });
  }

  return results;
}
