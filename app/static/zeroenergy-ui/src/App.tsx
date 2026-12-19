import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Id } from '../../../src/domain/zeroenergy/types';
import type {
  BootstrapResponse,
  SiteViewPayload,
} from '../../../src/handlers/resolverContract';
import {
  callResolver,
  onBridgeAlert,
  type BridgeAlert,
  type ResolvedSurfaceContext,
} from './bridge';
import { AutomationConfig } from './surfaces/AutomationConfig';
import { CommandModalView } from './surfaces/CommandModalView';
import { CommandStudio } from './surfaces/CommandStudio';
import { GadgetView } from './surfaces/GadgetView';
import { IssueContextView } from './surfaces/IssueContextView';
import { IssuePanelView } from './surfaces/IssuePanelView';
import {human,prose} from './utils/cryptoAndFormat';

export interface AppProps {
  surfaceContext: ResolvedSurfaceContext;
}

export function App(props: AppProps) {
  return <div className="ze-surface"><Surface {...props} /></div>;
}

function Surface({ surfaceContext }: AppProps): React.ReactElement {
  const [bootstrap, setBootstrap] = useState<BootstrapResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(surfaceContext.surface !== 'automationConfig');
  const [activeAlert, setActiveAlert] = useState<BridgeAlert | null>(null);
  const [retryCountdown, setRetryCountdown] = useState<number>(0);
  const request=useRef(0);
  const activeSiteIdRef = useRef<Id | undefined>(surfaceContext.siteId);

  const isAutomationSurface = surfaceContext.surface === 'automationConfig';

  const loadBootstrap = useCallback(
    async (explicitSiteId?: Id | null, options?: { preserveAlert?: boolean }) => {
      const token=++request.current;
      if (explicitSiteId === null) {
        activeSiteIdRef.current = undefined;
      }
      if (!isAutomationSurface) {
        setLoading(true);
      }
      const requestedSiteId =
        explicitSiteId === null
          ? undefined
          : (explicitSiteId ?? activeSiteIdRef.current ?? surfaceContext.siteId);
      const res = await callResolver(
        'getBootstrap',
        {
          projectKey: surfaceContext.projectKey,
          issueKey: surfaceContext.issueKey,
          siteId: requestedSiteId,
        },
        { silent: isAutomationSurface },
      );
      if(token!==request.current)return;
      if (!isAutomationSurface) {
        setLoading(false);
      }
      if (res.ok) {
        activeSiteIdRef.current = res.data.activeSite?.snapshot.siteId;
        if (!options?.preserveAlert) {
          setActiveAlert(null);
        }
        setBootstrap(res.data);
      }
    },
    [isAutomationSurface, surfaceContext.projectKey, surfaceContext.issueKey, surfaceContext.siteId],
  );

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const handleSiteUpdated = useCallback(
    (nextSite: SiteViewPayload, options?: { preserveAlert?: boolean }) => {
      activeSiteIdRef.current = nextSite.snapshot.siteId;
      if (!options?.preserveAlert) {
        setActiveAlert(null);
      }
      setBootstrap((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          activeSite: nextSite,
        };
      });
    },
    [],
  );

  // Subscribe to global bridge alerts (NEEDS_AUTHENTICATION, STALE_SNAPSHOT, GUARD_BLOCKED live meter, RATE_LIMITED, ROVO_FALLBACK)
  useEffect(() => {
    return onBridgeAlert((alert) => {
      const meterRefusal=alert.code==='EVIDENCE_IMPLAUSIBLE'||alert.details?.eventType==='METER_LIVE_DETECTED';
      // The form owns the structured refusal. Refresh the committed audit block without covering the inputs.
      setActiveAlert(meterRefusal?null:alert);
      if (alert.code === 'RATE_LIMITED' && alert.retryAfterSeconds) {
        setRetryCountdown(alert.retryAfterSeconds);
      }
      if (alert.code === 'STALE_SNAPSHOT') {
        void loadBootstrap(undefined, { preserveAlert: true });
      } else if (
        alert.code==='EVIDENCE_IMPLAUSIBLE' || alert.code === 'GUARD_BLOCKED' &&
        (alert.details?.eventType === 'METER_LIVE_DETECTED' ||
          alert.message.includes('METER_LIVE_DETECTED') ||
          alert.message.toUpperCase().includes('LIVE ENERGY'))
      ) {
        const sid = activeSiteIdRef.current;
        if (sid) {
          void callResolver('getSiteState', { siteId: sid, includeOutbox: true }, { silent: true }).then((res) => {
            if (res.ok && activeSiteIdRef.current===sid) {
              handleSiteUpdated(res.data, { preserveAlert: true });
            }
          });
        }
      }
    });
  }, [loadBootstrap, handleSiteUpdated]);

  // Countdown timer for HTTP 429 RATE_LIMITED Retry-After toast
  useEffect(() => {
    if (retryCountdown <= 0) return undefined;
    const timer = setInterval(() => {
      setRetryCountdown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryCountdown]);

  const alertBanner = activeAlert && (
    <div
      className="ze-banner ze-alert"
      data-tone={
        activeAlert.code === 'EVIDENCE_IMPLAUSIBLE' || activeAlert.code === 'NEEDS_AUTHENTICATION' || activeAlert.code === 'GUARD_BLOCKED'
          ? 'danger'
          : activeAlert.code === 'ROVO_FALLBACK'
            ? 'discovery'
            : 'warning'
      }
      role="status"
    >
      <div className="ze-col">
        <span className="ze-mono">
          {human(activeAlert.code)} · {prose(activeAlert.message)}
          {activeAlert.code === 'RATE_LIMITED' && retryCountdown > 0
            ? ` (Retry-After: ${retryCountdown}s)`
            : ''}
        </span>
        {activeAlert.rovoPrompt && (
          <span className="ze-mono">
            Prompt ready for ZeroEnergy Safety Officer (`zeroenergy-safety-officer`): &quot;{activeAlert.rovoPrompt}&quot;
          </span>
        )}
      </div>
      <div className="ze-row-wrap">
        {(activeAlert.code === 'NEEDS_AUTHENTICATION' || activeAlert.code === 'STALE_SNAPSHOT') && (
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="primary"
            onClick={() => {
              setActiveAlert(null);
              void loadBootstrap();
            }}
          >
            Retry &amp; Refresh
          </button>
        )}
        <button
          type="button"
          className="ze-btn ze-btn-sm"
          onClick={() => setActiveAlert(null)}
        >
          Dismiss
        </button>
      </div>
    </div>
  );

  if (surfaceContext.surface === 'automationConfig') {
    return (
      <>
        {alertBanner}
        <AutomationConfig
          bootstrap={bootstrap}
          moduleKey={surfaceContext.moduleKey}
          initialConfig={surfaceContext.automationConfig}
          initialInvalidInputs={surfaceContext.automationInvalidInputs}
          rawContext={surfaceContext.rawContext}
        />
      </>
    );
  }

  if (loading && !bootstrap) {
    return (
      <div className="ze-surface-compact ze-col">
        {alertBanner}
        <span role="status">Reading facility state…</span>
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <div className="ze-surface-compact ze-col">
        {alertBanner}
        <div className="ze-card" data-tone="danger">
          <strong className="ze-mono">Unable to load ZeroEnergy safety context.</strong>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="primary"
            onClick={() => void loadBootstrap()}
          >
            Retry Bootstrap
          </button>
        </div>
      </div>
    );
  }

  switch (surfaceContext.surface) {
    case 'global':
      return (
        <>
          {alertBanner}
          <CommandStudio
            bootstrap={bootstrap}
            initialView={surfaceContext.studioView}
            onRefreshBootstrap={loadBootstrap}
            onSiteUpdated={handleSiteUpdated}
          />
        </>
      );

    case 'project':
      return (
        <>
          {alertBanner}
          <CommandStudio
            bootstrap={bootstrap}
            initialView={surfaceContext.studioView}
            scopedProjectKey={
              surfaceContext.projectKey ?? (surfaceContext.inForgeIframe ? undefined : 'DC')
            }
            onRefreshBootstrap={loadBootstrap}
            onSiteUpdated={handleSiteUpdated}
          />
        </>
      );

    case 'issuePanel':
      return (
        <>
          {alertBanner}
          <IssuePanelView
            bootstrap={bootstrap}
            issueKey={
              surfaceContext.issueKey ?? (surfaceContext.inForgeIframe ? '' : 'DC-102')
            }
            onSiteUpdated={handleSiteUpdated}
          />
        </>
      );

    case 'issueContext':
      return (
        <>
          {alertBanner}
          <IssueContextView
            bootstrap={bootstrap}
            issueKey={
              surfaceContext.issueKey ?? (surfaceContext.inForgeIframe ? '' : 'DC-102')
            }
          />
        </>
      );

    case 'gadgetView':
      return (
        <>
          {alertBanner}
          <GadgetView
            bootstrap={bootstrap}
            editMode={false}
            configuredSiteId={String(surfaceContext.gadgetConfig?.siteId ?? 'all')}
            gadgetId={surfaceContext.gadgetId}
            onRefresh={() => loadBootstrap()}
          />
        </>
      );

    case 'gadgetEdit':
      return (
        <>
          {alertBanner}
          <GadgetView
            bootstrap={bootstrap}
            editMode={true}
            configuredSiteId={String(surfaceContext.gadgetConfig?.siteId ?? 'all')}
            gadgetId={surfaceContext.gadgetId}
            onRefresh={() => loadBootstrap()}
          />
        </>
      );

    case 'cmdBackfeed':
      return (
        <>
          {alertBanner}
          <CommandModalView
            bootstrap={bootstrap}
            initialTab="backfeed"
            onSiteUpdated={handleSiteUpdated}
          />
        </>
      );

    case 'cmdSimops':
      return (
        <>
          {alertBanner}
          <CommandModalView
            bootstrap={bootstrap}
            initialTab="simops"
            onSiteUpdated={handleSiteUpdated}
          />
        </>
      );
  }
}
