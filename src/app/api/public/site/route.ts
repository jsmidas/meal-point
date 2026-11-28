import { NextResponse } from "next/server";
import { NO_STORE_HEADERS, getPublicSiteInfo } from "@/lib/public-cache";
import { todayKST } from "@/lib/utils";

export const runtime = "nodejs";

/**
 * 공개 화면 공통 정보: 로고 주소와 지금 노출할 팝업.
 * 서버 캐시에서 읽으며, 관리자가 팝업이나 회사 정보를 저장하면 캐시가 비워져 바로 반영된다.
 * 조회에 실패하면 로고·팝업 없이 내보낸다(화면은 그대로 뜬다).
 */
export async function GET() {
  try {
    const info = await getPublicSiteInfo(todayKST());
    return NextResponse.json(info, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[public/site] 조회 실패", err instanceof Error ? err.message : err);
    return NextResponse.json({ logo_image_url: null, popups: [] }, { headers: NO_STORE_HEADERS });
  }
}
