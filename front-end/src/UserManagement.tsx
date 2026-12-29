import {useEffect,useRef,useState,type FormEvent} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Check,Eye,EyeOff,LockKeyhole,Pencil,Plus,ShieldCheck,UserRound,UsersRound,X} from 'lucide-react';
import {accessGroups,permissionKeys,togglePermission,type LoginUser,type Permission,type UserDirectory} from '../../shared/access';
import {getJson,sendJson} from './api';
import './users.css';

export function UserManagement(){
 const directory=useQuery({queryKey:['users'],queryFn:({signal})=>getJson<UserDirectory>('/users',signal),staleTime:0});
 const [editing,setEditing]=useState<LoginUser|'new'|'password'|null>(null);
 const [notice,setNotice]=useState('');
 const open=(user:LoginUser|'new'|'password')=>{setNotice('');setEditing(user);};
 return <section className="panel user-directory" aria-labelledby="users-title">
  <div className="users-row">
   <div><h2 id="users-title"><UsersRound size={20}/>Usuários</h2><p>Crie logins e escolha as funções que cada pessoa pode usar.</p></div>
   <button className="users-button primary" onClick={()=>open('new')} disabled={!directory.data}><Plus size={17}/>Novo usuário</button>
  </div>
  {notice&&<p className="users-notice" role="status"><Check size={16}/>{notice}</p>}
  {directory.isPending&&<p>Carregando usuários…</p>}
  {directory.isError&&<p role="alert">Não foi possível atualizar os usuários. <button onClick={()=>directory.refetch()}>Tentar novamente</button></p>}
  {directory.data&&<ul>
   <li className="users-row">
    <span className="users-avatar"><ShieldCheck size={20}/></span>
    <div className="users-ident"><strong>{directory.data.master}</strong><span className="users-badge master">Master</span><small>Acesso total e gestão de usuários</small></div>
    <button type="button" className="users-button" onClick={()=>open('password')}><LockKeyhole size={15}/>Alterar senha</button>
   </li>
   {directory.data.users.map(user=><li className="users-row" key={user.id}>
    <span className="users-avatar"><UserRound size={19}/></span>
    <div className="users-ident"><strong>{user.username}</strong><span className={'users-badge '+(user.active?'active':'')}>{user.active?'Ativo':'Desativado'}</span>
     <small>{user.permissions.length===0?'Nenhuma função liberada':user.permissions.length===1?'1 função liberada':user.permissions.length+' funções liberadas'}</small>
    </div>
    <button className="users-button" aria-label={'Editar '+user.username} onClick={()=>open(user)}><Pencil size={14}/>Editar</button>
   </li>)}
  </ul>}
  {editing==='password'?<MasterPassword username={directory.data!.master} close={saved=>{
   setEditing(null);
   if(saved)setNotice('Senha do master alterada. As outras sessões do master foram encerradas.');
  }}/>:editing&&<UserEditor user={editing==='new'?undefined:editing} close={saved=>{
   setEditing(null);
   if(saved)setNotice(editing==='new'?'Usuário criado.':'Usuário atualizado.');
   void directory.refetch();
  }}/>}
 </section>;
}

function MasterPassword({username,close}:{username:string;close:(saved:boolean)=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  const modal=dialog.current!;
  modal.showModal();
  return ()=>modal.close();
 },[]);
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  const form=new FormData(event.currentTarget);
  const currentPassword=form.get('currentPassword'),newPassword=form.get('newPassword');
  if(newPassword!==form.get('confirmation')){setError('As novas senhas não coincidem. Confira e tente novamente.');return;}
  setBusy(true);setError('');
  try{
   await sendJson('/auth/master-password','PUT',{currentPassword,newPassword});
   close(true);
  }catch(e){
   setError(e instanceof Error?e.message:'Não foi possível alterar a senha.');
   setBusy(false);
  }
 }
 return <dialog ref={dialog} className="users-dialog master-password" aria-labelledby="master-password-title"
  onCancel={e=>{e.preventDefault();if(!busy)close(false);}}>
  <form onSubmit={save} aria-busy={busy}>
   <div className="users-row users-heading">
    <h2 id="master-password-title"><LockKeyhole size={19}/>Alterar senha do master</h2>
    <button type="button" className="users-icon" aria-label="Fechar" disabled={busy} onClick={()=>close(false)}><X size={19}/></button>
   </div>
   <div className="users-body">
    <input type="hidden" name="username" value={username} autoComplete="username"/>
    <div className="users-fields">
     <PasswordField name="currentPassword" label="Senha atual" busy={busy}/>
     <PasswordField name="newPassword" label="Nova senha" busy={busy}/>
     <PasswordField name="confirmation" label="Confirmar nova senha" busy={busy}/>
    </div>
    <p>Você continuará conectado neste navegador. As outras sessões do master serão encerradas.</p>
    {error&&<p role="alert">{error}</p>}
   </div>
   <div className="users-row users-actions">
    <button type="button" className="users-button" disabled={busy} onClick={()=>close(false)}>Cancelar</button>
    <button type="submit" className="users-button primary" disabled={busy}>{busy?'Salvando…':'Salvar senha'}</button>
   </div>
  </form>
 </dialog>;
}

