import { buildHall4Fixture,buildProcess200Fixture } from '../../../../src/domain/zeroenergy/fixtures';
import {buildMicrogrid500Fixture} from '../../../../src/domain/zeroenergy/microgridFixture';
import {computeAllDeviceLocks} from '../../../../src/domain/zeroenergy/lockbox';
import {evaluateReachability} from '../../../../src/domain/zeroenergy/reachability';
import {SchematicCanvas} from './SchematicCanvas';
import {Mark} from './icons';
import React, { useState,useMemo } from 'react';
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
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(
    compatibleProjects.find(p=>p.key===defaultProjectKey)?.key || compatibleProjects[0]?.key || '',
  );
  const [blueprint, setBlueprint] = useState<BlueprintChoice>('hall-4');
  const [seeding, setSeeding] = useState<boolean>(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const selectedProject = compatibleProjects.find((p) => p.key === selectedProjectKey);
  const skippedProjectNotes = filteredProjectNotes.filter(isSkippedProjectNote);
  const activeProjectNotes = filteredProjectNotes.filter((note) => !isSkippedProjectNote(note));

  const handleLaunch = async () => {
    const cleanProjectKey = selectedProjectKey.trim().toUpperCase();
    if (!cleanProjectKey) return;

    setSeeding(true);

    setStatusNote('Validating project issue schema & initializing atomic CAS facility head…');

    try {
      if (blueprint === 'custom-blank') {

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


      setStatusNote('Creating Jira permits…');
      const res = await callResolver('seedPresetSite', {
        presetId: blueprint,
        projectKey: cleanProjectKey,
        issueTypeId: selectedProject?.issueTypeId,
      });

      if (res.ok) {
        setStatusNote(
          `Seeded ${res.data.createdIssueKeys.join(', ')} in ${(res.data.durationMs / 1000).toFixed(2)}s.`,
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
  if(blueprint==='custom-blank')return;
  const build={'hall-4':buildHall4Fixture,'process-200':buildProcess200Fixture,'microgrid-500':buildMicrogrid500Fixture}[blueprint];
  const snapshot=build({siteId:'preview',projectKey:'EX',currentUser:{accountId:'example',displayName:'Example'}});
  return {snapshot,observedReachability:evaluateReachability(snapshot,'OBSERVED'),deviceLocks:computeAllDeviceLocks(snapshot)};
 },[blueprint]);
 const options: [BlueprintChoice,string,string][]=[
 ['hall-4','Hall 4 — AI Data Center','Rack R4 is dark. Closing TB-1 could expose three protected permits.'],
 ['process-200','Process Unit 200','A failed-open bypass leaves the pump exposed even with the inlet shut.'],
 ['microgrid-500','Substation 500','Closing the battery tie could backfeed a line crew through the step-up transformer.'],
 ['custom-blank','Custom netlist','Start with a feed and a breaker, then import or draw the facility.']];
 return <main className="onboard"><aside><div className="ze-row"><Mark/><h2>ZeroEnergy</h2>{onCancel&&<button onClick={onCancel}>Back</button>}</div>
 <label>Jira project<select value={selectedProjectKey} onChange={e=>setSelectedProjectKey(e.target.value)}>{compatibleProjects.map(p=><option key={p.key} value={p.key}>{p.key} · {p.name}</option>)}</select></label>
 {activeProjectNotes.map((n,i)=><p key={i}>{formatSkippedProjectNote(n)}</p>)}
 {!!skippedProjectNotes.length&&<details open={!compatibleProjects.length}><summary>Skipped projects · {skippedProjectNotes.length}</summary>{skippedProjectNotes.map((n,i)=><p key={i}>{formatSkippedProjectNote(n)}</p>)}</details>}
 {!compatibleProjects.length&&<><p>Choose a Jira project where you can create issues.</p><button onClick={openCreateJiraProject}>Open Jira projects</button></>}
 <h3>Choose an incident</h3>
 {options.map(([id,label,description])=><button key={id} disabled={seeding} className="list-row" aria-pressed={blueprint===id} onClick={()=>setBlueprint(id)}><b>{label}</b><span>{description}</span></button>)}
 {drawing&&<p>Creates {Object.keys(drawing.snapshot.permits).length} example issues in {selectedProjectKey} · removable from More</p>}
 <button className="primary" disabled={seeding||!selectedProject} onClick={handleLaunch}>{seeding?'Creating…':drawing?'Seed example facility':'Start blank'}</button>
 <p role="status">{statusNote}</p></aside>
 {drawing?<SchematicCanvas site={drawing} preview/>:<div className="blank">FEED-1 ─── o╱ o ─── BKR-1</div>}</main>
}
