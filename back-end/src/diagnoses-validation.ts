import { createHash } from 'node:crypto';
import type { DiagnosisReport, EvidenceActor, ScheduleGroup } from '../../shared/diagnoses.js';

const invalid = (field: string): never => { throw new Error(`Análise inválida: ${field}.`); };
function object(value: any, keys: string[], field: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).some(k => !keys.includes(k)) || keys.some(k => !(k in value))) invalid(field);
}
function string(value: any, max: number, field: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) invalid(field);
}
function id(value: any, field: string) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) invalid(field);
}
function date(value: any, field: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 19) !== value.slice(0, 19)) invalid(field);
}
function array(value: any, max: number, field: string) {
  if (!Array.isArray(value) || !value.length || value.length > max) invalid(field);
}
function unique(values: string[], field: string) {
  if (new Set(values).size !== values.length) invalid(field);
}
export function scheduleGroup(at: string): ScheduleGroup {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  const day = parts.find(p => p.type === 'weekday')!.value;
  const hour = Number(parts.find(p => p.type === 'hour')!.value);
  if (day === 'Sun') return 'sunday';
  if (day === 'Sat') return hour >= 8 && hour < 13 ? 'saturdayInside' : 'saturdayOutside';
  return hour >= 8 && hour < 18 ? 'weekdayInside' : 'weekdayOutside';
}
export function validateDiagnosisReport(input: unknown): DiagnosisReport {
  const r = input as DiagnosisReport;
  object(r, ['schemaVersion', 'id', 'title', 'preparedAt', 'period', 'source', 'method', 'diagnoses'], 'estrutura');
  if (r.schemaVersion !== 1) invalid('versão');
  id(r.id, 'identificador'); string(r.title, 180, 'título'); date(r.preparedAt, 'data de preparação');
  object(r.period, ['start', 'until'], 'período'); date(r.period.start, 'início'); date(r.period.until, 'corte');
  if (+new Date(r.period.start) > +new Date(r.period.until) || +new Date(r.preparedAt) < +new Date(r.period.until)) invalid('ordem das datas');
  object(r.source, ['system', 'organizationId', 'snapshotSha256', 'collectedAt', 'selection', 'limitation'], 'fonte');
  if (r.source.system !== 'Umbler Talk') invalid('sistema de origem');
  id(r.source.organizationId, 'organização');
  if (!/^[a-f0-9]{64}$/.test(r.source.snapshotSha256)) invalid('assinatura da exportação');
  date(r.source.collectedAt, 'data da coleta');
  if (+new Date(r.source.collectedAt) < +new Date(r.period.until) || +new Date(r.preparedAt) < +new Date(r.source.collectedAt)) invalid('datas da coleta');
  string(r.source.selection, 2000, 'seleção'); string(r.source.limitation, 2000, 'limitações'); string(r.method, 2000, 'método');
  array(r.diagnoses, 30, 'diagnósticos');
  for (const d of r.diagnoses) {
    object(d, ['id', 'title', 'stage', 'observation', 'interpretation', 'uncertainty', 'action', 'cases'], 'diagnóstico');
    id(d.id, 'identificador do diagnóstico'); string(d.title, 180, 'título do diagnóstico'); string(d.stage, 100, 'etapa');
    for (const key of ['observation', 'interpretation', 'uncertainty'] as const) string(d[key], 2500, key);
    object(d.action, ['owner', 'steps', 'measure'], 'ação'); string(d.action.owner, 180, 'responsável');
    array(d.action.steps, 6, 'passos'); d.action.steps.forEach(s => string(s, 900, 'passo')); string(d.action.measure, 1500, 'verificação');
    array(d.cases, 20, 'casos');
    for (const c of d.cases) {
      object(c, ['id', 'label', 'phone', 'contactId', 'chatId', 'firstInboundAt', 'scheduleGroup', 'excerpts'], 'caso');
      id(c.id, 'código do caso'); id(c.contactId, 'contato'); id(c.chatId, 'conversa'); string(c.label, 180, 'nome');
      if (c.phone !== null && (typeof c.phone !== 'string' || !/^[+0-9 ()-]{6,30}$/.test(c.phone))) invalid('telefone');
      date(c.firstInboundAt, 'entrada');
      if (c.scheduleGroup !== scheduleGroup(c.firstInboundAt)) invalid('faixa de horário');
      if (+new Date(c.firstInboundAt) > +new Date(r.period.until)) invalid('entrada após o corte');
      array(c.excerpts, 30, 'trechos');
      let previous = -Infinity;
      for (const e of c.excerpts) {
        object(e, ['messageId', 'at', 'actor', 'text'], 'trecho'); id(e.messageId, 'mensagem'); date(e.at, 'data da mensagem');
        if (!['lead', 'team', 'bot', 'unknown'].includes(e.actor)) invalid('autor');
        string(e.text, 6000, 'texto');
        const time = +new Date(e.at);
        if (time < previous || time < +new Date(r.period.start) || time > +new Date(r.period.until)) invalid('ordem ou período dos trechos');
        previous = time;
      }
      unique(c.excerpts.map(e => e.messageId), 'mensagens duplicadas');
    }
    unique(d.cases.map(c => c.id), 'códigos duplicados'); unique(d.cases.map(c => c.chatId), 'conversas duplicadas');
  }
  unique(r.diagnoses.map(d => d.id), 'diagnósticos duplicados');
  if (Buffer.byteLength(JSON.stringify(r)) > 1_000_000) invalid('tamanho máximo de 1 MB');
  return r;
}

/** Verify quotations against the existing offline report export, never against Umbler. */
export function verifyDiagnosisEvidence(report: DiagnosisReport, snapshot: Buffer) {
  if (createHash('sha256').update(snapshot).digest('hex') !== report.source.snapshotSha256) invalid('exportação diferente da fonte declarada');
  const data = JSON.parse(snapshot.toString('utf8').replace(/^\uFEFF/, ''));
  const periods = Object.values(data) as any[];
  const matching = periods.filter(p => p?.run?.organization_id === report.source.organizationId &&
    +new Date(p.config?.start) === +new Date(report.period.start) && +new Date(p.config?.end) === +new Date(report.period.until) &&
    +new Date(p.run.completed_at_utc) === +new Date(report.source.collectedAt));
  if (matching.length !== 1 || !Array.isArray(matching[0].chats)) invalid('organização, período ou coleta não conferem com a fonte');
  const chats = matching[0].chats;
  const actor = (source: string): EvidenceActor => source === 'Contact' ? 'lead' : source === 'Member' ? 'team' : source === 'Bot' ? 'bot' : 'unknown';
  for (const d of report.diagnoses) for (const c of d.cases) {
    const chat = chats.find((row: any) => row.chat_id === c.chatId && row.contact_id === c.contactId && row.code === c.id);
    if (!chat || !Array.isArray(chat.messages)) invalid('conversa não encontrada na fonte');
    const first = chat.messages.filter((m: any) => m.source === 'Contact' && !m.private).sort((a: any, b: any) => Date.parse(a.at) - Date.parse(b.at))[0];
    if (!first || Date.parse(first.at) !== Date.parse(c.firstInboundAt)) invalid('primeira entrada no recorte');
    for (const e of c.excerpts) {
      const message = chat.messages.find((m: any) => m.id === e.messageId);
      if (!message || message.private || message.transcribed || message.text !== e.text || Date.parse(message.at) !== Date.parse(e.at) || actor(message.source) !== e.actor) invalid('trecho não confere com a mensagem original');
    }
  }
}
