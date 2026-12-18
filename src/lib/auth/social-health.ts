/**
 * 소셜 로그인(카카오·네이버·구글) 시도 기록과 이상 감지 — 서버 전용.
 *
 * 제공자 쪽 설정이 어긋나면(리다이렉트 주소 미등록 등) 사용자는 제공자 화면에서 오류를 보고
 * 우리 사이트로 돌아오지 못한다. 서버에는 아무 오류도 남지 않아 몇 주씩 모르고 지나갈 수 있다.
 * 그래서 "시작"과 "돌아온 결과"를 모두 audit_logs(table_name = social_login)에 남기고,
 * 시작만 쌓이고 완료가 없는 상태를 관리자 화면에서 경고한다.
 *
 *   action  start   : 제공자 인증 화면으로 보냄 (누구인지는 아직 모른다 — IP·기기만 남는다)
 *           success : 로그인 완료 (회원 이름이 남는다)
 *           fail    : 콜백까지 왔지만 실패 (after_data.code 에 사유)
 */
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { writeAudit } from "@/lib/audit";
import type { Session } from "@/lib/auth/session";

export const SOCIAL_LOGIN_TABLE = "social_login";

export const SOCIAL_PROVIDERS = ["kakao", "naver", "google"] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

/** 검색 로봇·미리보기·점검 도구의 요청은 사람의 로그인 시도가 아니므로 기록하지 않는다 */
const BOT_UA = /bot|crawl|spider|slurp|yeti|daumoa|scrap|preview|facebookexternalhit|headless|lighthouse|curl|wget|python|node-fetch|axios|go-http/i;

/** state 쿠키 이름(kakao_oauth_state)에서 제공자를 얻는다 */
export function providerFromStateCookie(stateCookie: string): SocialProvider | null {
  const p = stateCookie.replace(/_oauth_state$/, "");
  return (SOCIAL_PROVIDERS as readonly string[]).includes(p) ? (p as SocialProvider) : null;
}

/** 시도·결과 한 건을 남긴다. 기록 실패는 로그인 흐름을 막지 않는다. */
export async function recordSocialLogin(
  request: NextRequest,
  stateCookie: string,
  action: "start" | "success" | "fail",
  detail: { code?: string; member?: { id: string; name: string; role: Session["role"] } } = {},
): Promise<void> {
  try {
    const provider = providerFromStateCookie(stateCookie);
    if (!provider) return;
    const ua = request.headers.get("user-agent") || "";
    if (!ua || BOT_UA.test(ua)) return;
    const session: Session | null = detail.member
      ? { role: detail.member.role, id: detail.member.id, name: detail.member.name, iat: 0, exp: 0 }
      : null;
    await writeAudit(
      createAdminClient(),
      session,
      {
        action,
        table: SOCIAL_LOGIN_TABLE,
        recordId: provider,
        rowCount: 1,
        after: { provider, ...(detail.code ? { code: detail.code } : {}) },
      },
      request,
    );
  } catch (e) {
    console.warn("[social-health] 기록 실패:", e instanceof Error ? e.message : e);
  }
}

// ── 이상 감지 ──

/** 제공자까지 다녀온 것은 확인되는 실패 사유 — 연결 자체는 정상이라는 신호로 본다 */
const ROUND_TRIP_OK_CODES = new Set(["cancelled", "inactive"]);
/** 원인이 제공자 설정인지 알 수 없는 사유 — 정상 신호로도, 실패로도 세지 않는다 */
const NEUTRAL_CODES = new Set(["invalid_state"]);
/** 이 건수 이상 "시작만 하고 돌아오지 않음"이 이어지면 경고 */
const STALLED_THRESHOLD = 3;
/** 콜백 실패(토큰·프로필 오류)가 이 건수 이상 이어지면 경고 */
const FAILED_THRESHOLD = 2;
/** 방금 시작해 아직 진행 중일 수 있는 시도는 세지 않는다 */
const IN_PROGRESS_MS = 5 * 60 * 1000;
const LOOKBACK_DAYS = 45;

export interface SocialAttempt {
  at: string;
  kind: "stalled" | "failed";
  code: string | null;
  ip: string | null;
  device: string;
}

