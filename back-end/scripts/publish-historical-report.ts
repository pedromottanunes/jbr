import 'dotenv/config';
import { DatabaseSync } from 'node:sqlite';
import { historicalReportId, type HistoricalCase } from '../../shared/historical-report.js';
import { sqliteReportStore } from '../src/historical-report.js';
import { connectMongo } from '../src/mongo/connection.js';

async function readSnapshot() {
  const db = new DatabaseSync('local-data/mapeamento-atendimentos.sqlite3', { readOnly: true });
  try {
    db.exec('BEGIN');
    const store = sqliteReportStore(db);
    const overview = await store.overview(), index = await store.index();
    if (!overview || index.length !== overview.conversas_identificadas ||
        index.filter(r => r.covered).length !== overview.historicos_cobertos) throw new Error('Snapshot incompleto.');
    const rows = db.prepare('SELECT analise_json FROM conversas').all();
    const cases = rows.map(r => {
      const detail: HistoricalCase = JSON.parse(String(r.analise_json));
      return { _id: historicalReportId + ':' + detail.id, reportId: historicalReportId, detail };
    });
    return { overview, index, cases };
  } finally { db.close(); }
}

async function main() {
  const { overview, index, cases } = await readSnapshot();
  console.log(JSON.stringify({ conversas: index.length, atualizado: overview.updated, coletaCompleta: overview.complete }));
  if (!process.argv.includes('--apply')) return;
  if (!overview.painel.organizationId || overview.painel.organizationId !== process.env.UMBLER_ORGANIZATION_ID) {
    throw new Error('Organização divergente.');
  }
  const ctx = await connectMongo();
  try {
    const reports = ctx.collection('historical_reports'), details = ctx.collection('historical_report_cases');
    const result = await ctx.transaction(async session => {
      const previous = await reports.findOne({ _id: historicalReportId }, { session, projection: { 'overview.updated': 1 } });
      if (previous && previous.overview.updated >= overview.updated) return 'O banco já contém esta edição ou uma mais recente.';
      await reports.replaceOne({ _id: historicalReportId }, { _id: historicalReportId, overview, index }, { upsert: true, session });
      await details.deleteMany({ reportId: historicalReportId }, { session });
      if (cases.length) await details.insertMany(cases, { session });
      return 'Histórico publicado.';
    });
    console.log(result);
  } finally { await ctx.close(); }
}
main().catch(() => { console.error('Publicação pendente. Confira o snapshot local, a organização e o acesso ao Atlas.'); process.exitCode = 1; });
