import {useState} from 'react';
import {Download} from 'lucide-react';
import type {ReportData} from './analysis-pdf';

export function AnalysisExport(data:ReportData){
 const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 async function download(){
  setBusy(true);setFailed(false);
  try{
   const {makeReport,reportFilename}=await import('./analysis-pdf');
   const blob=await makeReport(data);
   const link=document.createElement('a');
   link.download=reportFilename(data);
   link.href=URL.createObjectURL(blob);
   document.body.appendChild(link);link.click();link.remove();
   setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }catch{setFailed(true);}
  finally{setBusy(false);}
 }
 return <><button className="ai-download" type="button" disabled={busy} onClick={()=>void download()}>
  <Download size={15}/>{busy?'Gerando…':data.job.period&&!data.individual&&!data.other?'PDF do resumo':'Baixar PDF'}
 </button>{failed&&<small role="alert">Não foi possível gerar o PDF. Tente novamente.</small>}</>;
}
