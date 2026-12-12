import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const dynamic = 'force-static';

export async function GET() {
  const data = await readFile(join(process.cwd(), 'data', 'site-context.json'), 'utf8');
  return new Response(data, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
