import handler from '@/server/handlers/notifications.js';
import { toRouteHandler } from '@/server/adapter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const route = toRouteHandler(handler as any);
export const GET = route;
export const POST = route;
export const PATCH = route;
export const PUT = route;
export const DELETE = route;
