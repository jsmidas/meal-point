import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminSession } from "@/lib/auth/guard";
import { getSocialLoginHealth } from "@/lib/auth/social-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 소셜 로그인(카카오·네이버·구글) 이상 여부 — 관리자 화면 상단 경고용. 관리자 전용. */
export async function GET(request: NextRequest) {
  const session = await getAdminSession(request);
  if (!session) {
    return NextResponse.json({ ok: false, error: "관리자 권한이 필요합니다." }, { status: 401 });
  }
  try {
    const providers = await getSocialLoginHealth(createAdminClient());
    return NextResponse.json({ ok: true, providers }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[login-health] 조회 실패", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "조회에 실패했습니다." }, { status: 500 });
  }
}
