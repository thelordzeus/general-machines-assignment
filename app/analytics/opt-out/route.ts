import { NextResponse, type NextRequest } from 'next/server';
import { usageOptOutCookie } from '@/lib/usage';

export function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.has('check')) {
    const disabled = request.cookies.get(usageOptOutCookie)?.value === '1';
    const status = disabled ? 'Usage analytics are off for this browser.' : 'Allow cookies to save the analytics opt-out.';
    return new NextResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1"><title>Soi 62 analytics</title>
      <style>body{max-width:34rem;margin:4rem auto;padding:0 1rem;font:1rem/1.5 system-ui;color:#182a33;background:#f9fcfc}a{color:#176258}</style>
      </head><body><main><h1>Soi 62 analytics</h1><p>${status}</p><a href="/">Return to Soi 62</a></main></body></html>`, {
      status: disabled ? 200 : 409,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: '/analytics/opt-out?check=1', 'Cache-Control': 'no-store' },
  });
  response.cookies.set(usageOptOutCookie, '1', {
    path: '/',
    maxAge: 365 * 24 * 60 * 60,
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
  });
  return response;
}
