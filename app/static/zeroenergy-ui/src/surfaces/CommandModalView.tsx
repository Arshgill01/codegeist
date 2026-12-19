import {useState} from 'react';
import type {BootstrapResponse,SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {closeForgeView,navigateToStudio} from '../bridge';
import {ScheduleReview,ScheduleRows} from '../components/SimopsTimeline';
import {EmbeddedSimulation} from '../components/SimulationVerdictCard';
import {facility} from '../utils/cryptoAndFormat';
export function CommandModalView({bootstrap,initialTab}:{bootstrap:BootstrapResponse;initialTab:'backfeed'|'simops';onSiteUpdated:(v:SiteViewPayload)=>void}){
 const [tab,choose]=useState(initialTab);
 const site=bootstrap.activeSite;
 return <main className="ze-surface-compact commands">
 <div className="ze-row"><h2>{site?facility(site.snapshot.topology):'No facility'}</h2><button onClick={()=>closeForgeView()}>Close</button></div>
 <div className="ze-row-wrap"><button aria-pressed={tab==='backfeed'} onClick={()=>choose('backfeed')}>Backfeed</button><button aria-pressed={tab==='simops'} onClick={()=>choose('simops')}>SIMOPS</button></div>
 {site&&(tab==='backfeed'?<EmbeddedSimulation site={site}/>:<><ScheduleReview key={site.snapshot.stamp} site={site}/><ScheduleRows site={site}/></>)}
 <button onClick={()=>navigateToStudio(site?.snapshot.projectKey)}>Review in Studio</button>
 </main>
}
