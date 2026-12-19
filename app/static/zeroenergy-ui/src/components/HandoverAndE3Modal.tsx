import React, { useEffect, useMemo, useState } from 'react';
import type { Id, Permit } from '../../../../src/domain/zeroenergy/types';
import type {
  CurrentUserInfo,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import { callResolver, makeCommandId } from '../bridge';
import {human,prose,utc} from '../utils/cryptoAndFormat';
import {Dialog} from './Dialog';

export interface HandoverAndE3ModalProps {
  site: SiteViewPayload;
  permit: Permit;
  currentUser: CurrentUserInfo;
  initialTab?: 'handover' | 'e3';
  onSiteUpdated: (next: SiteViewPayload) => void;
  onClose: () => void;
}

export function HandoverAndE3Modal({
  site,
  permit,
  currentUser,
  initialTab = 'handover',
  onSiteUpdated,
  onClose,
}: HandoverAndE3ModalProps): React.ReactElement {
  const { snapshot } = site;
  const [activeTab, setActiveTab] = useState<'handover' | 'e3'>(initialTab);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger' | 'warning'; text: string } | null>(null);

  // Tab 1: OSHA 1910.147(f)(4) Shift Handover inputs
  const [incomingAccountId, setIncomingAccountId] = useState<string>('');
  const [incomingDisplayName, setIncomingDisplayName] = useState<string>('');
  const [incomingLockSerial, setIncomingLockSerial] = useState<string>('');
  const [handoverNotes,setHandoverNotes]=useState('');
  // Active personal locks tied specifically to this permit
  const permitPersonalLocks = useMemo(() => {
    const byLock = new Map<
      Id,
      {
        lockId: Id;
        serial: string;
        holderAccountId: Id;
        holderDisplayName: string;
        deviceIds: Set<Id>;
      }
    >();
    for (const claim of Object.values(snapshot.claims)) {
      if (claim.releasedAt || claim.permitId !== permit.id) continue;
      const pl = snapshot.personalLocks[claim.personalLockId];
      const eq = snapshot.equipmentLocks[claim.equipmentLockId];
      if (!pl || pl.removedAt || !eq || eq.removedAt) continue;
      let entry = byLock.get(pl.id);
      if (!entry) {
        entry = {
          lockId: pl.id,
          serial: pl.serial,
          holderAccountId: pl.holderAccountId,
          holderDisplayName: pl.holderDisplayName,
          deviceIds: new Set<Id>(),
        };
        byLock.set(pl.id, entry);
      }
      entry.deviceIds.add(eq.deviceId);
    }
    return Array.from(byLock.values()).map((x) => ({
      ...x,
      deviceIds: Array.from(x.deviceIds),
    }));
  }, [snapshot.claims, snapshot.personalLocks, snapshot.equipmentLocks, permit.id]);

  const currentUserHoldsLock = useMemo(
    () => permitPersonalLocks.some((l) => l.holderAccountId === currentUser.accountId),
    [permitPersonalLocks, currentUser.accountId],
  );

  // Tab 2: OSHA 1910.147(e)(3) Emergency Lock Removal inputs
  const defaultTargetLock = useMemo(
    () =>
      permitPersonalLocks.find((l) => l.holderAccountId !== currentUser.accountId)?.lockId ??
      permitPersonalLocks[0]?.lockId ??
      '',
    [permitPersonalLocks, currentUser.accountId],
  );
  const [targetLockId, setTargetLockId] = useState<Id>(defaultTargetLock);
  const [verifiedOffSite, setVerifiedOffSite] = useState<boolean>(false);
  const [returnToWorkHold, setReturnToWorkHold] = useState<boolean>(false);
  const [contactAttemptLog, setContactAttemptLog] = useState<string>('');
  const [witnessName, setWitnessName] = useState<string>('');
  const [statutoryJustification, setStatutoryJustification] = useState<string>('');

  useEffect(() => {
    if (!permitPersonalLocks.some((l) => l.lockId === targetLockId)) {
      setTargetLockId(defaultTargetLock);
    }
  }, [permitPersonalLocks, targetLockId, defaultTargetLock]);

  const handleSubmitHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanIncomingId = incomingAccountId.trim();
    const cleanIncomingName = incomingDisplayName.trim();
    const cleanNotes = handoverNotes.trim();
    if (!cleanIncomingId || !cleanIncomingName || !cleanNotes) return;

    setBusy(true);
    setFeedback(null);
    try {
      const res = await callResolver('performShiftHandover', {
        siteId: snapshot.siteId,
        permitId: permit.id,
        incomingAccountId: cleanIncomingId,
        incomingDisplayName: cleanIncomingName,
        incomingLockSerial: incomingLockSerial.trim() || undefined,
        handoverNotes: cleanNotes,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('handover'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setFeedback({
          tone: 'success',
          text: `Atomic OSHA 1910.147(f)(4) shift handover completed: ${currentUser.displayName} → ${cleanIncomingName} (zero-gap N → N+1 → N continuity logged).`,
        });
      } else {
        setFeedback({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitE3 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !e3Ready) return;
    const combinedContactLog = statutoryJustification.trim()
      ? `${contactAttemptLog.trim()} | Statutory Justification: ${statutoryJustification.trim()}`
      : contactAttemptLog.trim();

    setBusy(true);
    setFeedback(null);
    try {
      const res = await callResolver('emergencyRemoveLock', {
        siteId: snapshot.siteId,
        permitId: permit.id,
        personalLockId: targetLockId,
        verifiedOffSite,
        contactAttemptLog: combinedContactLog,
        returnToWorkNotificationHold: returnToWorkHold,
        witnessName: witnessName.trim(),
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('e3-remove'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setFeedback({
          tone: 'warning',
          text: `OSHA 1910.147(e)(3) Emergency Lock Removal committed to immutable SHA-256 ledger. Return-to-work notification hold is active.`,
        });
        setContactAttemptLog('');
        setStatutoryJustification('');
        setVerifiedOffSite(false);
      } else {
        setFeedback({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const e3Ready =
    permit.phase !== 'WORK_ACTIVE' &&
    permit.coordinatorId===currentUser.accountId && permitPersonalLocks.some(l=>l.lockId===targetLockId && l.holderAccountId!==currentUser.accountId && l.holderAccountId!=='restricted') &&
    verifiedOffSite &&
    returnToWorkHold &&
    contactAttemptLog.trim().length >= 8 &&
    witnessName.trim().length >= 2 &&
    statutoryJustification.trim().length >= 8;

  return (
    <Dialog title="OSHA 1910.147 Shift Handover and Emergency Lock Removal" close={onClose}>
      <div data-testid="handover-e3-modal">
        <div className="ze-row">
          <div>
            <h3 className="ze-brand-title">
              OSHA 1910.147 Shift Handover &amp; Absent-Worker E3 Exception
            </h3>
            <p className="ze-help-text ze-mono">
              Permit {permit.issueKey} · Equipment {permit.scope.targetNodeId} · Phase {human(permit.phase)}
            </p>
          </div>
        </div>

        <div className="ze-row-wrap">
          <button
            type="button"
            className="ze-tab-btn"
            aria-pressed={activeTab === 'handover'}
            onClick={() => {
              setActiveTab('handover');
              setFeedback(null);
            }}
          >
            1. Shift Handover — 1910.147(f)(4)
          </button>
          <button
            type="button"
            className="ze-tab-btn"
            aria-pressed={activeTab === 'e3'}
            onClick={() => {
              setActiveTab('e3');
              setFeedback(null);
            }}
          >
            2. Emergency Lock Removal — 1910.147(e)(3)
          </button>
        </div>

        {feedback && (
          <div className="ze-card" data-tone={feedback.tone}>
            <span className="ze-mono">{prose(feedback.text)}</span>
          </div>
        )}

        {activeTab === 'handover' ? (
          <form className="ze-col" onSubmit={(e) => void handleSubmitHandover(e)}>
            <div className="ze-card" data-tone="rovo">
              <div className="ze-card-title">
                <span>Atomic Zero-Gap Continuity (N → N+1 → N)</span>
                <span className="ze-pill" data-tone="verified">29 CFR 1910.147(f)(4)</span>
              </div>
              <p className="ze-help-text">
                Releasing an outgoing worker&apos;s padlock before the oncoming worker locks on creates an illegal zero-lock exposure window. ZeroEnergy performs an atomic CAS swap: incoming worker&apos;s padlock is affixed first (<strong>N → N+1</strong>), then outgoing worker&apos;s padlock is released (<strong>N+1 → N</strong>) inside one SHA-256 ledger block.
              </p>
            </div>

            {!currentUserHoldsLock && (
              <div className="ze-card" data-tone="warning">
                <span className="ze-mono">
                  Current operator ({currentUser.displayName}) does not hold an active personal lock on {permit.issueKey}. Affix your padlock first to execute outgoing shift relief.
                </span>
              </div>
            )}

            <div className="ze-row-wrap">
              <small>Quick-pick relief crew:</small>
              <button
                type="button"
                onClick={() => {
                  setIncomingAccountId('crew-shift-b-elena');
                  setIncomingDisplayName('Elena Rostova');
                  setIncomingLockSerial('PAD-SHFT-B1');
                  setHandoverNotes('Outgoing Shift A isolation verified; Bus A & glycol valves remain locked.');
                }}
              >
                Elena Rostova · Shift B Lead
              </button>
              <button
                type="button"
                onClick={() => {
                  setIncomingAccountId('crew-shift-b-marcus');
                  setIncomingDisplayName('Marcus Thorne');
                  setIncomingLockSerial('PAD-SHFT-B2');
                  setHandoverNotes('Relief briefing complete; continuing mechanical seal inspection.');
                }}
              >
                Marcus Thorne · Cooling Tech
              </button>
            </div>

            <div className="ze-grid-2">
              <div className="ze-form-field">
                <label className="ze-field-label" htmlFor="ze-handover-id">
                  Incoming Authorized Worker Account ID
                </label>
                <input
                  id="ze-handover-id"
                  type="text"
                  className="ze-input ze-mono"
                  value={incomingAccountId}
                  onChange={(e) => setIncomingAccountId(e.target.value)}
                  placeholder=""
                  required
                />
              </div>
              <div className="ze-form-field">
                <label className="ze-field-label" htmlFor="ze-handover-name">
                  Incoming Worker Display Name
                </label>
                <input
                  id="ze-handover-name"
                  type="text"
                  className="ze-input"
                  value={incomingDisplayName}
                  onChange={(e) => setIncomingDisplayName(e.target.value)}
                  placeholder=""
                  required
                />
              </div>
            </div>

            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-handover-serial">
                Incoming Padlock Serial (Optional)
              </label>
              <input
                id="ze-handover-serial"
                type="text"
                className="ze-input ze-mono"
                value={incomingLockSerial}
                onChange={(e) => setIncomingLockSerial(e.target.value)}
                placeholder="Auto-generated if blank (e.g. PAD-SHFT-B1)"
              />
            </div>

            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-handover-notes">
                Shift Relief Briefing Notes
              </label>
              <textarea
                id="ze-handover-notes"
                className="ze-textarea"
                rows={3}
                value={handoverNotes}
                onChange={(e) => setHandoverNotes(e.target.value)}
                required
              />
            </div>

            <div className="ze-row">
              <span className="ze-help-text">
                Outgoing: <strong>{currentUser.displayName}</strong> → Incoming:{' '}
                <strong>{incomingDisplayName || '—'}</strong>
              </span>
              <button
                type="submit"
                className="ze-btn"
                data-variant="primary"
                disabled={
                  busy ||
                  !currentUserHoldsLock ||
                  !incomingAccountId.trim() ||
                  incomingAccountId.trim() === currentUser.accountId ||
                  !incomingDisplayName.trim() ||
                  !handoverNotes.trim()
                }
              >
                {busy ? 'Executing Atomic Swap…' : 'Complete Zero-Gap Shift Handover'}
              </button>
            </div>

            {(permit.handoverHistory?.length ?? 0) > 0 && (
              <section className="ze-card">
                <div className="ze-card-title">
                  <span>Recorded Shift Handovers ({permit.handoverHistory?.length})</span>
                </div>
                {permit.handoverHistory?.map((h) => (
                  <div key={h.id} className="ze-help-text ze-mono">
                    {utc(h.completedAt)}: {h.outgoingDisplayName} → {h.incomingDisplayName} ({h.incomingLockSerial}) · Zero-Gap {h.zeroGapProven ? '✓' : '✗'}
                  </div>
                ))}
              </section>
            )}
          </form>
        ) : (
          <form className="ze-col" onSubmit={(e) => void handleSubmitE3(e)}>
            <div className="ze-card" data-tone="danger">
              <div className="ze-card-title">
                <span>Statutory Absent-Worker Lock Removal Exception</span>
                <span className="ze-pill" data-tone="danger">29 CFR 1910.147(e)(3)</span>
              </div>
              <p className="ze-help-text">
                Only a supervisor may authorize removal of an absent worker&apos;s padlock after all three checks. The audit ledger records the E3 removal.
              </p>
              {permit.phase === 'WORK_ACTIVE' && (
                <p className="ze-field-error" data-testid="e3-work-active-block">
                  Work is active on {permit.issueKey}. Stop work and request clearance before emergency lock removal.
                </p>
              )}
            </div>

            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-e3-lock">
                Target Absent Worker&apos;s Padlock
              </label>
              {permitPersonalLocks.length > 0 ? (
                <select
                  id="ze-e3-lock"
                  className="ze-select ze-mono"
                  value={targetLockId}
                  onChange={(e) => setTargetLockId(e.target.value)}
                >
                  {permitPersonalLocks.map((lk) => (
                    <option key={lk.lockId} value={lk.lockId}>
                      {lk.serial} — {lk.holderDisplayName} (Devices: {lk.deviceIds.join(', ')})
                    </option>
                  ))}
                </select>
              ) : (
                <span className="ze-help-text">
                  No active personal padlocks exist on permit {permit.issueKey}.
                </span>
              )}
            </div>

            {/* 3-Gate Statutory Checklist */}
            <div className="ze-card">
              <div className="ze-card-title">
                <span>Mandatory 3-Gate OSHA 1910.147(e)(3) Verification</span>
              </div>

              <label className="ze-row-wrap">
                <input
                  type="checkbox"
                  checked={verifiedOffSite}
                  onChange={(e) => setVerifiedOffSite(e.target.checked)}
                />
                <span>
                  <strong>Gate 1:</strong> Verified absent worker is physically off-site and clear of all hazardous energy zones.
                </span>
              </label>

              <div className="ze-form-field">
                <label className="ze-field-label" htmlFor="ze-e3-contact">
                  Gate 2: Contact Attempt Log (Phone / Radio / Badge Gate Audit)
                </label>
                <input
                  id="ze-e3-contact"
                  type="text"
                  className="ze-input"
                  value={contactAttemptLog}
                  onChange={(e) => setContactAttemptLog(e.target.value)}
                  placeholder="e.g. Called mobile 02:14 & 02:25, security badge exit confirmed 01:40 UTC"
                  required
                />
              </div>

              <div className="ze-grid-2">
                <div className="ze-form-field">
                  <label className="ze-field-label" htmlFor="ze-e3-witness">
                    Supervisor Witness Name
                  </label>
                  <input
                    id="ze-e3-witness"
                    type="text"
                    className="ze-input"
                    value={witnessName}
                    onChange={(e) => setWitnessName(e.target.value)}
                    placeholder="e.g. Samira K., Area Safety Officer"
                    required
                  />
                </div>
                <div className="ze-form-field">
                  <label className="ze-field-label" htmlFor="ze-e3-justification">
                    Statutory Justification
                  </label>
                  <input
                    id="ze-e3-justification"
                    type="text"
                    className="ze-input"
                    value={statutoryJustification}
                    onChange={(e) => setStatutoryJustification(e.target.value)}
                    placeholder="e.g. Required to restore cooling bus after clearance verification"
                    required
                  />
                </div>
              </div>

              <label className="ze-row-wrap">
                <input
                  type="checkbox"
                  checked={returnToWorkHold}
                  onChange={(e) => setReturnToWorkHold(e.target.checked)}
                />
                <span>
                  <strong>Gate 3:</strong> Place return-to-work notification hold ensuring the absent worker is informed before resuming work.
                </span>
              </label>
            </div>

            <div className="ze-row">
              <span className="ze-help-text">
                Supervisor: <strong>{currentUser.displayName}</strong>
              </span>
              <button
                type="submit"
                className="ze-btn"
                data-variant="danger"
                disabled={busy || !e3Ready}
              >
                {busy ? 'Recording E3 Removal…' : 'Execute OSHA 1910.147(e)(3) Lock Removal'}
              </button>
            </div>

            {(permit.emergencyRemovals?.length ?? 0) > 0 && (
              <section className="ze-card" data-tone="warning">
                <div className="ze-card-title">
                  <span>Recorded E3 Emergency Removals ({permit.emergencyRemovals?.length})</span>
                </div>
                {permit.emergencyRemovals?.map((rem) => (
                  <div key={rem.id} className="ze-help-text ze-mono">
                    {utc(rem.removedAt)}: Removed {rem.removedLockSerial} ({rem.absentHolderDisplayName}) · Witness: {rem.witnessName} · Return hold: {rem.acknowledgedAt ? 'Acknowledged' : rem.returnToWorkNotificationHold ? 'Active' : 'None'}
                  </div>
                ))}
              </section>
            )}
          </form>
        )}
      </div>
    </Dialog>
  );
}
