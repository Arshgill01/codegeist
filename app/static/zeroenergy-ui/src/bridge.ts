/// <reference types="vite/client" />
import type { FullContext } from '@forge/bridge';
import type {
  ResolverErrorPayload,
  ResolverMethodMap,
  ResolverMethodName,
  ResolverResponse,
} from '../../../src/handlers/resolverContract';
import type { Id, SwitchAction } from '../../../src/domain/zeroenergy/types';
import { isValidId } from '../../../src/domain/zeroenergy/validation';

export type StudioView = {
  lens: 'backfeed' | 'simops';
  siteId?: Id;
  revision?: number;
  actions?: SwitchAction[];
  preview?: boolean;
};

export type ResolvedSurfaceKind =
  | 'global'
  | 'project'
  | 'issuePanel'
  | 'issueContext'
  | 'gadgetView'
  | 'gadgetEdit'
  | 'cmdBackfeed'
  | 'cmdSimops'
  | 'automationConfig';

export interface ResolvedSurfaceContext {
  surface: ResolvedSurfaceKind;
  inForgeIframe: boolean;
  moduleKey: string;
  projectKey?: string;
  issueKey?: string;
  issueId?: string;
  siteId?: Id;
  studioView?: StudioView;
  unboundPreview?: boolean;
  gadgetId?: string;
  gadgetConfig?: Record<string, unknown>;
  automationConfig?: Record<string, unknown>;
  automationInvalidInputs?: Record<string, string>;
  rawContext?: FullContext;
}

export interface BridgeAlert {
  id: string;
  code: ResolverErrorPayload['code'] | 'INFO' | 'ROVO_FALLBACK';
  message: string;
  retryAfterSeconds?: number;
  rovoPrompt?: string;
  details?: Record<string, unknown>;
}

type BridgeModule = typeof import('@forge/bridge');

export const inForgeIframe: boolean =
  typeof globalThis !== 'undefined' &&
  Boolean((globalThis as { __bridge?: { callBridge?: unknown } }).__bridge?.callBridge);

let cachedBridgePromise: Promise<BridgeModule> | null = null;
let cachedMockModulePromise: Promise<typeof import('./mockData')> | null = null;

async function loadMockInvoke(): Promise<(typeof import('./mockData'))['mockInvoke']> {
  if (inForgeIframe) {
    throw new Error('Standalone mockData runtime is disabled inside Forge Custom UI.');
  }
  if (!cachedMockModulePromise) {
    cachedMockModulePromise = import('./mockData');
  }
  const mod = await cachedMockModulePromise;
  return mod.mockInvoke;
}

async function loadForgeBridge(): Promise<BridgeModule> {
  if (!inForgeIframe) {
    throw new Error('Forge Custom UI bridge is not present in standalone mode.');
  }
  if (!cachedBridgePromise) {
    cachedBridgePromise = import('@forge/bridge');
  }
  return cachedBridgePromise;
}

type AlertListener = (alert: BridgeAlert) => void;
const alertListeners = new Set<AlertListener>();

export function onBridgeAlert(listener: AlertListener): () => void {
  alertListeners.add(listener);
  return () => {
    alertListeners.delete(listener);
  };
}

export function emitBridgeAlert(alert: Omit<BridgeAlert, 'id'>): void {
  const full: BridgeAlert = {
    ...alert,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  };
  for (const fn of alertListeners) {
    fn(full);
  }
}

export function makeCommandId(prefix = 'cmd'): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  return `${prefix}-${rand}`;
}

let disposeTheme: (() => void) | undefined

