import "server-only";

/**
 * 버블 아카이브 API(app/api/bubble/*) 공통 처리.
 *
 * proxy는 /api/*를 로그인 확인 없이 통과시키므로 여기서 매번 확인한다. 권한과 한도의 최종 판단은 DB(RLS·RPC)다.
 * 오류는 {code, message}로 돌려준다. 아직 이 API를 부르는 화면은 없다 (docs/bubble-archive.md).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const ERRORS = {
  signed_out: 401,
  forbidden: 403,
  not_found: 404,
  invalid_input: 400,
  file_type: 415,
  file_limit: 413,
  quota_exceeded: 409,
  rate_limited: 429,
  ai_off: 403,
  ai_failed: 502,
  unavailable: 503,
} as const;
export type BubbleErrorCode = keyof typeof ERRORS;

const NO_STORE = { "Cache-Control": "private, no-store" };

export function ok(body: unknown): Response {
  return Response.json(body, { headers: NO_STORE });
}

export function fail(code: BubbleErrorCode): Response {
  return Response.json(
    { code, message: t(`graduate.bubble.errors.${code}`) },
    { status: ERRORS[code], headers: NO_STORE },
  );
}

/** RPC 오류 → 응답 */
export function failRpc(error: { message: string }): Response {
  switch (error.message) {
    case "not_authenticated":
      return fail("signed_out");
    case "forbidden":
    case "not_registered":
      return fail("forbidden");
    case "invalid_input":
      return fail("invalid_input");
    case "record_limit":
      return fail("quota_exceeded");
    case "daily_limit":
      return fail("rate_limited");
    case "feature_disabled":
      return fail("ai_off");
    default:
      return fail("unavailable");
  }
}

/** 다른 사이트에서 보낸 요청인가. 브라우저는 상태를 바꾸는 요청에 Origin을 늘 붙인다. */
function isCrossSite(request: Request): boolean {
  if (request.method === "GET") return false;
  const origin = request.headers.get("origin");
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return !origin || new URL(origin).host !== host;
  } catch {
    return true;
  }
}

/** 로그인한 졸업생 확인 → 본문 실행. 모르는 오류는 unavailable(화면이 다시 시도한다) */
export async function withGraduate(
  request: Request,
  run: (ctx: {
    user: CurrentUser;
    supabase: SupabaseClient;
  }) => Promise<Response>,
): Promise<Response> {
  if (isCrossSite(request)) return fail("forbidden");
  try {
    const user = await getCurrentUser();
    if (!user || !user.isActive) return fail("signed_out");
    if (user.role !== "graduate") return fail("forbidden");
    return await run({ user, supabase: await createServerSupabaseClient() });
  } catch {
    return fail("unavailable");
  }
}

/** JSON 본문. 형식이 틀리면 null */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
