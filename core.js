'use strict';

/* =========================================================
   가계부 — 코어 (상태 / 날짜 / 집계 / 포맷)
   ========================================================= */

const KEY = 'ledger.v1';
const WD = ['일','월','화','수','목','금','토'];
const BUCKET_NAME  = { living:'생활지출', fixed:'고정지출', event:'이벤트지출', passthrough:'대납' };
const BUCKET_CLASS = { living:'c-living', fixed:'c-fixed', event:'c-event', passthrough:'c-muted' };
const BUCKET_VAR   = { living:'var(--living)', fixed:'var(--fixed)', event:'var(--event)', passthrough:'var(--muted)' };
/** 고정지출 색상은 설정으로 바꿀 수 있어 별도 처리 */
function bucketClass(b){ return b === 'fixed' ? fixedClass() : (BUCKET_CLASS[b] || ''); }
function bucketVar(b){ return b === 'fixed' ? fixedColorVar() : (BUCKET_VAR[b] || 'var(--muted)'); }
const PALETTE = ['#FF3B30','#FF9F0A','#FFD60A','#30D158','#64D2FF','#0A84FF',
                 '#5E5CE6','#BF5AF2','#FF375F','#AC8E68','#8E8E93','#A2845E'];

let S = null;

function uid(){ return Date.now().toString(36) + Math.random().toString(36).slice(2,7); }

/* ---------------- 시드 데이터 ---------------- */
function seed(){
  const mk = (name, defaultBucket) => ({ id:uid(), name, defaultBucket });
  // 「생활비」 그룹 합계가 일일 용돈의 기준이 되므로, 부채는 별도 그룹으로 둔다
  const g1 = mk('생활비','living');
  const g2 = mk('별도 자산','fixed');
  const g3 = mk('대출 보험','fixed');
  const g4 = mk('대납 정산','passthrough');
  const g5 = mk('마이너스','living');

  const A = (groupId,name,kind,bal) => ({ id:uid(), groupId, name, kind, initialBalance:bal, archived:false });
  const assets = [
    A(g1.id,'생활비 통장','asset',0),
    A(g1.id,'월급 통장','asset',0),
    A(g5.id,'마이너스 통장','liability',-5000000),
    A(g2.id,'공과금','asset',800000),
    A(g2.id,'경조사','asset',500000),
    A(g3.id,'대출 A','asset',600000),
    A(g3.id,'대출 B','asset',200000),
    A(g3.id,'보험','asset',150000),
    A(g4.id,'출장비 대납','receivable',0),
  ];

  const C = (name,type,bucket,color,emoji) => ({ id:uid(), name, type, bucket, color, emoji });
  const categories = [
    C('식비','expense','living','#FF3B30','🍚'),
    C('카페','expense','living','#64D2FF','☕'),
    C('출근커피','expense','living','#5E5CE6','☕'),
    C('교통','expense','living','#FFD60A','🚇'),
    C('미용','expense','living','#30D158','✂️'),
    C('이벤트','expense','event','#BF5AF2','🎁'),
    C('쇼핑','expense','living','#FF375F','🛍️'),
    C('구독','expense','living','#0A84FF','🤖'),
    C('의료','expense','living','#BF5AF2','💊'),
    C('경조사','expense','event','#AC8E68','💐'),
    C('주거/통신','expense','fixed','#FF9F0A','🏠'),
    C('관리비','expense','fixed','#FFD60A','🏢'),
    C('대출상환','expense','fixed','#A2845E','🏦'),
    C('보험료','expense','fixed','#C77D00','🛡️'),
    C('출장비','expense','passthrough','#8E8E93','🚗'),
    C('월급','income','living','#0A84FF','💰'),
    C('상여','income','living','#30D158','🎉'),
    C('정산입금','income','passthrough','#8E8E93','↩️'),
    C('기타수입','income','living','#64D2FF','✨'),
  ];

  const st = {
    groups:[g1,g2,g3,g5,g4],
    assets,
    categories,
    txns:[],
    settings:{
      monthStartDay:25,
      mainAssetId:assets[0].id,
      theme:'auto',
      fixedColor:'orange',
      sampleLoaded:true
    }
  };
  S = st;                 // 샘플 생성 시 회계월 계산에 필요
  st.txns = sampleTxns();
  return st;
}

