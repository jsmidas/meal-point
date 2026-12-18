"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Menu, X, LogOut, BadgeCheck, Clock } from "lucide-react";
import { isAdminRole } from "@/lib/auth/roles";

const navLinks = [
  { href: "#products", label: "제품" },
  { href: "#solutions", label: "솔루션" },
  { href: "#why", label: "왜 밀포인트" },
  { href: "#process", label: "주문방법" },
  { href: "#contact", label: "문의하기" },
];

export default function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [auth, setAuth] = useState<{
    authenticated: boolean;
    role?: string;
    name?: string | null;
    company_name?: string | null;
    approval_status?: string;
  }>({ authenticated: false });
  const [logoUrl, setLogoUrl] = useState<string | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    fetch("/api/auth")
      .then((res) => res.json())
      .then((data) => setAuth(data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    // 로고는 서버(/api/public/site)가 로고 주소만 골라 준다 — 회사 정보 테이블을 브라우저에서 직접 읽지 않는다
    fetch("/api/public/site")
      .then((res) => res.json())
      .then((data: { logo_image_url?: string | null }) => {
        if (data?.logo_image_url) setLogoUrl(data.logo_image_url);
      })
      .catch(() => {});
  }, []);

  async function handleLogout() {
    await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
    // 화면을 새로 받는다 — 로그인 상태에서 미리 받아 둔 이동 결과(예: /login → 홈으로 되돌림)가
    // 브라우저에 남아 있으면, 로그아웃 뒤 '로그인' 버튼이 그 낡은 결과를 따라가 먹히지 않는다
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- 일부러 전체 새로고침 이동
    window.location.assign("/");
  }

  const displayName = isAdminRole(auth.role) ? "관리자" : auth.name || "회원";
  const isApprovedCompany = auth.authenticated && auth.role === "company" && !!auth.company_name;
  const isPending = auth.authenticated && auth.role === "member" && auth.approval_status === "pending";
  const canRequest = auth.authenticated && auth.role === "member" && !isPending;

  /** 승인 업체 배지 + 업체명 / 승인 대기 / 승인 요청 링크 */
  const statusBadge = (compact = false) => {
    if (isApprovedCompany) {
      return (
        <span className={`inline-flex items-center gap-1.5 rounded-full bg-emerald-400/10 text-emerald-400 font-semibold ${compact ? "px-2.5 py-1 text-xs" : "px-3 py-1 text-xs"}`} title="관리자 승인을 받은 업체입니다">
          <BadgeCheck size={14} /> 승인 업체 · {auth.company_name}
        </span>
      );
    }
    if (isPending) {
      return (
        <Link href="/account" className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/10 text-amber-400 text-xs font-semibold" title="관리자 승인 대기 중">
          <Clock size={14} /> 승인 대기
        </Link>
      );
    }
    if (canRequest) {
      return (
        <Link href="/account" className="inline-flex items-center px-3 py-1 rounded-full border border-primary/40 text-primary text-xs font-semibold hover:bg-primary/10 transition-colors">
          업체 승인 요청
        </Link>
      );
    }
    return null;
  };
  // 거래처(발주 계정)로 로그인돼 있으면 주문 전용 페이지로, 아니면 로그인(→ 메인) 거쳐 진입
  const orderHref =
    auth.authenticated && auth.role === "company" ? "/portal/order/new" : "/login";

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
        scrolled
          ? "bg-bg-dark/90 backdrop-blur-md shadow-lg"
          : "bg-transparent"
      }`}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link href="/" className="flex items-center gap-2">
          {logoUrl ? (
            <img src={logoUrl} alt="밀포인트" className="h-8 w-auto object-contain" />
          ) : (
            <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
              <rect width="32" height="32" rx="8" fill="url(#logoGrad)" />
              <path
                d="M8 22V12a2 2 0 012-2h12a2 2 0 012 2v10"
                stroke="#fff"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M6 22h20"
                stroke="#fff"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="16" cy="16" r="3" stroke="#fff" strokeWidth="1.5" />
              <defs>
                <linearGradient
                  id="logoGrad"
                  x1="0"
                  y1="0"
                  x2="32"
                  y2="32"
                >
                  <stop stopColor="#E8A04A" />
                  <stop offset="1" stopColor="#7C6AEF" />
                </linearGradient>
              </defs>
            </svg>
          )}
          <span className="text-lg font-bold text-text-primary">밀포인트</span>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden md:flex items-center gap-8">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-sm text-text-secondary hover:text-primary transition-colors"
            >
              {link.label}
            </a>
          ))}
          {/* /login·/register 는 로그인 여부에 따라 서버가 다른 곳으로 돌려보내므로 미리 받아 두지 않는다 */}
          <Link
            href={orderHref}
            prefetch={false}
            className="text-sm px-5 py-2 rounded-full bg-primary text-bg-dark font-semibold hover:bg-primary-dark transition-colors"
          >
            주문하기
          </Link>
          {auth.authenticated ? (
            <div className="flex items-center gap-3">
              {isAdminRole(auth.role) && (
                <Link
                  href="/admin"
                  className="text-sm text-primary hover:underline"
                >
                  관리자
                </Link>
              )}
              {statusBadge()}
              <Link href={isAdminRole(auth.role) ? "/admin" : "/account"} className="text-sm text-text-primary font-medium hover:text-primary transition-colors">
                {displayName}님
              </Link>
              <button
                onClick={handleLogout}
                className="text-text-muted hover:text-red-400 transition-colors"
                aria-label="로그아웃"
              >
                <LogOut size={16} />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                prefetch={false}
                className="text-sm px-4 py-2 rounded-full border border-border text-text-secondary hover:text-primary hover:border-primary transition-colors"
              >
                로그인
              </Link>
              <Link
                href="/register"
                prefetch={false}
                className="text-sm px-4 py-2 rounded-full border border-primary/40 text-primary hover:bg-primary/10 transition-colors"
              >
                회원가입
              </Link>
            </div>
          )}
        </nav>

        {/* Mobile Toggle */}
        <button
          className="md:hidden text-text-primary"
          onClick={() => setMobileOpen(!mobileOpen)}
          aria-label="메뉴"
        >
          {mobileOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </div>

      {/* Mobile Nav */}
      {mobileOpen && (
        <nav className="md:hidden bg-bg-dark/95 backdrop-blur-md border-t border-border px-6 py-4">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="block py-3 text-text-secondary hover:text-primary transition-colors"
              onClick={() => setMobileOpen(false)}
            >
              {link.label}
            </a>
          ))}
          <Link
            href={orderHref}
            prefetch={false}
            className="block my-2 py-3 text-center rounded-full bg-primary text-bg-dark font-semibold hover:bg-primary-dark transition-colors"
            onClick={() => setMobileOpen(false)}
          >
            주문하기
          </Link>
          {auth.authenticated ? (
            <>
              {isAdminRole(auth.role) && (
                <Link
                  href="/admin"
                  className="block py-3 text-primary"
                  onClick={() => setMobileOpen(false)}
                >
                  관리자 페이지
                </Link>
              )}
              <div className="py-2" onClick={() => setMobileOpen(false)}>
                {statusBadge(true)}
              </div>
              <div className="flex items-center justify-between py-3">
                <Link
                  href={isAdminRole(auth.role) ? "/admin" : "/account"}
                  className="text-text-primary font-medium"
                  onClick={() => setMobileOpen(false)}
                >
                  {displayName}님
                </Link>
                <button
                  onClick={() => {
                    setMobileOpen(false);
                    handleLogout();
                  }}
                  className="text-sm text-red-400"
                >
                  로그아웃
                </button>
              </div>
            </>
          ) : (
            <Link
              href="/login"
              prefetch={false}
              className="block py-3 text-text-secondary hover:text-primary transition-colors"
              onClick={() => setMobileOpen(false)}
            >
              로그인
            </Link>
          )}
          {!auth.authenticated && (
            <Link
              href="/register"
              prefetch={false}
              className="block py-3 text-primary hover:underline"
              onClick={() => setMobileOpen(false)}
            >
              회원가입 (업체 승인 요청)
            </Link>
          )}
        </nav>
      )}
    </header>
  );
}
