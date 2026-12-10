import { afterEach, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { createHash } from 'node:crypto';
import type { DiagnosisReport } from '../../shared/diagnoses.js';
import type { MongoContext } from './mongo/connection.js';
import { memoryDiagnosisStore, publishDiagnosis, registerDiagnoses } from './diagnoses.js';
import { scheduleGroup, validateDiagnosisReport, verifyDiagnosisEvidence } from './diagnoses-validation.js';
import { buildApp } from './app.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
function fixture() {
  const source = Buffer.from(JSON.stringify({ p2: {
    run: { organization_id: 'test-org', completed_at_utc: '2026-12-07T16:00:00Z' },
    config: { start: '2026-12-01T03:00:00Z', end: '2026-12-07T15:00:00Z' },
    chats: [{ code: 'K001', chat_id: 'chat-1', contact_id: 'contact-1', messages: [
      { id: 'message-1', source: 'Contact', at: '2026-12-05T21:00:00Z', text: 'Exemplo fictício: gostaria de uma proposta.', private: false, transcribed: false },
    ] }],
  } }));
  const report: DiagnosisReport = {
    schemaVersion: 1, id: 'example-v1', title: 'Exemplo fictício', preparedAt: '2026-12-10T03:00:00Z',
    period: { start: '2026-12-01T03:00:00Z', until: '2026-12-07T15:00:00Z' },
    source: { system: 'Umbler Talk', organizationId: 'test-org', snapshotSha256: createHash('sha256').update(source).digest('hex'), collectedAt: '2026-12-07T16:00:00Z', selection: 'Caso fictício.', limitation: 'Sem estimativa populacional.' },
    method: 'Análise preparada fora do CRM.',
    diagnoses: [{ id: 'retomada', title: 'Verificar retomada', stage: 'Atendimento', observation: 'Há uma pergunta.', interpretation: 'Precisa de resposta.', uncertainty: 'Não comprova perda.',
      action: { owner: 'Coordenação', steps: ['Conferir o histórico.'], measure: 'Respostas úteis.' },
      cases: [{ id: 'K001', label: 'Contato fictício', phone: null, contactId: 'contact-1', chatId: 'chat-1', firstInboundAt: '2026-12-05T21:00:00Z', scheduleGroup: 'saturdayOutside', excerpts: [{ messageId: 'message-1', at: '2026-12-05T21:00:00Z', actor: 'lead', text: 'Exemplo fictício: gostaria de uma proposta.' }] }],
    }],
  };
  return { report, source };
}
it('verifies source, organization, dates and literal evidence offline', () => {
  const { report, source } = fixture();
  expect(validateDiagnosisReport(report)).toEqual(report);
  expect(() => verifyDiagnosisEvidence(report, source)).not.toThrow();
  for (const mutate of [
    (r: DiagnosisReport) => { r.diagnoses[0].cases[0].excerpts[0].text = 'Texto inventado'; },
    (r: DiagnosisReport) => { r.diagnoses[0].cases[0].excerpts[0].actor = 'team'; },
    (r: DiagnosisReport) => { r.diagnoses[0].cases[0].excerpts[0].at = '2026-12-05T21:01:00Z'; },
    (r: DiagnosisReport) => { r.diagnoses[0].cases[0].firstInboundAt = '2026-12-05T21:01:00Z'; },
    (r: DiagnosisReport) => { r.source.organizationId = 'another-client'; },
    (r: DiagnosisReport) => { r.period.until = '2026-12-08T15:00:00Z'; },
  ]) {
    const altered = structuredClone(report); mutate(altered);
    expect(() => verifyDiagnosisEvidence(altered, source)).toThrow();
  }
  expect(() => verifyDiagnosisEvidence(report, Buffer.from('{}'))).toThrow();
});
it('does not accept private notes or audio transcripts as literal message evidence', () => {
  for (const field of ['private', 'transcribed']) {
    const { report, source } = fixture(), changed = JSON.parse(source.toString());
    changed.p2.chats[0].messages[0][field] = true;
    const bytes = Buffer.from(JSON.stringify(changed));
    report.source.snapshotSha256 = createHash('sha256').update(bytes).digest('hex');
    expect(() => verifyDiagnosisEvidence(report, bytes)).toThrow();
  }
});
it('rejects invalid periods, duplicate IDs, hidden payloads and excerpts after observation cutoff', () => {
  for (const mutate of [
    (r: any) => { r.raw = { token: 'must-not-be-stored' }; },
    (r: any) => { r.diagnoses[0].cases[0].excerpts[0].file = 'https://example.test/private'; },
    (r: any) => { r.period.until = '2026-12-32T15:00:00Z'; },
    (r: any) => { r.diagnoses.push(structuredClone(r.diagnoses[0])); },
    (r: any) => { r.diagnoses[0].cases[0].excerpts[0].at = '2026-12-08T15:00:00Z'; },
    (r: any) => { r.diagnoses[0].cases[0].scheduleGroup = 'weekdayInside'; },
    (r: any) => { r.diagnoses[0].cases[0].excerpts = []; },
  ]) { const { report } = fixture(); mutate(report); expect(() => validateDiagnosisReport(report)).toThrow(); }
});
it('classifies São Paulo business-hour boundaries including Saturday', () => {
  expect(scheduleGroup('2026-12-04T10:59:59Z')).toBe('weekdayOutside');
  expect(scheduleGroup('2026-12-04T11:00:00Z')).toBe('weekdayInside');
  expect(scheduleGroup('2026-12-04T21:00:00Z')).toBe('weekdayOutside');
  expect(scheduleGroup('2026-12-05T11:00:00Z')).toBe('saturdayInside');
  expect(scheduleGroup('2026-12-05T16:00:00Z')).toBe('saturdayOutside');
  expect(scheduleGroup('2026-12-06T12:00:00Z')).toBe('sunday');
});
it('reads only published bundles, paginates without copying evidence into list responses, and has no write route', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch');
  const { report } = fixture();
  const app = Fastify(); registerDiagnoses(app, memoryDiagnosisStore(Array.from({ length: 26 }, (_, i) => ({ ...report, id: 'report-' + String(i).padStart(2, '0') }))));
  try {
    const list = (await app.inject('/api/v1/diagnoses')).json();
    expect(list.items).toHaveLength(25); expect(list.nextCursor).toBe(25);
    expect(JSON.stringify(list)).not.toContain(report.diagnoses[0].cases[0].excerpts[0].text);
    expect((await app.inject('/api/v1/diagnoses?cursor=25')).json().items).toHaveLength(1);
    expect((await app.inject('/api/v1/diagnoses?cursor=-1')).statusCode).toBe(400);
    expect((await app.inject('/api/v1/diagnoses/report-00')).json().diagnoses).toEqual(report.diagnoses);
    expect((await app.inject('/api/v1/diagnoses/missing')).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/diagnoses', payload: report })).statusCode).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  } finally { await app.close(); }
});
it('never loads a real preview file into the public demo and disables browser caching', async () => {
  vi.stubEnv('DIAGNOSIS_PREVIEW_FILE', 'this-real-file-must-not-be-read.json');
  const app = buildApp({ mode: 'demo' });
  try {
    const result = await app.inject('/api/v1/diagnoses');
    expect(result.json()).toEqual({ items: [], nextCursor: null });
    expect(result.headers['cache-control']).toBe('private, no-store');
  } finally { await app.close(); }
});
it('publishes atomically, is idempotent, and refuses to replace evidence under an existing link', async () => {
  const rows = new Map<string, any>();
  const collection = { createIndex: vi.fn(), insertOne: vi.fn(async (row: any) => {
    if (rows.has(row._id)) throw Object.assign(new Error('duplicate'), { code: 11000 }); rows.set(row._id, row);
  }), findOne: async (q: any) => rows.get(q._id) };
  const ctx = { collection: (name: string) => { expect(name).toBe('conversation_diagnoses'); return collection; } } as unknown as MongoContext;
  const { report } = fixture();
  expect(await publishDiagnosis(ctx, report)).toBe('published');
  expect(await publishDiagnosis(ctx, report)).toBe('unchanged');
  await expect(publishDiagnosis(ctx, { ...report, title: 'Alterada' })).rejects.toThrow('nova versão');
  expect(rows.get(report.id).report.title).toBe(report.title);
});
