'use client';
import { useEffect, useState } from 'react';
import { NationalGlance, NationalHero } from '@/components/ubec/dashboard/national-hero';
import { UbecPageFrame, YearControls } from '@/components/ubec/dashboard/page-frame';
import { ActivityCard, OverviewPlans, WorkloadCard, isNational } from '@/components/ubec/dashboard/sections';
import { useUbecDashboard } from '@/components/ubec/dashboard/use-dashboard';
import { RatToolsCard } from '@/components/ubec/dashboard/rat-tools';
import { FinanceDocumentsOverview } from '@/components/ubec/dashboard/finance-documents';
import { seesUbecFinance } from '@/lib/finance-documents';
import { ObservationPlansCard } from '@/components/ubec/dashboard/observation-plans';
import { observationViewer } from '@/lib/observation-requests';
import { LevelMappingCard } from '@/components/level-mapping-card';
import { sumMappings } from '@/lib/level-mapping';
import { stateDisplayName } from '@/lib/state-names';
import { departmentLabel, downloadsRatTools, ubecRoleTitle, ubecRoles } from '@/lib/ubec';

/** UBEC Overview: the national picture (ES and BEAP Chair), a preview of plans, workload and activity. */
export default function Dashboard() {
  const [year, setYear] = useState('all');
  const { data, error, loading, load } = useUbecDashboard(year);
  // Older links pointed at sections of this page; they now have pages of their own.
  useEffect(() => { const section = window.location.hash.slice(1); if (['plans', 'submissions', 'activity'].includes(section)) window.location.replace(`/ubec/${section}`); }, []);
  const role = data?.user.role ?? '';
  const eyebrow = data ? (data.user.department ? departmentLabel(data.user.department) : role === ubecRoles.es ? 'NATIONAL OVERVIEW' : data.user.coordinatorState ? stateDisplayName(data.user.coordinatorState).toUpperCase() : 'UBEC') : '';
  const chair = !!data?.user.chair;
  const title = !data || role === ubecRoles.es ? 'Overview' : ubecRoleTitle(role, data.user.department).replace(/ · .*/, '');
  return <UbecPageFrame eyebrow={eyebrow} title={title} hideTitle={isNational(role, chair)} data={data} error={error} loading={loading} year={year} onYear={setYear} onRefresh={load}>
    {d => <>
      {isNational(d.user.role, d.user.chair) ? <>
        <NationalHero data={d} controls={<YearControls years={d.years} year={year} onYear={setYear} onRefresh={load} loading={loading} />} />
        {/* The rest slides up over the map as the page scrolls */}
        <div className="nh-sheet">{/* UBEC178/211: the plans come first, four to a row, then the glance cards. */}<OverviewPlans data={d} /><NationalGlance data={d} />{/* Observations asked before sending to UBEC (row 156): the UBEC BEAP Chair follows them. */}{observationViewer({ role: d.user.role, department: d.user.department, chair: d.user.chair }) && <ObservationPlansCard hideEmpty />}
          {/* UBEC127/177: spending by school level, compact, on one row with the folded workload and activity. */}
          <div className="national-lower-grid ubec-overview-row"><LevelMappingCard className="ubec-level-mapping" mapping={sumMappings(d.items.flatMap(i => i.levels ? [i.levels] : []))} description={`Across the ${d.items.length} submitted ${d.items.length === 1 ? 'plan' : 'plans'}`} /><WorkloadCard data={d} defaultOpen={false} /><ActivityCard data={d} limit={12} moreHref="/ubec/activity" defaultOpen={false} /></div></div>
      </> : <>
        {/* UBEC Planning (DPRS) downloads each submitted plan's RAT tool (UBEC139). */}
        {downloadsRatTools(d.user.role, d.user.department) && <RatToolsCard />}
        {/* UBEC94: UBEC Finance downloads every plan's SUBEB Finance documents, like the RAT tools. */}
        {seesUbecFinance({ role: d.user.role, department: d.user.department }) && <FinanceDocumentsOverview />}
        {/* Observation requests were retired (UBEC217); the card shows only while earlier requests exist (bug sheet 24). */}
        {observationViewer({ role: d.user.role, department: d.user.department }) && <ObservationPlansCard hideEmpty />}
        {/* UBEC178: the assigned plans first, four to a row; UBEC177: the spending card is compact, beside workload and activity. */}
        <OverviewPlans data={d} />
        <div className="national-lower-grid ubec-overview-row"><LevelMappingCard className="ubec-level-mapping" mapping={sumMappings(d.items.flatMap(i => i.levels ? [i.levels] : []))} description="Across the plans you review" /><WorkloadCard data={d} defaultOpen={false} /><ActivityCard data={d} limit={12} moreHref="/ubec/activity" defaultOpen={false} /></div>
      </>}
    </>}
  </UbecPageFrame>;
}
