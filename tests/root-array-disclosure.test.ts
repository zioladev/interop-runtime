// Root-array disclosure. validateInput checks type and enum only on the direct
// properties of the input OBJECT. When the root schema is an array, its `items` sit at depth 1 too,
// but validateInput never looks inside an array argument, so their type and enum are not evaluated.
// They must be disclosed as unchecked, and the disclosure must be true.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDefinition, validateInput } from '../src/index.ts';
import type { ToolDef } from '../src/types.ts';

const rootArray: ToolDef = {
  name: 'tag_items', description: 'Tag items', effect: 'state-changing',
  inputSchema: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } } as never,
};

test('root array · item type is disclosed as unchecked', () => {
  const r = validateDefinition(rootArray);
  assert.ok(r.unchecked.includes('type at tag_items[]'), JSON.stringify(r.unchecked));
});

test('root array · item enum is disclosed as unchecked', () => {
  const r = validateDefinition(rootArray);
  assert.ok(r.unchecked.includes('enum at tag_items[]'), JSON.stringify(r.unchecked));
});

test('root array · the disclosure is true: invalid items pass validateInput', () => {
  assert.equal(validateInput(rootArray.inputSchema, [7, 'zzz']).ok, true);
});

// Controls: a direct property of the root object is still enforced and not disclosed.
const rootObject: ToolDef = {
  name: 'place_order', description: 'Place an order', effect: 'state-changing',
  inputSchema: { type: 'object', properties: { size: { type: 'string', enum: ['S', 'M'] } }, required: ['size'] },
};

test('control · a direct property type and enum are enforced, not disclosed', () => {
  const r = validateDefinition(rootObject);
  assert.ok(!r.unchecked.includes('type at place_order.size'), JSON.stringify(r.unchecked));
  assert.ok(!r.unchecked.includes('enum at place_order.size'), JSON.stringify(r.unchecked));
  assert.equal(validateInput(rootObject.inputSchema, { size: 'XL' }).ok, false);
});

test('control · items of a direct array property stay disclosed', () => {
  const def: ToolDef = { ...rootObject, inputSchema: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' } } } } };
  assert.ok(validateDefinition(def).unchecked.includes('type at place_order.tags[]'));
});
