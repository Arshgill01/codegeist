import React, { useCallback, useEffect, useState } from 'react';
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

export interface AppProps {
  surfaceContext: ResolvedSurfaceContext;
}

export function App({ surfaceContext }: AppProps): React.ReactElement {
  const [bootstrap, setBootstrap] = useState<BootstrapResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [activeAlert, setActiveAlert] = useState<BridgeAlert | null>(null);
  const [retryCountdown, setRetryCountdown] = useState<number>(0);

  const loadBootstrap = useCallback(
    async (explicitSiteId?: Id) => {
      setLoading(true);
      const res = await callResolver('getBootstrap', {
        projectKey: surfaceContext.projectKey,
        issueKey: surfaceContext.issueKey,
        siteId: explicitSiteId ?? surfaceContext.siteId,
      });
      setLoading(false);
      if (res.ok) {
        setBootstrap(res.data);
      }
    },
    [surfaceContext.projectKey, surfaceContext.issueKey, surfaceContext.siteId],
  );

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  // Subscribe to global bridge alerts (NEEDS_AUTHENTICATION, STALE_SNAPSHOT, RATE_LIMITED, ROVO_FALLBACK)
  useEffect(() => {
    return onBridgeAlert((alert) => {
      setActiveAlert(alert);
      if (alert.code === 'RATE_LIMITED' && alert.retryAfterSeconds) {
        setRetryCountdown(alert.retryAfterSeconds);
      }
      if (alert.code === 'STALE_SNAPSHOT') {
        void loadBootstrap();
      }
    });
  }, [loadBootstrap]);

  // Countdown timer for HTTP 429 RATE_LIMITED Retry-After toast
  useEffect(() => {
    if (retryCountdown <= 0) return undefined;
    const timer = setInterval(() => {
      setRetryCountdown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryCountdown]);

  const handleSiteUpdated = useCallback((nextSite: SiteViewPayload) => {
    setBootstrap((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        activeSite: nextSite,
      };
    });
  }, []);

  const alertBanner = activeAlert && (
    <div
      className="ze-banner"
      data-tone={
        activeAlert.code === 'NEEDS_AUTHENTICATION' || activeAlert.code === 'GUARD_BLOCKED'
          ? 'danger'
          : activeAlert.code === 'ROVO_FALLBACK'
            ? 'discovery'
            : 'warning'
      }
      role="status"
    >
      <div className="ze-col">
        <span className="ze-mono">
          [{activeAlert.code}] {activeAlert.message}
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

  if (loading && !bootstrap) {
    return (
      <div className="ze-surface-compact ze-col">
        {alertBanner}
        <div className="ze-skeleton-block" />
        <div className="ze-skeleton-block" />
        <div className="ze-skeleton-block" />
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
            onRefreshBootstrap={loadBootstrap}
          />
        </>
      );

    case 'project':
      return (
        <>
          {alertBanner}
          <CommandStudio
            bootstrap={bootstrap}
            scopedProjectKey={surfaceContext.projectKey || 'DC'}
            onRefreshBootstrap={loadBootstrap}
          />
        </>
      );

    case 'issuePanel':
      return (
        <>
          {alertBanner}
          <IssuePanelView
            bootstrap={bootstrap}
            issueKey={surfaceContext.issueKey || 'DC-102'}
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
            issueKey={surfaceContext.issueKey || 'DC-102'}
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

    case 'automationConfig':
      return (
        <>
          {alertBanner}
          <AutomationConfig
            bootstrap={bootstrap}
            moduleKey={surfaceContext.moduleKey}
            initialConfig={surfaceContext.automationConfig}
          />
        </>
      );
  }
}
