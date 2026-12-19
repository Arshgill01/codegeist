import { buildHall4Fixture,buildProcess200Fixture } from '../../../../src/domain/zeroenergy/fixtures';
import {buildMicrogrid500Fixture} from '../../../../src/domain/zeroenergy/microgridFixture';
import {computeAllDeviceLocks} from '../../../../src/domain/zeroenergy/lockbox';
import {evaluateReachability} from '../../../../src/domain/zeroenergy/reachability';
import {SchematicCanvas} from './SchematicCanvas';
import {Mark} from './icons';
import React, { useEffect, useState, useMemo } from 'react';
import type { PresetId } from '../../../../src/domain/zeroenergy/types';
import type {
  CompatibleProjectInfo,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  emitBridgeAlert,
  inForgeIframe,
  makeCommandId,
} from '../bridge';

export interface OnboardingCardProps {
  compatibleProjects: CompatibleProjectInfo[];
  filteredProjectNotes: string[];
  defaultProjectKey?: string;
  onSiteReady: (site: SiteViewPayload, openMode?: 1 | 2) => void;
  onCancel?: () => void;
}

type BlueprintChoice = PresetId | 'custom-blank';

let lastCustomSiteMs = 0;

export function formatSkippedProjectNote(note: string): string {
  const trimmed = note.trim();
  const prefixMatch = trimmed.match(/^([^:]+):\s*skipped\s*[—-]\s*(.*)$/i);
  if (prefixMatch) {
    const projectLabel = prefixMatch[1].trim();
    const rawReason = prefixMatch[2].trim();
    if (/metadata check failed|\/rest\/api\/|createmeta/i.test(rawReason)) {
      if (/\b404\b|not found/i.test(rawReason)) {
        return `${projectLabel}: skipped — issue creation schema unavailable for this project.`;
      }
      if (/\b403\b|forbidden/i.test(rawReason)) {
        return `${projectLabel}: skipped — insufficient Jira permission to inspect issue creation schema.`;
      }
      if (/\b401\b|unauthorized/i.test(rawReason)) {
        return `${projectLabel}: skipped — authorization required to inspect project schema.`;
      }
      return `${projectLabel}: skipped — project issue creation metadata unavailable.`;
    }
  }

  return trimmed
    .replace(/Jira API\s+(?:GET|POST|PUT|DELETE)\s+\/rest\/[^\s)]+(?:\s+failed)?(?:\s*\([^)]*\))?/gi, 'project metadata unavailable')
    .replace(/(?:GET|POST|PUT|DELETE)\s+\/rest\/[^\s)]+(?:\s*\([^)]*\))?/gi, 'project metadata unavailable')
    .replace(/\/rest\/api\/[^\s)]+/gi, 'project metadata endpoint');
}

function isSkippedProjectNote(note: string): boolean {
  return /\bskipped\b/i.test(note) || /\/rest\/api\//i.test(note) || /metadata check failed/i.test(note);
}

export function makeCustomFacilitySiteId(projectKey: string, nowMs = Date.now()): string {
  const effectiveMs = nowMs > lastCustomSiteMs ? nowMs : lastCustomSiteMs + 1;
  lastCustomSiteMs = effectiveMs;
  const slug = projectKey.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'site';
  return `custom-${slug}-${effectiveMs.toString(36)}`;
}

async function openCreateJiraProject(): Promise<void> {
  if (!inForgeIframe) {
    emitBridgeAlert({
      code: 'INFO',
      message: 'Forge router.open("/jira/projects") invoked in standalone preview.',
    });
    return;
  }
  try {
    const bridge = await import('@forge/bridge');
    await bridge.router.open('/jira/projects');
  } catch {
    emitBridgeAlert({
      code: 'INFO',
      message: 'Navigate to Jira Projects (/jira/projects) to create a compatible project.',
    });
  }
}

