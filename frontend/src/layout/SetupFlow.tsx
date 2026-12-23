import {LanguageSwitch} from './LanguageSwitch';
import {tr} from '../core/i18n';
import {useEffect,useId,useRef,useState,type JSX} from 'react';
import {api,musicApi,modelApi,type Account,type ModelSettings} from '../core/api';
import type {CommandBus} from '../core/commandBus';
import {useQrLogin} from '../components/useQrLogin';
import {Brand} from './AppSidebar';
import {Button} from '../components/primitives/Button';

type ModelResult=(state:'connected'|'local'|'disconnected',model?:string)=>void;
type Props={bus:CommandBus;connected:boolean|null|'error';onConnected:(connected:boolean,account?:Account)=>void;onModelResult:ModelResult;onComplete:()=>void};

export function SetupFlow({bus,connected,onConnected,onModelResult,onComplete}:Props): JSX.Element {
  const [step,setStep]=useState<1|2>(1),heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus();},[step]);
  function complete(){try{localStorage.setItem('shiyin-setup-done','1');}catch{/* The flow remains usable when browser storage is unavailable. */}onComplete();}
  return <main className="setup-flow">
    <header className="setup-header"><Brand/><LanguageSwitch/><Button variant="secondary" onClick={complete}>{tr("跳过引导", "Skip setup")}</Button></header>
    <div className="setup-card">
      <ol className="setup-steps" aria-label={tr("准备步骤", "Setup steps")}><li aria-current={step===1?'step':undefined}>{tr("01 连接网易云", "01 Connect NetEase")}</li><li aria-current={step===2?'step':undefined}>{tr("02 连接对话助手", "02 Set up chat")}</li></ol>
      <h1 ref={heading} tabIndex={-1}>{step===1?tr('连接你的网易云音乐', "Connect NetEase Cloud Music"):tr('连接你的对话助手', "Set up your chat assistant")}</h1>
      {step===1?<MusicConnection bus={bus} connected={connected} onConnected={onConnected} onNext={()=>setStep(2)}/>:<ModelConnection bus={bus} onModelResult={onModelResult} onBack={()=>setStep(1)} onComplete={complete}/>}
    </div>
  </main>;
}

