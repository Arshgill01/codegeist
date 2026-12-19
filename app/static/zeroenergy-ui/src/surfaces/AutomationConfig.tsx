import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BootstrapResponse } from '../../../../src/handlers/resolverContract';
import {
  extractAutomationExtensionData,
  inForgeIframe,
  normalizeAutomationInvalidInputs,
  submitForgeView,
  subscribeForgeEvent,
} from '../bridge';

export type AutomationActionKey =
  | 'evaluate-permit-gate'
  | 'compute-safe-isolation'
  | 'simulate-switch-action'
  | 'optimize-simops-schedule'
  | 'analyze-n1-resilience'
  | 'inspect-audit-forensics'
  | 'generate-switching-runbook';

export interface AutomationFieldState {
  siteId: string;
  issueKey: string;
  requestedTransition: string;
  equipmentId: string;
  deviceId: string;
  desiredPosition: string;
  restoreTargetNodeId: string;
  mode?: string;
  minBarriers?: string;
  maxEvents?: string;
}

const VALID_ACTION_KEYS: ReadonlySet<string> = new Set<AutomationActionKey>([
  'evaluate-permit-gate',
  'compute-safe-isolation',
  'simulate-switch-action',
  'optimize-simops-schedule',
  'analyze-n1-resilience',
  'inspect-audit-forensics',
  'generate-switching-runbook',
]);

/**
 * Exact Forge Automation smart values derived from `{{camelCase(actionVerb + outputDomain + entityName).output}}`
 * matching app/manifest.yml `automation:actionProvider` declarations 1-to-1.
 */
const SMART_VALUES_BY_ACTION: Record<AutomationActionKey, string[]> = {
  'evaluate-permit-gate': [
    '{{getZeroenergyPermitGate.gateDecision}}',
    '{{getZeroenergyPermitGate.permitState}}',
    '{{getZeroenergyPermitGate.lockCount}}',
    '{{getZeroenergyPermitGate.backfeedCount}}',
    '{{getZeroenergyPermitGate.blockingReason}}',
    '{{getZeroenergyPermitGate.witnessPath}}',
    '{{getZeroenergyPermitGate.auditHash}}',
    '{{getZeroenergyPermitGate.snapshotRevision}}',
  ],
  'simulate-switch-action': [
    '{{getZeroenergySimulation.decision}}',
    '{{getZeroenergySimulation.blockingPermitCount}}',
    '{{getZeroenergySimulation.blockingIssueKeys}}',
    '{{getZeroenergySimulation.witnessPath}}',
    '{{getZeroenergySimulation.alternativeDeviceId}}',
    '{{getZeroenergySimulation.alternativePath}}',
    '{{getZeroenergySimulation.snapshotRevision}}',
  ],
  'compute-safe-isolation': [
    '{{getZeroenergyIsolation.status}}',
    '{{getZeroenergyIsolation.isolatorIds}}',
    '{{getZeroenergyIsolation.bleedDeviceIds}}',
    '{{getZeroenergyIsolation.requiredMeterIds}}',
    '{{getZeroenergyIsolation.affectedLoadIds}}',
    '{{getZeroenergyIsolation.optimalityProven}}',
    '{{getZeroenergyIsolation.proofDigest}}',
    '{{getZeroenergyIsolation.doubleBlockProven}}',
    '{{getZeroenergyIsolation.observedVsProofDivergence}}',
    '{{getZeroenergyIsolation.snapshotRevision}}',
  ],
  'optimize-simops-schedule': [
    '{{getZeroenergySimopsPlan.status}}',
    '{{getZeroenergySimopsPlan.initialConflictCount}}',
    '{{getZeroenergySimopsPlan.repairedConflictCount}}',
    '{{getZeroenergySimopsPlan.optimalMakespanMinutes}}',
    '{{getZeroenergySimopsPlan.summary}}',
  ],
  'analyze-n1-resilience': [
    '{{getZeroenergyResilience.status}}',
    '{{getZeroenergyResilience.criticalSpofDeviceIds}}',
    '{{getZeroenergyResilience.breachedPermitCount}}',
    '{{getZeroenergyResilience.blackoutLoadIds}}',
    '{{getZeroenergyResilience.worstWitnessPath}}',
    '{{getZeroenergyResilience.tier2nStatus}}',
    '{{getZeroenergyResilience.evaluatedFaultCount}}',
    '{{getZeroenergyResilience.snapshotRevision}}',
  ],
  'inspect-audit-forensics': ['siteId','chainValid','checkedEventCount','headEventHash','activeDriftAlarmCount','driftIssueKeys','failureSummary','recentEventSummary','summary','snapshotRevision'].map(k=>'{{getZeroenergyForensics.'+k+'}}'),
  'generate-switching-runbook': [
    '{{getZeroenergyRunbook.status}}',
    '{{getZeroenergyRunbook.stepCount}}',
    '{{getZeroenergyRunbook.orderedSteps}}',
    '{{getZeroenergyRunbook.isolatorIds}}',
    '{{getZeroenergyRunbook.bleedDeviceIds}}',
    '{{getZeroenergyRunbook.requiredMeterIds}}',
    '{{getZeroenergyRunbook.blockingReason}}',
    '{{getZeroenergyRunbook.snapshotRevision}}',
  ],
};

