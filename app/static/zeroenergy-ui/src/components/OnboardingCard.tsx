import React, { useState } from 'react';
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
    defaultProjectKey || compatibleProjects[0]?.key || '',
  );
  const [blueprint, setBlueprint] = useState<BlueprintChoice>('hall-4');
  const [seeding, setSeeding] = useState<boolean>(false);
  const [progressStep, setProgressStep] = useState<number>(0);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const selectedProject = compatibleProjects.find((p) => p.key === selectedProjectKey);
  const skippedProjectNotes = filteredProjectNotes.filter(isSkippedProjectNote);
  const activeProjectNotes = filteredProjectNotes.filter((note) => !isSkippedProjectNote(note));

  const handleLaunch = async () => {
    const cleanProjectKey = selectedProjectKey.trim().toUpperCase();
    if (!cleanProjectKey) return;

    setSeeding(true);
    setProgressStep(25);
    setStatusNote('Validating project issue schema & initializing atomic CAS facility head…');

    try {
      if (blueprint === 'custom-blank') {
        setProgressStep(65);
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
        setProgressStep(100);
        if (res.ok) {
          onSiteReady(res.data, 2);
        } else {
          setStatusNote(res.message);
        }
        return;
      }

      setProgressStep(55);
      setStatusNote(
        blueprint === 'hall-4'
          ? 'Creating 4 real Jira permits in parallel with inline com.zeroenergy.permit entity properties (<6s budget)…'
          : blueprint === 'microgrid-500'
            ? 'Creating 3 Substation 500 Microgrid BESS/PV Jira permits with 800V DC discharge & 13.8kV step-up backfeed model…'
            : 'Creating Process Unit 200 Jira permits in parallel with inline com.zeroenergy.permit entity properties…',
      );
      const res = await callResolver('seedPresetSite', {
        presetId: blueprint,
        projectKey: cleanProjectKey,
        issueTypeId: selectedProject?.issueTypeId,
      });
      setProgressStep(100);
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

  return (
    <div className="ze-page-section">
      <section className="ze-card">
        <div className="ze-row">
          <div>
            <h2 className="ze-brand-title">Initialize ZeroEnergy Facility Digital Twin</h2>
            <p className="ze-help-text">
              Select a compatible Jira project (supports both company-managed and team-managed schemas) and launch a verified IEEE/ISA blueprint or custom netlist.
            </p>
          </div>
          {onCancel && (
            <button type="button" className="ze-btn ze-btn-sm" onClick={onCancel}>
              Back to Studio
            </button>
          )}
        </div>

        {/* Step 1: Compatible Jira Project Selector */}
        <div className="ze-form-field">
          <label className="ze-field-label" htmlFor="ze-onboard-project">
            1. Target Jira Project for Maintenance Permits
          </label>
          {compatibleProjects.length > 0 ? (
            <div className="ze-row-wrap">
              <select
                id="ze-onboard-project"
                className="ze-select"
                value={selectedProjectKey}
                onChange={(e) => setSelectedProjectKey(e.target.value)}
              >
                {compatibleProjects.map((proj) => (
                  <option key={proj.key} value={proj.key}>
                    {proj.key} — {proj.name} ({proj.style} · {proj.issueTypeName})
                  </option>
                ))}
              </select>
              {selectedProject && (
                <span className="ze-pill" data-tone="verified">
                  {selectedProject.style.toUpperCase()} · {selectedProject.issueTypeName}
                </span>
              )}
            </div>
          ) : (
            <div className="ze-card" data-tone="warning" data-testid="empty-projects-guidance">
              <div className="ze-row-wrap">
                <div className="ze-col">
                  <strong className="ze-mono">No compatible Jira projects found on this site</strong>
                  <span className="ze-help-text">
                    Create a company-managed or team-managed Jira project with create-issue permission first, then refresh Studio.
                  </span>
                </div>
                <button
                  type="button"
                  className="ze-btn"
                  data-variant="primary"
                  onClick={() => void openCreateJiraProject()}
                >
                  Create a Jira project ↗
                </button>
              </div>
              <div className="ze-row-wrap">
                <label className="ze-help-text" htmlFor="ze-onboard-project">
                  Or enter an existing project key manually:
                </label>
                <input
                  id="ze-onboard-project"
                  type="text"
                  className="ze-input ze-mono"
                  value={selectedProjectKey}
                  onChange={(e) => setSelectedProjectKey(e.target.value.toUpperCase())}
                  placeholder="PROJECT KEY"
                />
              </div>
            </div>
          )}
          {compatibleProjects.length > 0 ? (
            <>
              {activeProjectNotes.map((note) => (
                <p key={note} className="ze-help-text">
                  {formatSkippedProjectNote(note)}
                </p>
              ))}
              {skippedProjectNotes.length > 0 && (
                <details className="ze-skipped-projects" data-testid="skipped-projects-details">
                  <summary className="ze-help-text ze-skipped-projects-summary">
                    {skippedProjectNotes.length} unavailable project(s) skipped
                  </summary>
                  <ul className="ze-skipped-projects-list">
                    {skippedProjectNotes.map((note) => (
                      <li key={note} className="ze-help-text">
                        {formatSkippedProjectNote(note)}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          ) : (
            filteredProjectNotes.map((note) => (
              <p key={note} className="ze-help-text" data-testid="empty-projects-filter-note">
                {note}
              </p>
            ))
          )}
        </div>

        {/* Step 2: 4 Facility Blueprint Cards */}
        <div className="ze-field-label">2. Choose Facility Blueprint</div>
        <div className="ze-grid-2">
          <button
            type="button"
            className="ze-blueprint-card"
            data-selected={blueprint === 'hall-4' ? 'true' : 'false'}
            onClick={() => setBlueprint('hall-4')}
          >
            <div className="ze-col">
              <div className="ze-row">
                <span className="ze-pill" data-tone="verified">RECOMMENDED DEFAULT</span>
                <span className="ze-mono">24N / 4 PERMITS</span>
              </div>
              <strong>Hall 4 — AI Data Center Dual-Bus 480V &amp; Liquid Cooling</strong>
              <span className="ze-help-text">
                Dual UPS/Bus A+B with tie-breaker TB-1, reserve QB, GPU Rack R4, glycol pump P-201, 185 PSI accumulator A4, BV4 bleed, and live SIMOPS hot-work conflict.
              </span>
            </div>
          </button>

          <button
            type="button"
            className="ze-blueprint-card"
            data-selected={blueprint === 'process-200' ? 'true' : 'false'}
            onClick={() => setBlueprint('process-200')}
          >
            <div className="ze-col">
              <div className="ze-row">
                <span className="ze-pill" data-tone="warning">REFINERY / PROCESS</span>
                <span className="ze-mono">20N / BY FAULT</span>
              </div>
              <strong>Process Unit 200 — Steam-Jacketed Hydrocarbon Pump Loop</strong>
              <span className="ze-help-text">
                Multi-carrier 480V + Steam + Hydrocarbon loop featuring FAILED_OPEN bypass valve BY, dual bleeds BS/BH, and reverse-leakage check valve CV proof divergence.
              </span>
            </div>
          </button>

          <button
            type="button"
            className="ze-blueprint-card"
            data-selected={blueprint === 'microgrid-500' ? 'true' : 'false'}
            data-testid="blueprint-microgrid-500"
            onClick={() => setBlueprint('microgrid-500')}
          >
            <div className="ze-col">
              <div className="ze-row">
                <span className="ze-pill" data-tone="elec">UTILITY MICROGRID</span>
                <span className="ze-mono">22N / 3 PERMITS</span>
              </div>
              <strong>Substation 500 — Utility Microgrid BESS &amp; Solar PV (480V→13.8kV Step-Up Backfeed)</strong>
              <span className="ze-help-text">
                Cross-carrier 800V DC→480V AC CONVERT inverter &amp; bidirectional 480V→13.8kV step-up transformer backfeed, 800V DC capacitor discharge (GND-DC), and unapproved PLC-ESTOP trap.
              </span>
            </div>
          </button>

          <button
            type="button"
            className="ze-blueprint-card"
            data-selected={blueprint === 'custom-blank' ? 'true' : 'false'}
            onClick={() => setBlueprint('custom-blank')}
          >
            <div className="ze-col">
              <div className="ze-row">
                <span className="ze-pill">0 EXAMPLE ISSUES</span>
                <span className="ze-mono">CSV / JSON</span>
              </div>
              <strong>Custom Netlist / Blank Canvas</strong>
              <span className="ze-help-text">
                Creates zero example tickets. Opens Mode 2 Topology Editor directly so you can build visually or import your own RFC 4180 CSV / JSON v1 netlist.
              </span>
            </div>
          </button>
        </div>

        {/* Step 3: Progress & Launch CTA */}
        {seeding && (
          <div className="ze-col">
            <progress className="ze-progress" value={progressStep} max={100} />
            <span className="ze-mono">{statusNote}</span>
          </div>
        )}
        {!seeding && statusNote && (
          <div className="ze-card" data-tone="warning">
            <span className="ze-mono">{statusNote}</span>
          </div>
        )}

        <div className="ze-row-wrap">
          <button
            type="button"
            className="ze-btn"
            data-variant="primary"
            disabled={seeding || !selectedProjectKey.trim()}
            onClick={() => void handleLaunch()}
          >
            {seeding
              ? 'Provisioning Facility…'
              : blueprint === 'hall-4'
                ? `Seed Hall 4 in ${selectedProjectKey || 'Project'} (4 Live Jira Permits)`
                : blueprint === 'process-200'
                  ? `Seed Process Unit 200 in ${selectedProjectKey || 'Project'}`
                  : blueprint === 'microgrid-500'
                    ? `Seed Substation 500 in ${selectedProjectKey || 'Project'} (3 Live Jira Permits)`
                    : 'Open Custom Netlist Canvas'}
          </button>
          <span className="ze-help-text">
            1-click cleanup deletes only unmodified <code>[ZeroEnergy Example]</code> issues; user-owned tickets are never deleted.
          </span>
        </div>
      </section>
    </div>
  );
}
