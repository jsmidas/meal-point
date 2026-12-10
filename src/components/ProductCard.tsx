import Image from "next/image";
import Link from "next/link";
import { badgeColors } from "@/lib/categories";

export interface ProductCardItem {
  id: string;
  name: string;
  image: string;
  badge: string;
  href?: string;
  /** 기본 단가(EA). 서버가 승인 업체·관리자에게만 내려 주며, 카드에는 관리자에게만 쓴다 */
  basePrice?: number | null;
}

export default function ProductCard({
  product,
  contactHref = "#contact",
  price,
  priceLabel = "업체 단가",
  approvedOnlyNotice = false,
}: {
  product: ProductCardItem;
  contactHref?: string;
  /** 표시할 단가(EA, 부가세 별도) — 승인 업체는 적용 단가, 관리자는 기본 단가 */
  price?: number | null;
  /** 단가 옆에 붙는 이름. 관리자에게 기본 단가를 보여 줄 때 '기본 단가'로 바꾼다 */
  priceLabel?: string;
  /** 단가를 볼 수 없는 방문자(비로그인·미승인 회원)에게 '가격문의' 대신 안내 문구를 보여 준다 */
  approvedOnlyNotice?: boolean;
}) {
  const Card = (
    <div className="group rounded-2xl border border-border bg-bg-card overflow-hidden hover:border-border-light hover:bg-bg-card-hover transition-all h-full">
      <div className="relative aspect-[4/3] overflow-hidden bg-bg-dark">
        {product.image.startsWith("http") ? (
          <img
            src={product.image}
            alt={product.name}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
          />
        ) : (
          <Image
            src={product.image}
            alt={product.name}
            fill
            className="object-cover group-hover:scale-105 transition-transform duration-500"
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
          />
        )}
      </div>
      <div className="p-5">
        <span
          className={`inline-block px-3 py-1 rounded-full text-xs font-medium mb-3 ${
            badgeColors[product.badge] || "bg-bg-card text-text-muted"
          }`}
        >
          {product.badge}
        </span>
        <h4 className="text-lg font-semibold text-text-primary mb-1">
          {product.name}
        </h4>
        {price != null ? (
          <p className="mb-3">
            <span className="text-lg font-bold text-primary">{price.toLocaleString()}원</span>
            <span className="text-xs text-text-muted ml-1.5">EA · {priceLabel} · VAT 별도</span>
          </p>
        ) : approvedOnlyNotice ? (
          <p className="text-xs text-text-muted mb-3">단가는 승인된 업체에만 표시됩니다</p>
        ) : (
          <p className="text-sm text-text-muted mb-3">가격문의</p>
        )}
        <span className="inline-flex items-center text-sm font-medium text-primary">
          {product.href ? "상세보기" : "문의하기"}
        </span>
      </div>
    </div>
  );

  if (product.href) {
    return <Link href={product.href}>{Card}</Link>;
  }
  return <a href={contactHref}>{Card}</a>;
}