/* 데모용 샘플 내역 — 설정에서 한 번에 삭제 가능 */
function sampleTxns(){
  const A = n => S.assets.find(x=>x.name===n).id;
  const C = n => S.categories.find(x=>x.name===n).id;
  const today = todayStr();
  const cur  = fiscalOf(today),          curR  = fiscalRange(cur.y, cur.m);
  const prev = shiftMonth(cur,-1),       prevR = fiscalRange(prev.y, prev.m);
  const elapsed = Math.max(0, daysBetween(curR.start, today));
  const span    = Math.max(1, daysBetween(prevR.start, prevR.end));
  const cd = f => toStr(addDays(parseD(curR.start),  Math.min(Math.round(f*elapsed), elapsed)));
  const pd = f => toStr(addDays(parseD(prevR.start), Math.round(f*span)));

  const yong=A('생활비 통장'), wol=A('월급 통장'), gong=A('공과금'),
        d128=A('대출 A'), d25=A('대출 B'), bo=A('보험'), chul=A('출장비 대납'),
        mtong=A('마이너스 통장');
  let seq = 0;
  const T = (type,date,amount,assetId,categoryId,memo,extra) =>
    Object.assign({ id:uid(), type, date, amount, assetId, toAssetId:null,
      categoryId, memo, bucket:'living', excludeFromTotal:false,
      createdAt: Date.now() + (seq++) }, extra||{});
  const F = { bucket:'fixed' };
  const E = { bucket:'event' };
  const P = { bucket:'passthrough', excludeFromTotal:true };

  /* 매달 반복되는 급여 · 이체 · 고정지출 */
  const cycle = D => [
    T('income',   D(0), 3000000, wol, C('월급'), '급여'),
    T('transfer', D(0),  600000, wol, null, '', { toAssetId:yong }),
    T('transfer', D(0),  300000, wol, null, '', { toAssetId:gong }),
    T('transfer', D(0),  600000, wol, null, '', { toAssetId:d128 }),
    T('transfer', D(0),  200000, wol, null, '', { toAssetId:d25 }),
    T('transfer', D(0),  150000, wol, null, '', { toAssetId:bo }),
    T('expense', D(.03), 600000, d128, C('대출상환'), '대출 원리금', F),
    T('expense', D(.03), 200000, d25,  C('대출상환'), '대출 원리금', F),
    T('expense', D(.03), 150000, bo,   C('보험료'),   '보험료 자동이체', F),
    T('expense', D(.07), 120000, gong, C('관리비'),   '관리비', F),
    T('expense', D(.12),  20000, gong, C('주거/통신'), '가스비', F),
    T('expense', D(.12),  35000, gong, C('주거/통신'), '통신비', F),
  ];

  return [
    /* ===== 지난 회계월 ===== */
    ...cycle(pd),
    T('expense', pd(.20),   9000, yong, C('식비'),   '점심'),
    T('expense', pd(.24),  14000, yong, C('식비'),   '저녁'),
    T('expense', pd(.28),   2000, yong, C('식비'),   '아침'),
    T('expense', pd(.28),  11000, yong, C('식비'),   '점심'),
    T('expense', pd(.35),   7000, yong, C('식비'),   '점심'),
    T('expense', pd(.40),   3500, yong, C('식비'),   '아침'),
    T('expense', pd(.46),   5500, yong, C('식비'),   '아침'),
    T('expense', pd(.50), 150000, mtong, C('이벤트'), '기념일 선물', E),
    T('expense', pd(.55),  28000, yong, C('출근커피'), '출근 커피'),
    T('expense', pd(.60),  38000, yong, C('카페'),   '카페'),
    T('expense', pd(.66),  85000, yong, C('교통'),   '교통비'),
    T('expense', pd(.72),  40000, yong, C('미용'),   '미용실'),
    T('expense', pd(.80),  35000, yong, C('구독'), '구독 서비스'),
    T('income',  pd(.86),  11000, yong, C('기타수입'), '중고 판매'),
    T('expense', pd(.90),  47000, yong, C('쇼핑'),   '생필품'),
    T('expense', pd(.55), 250000, chul, C('출장비'), '출장 숙박·식대', P),

    /* ===== 이번 회계월 ===== */
    ...cycle(cd),
    T('expense', cd(.20),  12800, yong, C('식비'),   '점심'),
    T('expense', cd(.30),   4500, yong, C('카페'),   '아메리카노'),
    T('expense', cd(.40),   4100, yong, C('출근커피'), '출근 커피'),
    T('expense', cd(.50),   9000, yong, C('식비'),   '저녁'),
    T('expense', cd(.60),  15000, yong, C('교통'),   '택시'),
    T('expense', cd(.70),  35000, yong, C('구독'), '구독 서비스'),
    T('expense', cd(.85),  58000, yong, C('쇼핑'),   '의류'),
    T('expense', cd(.95),  11000, yong, C('식비'),   '점심'),
    T('expense', cd(.60), 250000, mtong, C('경조사'), '결혼식 축의금', E),
    T('expense', cd(.80), 120000, mtong, C('이벤트'), '부모님 선물', E),
    T('expense', cd(.50), 180000, chul, C('출장비'), '출장 유류·통행료', P),
  ];
}

