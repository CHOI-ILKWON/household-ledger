'use strict';
// Configure only the project URL and publishable (never secret) key.
const LedgerSync = (() => {
 const url = 'https://uslxvhjygphbmeymrghz.supabase.co', key = 'sb_publishable_NIK5V40mVOZrMvZ3MByocw_bqSqjflN';
 const prefix = 'ledger.private.v1.';
 const stringify = JSON.stringify;
 const equal = (a,b) => stringify(a) === stringify(b);
 function validate(doc){
   for(const k of ['assets','categories','groups','txns']){
     const list = doc[k];
     if(!Array.isArray(list) || list.some(x=>!x?.id) ||
       new Set(list.map(x=>x.id)).size !== list.length) throw Error('항목 ID를 확인해 주세요.');
   }
   if(!doc.settings || !doc.assets.length) throw Error('가계부 형식을 확인해 주세요.');
   return doc;
 }
 function merge(base,local,remote){
   const pick = (a,b,c)=>{
     if(equal(a,b)) return c;
     if(equal(a,c)||equal(b,c)) return b;
     throw Error('같은 항목이 양쪽에서 변경됐습니다. 원본을 보관하고 충돌 항목을 확인하세요.');
   };
   if(equal(base,remote))return validate(local);
   if(equal(base,local))return validate(remote);
   const out = Object.create(null);
   for(const k of new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])){
     if(['assets','categories','groups','txns'].includes(k)){
       const maps = [base,local,remote].map(s=>new Map(s[k].map(x=>[x.id,x])));
       const ids = new Set([...maps[2].keys(),...maps[1].keys(),...maps[0].keys()]);
       out[k]=Array.from(ids,id=>pick(...maps.map(m=>m.get(id)))).filter(Boolean);
     }else out[k]=pick(base[k],local[k],remote[k]);
   }
   for(const k of ['assetId','toAssetId','categoryId']){
     const collection=k==='categoryId'?'categories':'assets';
     const removed=new Set(base[collection].filter(x=>!out[collection].some(y=>y.id===x.id)).map(x=>x.id));
     if(out.txns.some(t=>removed.has(t[k]))) throw Error('삭제된 항목에 연결된 거래가 있습니다.');
   }
   return validate(out);
 }
 if(typeof document==='undefined') return {merge,validate};
 const get=k=>JSON.parse(localStorage.getItem(prefix+k)||'null');
 const put=(k,v)=>localStorage.setItem(prefix+k,stringify(v));
 let busy=false,timer,blocked=false;
 let last=localStorage.getItem(KEY);
 function state(){
   if(!url || !key) return '연결 준비 중 · 이 브라우저에만 저장';
   if(!get('auth')) return '로그인 필요 · 기기에 기록 유지';
   if(!get('base')) return '첫 연결 대기';
   return '자동 동기화 사용 중';
 }
 let message=state();
 function status(t){
   message=t;
   const el=document.getElementById('sync-note');
   if(el)el.textContent=t;
 }
 function changed(){
   last=localStorage.getItem(KEY);
   if(get('auth') && get('base')){
     status('변경 사항 전송 대기');
     clearTimeout(timer);timer=setTimeout(run,900);
   }
 }
 function guard(){
   if(!get('base')&&!busy)return true;
   alert('동기화 해제 후에만 복원이나 초기화를 할 수 있습니다.');return false;
 }
 async function auth(mode,data){
   const r=await fetch(url+'/auth/v1/token?grant_type='+mode,{
     method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:stringify(data)});
   if(!r.ok)throw Error('로그인을 확인해 주세요.');
   const a=await r.json();
   if(get('base') && get('base').uid!==a.user.id)throw Error('기존 계정으로 로그인해 주세요.');
   const v={uid:a.user.id,access:a.access_token,refresh:a.refresh_token,expires:a.expires_at};
   put('auth',v);return v;
 }
 async function request(a,query,body,method='GET'){
   const r=await fetch(url+'/rest/v1/ledger_sync?'+query,{
     method,cache:'no-store',signal:AbortSignal.timeout(20000),
     headers:{apikey:key,Authorization:'Bearer '+a.access,'Content-Type':'application/json',Prefer:'return=representation'},
     body:body&&stringify(body)});
   if(!r.ok)throw Error(r.status===401?'재로그인이 필요합니다.':'서버 저장 또는 조회 실패 · 원본 유지');
   return (await r.json())[0];
 }
 function ready(){
   return !document.hidden && !document.querySelector('#modal-root .backdrop,dialog[open],input:focus,textarea:focus,select:focus');
 }
 async function tick(first){
   let a=get('auth'), b=get('base');
   if(!a || (!b&&!first) || !ready() || blocked)return;
   if(a.expires*1000<Date.now()+60000)a=await auth('refresh_token',{refresh_token:a.refresh});
   if(b && b.uid!==a.uid)throw Error('계정 불일치');
   const raw=localStorage.getItem(KEY);
   if(raw!==last || raw!==stringify(S))throw Error('다른 탭 또는 저장 오류를 확인한 뒤 새로고침하세요.');
   const local=validate(JSON.parse(raw));
   const head=await request(a,'select=rev');
   if(b && (!head || head.rev<b.rev))throw Error('서버 이전 버전 감지 · 동기화 중단');
   let rev=head?.rev||0, remote=b?.doc;
   if(head && rev!==b?.rev){
     const row=await request(a,'select=rev,snapshot');
     rev=row.rev;remote=validate(JSON.parse(row.snapshot));
   }
   const unchanged=()=>ready()&&raw===localStorage.getItem(KEY)&&raw===stringify(S)&&get('auth')?.uid===a.uid;
   if(!unchanged())return;
   if(!b){
     if(!remote && (!local.txns.length || (local.settings.sampleLoaded && ['대출 A','대출 B','생활비 통장'].every(name=>local.assets.some(x=>x.name===name))))){
       status('빈 기록이나 기본 예시입니다. 원본 휴대폰에서 먼저 연결하세요.');return;
     }
     if(!remote && local.settings.sampleLoaded &&
       prompt('원본 휴대폰인지 확인하세요. 이 기기 거래 '+local.txns.length+'건을 올리려면 건수만 입력하세요.')!==String(local.txns.length)){
       status('첫 연결 취소 · 기기 기록 유지');return;
     }
     const question=remote?'서버의 '+remote.txns.length+'건으로 이 기기의 '+local.txns.length+'건을 교체할까요? 기존 기록은 이 기기에 별도 보관됩니다.':
       '이 기기의 '+local.txns.length+'건을 최초 원본으로 비공개 서버에 올릴까요? 실제 기록이 있는 휴대폰에서만 진행하세요.';
     if(!confirm(question)){status('첫 연결 취소 · 기기 기록 유지');return;}
     put('backup',local);
   }
   const next=b?merge(b.doc,local,remote):(remote||local);
   if(!equal(next,remote)){
     const row=await request(a,rev?'rev=eq.'+rev+'&select=rev':'select=rev',
       {rev:rev+1,snapshot:stringify(next)},rev?'PATCH':'POST');
     if(!row||row.rev!==rev+1)throw Error('다른 기기에서 저장 중 · 다음 확인 때 재시도');
     rev=row.rev;
   }
   if(!unchanged()){
     if(!b && !remote && get('auth')?.uid===a.uid)put('base',{uid:a.uid,rev,doc:next});
     return;
   }
   if(!equal(next,local)){
     put('backup',local);
     localStorage.setItem(KEY,stringify(next));last=stringify(next);S=next;
     applyTheme();ui.sub=null;go('home');
   }
   if(b?.rev!==rev){put('base',{uid:a.uid,rev,doc:next});if(!b && ui.tab==='settings')render();}
   status('확인 완료 · '+new Date().toLocaleTimeString('ko-KR')+' · '+next.txns.length+'건');
 }
 async function run(first=false){
   if(busy||!url||!key||blocked)return;
   busy=true;
   try{
     if(navigator.locks)await navigator.locks.request(prefix,()=>tick(first===true));
     else await tick(first===true);
   }catch(e){status('미동기화 · '+e.message);}
   finally{busy=false;}
 }

 function panel(){
   const row=(act,label)=>'<button type="button" class="row tap" style="width:100%;font:inherit;color:inherit;background:transparent;border:0" data-act="'+act+'">'+label+'</button>';
   return '<div class="section-title">기기 동기화</div><div class="card"><div id="sync-note" class="hint" role="status" style="padding:14px">'+esc(message)+'</div>'+
     (url&&key?(get('auth')?row('syncNow','지금 확인')+row('cardPanel','현대카드 알림 접수함'):'')+row('syncLogin',get('auth')?'다시 로그인':'개인 계정 로그인'):'')+
     (get('backup')?row('syncBackup','직전 기기 기록 내보내기'):'')+
     (get('auth')||get('base')?row('syncStop','이 기기 연결 해제'):'')+'</div>';
 }
 function login(){
   if(busy||!url||!key)return;
   const d=document.createElement('dialog');
   d.style.cssText='border:none;border-radius:18px;max-width:85vw';
   d.innerHTML='<form style="display:grid;gap:14px"><strong>가계부 전용 계정</strong><label>이메일<br><input type="email" required autocomplete="username"></label><label>비밀번호<br><input type="password" required autocomplete="current-password"></label><small>개인 기기에서만 연결하세요. 연결을 해제해도 기기 기록은 남습니다.</small><button>로그인</button><a href="./reset.html">비밀번호 찾기</a><button type="button">취소</button></form>';
   document.body.append(d);d.onclose=()=>d.remove();d.querySelector('[type=button]').onclick=()=>d.close();
   d.querySelector('form').onsubmit=async e=>{
     e.preventDefault();if(busy)return;
     const [email,password]=d.querySelectorAll('input');
     const data={email:email.value.trim(),password:password.value};d.close();busy=true;
     try{await auth('password',data);status(state());render();}
     catch(err){status(err.message);return;}
     finally{busy=false;}
     await run(true);
   };
   d.showModal();
 }
 async function cardPanel(){
   if(busy)return;
   await run(true);
   const a=get('auth');
   if(!a||blocked||get('base')?.uid!==a.uid){alert('기기 동기화 로그인을 확인하세요.');return;}
   const d=document.createElement('dialog');
   d.style.cssText='width:min(88vw,430px);border:0;border-radius:16px;line-height:1.6';
   d.innerHTML='<strong>현대카드 알림 접수함</strong><p>최근 30건 · 등록된 승인은 지출에 포함됩니다. 분류 규칙이 없는 가맹점은 생활비 카드의 미분류로 자동 등록됩니다. 홈에서 건별로 수정하세요. 같은 날 같은 금액은 중복 확인을 위해 보류합니다.</p><div role="status"></div><hr><button>연결 설정</button> <button>키 해제</button> <button>닫기</button><section></section>';
   const [setup,stop,close]=d.querySelectorAll('button'),note=d.querySelector('div'),box=d.querySelector('section');
   document.body.append(d);d.onclose=()=>d.remove();close.onclick=()=>d.close();d.showModal();
   async function rpc(name,body){
     const r=await fetch(url+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+a.access,'Content-Type':'application/json'},body:stringify(body),cache:'no-store',signal:AbortSignal.timeout(15000)});
     if(!r.ok)throw Error();return r.json();
   }
   function field(label,value){
     const p=document.createElement('p'),b=document.createElement('button');
     b.textContent=label+' 복사';b.onclick=async()=>{try{await navigator.clipboard.writeText(value);b.textContent=label+' 복사됨'}catch{prompt(label,value)}};
     p.append(b);box.append(p);
   }
   setup.onclick=async()=>{
     if(!confirm('새 접수 키를 발급할까요? 기존 단축어의 키는 작동을 멈춥니다.'))return;
     setup.disabled=stop.disabled=true;box.replaceChildren();
     try{
       const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
       await rpc('ledger_pair',{p_key:token});
       box.textContent='URL 콘텐츠 가져오기 · POST · JSON. 키는 창을 닫기 전에 단축어에만 복사하세요. p_text에는 알림 텍스트 변수를 넣으세요.';
       field('URL',url+'/rest/v1/rpc/hyundai_inbox');field('헤더 apikey',key);field('본문 p_key',token);
     }catch{box.textContent='발급 상태를 확인할 수 없습니다. 다시 연결하세요.'}
     finally{setup.disabled=stop.disabled=false}
   };
   stop.onclick=async()=>{if(!confirm('이 계정의 단축어 접수 키를 해제할까요?'))return;
     try{await rpc('ledger_pair',{p_key:'off'});box.textContent='키 해제 완료'}catch{box.textContent='해제 실패'}};
   try{const rows=await rpc('ledger_receipts',{});note.textContent=rows.length?'':'접수된 내역이 없습니다.';
     for(const r of rows){const p=document.createElement('p');p.textContent=r.stamp+' '+r.merchant+' '+Number(r.amount).toLocaleString('ko-KR')+'원';note.append(p);
       p.style.cssText='border-top:1px solid #aaa;padding-top:12px;overflow-wrap:anywhere';
       const label=document.createElement('strong');label.style.display='block';label.textContent=r.posted?'등록 완료':'확인 필요';p.prepend(label);
       if(r.posted)continue;
       const fields=document.createElement('div');
       fields.innerHTML='<select aria-label="카드"><option value="living">생활비 카드</option><option value="event">이벤트 카드</option></select> <select aria-label="항목"><option value="">항목 선택</option></select><br><label><input type="checkbox"> 다음부터 이 가맹점 자동 등록</label><br><button type="button">가계부 등록</button>';
       const [bucket,cat]=fields.querySelectorAll('select'),btn=fields.querySelector('button');
       for(const c of S.categories.filter(c=>c.type==='expense'&&!c.archived))cat.add(new Option(c.name,c.id));
       for(const el of fields.querySelectorAll('button,select'))el.style.cssText='font-size:16px;padding:7px;border:1px solid #888;border-radius:8px;margin:4px 0;color:#111;background:white';
       btn.onclick=async()=>{
         if(!cat.value){alert('지출 항목을 선택하세요.');return}
         btn.disabled=true;
         try{
           const result=await rpc('ledger_classify',{p_stamp:r.stamp,p_merchant:r.merchant,p_amount:r.amount,p_bucket:bucket.value,p_category:cat.value,p_remember:fields.querySelector('input').checked});
           if(result==='posted'){d.close();await run(true);return}
           alert(result==='review'?'등록 보류 · 같은 날 같은 금액의 지출과 카드 설정을 확인하세요.':'이미 처리된 내역인지 접수함을 다시 확인하세요.');
         }catch{alert('접수함을 다시 열어 등록 여부를 확인하세요.')}
         finally{btn.disabled=false}
       };
       note.append(fields);
     }
   }catch{note.textContent='조회 실패 · 동기화 로그인을 확인하세요.'}
 }
 function init(){
   ACTS.cardPanel=cardPanel;
   ACTS.syncLogin=login;
   ACTS.syncNow=()=>run(true);
   ACTS.syncBackup=()=>download('ledger-before-sync.json',stringify(get('backup')),'application/json');
   ACTS.syncStop=()=>{
     if(busy||!confirm('이 기기 연결만 해제할까요? 서버와 이 기기의 기록은 남습니다.'))return;
     for(const k of ['auth','base'])localStorage.removeItem(prefix+k);
     status(state());render();
   };
   if(!url||!key)return;
   addEventListener('storage',e=>{
     if(e.key===KEY || e.key===prefix+'base'){
       blocked=true;status('다른 탭에서 변경됨 · 새로고침 필요');
     }
   });
   addEventListener('online',run);
   document.addEventListener('visibilitychange',run);
   setInterval(run,60000);if(get("base"))run();
 }
 return {init,panel,guard,changed,canSave:()=>!blocked&&last===localStorage.getItem(KEY)};
})();
