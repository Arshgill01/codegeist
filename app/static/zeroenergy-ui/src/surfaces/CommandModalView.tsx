import {useEffect,useState} from 'react';
import type {SimopsPlan} from '../../../../src/domain/zeroenergy/types';
import type {BootstrapResponse,SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {closeForgeView,navigateToStudio} from '../bridge';
import {ScheduleReview,ScheduleRows} from '../components/SimopsTimeline';
import {EmbeddedSimulation} from '../components/SimulationVerdictCard';
import {facility} from '../utils/cryptoAndFormat';
export function CommandModalView({bootstrap,initialTab}:{bootstrap:BootstrapResponse;initialTab:'backfeed'|'simops';onSiteUpdated:(v:SiteViewPayload)=>void}){
 const [tab,choose]=useState(initialTab);
 const [simopsPreview,setSimopsPreview]=useState<SimopsPlan>();
 const site=bootstrap.activeSite;
 useEffect(()=>setSimopsPreview(undefined),[site?.snapshot.stamp]);
 return <main className="ze-surface-compact commands">
 <div className="ze-row"><h2>{site?facility(site.snapshot.topology):'No facility'}</h2><button onClick={()=>closeForgeView()}>Close</button></div>
 <div className="command-tabs" role="group" aria-label="Analysis"><button aria-pressed={tab==='backfeed'} onClick={()=>choose('backfeed')}>Backfeed</button><button aria-pressed={tab==='simops'} onClick={()=>choose('simops')}>SIMOPS</button></div>
 {site&&tab==='backfeed'?<EmbeddedSimulation site={site} review={actions=>navigateToStudio(site.snapshot.projectKey,site.snapshot.siteId,{lens:tab,revision:site.snapshot.revision,actions})}/>:<>
 {site&&<>
 <ScheduleReview key={site.snapshot.stamp} site={site} preview={simopsPreview} setPreview={setSimopsPreview}/>
 <ScheduleRows site={site} preview={simopsPreview}/></>}
 <button className="primary" onClick={()=>navigateToStudio(site?.snapshot.projectKey,site?.snapshot.siteId,{lens:tab,revision:site?.snapshot.revision,preview:!!simopsPreview})}>Review in Studio</button>
 </>}
 </main>
}
