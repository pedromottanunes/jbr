import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { MongoContext } from './mongo/connection.js';
import { historicalReportId, type CaseIndex, type HistoricalCase, type HistoricalReport } from '../../shared/historical-report.js';

type Result<T> = T | Promise<T>;
type ReportStore = {
  overview(): Result<HistoricalReport | null>;
  index(): Result<CaseIndex[]>;
  detail(id: string): Result<HistoricalCase | null>;
};

export function sqliteReportStore(db?: DatabaseSync): ReportStore {
  return {
    overview() {
      const row = db?.prepare('SELECT cobertura_json FROM relatorio WHERE id=1').get();
      const report: HistoricalReport | null = row ? JSON.parse(String(row.cobertura_json)) : null;
      return report?.painel ? report : null;
    },
    index() {
      const rows = db?.prepare(`SELECT id, origem AS origin, etapa AS stage, historico_coberto AS covered,
        json_extract(analise_json,'$.name') AS name, json_extract(analise_json,'$.last') AS last,
        json_extract(analise_json,'$.flags') AS flags FROM conversas ORDER BY last DESC, id DESC`).all() ?? [];
      return rows.map(r => ({
        id: String(r.id), name: String(r.name), origin: String(r.origin), stage: String(r.stage),
        last: String(r.last), covered: Boolean(r.covered), flags: JSON.parse(String(r.flags)) as string[],
      }));
    },
    detail(id) {
      const row = db?.prepare('SELECT analise_json FROM conversas WHERE id=?').get(id);
      return row ? JSON.parse(String(row.analise_json)) : null;
    },
  };
}

export function mongoReportStore(ctx: MongoContext): ReportStore {
  const reports = ctx.collection('historical_reports'), cases = ctx.collection('historical_report_cases');
  return {
    async overview() {
      return (await reports.findOne({ _id: historicalReportId }, { projection: { overview: 1 } }))?.overview ?? null;
    },
    async index() {
      return (await reports.findOne({ _id: historicalReportId }, { projection: { index: 1 } }))?.index ?? [];
    },
    async detail(id) {
      return (await cases.findOne({ _id: historicalReportId + ':' + id }, { projection: { detail: 1 } }))?.detail ?? null;
    },
  };
}

export function registerHistoricalReport(app: FastifyInstance, store: ReportStore) {
  app.get('/api/v1/historical-report', async () => ({ report: await store.overview() }));
  app.get('/api/v1/historical-report/cases', async () => ({ cases: await store.index() }));
  app.get<{ Params: { id: string } }>('/api/v1/historical-report/cases/:id', {
    schema: { params: { type: 'object', properties: { id: { type: 'string', minLength: 1, maxLength: 120 } } } },
  }, async (req, reply) => {
    const result = await store.detail(req.params.id);
    return result ?? reply.code(404).send({ message: 'Conversa indisponível neste relatório.' });
  });
}