/**
 * Builds the exact declared input payload matching app/manifest.yml for the selected action.
 * Never includes undeclared metadata keys (which Jira Automation rule validation rejects).
 */
export function buildDeclaredInputsPayload(
  actionKey: AutomationActionKey,
  fields: AutomationFieldState,
): Record<string, unknown> {
  const siteId = fields.siteId.trim();
  const issueKey = fields.issueKey.trim();
  const requestedTransition = fields.requestedTransition.trim();
  const equipmentId = fields.equipmentId.trim();
  const deviceId = fields.deviceId.trim();
  const desiredPosition = fields.desiredPosition.trim();
  const restoreTargetNodeId = fields.restoreTargetNodeId.trim();
  const mode = (fields.mode ?? '').trim();

  switch (actionKey) {
    case 'evaluate-permit-gate':
      return {
        issueKey,
        ...(requestedTransition ? { requestedTransition } : {}),
      };
    case 'inspect-audit-forensics':
      return {...(siteId?{siteId}:{}),...(issueKey?{issueKey}:{}),...(fields.maxEvents?{maxEvents:Number(fields.maxEvents)}:{})};
    case 'compute-safe-isolation':
      return {
        ...(fields.minBarriers?{minBarriers:fields.minBarriers==='2'?2:1}:{}),
        equipmentId,
        ...(siteId ? { siteId } : {}),
      };
    case 'simulate-switch-action':
      return {
        deviceId,
        desiredPosition,
        ...(siteId ? { siteId } : {}),
        ...(restoreTargetNodeId ? { restoreTargetNodeId } : {}),
      };
    case 'optimize-simops-schedule':
    case 'analyze-n1-resilience':
      return {
        ...(siteId ? { siteId } : {}),
      };
    case 'generate-switching-runbook':
      return {
        equipmentId,
        ...(siteId ? { siteId } : {}),
        ...(mode ? { mode } : {}),
      };
  }
}

