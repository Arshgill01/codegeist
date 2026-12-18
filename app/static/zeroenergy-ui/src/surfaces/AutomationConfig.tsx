import React, { useEffect, useState } from 'react';
import type { BootstrapResponse } from '../../../../src/handlers/resolverContract';
import { submitForgeView, subscribeForgeEvent } from '../bridge';

type AutomationActionKey =
  | 'evaluate-permit-gate'
  | 'compute-safe-isolation'
  | 'simulate-switch-action'
  | 'optimize-simops-schedule';

const SMART_VALUES_BY_ACTION: Record<AutomationActionKey, string[]> = {
  'evaluate-permit-gate': [
    '{{zeroenergyGate.gateDecision}}',
    '{{zeroenergyGate.permitState}}',
    '{{zeroenergyGate.lockCount}}',
    '{{zeroenergyGate.backfeedCount}}',
    '{{zeroenergyGate.blockingReason}}',
    '{{zeroenergyGate.witnessPath}}',
    '{{zeroenergyGate.auditHash}}',
  ],
  'simulate-switch-action': [
    '{{zeroenergySimulation.decision}}',
    '{{zeroenergySimulation.blockingPermitCount}}',
    '{{zeroenergySimulation.blockingIssueKeys}}',
    '{{zeroenergySimulation.witnessPath}}',
    '{{zeroenergySimulation.alternativeDeviceId}}',
    '{{zeroenergySimulation.alternativePath}}',
  ],
  'compute-safe-isolation': [
    '{{zeroenergyIsolation.status}}',
    '{{zeroenergyIsolation.isolatorIds}}',
    '{{zeroenergyIsolation.bleedDeviceIds}}',
    '{{zeroenergyIsolation.requiredMeterIds}}',
    '{{zeroenergyIsolation.affectedLoadIds}}',
    '{{zeroenergyIsolation.optimalityProven}}',
  ],
  'optimize-simops-schedule': [
    '{{zeroenergySimops.status}}',
    '{{zeroenergySimops.initialConflictCount}}',
    '{{zeroenergySimops.repairedConflictCount}}',
    '{{zeroenergySimops.optimalMakespanMinutes}}',
    '{{zeroenergySimops.summary}}',
  ],
};

export interface AutomationConfigProps {
  bootstrap: BootstrapResponse;
  moduleKey: string;
  initialConfig?: Record<string, unknown>;
}

