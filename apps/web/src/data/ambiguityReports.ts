import {createRuntimeAmbiguityReport, type Arrival} from '@hkbus/core';
import {runningVersion, shortVersion} from '../version.js';

const sentThisPage = new Set<string>();
const MAX_PAGE_SIGNATURES = 512;

/** Best-effort, same-origin report of a real upcoming departure left unresolved at runtime. */
export function reportRuntimeAmbiguity(arrival:Arrival):void {
  if ((arrival.state!=='live' && arrival.state!=='scheduled') ||
      !arrival.etaIso || !Number.isFinite(Date.parse(arrival.etaIso))) return;
  const report = createRuntimeAmbiguityReport(
    arrival,
    shortVersion(runningVersion()),
    __ROUTES_TAG__,
  );
  if (!report) return;

  // Stop boards poll repeatedly. Send a signature once per page session; the Worker also
  // performs persistent signature/hour deduplication across tabs and riders.
  const key = JSON.stringify(report);
  if (sentThisPage.has(key)) return;
  if (sentThisPage.size>=MAX_PAGE_SIGNATURES) {
    const oldest = sentThisPage.values().next().value;
    if (oldest!==undefined) sentThisPage.delete(oldest);
  }
  sentThisPage.add(key);

  try {
    void fetch('/api/ambiguity-report',{
      method:'POST',
      credentials:'omit',
      cache:'no-store',
      referrerPolicy:'no-referrer',
      keepalive:true,
      headers:{accept:'application/json','content-type':'application/json'},
      body:JSON.stringify(report),
    }).catch(()=>undefined);
  } catch {
    // Reporting is nonessential: offline, restricted, or old browser environments stay usable.
  }
}
