import 'dotenv/config';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { connectMongo } from '../src/mongo/connection.js';
import { publishDiagnosis } from '../src/diagnoses.js';
import { validateDiagnosisReport, verifyDiagnosisEvidence } from '../src/diagnoses-validation.js';
import { diagnosisSummary } from '../../shared/diagnoses.js';

async function main() {
  const args = process.argv.slice(2);
  const value = (key: string) => { const at = args.indexOf(key); if (at < 0 || !args[at + 1] || args[at + 1].startsWith('--')) throw new Error(`Informe ${key}.`); return resolve(args[at + 1]); };
  const file = value('--file'), source = value('--source');
  if ((await stat(file)).size > 1_000_000) throw new Error('A análise deve ter até 1 MB.');
  const report = validateDiagnosisReport(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')));
  verifyDiagnosisEvidence(report, await readFile(source));
  console.log(JSON.stringify({ status: 'validated', id: report.id, diagnoses: diagnosisSummary(report).diagnosisCount, conversations: diagnosisSummary(report).caseCount, observationUntil: report.period.until }));
  if (!args.includes('--apply')) { console.log('Validação concluída. Nenhum banco ou serviço externo foi acessado.'); return; }
  // Prevent accidentally publishing another client's bundle to the configured CRM.
  if (process.env.UMBLER_ORGANIZATION_ID !== report.source.organizationId) throw new Error('Organização da análise difere de UMBLER_ORGANIZATION_ID.');
  const ctx = await connectMongo();
  try { console.log(JSON.stringify({ status: await publishDiagnosis(ctx, report), id: report.id })); }
  finally { await ctx.close(); }
}
main().catch(error => { console.error(error instanceof Error && /^(Análise inválida|Informe |A análise |Organização |Esse identificador)/.test(error.message) ? error.message : 'Não foi possível publicar. Verifique o arquivo, a fonte e a conexão; credenciais e conversas não são exibidas no log.'); process.exitCode = 1; });