export interface ProviderHealth {
  provider: SocialProvider;
  status: "ok" | "warn";
  /** 마지막 정상 신호 이후, 시작만 하고 돌아오지 않은 시도 수 */
  stalled: number;
  /** 마지막 정상 신호 이후, 콜백에서 실패한 수 */
  failed: number;
  lastSuccessAt: string | null;
  /** 문제가 시작된 것으로 보이는 시각(마지막 정상 신호 이후 첫 시도) */
  since: string | null;
  /** 최근 문제 시도(최신순, 최대 10건) */
  attempts: SocialAttempt[];
}

/** 접속 기기를 사람이 읽을 수 있게 줄인다 */
export function deviceLabel(ua: string | null | undefined): string {
  if (!ua) return "알 수 없음";
  const os = /iPhone|iPod/.test(ua)
    ? "아이폰"
    : /iPad/.test(ua)
      ? "아이패드"
      : /Android/.test(ua)
        ? "안드로이드"
        : /Windows/.test(ua)
          ? "윈도우 PC"
          : /Macintosh|Mac OS X/.test(ua)
            ? "맥"
            : "기타";
  const app = /KAKAOTALK/i.test(ua)
    ? "카카오톡 안"
    : /NAVER\(inapp/i.test(ua)
      ? "네이버 앱 안"
      : /Edg\//.test(ua)
        ? "엣지"
        : /SamsungBrowser/.test(ua)
          ? "삼성 인터넷"
          : /Whale/.test(ua)
            ? "웨일"
            : /Chrome\/|CriOS/.test(ua)
              ? "크롬"
              : /Safari\//.test(ua)
                ? "사파리"
                : "";
  return app ? `${os} · ${app}` : os;
}

interface EventRow {
  at: string;
  action: string;
  record_id: string | null;
  after_data: { code?: string } | null;
  ip: string | null;
  user_agent: string | null;
}

export async function getSocialLoginHealth(db: SupabaseClient, now: number = Date.now()): Promise<ProviderHealth[]> {
  const since = new Date(now - LOOKBACK_DAYS * 86400000).toISOString();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (db.from("audit_logs") as any)
    .select("at, action, record_id, after_data, ip, user_agent")
    .eq("table_name", SOCIAL_LOGIN_TABLE)
    .gte("at", since)
    .order("at", { ascending: false })
    .limit(2000);
  if (error) throw new Error(error.message);
  const rows = ((data || []) as EventRow[]).slice().reverse(); // 오래된 것부터

  return SOCIAL_PROVIDERS.map((provider) => {
    const events = rows.filter(
      (r) => r.record_id === provider && !(r.action === "fail" && NEUTRAL_CODES.has(r.after_data?.code || "")),
    );
    let lastSuccessAt: string | null = null;
    // 마지막 정상 신호(성공, 또는 제공자를 다녀온 것이 확인되는 실패) 이후의 사건만 본다
    let tail: EventRow[] = [];
    for (const e of events) {
      const code = e.after_data?.code || null;
      if (e.action === "success") lastSuccessAt = e.at;
      if (e.action === "success" || (e.action === "fail" && code && ROUND_TRIP_OK_CODES.has(code))) tail = [];
      else tail.push(e);
    }

    const failedRows = tail.filter((e) => e.action === "fail");
    const startRows = tail.filter((e) => e.action === "start" && now - new Date(e.at).getTime() > IN_PROGRESS_MS);
    // 콜백 실패도 시작 한 건에서 나온 것이므로, 돌아오지 않은 시도 = 시작 - 콜백 실패
    const stalled = Math.max(0, startRows.length - failedRows.length);
    const failed = failedRows.length;
    const warn = stalled >= STALLED_THRESHOLD || failed >= FAILED_THRESHOLD;

    const attempts: SocialAttempt[] = [...startRows, ...failedRows]
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 10)
      .map((e) => ({
        at: e.at,
        kind: e.action === "fail" ? "failed" : "stalled",
        code: e.after_data?.code || null,
        ip: e.ip,
        device: deviceLabel(e.user_agent),
      }));

    return {
      provider,
      status: warn ? "warn" : "ok",
      stalled,
      failed,
      lastSuccessAt,
      since: warn ? (tail[0]?.at ?? null) : null,
      attempts: warn ? attempts : [],
    };
  });
}
