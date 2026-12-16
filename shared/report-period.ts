import type { HistoricalReport, Counts } from './historical-report';
import { validPeriod, type Period } from './period';

const saoPaulo = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
export function reportBounds(report: Pick<HistoricalReport,'cut'|'painel'>): Period {
  return {start:report.painel.start,end:saoPaulo.format(new Date(report.cut))};
}
export function withinReport(range:Period,limits:Period) {
  return validPeriod(range) && range.start>=limits.start && range.end<=limits.end;
}
export function recentDates(limits:Period,days:number):Period {
  const start = new Date(Date.parse(limits.end)-(days-1)*86400000).toISOString().slice(0,10);
  return {start:start<limits.start?limits.start:start,end:limits.end};
}
export function brDate(day:string) { return day.split('-').reverse().join('/'); }

function counts(values:string[]):Counts {
  const totals:Counts=Object.create(null);
  for (const v of values) totals[v]=(totals[v]??0)+1;
  return totals;
}
function median(values:number[]) {
  if(!values.length)return null;
  values.sort((a,b)=>a-b);
  const mid=Math.floor(values.length/2);
  return Number(((values[mid]+values[Math.floor((values.length-1)/2)])/2).toFixed(1));
}
export type FilteredReport = {
  report:HistoricalReport; ids:Set<string>; people:number; period:Period;
};

export function filterHistory(source:HistoricalReport,period:Period):FilteredReport {
  const p=source.painel;
  if(!p.periodRows || !withinReport(period,reportBounds(source)))throw new Error('Período indisponível');
  // A data pertence ao contato. O desfecho pode ter ocorrido em outra semana.
  const rows=p.periodRows.filter(r=>r.entry && r.entry>=period.start && r.entry<=period.end);
  const ids=new Set(rows.map(r=>r.id));
  const people=new Set(rows.flatMap(r=>r.person===null?[]:[r.person])).size;
  const covered=rows.filter(r=>r.covered), audited=covered.filter(r=>r.auditStage);
  const stops=counts(audited.filter(r=>['Pendência da JBR na revisão','Sem retorno do lead na revisão'].includes(r.result)).map(r=>r.auditStage));
  const topics=counts(covered.flatMap(r=>r.flags));
  const schedules=p.schedules.map(({label})=>{
    const group=covered.filter(r=>r.segment===label);
    const times=group.flatMap(r=>r.reply===null?[]:[r.reply]);
    return {label,count:group.length,unanswered:group.filter(r=>r.unanswered).length,medianMinutes:median(times),measured:times.length};
  });
  const phrases=new Map<string,HistoricalReport['painel']['octoberPhrases'][number]>();
  for(const r of rows) {
    if(!r.cta) continue;
    const phrase=phrases.get(r.cta)??{text:r.cta,total:0,instagram:0,otherAd:0,googleTag:0,other:0};
    phrase.total++;
    phrase[r.channel]++;
    phrases.set(r.cta,phrase);
  }
  const actions:string[]=[];
  const pending=audited.filter(r=>r.result==='Pendência da JBR na revisão').length;
  if(pending)actions.push('Pendências da JBR em '+pending+' de '+audited.length+' conversas revisadas. Confira as perguntas que ficaram sem resposta antes de iniciar outra abordagem.');
  const suggestions:Record<string,string>={
    'Pergunta sobre preço':'Informe o valor e o que ele inclui antes de solicitar documentos.',
    'Documentação pendente':'Confira qual documento faltou e combine uma data para retomar.',
    'Dificuldade no menu':'Verifique se o robô reconheceu a resposta e ofereça atendimento humano.',
    'Retomada genérica':'Comece pelo serviço e pela dúvida que o lead já informou.',
    'Objeção de preço':'Identifique o que o cliente está comparando antes de propor um desconto.',
    'Demanda fora do escopo':'Confirme a necessidade antes de iniciar a cotação.',
    'Dependência do veículo':'Combine o retorno conforme a previsão de entrega ou regularização do veículo.',
    'Dúvida sobre documentos':'Diferencie os requisitos de pessoa física e jurídica.',
  };
  for(const [label,n] of Object.entries(topics).filter(([k])=>suggestions[k]).sort((a,b)=>b[1]-a[1]).slice(0,5)){
    actions.push(label+' em '+n+' de '+covered.length+' históricos. '+suggestions[label]);
  }
  if(!actions.length)actions.push('Sem recomendações específicas nos históricos deste período.');
  const report:HistoricalReport={
    ...source,conversas_identificadas:rows.length,historicos_cobertos:covered.length,
    contatos_com_id_cobertos:new Set(covered.flatMap(r=>r.person===null?[]:[r.person])).size,
    mensagens_cobertas:covered.reduce((sum,r)=>sum+r.count,0),revisoes_aplicaveis:audited.length,
    origens:counts(rows.map(r=>r.origin)), etapas:counts(covered.map(r=>r.stage)), desfechos:counts(covered.map(r=>r.result)),
    painel:{...p, schedules,topics,stops,actions,
      octoberPhrases:[...phrases.values()].sort((a,b)=>b.total-a.total),
      examples:p.examples.filter(r=>ids.has(r.id)),followUps:p.followUps?.filter(r=>ids.has(r.id)),
      coverage:people+' contatos distintos, '+rows.length+' conversas identificadas e '+covered.length+' históricos analisados. '+audited.length+' têm revisão qualitativa aplicável.',
      selection:'O filtro usa a primeira mensagem conhecida de cada contato no WhatsApp da JBR, pelo ID do contato, no horário de São Paulo. Todas as conversas selecionadas desse contato ficam vinculadas à data de entrada. Contatos sem data conhecida aparecem apenas no histórico completo.',
      method:'Os indicadores de atendimento são por conversa. O estágio e o desfecho refletem o histórico disponível até a atualização do relatório. Uma indicação de venda não determina o dia do pagamento. Os horários e tempos de espera se referem à abertura de cada conversa.',
      attribution:'A referência do anúncio tem prioridade sobre etiquetas e frases. Uma frase do site sozinha não comprova a origem paga. A tabela reúne as frases das conversas dos contatos selecionados.',
    },
  };
  return {report,people,ids,period};
}
