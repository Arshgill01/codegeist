import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  Id,
  MeterEvidence,
  Permit,
  RunbookMode,
  RunbookStep,
  SwitchingRunbook,
} from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import { callResolver } from '../bridge';
import {
  formatShortHash,
  isExactZeroReading,
} from '../utils/cryptoAndFormat';

export interface RunbookAndCertificateModalProps {
  site: SiteViewPayload;
  targetNodeId: Id;
  permit?: Permit;
  initialTab?: 'runbook' | 'certificate';
  onClose: () => void;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function triggerClientBlobDownload(filename: string, mimeType: string, content: string): void {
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

/**
 * Generates deterministic 16x16 verification cells from a 64-char SHA-256 hex digest (256 bits).
 */
export function buildSha256MatrixCells(hashHex: string): Array<{ row: number; col: number }> {
  const normalized = (hashHex || '').toLowerCase().replace(/[^0-9a-f]/g, '').padEnd(64, '0').slice(0, 64);
  const cells: Array<{ row: number; col: number }> = [];
  for (let i = 0; i < 64; i += 1) {
    const nibble = parseInt(normalized[i], 16);
    for (let bit = 0; bit < 4; bit += 1) {
      const idx = i * 4 + bit;
      const row = Math.floor(idx / 16);
      const col = idx % 16;
      const isCornerFinder =
        (row < 3 && col < 3) ||
        (row < 3 && col >= 13) ||
        (row >= 13 && col < 3);
      const active = isCornerFinder
        ? row === 0 || row === 2 || row === 13 || row === 15 || col === 0 || col === 2 || col === 13 || col === 15 || (row === 1 && col === 1) || (row === 1 && col === 14) || (row === 14 && col === 1)
        : ((nibble >> (3 - bit)) & 1) === 1;
      if (active) {
        cells.push({ row, col });
      }
    }
  }
  return cells;
}

interface CertificateSummaryData {
  site: SiteViewPayload;
  targetNodeId: Id;
  permit?: Permit;
  runbook: SwitchingRunbook | null;
}

function collectCertificateLockEntries(site: SiteViewPayload, targetNodeId: Id, permit?: Permit) {
  const { snapshot, deviceLocks } = site;
  const deviceIds = new Set<Id>();
  if (permit) {
    for (const id of permit.scope.mandatoryDeviceIds) deviceIds.add(id);
    for (const req of permit.isolationRequirements) deviceIds.add(req.deviceId);
  }
  if (deviceLocks[targetNodeId]) {
    deviceIds.add(targetNodeId);
  }
  const byLockId = new Map<
    Id,
    {
      lockId: Id;
      serial: string;
      holderDisplayName: string;
      issueKeys: Set<string>;
      deviceIds: Set<Id>;
      appliedAt: string;
      boxId: Id;
    }
  >();

  for (const devId of deviceIds) {
    const summary = deviceLocks[devId];
    if (!summary) continue;
    for (const pl of summary.activePersonalLocks) {
      const fullLock = snapshot.personalLocks[pl.lockId];
      let rec = byLockId.get(pl.lockId);
      if (!rec) {
        rec = {
          lockId: pl.lockId,
          serial: pl.serial,
          holderDisplayName: pl.holderDisplayName,
          issueKeys: new Set<string>(),
          deviceIds: new Set<Id>(),
          appliedAt: fullLock?.appliedAt ?? snapshot.turnaroundAnchorIso,
          boxId: fullLock?.boxId ?? 'LOCKBOX',
        };
        byLockId.set(pl.lockId, rec);
      }
      for (const ik of pl.issueKeys) rec.issueKeys.add(ik);
      rec.deviceIds.add(devId);
    }
  }
  return Array.from(byLockId.values()).map((r) => ({
    ...r,
    issueKeys: Array.from(r.issueKeys),
    deviceIds: Array.from(r.deviceIds),
  }));
}

function collectCertificateMeters(site: SiteViewPayload, targetNodeId: Id, permit?: Permit) {
  const { snapshot } = site;
  const meterIds = new Set<Id>(permit?.scope.requiredMeterIds ?? []);
  if (meterIds.size === 0) {
    for (const m of snapshot.topology.meters) {
      if (m.nodeId === targetNodeId || m.covers.some((c) => c.nodeId === targetNodeId)) {
        meterIds.add(m.id);
      }
    }
  }
  return snapshot.topology.meters
    .filter((m) => meterIds.has(m.id))
    .map((meter) => {
      const records = snapshot.meters[meter.id] ?? [];
      const latest: MeterEvidence | undefined = records[records.length - 1];
      return { meter, latest };
    });
}

/**
 * Generates a standalone zero-egress OSHA 29 CFR 1910.147 DANGER — DO NOT OPERATE Lockout Tag (.svg).
 */
export function buildLockoutTagSvg(data: CertificateSummaryData): string {
  const { site, targetNodeId, permit, runbook } = data;
  const { snapshot } = site;
  const targetNode = snapshot.topology.nodes.find((n) => n.id === targetNodeId);
  const evalRec = permit ? site.permitEvaluations[permit.id] : undefined;
  const activeLocks = collectCertificateLockEntries(site, targetNodeId, permit);
  const meterRows = collectCertificateMeters(site, targetNodeId, permit);
  const cells = buildSha256MatrixCells(site.headEventHash);

  const equipmentLine = `${targetNodeId} — ${targetNode?.label ?? 'Facility Equipment'}`.slice(0, 42);
  const ratingLine = `${targetNode?.ratedLabel ?? targetNode?.kind ?? 'EQUIPMENT'} · Zone ${(targetNode?.zoneIds ?? []).join(', ') || 'SITE'}`.slice(0, 46);
  const permitLine = permit ? `${permit.issueKey} (${evalRec?.effectiveState ?? permit.phase})` : 'NO PERMIT BOUND';
  const isolatorList = (
    runbook?.requiredIsolatorIds ??
    permit?.scope.mandatoryDeviceIds ??
    []
  ).join(', ') || 'See Cut-Set';
  const zeroStatus = evalRec?.zeroEnergyVerified ? '0.0 ZERO-ENERGY VERIFIED' : 'VERIFICATION REQUIRED';
  const zeroColor = evalRec?.zeroEnergyVerified ? '#1F845A' : '#B86E00';
  const meterSummary = meterRows.length > 0
    ? meterRows
        .map((r) => `${r.meter.id}:${r.latest ? `${r.latest.reading}${r.meter.unit}` : 'PENDING'}`)
        .join(' | ')
        .slice(0, 48)
    : 'No meters required';

  const gridRects = cells
    .map((c) => `<rect x="${236 + c.col * 6}" y="${438 + c.row * 6}" width="5.2" height="5.2" fill="#111111" />`)
    .join('');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 600" width="360" height="600" role="img" aria-label="OSHA 29 CFR 1910.147 DANGER Lockout Tag">',
    '<rect x="6" y="6" width="348" height="588" rx="14" fill="#FFFFFF" stroke="#111111" stroke-width="5" />',
    '<circle cx="180" cy="30" r="11" fill="#F1F3F5" stroke="#111111" stroke-width="3.5" />',
    '<rect x="20" y="52" width="320" height="96" rx="8" fill="#111111" />',
    '<ellipse cx="180" cy="100" rx="136" ry="38" fill="#C92A2A" stroke="#FFFFFF" stroke-width="4" />',
    '<text x="180" y="112" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="38" font-weight="900" letter-spacing="4" fill="#FFFFFF">DANGER</text>',
    '<rect x="20" y="156" width="320" height="36" rx="4" fill="#C92A2A" />',
    '<text x="180" y="180" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="18" font-weight="800" letter-spacing="1.5" fill="#FFFFFF">DO NOT OPERATE</text>',
    '<text x="180" y="210" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="11" font-weight="700" fill="#111111">OSHA 29 CFR 1910.147 / NFPA 70E LOCKOUT TAG</text>',
    '<line x1="20" y1="220" x2="340" y2="220" stroke="#111111" stroke-width="2" />',
    '<text x="24" y="240" font-family="monospace" font-size="10" font-weight="700" fill="#44546F">EQUIPMENT NAMEPLATE</text>',
    `<text x="24" y="258" font-family="monospace" font-size="13" font-weight="800" fill="#111111">${escapeXml(equipmentLine)}</text>`,
    `<text x="24" y="274" font-family="monospace" font-size="10.5" fill="#44546F">${escapeXml(ratingLine)}</text>`,
    '<text x="24" y="298" font-family="monospace" font-size="10" font-weight="700" fill="#44546F">PERMIT &amp; FACILITY</text>',
    `<text x="24" y="315" font-family="monospace" font-size="12" font-weight="800" fill="#111111">${escapeXml(permitLine.slice(0, 44))}</text>`,
    `<text x="24" y="331" font-family="monospace" font-size="10" fill="#44546F">${escapeXml(`${snapshot.topology.name} (rev ${snapshot.revision})`.slice(0, 48))}</text>`,
    '<text x="24" y="355" font-family="monospace" font-size="10" font-weight="700" fill="#44546F">ISOLATION CUT-SET &amp; LOCKS</text>',
    `<text x="24" y="372" font-family="monospace" font-size="11" font-weight="700" fill="#111111">Devices: ${escapeXml(isolatorList.slice(0, 38))}</text>`,
    `<text x="24" y="389" font-family="monospace" font-size="11" font-weight="700" fill="#111111">Active Personal Locks: ${activeLocks.length} (${escapeXml(activeLocks.map((l) => l.serial).join(', ').slice(0, 26) || 'NONE')})</text>`,
    `<rect x="20" y="400" width="320" height="26" rx="4" fill="${zeroColor}" />`,
    `<text x="180" y="417" text-anchor="middle" font-family="monospace" font-size="11.5" font-weight="800" fill="#FFFFFF">${escapeXml(zeroStatus)}</text>`,
    '<rect x="230" y="432" width="108" height="108" rx="4" fill="#FFFFFF" stroke="#111111" stroke-width="1.5" />',
    gridRects,
    '<text x="24" y="448" font-family="monospace" font-size="9.5" font-weight="700" fill="#44546F">METER PROOF</text>',
    `<text x="24" y="464" font-family="monospace" font-size="9.5" fill="#111111">${escapeXml(meterSummary.slice(0, 30))}</text>`,
    `<text x="24" y="480" font-family="monospace" font-size="9.5" fill="#111111">${escapeXml(meterSummary.slice(30, 60))}</text>`,
    '<text x="24" y="504" font-family="monospace" font-size="9.5" font-weight="700" fill="#44546F">SHA-256 LEDGER HEAD</text>',
    `<text x="24" y="520" font-family="monospace" font-size="10" font-weight="700" fill="#111111">#${site.eventCount} · ${escapeXml(site.headEventHash.slice(0, 16))}</text>`,
    `<text x="24" y="534" font-family="monospace" font-size="9" fill="#44546F">${escapeXml(site.headEventHash.slice(16, 40))}</text>`,
    '<line x1="20" y1="552" x2="340" y2="552" stroke="#111111" stroke-width="1.5" />',
    '<text x="180" y="570" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="9.5" font-weight="700" fill="#111111">ONLY THE AUTHORIZED WORKER WHO APPLIED THIS LOCK</text>',
    '<text x="180" y="584" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="9.5" font-weight="700" fill="#C92A2A">MAY REMOVE IT (29 CFR 1910.147(e)(3))</text>',
    '</svg>',
  ].join('\n');
}

/**
 * Generates a 100% self-contained, zero-egress printable HTML Group Lockbox Permit Certificate.
 * Uses inline HTML string attributes only (zero external URLs, zero external fonts, zero runtime stylesheet tags).
 */
export function buildPrintableCertificateHtml(data: CertificateSummaryData): string {
  const { site, targetNodeId, permit, runbook } = data;
  const { snapshot } = site;
  const targetNode = snapshot.topology.nodes.find((n) => n.id === targetNodeId);
  const evalRec = permit ? site.permitEvaluations[permit.id] : undefined;
  const activeLocks = collectCertificateLockEntries(site, targetNodeId, permit);
  const meterRows = collectCertificateMeters(site, targetNodeId, permit);
  const tagSvg = buildLockoutTagSvg(data);

  const tdBase = 'border:1px solid #C1C7D0;padding:6px 8px;';
  const tdMono = `${tdBase}font-family:monospace;`;
  const tdMonoBold = `${tdMono}font-weight:700;`;
  const tdMonoSm = `${tdMono}font-size:11px;`;
  const thStyle = `${tdBase}text-align:left;`;
  const kvKey = 'padding:4px 8px;border:1px solid #C1C7D0;background:#F4F5F7;font-weight:700;';
  const kvVal = 'padding:4px 8px;border:1px solid #C1C7D0;font-family:monospace;';
  const h2Style = 'font-size:14px;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid #172B4D;padding-bottom:4px;margin-top:20px;';
  const tblStyle = 'width:100%;border-collapse:collapse;font-size:12px;';

  const isoReqRows = (permit?.isolationRequirements ?? []).map((req) => {
    const obs = snapshot.observations[req.deviceId];
    const locks = site.deviceLocks[req.deviceId]?.lockCount ?? 0;
    return `<tr>
      <td style="${tdMonoBold}">${escapeXml(req.deviceId)}</td>
      <td style="${tdMono}">${escapeXml(req.purpose)}</td>
      <td style="${tdMono}">${escapeXml(req.requiredPosition)}</td>
      <td style="${tdMono}">${escapeXml(obs?.position ?? 'UNKNOWN')} ${obs && obs.fault !== 'NONE' ? `[FAULT: ${escapeXml(obs.fault)}]` : ''}</td>
      <td style="${tdMono}">${locks}</td>
    </tr>`;
  }).join('');

  const lockRowsHtml = activeLocks.length > 0
    ? activeLocks
        .map(
          (l) => `<tr>
            <td style="${tdMonoBold}">${escapeXml(l.serial)}</td>
            <td style="${tdBase}">${escapeXml(l.holderDisplayName)}</td>
            <td style="${tdMono}">${escapeXml(l.boxId)}</td>
            <td style="${tdMono}">${escapeXml(l.deviceIds.join(', '))}</td>
            <td style="${tdMono}">${escapeXml(l.issueKeys.join(', '))}</td>
            <td style="${tdMono}">${escapeXml(l.appliedAt)}</td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="6" style="${tdBase}color:#626F86;">No active personal padlocks recorded on this equipment scope.</td></tr>`;

  const meterRowsHtml = meterRows.length > 0
    ? meterRows
        .map(({ meter, latest }) => {
          const ldl = latest?.liveDeadLiveCheck;
          const ldlText = ldl
            ? `Pre: ${ldl.preTestLiveReading} ${ldl.unit} (${ldl.knownLiveSourceLabel}) -> Target: ${ldl.targetDeadReading} ${ldl.unit} -> Post: ${ldl.postTestLiveReading} ${ldl.unit}`
            : meter.unit === 'V'
              ? 'Not attached'
              : 'N/A (Pressure)';
          return `<tr>
            <td style="${tdMonoBold}">${escapeXml(meter.id)}</td>
            <td style="${tdBase}">${escapeXml(meter.label)}</td>
            <td style="${tdMonoBold}">${latest ? `${escapeXml(latest.reading)} ${escapeXml(latest.unit)}` : 'PENDING'}</td>
            <td style="${tdMono}">${escapeXml(latest?.instrumentId ?? '—')}</td>
            <td style="${tdMonoSm}">${escapeXml(ldlText)}</td>
            <td style="${tdMonoSm}">${escapeXml(latest?.verifiedByName ?? latest?.verifiedBy ?? '—')}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="6" style="${tdBase}color:#626F86;">No meter points mapped to this target scope.</td></tr>`;

  const runbookSteps: RunbookStep[] = runbook?.steps ?? [];
  const runbookRowsHtml = runbookSteps.length > 0
    ? runbookSteps
        .map((st) => {
          const badgeColor =
            st.intermediateProofStatus === 'VERIFIED_SAFE'
              ? '#1F845A'
              : st.intermediateProofStatus === 'BLOCKED'
                ? '#C92A2A'
                : '#B86E00';
          const badgeLabel =
            st.intermediateProofStatus === 'VERIFIED_SAFE'
              ? 'PROOF OK'
              : st.intermediateProofStatus === 'BLOCKED'
                ? 'BLOCKED'
                : 'UNKNOWN';
          return `<tr>
            <td style="${tdMonoBold}">#${st.stepNumber}</td>
            <td style="${tdMono}">${escapeXml(st.phase)}</td>
            <td style="${tdBase}"><strong>${escapeXml(st.actionTitle)}</strong><br/><span style="font-size:11px;color:#44546F;">${escapeXml(st.instruction)}</span></td>
            <td style="${tdMonoSm}">${escapeXml(st.oshaReference)}</td>
            <td style="${tdMonoBold}color:${badgeColor};">${badgeLabel}</td>
            <td style="${tdMonoSm}">${escapeXml(st.proofNote)}${st.witnessPaths.length > 0 ? `<br/>Witness: ${escapeXml(st.witnessPaths.join(' | '))}` : ''}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="6" style="${tdBase}color:#626F86;">Switching runbook not compiled; refer to Isolation Cut-Set table above.</td></tr>`;

  const handovers = permit?.handoverHistory ?? [];
  const e3Removals = permit?.emergencyRemovals ?? [];
  const continuityHtml =
    handovers.length > 0 || e3Removals.length > 0
      ? `<h2 style="${h2Style}">OSHA 1910.147(f)(4) Shift Handover &amp; (e)(3) Emergency Removal Audit</h2>
        <ul style="font-family:monospace;font-size:11px;padding-left:18px;">
          ${handovers.map((h) => `<li><strong>SHIFT HANDOVER (${escapeXml(h.completedAt)}):</strong> ${escapeXml(h.outgoingDisplayName)} &rarr; ${escapeXml(h.incomingDisplayName)} (Serial ${escapeXml(h.incomingLockSerial)}, Zero-Gap: ${h.zeroGapProven ? 'PROVEN' : 'UNPROVEN'}) — ${escapeXml(h.handoverNotes)}</li>`).join('')}
          ${e3Removals.map((r) => `<li><strong>EMERGENCY E3 REMOVAL (${escapeXml(r.removedAt)}):</strong> Removed ${escapeXml(r.removedLockSerial)} (${escapeXml(r.absentHolderDisplayName)}) by Supervisor ${escapeXml(r.supervisorDisplayName)}, Witness: ${escapeXml(r.witnessName)}, Off-Site Verified: ${r.verifiedOffSite ? 'YES' : 'NO'}, Return-To-Work Hold: ${r.returnToWorkNotificationHold ? 'ACTIVE' : 'NONE'} — ${escapeXml(r.contactAttemptLog)}</li>`).join('')}
        </ul>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>ZeroEnergy OSHA 1910.147 Lockout Certificate — ${escapeXml(permit?.issueKey ?? targetNodeId)}</title>
</head>
<body style="margin:0;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#172B4D;background:#FFFFFF;line-height:1.45;">
  <div style="max-width:960px;margin:0 auto;border:2px solid #172B4D;padding:20px;border-radius:8px;">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:20px;border-bottom:3px solid #C92A2A;padding-bottom:14px;">
      <div style="flex:1;">
        <div style="display:inline-block;background:#C92A2A;color:#FFFFFF;font-weight:800;font-size:12px;padding:4px 10px;border-radius:4px;letter-spacing:0.08em;">OSHA 29 CFR 1910.147 / NFPA 70E — GROUP LOCKBOX CERTIFICATE</div>
        <h1 style="margin:10px 0 4px 0;font-size:22px;">ZeroEnergy Permit-to-Work &amp; Lockout Verification Sheet</h1>
        <p style="margin:0;font-size:12px;color:#44546F;">Digital-Twin ePTW &amp; Group Lockbox Coordinator — Field physical lockout and live-dead-live testing remain mandatory prior to work.</p>
        <table style="${tblStyle}margin-top:12px;">
          <tr><td style="${kvKey}width:28%;">Facility / Site ID</td><td style="${kvVal}">${escapeXml(snapshot.topology.name)} (${escapeXml(snapshot.siteId)})</td></tr>
          <tr><td style="${kvKey}">Equipment Nameplate</td><td style="${kvVal}font-weight:700;">${escapeXml(targetNodeId)} — ${escapeXml(targetNode?.label ?? 'Equipment')} [${escapeXml(targetNode?.ratedLabel ?? targetNode?.kind ?? '')}]</td></tr>
          <tr><td style="${kvKey}">Jira Maintenance Permit</td><td style="${kvVal}">${permit ? `${escapeXml(permit.issueKey)} — ${escapeXml(permit.summary)}` : 'Unbound Equipment Audit'}</td></tr>
          <tr><td style="${kvKey}">Effective Safety State</td><td style="${kvVal}font-weight:700;">${escapeXml(evalRec?.effectiveState ?? permit?.phase ?? 'INSPECTION')} · Zero-Energy Verified: ${evalRec?.zeroEnergyVerified ? 'YES (0.0 CONFIRMED)' : 'NO'}</td></tr>
          <tr><td style="${kvKey}">Snapshot / Topology Hash</td><td style="${kvVal}font-size:11px;">Rev ${snapshot.revision} · Top ${escapeXml(snapshot.topologyHash.slice(0, 24))}…</td></tr>
          <tr><td style="${kvKey}">SHA-256 Audit Ledger Head</td><td style="${kvVal}font-size:11px;word-break:break-all;">Block #${site.eventCount} · ${escapeXml(site.headEventHash)}</td></tr>
        </table>
      </div>
      <div style="width:210px;flex-shrink:0;">
        ${tagSvg.replace('width="360" height="600"', 'width="210" height="350"')}
      </div>
    </div>

    <h2 style="${h2Style}">1. Mandatory Isolation Cut-Set &amp; Energy Dissipation</h2>
    <table style="${tblStyle}">
      <thead><tr style="background:#F4F5F7;"><th style="${thStyle}">Device</th><th style="${thStyle}">Purpose</th><th style="${thStyle}">Required Position</th><th style="${thStyle}">Observed Position</th><th style="${thStyle}">Active Locks</th></tr></thead>
      <tbody>${isoReqRows || `<tr><td colspan="5" style="${tdBase}color:#626F86;">Refer to compiled switching runbook steps below.</td></tr>`}</tbody>
    </table>

    <h2 style="${h2Style}">2. Group Lockbox Personal Padlock Roster (1910.147(f)(3))</h2>
    <table style="${tblStyle}">
      <thead><tr style="background:#F4F5F7;"><th style="${thStyle}">Lock Serial</th><th style="${thStyle}">Authorized Holder</th><th style="${thStyle}">Lockbox</th><th style="${thStyle}">Protected Devices</th><th style="${thStyle}">Permits</th><th style="${thStyle}">Applied At</th></tr></thead>
      <tbody>${lockRowsHtml}</tbody>
    </table>

    <h2 style="${h2Style}">3. Calibrated &quot;0.0&quot; Zero-Energy Meter &amp; NFPA 70E Live-Dead-Live Proof</h2>
    <table style="${tblStyle}">
      <thead><tr style="background:#F4F5F7;"><th style="${thStyle}">Meter</th><th style="${thStyle}">Test Point</th><th style="${thStyle}">Reading</th><th style="${thStyle}">Instrument Serial</th><th style="${thStyle}">Live-Dead-Live 3-Point Proof</th><th style="${thStyle}">Verified By</th></tr></thead>
      <tbody>${meterRowsHtml}</tbody>
    </table>

    <h2 style="${h2Style}">4. Ordered Switching &amp; Restoration Runbook (${escapeXml(runbook?.mode ?? 'BOTH')})</h2>
    <table style="${tblStyle}">
      <thead><tr style="background:#F4F5F7;"><th style="${thStyle}">Step</th><th style="${thStyle}">Phase</th><th style="${thStyle}">Action &amp; Field Instruction</th><th style="${thStyle}">OSHA Ref</th><th style="${thStyle}">Proof</th><th style="${thStyle}">Intermediate Verification Note</th></tr></thead>
      <tbody>${runbookRowsHtml}</tbody>
    </table>

    ${continuityHtml}

    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:24px;padding-top:14px;border-top:1px dashed #758195;font-size:11px;">
      <div><div style="border-bottom:1px solid #172B4D;height:28px;"></div><div style="margin-top:4px;color:#44546F;">Authorized Worker Signature / Badge #</div></div>
      <div><div style="border-bottom:1px solid #172B4D;height:28px;"></div><div style="margin-top:4px;color:#44546F;">Group Lockbox Coordinator Signature</div></div>
      <div><div style="border-bottom:1px solid #172B4D;height:28px;"></div><div style="margin-top:4px;color:#44546F;">Date / Time Verified (Field Sign-Off)</div></div>
    </div>
  </div>
</body>
</html>`;
}

export function RunbookAndCertificateModal({
  site,
  targetNodeId,
  permit,
  initialTab = 'runbook',
  onClose,
}: RunbookAndCertificateModalProps): React.ReactElement {
  const { snapshot } = site;
  const [activeTab, setActiveTab] = useState<'runbook' | 'certificate'>(initialTab);
  const [mode, setMode] = useState<RunbookMode>('BOTH');
  const [runbook, setRunbook] = useState<SwitchingRunbook | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const targetNode = useMemo(
    () => snapshot.topology.nodes.find((n) => n.id === targetNodeId),
    [snapshot.topology.nodes, targetNodeId],
  );
  const evalRec = permit ? site.permitEvaluations[permit.id] : undefined;

  const activeLocks = useMemo(
    () => collectCertificateLockEntries(site, targetNodeId, permit),
    [site, targetNodeId, permit],
  );
  const meterRows = useMemo(
    () => collectCertificateMeters(site, targetNodeId, permit),
    [site, targetNodeId, permit],
  );
  const shaCells = useMemo(
    () => buildSha256MatrixCells(site.headEventHash),
    [site.headEventHash],
  );

  const fetchRunbook = useCallback(async () => {
    setLoading(true);
    setErrorText(null);
    try {
      const res = await callResolver(
        'generateSwitchingRunbook',
        {
          siteId: snapshot.siteId,
          targetNodeId,
          mode,
          permitId: permit?.id,
        },
        { silent: true },
      );
      if (res.ok) {
        setRunbook(res.data);
      } else {
        setRunbook(null);
        setErrorText(res.message);
      }
    } finally {
      setLoading(false);
    }
  }, [snapshot.siteId, targetNodeId, mode, permit?.id]);

  useEffect(() => {
    void fetchRunbook();
  }, [fetchRunbook]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleDownloadHtmlCertificate = () => {
    const html = buildPrintableCertificateHtml({ site, targetNodeId, permit, runbook });
    const slug = (permit?.issueKey ?? targetNodeId).replace(/[^A-Za-z0-9_-]/g, '');
    const filename = `zeroenergy-osha-certificate-${slug}-rev${snapshot.revision}.html`;
    triggerClientBlobDownload(filename, 'text/html;charset=utf-8', html);
    setExportNotice(`Downloaded self-contained printable certificate ${filename} (zero external assets).`);
  };

  const handleDownloadLockoutTagSvg = () => {
    const svg = buildLockoutTagSvg({ site, targetNodeId, permit, runbook });
    const slug = (permit?.issueKey ?? targetNodeId).replace(/[^A-Za-z0-9_-]/g, '');
    const filename = `zeroenergy-danger-tag-${slug}-rev${snapshot.revision}.svg`;
    triggerClientBlobDownload(filename, 'image/svg+xml;charset=utf-8', svg);
    setExportNotice(`Downloaded vector OSHA DANGER Lockout Tag ${filename} (zero external assets).`);
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const stepTone = (status: RunbookStep['intermediateProofStatus']) =>
    status === 'VERIFIED_SAFE' ? 'verified' : status === 'BLOCKED' ? 'danger' : 'warning';

  const stepBadgeLabel = (status: RunbookStep['intermediateProofStatus']) =>
    status === 'VERIFIED_SAFE' ? 'PROOF ✓' : status === 'BLOCKED' ? 'BLOCKED ✗' : 'UNKNOWN ?';

  return (
    <div
      className="ze-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="OSHA 1910.147 Switching Runbook and Lockout Certificate"
      data-testid="runbook-certificate-modal"
    >
      <div className="ze-modal">
        <div className="ze-row">
          <div>
            <h3 className="ze-brand-title">
              📋 OSHA 1910.147 Runbook &amp; Lockout Tag / Certificate
            </h3>
            <p className="ze-help-text ze-mono">
              {targetNodeId} ({targetNode?.label ?? 'Equipment'})
              {permit ? ` · Permit ${permit.issueKey}` : ''} · Rev {snapshot.revision}
            </p>
          </div>
          <button type="button" className="ze-btn ze-btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {/* Modal View Switcher */}
        <div className="ze-row-wrap">
          <button
            type="button"
            className="ze-tab-btn"
            data-active={activeTab === 'runbook' ? 'true' : 'false'}
            onClick={() => setActiveTab('runbook')}
          >
            1. Ordered Switching Runbook
          </button>
          <button
            type="button"
            className="ze-tab-btn"
            data-active={activeTab === 'certificate' ? 'true' : 'false'}
            onClick={() => setActiveTab('certificate')}
          >
            2. OSHA Danger Tag &amp; Lockbox Certificate
          </button>
        </div>

        {activeTab === 'runbook' ? (
          <div className="ze-col">
            <div className="ze-row-wrap">
              <span className="ze-field-label">Sequence Mode:</span>
              {(['ISOLATE', 'RESTORE', 'BOTH'] as RunbookMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  className="ze-btn ze-btn-sm"
                  data-variant={mode === m ? 'primary' : 'default'}
                  onClick={() => setMode(m)}
                >
                  {m}
                </button>
              ))}
              {runbook && (
                <span
                  className="ze-pill"
                  data-tone={
                    runbook.status === 'PROVEN'
                      ? 'verified'
                      : runbook.status === 'CANNOT_PROVE'
                        ? 'danger'
                        : 'warning'
                  }
                >
                  {runbook.status} ({runbook.steps.length} STEPS)
                </span>
              )}
            </div>

            {loading && <div className="ze-skeleton-block" />}

            {!loading && errorText && (
              <div className="ze-card" data-tone="warning">
                <div className="ze-row">
                  <span className="ze-mono">{errorText}</span>
                  <button
                    type="button"
                    className="ze-btn ze-btn-sm"
                    onClick={() => void fetchRunbook()}
                  >
                    Retry
                  </button>
                </div>
              </div>
            )}

            {!loading && runbook && (
              <div className="ze-col">
                <div
                  className="ze-card"
                  data-tone={runbook.status === 'PROVEN' ? 'success' : 'danger'}
                >
                  <span className="ze-mono">{runbook.summary}</span>
                  <div className="ze-row-wrap">
                    <span className="ze-pill">
                      Isolators: {runbook.requiredIsolatorIds.join(', ') || 'None'}
                    </span>
                    <span className="ze-pill" data-tone="warning">
                      Bleeds: {runbook.requiredBleedIds.join(', ') || 'None'}
                    </span>
                    <span className="ze-pill" data-tone="fluid">
                      Meters: {runbook.requiredMeterIds.join(', ') || 'None'}
                    </span>
                  </div>
                  {runbook.blockingReasons.length > 0 && (
                    <div className="ze-col">
                      {runbook.blockingReasons.map((reason, idx) => (
                        <span key={idx} className="ze-field-error">
                          {reason}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Ordered Step 1..K Checklist */}
                <div className="ze-col" data-testid="runbook-steps-list">
                  {runbook.steps.map((step) => (
                    <div
                      key={`${step.phase}-${step.stepNumber}`}
                      className="ze-card"
                      data-tone={
                        step.intermediateProofStatus === 'BLOCKED'
                          ? 'danger'
                          : step.intermediateProofStatus === 'UNKNOWN'
                            ? 'warning'
                            : undefined
                      }
                    >
                      <div className="ze-row-wrap">
                        <span className="ze-mono">
                          <strong>Step #{step.stepNumber}</strong> · {step.actionTitle}
                        </span>
                        <div className="ze-row-wrap">
                          <span
                            className="ze-pill"
                            data-tone={step.phase === 'ISOLATE' ? 'fluid' : 'rovo'}
                          >
                            {step.phase}
                          </span>
                          <span className="ze-pill">{step.oshaReference}</span>
                          {step.requiresLiveDeadLive && (
                            <span className="ze-pill" data-tone="elec">
                              LIVE-DEAD-LIVE
                            </span>
                          )}
                          <span
                            className="ze-pill"
                            data-tone={stepTone(step.intermediateProofStatus)}
                          >
                            {stepBadgeLabel(step.intermediateProofStatus)}
                          </span>
                        </div>
                      </div>
                      <p className="ze-help-text">{step.instruction}</p>
                      <div className="ze-mono">
                        Proof Note: {step.proofNote}
                      </div>
                      {step.witnessPaths.length > 0 && (
                        <div className="ze-mono">
                          Witness: {step.witnessPaths.join(' | ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="ze-col" data-testid="osha-certificate-view">
            {/* Primary Forge CSP-Safe Client-Side Blob Export Controls */}
            <div className="ze-row-wrap">
              <button
                type="button"
                className="ze-btn"
                data-variant="primary"
                data-testid="download-certificate-html-btn"
                onClick={handleDownloadHtmlCertificate}
              >
                ⬇ Download Printable Certificate (.html)
              </button>
              <button
                type="button"
                className="ze-btn"
                data-variant="danger"
                data-testid="download-lockout-tag-svg-btn"
                onClick={handleDownloadLockoutTagSvg}
              >
                ⬇ Download Lockout Tag (.svg)
              </button>
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={handlePrint}
              >
                🖨 Print
              </button>
            </div>

            {exportNotice && (
              <div className="ze-card" data-tone="success">
                <span className="ze-mono">{exportNotice}</span>
              </div>
            )}

            {/* OSHA 29 CFR 1910.147 DANGER Tag + Verification Seal Preview */}
            <section className="ze-card" data-tone="danger">
              <div className="ze-row">
                <div className="ze-col">
                  <span className="ze-pill" data-tone="danger">
                    DANGER — DO NOT OPERATE · 29 CFR 1910.147
                  </span>
                  <strong className="ze-mono">
                    {targetNodeId} — {targetNode?.label ?? 'Equipment'} ({targetNode?.ratedLabel ?? targetNode?.kind ?? 'NODE'})
                  </strong>
                  <span className="ze-help-text ze-mono">
                    {snapshot.topology.name} · Zone {(targetNode?.zoneIds ?? []).join(', ') || '—'} ·{' '}
                    {permit ? `${permit.issueKey} (${evalRec?.effectiveState ?? permit.phase})` : 'Inspection Sheet'}
                  </span>
                </div>
                {/* Deterministic 16x16 SHA-256 Verification Grid SVG */}
                <svg
                  viewBox="0 0 112 112"
                  width="92"
                  height="92"
                  role="img"
                  aria-label="Deterministic SHA-256 ledger verification matrix"
                >
                  <rect x="2" y="2" width="108" height="108" rx="6" fill="#FFFFFF" stroke="#172B4D" strokeWidth="2" />
                  {shaCells.map((cell) => (
                    <rect
                      key={`${cell.row}-${cell.col}`}
                      x={8 + cell.col * 6}
                      y={8 + cell.row * 6}
                      width="5"
                      height="5"
                      fill="#172B4D"
                    />
                  ))}
                </svg>
              </div>
            </section>

            {/* Equipment Cut-Set & Active Personal Locks */}
            <div className="ze-grid-2">
              <section className="ze-card">
                <div className="ze-card-title">
                  <span>Isolation Cut-Set</span>
                  <span className="ze-pill" data-tone={evalRec?.zeroEnergyVerified ? 'verified' : 'warning'}>
                    {evalRec?.zeroEnergyVerified ? '0.0 VERIFIED ✓' : 'PENDING 0.0'}
                  </span>
                </div>
                <div className="ze-kv-list">
                  <span className="ze-kv-key">Isolators</span>
                  <span className="ze-kv-val">
                    {(runbook?.requiredIsolatorIds ?? permit?.scope.mandatoryDeviceIds ?? []).join(', ') || '—'}
                  </span>
                  <span className="ze-kv-key">Bleed / Vent</span>
                  <span className="ze-kv-val">
                    {(runbook?.requiredBleedIds ?? permit?.isolationRequirements.filter((r) => r.purpose === 'DISSIPATE').map((r) => r.deviceId) ?? []).join(', ') || 'None'}
                  </span>
                  <span className="ze-kv-key">Topology Hash</span>
                  <span className="ze-kv-val">{formatShortHash(snapshot.topologyHash, 14)}</span>
                  <span className="ze-kv-key">Ledger Head</span>
                  <span className="ze-kv-val">
                    #{site.eventCount} · {formatShortHash(site.headEventHash, 14)}
                  </span>
                </div>
              </section>

              <section className="ze-card">
                <div className="ze-card-title">
                  <span>Personal Lock Serials</span>
                  <span className="ze-pill" data-tone="rovo">
                    🔒 {activeLocks.length} ACTIVE
                  </span>
                </div>
                {activeLocks.length > 0 ? (
                  <div className="ze-col">
                    {activeLocks.map((lk) => (
                      <div key={lk.lockId} className="ze-row">
                        <span className="ze-mono">
                          {lk.serial} · {lk.holderDisplayName}
                        </span>
                        <span className="ze-pill" data-tone="rovo">
                          {lk.deviceIds.join(',')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="ze-help-text">No active personal locks on this equipment scope.</p>
                )}
              </section>
            </div>

            {/* Calibrated 0.0 & Live-Dead-Live Meter Evidence */}
            <section className="ze-card">
              <div className="ze-card-title">
                <span>Calibrated 0.0 &amp; NFPA 70E Live-Dead-Live Readings</span>
              </div>
              {meterRows.length > 0 ? (
                <div className="ze-col">
                  {meterRows.map(({ meter, latest }) => {
                    const isZero = Boolean(latest && isExactZeroReading(latest.reading));
                    return (
                      <div key={meter.id} className="ze-row-wrap">
                        <span className="ze-mono">
                          <strong>{meter.id}</strong> ({meter.label}):{' '}
                          {latest ? `${latest.reading} ${latest.unit}` : 'Pending'}
                        </span>
                        <span className="ze-pill" data-tone={isZero ? 'verified' : 'warning'}>
                          {isZero ? '0.0 CONFIRMED ✓' : 'UNVERIFIED'}
                        </span>
                        {latest?.instrumentId && (
                          <span className="ze-pill">{latest.instrumentId}</span>
                        )}
                        {latest?.liveDeadLiveCheck && (
                          <span className="ze-pill" data-tone="elec">
                            LDL: {latest.liveDeadLiveCheck.preTestLiveReading}→{latest.liveDeadLiveCheck.targetDeadReading}→{latest.liveDeadLiveCheck.postTestLiveReading} {latest.liveDeadLiveCheck.unit} ✓
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="ze-help-text">No meter points required for this equipment.</p>
              )}
            </section>

            {/* Full SHA-256 Audit Anchor */}
            <div className="ze-card">
              <span className="ze-field-label">Tamper-Evident SHA-256 Ledger Head Hash</span>
              <code className="ze-mono">{site.headEventHash}</code>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