export function resolveAutomationInitialValues(params: {
  moduleKey: string;
  initialConfig?: Record<string, unknown>;
  initialInvalidInputs?: Record<string, string>;
  rawContext?: unknown;
  fallbackSiteId?: string;
}): {
  actionKey: AutomationActionKey;
  fields: AutomationFieldState;
  invalidInputs: Record<string, string>;
} {
  const ctxObj =
    params.rawContext && typeof params.rawContext === 'object'
      ? (params.rawContext as Record<string, unknown>)
      : undefined;
  const extObj =
    ctxObj?.extension && typeof ctxObj.extension === 'object'
      ? (ctxObj.extension as Record<string, unknown>)
      : undefined;
  const dataObj =
    extObj?.data && typeof extObj.data === 'object' && !Array.isArray(extObj.data)
      ? (extObj.data as Record<string, unknown>)
      : undefined;
  const hasExplicitSavedInputs = Boolean(
    dataObj?.inputs && typeof dataObj.inputs === 'object' && !Array.isArray(dataObj.inputs),
  );

  const extracted = extObj
    ? extractAutomationExtensionData(extObj)
    : { inputs: undefined, invalidInputs: {}, actionKey: undefined };

  const sourceInputs: Record<string, unknown> =
    extracted.inputs ?? params.initialConfig ?? {};

  const candidateAction = extracted.actionKey ?? params.moduleKey;
  const actionKey: AutomationActionKey = VALID_ACTION_KEYS.has(candidateAction)
    ? (candidateAction as AutomationActionKey)
    : 'evaluate-permit-gate';

  const readStr = (key: string, defaultWhenNew: string): string => {
    const raw = sourceInputs[key];
    if (typeof raw === 'string') return raw;
    if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
    return hasExplicitSavedInputs ? '' : defaultWhenNew;
  };

  const fields: AutomationFieldState = {
    siteId: readStr('siteId', params.fallbackSiteId ?? ''),
    issueKey: readStr('issueKey', actionKey==='inspect-audit-forensics'?'':'{{issue.key}}'),
    requestedTransition: readStr('requestedTransition', 'WORK_ACTIVE'),
    equipmentId: readStr('equipmentId', 'P-201'),
    deviceId: readStr('deviceId', 'TB-1'),
    desiredPosition: readStr('desiredPosition', 'CLOSED') || 'CLOSED',
    restoreTargetNodeId: readStr('restoreTargetNodeId', ''),
    mode: readStr('mode', 'BOTH'),
    minBarriers:readStr('minBarriers','1'), maxEvents:readStr('maxEvents','10'),
  };

  const invalidInputs: Record<string, string> = {
    ...normalizeAutomationInvalidInputs(params.initialInvalidInputs),
    ...extracted.invalidInputs,
  };

  return { actionKey, fields, invalidInputs };
}

export interface AutomationConfigProps {
  bootstrap?: BootstrapResponse | null;
  moduleKey: string;
  initialConfig?: Record<string, unknown>;
  initialInvalidInputs?: Record<string, string>;
  rawContext?: unknown;
}

