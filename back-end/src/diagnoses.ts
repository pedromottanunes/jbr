import type { FastifyInstance } from 'fastify';
import type { MongoContext } from './mongo/connection.js';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { diagnosisSummary, type DiagnosisList, type DiagnosisReport } from '../../shared/diagnoses.js';
import { validateDiagnosisReport } from './diagnoses-validation.js';

export interface DiagnosisStore {
  list(cursor: number): Promise<DiagnosisList>;
  get(id: string): Promise<DiagnosisReport | null>;
}
export function memoryDiagnosisStore(reports: DiagnosisReport[] = []): DiagnosisStore {
  const sorted = reports.map(validateDiagnosisReport).sort((a, b) => b.preparedAt.localeCompare(a.preparedAt) || a.id.localeCompare(b.id));
  return {
    async list(cursor) { return { items: sorted.slice(cursor, cursor + 25).map(diagnosisSummary), nextCursor: cursor + 25 < sorted.length ? cursor + 25 : null }; },
    async get(id) { return sorted.find(r => r.id === id) ?? null; },
  };
}
export function fileDiagnosisStore(file?: string): DiagnosisStore {
  // Explicit local preview only; never used by demo or production Mongo routes.
  const load = async () => file ? memoryDiagnosisStore([validateDiagnosisReport(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')))]) : memoryDiagnosisStore();
  return { list: async cursor => (await load()).list(cursor), get: async id => (await load()).get(id) };
}
export function mongoDiagnosisStore(ctx: MongoContext): DiagnosisStore {
  const collection = ctx.collection('conversation_diagnoses');
  return {
    async list(cursor) {
      const rows = await collection.find({ status: 'published' }, { projection: { _id: 0, summary: 1 }, maxTimeMS: 5000 })
        .sort({ preparedAt: -1, _id: 1 }).skip(cursor).limit(26).toArray();
      return { items: rows.slice(0, 25).map(r => r.summary), nextCursor: rows.length > 25 ? cursor + 25 : null };
    },
    async get(id) {
      const row = await collection.findOne({ _id: id, status: 'published' }, { projection: { _id: 0, report: 1 }, maxTimeMS: 5000 });
      return row ? validateDiagnosisReport(row.report) : null;
    },
  };
}
export async function publishDiagnosis(ctx: MongoContext, input: DiagnosisReport) {
  const report = validateDiagnosisReport(input), hash = createHash('sha256').update(JSON.stringify(report)).digest('hex');
  const collection = ctx.collection('conversation_diagnoses');
  await collection.createIndex({ status: 1, preparedAt: -1, _id: 1 }, { name: 'published_diagnoses' });
  try {
    await collection.insertOne({ _id: report.id, status: 'published', preparedAt: report.preparedAt, publishedAt: new Date(), hash, report, summary: diagnosisSummary(report) });
    return 'published';
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e;
    const existing = await collection.findOne({ _id: report.id }, { projection: { hash: 1, status: 1 } });
    if (existing?.hash === hash && existing?.status === 'published') return 'unchanged';
    throw new Error('Esse identificador já tem outra análise. Prepare uma nova versão; publicações não são sobrescritas.');
  }
}
export function registerDiagnoses(app: FastifyInstance, store: DiagnosisStore) {
  app.get<{ Querystring: { cursor?: number } }>('/api/v1/diagnoses', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: { cursor: { type: 'integer', minimum: 0, maximum: 100000 } } } },
  }, req => store.list(req.query.cursor ?? 0));
  app.get<{ Params: { id: string } }>('/api/v1/diagnoses/:id', {
    schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,100}$' } } } },
  }, async (req, reply) => {
    const report = await store.get(req.params.id);
    if (!report) return reply.code(404).send({ message: 'Análise indisponível. Escolha uma análise publicada.' });
    return report;
  });
}
