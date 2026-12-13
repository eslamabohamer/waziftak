// Single dynamic serverless function for every /api/auth/<action> URL
// (login, logout, me, register, forgot-password, reset-password,
// verify-email, resend-verification, change-password). Consolidating the
// former api/auth/*.js functions into this one keeps the deployment under
// Vercel Hobby's 12-serverless-function limit; the public URLs, methods
// and response shapes are unchanged (logic lives in ../_auth-handlers.js).
import { send } from '../_lib.js';
import {
  changePasswordHandler, forgotPasswordHandler, loginHandler,
  logoutHandler, meHandler, registerHandler, resendVerificationHandler,
  resetPasswordHandler, verifyEmailHandler,
} from '../_auth-handlers.js';

const HANDLERS = {
  login: loginHandler,
  logout: logoutHandler,
  me: meHandler,
  register: registerHandler,
  'forgot-password': forgotPasswordHandler,
  'reset-password': resetPasswordHandler,
  'verify-email': verifyEmailHandler,
  'resend-verification': resendVerificationHandler,
  'change-password': changePasswordHandler,
};

function actionOf(req) {
  // Vercel populates req.query.action for dynamic [action] routes.
  const fromQuery = req.query?.action;
  if (typeof fromQuery === 'string' && fromQuery) return fromQuery;
  // Fallback (local/test harnesses): last path segment of /api/auth/<action>.
  try {
    const { pathname } = new URL(req.url || '/', 'http://localhost');
    const segments = pathname.split('/').filter(Boolean);
    const authIndex = segments.lastIndexOf('auth');
    if (authIndex >= 0 && segments[authIndex + 1]) {
      return decodeURIComponent(segments[authIndex + 1]);
    }
  } catch { /* fall through to 404 */ }
  return '';
}

export default async function handler(req, res) {
  const action = actionOf(req);
  const dispatch = Object.prototype.hasOwnProperty.call(HANDLERS, action)
    ? HANDLERS[action]
    : null;
  if (!dispatch) return send(res, 404, { error: 'Not found' });
  return dispatch(req, res);
}
