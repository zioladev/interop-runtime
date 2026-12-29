// Provider-definition validation + surface normalization.
//
// validateDefinition checks a declared effect and the cross-model JSON-Schema subset (the same
// spirit as @zioladev/provider-tools). A violation here is provider_definition. Annotations and
// keywords this runtime doesn't evaluate are disclosed, never failed (D47).

import type { JsonSchema, NormalizedTool, ToolDef } from './types.ts';
import type { RuntimeTool } from './reference-runtime.ts';

const SUPPORTED_TYPES = new Set(['object', 'string', 'number', 'integer', 'boolean', 'array']);

// D47: three kinds of schema keyword, kept apart so a limitation of THIS runtime is never reported
// as a fault of the PROVIDER (fieldbook 07.01).
//
//   STRUCTURE   — shapes the schema; walked here, and inside the cross-model subset.
//   ENFORCED    — what validateInput actually checks at call time (top-level properties only).
//   ACCEPTED    — validation keywords that are fine to declare but are NOT evaluated by this
//                 runtime. Reported in `unchecked`, so nobody mistakes them for checked.
//   ANNOTATIONS — JSON Schema annotations (title, default, examples, …). They assert nothing and
//                 are kept as written. The runtime never inserts a `default` into arguments.
//   REJECTED    — composition outside the cross-model subset (see provider-tools
//                 docs/tool-definitions.md): models handle these inconsistently, so a definition
//                 using them is a provider_definition finding, as before.
//
// Any other keyword is disclosed in `unchecked` rather than failed.
const STRUCTURE_KEYWORDS = new Set(['type', 'properties', 'items']);
const ENFORCED_KEYWORDS = new Set(['required', 'enum']);
const ACCEPTED_KEYWORDS = new Set(['minimum', 'maximum', 'minLength', 'maxLength', 'additionalProperties']);
const ANNOTATION_KEYWORDS = new Set([
  'description', 'title', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly',
  '$comment', '$schema', '$id',
]);
const REJECTED_KEYWORDS: Record<string, string> = {
  $ref: 'references ($ref) are outside the cross-model subset; inline the schema',
  $defs: 'definitions ($defs) are outside the cross-model subset; inline the schema',
  definitions: 'definitions are outside the cross-model subset; inline the schema',
  oneOf: 'oneOf is outside the cross-model subset',
  anyOf: 'anyOf is outside the cross-model subset',
  allOf: 'allOf is outside the cross-model subset',
  not: 'not is outside the cross-model subset',
};

/** The keywords validateInput evaluates at call time, for anyone stating this runtime's coverage. */
export const VALIDATION_COVERAGE = {
  enforced: ['type', 'required', 'enum'] as const,
  scope: 'required on the input object; a single (non-union) type and enum on its direct properties' as const,
  acceptedNotEnforced: [...ACCEPTED_KEYWORDS],
};

export interface DefinitionReport {
  valid: boolean;
  violations: string[];
  /** Recognized annotations kept as written, as "<keyword> at <path>". Never a failure. */
  annotations: string[];
  /** Accepted keywords this runtime does not evaluate, as "<keyword> at <path>". Never a failure. */
  unchecked: string[];
}