function PasswordField({name,label,busy}:{name:string;label:string;busy:boolean}){
 const [show,setShow]=useState(false);
 const id='master-'+name;
 return <div>
  <label htmlFor={id}>{label}</label>
  <div className="users-password">
   <input id={id} name={name} type={show?'text':'password'} autoComplete={name==='currentPassword'?'current-password':'new-password'}
    autoCapitalize="none" spellCheck={false} required disabled={busy}/>
   <button type="button" className="users-icon" aria-label={(show?'Ocultar':'Mostrar')+' campo '+label}
    aria-pressed={show} aria-controls={id} onClick={()=>setShow(!show)}>{show?<EyeOff size={17}/>:<Eye size={17}/>}</button>
  </div>
 </div>;
}

function UserEditor({user,close}:{user?:LoginUser;close:(saved:boolean)=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [username,setUsername]=useState(user?.username??''),[password,setPassword]=useState(''),[show,setShow]=useState(false);
 const [active,setActive]=useState(user?.active??true),[permissions,setPermissions]=useState<Permission[]>(user?.permissions??[]);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  const modal=dialog.current!;
  modal.showModal();
  return ()=>modal.close();
 },[]);
 const save=async(event:FormEvent)=>{
  event.preventDefault();
  if(busy)return;
  if(!username.trim()){setError('Preencha o login.');return;}
  setBusy(true);setError('');
  try{
   const fields={permissions,active,...(password?{password}:{})};
   if(user)await sendJson('/users/'+user.id,'PUT',{...fields,revision:user.revision});
   else await sendJson('/users','POST',{...fields,username:username.trim()});
   close(true);
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar o usuário.');setBusy(false);}
 };
 return <dialog className="users-dialog" ref={dialog} aria-labelledby="user-editor-title" onCancel={e=>{e.preventDefault();if(!busy)close(false);}}>
  <form onSubmit={save} aria-busy={busy}>
   <div className="users-row users-heading">
    <h2 id="user-editor-title">{user?'Editar usuário':'Novo usuário'}</h2>
    <button type="button" className="users-icon" aria-label="Fechar" disabled={busy} onClick={()=>close(false)}><X size={19}/></button>
   </div>
   <div className="users-body">
    <div className="users-fields">
     <label>Login<input type="text" value={username} onChange={e=>setUsername(e.target.value)} required autoComplete="off" placeholder="Digite o login" readOnly={!!user} autoCapitalize="none" spellCheck={false}/></label>
     <div><label htmlFor="user-password">{user?'Nova senha (opcional)':'Senha'}</label>
      <div className="users-password"><input id="user-password" type={show?'text':'password'} value={password} onChange={e=>setPassword(e.target.value)} required={!user} autoComplete="new-password" placeholder={user?'Em branco, mantém a atual':'Digite a senha'}/>
       <button type="button" className="users-icon" aria-label={show?'Ocultar senha':'Mostrar senha'} onClick={()=>setShow(!show)}>{show?<EyeOff size={17}/>:<Eye size={17}/>}</button>
      </div>
     </div>
     {user&&<label className="users-active"><input type="checkbox" checked={active} onChange={e=>setActive(e.target.checked)}/>Login ativo</label>}
    </div>
    <div className="users-row users-grants"><h3>Permissões <span>{permissions.length} de {permissionKeys.length}</span></h3>
     <button type="button" onClick={()=>setPermissions([])} disabled={!permissions.length}>Desmarcar todas</button>
    </div>
    <p>Marque o que a pessoa pode fazer. As funções necessárias são selecionadas junto.</p>
    <div className="users-groups">{accessGroups.map(group=><fieldset key={group.title}>
     <legend>{group.title}</legend>
     {group.options.map(([key,label])=><label key={key}>
      <input type="checkbox" checked={permissions.includes(key)} onChange={e=>setPermissions(togglePermission(permissions,key,e.target.checked))}/>{label}
     </label>)}
    </fieldset>)}</div>
   </div>
   <div className="users-row users-actions">
    {error?<p role="alert">{error}</p>:active&&!permissions.length?<p>Sem funções marcadas, este login não verá nenhuma área.</p>:user?<p>{active?'Ao salvar, a pessoa precisará entrar novamente.':'Ao salvar, a pessoa perderá o acesso ao CRM.'}</p>:<p>Somente o master pode gerenciar usuários.</p>}
    <button type="button" className="users-button" disabled={busy} onClick={()=>close(false)}>Cancelar</button>
    <button type="submit" className="users-button primary" disabled={busy}>{busy?'Salvando…':user?'Salvar alterações':'Criar usuário'}</button>
   </div>
  </form>
 </dialog>;
}
