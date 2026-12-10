import { unstable_cache } from "next/cache";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { PUBLIC_PRODUCT_COLUMNS, isPublished, type PublicProduct } from "@/lib/public-data";

/**
 * 공개 상품 데이터의 서버 캐시 (서버 전용 — 브라우저 코드에서 import 하지 않는다).
 *
 * 홈페이지·카탈로그·상품 상세가 읽는 상품 정보를 서버에 저장해 두고,
 * 관리자가 상품이나 상세페이지를 저장하면(/api/db) 이 태그를 비워 다음 방문부터 바로 새 값이 나가게 한다.
 * 예전에는 CDN 이 응답을 1분(+5분) 붙잡고 있어서, 고친 내용이 홈페이지에 몇 분 늦게 보였다.
 */
export const PUBLIC_PRODUCTS_TAG = "public-products";

/**
 * 관리자 화면을 거치지 않고 DB를 직접 고친 경우(스크립트 등)에도 이 시간 안에는 반영된다.
 */
const FALLBACK_REVALIDATE_SEC = 300;

/** 로고·팝업(공개 화면 공통 정보) 캐시의 태그 */
export const PUBLIC_SITE_TAG = "public-site";

/** 테이블이 바뀌면 비울 공개 캐시 태그. 여기에 없는 테이블은 공개 화면에 나가지 않는다. */
const TAG_BY_TABLE: Record<string, string> = {
  products: PUBLIC_PRODUCTS_TAG,
  product_pages: PUBLIC_PRODUCTS_TAG,
  popups: PUBLIC_SITE_TAG,
  company_info: PUBLIC_SITE_TAG,
};

/** 관리자가 이 테이블을 고쳤을 때 비워야 할 공개 캐시 태그 (없으면 null) */
export function publicCacheTagFor(table: string): string | null {
  return TAG_BY_TABLE[table] ?? null;
}

/** 공개 응답은 CDN·브라우저에 저장하지 않는다 — 저장해 두면 서버 캐시를 비워도 옛 응답이 나간다 */
export const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

/**
 * 단가는 승인된 업체(거래처가 연결된 계정)와 관리자에게만 내보낸다. 그 밖의 요청에는 selling_price 를 지운 사본을 돌려준다.
 * 화면에서만 가리면 응답을 열어 보는 것으로 단가를 알 수 있으므로 서버에서 뺀다.
 */
export async function canSeePrice(request: NextRequest): Promise<boolean> {
  const session = await verifySession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return false;
  if (session.role === "admin" || session.role === "super_admin") return true;
  return session.role === "company" && !!session.company_id;
}

export function withoutPrice<T extends PublicProduct>(product: T): T {
  return { ...product, selling_price: null };
}

export interface PublicProductList {
  products: PublicProduct[];
  pages: { product_id: string; hero_images: string[] | null }[];
}

/** 판매 중이고 홈페이지에 게시된 상품 + 발행된 상세페이지의 대표 이미지. 조회 실패는 던진다(실패 결과를 저장하지 않도록). */
export const getPublicProductList = unstable_cache(
  async (): Promise<PublicProductList> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = createAdminClient() as any;
    const [prods, pages] = await Promise.all([
      db.from("products").select(PUBLIC_PRODUCT_COLUMNS).eq("is_active", true).order("name"),
      db.from("product_pages").select("product_id, hero_images").eq("is_published", true),
    ]);
    if (prods.error) throw new Error(prods.error.message);

    const products: PublicProduct[] = (prods.data || []).filter(isPublished);
    const publishedIds = new Set(products.map((p) => p.id));
    const pageRows = (pages.data || []).filter((pg: { product_id: string }) => publishedIds.has(pg.product_id));
    return { products, pages: pageRows };
  },
  ["public-product-list"],
  { tags: [PUBLIC_PRODUCTS_TAG], revalidate: FALLBACK_REVALIDATE_SEC },
);

export interface PublicProductDetail {
  product: PublicProduct | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page: any | null;
}

/** 상품 한 건 + 발행된 상세페이지. 없거나 미게시면 product 가 null. 조회 실패는 던진다. */
export const getPublicProductDetail = unstable_cache(
  async (id: string): Promise<PublicProductDetail> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = createAdminClient() as any;
    const { data: product, error } = await db
      .from("products")
      .select(PUBLIC_PRODUCT_COLUMNS)
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    // 미게시 상품은 주소를 직접 알아도 볼 수 없다
    if (!product || !isPublished(product)) return { product: null, page: null };

    const { data: page } = await db
      .from("product_pages")
      .select("*")
      .eq("product_id", id)
      .eq("is_published", true)
      .maybeSingle();
    return { product, page: page || null };
  },
  ["public-product-detail"],
  { tags: [PUBLIC_PRODUCTS_TAG], revalidate: FALLBACK_REVALIDATE_SEC },
);

export interface PublicSiteInfo {
  logo_image_url: string | null;
  popups: {
    id: string;
    title: string | null;
    content: string | null;
    image_url: string | null;
    link_url: string | null;
    sort_order: number | null;
  }[];
}

/**
 * 로고 주소와 그날 노출할 팝업. 회사 정보에서는 로고만 내보낸다(계좌번호·직인 이미지 주소 등은 공개하지 않는다).
 * today(한국 날짜)를 인자로 받아, 날짜가 바뀌면 노출 기간이 새로 계산되게 한다.
 * 조회 실패는 던진다(실패 결과를 저장하지 않도록).
 */
export const getPublicSiteInfo = unstable_cache(
  async (today: string): Promise<PublicSiteInfo> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = createAdminClient() as any;
    const [info, popups] = await Promise.all([
      db.from("company_info").select("logo_image_url").limit(1).maybeSingle(),
      db
        .from("popups")
        .select("id, title, content, image_url, link_url, sort_order")
        .eq("is_active", true)
        .or(`start_date.is.null,start_date.lte.${today}`)
        .or(`end_date.is.null,end_date.gte.${today}`)
        .order("sort_order", { ascending: true }),
    ]);
    if (info.error) throw new Error(`회사 정보: ${info.error.message}`);
    if (popups.error) throw new Error(`팝업: ${popups.error.message}`);
    return { logo_image_url: info.data?.logo_image_url ?? null, popups: popups.data || [] };
  },
  ["public-site-info"],
  { tags: [PUBLIC_SITE_TAG], revalidate: FALLBACK_REVALIDATE_SEC },
);
