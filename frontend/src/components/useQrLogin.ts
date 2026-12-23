import {tr} from '../core/i18n';
import {useCallback,useEffect,useRef,useState} from 'react';
import {friendly,musicApi,type Account,type QrState} from '../core/api';

/** One cancellable QR lifecycle, including account verification after phone approval. */
export function useQrLogin({active=true,onConnected,authorize}:{active?:boolean;onConnected:(account:Account)=>void|Promise<void>;authorize?:<T>(work:()=>Promise<T>)=>Promise<T>}) {
  const [qr,setQr]=useState<QrState|null>(null),[code,setCode]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState('');
  const generation=useRef(0),request=useRef<AbortController|null>(null),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),callbacks=useRef({onConnected,authorize});
  callbacks.current={onConnected,authorize};
  const cancel=useCallback(()=>{generation.current++;request.current?.abort();clearTimeout(timer.current);timer.current=undefined;},[]);
  const stop=useCallback(()=>{cancel();setQr(null);setLoading(false);setCode(0);},[cancel]);
  useEffect(()=>{if(!active)stop();return cancel;},[active,cancel,stop]);
  async function start(){
    stop();if(!active)return;const version=generation.current,controller=new AbortController();request.current=controller;setLoading(true);setError('');
    const current=()=>version===generation.current&&!controller.signal.aborted;
    try{
      const work=()=>musicApi.qr(controller.signal),next=callbacks.current.authorize?await callbacks.current.authorize(work):await work();
      if(!current())return;if(!next.key||!next.qrimg)throw new Error(tr('暂时没能生成二维码，请稍后重试。', 'Couldn’t generate a QR code. Try again later.'));setQr(next);
      async function poll(){
        try{
          const state=await musicApi.qrCheck(next.key,controller.signal);if(!current())return;setCode(state.code||0);
          if(state.code===803){const account=await musicApi.account(controller.signal);if(!current())return;if(!account.connected)throw new Error(tr('手机确认尚未完成，请重新扫码。', 'Confirmation incomplete. Scan the code again and confirm on your phone.'));setQr(null);await callbacks.current.onConnected(account);return;}
          if(state.code===800)return;
          timer.current=setTimeout(()=>void poll(),2000);
        }catch(e){if(current())setError(friendly((e as Error).message)||tr('扫码状态暂时无法读取，请刷新二维码后重试。', 'Couldn’t check the scan status. Refresh the QR code and try again.'));}
      }
      timer.current=setTimeout(()=>void poll(),2000);
    }catch(e){if(current())setError(friendly((e as Error).message)||tr('暂时没能生成二维码，请稍后重试。', 'Couldn’t generate a QR code. Try again later.'));}
    finally{if(current())setLoading(false);}
  }
  return {qr,code,loading,error,start,stop};
}
