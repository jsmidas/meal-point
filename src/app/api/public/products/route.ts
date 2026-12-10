import { NextRequest, NextResponse } from "next/server";
import { NO_STORE_HEADERS, getPublicProductList, isLoggedInRequest, withoutPrice } from "@/lib/public-cache";

export const runtime = "nodejs";

/**
 * 공개 상품 목록 (랜딩·카탈로그용).
 * 판매 중이고 홈페이지에 게시된 상품만, 공개 컬럼만 돌려준다.
 * pages: 발행된 상세페이지가 있는 상품의 대표 이미지(hero_images).
 * 서버 캐시에서 읽으며, 관리자가 상품을 저장하면 캐시가 비워져 바로 반영된다.
 */
export async function GET(request: NextRequest) {
  try {
    const list = await getPublicProductList();
    // 단가는 로그인한 사람에게만 내보낸다
    const body = (await isLoggedInRequest(request)) ? list : { ...list, products: list.products.map(withoutPrice) };
    return NextResponse.json(body, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[public/products] 상품 조회 실패", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { products: [], pages: [], error: "상품을 불러오지 못했습니다." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
