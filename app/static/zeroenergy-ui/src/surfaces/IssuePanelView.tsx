import {useMemo,useState,useEffect} from 'react';
import type {Hazard,Id,TopologyNode} from '../../../../src/domain/zeroenergy/types';
import type {BootstrapResponse,SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {callResolver,navigateToStudio} from '../bridge';
import {proof,restricted,permitStatus,meterChecks} from '../components/evidence';
import {PermitStepper} from '../components/PermitStepper';
import {EnergyStrip,EmbeddedSimulation} from '../components/SimulationVerdictCard';
const ALL_HAZARDS: Hazard[] = [
  'LIVE_ELECTRICAL',
  'PRESSURIZED_OPENING',
  'HOT_WORK',
  'CONFINED_SPACE',
  'OVERHEAD_LIFT',
];

const PREFERRED_BIND_KINDS: ReadonlySet<TopologyNode['kind']> = new Set([
  'PUMP',
  'EQUIPMENT',
  'RACK_LOAD',
  'CDU',
  'CHILLER',
  'PDU',
  'BUS',
  'TRANSFORMER',
]);

function pickDefaultQuickBindNodeId(nodes: TopologyNode[]): Id {
  const nonSourcePreferred = nodes.find(
    (n) => n.sourcePorts.length === 0 && PREFERRED_BIND_KINDS.has(n.kind),
  );
  if (nonSourcePreferred) return nonSourcePreferred.id;
  const nonSourceAny = nodes.find((n) => n.sourcePorts.length === 0);
  if (nonSourceAny) return nonSourceAny.id;
  return nodes[0]?.id ?? '';
}

function defaultHazardForNode(node: TopologyNode | undefined): Hazard {
  if (!node) return 'LIVE_ELECTRICAL';
  const hasFluid = node.ports.some(
    (p) =>
      p.carrier === 'PRESSURIZED_GLYCOL' ||
      p.carrier === 'PRESSURIZED_STEAM' ||
      p.carrier === 'HYDROCARBON',
  );
  const hasElec = node.ports.some(
    (p) => p.carrier === 'ELECTRICAL_480V' || p.carrier === 'ELECTRICAL_DC',
  );
  if (hasFluid && !hasElec) return 'PRESSURIZED_OPENING';
  return 'LIVE_ELECTRICAL';
}

export interface IssuePanelViewProps {
  bootstrap: BootstrapResponse;
  issueKey: string;
  onSiteUpdated: (next: SiteViewPayload) => void;
}

export function IssuePanelView({
  bootstrap,
  issueKey,
  onSiteUpdated,
}: IssuePanelViewProps): React.ReactElement {
  const site = bootstrap.activeSite;
  const permit = useMemo(() => {
    if (!site) return undefined;
    if (bootstrap.boundPermitForIssue?.permitId) {
      const p = site.snapshot.permits[bootstrap.boundPermitForIssue.permitId];
      if (p) return p;
    }
    return Object.values(site.snapshot.permits).find((p) => p.issueKey === issueKey);
  }, [site, bootstrap.boundPermitForIssue, issueKey]);

  const defaultQuickBindNode = useMemo(
    () => pickDefaultQuickBindNodeId(site?.snapshot.topology.nodes ?? []),
    [site?.snapshot.topology.nodes],
  );

  const [quickBindNodeId, setQuickBindNodeId] = useState<Id>(defaultQuickBindNode);
  const [quickBindHazard, setQuickBindHazard] = useState<Hazard>(() =>
    defaultHazardForNode(
      site?.snapshot.topology.nodes.find((n) => n.id === defaultQuickBindNode),
    ),
  );
  const [sim,explore]=useState(false);
  const [busyKey,setBusyKey]=useState<string|null>(null);
  useEffect(() => {
    setQuickBindNodeId(defaultQuickBindNode);
    setQuickBindHazard(
      defaultHazardForNode(
        site?.snapshot.topology.nodes.find((n) => n.id === defaultQuickBindNode),
      ),
    );
  }, [site?.snapshot.siteId, defaultQuickBindNode, site?.snapshot.topology.nodes]);

  if (!site) {
    return (
      <div className="ze-surface-compact">
        <div className="ze-quick-bind-bar">
          <span>No ZeroEnergy facility initialized yet.</span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="primary"
            onClick={() => void navigateToStudio()}
          >
            Open ZeroEnergy Studio ↗
          </button>
        </div>
      </div>
    );
  }

  // Compact 44px Quick-Bind Bar on unbound Jira issues
  if (!permit) {
    const handleQuickBind = async () => {
      if (!quickBindNodeId) return;
      setBusyKey('bind');
      try {
        const res = await callResolver('bindJiraIssue', {
          siteId: site.snapshot.siteId,
          issueKey,
          targetNodeId: quickBindNodeId,
          hazards: [quickBindHazard],
          proposedStartMinute: 660,
          durationMinutes: 60,
        });
        if (res.ok) {
          onSiteUpdated(res.data);
        }
      } finally {
        setBusyKey(null);
      }
    };

    return (
      <div className="ze-surface-compact">
        <div className="ze-quick-bind-bar" data-testid="unbound-quick-bind-bar">
          <span className="ze-mono">Bind {issueKey} to equipment node:</span>
          <div className="ze-row-wrap">
            <select
              className="ze-select"
              aria-label="Target equipment node to bind"
              value={quickBindNodeId}
              onChange={(e) => {
                const nextId = e.target.value;
                setQuickBindNodeId(nextId);
                setQuickBindHazard(
                  defaultHazardForNode(
                    site.snapshot.topology.nodes.find((n) => n.id === nextId),
                  ),
                );
              }}
            >
              {site.snapshot.topology.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} — {n.label}
                </option>
              ))}
            </select>
            <select
              className="ze-select"
              aria-label="Primary SIMOPS hazard class"
              value={quickBindHazard}
              onChange={(e) => setQuickBindHazard(e.target.value as Hazard)}
            >
              {ALL_HAZARDS.map((hz) => (
                <option key={hz} value={hz}>
                  {hz}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant="primary"
              disabled={busyKey === 'bind' || !quickBindNodeId}
              onClick={() => void handleQuickBind()}
            >
              {busyKey === 'bind' ? 'Binding…' : 'Bind Permit'}
            </button>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              onClick={() => void navigateToStudio(site.snapshot.projectKey)}
            >
              Open Studio ↗
            </button>
          </div>
        </div>
      </div>
    );
  }

  const e=site.permitEvaluations[permit.id];
  if(!e||restricted(permit))return <p>Evidence unavailable</p>;
  const path=proof(site,e.certificate)?.paths.slice().sort((a,b)=>b.nodeIds.length-a.nodeIds.length||Number(b.nodeIds.includes('TB-1'))-Number(a.nodeIds.includes('TB-1')))[0];
  const status=permitStatus(site,permit);
  const checks=meterChecks(site,permit);
  return <main className="ze-surface-compact panel">
  <div className="ze-row"><b>{permit.issueKey} · {permit.scope.targetNodeId}</b><button onClick={()=>explore(!sim)}>{sim?'Return to Live':'What-if'}</button></div>
  {sim?<EmbeddedSimulation site={site} target={permit.scope.targetNodeId}/>:<>
  <EnergyStrip site={site} label={path?'Proof':'Isolators'} ids={path?.nodeIds??permit.isolationRequirements.map(a=>a.deviceId)}/>
  <p>{status.label} · {status.next}</p>
  {e.zeroEnergyVerified&&checks.length>0&&checks.every(c=>c.valid)&&<details><summary className="verified">0.0 VERIFIED ✓</summary>{checks.map(c=><p key={c.id}>{c.id} · {c.latest.reading} {c.latest.unit} · {c.latest.verifiedByName} · {c.latest.measuredAt}</p>)}</details>}
  <PermitStepper key={site.snapshot.stamp+permit.id} site={site} permit={permit} user={bootstrap.currentUser} update={onSiteUpdated}/></>}
  </main>
}
