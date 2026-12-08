import { evaluate, scenarioSchema } from '@/lib/zoning';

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

  return Response.json(evaluate(scenario.data));
}