export function AutomationConfig({
  bootstrap,
  moduleKey,
  initialConfig,
}: AutomationConfigProps): React.ReactElement {
  const initialAction: AutomationActionKey =
    moduleKey === 'compute-safe-isolation' ||
    moduleKey === 'simulate-switch-action' ||
    moduleKey === 'optimize-simops-schedule' ||
    moduleKey === 'evaluate-permit-gate'
      ? moduleKey
      : 'evaluate-permit-gate';

  const [actionKey, setActionKey] = useState<AutomationActionKey>(initialAction);
  const [siteId, setSiteId] = useState<string>(
    String(initialConfig?.siteId ?? bootstrap.sites[0]?.siteId ?? 'hall-4'),
  );
  const [issueKey, setIssueKey] = useState<string>(
    String(initialConfig?.issueKey ?? '{{issue.key}}'),
  );
  const [requestedTransition, setRequestedTransition] = useState<string>(
    String(initialConfig?.requestedTransition ?? 'WORK_ACTIVE'),
  );
  const [equipmentId, setEquipmentId] = useState<string>(
    String(initialConfig?.equipmentId ?? 'P-201'),
  );
  const [deviceId, setDeviceId] = useState<string>(
    String(initialConfig?.deviceId ?? 'TB-1'),
  );
  const [desiredPosition, setDesiredPosition] = useState<string>(
    String(initialConfig?.desiredPosition ?? 'CLOSED'),
  );
  const [restoreTargetNodeId, setRestoreTargetNodeId] = useState<string>(
    String(initialConfig?.restoreTargetNodeId ?? 'R4'),
  );
  const [savedToast, setSavedToast] = useState<boolean>(false);

  const buildSubmissionPayload = (): Record<string, unknown> => {
    switch (actionKey) {
      case 'evaluate-permit-gate':
        return { issueKey, requestedTransition };
      case 'compute-safe-isolation':
        return { siteId, equipmentId };
      case 'simulate-switch-action':
        return { siteId, deviceId, desiredPosition, restoreTargetNodeId };
      case 'optimize-simops-schedule':
        return { siteId };
    }
  };

  useEffect(() => {
    let dispose: (() => void) | undefined;
    void subscribeForgeEvent('AUTOMATION_ACTION_VALIDATE_RULE_EVENT', () => {
      void submitForgeView(buildSubmissionPayload());
    }).then((unsub) => {
      dispose = unsub;
    });
    return () => {
      dispose?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionKey, siteId, issueKey, requestedTransition, equipmentId, deviceId, desiredPosition, restoreTargetNodeId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitForgeView(buildSubmissionPayload());
    setSavedToast(true);
  };

  const nodes = bootstrap.activeSite?.snapshot.topology.nodes ?? [];

  return (
    <div className="ze-surface-compact">
      <form
        className="ze-card"
        onSubmit={(e) => void handleSave(e)}
        data-testid="automation-config-form"
      >
        <div className="ze-row-wrap">
          <div>
            <h3 className="ze-brand-title">ZeroEnergy Jira Automation Action Configuration</h3>
            <p className="ze-help-text">
              Deterministic OSHA 29 CFR 1910.147 safety guard &amp; graph solver action for Jira Automation rules.
            </p>
          </div>
          <span className="ze-pill" data-tone="verified">RUNS ON ATLASSIAN</span>
        </div>

        <div className="ze-grid-2">
          <div className="ze-form-field">
            <label className="ze-field-label" htmlFor="ze-auto-action">
              ZeroEnergy Action
            </label>
            <select
              id="ze-auto-action"
              className="ze-select"
              value={actionKey}
              onChange={(e) => setActionKey(e.target.value as AutomationActionKey)}
            >
              <option value="evaluate-permit-gate">Evaluate Zero-Energy Permit Gate</option>
              <option value="simulate-switch-action">Simulate Switch Action &amp; Safe Restoration</option>
              <option value="compute-safe-isolation">Compute Safe Isolation Cut-Set</option>
              <option value="optimize-simops-schedule">Detect &amp; Repair SIMOPS Schedule Collisions</option>
            </select>
          </div>

          <div className="ze-form-field">
            <label className="ze-field-label" htmlFor="ze-auto-site">
              Facility Site ID
            </label>
            <input
              id="ze-auto-site"
              type="text"
              className="ze-input ze-mono"
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              placeholder="hall-4"
            />
          </div>
        </div>

        {actionKey === 'evaluate-permit-gate' && (
          <div className="ze-grid-2">
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-issue">
                Jira Issue Key (Smart Value Supported)
              </label>
              <input
                id="ze-auto-issue"
                type="text"
                className="ze-input ze-mono"
                value={issueKey}
                onChange={(e) => setIssueKey(e.target.value)}
                required
              />
            </div>
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-phase">
                Requested Permit Phase
              </label>
              <select
                id="ze-auto-phase"
                className="ze-select"
                value={requestedTransition}
                onChange={(e) => setRequestedTransition(e.target.value)}
              >
                <option value="WORK_ACTIVE">WORK_ACTIVE</option>
                <option value="ZERO_ENERGY_VERIFIED">ZERO_ENERGY_VERIFIED</option>
                <option value="RESTORED">RESTORED</option>
              </select>
            </div>
          </div>
        )}

        {actionKey === 'compute-safe-isolation' && (
          <div className="ze-form-field">
            <label className="ze-field-label" htmlFor="ze-auto-equip">
              Target Equipment Node ID
            </label>
            {nodes.length > 0 ? (
              <select
                id="ze-auto-equip"
                className="ze-select"
                value={equipmentId}
                onChange={(e) => setEquipmentId(e.target.value)}
              >
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.id} — {n.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="ze-auto-equip"
                type="text"
                className="ze-input ze-mono"
                value={equipmentId}
                onChange={(e) => setEquipmentId(e.target.value)}
                required
              />
            )}
          </div>
        )}

        {actionKey === 'simulate-switch-action' && (
          <div className="ze-grid-3">
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-dev">
                Switch / Valve Device ID
              </label>
              <input
                id="ze-auto-dev"
                type="text"
                className="ze-input ze-mono"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                required
              />
            </div>
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-pos">
                Desired Position
              </label>
              <select
                id="ze-auto-pos"
                className="ze-select"
                value={desiredPosition}
                onChange={(e) => setDesiredPosition(e.target.value)}
              >
                <option value="CLOSED">CLOSED</option>
                <option value="OPEN">OPEN</option>
              </select>
            </div>
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-restore">
                Optional Restore Target Node
              </label>
              <input
                id="ze-auto-restore"
                type="text"
                className="ze-input ze-mono"
                value={restoreTargetNodeId}
                onChange={(e) => setRestoreTargetNodeId(e.target.value)}
                placeholder="R4"
              />
            </div>
          </div>
        )}

        {/* Smart Values Output Preview */}
        <div className="ze-card" data-tone="rovo">
          <div className="ze-card-title">
            <span>Returned Jira Automation Smart Values</span>
            <span className="ze-pill" data-tone="rovo">OUTPUT CONTEXT</span>
          </div>
          <div className="ze-row-wrap">
            {SMART_VALUES_BY_ACTION[actionKey].map((sv) => (
              <span key={sv} className="ze-pill ze-mono" data-tone="rovo">
                {sv}
              </span>
            ))}
          </div>
          <p className="ze-help-text">
            Also inspect cross-action witnesses via <code>{'{{zeroenergyGate.gateDecision}}'}</code> and <code>{'{{zeroenergySimulation.witnessPath}}'}</code> in downstream Compare conditions.
          </p>
        </div>

        <div className="ze-row">
          {savedToast ? (
            <span className="ze-pill" data-tone="verified">
              CONFIGURATION SUBMITTED ✓
            </span>
          ) : (
            <span className="ze-help-text">Persists rule inputs via Forge <code>view.submit(...)</code></span>
          )}
          <button type="submit" className="ze-btn" data-variant="primary">
            Save Action Configuration
          </button>
        </div>
      </form>
    </div>
  );
}