function MusicConnection({bus,connected,onConnected,onNext}:{bus:CommandBus;connected:boolean|null|'error';onConnected:(connected:boolean,account?:Account)=>void;onNext:()=>void}): JSX.Element {
  const loginId=useId(),[account,setAccount]=useState<Account|null>(null),[accountLoading,setAccountLoading]=useState(true);
  const [loginInfo,setLoginInfo]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
  const request=useRef<AbortController|null>(null),alive=useRef(true),callbacks=useRef(onConnected);callbacks.current=onConnected;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;request.current?.abort();};},[]);
  useEffect(()=>{const controller=new AbortController();setAccountLoading(true);setError('');
    void musicApi.account(controller.signal).then(result=>{if(!controller.signal.aborted){setAccount(result);callbacks.current(result.connected,result);}}).catch(()=>{if(!controller.signal.aborted)setError(tr('暂时无法读取网易云连接，可以重试或先继续。', "Can’t check NetEase right now. Retry or continue."));}).finally(()=>{if(!controller.signal.aborted)setAccountLoading(false);});
    return()=>controller.abort();
  },[reload]);
  const qrLogin=useQrLogin({onConnected:next=>{setAccount(next);callbacks.current(next.connected,next);}});
  const {qr,code}=qrLogin;
  const startQr=qrLogin.start;
  async function connect(){if(busy||loginInfo.trim().length<10)return;request.current?.abort();const controller=new AbortController();request.current=controller;setBusy(true);setError('');
    try{await bus.execute({type:'account.connect',actor:'user',tier:'T3',summary:tr('连接网易云', "Connect NetEase"),do:async()=>{await api('/netease/cookie',{cookie:loginInfo},undefined,controller.signal);}});
      if(controller.signal.aborted)return;setLoginInfo('');const next=await musicApi.account(controller.signal);if(!controller.signal.aborted&&alive.current){setAccount(next);callbacks.current(next.connected,next);qrLogin.stop();if(!next.connected)setError(tr('暂时未能连接，请检查网页登录信息后重试。', "Couldn’t connect. Check your web login details and try again."));}
    }catch{if(!controller.signal.aborted&&alive.current)setError(tr('暂时未能连接，请检查网页登录信息后重试。', "Couldn’t connect. Check your web login details and try again."));}
    finally{if(!controller.signal.aborted&&alive.current)setBusy(false);}
  }
  const isConnected=account?.connected??connected===true;
  return <>
    <p>{tr("扫码导入你喜欢的歌单，也可以先跳过。", "Scan to import your playlists, or skip this step.")}</p>
    {accountLoading?<p className="setup-status" role="status">{tr("正在读取连接状态…", "Checking connection…")}</p>:isConnected?<div className="account-card"><div className="account-identity">{account?.avatar&&<img src={account.avatar} alt=""/>}<div><strong>{(account?.nickname||'')||tr('网易云音乐', "NetEase Cloud Music")}</strong><p>{tr("已连接", "Connected")}</p></div></div></div>:<p className="setup-status">{tr("尚未连接，可以先整理本地音乐", "Disconnected. You can still use local music.")}</p>}
    <div className="setup-actions">{isConnected&&<Button variant="primary" onClick={onNext}>{tr("下一步：连接对话助手", "Next · Set up chat")}</Button>}<Button variant={isConnected?'secondary':'primary'} disabled={busy||qrLogin.loading} onClick={()=>void startQr()}>{busy||qrLogin.loading?tr('正在准备…', "Preparing…"):qr?tr('刷新二维码', "Refresh QR code"):isConnected?tr('重新扫码', "Scan again"):tr('扫码连接网易云', "Scan to connect NetEase")}</Button></div>
    {qr&&<div className="qr-area">{qr.qrimg?<div className="qr-plate"><img src={qr.qrimg} alt={tr("网易云登录二维码", "NetEase login QR code")}/></div>:<p>{tr("二维码暂时不可用，请刷新后重试。", "QR code unavailable. Refresh to try again.")}</p>}<p role="status">{code===800?tr('二维码已过期，请刷新后再试', "QR code expired. Refresh to try again."):code===802?tr('已扫码，请在手机端确认', "Scanned. Confirm on your phone."):tr('请打开网易云手机端扫一扫', "Scan with the NetEase Cloud Music app.")}</p><Button variant="secondary" onClick={qrLogin.stop}>{tr("取消扫码", "Cancel scan")}</Button></div>}
    <details><summary>{tr("手动粘贴登录信息", "Paste login details manually")}</summary><div className="field"><label htmlFor={loginId}>{tr("网页登录信息", "Web login details")}</label><textarea id={loginId} autoComplete="off" spellCheck={false} value={loginInfo} disabled={busy} onChange={event=>setLoginInfo(event.target.value)}/></div><Button variant="secondary" disabled={busy||loginInfo.trim().length<10} onClick={()=>void connect()}>{tr("连接网易云", "Connect NetEase")}</Button></details>
    {qrLogin.error&&<p role="alert">{qrLogin.error}</p>}
    {error&&<div><p role="alert">{error}</p>{!account&&<Button variant="secondary" disabled={accountLoading} onClick={()=>setReload(value=>value+1)}>{tr("重新读取连接", "Check connection again")}</Button>}</div>}
    <footer className="setup-footer"><Button variant="secondary" onClick={onNext}>{tr("暂不连接，下一步", "Skip to next step")}</Button></footer>
  </>;
}