/** Static validation of one tool definition against the supported subset. */
export function validateDefinition(def: ToolDef): DefinitionReport {
  const violations: string[] = [];
  const annotations: string[] = [];
  const unchecked: string[] = [];

  if (def.effect !== 'read' && def.effect !== 'state-changing') {
    violations.push(`tool "${def.name}" has an invalid or missing effect`);
  }
  if (!def.inputSchema || typeof def.inputSchema !== 'object') {
    violations.push(`tool "${def.name}" is missing an inputSchema`);
    return { valid: false, violations, annotations, unchecked };
  }

  // `direct` is true only for a direct property of the root object: the one place validateInput
  // checks type and enum. A root array's items are also at depth 1, but are never evaluated.
  const walk = (schema: JsonSchema, path: string, depth: number, direct = false): void => {
    for (const key of Object.keys(schema)) {
      if (key in REJECTED_KEYWORDS) {
        violations.push(`${REJECTED_KEYWORDS[key]} (at ${path})`);
      } else if (ANNOTATION_KEYWORDS.has(key)) {
        annotations.push(`${key} at ${path}`);
      } else if (key === 'type') {
        // validateInput checks a single (non-union) type on the input object's direct properties
        // only. The root object's type, nested property and item types, and any union type are
        // accepted but not evaluated at call time, so they are disclosed (D47).
        const enforcedHere = direct && typeof schema.type === 'string';
        if (!enforcedHere) unchecked.push(`type at ${path}`);
      } else if (STRUCTURE_KEYWORDS.has(key)) {
        // properties / items: walked below
      } else if (ENFORCED_KEYWORDS.has(key)) {
        // validateInput checks required/enum only on the top-level object and its direct properties.
        const enforcedHere = key === 'required' ? depth === 0 : direct;
        if (!enforcedHere) unchecked.push(`${key} at ${path}`);
      } else {
        // ACCEPTED_KEYWORDS and any keyword we don't recognize: declared, not evaluated here.
        unchecked.push(`${key} at ${path}`);
      }
    }
    const t = schema.type;
    const types = Array.isArray(t) ? t : t === undefined ? [] : [t];
    for (const tt of types) {
      if (typeof tt === 'string' && !SUPPORTED_TYPES.has(tt)) {
        violations.push(`unsupported type "${tt}" at ${path}`);
      }
    }
    if (schema.properties) {
      for (const [name, child] of Object.entries(schema.properties)) {
        walk(child, `${path}.${name}`, depth + 1, depth === 0);
      }
    }
    if (schema.items) walk(schema.items, `${path}[]`, depth + 1);
  };

  walk(def.inputSchema, def.name, 0);
  return { valid: violations.length === 0, violations, annotations, unchecked };
}

/** Validate a whole provider's tools; the definition step is the AND of all tools. */
export function validateProvider(tools: ToolDef[]): DefinitionReport {
  const violations: string[] = [];
  const annotations: string[] = [];
  const unchecked: string[] = [];
  for (const def of tools) {
    const r = validateDefinition(def);
    violations.push(...r.violations);
    annotations.push(...r.annotations);
    unchecked.push(...r.unchecked);
  }
  return { valid: violations.length === 0, violations, annotations, unchecked };
}

/** Turn discovered runtime tool handles into the normalized surface given to adapters. */
export function normalizeDiscovered(handles: RuntimeTool[], defs: ToolDef[]): NormalizedTool[] {
  const byName = new Map(defs.map((d) => [d.name, d]));
  return handles.map((h) => {
    const def = byName.get(h.name);
    let schema: JsonSchema;
    if (def) schema = def.inputSchema;
    else if (typeof h.inputSchema === 'string') schema = JSON.parse(h.inputSchema) as JsonSchema;
    else if (h.inputSchema && typeof h.inputSchema === 'object') schema = h.inputSchema as JsonSchema;
    else schema = { type: 'object' };
    return {
      name: h.name,
      description: h.description ?? '',
      inputSchema: schema,
      effect: def ? def.effect : 'state-changing',
    };
  });
}

/** Provider-side input validation on arguments the bridge is about to execute. */
export function validateInput(schema: JsonSchema, args: unknown): { ok: boolean; missingOrInvalidFields: string[] } {
  const missing: string[] = [];
  const obj = (args && typeof args === 'object' ? (args as Record<string, unknown>) : {});
  for (const req of schema.required ?? []) {
    if (obj[req] === undefined || obj[req] === null) missing.push(req);
  }
  // Shallow type + enum checks on declared properties.
  for (const [name, propSchema] of Object.entries(schema.properties ?? {})) {
    const val = obj[name];
    if (val === undefined) continue;
    const t = propSchema.type;
    if (typeof t === 'string' && !typeMatches(t, val)) missing.push(name);
    else if (Array.isArray(propSchema.enum) && !propSchema.enum.includes(val)) missing.push(name);
  }
  return { ok: missing.length === 0, missingOrInvalidFields: [...new Set(missing)] };
}

function typeMatches(type: string, val: unknown): boolean {
  switch (type) {
    case 'string': return typeof val === 'string';
    case 'number': return typeof val === 'number';
    case 'integer': return typeof val === 'number' && Number.isInteger(val);
    case 'boolean': return typeof val === 'boolean';
    case 'array': return Array.isArray(val);
    case 'object': return typeof val === 'object' && val !== null && !Array.isArray(val);
    default: return true;
  }
}
