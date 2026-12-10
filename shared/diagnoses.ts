/** Prepared outside the CRM. An observation is not a confirmed cause or a sale. */
export type EvidenceActor = 'lead' | 'team' | 'bot' | 'unknown';
export type ScheduleGroup = 'weekdayInside' | 'weekdayOutside' | 'saturdayInside' | 'saturdayOutside' | 'sunday';
export type DiagnosisCase = {
  id: string;
  label: string;
  phone: string | null;
  contactId: string;
  chatId: string;
  firstInboundAt: string;
  scheduleGroup: ScheduleGroup;
  excerpts: { messageId: string; at: string; actor: EvidenceActor; text: string }[];
};
export type Diagnosis = {
  id: string;
  title: string;
  stage: string;
  observation: string;
  interpretation: string;
  uncertainty: string;
  action: { owner: string; steps: string[]; measure: string };
  cases: DiagnosisCase[];
};
export type DiagnosisReport = {
  schemaVersion: 1;
  id: string;
  title: string;
  preparedAt: string;
  period: { start: string; until: string };
  source: {
    system: 'Umbler Talk';
    organizationId: string;
    snapshotSha256: string;
    collectedAt: string;
    selection: string;
    limitation: string;
  };
  method: string;
  diagnoses: Diagnosis[];
};
export type DiagnosisSummary = Pick<DiagnosisReport, 'id' | 'title' | 'preparedAt' | 'period'> & {
  diagnosisCount: number;
  caseCount: number;
};
export type DiagnosisList = { items: DiagnosisSummary[]; nextCursor: number | null };
export const scheduleLabels: Record<ScheduleGroup, string> = {
  weekdayInside: 'Dia útil · dentro do expediente (8h–18h)',
  weekdayOutside: 'Dia útil · fora do expediente',
  saturdayInside: 'Sábado · dentro do expediente (8h–13h)',
  saturdayOutside: 'Sábado · fora do expediente',
  sunday: 'Domingo · fora do expediente',
};
export const actorLabels: Record<EvidenceActor, string> = {
  lead: 'Lead', team: 'Equipe JBR', bot: 'Automação', unknown: 'Origem não confirmada',
};
export function diagnosisSummary(report: DiagnosisReport): DiagnosisSummary {
  return {
    id: report.id, title: report.title, preparedAt: report.preparedAt, period: report.period,
    diagnosisCount: report.diagnoses.length,
    caseCount: new Set(report.diagnoses.flatMap(d => d.cases.map(c => c.chatId))).size,
  };
}
