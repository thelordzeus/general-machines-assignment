import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { usageActions, usageOptOutCookie } from '@/lib/usage';

const eventSchema = z.strictObject({
  action: z.enum(usageActions),
  visitorId: z.uuidv4(),
  sessionId: z.uuidv4(),
});

export async function POST(request: NextRequest) {
  if (process.env.SOI62_USAGE_LOGGING !== 'on' || request.cookies.get(usageOptOutCookie)?.value === '1') {
    return new Response(null, { status: 204 });
  }
  if (request.headers.get('sec-fetch-site') === 'cross-site') return new Response(null, { status: 403 });

  const type = request.headers.get('content-type')?.split(';', 1)[0];
  if (type !== 'application/json') return new Response(null, { status: 415 });

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 256) return new Response(null, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }

  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) return new Response(null, { status: 422 });

  const { action, visitorId, sessionId } = parsed.data;
  console.info(JSON.stringify({ message: 'Soi 62 usage', category: 'app-usage', action, visitorId, sessionId }));
  return new Response(null, { status: 204 });
}