export async function enableForgeThemeWithFallback(timeoutMs = 150): Promise<void> {
  if (typeof document === 'undefined') return
  disposeTheme?.()
  const root = document.documentElement
  const system = window.matchMedia('(prefers-color-scheme: dark)')
  if (!inForgeIframe) {
    const query = new URLSearchParams(window.location.search).get('theme')
    if (query === 'light' || query === 'dark' || query === 'auto')
      root.setAttribute('data-color-mode', query)
  }
  const sync = () => {
    const mode = root.getAttribute('data-color-mode')
    const resolved = mode === 'light' || mode === 'dark'
      ? mode : system.matches ? 'dark' : 'light'
    if (root.getAttribute('data-ze-theme') !== resolved)
      root.setAttribute('data-ze-theme', resolved)
  }
  const observer = new MutationObserver(sync)
  observer.observe(root, { attributes: true, attributeFilter: ['data-color-mode'] })
  system.addEventListener('change', sync)
  disposeTheme = () => {
    observer.disconnect()
    system.removeEventListener('change', sync)
  }
  sync()
  if (!inForgeIframe) return
  let timer: number | undefined
  try {
    await Promise.race([
      loadForgeBridge().then(bridge => bridge.view.theme.enable()),
      new Promise<void>(resolve => { timer = window.setTimeout(resolve, timeoutMs) }),
    ])
  } catch {
    // Keep the local theme and continue observing the host.
  } finally {
    window.clearTimeout(timer)
    sync()
  }
}

if (import.meta.hot) import.meta.hot.dispose(() => disposeTheme?.());

const VALID_STANDALONE_SURFACES: ReadonlySet<string> = new Set<ResolvedSurfaceKind>([
  'global',
  'project',
  'issuePanel',
  'issueContext',
  'gadgetView',
  'gadgetEdit',
  'cmdBackfeed',
  'cmdSimops',
  'automationConfig',
]);

export function normalizeAutomationInvalidInputs(rawInvalid: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawInvalid) return out;

  if (Array.isArray(rawInvalid)) {
    for (const item of rawInvalid) {
      if (typeof item === 'string' && item.trim()) {
        out[item.trim()] = `Invalid value for ${item.trim()}.`;
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const field =
          typeof rec.field === 'string'
            ? rec.field
            : typeof rec.key === 'string'
              ? rec.key
              : typeof rec.name === 'string'
                ? rec.name
                : '';
        const message =
          typeof rec.message === 'string'
            ? rec.message
            : typeof rec.error === 'string'
              ? rec.error
              : field
                ? `Invalid value for ${field}.`
                : '';
        if (field && message) {
          out[field] = message;
        }
      }
    }
    return out;
  }

  if (typeof rawInvalid === 'object') {
    for (const [field, val] of Object.entries(rawInvalid as Record<string, unknown>)) {
      if (Array.isArray(val)) {
        const joined = val.map((v) => String(v ?? '').trim()).filter(Boolean).join('; ');
        if (joined) out[field] = joined;
      } else if (typeof val === 'string' && val.trim()) {
        out[field] = val.trim();
      } else if (val && typeof val === 'object') {
        const msg = (val as { message?: unknown }).message;
        if (typeof msg === 'string' && msg.trim()) {
          out[field] = msg.trim();
        } else {
          out[field] = `Invalid value for ${field}.`;
        }
      } else if (val === true) {
        out[field] = `Invalid value for ${field}.`;
      }
    }
  }
  return out;
}

export function extractAutomationExtensionData(ext: Record<string, unknown>): {
  inputs?: Record<string, unknown>;
  invalidInputs: Record<string, string>;
  actionKey?: string;
} {
  const dataObj =
    ext.data && typeof ext.data === 'object' && !Array.isArray(ext.data)
      ? (ext.data as Record<string, unknown>)
      : undefined;
  const nestedInputs =
    dataObj?.inputs && typeof dataObj.inputs === 'object' && !Array.isArray(dataObj.inputs)
      ? (dataObj.inputs as Record<string, unknown>)
      : undefined;
  const configObj =
    ext.config && typeof ext.config === 'object' && !Array.isArray(ext.config)
      ? (ext.config as Record<string, unknown>)
      : undefined;

  const errorsObj =
    ext.errors && typeof ext.errors === 'object' && !Array.isArray(ext.errors)
      ? (ext.errors as Record<string, unknown>)
      : undefined;
  const invalidInputs = normalizeAutomationInvalidInputs(errorsObj?.invalidInputs);

  const actionObj =
    ext.action && typeof ext.action === 'object' && !Array.isArray(ext.action)
      ? (ext.action as Record<string, unknown>)
      : undefined;
  const actionKey =
    typeof actionObj?.key === 'string'
      ? actionObj.key
      : typeof ext.actionKey === 'string'
        ? ext.actionKey
        : undefined;

  return {
    inputs: nestedInputs ?? dataObj ?? configObj,
    invalidInputs,
    actionKey,
  };
}

