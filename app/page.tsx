import contextJSON from '@/data/site-context.json';
import { initialScenario } from '@/lib/site';
import type { SiteContext } from '@/lib/types';
import { evaluate } from '@/lib/zoning';
import { Studio } from '@/components/studio';
import { UsageAnalytics } from '@/components/usage-analytics';

export default function Home() {
  return <>
    {process.env.SOI62_USAGE_LOGGING === 'on' && <UsageAnalytics />}
    <Studio context={contextJSON as SiteContext} initialEvaluation={evaluate(initialScenario)} />
  </>;
}
