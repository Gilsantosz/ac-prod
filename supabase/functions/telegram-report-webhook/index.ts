import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { telegramCall } from '../_shared/telegramTransport.mjs';
import { checked, safeReportError } from '../_shared/telegramReportsCore.ts';
const hash=async (text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
Deno.serve(async req=>{
 if(req.method!=='POST')return new Response('Method not allowed',{status:405});
 const client=createClient(Deno.env.get('SUPABASE_URL') || '',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',{auth:{persistSession:false}});
 try {
  const config=await checked(client.rpc('telegram_webhook_config_v1'));
  const header=req.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if(!config.secret || !header || await hash(header)!==await hash(config.secret)) return new Response('Unauthorized',{status:401});
  const update=await req.json(); const message=update.message;
  if(!message || message.chat?.type!=='private' || String(message.chat.id)!==String(message.from?.id)) return new Response('ok');
  const token=(await checked(client.rpc('telegram_transport_secret_v1'))).token;
  const start=/^\/start(?:@[A-Za-z0-9_]+)? ([a-f0-9]{64})$/.exec(message.text || '');
  try {
   if(start) {
    await checked(client.rpc('telegram_link_receive_v1',{p_hash:await hash(start[1]),p_user:String(message.from.id),p_chat:String(message.chat.id)}));
    await telegramCall(token,'sendMessage',{chat_id:message.chat.id,text:'Para vincular seu telefone ao LeoFlow, toque em Confirmar meu telefone. Compartilhe seu próprio contato.',reply_markup:{keyboard:[[{text:'Confirmar meu telefone',request_contact:true}]],resize_keyboard:true,one_time_keyboard:true}});
   } else if(message.contact) {
    if(String(message.contact.user_id)!==String(message.from.id)) throw new Error('REPORT_PHONE_MISMATCH');
    const phone='+'+String(message.contact.phone_number).replace(/\D/g,'');
    await checked(client.rpc('telegram_link_receive_v1',{p_hash:null,p_user:String(message.from.id),p_chat:String(message.chat.id),p_phone:phone}));
    await telegramCall(token,'sendMessage',{chat_id:message.chat.id,text:'Telefone vinculado ao LeoFlow. O administrador já pode testar e ativar seus relatórios.',reply_markup:{remove_keyboard:true}});
   }
  } catch(error) {
   const code=safeReportError(error);
   await telegramCall(token,'sendMessage',{chat_id:message.chat.id,text:code==='REPORT_PHONE_MISMATCH'?'O telefone não corresponde ao cadastro no LeoFlow. Peça ao administrador para conferir o número e gerar um novo vínculo.':'Não foi possível concluir o vínculo. Solicite um novo link no LeoFlow.'});
  }
  return new Response('ok');
 } catch { return new Response('Webhook temporarily unavailable',{status:503}); }
});
