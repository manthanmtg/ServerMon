import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isPublicApiRoute, isPublicRoute } from '@/lib/auth-routes';
import { decrypt } from '@/lib/session-core';
import { updateSession } from '@/lib/session';
import { explorerOrigins, isolatedHost } from '@/lib/databases/explorerOriginHost';

const BRAND_ICON_PATH = '/api/settings/branding/icon';

function isSafeInternalPath(value: string | null): value is string {
  return Boolean(
    value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
  );
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  const origins = explorerOrigins();
  if (origins) {
    const host = request.headers?.get('host')?.toLowerCase() ?? request.nextUrl.host;
    if (host.endsWith(origins.suffix)) {
      if (
        isolatedHost(host) &&
        /^\/api\/modules\/databases\/[a-f0-9]{24}\/explore\/(?:exchange$|proxy(?:\/|$))/.test(
          pathname
        )
      ) {
        return NextResponse.next();
      }
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
  }

  if (pathname === '/favicon.ico') {
    return NextResponse.redirect(new URL(BRAND_ICON_PATH, request.nextUrl));
  }

  const pageIsPublic = isPublicRoute(pathname);
  const apiIsPublic = isPublicApiRoute(pathname);

  if (apiIsPublic) {
    return NextResponse.next();
  }

  const sessionCookie = request.cookies.get('session')?.value;
  const session = sessionCookie ? await decrypt(sessionCookie).catch(() => null) : null;

  if (!session) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (pageIsPublic) {
      return NextResponse.next();
    }

    const loginUrl = new URL('/login', request.nextUrl);
    if (pathname === '/cli/link' || pathname === '/cli/device' || pathname === '/orca/fleet') {
      loginUrl.searchParams.set('next', pathname + request.nextUrl.search);
    }
    return NextResponse.redirect(loginUrl);
  }

  if (pageIsPublic) {
    const nextPath =
      pathname === '/login' ? (request.nextUrl.searchParams?.get('next') ?? null) : null;
    const destination = isSafeInternalPath(nextPath) ? nextPath : '/dashboard';
    return NextResponse.redirect(new URL(destination, request.nextUrl));
  }

  return (await updateSession(request)) ?? NextResponse.next();
}

export const config = {
  // `/cli/` holds the committed CLI release artifacts (bundle, installer);
  // they are public by design and contain no token-bearing data.
  matcher: ['/((?!_next/static|_next/image|cli/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
