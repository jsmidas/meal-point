import { NextRequest, NextResponse } from "next/server";
import { NO_STORE_HEADERS, getPublicProductDetail } from "@/lib/public-cache";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 공개 상품 상세. 홈페이지에 게시된 상품만, 공개 컬럼만 돌려준다.
 * page: 발행된 상세페이지(없으면 null).
 * 서버 캐시에서 읽으며, 관리자가 상품·상세페이지를 저장하면 캐시가 비워져 바로 반영된다.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ product: null, page: null }, { status: 404, headers: NO_STORE_HEADERS });
  }

  try {
    const detail = await getPublicProductDetail(id.toLowerCase());
    return NextResponse.json(detail, { status: detail.product ? 200 : 404, headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[public/products/id] 상품 조회 실패", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { product: null, page: null, error: "상품을 불러오지 못했습니다." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