export function AutomationConfig({
  bootstrap,
  moduleKey,
  initialConfig,
  initialInvalidInputs,
  rawContext,
}: AutomationConfigProps): React.ReactElement {
  const initialResolved = useMemo(
    () =>
      resolveAutomationInitialValues({
        moduleKey,
        initialConfig,
        initialInvalidInputs,
        rawContext,
        fallbackSiteId: bootstrap?.sites[0]?.siteId,
      }),
    // Compute initial values once from host context on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [actionKey, setActionKey] = useState<AutomationActionKey>(initialResolved.actionKey);
  const [fields, setFields] = useState<AutomationFieldState>(initialResolved.fields);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>(
    initialResolved.invalidInputs,
  );
  const [isValidating, setIsValidating] = useState<boolean>(false);
  const [syncedFromEdit, setSyncedFromEdit] = useState<boolean>(false);
  const form = useRef<HTMLDivElement>(null);
  const focusErrors = useRef(true);

  useEffect(() => {
    if (isValidating || !focusErrors.current) return;
    focusErrors.current = false;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [isValidating, fieldErrors]);

  function validation(field: keyof AutomationFieldState) {
    return {
      'aria-invalid': Boolean(fieldErrors[field]),
      'aria-describedby': fieldErrors[field] ? `field-error-${field}` : undefined,
    };
  }

  function errorFor(field: keyof AutomationFieldState) {
    const id = `field-error-${field}`;
    return fieldErrors[field] && (
      <p className="ze-field-error" role="alert" id={id} data-testid={id}>{fieldErrors[field]}</p>
    );
  }

  const currentPayload = useMemo(
    () => buildDeclaredInputsPayload(actionKey, fields),
    [actionKey, fields],
  );
  const latestPayloadRef = useRef<Record<string, unknown>>(currentPayload);
  latestPayloadRef.current = currentPayload;

  // Subscribe to official Jira Automation Custom UI host events (no eager mount view.submit!)
  useEffect(() => {
    let unsubSubmit: (() => void) | undefined;
    let unsubValidate: (() => void) | undefined;
    let cancelled = false;

    void subscribeForgeEvent('AUTOMATION_ACTION_SUBMIT', () => {
      void submitForgeView(latestPayloadRef.current, { silentStandaloneAlert: true });
    }).then((unsub) => {
      if (cancelled) unsub();
      else unsubSubmit = unsub;
    });

    void subscribeForgeEvent('AUTOMATION_ACTION_VALIDATE_RULE_EVENT', (eventPayload) => {
      const event = eventPayload as { isValidating?: boolean; invalidInputs?: unknown } | undefined;
      if (event?.invalidInputs !== undefined) {
        setFieldErrors(normalizeAutomationInvalidInputs(event.invalidInputs));
      }
      focusErrors.current = true;
      setIsValidating(Boolean(event?.isValidating));
    }).then((unsub) => {
      if (cancelled) unsub();
      else unsubValidate = unsub;
    });

    return () => {
      cancelled = true;
      unsubSubmit?.();
      unsubValidate?.();
    };
  }, []);

  const handleActionChange = (nextAction: AutomationActionKey) => {
    setActionKey(nextAction);
    setSyncedFromEdit(true);
    const nextFields=nextAction==='inspect-audit-forensics'&&fields.issueKey==='{{issue.key}}'?
      {...fields,issueKey:''}:nextAction==='evaluate-permit-gate'&&!fields.issueKey?
        {...fields,issueKey:'{{issue.key}}'}:fields;
    setFields(nextFields);
    const nextPayload = buildDeclaredInputsPayload(nextAction, nextFields);
    latestPayloadRef.current = nextPayload;
    void submitForgeView(nextPayload, { silentStandaloneAlert: true });
  };

  const updateField = <K extends keyof AutomationFieldState>(
    fieldKey: K,
    nextValue: AutomationFieldState[K],
  ) => {
    const nextFields: AutomationFieldState = {
      ...fields,
      [fieldKey]: nextValue,
    };
    setFields(nextFields);
    setSyncedFromEdit(true);
    if (fieldErrors[fieldKey]) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[fieldKey];
        return copy;
      });
    }
    const nextPayload = buildDeclaredInputsPayload(actionKey, nextFields);
    latestPayloadRef.current = nextPayload;
    void submitForgeView(nextPayload, { silentStandaloneAlert: true });
  };

  const nodes = bootstrap?.activeSite?.snapshot.topology.nodes ?? [];
  const knownSites = bootstrap?.sites ?? [];
  const actionLockedByHost = inForgeIframe && VALID_ACTION_KEYS.has(moduleKey);

  return (
    <div className="ze-surface-compact">
      <div
        ref={form}
        className="ze-card"
        data-testid="automation-config-form"
        data-validating={isValidating ? 'true' : 'false'}
      >
        <div className="ze-row-wrap">
          <div>
            <h3 className="ze-brand-title">ZeroEnergy Jira Automation Action Configuration</h3>
            <p className="ze-help-text">
              Deterministic OSHA 29 CFR 1910.147 safety guard, N-1 resilience, runbook &amp; graph solver action for Jira Automation rules.
            </p>
          </div>
          <div className="ze-row-wrap">
            {isValidating && (
              <span className="ze-pill" data-tone="warning" data-testid="automation-validating-pill">
                VALIDATING RULE…
              </span>
            )}
            <span className="ze-pill" data-tone="verified">RUNS ON ATLASSIAN</span>
          </div>
        </div>

        <div className={actionKey === 'evaluate-permit-gate' ? 'ze-col' : 'ze-grid-2'}>
          <div className="ze-form-field">
            <label className="ze-field-label" htmlFor="ze-auto-action">
              ZeroEnergy Action
            </label>
            <select
              id="ze-auto-action"
              className="ze-select"
              value={actionKey}
              disabled={isValidating || actionLockedByHost}
              onChange={(e) => handleActionChange(e.target.value as AutomationActionKey)}
            >
              <option value="evaluate-permit-gate">Evaluate Zero-Energy Permit Gate</option>
              <option value="simulate-switch-action">Simulate Switch Action &amp; Safe Restoration</option>
              <option value="inspect-audit-forensics">Inspect audit forensics</option><option value="compute-safe-isolation">Compute Safe Isolation Cut-Set</option>
              <option value="optimize-simops-schedule">Detect &amp; Repair SIMOPS Schedule Collisions</option>
              <option value="analyze-n1-resilience">Analyze N-1 Fault Resilience &amp; 2N SLA</option>
              <option value="generate-switching-runbook">Generate OSHA LOTO Switching Runbook</option>
            </select>
          </div>

          {actionKey !== 'evaluate-permit-gate' && (
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-site">
                Facility Site ID (Optional)
              </label>
              <input
                id="ze-auto-site"
                type="text"
                list={knownSites.length > 0 ? 'ze-auto-site-hints' : undefined}
                className="ze-input ze-mono"
                value={fields.siteId}
                disabled={isValidating}
                {...validation('siteId')}
                onChange={(e) => updateField('siteId', e.target.value)}
                placeholder="Defaults to active site (e.g. hall-4, process-200, microgrid-500)"
              />
              {knownSites.length > 0 && (
                <datalist id="ze-auto-site-hints">
                  {knownSites.map((s) => (
                    <option key={s.siteId} value={s.siteId}>
                      {s.name}
                    </option>
                  ))}
                </datalist>
              )}
              {errorFor('siteId')}
            </div>
          )}
        </div>

        {actionKey==='inspect-audit-forensics'&&<div className="ze-grid-2">
          <div className="ze-form-field">
            <label className="ze-field-label" htmlFor="ze-auto-issue">Issue key (optional)</label>
            <input id="ze-auto-issue" value={fields.issueKey} disabled={isValidating} {...validation('issueKey')}
              onChange={e=>updateField('issueKey',e.target.value)}/>
            {errorFor('issueKey')}
          </div>
          <div className="ze-form-field">
            <label className="ze-field-label" htmlFor="ze-auto-events">Recent events</label>
            <input id="ze-auto-events" type="number" min="1" max="25" value={fields.maxEvents} disabled={isValidating}
              {...validation('maxEvents')} onChange={e=>updateField('maxEvents',e.target.value)}/>
            {errorFor('maxEvents')}
          </div>
        </div>}
        {actionKey==='compute-safe-isolation'&&<div className="ze-form-field">
          <label className="ze-field-label" htmlFor="ze-auto-barriers">Minimum barriers</label>
          <select id="ze-auto-barriers" value={fields.minBarriers} disabled={isValidating} {...validation('minBarriers')}
            onChange={e=>updateField('minBarriers',e.target.value)}>
            <option value="1">1 barrier</option><option value="2">2 barriers · DBB</option>
          </select>
          {errorFor('minBarriers')}
        </div>}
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
                value={fields.issueKey}
                disabled={isValidating}
                {...validation('issueKey')}
                onChange={(e) => updateField('issueKey', e.target.value)}
                required
              />
              {errorFor('issueKey')}
            </div>
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-phase">
                Requested Permit Phase (Optional)
              </label>
              <select
                id="ze-auto-phase"
                className="ze-select"
                value={fields.requestedTransition}
                disabled={isValidating}
                {...validation('requestedTransition')}
                onChange={(e) => updateField('requestedTransition', e.target.value)}
              >
                <option value="">(Current State Evaluation)</option>
                <option value="ISOLATION_LOCKED">Isolation locked</option>
                <option value="ZERO_ENERGY_VERIFIED">Zero energy verified</option>
                <option value="WORK_ACTIVE">Work active</option>
                <option value="CLEARANCE_REQUESTED">Clearance requested</option>
                <option value="RESTORED">Restored</option>
              </select>
              {errorFor('requestedTransition')}
            </div>
          </div>
        )}

        {(actionKey === 'compute-safe-isolation' || actionKey === 'generate-switching-runbook') && (
          <div className={actionKey === 'generate-switching-runbook' ? 'ze-grid-2' : 'ze-col'}>
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-equip">
                Target Equipment Node ID
              </label>
              <input
                id="ze-auto-equip"
                type="text"
                list={nodes.length > 0 ? 'ze-auto-node-hints' : undefined}
                className="ze-input ze-mono"
                value={fields.equipmentId}
                disabled={isValidating}
                {...validation('equipmentId')}
                onChange={(e) => updateField('equipmentId', e.target.value)}
                placeholder="P-201, P1, MV-LINE"
                required
              />
              {nodes.length > 0 && (
                <datalist id="ze-auto-node-hints">
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </datalist>
              )}
              {errorFor('equipmentId')}
            </div>

            {actionKey === 'generate-switching-runbook' && (
              <div className="ze-form-field">
                <label className="ze-field-label" htmlFor="ze-auto-mode">
                  Runbook Sequence Mode (Optional)
                </label>
                <select
                  id="ze-auto-mode"
                  className="ze-select"
                  value={fields.mode ?? 'BOTH'}
                  disabled={isValidating}
                  {...validation('mode')}
                  onChange={(e) => updateField('mode', e.target.value)}
                >
                  <option value="BOTH">Isolation and restoration</option>
                  <option value="ISOLATE">Isolate (1910.147(d) only)</option>
                  <option value="RESTORE">Restore (1910.147(e) only)</option>
                </select>
                {errorFor('mode')}
              </div>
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
                value={fields.deviceId}
                disabled={isValidating}
                {...validation('deviceId')}
                onChange={(e) => updateField('deviceId', e.target.value)}
                required
              />
              {errorFor('deviceId')}
            </div>
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-pos">
                Desired Position
              </label>
              <select
                id="ze-auto-pos"
                className="ze-select"
                value={fields.desiredPosition}
                disabled={isValidating}
                {...validation('desiredPosition')}
                onChange={(e) => updateField('desiredPosition', e.target.value)}
              >
                <option value="CLOSED">Closed</option>
                <option value="OPEN">Open</option>
              </select>
              {errorFor('desiredPosition')}
            </div>
            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-auto-restore">
                Optional Restore Target Node
              </label>
              <input
                id="ze-auto-restore"
                type="text"
                className="ze-input ze-mono"
                value={fields.restoreTargetNodeId}
                disabled={isValidating}
                {...validation('restoreTargetNodeId')}
                onChange={(e) => updateField('restoreTargetNodeId', e.target.value)}
                placeholder="Optional load ID (e.g. R4)"
              />
              {errorFor('restoreTargetNodeId')}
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
            Use exact Forge smart values such as <code>{'{{getZeroenergyPermitGate.gateDecision}}'}</code>, <code>{'{{getZeroenergySimulation.witnessPath}}'}</code>, and <code>{'{{getZeroenergyResilience.criticalSpofDeviceIds}}'}</code> in downstream Compare conditions.
          </p>
        </div>

        <div className="ze-row">
          <span className="ze-help-text">
            Syncs declared manifest inputs via Forge <code>view.submit(...)</code> on edit and on Jira Automation <code>AUTOMATION_ACTION_SUBMIT</code>.
          </span>
          {syncedFromEdit && (
            <span className="ze-pill" data-tone="verified">
              INPUTS SYNCED ✓
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
