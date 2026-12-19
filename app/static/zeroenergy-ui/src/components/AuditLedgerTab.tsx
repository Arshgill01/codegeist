import {useEffect,useState} from 'react';
import type {
  AuditEventRecord,
  LedgerVerificationResult,
} from '../../../../src/domain/zeroenergy/types';
import type {SiteViewPayload} from '../../../../src/handlers/resolverContract';
import { callResolver } from '../bridge';
import {
  GENESIS_HASH,
  canonicalJsonBrowser,
  human,prose,plural,utc,
  sha256HexBrowser,
} from '../utils/cryptoAndFormat';

function downloadClientFile(filename: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface VerifyAuditChainOptions {
  expectedHeadHash?: string;
  expectedEventCount?: number;
  backendVerification?: LedgerVerificationResult;
}

/**
 * Strict client-side Web Crypto SHA-256 chain verifier matching backend verifyAuditChain & computeAuditEventHash:
 * - Never re-sorts events: enforces exact monotonic sequence 1..N in returned order.
 * - Never falls back to a reduced envelope: hashes exact canonicalJsonBrowser(event.body) for non-redacted blocks.
 * - For `event.redacted === true` blocks, still verifies sequence/site/previousHash chain links and relies on
 *   `backendVerification` instead of triggering a false client tamper failure on masked fields.
 * - Requires events.length > 0, checks head hash against expectedHeadHash and backendVerification.headEventHash,
 *   and combines with backendVerification.valid / backendVerification.failures so backend failures are never masked.
 */
export async function verifyAuditChainWithWebCrypto(
  events: AuditEventRecord[],
  options?: VerifyAuditChainOptions,
): Promise<{
  result: LedgerVerificationResult;
  perSequenceValid: Record<number, boolean>;
  redactedSequences: number[];
}> {
  const failures: Array<{ sequence: number; reason: string }> = [];
  const perSequenceValid: Record<number, boolean> = {};
  const redactedSequences: number[] = [];

  if (events.length === 0) {
    failures.push({
      sequence: 0,
      reason: 'Audit ledger contains 0 events — cannot confirm valid hash chain.',
    });
  }

  let expectedPrev = GENESIS_HASH;
  const firstSiteId = events[0]?.body?.siteId;

  for (let i = 0; i < events.length; i += 1) {
    const rec = events[i];
    const expectedSeq = i + 1;

    if (!rec || typeof rec !== 'object' || !rec.body || typeof rec.body !== 'object') {
      failures.push({
        sequence: expectedSeq,
        reason: `Malformed audit record at position ${expectedSeq}.`,
      });
      perSequenceValid[expectedSeq] = false;
      expectedPrev = '';
      continue;
    }

    const reportedSeq = typeof rec.sequence === 'number' ? rec.sequence : expectedSeq;
    let rowValid = true;

    if (rec.sequence !== expectedSeq) {
      failures.push({
        sequence: reportedSeq,
        reason: `Non-monotonic sequence at position ${expectedSeq}: envelope sequence is ${rec.sequence}.`,
      });
      rowValid = false;
    }

    if (rec.body.sequence !== expectedSeq) {
      failures.push({
        sequence: reportedSeq,
        reason: `Body sequence mismatch at position ${expectedSeq}: body.sequence is ${rec.body.sequence}.`,
      });
      rowValid = false;
    }

    if (firstSiteId !== undefined && rec.body.siteId !== firstSiteId) {
      failures.push({
        sequence: reportedSeq,
        reason: `Cross-site event mismatch at sequence ${reportedSeq}: expected ${firstSiteId}, got ${rec.body.siteId}.`,
      });
      rowValid = false;
    }

    if (rec.previousHash !== rec.body.previousHash) {
      failures.push({
        sequence: reportedSeq,
        reason: `Envelope/body previousHash mismatch at block #${reportedSeq}.`,
      });
      rowValid = false;
    }

    if (rec.body.previousHash !== expectedPrev) {
      failures.push({
        sequence: reportedSeq,
        reason: `Broken previousHash link at block #${reportedSeq}.`,
      });
      rowValid = false;
    }

    if (rec.redacted === true) {
      redactedSequences.push(reportedSeq);
      if (!rec.eventHash || typeof rec.eventHash !== 'string') {
        failures.push({
          sequence: reportedSeq,
          reason: `Missing eventHash on redacted block #${reportedSeq}.`,
        });
        rowValid = false;
      }
    } else {
      let recomputedHash = '';
      try {
        recomputedHash = await sha256HexBrowser(canonicalJsonBrowser(rec.body));
      } catch (err) {
        failures.push({
          sequence: reportedSeq,
          reason: `Canonical JSON SHA-256 computation failed on block #${reportedSeq}: ${err instanceof Error ? err.message : String(err)}`,
        });
        rowValid = false;
      }

      if (recomputedHash && recomputedHash !== rec.eventHash) {
        failures.push({
          sequence: reportedSeq,
          reason: `SHA-256 digest mismatch on block #${reportedSeq} (stored ${rec.eventHash.slice(0, 12)}… != recomputed ${recomputedHash.slice(0, 12)}…).`,
        });
        rowValid = false;
      }
    }

    perSequenceValid[reportedSeq] = (perSequenceValid[reportedSeq] ?? true) && rowValid;
    if (reportedSeq !== expectedSeq) {
      perSequenceValid[expectedSeq] = false;
    }
    expectedPrev = rec.eventHash;
  }

  const computedHeadHash = events.length > 0 ? events[events.length - 1].eventHash : GENESIS_HASH;
  const tailSeq = events.length > 0 ? events[events.length - 1].sequence : 0;

  if (
    options?.expectedEventCount !== undefined &&
    events.length !== options.expectedEventCount
  ) {
    failures.push({
      sequence: tailSeq,
      reason: `Incomplete ledger: expected ${options.expectedEventCount} event(s), received ${events.length}.`,
    });
    if (tailSeq > 0) perSequenceValid[tailSeq] = false;
  }

  if (options?.expectedHeadHash && computedHeadHash !== options.expectedHeadHash) {
    failures.push({
      sequence: tailSeq,
      reason: `Head hash mismatch against facility head: expected ${options.expectedHeadHash.slice(0, 12)}…, got ${computedHeadHash.slice(0, 12)}….`,
    });
    if (tailSeq > 0) perSequenceValid[tailSeq] = false;
  }

  if (options?.backendVerification) {
    const backend = options.backendVerification;
    if (events.length === 0 || events[events.length - 1].eventHash !== backend.headEventHash) {
      failures.push({
        sequence: tailSeq,
        reason: `Head hash mismatch against backend verification head: expected ${backend.headEventHash.slice(0, 12)}…, got ${computedHeadHash.slice(0, 12)}….`,
      });
      if (tailSeq > 0) perSequenceValid[tailSeq] = false;
    }

    if (!backend.valid || backend.failures.length > 0) {
      for (const bf of backend.failures) {
        const duplicate = failures.some(
          (f) => f.sequence === bf.sequence && f.reason === bf.reason,
        );
        if (!duplicate) {
          failures.push({
            sequence: bf.sequence,
            reason: `Backend verification failure: ${bf.reason}`,
          });
        }
        perSequenceValid[bf.sequence] = false;
      }
      if (backend.failures.length === 0) {
        failures.push({
          sequence: tailSeq,
          reason: 'Backend audit ledger verification reported invalid chain.',
        });
        if (tailSeq > 0) perSequenceValid[tailSeq] = false;
      }
    }
  }

  return {
    result: {
      valid: events.length > 0 && failures.length === 0,
      checkedCount: events.length,
      headEventHash: computedHeadHash,
      genesisHash: GENESIS_HASH,
      failures,
    },
    perSequenceValid,
    redactedSequences,
  };
}

type Ledger={key:string;status:string;events:AuditEventRecord[];errors?:string[]};
const pending=new Map<string,Promise<Ledger>>();
export function useLedger(site:SiteViewPayload) {
 const {snapshot:{siteId},headEventHash,eventCount}=site;
 const key=siteId+':'+headEventHash+':'+eventCount;
 const [ledger,set]=useState<Ledger>();
 useEffect(()=>{
  let current=true;
  async function load():Promise<Ledger>{
   const r=await callResolver('getAuditLedger',{siteId},{silent:true});
   if(!r.ok||r.data.siteId!==siteId||!r.data.verification||!r.data.events.length)return {key,status:'Unavailable',events:[]};
   const {events,verification}=r.data;
   if(events.some(e=>e.body?.siteId!==siteId))return {key,status:'Mismatch · site',events:[]};
   const {result,redactedSequences}=await verifyAuditChainWithWebCrypto(events,{expectedHeadHash:headEventHash,expectedEventCount:eventCount,backendVerification:verification});
   const status=!result.valid?'Mismatch · #'+result.failures[0]?.sequence:verification.checkedCount!==events.length?'Incomplete':redactedSequences.length?'Partial · '+redactedSequences.length+' restricted':'Verified in browser';
   return {key,status,events,errors:result.failures.map(f=>f.reason)};
  }
  if(!pending.has(key))pending.set(key,load().finally(()=>pending.delete(key)));
  void pending.get(key)!.then(value=>{if(current)set(value)}).catch(()=>{if(current)set({key,status:'Unavailable',events:[]})});
  return ()=>{current=false};
 },[key,siteId,headEventHash,eventCount]);
 return ledger?.key===key?ledger:{key,status:'Checking',events:[]};
}
export function AuditLedgerTab({ledger,replay}:{ledger:Ledger;replay:(n:number)=>void}){
 const [summary,setSummary]=useState('');
 const head=ledger.events.at(-1);
 useEffect(()=>{
  let current=true;
  setSummary('');
  if(!head)return;
  const siteId=head.body.siteId;
  void callResolver('inspectAuditForensics',{siteId,maxEvents:10},{silent:true}).then(r=>{
   if(!current)return;
   if(!r.ok)setSummary('Unavailable · '+prose(r.message));
   else if(r.data.siteId!==siteId||r.data.headEventHash!==head.eventHash)setSummary('Ledger changed. Refresh to inspect this revision.');
   else setSummary(prose(r.data.summary));
  });
  return ()=>{current=false};
 },[head]);
 return <div className="audit"><div className="ze-row-wrap"><b>SHA-256 · {ledger.status}</b><span>{plural(ledger.events.filter(e=>!e.redacted).length,'body','bodies')} checked</span>
 <button disabled={!ledger.events.length} onClick={()=>downloadClientFile('zeroenergy-ledger.json','application/json',JSON.stringify(ledger.events,null,2))}>Export ledger</button></div>
 {head&&<p role="status">Audit forensics · {summary||'Checking…'}</p>}
 {ledger.errors?.map((msg,i)=><p key={i} className="hazard">{msg}</p>)}
 {ledger.events.map(e=><div className="ruled" key={e.sequence}><button onClick={()=>replay(e.sequence)}>#{e.sequence} · {e.redacted?'Restricted':human(e.body.eventType)}</button> {utc(e.body.timestamp)} {!e.redacted&&prose(e.body.summary)}
 <details><summary>Block digests</summary><code>{e.eventHash}<br/>{e.previousHash}</code></details></div>)}</div>
}
