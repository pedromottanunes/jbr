import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { brDate, recentDates, withinReport } from '../../shared/report-period';
import type { Period } from '../../shared/period';

export function ReportPeriod({limits,applied}:{limits:Period;applied:Period|null}) {
  const [,setParams]=useSearchParams();
  const [draft,setDraft]=useState(applied??limits);
  const [error,setError]=useState('');
  function apply(range:Period|null) {
    if(range && !withinReport(range,limits)){
      setError(range.start>range.end?'A data inicial deve ser anterior ou igual à final.':'Escolha datas de '+brDate(limits.start)+' a '+brDate(limits.end)+'.');
      return;
    }
    setError('');
    setDraft(range??limits);
    setParams(previous=>{
      const next=new URLSearchParams(previous);
      if(range){next.set('de',range.start);next.set('ate',range.end);}
      else {next.delete('de');next.delete('ate');}
      return next;
    },{replace:true});
  }
  return <form className="report-dates" aria-label="Período do primeiro contato" noValidate
    onSubmit={e=>{e.preventDefault();apply(draft);}}>
    {(['start','end'] as const).map(k=><label key={k}>{k==='start'?'De':'Até'}
      <input type="date" required aria-label={k==='start'?'Data inicial':'Data final'} value={draft[k]}
        min={limits.start} max={limits.end} onChange={e=>{setDraft({...draft,[k]:e.target.value});setError('');}}/>
    </label>)}
    <button type="submit" className="filter-apply">Aplicar</button>
    <select value="" aria-label="Períodos rápidos" onChange={e=>apply(e.target.value==='all'?null:recentDates(limits,Number(e.target.value)))}>
      <option value="" disabled>Atalhos</option>
      <option value="1">Último dia · {brDate(limits.end)}</option>
      {[7,14,30].map(n=><option value={n} key={n}>Últimos {n} dias</option>)}
      <option value="all">Todo o histórico</option>
    </select>
    {applied && <button type="button" className="history-link" onClick={()=>apply(null)}>Limpar</button>}
    {error && <span role="alert">{error}</span>}
  </form>;
}