function studioView(params: URLSearchParams): StudioView | undefined {
  const lens = params.get('lens');
  if (lens !== 'backfeed' && lens !== 'simops') return;
  const siteId = params.get('siteId') || undefined;
  if (!params.has('revision')) return { lens, siteId };
  const revision = Number(params.get('revision'));
  if (!siteId || !Number.isSafeInteger(revision) || revision < 0) return;
  if (lens === 'simops') return { lens, siteId, revision, preview: params.get('preview') === '1' };
  const actions: SwitchAction[] = [];
  for (const op of params.get('actions')?.split(',') ?? []) {
    const [desiredPosition, deviceId, extra] = op.split(':');
    if (extra !== undefined || !isValidId(deviceId) || (desiredPosition !== 'OPEN' && desiredPosition !== 'CLOSED')) return;
    actions.push({ deviceId, desiredPosition });
  }
  return { lens, siteId, revision, actions };
}

export async function resolveSurfaceContext(): Promise<ResolvedSurfaceContext> {
  if (!inForgeIframe) {
    const params =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search)
        : new URLSearchParams();
    const rawSurface = params.get('surface') ?? 'global';
    const surface: ResolvedSurfaceKind = VALID_STANDALONE_SURFACES.has(rawSurface)
      ? (rawSurface as ResolvedSurfaceKind)
      : 'global';
    const unboundPreview = params.get('unbound') === '1';
    const defaultIssue =
      surface === 'issuePanel' || surface === 'issueContext'
        ? unboundPreview
          ? 'DC-199'
          : params.get('issueKey') || 'DC-102'
        : params.get('issueKey') || undefined;

    const moduleKeyMap: Record<ResolvedSurfaceKind, string> = {
      global: 'zeroenergy-studio',
      project: 'zeroenergy-project-studio',
      issuePanel: 'zeroenergy-issue-panel',
      issueContext: 'zeroenergy-issue-context',
      gadgetView: 'zeroenergy-readiness-gadget',
      gadgetEdit: 'zeroenergy-readiness-gadget',
      cmdBackfeed: 'ze-cmd-backfeed',
      cmdSimops: 'ze-cmd-simops',
      automationConfig: params.get('actionKey') || 'evaluate-permit-gate',
    };

    const rawSiteId = params.get('siteId');
    const standaloneSiteId =
      rawSiteId && rawSiteId !== 'all' ? rawSiteId : undefined;

    return {
      surface,
      inForgeIframe: false,
      moduleKey: moduleKeyMap[surface],
      projectKey: surface === 'project' ? params.get('projectKey') || 'DC' : params.get('projectKey') || undefined,
      issueKey: defaultIssue,
      siteId: standaloneSiteId,
      studioView: studioView(params),
      unboundPreview,
      gadgetId: params.get('gadgetId') || undefined,
      gadgetConfig: { siteId: rawSiteId || 'all' },
      automationConfig: {
        siteId: 'hall-4',
        equipmentId: 'P-201',
        deviceId: 'TB-1',
        desiredPosition: 'CLOSED',
        restoreTargetNodeId: 'R4',
        issueKey: moduleKeyMap.automationConfig==='inspect-audit-forensics'?'':'{{issue.key}}',
        requestedTransition: 'WORK_ACTIVE',
      },
      automationInvalidInputs: {},
    };
  }

  const bridge = await loadForgeBridge();
  const ctx = await bridge.view.getContext();
  const ext = (ctx.extension ?? {}) as Record<string, unknown>;
  const extType = String(ext.type ?? '');
  const entryPoint = String(ext.entryPoint ?? '');
  const rawModuleKey = String(ctx.moduleKey ?? '');
  const autoExt = extractAutomationExtensionData(ext);
  const moduleKey = autoExt.actionKey || rawModuleKey;

  const projectObj = (ext.project ?? {}) as Record<string, unknown>;
  const issueObj = (ext.issue ?? {}) as Record<string, unknown>;
  const projectKey = typeof projectObj.key === 'string' ? projectObj.key : undefined;
  const issueKey = typeof issueObj.key === 'string' ? issueObj.key : undefined;
  const issueId = typeof issueObj.id === 'string' ? issueObj.id : undefined;

  let surface: ResolvedSurfaceKind = 'global';
  if (extType === 'jira:projectPage' || moduleKey === 'zeroenergy-project-studio') {
    surface = 'project';
  } else if (extType === 'jira:issuePanel' || moduleKey === 'zeroenergy-issue-panel') {
    surface = 'issuePanel';
  } else if (extType === 'jira:issueContext' || moduleKey === 'zeroenergy-issue-context') {
    surface = 'issueContext';
  } else if (extType === 'jira:dashboardGadget' || moduleKey === 'zeroenergy-readiness-gadget') {
    surface = entryPoint === 'edit' ? 'gadgetEdit' : 'gadgetView';
  } else if (extType === 'jira:command' || moduleKey.startsWith('ze-cmd-')) {
    surface = moduleKey === 'ze-cmd-simops' ? 'cmdSimops' : 'cmdBackfeed';
  } else if (
    extType.includes('automation') ||
    extType.includes('action') ||
    moduleKey === 'evaluate-permit-gate' ||
    moduleKey === 'compute-safe-isolation' ||
    moduleKey === 'simulate-switch-action' ||
    moduleKey === 'optimize-simops-schedule' ||
    moduleKey === 'analyze-n1-resilience' ||
    moduleKey === 'inspect-audit-forensics' ||
    moduleKey === 'generate-switching-runbook'
  ) {
    surface = 'automationConfig';
  }

  const gadgetConfig = (ext.gadgetConfiguration as Record<string, unknown> | undefined) ?? undefined;
  const history = surface==='project'||surface==='global' ? await bridge.view.createHistory().catch(()=>undefined) : undefined;
  const params = new URLSearchParams(history?.location.search);
  const configuredSiteId =
    typeof gadgetConfig?.siteId === 'string' &&
    gadgetConfig.siteId.trim() !== '' &&
    gadgetConfig.siteId !== 'all'
      ? gadgetConfig.siteId
      : undefined;
  const gadgetId =
    typeof ext.gadgetId === 'string' && ext.gadgetId
      ? ext.gadgetId
      : typeof ctx.localId === 'string' && ctx.localId
        ? ctx.localId
        : undefined;

  return {
    surface,
    inForgeIframe: true,
    moduleKey,
    projectKey,
    issueKey,
    issueId,
    siteId: params.get('siteId') || configuredSiteId,
    studioView: studioView(params),
    gadgetId,
    gadgetConfig,
    automationConfig: autoExt.inputs,
    automationInvalidInputs: autoExt.invalidInputs,
    rawContext: ctx,
  };
}

