export const historicalReportId = 'atendimentos-desde-outubro-2026';
export type Counts = Record<string, number>;
export type CaseIndex = Pick<HistoricalCase, 'id' | 'name' | 'origin' | 'stage' | 'flags' | 'last' | 'covered'>;
export type HistoricalCase = {
  id: string; contact: string | null; name: string; origin: string; stage: string; flags: string[];
  first: string | null; last: string; covered: boolean; count: number; cta: string; segment: string;
  result: string; turn: string; review: string; reviewEnd: string; googleTag: boolean;
  socialTag: string; ad: string; adHost: string; adId: string; firstId: string; audio: number;
  evidence: { id: string; at: string; role: string; text: string; audio: boolean }[];
};
export type HistoricalReport = {
  cut: string; updated: string; complete: boolean; unresolved: number;
  conversas_identificadas: number; historicos_cobertos: number; contatos_com_id_cobertos: number;
  mensagens_cobertas: number; revisoes_aplicaveis: number; origens: Counts; etapas: Counts; desfechos: Counts;
  painel: {
    organizationId: string; start: string; topics: Counts; stops: Counts;
    schedules: { label: string; count: number; unanswered: number; medianMinutes: number | null; measured: number }[];
    octoberPhrases: { text: string; total: number; instagram: number; otherAd: number; googleTag: number; other: number }[];
    examples: { id: string; title: string; observation: string; action: string }[];
    actions: string[]; selection: string; method: string; attribution: string; coverage: string;
  };
};
