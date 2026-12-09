import { evaluateInWorker } from '@/lib/evaluate-in-worker';
import { scenarioSchema } from '@/lib/zoning';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Send a JSON scenario.' }, { status: 400 });
  }

  const scenario = scenarioSchema.safeParse(body);
  if (!scenario.success) {
    return Response.json({ error: scenario.error.issues[0].message }, { status: 422 });
  }

  try {
    return Response.json(await evaluateInWorker(scenario.data, request.signal));
  } catch (error) {
    if (!request.signal.aborted) console.error('Scenario evaluation failed', error);
    return Response.json({ error: 'The geometry solver could not finish. The outline is still editable.' }, { status: 500 });
  }
}