let readOnly=false;
export function setStudioReadOnly(value:boolean){readOnly=value}
const reads=new Set<string>(['getBootstrap','getSiteState','getSiteHeadStatus','getReplayFrame','getAuditLedger','analyzeN1Resilience','generateSwitchingRunbook','computeMinCut','simulateSwitch','searchJiraIssues','exportTopology','inspectAuditForensics','listCompatibleProjects','testMcpTool','auditProposedMopSequence']);

export async function callResolver<M extends ResolverMethodName>(
  method: M,
  req: ResolverMethodMap[M]['req'],
  options?: { silent?: boolean },
): Promise<ResolverResponse<ResolverMethodMap[M]['res']>> {
  if(readOnly&&!reads.has(String(method))&&!(method==='optimizeSimops'&&'commit' in req&&req.commit===false)){
    return {ok:false,code:'GUARD_BLOCKED',message:'Return to Live to record changes.'};
  }
  if (!inForgeIframe) {
    const mockInvoke = await loadMockInvoke();
    const res = await mockInvoke(method, req);
    if (!res.ok && !options?.silent) {
      emitBridgeAlert({
        code: res.code,
        message: res.message,
        retryAfterSeconds: res.retryAfterSeconds,
        details: res.details,
      });
    }
    return res;
  }

  try {
    const bridge = await loadForgeBridge();
    const raw = await bridge.invoke<ResolverResponse<ResolverMethodMap[M]['res']>>(
      method,
      req as Record<string, unknown>,
    );

    const unwrapped: unknown =
      raw && typeof raw === 'object' && 'body' in raw && !('ok' in raw)
        ? (raw as { body: unknown }).body
        : raw;

    const response: ResolverResponse<ResolverMethodMap[M]['res']> =
      unwrapped && typeof unwrapped === 'object' && 'ok' in unwrapped
        ? (unwrapped as ResolverResponse<ResolverMethodMap[M]['res']>)
        : { ok: true, data: unwrapped as ResolverMethodMap[M]['res'] };

    if (!response.ok && !options?.silent) {
      emitBridgeAlert({
        code: response.code,
        message: response.message,
        retryAfterSeconds: response.retryAfterSeconds,
        details: response.details,
      });
    }
    return response;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const upper = msg.toUpperCase();
    const code: ResolverErrorPayload['code'] =
      upper.includes('NEEDS_AUTHENTICATION') || upper.includes('AUTH')
        ? 'NEEDS_AUTHENTICATION'
        : upper.includes('429') || upper.includes('RATE')
          ? 'RATE_LIMITED'
          : 'INTERNAL_ERROR';
    const payload: ResolverErrorPayload = {
      ok: false,
      code,
      message:
        code === 'NEEDS_AUTHENTICATION'
          ? 'Jira user authorization is required. Complete Atlassian consent and click Retry.'
          : msg,
      retryAfterSeconds: code === 'RATE_LIMITED' ? 10 : undefined,
    };
    if (!options?.silent) {
      emitBridgeAlert({
        code: payload.code,
        message: payload.message,
        retryAfterSeconds: payload.retryAfterSeconds,
      });
    }
    return payload;
  }
}

