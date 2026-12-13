import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, ShopApi } from '../support/fixtures';

/**
 * SRS TST-08: docs/api/openapi.practice.v0.3.json documents the phase 1-3 additions to the in-memory API.
 * These checks keep the document and the server in step: every documented operation must be routed,
 * every $ref must resolve, and every operation must name the SRS requirement it serves.
 */
type Operation = { operationId: string; 'x-srs'?: string[]; responses: Record<string, unknown> };
const spec = JSON.parse(readFileSync(join(__dirname, '../../docs/api/openapi.practice.v0.3.json'), 'utf8'));
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const operations = Object.entries(spec.paths as Record<string, Record<string, Operation>>)
  .flatMap(([path, item]) => METHODS.filter(m => item[m]).map(method => ({ path, method, op: item[method] })));

test('the practice OpenAPI document is well formed', () => {
  expect(spec.openapi).toBe('3.0.3');
  expect(operations.length).toBeGreaterThanOrEqual(30);
  const ids = operations.map(o => o.op.operationId);
  expect(new Set(ids).size).toBe(ids.length);
  for (const { path, method, op } of operations) {
    expect.soft(op['x-srs'], `${method.toUpperCase()} ${path} names its SRS requirement`).toEqual(expect.arrayContaining([expect.stringMatching(/^[A-Z]{2,4}-\d{2}$/)]));
    expect.soft(Object.keys(op.responses).length, `${method.toUpperCase()} ${path} has responses`).toBeGreaterThan(0);
  }
  const refs = [...JSON.stringify(spec).matchAll(/"\$ref":"#\/components\/(schemas|responses)\/([A-Za-z]+)"/g)];
  for (const [, kind, name] of refs) expect.soft(spec.components[kind][name], `#/components/${kind}/${name} exists`).toBeDefined();
});

test('every documented operation is routed on the server', async ({ api }) => {
  for (const { path, method } of operations) {
    const url = path.replace(/\{id\}/g, '1').replace(/\{[a-zA-Z]+\}/g, 'x');
    const res = await (method === 'get' || method === 'delete' ? api[method](url) : api[method](url, {}));
    const body = await res.text();
    expect.soft(body, `${method.toUpperCase()} ${path} exists`).not.toContain('No route for');
  }
});

test('documented shapes match real responses for facets, suggestions and the clock', async ({ api, guestApi }) => {
  const facets = await ShopApi.ok(await guestApi.get('/products/facets', { category: 'Books' }));
  expect(Object.keys(facets).sort()).toEqual(Object.keys(spec.components.schemas.Facets.properties).sort());
  const suggest = await ShopApi.ok(await guestApi.get('/search/suggest', { q: 'garden' }));
  for (const key of ['query', 'suggestions', 'categories']) expect(suggest).toHaveProperty(key);
  const clock = await ShopApi.ok(await api.get('/test/clock'));
  expect(Object.keys(clock).sort()).toEqual(['now', 'offsetMs', 'source']);
});