export function OnboardingCard({
  compatibleProjects,
  filteredProjectNotes,
  defaultProjectKey,
  onSiteReady,
  onCancel,
}: OnboardingCardProps): React.ReactElement {
  const [lazyProjects, setLazyProjects] = useState<CompatibleProjectInfo[] | null>(null);
  const [lazyNotes, setLazyNotes] = useState<string[] | null>(null);
  const effectiveProjects = compatibleProjects.length > 0 ? compatibleProjects : (lazyProjects ?? []);
  const effectiveNotes = compatibleProjects.length > 0 ? filteredProjectNotes : (lazyNotes ?? filteredProjectNotes);

  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(
    effectiveProjects.find(p=>p.key===defaultProjectKey)?.key || effectiveProjects[0]?.key || '',
  );
  const [blueprint, setBlueprint] = useState<PresetId>('hall-4');
  const [autoWireGate, setAutoWireGate] = useState<boolean>(true);
  const [seeding, setSeeding] = useState<boolean>(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (compatibleProjects.length > 0 || lazyProjects !== null) return;
    let active = true;
    void (callResolver as (m: string, req: Record<string, unknown>, opt?: { silent?: boolean }) => Promise<{
      ok: boolean;
      data?: { compatibleProjects?: CompatibleProjectInfo[]; filteredProjectNotes?: string[] };
    }>)('listCompatibleProjects', {}, { silent: true }).then((res) => {
      if (!active) return;
      if (res.ok && Array.isArray(res.data?.compatibleProjects)) {
        const list = res.data.compatibleProjects;
        setLazyProjects(list);
        setLazyNotes(res.data.filteredProjectNotes ?? []);
        setSelectedProjectKey((prev) => prev || list.find((p) => p.key === defaultProjectKey)?.key || list[0]?.key || '');
      } else {
        setLazyProjects([]);
      }
    }).catch(() => {
      if (active) setLazyProjects([]);
    });
    return () => {
      active = false;
    };
  }, [compatibleProjects.length, lazyProjects, defaultProjectKey]);

  const selectedProject = effectiveProjects.find((p) => p.key === selectedProjectKey);
  const skippedProjectNotes = effectiveNotes.filter(isSkippedProjectNote);
  const activeProjectNotes = effectiveNotes.filter((note) => !isSkippedProjectNote(note));

  const handleLaunch = async (choice:BlueprintChoice) => {
    const cleanProjectKey = selectedProjectKey.trim().toUpperCase();
    if (!cleanProjectKey) return;

    setSeeding(true);

    setStatusNote('Checking project and preparing the facility…');

    try {
      if (choice === 'custom-blank') {

        const customSiteId = makeCustomFacilitySiteId(cleanProjectKey);
        const blankTopology = {
          schemaVersion: 1 as const,
          id: customSiteId,
          name: `${cleanProjectKey} — Custom Facility Netlist`,
          revision: 1,
          verified: false,
          nodes: [
            {
              id: 'FEED-1',
              label: 'Main Utility Feed 1',
              ratedLabel: '480V 3~',
              kind: 'UTILITY_FEED' as const,
              zoneIds: ['Z-MAIN'],
              ports: [{ id: 'out', carrier: 'ELECTRICAL_480V' as const }],
              transfers: [],
              sourcePorts: ['out'],
              criticality: 0,
              layout: { x: 160, y: 180 },
            },
            {
              id: 'BKR-1',
              label: 'Main Isolator BKR-1',
              ratedLabel: '480V BKR',
              kind: 'BREAKER' as const,
              zoneIds: ['Z-MAIN'],
              ports: [
                { id: 'in', carrier: 'ELECTRICAL_480V' as const },
                { id: 'out', carrier: 'ELECTRICAL_480V' as const },
              ],
              transfers: [
                { id: 'tr-1', from: 'in', to: 'out', direction: 'FORWARD' as const, kind: 'SWITCH' as const },
              ],
              device: {
                lockable: true,
                isolationPosition: 'OPEN' as const,
                approvedIsolationDevice: true,
                procedureId: 'PROC-BKR-1',
              },
              sourcePorts: [],
              criticality: 0,
              layout: { x: 340, y: 180 },
            },
          ],
          edges: [
            {
              id: 'e-feed-bkr',
              from: { nodeId: 'FEED-1', portId: 'out' },
              to: { nodeId: 'BKR-1', portId: 'in' },
              type: 'ELECTRICAL_480V' as const,
              carrier: 'ELECTRICAL_480V' as const,
              direction: 'FORWARD' as const,
            },
          ],
          zones: [
            {
              id: 'Z-MAIN',
              label: 'Z-MAIN · Primary Equipment Bay',
              adjacentZoneIds: [],
              bounds: { x: 60, y: 80, width: 420, height: 220 },
            },
          ],
          residuals: [],
          meters: [],
        };

        const res = await callResolver('updateTopology', {
          siteId: blankTopology.id,
          projectKey: cleanProjectKey,
          topology: blankTopology,
          markVerified: false,
          commandId: makeCommandId('blank-canvas'),
        });

        if (res.ok) {
          onSiteReady(res.data, 2);
        } else {
          setStatusNote(res.message);
        }
        return;
      }


      setStatusNote(autoWireGate ? 'Creating Jira permits & auto-wiring ze-proof-gate…' : 'Creating Jira permits…');
      const res = await callResolver('seedPresetSite', {
        presetId: choice,
        projectKey: cleanProjectKey,
        issueTypeId: selectedProject?.issueTypeId,
        autoWireWorkflowGate: autoWireGate,
      });

      if (res.ok) {
        const gateNote = res.data.workflowGateStatus
          ? res.data.workflowGateStatus.attached
            ? ' · ze-proof-gate auto-wired'
            : ' · drift-alarm fallback active'
          : '';
        setStatusNote(
          `Seeded ${res.data.createdIssueKeys.join(', ')} in ${(res.data.durationMs / 1000).toFixed(2)}s${gateNote}.`,
        );
        onSiteReady(res.data.site, 1);
      } else {
        setStatusNote(res.message);
      }
    } finally {
      setSeeding(false);
    }
  };

 const drawing=useMemo(()=>{
  const build={'hall-4':buildHall4Fixture,'process-200':buildProcess200Fixture,'microgrid-500':buildMicrogrid500Fixture}[blueprint];
  const snapshot=build({siteId:'preview',projectKey:'EX',currentUser:{accountId:'example',displayName:'Example'}});
  return {snapshot,observedReachability:evaluateReachability(snapshot,'OBSERVED'),deviceLocks:computeAllDeviceLocks(snapshot)};
 },[blueprint]);
 const options: [PresetId,string,string,number][]=[
 ['hall-4','Hall 4 · AI Data Center','Rack R4 is dark. Closing TB-1 could expose three protected permits.',4],
 ['process-200','Process Unit 200','A failed-open bypass exposes the pump even with the inlet shut.',3],
 ['microgrid-500','Substation 500','Closing the battery tie could backfeed a line crew through the step-up transformer.',3]];
 return <main className="onboard"><aside><div className="ze-row"><Mark/><h2>ZeroEnergy</h2>{onCancel&&<button disabled={seeding} onClick={onCancel}>Back</button>}</div>
 <label>Jira project<select value={selectedProjectKey} onChange={e=>setSelectedProjectKey(e.target.value)}>{effectiveProjects.map(p=><option key={p.key} value={p.key}>{p.key} · {p.name}</option>)}</select></label>
 {activeProjectNotes.map((n,i)=><p key={i}>{formatSkippedProjectNote(n)}</p>)}
 {!!skippedProjectNotes.length&&<details open={!effectiveProjects.length}><summary>Skipped projects · {skippedProjectNotes.length}</summary>{skippedProjectNotes.map((n,i)=><p key={i}>{formatSkippedProjectNote(n)}</p>)}</details>}
 {!effectiveProjects.length&&<><p>Choose a Jira project where you can create issues.</p><button onClick={openCreateJiraProject}>Open Jira projects</button></>}
 <h3>Choose an incident</h3>
 {options.map(([id,label,description,count])=><button key={id} disabled={seeding} className="list-row" aria-pressed={blueprint===id} onClick={()=>setBlueprint(id)}><b><span>{label}</span><small>{count} issues</small></b><span>{description}</span></button>)}
 <div className="gate-wire-box" data-testid="ze-proof-gate-indicator">
  <div className="ze-row">
   <b>1-Click Workflow Gate</b>
   <span className="ze-pill" data-tone={autoWireGate?'verified':'warning'}>{autoWireGate?'Auto-wire ON':'Drift-only'}</span>
  </div>
  <label className="attest">
   <input type="checkbox" checked={autoWireGate} disabled={seeding} onChange={e=>setAutoWireGate(e.target.checked)}/>
   <span>Auto-wire <code>ze-proof-gate</code> onto Jira <b>In Progress</b> transition (falls back to live drift alarms if non-admin)</span>
  </label>
 </div>
 {selectedProject&&<p>Creates {Object.keys(drawing.snapshot.permits).length} example issues in {selectedProjectKey}.<br/>Remove via More → Reset Demo Site.</p>}
 <button className="primary" disabled={seeding||!selectedProject} onClick={()=>handleLaunch(blueprint)}>{seeding?'Creating…':'Seed example facility'}</button>
 <button className="text" disabled={seeding||!selectedProject} onClick={()=>handleLaunch('custom-blank')}>Start blank</button>
 <p role="status">{statusNote}</p></aside>
 <SchematicCanvas site={drawing} preview/></main>
}