export async function openJiraIssue(issueKey: string): Promise<void> {
  if (!inForgeIframe) {
    emitBridgeAlert({
      code: 'INFO',
      message: `Forge router.open({ target: "issue", issueKey: "${issueKey}" }) invoked in standalone preview.`,
    });
    return;
  }
  const bridge = await loadForgeBridge();
  await bridge.router.open({ target: bridge.NavigationTarget.Issue, issueKey });
}

export async function openJiraJql(jql: string): Promise<void> {
  const url = `/issues/?jql=${encodeURIComponent(jql)}`;
  if (!inForgeIframe) {
    emitBridgeAlert({
      code: 'INFO',
      message: `Forge router.open("${url}") invoked for native JQL: ${jql}`,
    });
    return;
  }
  const bridge = await loadForgeBridge();
  await bridge.router.open(url);
}

export async function navigateToStudio(projectKey?: string, siteId?: string, review?: StudioView): Promise<void> {
  const params=new URLSearchParams();
  if(siteId)params.set('siteId',siteId);
  if (review) {
    params.set('lens', review.lens);
    if (review.revision !== undefined) params.set('revision', String(review.revision));
    if (review.actions?.length) params.set('actions', review.actions.map(a => a.desiredPosition + ':' + a.deviceId).join(','));
    if (review.preview) params.set('preview', '1');
  }
  const route=params.size?{path:'/?'+params.toString()}:{};
  if (!inForgeIframe) {
    if (typeof window !== 'undefined') {
      const next = new URL(window.location.href);
      next.searchParams.set('surface', projectKey ? 'project' : 'global');
      for (const key of ['issueKey', 'lens', 'revision', 'actions', 'preview']) next.searchParams.delete(key);
      for(const [name,value] of params)next.searchParams.set(name,value);
      if (projectKey) next.searchParams.set('projectKey', projectKey);
      window.location.assign(next.toString());
    }
    return;
  }
  const bridge = await loadForgeBridge();
  try {
    if (projectKey) {
      await bridge.router.navigate({
        target: bridge.NavigationTarget.Module,
        moduleKey: 'zeroenergy-project-studio',
        projectKey,
        ...route,
      });
      return;
    }
    await bridge.router.navigate({
      target: bridge.NavigationTarget.Module,
      moduleKey: 'zeroenergy-studio',
      ...route,
    });
  } catch {
    await bridge.router.open({
      target: bridge.NavigationTarget.Module,
      moduleKey: 'zeroenergy-studio',
      ...route,
    });
  }
}

