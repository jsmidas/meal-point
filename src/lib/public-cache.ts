import { unstable_cache } from "next/cache";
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

/** 이 테이블이 바뀌면 공개 상품 캐시를 비운다 */
export const PUBLIC_PRODUCT_TABLES = new Set(["products", "product_pages"]);

/** 상품 응답은 CDN·브라우저에 저장하지 않는다 — 저장해 두면 서버 캐시를 비워도 옛 응답이 나간다 */
export const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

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