function ModelConnection({bus,onModelResult,onBack,onComplete}:{bus:CommandBus;onModelResult:ModelResult;onBack:()=>void;onComplete:()=>void}): JSX.Element {
  const addressId=useId(),secretId=useId(),modelId=useId();
  const [settings,setSettings]=useState<ModelSettings|null>(null),[address,setAddress]=useState(''),[secret,setSecret]=useState(''),[model,setModel]=useState('');
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[loadError,setLoadError]=useState(false),[reload,setReload]=useState(0);
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  const alive=useRef(true),testRequest=useRef<AbortController|null>(null),callbacks=useRef(onModelResult);callbacks.current=onModelResult;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;testRequest.current?.abort();};},[]);
  const apply=(next:ModelSettings)=>{setSettings(next);setAddress(next.base_url||'https://api.deepseek.com/v1');setModel(next.model||'deepseek-flash');setSecret('');};
  useEffect(()=>{const controller=new AbortController();setLoading(true);setLoadError(false);setError('');
    void modelApi.settings(controller.signal).then(next=>{if(!controller.signal.aborted){apply(next);if(next.mode==='local')callbacks.current('local');}}).catch(()=>{if(!controller.signal.aborted){setLoadError(true);setError(tr('暂时没能读取对话设置，请重试或稍后配置。', "Couldn’t load chat settings. Retry or set up later."));}}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();
  },[reload]);
  const dirty=!settings?.configured||address.trim()!==settings.base_url||model.trim()!==settings.model||!!secret;
  let validAddress=false,localAddress=false;
  try{const url=new URL(address.trim());localAddress=['localhost','127.0.0.1','[::1]'].includes(url.hostname);validAddress=!!url.hostname&&!url.username&&!url.password&&!url.search&&!url.hash&&!/[\s<>\\]/.test(address.trim())&&(url.protocol==='https:'||url.protocol==='http:'&&localAddress);}catch{/* Incomplete input stays editable. */}
  const needsSecret=!localAddress&&!(settings?.has_key&&address.trim()===settings.base_url);
  const canSave=validAddress&&!!model.trim()&&(!needsSecret||!!secret.trim())&&!/\s/.test(secret);
  async function check(save:boolean){if(busy||loading||loadError||save&&!canSave)return;setBusy(true);setError('');setNotice('');const controller=new AbortController();testRequest.current=controller;
    let saved=settings;
    try{if(save){await bus.execute({type:'model.settings.save',actor:'user',tier:'T3',targetKey:'model-settings',summary:tr('保存对话助手设置', "Save chat settings"),do:async()=>{saved=await modelApi.save({base_url:address.trim(),model:model.trim(),api_key:secret});}});if(!alive.current)return;apply(saved!);}
      if(controller.signal.aborted)return;const result=await modelApi.test(controller.signal);if(controller.signal.aborted||!alive.current)return;
      callbacks.current(result.ok?'connected':'disconnected',saved?.model||model.trim());
      if(result.ok)setNotice(tr('连接成功，可以开始整理歌单了', "Connected. You’re ready to build a playlist."));else setError(tr('暂时未能连上对话助手，请检查服务地址、访问密钥和模型名称后重试', "Couldn’t connect. Check the service URL, API key and model name."));
    }catch{if(!controller.signal.aborted&&alive.current){callbacks.current('disconnected',saved?.model||model.trim());setError(tr('暂时未能连上对话助手，请检查服务地址、访问密钥和模型名称后重试', "Couldn’t connect. Check the service URL, API key and model name."));}}
    finally{if(alive.current){setSecret('');setBusy(false);}}
  }
  return <>
    <p>{tr("接入后可陪你聊听感、看图找歌，也可以先跳过。", "Chat about music or find tracks from images. You can skip this step.")}</p>
    <div aria-busy={loading||busy}>
      {loading&&<p className="setup-status" role="status">{tr("正在读取对话设置…", "Loading chat settings…")}</p>}
      <div className="field"><label htmlFor={addressId}>{tr("服务地址", "Service URL")}</label><input id={addressId} type="url" placeholder={tr("填写服务提供方给你的地址", "Enter your provider’s URL")} autoComplete="off" spellCheck={false} maxLength={500} disabled={loading||busy||loadError} value={address} onChange={event=>{setAddress(event.target.value);setNotice('');}}/></div>
      <div className="field"><label htmlFor={secretId}>{tr("访问密钥", "API key")}</label><input id={secretId} type="password" placeholder={settings?.has_key?tr('已加密保存，留空沿用', "Encrypted key saved. Leave blank to reuse it."):tr('粘贴你的访问密钥', "Paste your API key")} autoComplete="new-password" spellCheck={false} maxLength={4096} disabled={loading||busy||loadError} value={secret} onChange={event=>{setSecret(event.target.value);setNotice('');}}/></div>
      <div className="field"><label htmlFor={modelId}>{tr("模型名称", "Model name")}</label><input id={modelId} placeholder="deepseek-flash" autoComplete="off" spellCheck={false} maxLength={150} disabled={loading||busy||loadError} value={model} onChange={event=>{setModel(event.target.value);setNotice('');}}/></div>
      <div className="setup-actions">{dirty?<Button variant="primary" disabled={loading||busy||loadError||!canSave} onClick={()=>void check(true)}>{busy?tr('正在连接…', "Connecting…"):tr('保存并测试连接', "Save and test connection")}</Button>:<><Button variant="primary" disabled={loading||busy||loadError} onClick={onComplete}>{tr("进入 TuneSeek", "Open TuneSeek")}</Button><Button variant="secondary" disabled={loading||busy||loadError} onClick={()=>void check(false)}>{busy?tr('正在连接…', "Connecting…"):tr('测试连接', "Test connection")}</Button></>}</div>
      {notice&&<p className="setup-status" role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}{loadError&&<Button variant="secondary" disabled={loading} onClick={()=>setReload(value=>value+1)}>{tr("重试读取设置", "Reload settings")}</Button>}
    </div>
    <footer className="setup-footer"><Button variant="secondary" onClick={onBack}>{tr("上一步", "Back")}</Button><Button variant="secondary" onClick={onComplete}>{tr("暂不配置，进入 TuneSeek", "Skip and open TuneSeek")}</Button></footer>
  </>;
}
