import {useAccess} from './Auth';
import {lazy,Suspense,useState} from 'react';
import {createPortal} from 'react-dom';
import {Sparkles} from 'lucide-react';
import type {Period} from '../../shared/period';
import './conversation-ai.css';

const AnalysisWindow=lazy(()=>import('./ConversationAI'));
export type AnalyzeProps={chatId?:string;label?:string;period?:Period;short?:boolean};
export function AnalyzeButton(props:AnalyzeProps){
 const {can}=useAccess();
 const [open,setOpen]=useState(false);
 if(!can(props.chatId?'aiSingleCreate':'aiPeriodCreate'))return null;
 return <><button type="button" className="ai-action" onClick={()=>setOpen(true)}>
  <Sparkles size={17}/>{props.chatId||props.short?'Analisar com IA':'Analisar período com IA'}</button>
 {open&&createPortal(<Suspense fallback={<div role="status" className="ai-loading">Abrindo análise…</div>}>
  <AnalysisWindow {...props} close={()=>setOpen(false)}/></Suspense>,document.body)}</>;
}
