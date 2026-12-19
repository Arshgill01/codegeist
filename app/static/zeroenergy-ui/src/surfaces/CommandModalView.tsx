import {useEffect,useState} from 'react';
import type {SimopsPlan,SwitchAction} from '../../../../src/domain/zeroenergy/types';
import type {BootstrapResponse,SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {closeForgeView,navigateToStudio} from '../bridge';
import {AuditLedgerTab,useLedger} from '../components/AuditLedgerTab';
import {SchematicCanvas} from '../components/SchematicCanvas';
import {ScheduleReview,ScheduleRows} from '../components/SimopsTimeline';
import {
 SimulationVerdictCard,
 alternative,
 suggestion,
 useSimulation,
 witnessFor,
} from '../components/SimulationVerdictCard';
import {facility} from '../utils/cryptoAndFormat';

type CommandTab = 'backfeed' | 'simops' | 'audit';

export function CommandModalView({
 bootstrap,
 initialTab,
}: {
 bootstrap: BootstrapResponse;
 initialTab: 'backfeed' | 'simops';
 onSiteUpdated: (v: SiteViewPayload) => void;
}) {
 const [tab, choose] = useState<CommandTab>(initialTab);
 const [simopsPreview, setSimopsPreview] = useState<SimopsPlan>();
 const site = bootstrap.activeSite;
 const [queue, setQueue] = useState<SwitchAction[]>(() => (site ? suggestion(site) : []));
 const [compare, setCompare] = useState(false);

 useEffect(() => {
  setSimopsPreview(undefined);
  setCompare(false);
  if (site) setQueue(suggestion(site));
 }, [site?.snapshot.stamp, site?.snapshot.siteId]);

 if (!site) {
  return (
   <main className="ze-surface-compact commands">
    <div className="ze-row">
     <h2>No facility initialized</h2>
     <button onClick={() => closeForgeView()}>Close</button>
    </div>
    <button className="primary" onClick={() => navigateToStudio()}>Open Studio</button>
   </main>
  );
 }

 return (
  <LoadedCommandModal
   site={site}
   tab={tab}
   choose={choose}
   queue={queue}
   setQueue={(next) => {
    setCompare(false);
    setQueue(next);
   }}
   compare={compare}
   setCompare={setCompare}
   simopsPreview={simopsPreview}
   setSimopsPreview={setSimopsPreview}
  />
 );
}

function LoadedCommandModal({
 site,
 tab,
 choose,
 queue,
 setQueue,
 compare,
 setCompare,
 simopsPreview,
 setSimopsPreview,
}: {
 site: SiteViewPayload;
 tab: CommandTab;
 choose: (next: CommandTab) => void;
 queue: SwitchAction[];
 setQueue: (next: SwitchAction[]) => void;
 compare: boolean;
 setCompare: (next: boolean) => void;
 simopsPreview?: SimopsPlan;
 setSimopsPreview: (next?: SimopsPlan) => void;
}) {
 const sim = useSimulation(site, tab === 'backfeed' ? queue : []);
 const targetId = site.snapshot.topology.id.startsWith('hall-4') ? 'P-201' : undefined;
 const witness = witnessFor(sim.result, targetId);
 const alt = alternative(sim.result);
 const ledger = useLedger(site);
 const activeConflicts = simopsPreview?.repairedConflicts ?? site.simopsPlan.initialConflicts;
 const collidingZones = Array.from(
  new Set(
   activeConflicts
    .filter((c) => c.kind === 'SPATIAL_HAZARD' && Array.isArray(c.zonePair))
    .flatMap((c) => c.zonePair ?? []),
  ),
 );

 return (
  <main className="ze-surface-compact commands">
   <div className="ze-row">
    <h2>{facility(site.snapshot.topology)}</h2>
    <button onClick={() => closeForgeView()}>Close</button>
   </div>
   <div className="command-tabs" role="group" aria-label="Analysis">
    <button aria-pressed={tab === 'backfeed'} onClick={() => choose('backfeed')}>
     Backfeed
    </button>
    <button aria-pressed={tab === 'simops'} onClick={() => choose('simops')}>
     SIMOPS
    </button>
    <button aria-pressed={tab === 'audit'} onClick={() => choose('audit')}>
     Audit Chain
    </button>
   </div>

   {tab === 'backfeed' && (
    <div className="commands-split">
     <div className="commands-canvas">
      <SchematicCanvas
       site={site}
       preview
       ledger={ledger.status}
       witness={witness}
       comparison={compare ? alt : undefined}
      />
     </div>
     <div className="commands-pane">
      <SimulationVerdictCard
       embedded
       {...sim}
       site={site}
       queue={queue}
       setQueue={setQueue}
       witness={witness}
       compare={compare}
       onCompare={() => setCompare(!compare)}
      />
      <button
       className="primary"
       onClick={() =>
        navigateToStudio(site.snapshot.projectKey, site.snapshot.siteId, {
         lens: 'backfeed',
         revision: site.snapshot.revision,
         actions: compare ? (alt?.actions ?? queue) : queue,
        })
       }
      >
       Review in Studio
      </button>
     </div>
    </div>
   )}

   {tab === 'simops' && (
    <>
     <div className="commands-simops-top">
      <div className="commands-canvas commands-canvas-compact">
       <SchematicCanvas
        site={site}
        preview
        ledger={ledger.status}
        zones={collidingZones.length ? collidingZones : undefined}
       />
      </div>
      <div className="commands-pane">
       <ScheduleReview
        key={site.snapshot.stamp}
        site={site}
        preview={simopsPreview}
        setPreview={setSimopsPreview}
       />
       <button
        className="primary"
        onClick={() =>
         navigateToStudio(site.snapshot.projectKey, site.snapshot.siteId, {
          lens: 'simops',
          revision: site.snapshot.revision,
          preview: !!simopsPreview,
         })
        }
       >
        Review in Studio
       </button>
      </div>
     </div>
     <ScheduleRows site={site} preview={simopsPreview} />
    </>
   )}

   {tab === 'audit' && (
    <div className="commands-split">
     <div className="commands-canvas">
      <SchematicCanvas site={site} preview ledger={ledger.status} />
     </div>
     <div className="commands-pane">
      <AuditLedgerTab
       ledger={ledger}
       replay={() => void navigateToStudio(site.snapshot.projectKey, site.snapshot.siteId)}
      />
      <button
       className="primary"
       onClick={() => void navigateToStudio(site.snapshot.projectKey, site.snapshot.siteId)}
      >
       Review in Studio
      </button>
     </div>
    </div>
   )}
  </main>
 );
}
