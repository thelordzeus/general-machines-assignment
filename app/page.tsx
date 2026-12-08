import contextJSON from '@/data/site-context.json';
import { initialScenario } from '@/lib/site';
import type { SiteContext } from '@/lib/types';
import { evaluate } from '@/lib/zoning';
import { Studio } from '@/components/studio';

export default function Home() {
  return <Studio context={contextJSON as SiteContext} initialEvaluation={evaluate(initialScenario)} />;
}
