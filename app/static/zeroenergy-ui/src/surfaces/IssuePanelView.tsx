import {useMemo,useState,useEffect} from 'react';
import type {Hazard,Id,TopologyNode} from '../../../../src/domain/zeroenergy/types';
import type {BootstrapResponse,SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {callResolver,navigateToStudio} from '../bridge';
import {requiredDevices} from '../../../../src/domain/zeroenergy/lockbox';
import {equipmentHeading,human,plural,units,utc} from '../utils/cryptoAndFormat';
import {useDecayClock,useGateRefresh} from '../components/decay';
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
  useGateRefresh(site,onSiteUpdated);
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
                  {human(hz)}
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
  return <BoundPermitPanel site={site} permit={permit} e={e} bootstrap={bootstrap} onSiteUpdated={onSiteUpdated} sim={sim} explore={explore}/>;
}

function BoundPermitPanel({site,permit,e,bootstrap,onSiteUpdated,sim,explore}:{
  site:SiteViewPayload;
  permit:SiteViewPayload['snapshot']['permits'][string];
  e:SiteViewPayload['permitEvaluations'][string];
  bootstrap:BootstrapResponse;
  onSiteUpdated:(next:SiteViewPayload)=>void;
  sim:boolean;
  explore:(next:boolean)=>void;
}){
  const now=useDecayClock(site,undefined,e.gate?.validUntilMs);
  const cert=proof(site,e.certificate,{permit});
  const path=cert?.paths[0];
  const isolators=requiredDevices(permit).filter(id=>!permit.isolationRequirements.some(r=>r.deviceId===id&&r.purpose==='DISSIPATE'));
  const status=permitStatus(site,permit);
  const checks=meterChecks(site,permit,now);
  const targetNode=site.snapshot.topology.nodes.find(n=>n.id===permit.scope.targetNodeId);
  const targetTitle=targetNode?equipmentHeading(targetNode):permit.scope.targetNodeId;
  return <main className="ze-surface-compact panel">
  <div className="ze-row"><b>{permit.issueKey} · {targetTitle}</b><button onClick={()=>explore(!sim)}>{sim?'Return to Live':'What-if'}</button></div>
  <p className="permit-summary">{permit.summary} · {plural(e.lockCount,'personal lock')}</p>
  {sim?<EmbeddedSimulation site={site} target={permit.scope.targetNodeId}/>:<>
  <p className={status.rank<=2?'hazard':''}>{status.rank<=2?'Blocked':status.label} · {status.next}</p>
  <EnergyStrip site={site} label={path?`Proof path · 1 of ${cert.paths.length}`:'Required isolators'} ids={path?.nodeIds??isolators}/>
  {path&&<p>Isolators · {isolators.join(', ')}</p>}
  {e.zeroEnergyVerified&&checks.length>0&&checks.every(c=>c.valid)&&<details><summary className="verified">Zero readings verified</summary>{checks.map(c=><p key={c.id}>{c.id} · {units(c.latest.reading+' '+c.latest.unit)} · {c.latest.verifiedByName} · {utc(c.latest.measuredAt)}</p>)}</details>}
  <PermitStepper key={permit.id} site={site} permit={permit} user={bootstrap.currentUser} update={onSiteUpdated}/></>}
  </main>;
}