/* ---------------- 저장 ---------------- */
function load(){
  let fresh = false;
  try{
    const raw = localStorage.getItem(KEY);
    if(raw){ S = JSON.parse(raw); } else { S = seed(); fresh = true; }
  }catch(e){ S = seed(); fresh = true; }
  if(!S.settings) S.settings = {};
  if(!S.settings.monthStartDay) S.settings.monthStartDay = 25;
  if(!S.settings.mainAssetId && S.assets[0]) S.settings.mainAssetId = S.assets[0].id;

  // 부채는 음수로 저장한다. 예전 입력칸이 "시작잔액" 이라고만 되어 있어
  // 갚을 금액을 양수로 넣은 데이터가 있다. 한 번만 부호를 바로잡는다.
  if(!S.settings.liabilitySignFixed){
    let fixed = 0;
    for(const a of S.assets){
      if(a.kind === 'liability' && (a.initialBalance || 0) > 0){
        a.initialBalance = -a.initialBalance;
        fixed++;
      }
    }
    S.settings.liabilitySignFixed = true;
    if(fixed || !fresh) save();
  }

  // v19: '대출상환' 분류는 원금을 갚는 돈(빚 감소)으로 본다. 한 번만 표시하고,
  // 이후에는 분류 편집에서 사용자가 켜고 끌 수 있다. 기존 내역은 건드리지 않는다.
  if(!S.settings.principalCatsInit){
    for(const c of S.categories){
      if(c.type === 'expense' && c.name === '대출상환' && c.principal === undefined) c.principal = true;
    }
    S.settings.principalCatsInit = true;
    if(!fresh) save();
  }

  if(fresh) save();
  applyTheme();
}
function save(){ try{
  if(typeof LedgerSync!=="undefined" && !LedgerSync.canSave()){
    alert("다른 탭의 변경을 보호하기 위해 저장하지 않았습니다. 새로고침하세요.");return;
  }
  localStorage.setItem(KEY,JSON.stringify(S));
  if(typeof LedgerSync!=="undefined") LedgerSync.changed();
 }catch(e){ alert('저장 공간이 부족합니다. 설정에서 백업 후 정리해 주세요.'); } }
