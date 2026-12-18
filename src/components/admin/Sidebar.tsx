"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Building2,
  Package,
  ShoppingCart,
  FileText,
  ClipboardList,
  Receipt,
  TrendingUp,
  Warehouse,
  Home,
  Menu,
  X,
  LogOut,
  Bell,
  FileEdit,
  ArrowDownCircle,
  ArrowUpCircle,
  BadgeDollarSign,
  CreditCard,
  Settings,
  Users,
  KeyRound,
  History,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const navItems = [
  { href: "/admin", label: "대시보드", icon: LayoutDashboard },
  { href: "/admin/companies", label: "거래처 관리", icon: Building2 },
  { href: "/admin/accounts", label: "발주 계정", icon: Users },
  { href: "/admin/products", label: "상품 관리", icon: Package },
  { href: "/admin/prices", label: "단가 관리", icon: BadgeDollarSign },
  { href: "/admin/inbound", label: "입고 관리", icon: ArrowDownCircle },
  { href: "/admin/sales", label: "판매 관리", icon: ArrowUpCircle },
  { href: "/admin/inventory", label: "재고 수불", icon: Warehouse },
  { href: "/admin/orders", label: "주문 관리", icon: ShoppingCart },
  { href: "/admin/quotes", label: "견적서", icon: ClipboardList },
  { href: "/admin/statements", label: "거래명세서", icon: FileText },
  { href: "/admin/billing", label: "정산 관리", icon: Receipt },
  { href: "/admin/payments", label: "개인결제", icon: CreditCard },
  { href: "/admin/pnl", label: "손익 현황", icon: TrendingUp },
  { href: "/admin/popups", label: "팝업 관리", icon: Bell },
  { href: "/admin/pages", label: "상세페이지", icon: FileEdit },
  { href: "/admin/trial", label: "체험 관리", icon: KeyRound },
  { href: "/admin/audit", label: "변경 이력", icon: History },
  { href: "/admin/settings", label: "회사 설정", icon: Settings },
];

export default function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [pendingPortalCount, setPendingPortalCount] = useState(0);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);

  // 미처리 포털 발주(승인 대기) 수 — 주문 관리 메뉴 알림 배지 / 가입 승인 대기 수 — 발주 계정 배지
  useEffect(() => {
    const supabase = createClient();
    async function loadPending() {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { count } = await (supabase.from("orders") as any)
        .select("id", { count: "exact", head: true })
        .eq("source", "portal")
        .eq("status", "pending");
      setPendingPortalCount(count || 0);
      try {
        const res = await fetch("/api/admin/accounts?pending=1");
        const data = await res.json();
        if (data.ok) setPendingApprovalCount((data.members as { approval_status: string }[]).filter((m) => m.approval_status === "pending").length);
      } catch { /* 무시 */ }
    }
    loadPending();
    // 경로 이동 시(승인/반려 후) 다시 집계
  }, [pathname]);

  async function handleLogout() {
    await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
    // 화면을 새로 받아, 로그인 상태에서 미리 받아 둔 이동 결과가 남지 않게 한다
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- 일부러 전체 새로고침 이동
    window.location.assign("/login");
  }

  const isActive = (href: string) =>
    href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);

  // 메뉴 목록 — 모바일·데스크톱 두 곳에서 같은 내용을 쓴다.
  // 컴포넌트로 정의하면 그릴 때마다 새 컴포넌트가 되어 메뉴 전체가 다시 만들어지므로, 요소로 만들어 둔다.
  const nav = (
    <>
      {navItems.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          onClick={() => setOpen(false)}
          className={`flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-[13px] font-medium transition-colors ${
            isActive(item.href)
              ? "bg-primary/10 text-primary"
              : "text-text-secondary hover:bg-bg-card-hover hover:text-text-primary"
          }`}
        >
          <item.icon size={16} />
          <span className="flex-1">{item.label}</span>
          {item.href === "/admin/orders" && pendingPortalCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-[1.1rem] h-[18px] px-1 rounded-full bg-primary text-bg-dark text-[11px] font-bold">
              {pendingPortalCount}
            </span>
          )}
          {item.href === "/admin/accounts" && pendingApprovalCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-[1.1rem] h-[18px] px-1 rounded-full bg-primary text-bg-dark text-[11px] font-bold" title="가입 승인 대기">
              {pendingApprovalCount}
            </span>
          )}
        </Link>
      ))}
    </>
  );

  return (
    <>
      {/* Mobile Header */}
      <div className="lg:hidden flex items-center justify-between px-4 py-3 border-b border-border bg-bg-dark">
        <Link href="/" className="text-lg font-bold text-text-primary">
          밀포인트
        </Link>
        <button onClick={() => setOpen(!open)} className="text-text-primary">
          {open ? <X size={24} /> : <Menu size={24} />}
        </button>
      </div>
      {open && (
        <div className="lg:hidden fixed inset-0 top-[53px] z-40 bg-bg-dark/95 backdrop-blur-md p-4">
          <nav className="space-y-1">
            {nav}
          </nav>
        </div>
      )}

      {/* Desktop Sidebar — 컴팩트 간격 + 화면 고정(sticky) + 넘치면 메뉴 영역만 스크롤 */}
      <aside className="hidden lg:flex flex-col w-56 h-screen sticky top-0 border-r border-border bg-bg-dark p-3">
        <div className="flex items-center gap-2 px-3 py-2 mb-2">
          <Link href="/" className="text-lg font-bold text-text-primary">
            밀포인트
          </Link>
          <span className="text-xs text-text-muted bg-bg-card px-2 py-0.5 rounded-full">
            관리자
          </span>
        </div>
        <nav className="space-y-0.5 flex-1 min-h-0 overflow-y-auto">
          {nav}
        </nav>
        <div className="border-t border-border pt-2 mt-2 space-y-0.5">
          <Link
            href="/"
            className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-[13px] text-text-muted hover:text-text-primary transition-colors"
          >
            <Home size={16} />
            홈페이지로 돌아가기
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-[13px] text-red-400 hover:bg-red-400/10 transition-colors"
          >
            <LogOut size={16} />
            로그아웃
          </button>
        </div>
      </aside>
    </>
  );
}