export async function openRovoSafetyOfficer(prompt: string): Promise<{ opened: boolean }> {
  if (!inForgeIframe) {
    emitBridgeAlert({
      code: 'ROVO_FALLBACK',
      message: 'Rovo Safety Officer deterministic brief ready (standalone mode outside Jira host).',
      rovoPrompt: prompt,
    });
    return { opened: false };
  }

  try {
    const bridge = await loadForgeBridge();
    const enabled = await bridge.rovo.isEnabled();
    if (!enabled) {
      emitBridgeAlert({
        code: 'ROVO_FALLBACK',
        message: 'Atlassian Rovo Chat is not enabled on this Jira tenant — showing deterministic Safety Officer prompt & action brief inline.',
        rovoPrompt: prompt,
      });
      return { opened: false };
    }
    await bridge.rovo.open({
      type: 'forge',
      agentName: 'ZeroEnergy Safety Officer',
      agentKey: 'zeroenergy-safety-officer',
      prompt,
    });
    return { opened: true };
  } catch {
    emitBridgeAlert({
      code: 'ROVO_FALLBACK',
      message: 'Rovo Chat panel unavailable in this surface — showing deterministic Safety Officer prompt inline.',
      rovoPrompt: prompt,
    });
    return { opened: false };
  }
}

type MockEventCallback = (payload?: unknown) => void;
const mockForgeEventListeners = new Map<string, Set<MockEventCallback>>();
const mockForgeSubmitListeners = new Set<(payload: Record<string, unknown>) => void>();
let lastSubmittedForgePayload: Record<string, unknown> | null = null;

export function emitMockForgeEvent(eventName: string, payload?: unknown): void {
  const listeners = mockForgeEventListeners.get(eventName);
  if (!listeners) return;
  for (const fn of listeners) {
    fn(payload);
  }
}

export function onMockForgeSubmit(listener: (payload: Record<string, unknown>) => void): () => void {
  mockForgeSubmitListeners.add(listener);
  return () => {
    mockForgeSubmitListeners.delete(listener);
  };
}

export function getLastSubmittedForgePayload(): Record<string, unknown> | null {
  return lastSubmittedForgePayload;
}

export async function subscribeForgeEvent(
  eventName: string,
  callback: (payload?: unknown) => void,
): Promise<() => void> {
  if (!inForgeIframe) {
    let set = mockForgeEventListeners.get(eventName);
    if (!set) {
      set = new Set();
      mockForgeEventListeners.set(eventName, set);
    }
    set.add(callback);
    return () => {
      set?.delete(callback);
    };
  }
  try {
    const bridge = await loadForgeBridge();
    const sub = await bridge.events.on(eventName, callback);
    return () => sub.unsubscribe();
  } catch {
    return () => {};
  }
}

export async function submitForgeView(
  payload: Record<string, unknown>,
  options?: { silentStandaloneAlert?: boolean },
): Promise<void> {
  lastSubmittedForgePayload = payload;
  for (const listener of mockForgeSubmitListeners) {
    listener(payload);
  }
  if (!inForgeIframe) {
    if (!options?.silentStandaloneAlert) {
      emitBridgeAlert({
        code: 'INFO',
        message: `Saved configuration via view.submit(${JSON.stringify(payload)}).`,
      });
    }
    return;
  }
  const bridge = await loadForgeBridge();
  await bridge.view.submit(payload);
}

export async function closeForgeView(payload?: unknown): Promise<void> {
  if (!inForgeIframe) {
    emitBridgeAlert({
      code: 'INFO',
      message: 'Modal close requested via view.close().',
    });
    return;
  }
  const bridge = await loadForgeBridge();
  await bridge.view.close(payload);
}