function applyTheme(){
  const t = S.settings.theme || 'auto';
  if(t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

/* ---------------- 날짜 ---------------- */
function pad2(n){ return n<10 ? '0'+n : ''+n; }
function toStr(d){ return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate()); }
function parseD(s){ const p = s.split('-').map(Number); return new Date(p[0], p[1]-1, p[2]); }
function addDays(d,n){ const x = new Date(d.getTime()); x.setDate(x.getDate()+n); return x; }
function todayStr(){ return toStr(new Date()); }
function lastDayOf(y,m){ return new Date(y, m+1, 0).getDate(); }
function daysBetween(a,b){ return Math.round((parseD(b)-parseD(a)) / 86400000); }

/** 날짜가 속한 회계월 라벨 {y, m(0-based)}
 *  기간이 끝나는 달의 이름을 쓴다. 시작일 25일이면 6/25~7/24 = 7월. */
function fiscalOf(dateStr){
  const sd = S.settings.monthStartDay;
  const d = parseD(dateStr);
  let y = d.getFullYear(), m = d.getMonth();
  if(sd > 1 && d.getDate() >= sd){ m++; if(m>11){ m=0; y++; } }
  return { y, m };
}
/** 회계월 {y,m} 의 실제 날짜 범위 */
function fiscalRange(y,m){
  const sd = S.settings.monthStartDay;
  if(sd <= 1) return { start:`${y}-${pad2(m+1)}-01`, end:`${y}-${pad2(m+1)}-${pad2(lastDayOf(y,m))}` };
  let py = y, pm = m-1; if(pm<0){ pm=11; py--; }
  const start = `${py}-${pad2(pm+1)}-${pad2(Math.min(sd, lastDayOf(py,pm)))}`;
  const endD = addDays(parseD(`${y}-${pad2(m+1)}-${pad2(Math.min(sd, lastDayOf(y,m)))}`), -1);
  return { start, end: toStr(endD) };
}
function fiscalYearRange(y){ return { start: fiscalRange(y,0).start, end: fiscalRange(y,11).end }; }
function shiftMonth(fm, n){
  let y = fm.y, m = fm.m + n;
  while(m>11){ m-=12; y++; } while(m<0){ m+=12; y--; }
  return { y, m };
}
function fmLabel(fm){ return `${fm.y}년 ${fm.m+1}월`; }
function rangeLabel(r){
  const a = parseD(r.start), b = parseD(r.end);
  return `${a.getMonth()+1}. ${a.getDate()}. ~ ${b.getMonth()+1}. ${b.getDate()}.`;
}
function rangeLabelY(r){
  const a = parseD(r.start), b = parseD(r.end);
  return `${a.getFullYear()}. ${a.getMonth()+1}. ${a.getDate()}. ~ ${b.getFullYear()}. ${b.getMonth()+1}. ${b.getDate()}.`;
}

/* ---------------- 조회 ---------------- */
function assetById(id){ return S.assets.find(a=>a.id===id); }
function groupById(id){ return S.groups.find(g=>g.id===id); }
function catById(id){ return S.categories.find(c=>c.id===id); }
function assetName(id){ const a = assetById(id); return a ? a.name : '(삭제됨)'; }
function catName(id){ const c = catById(id); return c ? c.name : '미분류'; }
function mainAsset(){ return assetById(S.settings.mainAssetId) || S.assets[0]; }
function assetsOfGroup(gid){ return S.assets.filter(a=>a.groupId===gid && !a.archived); }
function liveAssets(){ return S.assets.filter(a=>!a.archived); }

function cmpAsc(a,b){
  if(a.date !== b.date) return a.date < b.date ? -1 : 1;
  return (a.createdAt||0) - (b.createdAt||0);
}
function cmpDesc(a,b){ return -cmpAsc(a,b); }

/** 특정 자산 기준 증감액 */
function delta(t, assetId){
  if(t.type === 'transfer'){
    if(t.assetId === assetId) return -t.amount;
    if(t.toAssetId === assetId) return t.amount;
    return 0;
  }
  if(t.assetId !== assetId) return 0;
  return t.type === 'income' ? t.amount : -t.amount;
}
function txnsOfAsset(id){
  return S.txns.filter(t => t.assetId === id || t.toAssetId === id);
}
function balanceOf(id){
  const a = assetById(id); if(!a) return 0;
  let b = a.initialBalance || 0;
  for(const t of S.txns) b += delta(t, id);
  return b;
}
/** 자산 상세용 누적잔액 맵 */
function runningMap(id){
  const a = assetById(id);
  const list = txnsOfAsset(id).sort(cmpAsc);
  let b = a ? (a.initialBalance||0) : 0;
  const m = {};
  for(const t of list){ b += delta(t, id); m[t.id] = b; }
  return m;
}
/** 기간 집계 */
function periodStats(assetId, start, end){
  const list = txnsOfAsset(assetId).sort(cmpAsc);
  const a = assetById(assetId);
  let endBal = a ? (a.initialBalance||0) : 0, inn = 0, out = 0;
  for(const t of list){
    if(t.date > end) break;
    const d = delta(t, assetId);
    endBal += d;
    if(t.date >= start){ if(d > 0) inn += d; else out += -d; }
  }
  return { inn, out, net: inn-out, endBal };
}
function inRange(dateStr, r){ return dateStr >= r.start && dateStr <= r.end; }

/** 통계에서 이 내역을 어느 날짜로 칠지.
 *  월말에 미리 들어온 다음 달 월급은 '다음 달 수입'을 켜면 다음 회계월 첫날로 친다.
 *  잔액 계산에는 영향이 없다 (실제 날짜 그대로). */
function statDate(t){
  if(t.type === 'income' && t.nextMonth){
    const n = shiftMonth(fiscalOf(t.date), 1);
    return fiscalRange(n.y, n.m).start;
  }
  return t.date;
}

/** 이 지출 중 빚을 줄인 금액 (원금). 운영비에서 빠진다.
 *  분류가 '원금 상환'이면 전액, 아니면 내역에 적은 원금만. */
function principalOf(t){
  if(t.type !== 'expense' || t.excludeFromTotal) return 0;
  const c = catById(t.categoryId);
  if(c && c.principal) return t.amount;
  return Math.max(0, Math.min(t.amount, Number(t.principal) || 0));
}

/** 전체 기간 요약 (홈/통계) */
function summary(r, assetId){
  let income = 0, living = 0, fixed = 0, event = 0, pending = 0, transfer = 0, principal = 0;
  for(const t of S.txns){
    if(!inRange(statDate(t), r)) continue;
    if(assetId && t.assetId !== assetId && t.toAssetId !== assetId) continue;
    if(t.type === 'transfer'){ if(!assetId || t.toAssetId === assetId) transfer += t.amount; continue; }
    if(t.excludeFromTotal){ if(t.type==='expense') pending += t.amount; continue; }
    if(t.type === 'income'){ income += t.amount; continue; }
    if(t.bucket !== 'passthrough') principal += principalOf(t);
    if(t.bucket === 'fixed') fixed += t.amount;
    else if(t.bucket === 'event') event += t.amount;
    else if(t.bucket === 'passthrough') pending += t.amount;
    else living += t.amount;
  }
  const expense = living + fixed + event;
  const opex = expense - principal;              // 운영비: 사라진 돈
  return { income, living, fixed, event, pending, transfer, expense,
           principal, opex, cashflow: income - opex };  // 순현금흐름 = 수입 − 운영비
}

/** 특정 날짜가 끝났을 때의 잔액 */
function balanceAt(id, dateStr){
  const a = assetById(id); if(!a) return 0;
  let b = a.initialBalance || 0;
  for(const t of S.txns) if(t.date <= dateStr) b += delta(t, id);
  return b;
}

/** 마통: 종류가 '부채'인 계좌 중 카드가 아닌 것.
 *  카드는 다음 달 마통·생활비로 갚는 돈이라 재고로 보지 않는다. */
function isMtong(a){ return a.kind === 'liability' && !/카드/.test(a.name); }

/** 재고: 형태만 바뀌어 남아 있는 돈.
 *  mtong      마통 잔액 (갚을 돈, 양수)
 *  mtongChange 이번 달 마통이 늘어난 금액 (+면 더 빌려 씀)
 *  cash       목적 통장 등 자산 잔액,  recv  받을 돈(대납)
 *  대출 원금 잔액은 관리하지 않고, 갚은 원금은 summary().principal 로 본다. */
function stockOf(r){
  const today = todayStr();
  const end = r.end < today ? r.end : today;
  const before = toStr(addDays(parseD(r.start), -1));
  let cash = 0, mtong = 0, mtongBefore = 0, recv = 0;
  const mtongs = [], cashes = [], recvs = [];
  for(const a of liveAssets()){
    const b = balanceAt(a.id, end);
    if(isMtong(a)){ mtong += b; mtongBefore += balanceAt(a.id, before); mtongs.push({a, b}); }
    else if(a.kind === 'receivable'){ recv += b; if(b) recvs.push({a, b}); }
    else if(a.kind !== 'liability'){ cash += b; cashes.push({a, b}); }
  }
  // 부채는 음수로 저장된다. 갚을 돈을 양수로 돌려준다.
  return { cash, mtong: -mtong, mtongChange: mtongBefore - mtong, recv, mtongs, cashes, recvs };
}

/** 회계월 시작 후 dayIdx일까지만 잘라서 본 '남은 여유'.
 *  이번 달은 아직 진행 중이라, 저번 달도 같은 일차까지만 잘라야 공평하게 비교된다. */
function slackUpTo(fm, dayIdx){
  const r = fiscalRange(fm.y, fm.m);
  let cut = toStr(addDays(parseD(r.start), dayIdx));
  if(cut > r.end) cut = r.end;
  const sm = summary({ start: r.start, end: cut });
  return { slack: sm.income - sm.fixed - sm.living - sm.event, cut, sm };
}
function monthHasTxn(fm){
  const r = fiscalRange(fm.y, fm.m);
  return S.txns.some(t => inRange(statDate(t), r));
}

/** 특정 구분의 내역 (홈·통계에서 눌렀을 때 보여줄 목록).
 *  bucket 에 'income' 을 주면 수입 내역을 돌려준다. */
function txnsOfBucket(r, bucket){
  return S.txns.filter(t=>{
    if(!inRange(statDate(t), r)) return false;
    if(bucket === 'income') return t.type === 'income' && !t.excludeFromTotal;
    if(t.type !== 'expense') return false;
    if(bucket === 'passthrough') return t.excludeFromTotal || t.bucket === 'passthrough';
    return !t.excludeFromTotal && t.bucket === bucket;
  }).sort(cmpDesc);
}
/* ---------------- 알림 캡처에서 금액·내용 뽑기 ----------------
   카드 승인 문자나 은행 알림을 OCR 한 결과에서 결제액과 가맹점을 찾는다.
   "누적 828,130원" 처럼 결제액보다 큰 숫자가 함께 오므로
   가장 큰 금액을 고르면 안 된다. 키워드로 걸러야 한다. */
const OCR_SKIP    = /누적|잔액|한도|총액|합계|가용|포인트/;
const OCR_APPROVE = /승인|결제|출금|사용|지불|이체/;
const OCR_NOISE   = /^\s*$|분 전|시간 전|^\d{1,2}:\d{2}|월 \d+일|LTE|5G|와이파이|실시간|알림|센터/;

function parseNotification(raw){
  const lines = String(raw || '').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  let amount = null, at = -1;

  // 승인·결제 줄부터 세 줄 안을 먼저 뒤지고, 못 찾으면 전체를 훑는다
  const hit = lines.findIndex(l => OCR_APPROVE.test(l));
  const order = [];
  if(hit >= 0) for(let i=hit; i<Math.min(hit+3, lines.length); i++) order.push(i);
  lines.forEach((_,i)=>{ if(order.indexOf(i) < 0) order.push(i); });

  for(const i of order){
    if(OCR_SKIP.test(lines[i])) continue;
    const m = lines[i].match(/([\d][\d,]{2,})\s*원/);
    if(m){ amount = Number(m[1].replace(/,/g,'')); at = i; break; }
  }

  // 가맹점은 금액 줄 다음부터 누적·잔액 줄 직전까지의 한글 줄
  let memo = null;
  for(let i=at+1; i<lines.length; i++){
    if(OCR_SKIP.test(lines[i])) continue;   // 잔액 줄이 가맹점보다 먼저 올 수 있다
    if(OCR_NOISE.test(lines[i])) continue;
    const clean = lines[i].replace(/[^가-힣A-Za-z0-9 ()]/g,'').trim();
    if(clean.length >= 2 && /[가-힣A-Za-z]/.test(clean) && !/원$/.test(clean)){ memo = clean; break; }
  }
  return { amount, memo };
}

/* ---------------- 거래 목록 캡처에서 여러 건 뽑기 ----------------
   카드·계좌 내역 화면은 이런 구조다.

     8.17   마켓컬리        -35,300원      ← 거래 (날짜는 첫 줄에만)
            21:44           236,645원      ← 시각 + 잔액
            세븐일레븐잠실역신  -1,100원      ← 날짜 없음, 위 날짜를 물려받음

   부호가 붙은 줄만 거래로 보고, 시각으로 시작하는 줄(잔액)은 버린다.
   날짜는 한 번 나오면 다음 날짜가 나올 때까지 이어진다. */
const ROW_RE  = /^(?:(\d{3,4})\s*[_\-\s]*)?(.*?)([+\-][^\d]{0,2}[\d,]{2,})\s*원\s*$/;
const TIME_RE = /^\s*[\d거]{1,2}\s*[:：]\s*\d{2}/;

function parseNotificationList(raw){
  const today = todayStr();
  const ty = Number(today.slice(0,4));
  const lines = String(raw || '').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const out = [];
  let curDate = null;

  for(const line of lines){
    if(TIME_RE.test(line)) continue;              // 잔액 줄
    const m = line.match(ROW_RE);
    if(!m) continue;
    const dtok = m[1], rawName = m[2], rawAmt = m[3];

    if(dtok){                                      // 817 → 8/17,  1225 → 12/25
      const t = dtok.length === 3 ? '0' + dtok : dtok;
      const mo = Number(t.slice(0,2)), da = Number(t.slice(2));
      if(mo >= 1 && mo <= 12 && da >= 1 && da <= 31){
        const cand = ty + '-' + pad2(mo) + '-' + pad2(da);
        curDate = cand > today ? (ty-1) + '-' + pad2(mo) + '-' + pad2(da) : cand;
      }
    }

    const amount = Number(rawAmt.replace(/[^\d]/g,''));
    const memo = rawName.replace(/[_|]/g,' ').replace(/\s+/g,' ').trim();
    if(!amount || memo.length < 2) continue;

    out.push({
      date: curDate || today,
      memo: memo,
      amount: amount,
      type: rawAmt.trim()[0] === '+' ? 'income' : 'expense',
      on: true
    });
  }
  return out;
}

/* ---------------- 빠른 태그 · 큰 지출 (v22) ----------------
   둘 다 새 필드다. 내역의 tags, 설정의 quickTags / bigSpend 가 없으면
   기본값으로 읽기만 하고, 기존 데이터는 다시 쓰지 않는다. */
const DEFAULT_TAGS = ['혼자','가족','회사','친구'];
function quickTags(){
  const t = S.settings.quickTags;
  return Array.isArray(t) && t.length ? t : DEFAULT_TAGS;
}
function bigLimit(){ return Number(S.settings.bigSpend) || 30000; }
/** 큰 지출: 생활·이벤트 지출 중 기준 금액 이상. 고정지출과 대납은 뺀다. */
function isBigSpend(t){
  return t.type === 'expense' && !t.excludeFromTotal
      && (t.bucket === 'living' || t.bucket === 'event')
      && t.amount >= bigLimit();
}
/** 기간 r 의 큰 지출. cut 을 주면 그 날짜까지만 (저번 달 같은 일차 비교용) */
function bigSpends(r, cut){
  return S.txns.filter(t => isBigSpend(t) && inRange(statDate(t), r)
                         && (!cut || statDate(t) <= cut)).sort(cmpDesc);
}
function tagText(t){ return (t.tags || []).map(x => '#' + x).join(' '); }

function listTitle(bucket){ return bucket === 'income' ? '수입' : BUCKET_NAME[bucket]; }
function listClass(bucket){ return bucket === 'income' ? 'c-income' : bucketClass(bucket); }

/* ---------------- 포맷 ---------------- */
function fmt(n){
  const neg = n < 0;
  const s = Math.abs(Math.round(n)).toLocaleString('ko-KR');
  return (neg ? '-' : '') + s;
}
function won(n){ return fmt(n) + '원'; }
function compact(n){
  const v = Math.abs(n);
  if(v >= 100000000) return (n<0?'-':'') + (v/100000000).toFixed(v%100000000?1:0).replace(/\.0$/,'') + '억';
  if(v >= 10000) return (n<0?'-':'') + Math.round(v/10000).toLocaleString('ko-KR') + '만';
  return fmt(n);
}
function esc(s){
  return String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function pct(a,b){ return b > 0 ? Math.round(a/b*100) : 0; }

/* ---------------- AI 분석용 텍스트 ---------------- */
/** 한 회계월의 지출을 분류별로 묶는다 */
function catAgg(r, bucket){
  const map = {}; let total = 0;
  for(const t of S.txns){
    if(t.type !== 'expense' || t.excludeFromTotal) continue;
    if(!inRange(statDate(t), r)) continue;
    if(t.bucket !== bucket) continue;
    (map[t.categoryId] = map[t.categoryId] || { amt:0, items:[] });
    map[t.categoryId].amt += t.amount;
    map[t.categoryId].items.push(t);
    total += t.amount;
  }
  return { map, total, keys: Object.keys(map).sort((a,b)=>map[b].amt-map[a].amt) };
}

/** 붙여넣기만 하면 되는 한 달치 분석 요청문 */
function analysisText(fm){
  const r  = fiscalRange(fm.y, fm.m);
  const pv = shiftMonth(fm, -1), pvR = fiscalRange(pv.y, pv.m);
  const sm = summary(r), smPv = summary(pvR);
  const L = [];
  // 한글·한자는 고정폭 글꼴에서 2칸을 차지하므로 표시 폭으로 정렬한다
  const dw = s => {
    let w = 0;
    for(const ch of String(s))
      w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/.test(ch) ? 2 : 1;
    return w;
  };
  const pad = (s,n) => String(s) + ' '.repeat(Math.max(0, n - dw(s)));

  L.push(`아래는 내 ${fmLabel(fm)} 가계부 기록이야.`);
  L.push(`고정지출(대출·보험·공과금 등)은 이미 정해진 돈이라 이번 달에는 바꿀 수 없어.`);
  L.push(`내가 조절할 수 있는 건 생활지출이니까 생활지출 위주로 분석해줘.`);
  L.push(`줄일 여지가 있는 항목과, 지난달 대비 달라진 점을 짚어주면 좋겠어.`);
  L.push('');
  L.push(`■ 기간: ${fmLabel(fm)} (${r.start} ~ ${r.end})`);
  L.push('');

  L.push('■ 요약');
  L.push(`  수입             ${fmt(sm.income)}원`);
  L.push(`  고정지출         ${fmt(sm.fixed)}원   ※ 대출·보험 등. 이번 달에 바꿀 수 없음`);
  L.push(`  생활지출         ${fmt(sm.living)}원   ※ 식비·교통 등 일상 소비`);
  L.push(`  이벤트지출       ${fmt(sm.event)}원   ※ 경조사·선물 등 일회성 지출`);
  if(sm.pending) L.push(`  대납(정산예정)   ${fmt(sm.pending)}원   ※ 내 지출 아님. 나중에 돌려받는 돈`);
  L.push(`  쓸 수 있었던 돈  ${fmt(sm.income - sm.fixed)}원   (수입 − 고정지출)`);
  L.push(`  남은 여유        ${fmt(sm.income - sm.fixed - sm.living - sm.event)}원`);

  const today = todayStr();
  const endD  = today < r.end ? today : r.end;
  const days  = Math.max(1, daysBetween(r.start, endD) + 1);
  L.push(`  일 평균 생활지출 ${fmt(Math.round(sm.living/days))}원   (${days}일 경과 기준)`);

  const dp = smPv.living > 0 ? Math.round((sm.living - smPv.living)/smPv.living*100) : null;
  L.push(`  전월 생활지출    ${fmt(smPv.living)}원${dp===null ? '' : `   (${dp>0?'+':''}${dp}%)`}`);
  const bg = bigSpends(r), bgPv = bigSpends(pvR);
  L.push(`  ${compact(bigLimit())}원 이상 지출  ${bg.length}건 ${fmt(bg.reduce((s,t)=>s+t.amount,0))}원   (전월 ${bgPv.length}건 ${fmt(bgPv.reduce((s,t)=>s+t.amount,0))}원, 생활·이벤트)`);
  L.push('');

  const st = stockOf(r);
  L.push('■ 세 지표 (공장의 현금창출률·운영비·재고에 빗댄 것)');
  L.push(`  순현금흐름       ${fmt(sm.cashflow)}원   (수입 − 운영비. 전월 ${fmt(smPv.cashflow)}원)`);
  L.push(`  운영비           ${fmt(sm.opex)}원   ※ 사라진 돈. 지출 합계에서 원금 상환 제외`);
  L.push(`  갚은 원금        ${fmt(sm.principal)}원   ※ 지출로 나갔지만 빚이 줄어든 돈`);
  L.push(`  마통 잔액        ${fmt(st.mtong)}원   (재고. 이번 달 ${st.mtongChange>=0?'+':''}${fmt(st.mtongChange)}원, +면 더 빌려 씀)`);
  L.push(`  ※ 디딤돌 원금·대출상환(신용대출 일부 상환)은 갚은 원금, 대출 이자는 운영비`);
  const nm = S.txns.filter(t => t.type==='income' && t.nextMonth && inRange(statDate(t), r));
  if(nm.length) L.push(`  ※ 지난달 말에 미리 들어온 ${fmt(nm.reduce((s,t)=>s+t.amount,0))}원을 이번 달 수입으로 셈`);
  L.push('');

  const cur = catAgg(r, 'living'), prev = catAgg(pvR, 'living');
  L.push('■ 생활지출 분류별 (괄호는 지난달)');
  if(!cur.keys.length) L.push('  (없음)');
  for(const k of cur.keys){
    const p = prev.map[k] ? prev.map[k].amt : 0;
    L.push(`  ${pad(catName(k),10)} ${pad(fmt(cur.map[k].amt)+'원', 12)} ${pad(pct(cur.map[k].amt, cur.total)+'%', 5)} (지난달 ${fmt(p)}원)`);
  }
  L.push(`  ${pad('합계',10)} ${fmt(cur.total)}원`);
  L.push('');

  const ev = catAgg(r, 'event');
  L.push('■ 이벤트지출 분류별 (일회성)');
  if(!ev.keys.length) L.push('  (없음)');
  for(const k of ev.keys) L.push(`  ${pad(catName(k),10)} ${fmt(ev.map[k].amt)}원`);
  if(ev.keys.length) L.push(`  ${pad('합계',10)} ${fmt(ev.total)}원`);
  L.push('');

  const fx = catAgg(r, 'fixed');
  L.push('■ 고정지출 분류별 (참고용, 조절 불가)');
  if(!fx.keys.length) L.push('  (없음)');
  for(const k of fx.keys) L.push(`  ${pad(catName(k),10)} ${fmt(fx.map[k].amt)}원`);
  if(fx.keys.length) L.push(`  ${pad('합계',10)} ${fmt(fx.total)}원`);
  L.push('');

  L.push('■ 생활지출 상세 내역');
  const items = [];
  for(const k of cur.keys) items.push(...cur.map[k].items);
  items.sort(cmpAsc);
  if(!items.length) L.push('  (없음)');
  for(const t of items){
    const memo = [t.memo, tagText(t)].filter(Boolean).join(' ') || '-';
    L.push(`  ${t.date}  ${pad(catName(t.categoryId),8)} ${pad(memo,18)} ${fmt(t.amount)}원`);
  }
  L.push('');

  // 태그별 생활지출 — 누구와 쓸 때 새는지
  const byTag = {};
  for(const t of items) for(const tg of (t.tags || [])) byTag[tg] = (byTag[tg] || 0) + t.amount;
  const tagKeys = Object.keys(byTag).sort((a,b)=>byTag[b]-byTag[a]);
  if(tagKeys.length){
    L.push('■ 태그별 생활지출 (누구와·어디서)');
    for(const k of tagKeys) L.push(`  ${pad('#'+k,10)} ${fmt(byTag[k])}원`);
    L.push('');
  }

  L.push('■ 현재 자산 잔액');
  for(const g of S.groups){
    const list = assetsOfGroup(g.id);
    if(!list.length) continue;
    for(const a of list){
      const kind = a.kind === 'liability' ? ' [부채]' : a.kind === 'receivable' ? ' [받을돈]' : '';
      L.push(`  ${pad(a.name,14)} ${fmt(balanceOf(a.id))}원${kind}`);
    }
  }

  return L.join('\n');
}
function fixedColorVar(){ return S.settings.fixedColor === 'red' ? 'var(--living)' : 'var(--fixed)'; }
function fixedClass(){ return S.settings.fixedColor === 'red' ? 'c-living' : 'c-fixed'; }

/* ---------------- 자산 종류별 표시 ----------------
   내부 저장은 항상 부호가 있는 값이다.
     자산   잔액 그대로 (음수면 마이너스)
     부채   음수로 저장 (-2천만 = 2천만을 갚아야 함)
     미수금 음수로 저장 (-80만 = 80만을 받아야 함)
   화면에는 부채·미수금을 절대값 + 색으로 보여준다.
   부채를 "-20,615,693원" 처럼 빨간 마이너스로 두면 이중 부정이라 읽기 나쁘다. */
function balanceText(a, b, compactMode){
  // 부채만 절대값 + 빨강으로 보여준다 ("-2천만" 을 빨갛게 쓰면 이중 부정이라 읽기 나쁨).
  // 미수금(대납)은 부호 그대로 — 대신 낸 1,000원이 -1,000원으로 보여야 직관적이다.
  const v = a.kind === 'liability' ? Math.abs(b) : b;
  return compactMode ? compact(v) : won(v);
}
function balanceClass(a, b){
  if(a.kind === 'liability')  return b === 0 ? '' : 'c-living';
  if(a.kind === 'receivable') return 'c-muted';
  return b < 0 ? 'c-living' : (b > 0 ? 'c-income' : '');
}
