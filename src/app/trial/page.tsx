"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ClipboardList,
  Clock,
  ExternalLink,
  AlertCircle,
  Loader2,
  ShieldAlert,
} from "lucide-react";

const TRIAL_URL = process.env.NEXT_PUBLIC_MEAL_PLAN_TRIAL_URL || "";

type Account = { login_id: string; login_pw: string };
type State =
  | { kind: "loading" }
  | { kind: "guest" }
  | { kind: "kakao_required" } // 로그인은 돼 있지만 카카오 인증 회원이 아님
  | { kind: "entering" } // 인증 완료 → 배정·시스템 진입 자동 진행 중
  | { kind: "active"; account: Account; expiresAt: string } // TRIAL_URL 미설정 폴백
  | { kind: "full" }
  | { kind: "used" } // 이미 체험을 마친 회원 (1인 1회)
  | { kind: "error" }; // 배정 중 오류

function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
}

const cautions = [
  "체험 환경은 여러 방문자가 함께 사용하는 하나의 시스템입니다. 다른 체험자가 입력한 데이터가 보이거나 수정될 수 있으니, 실제 운영 데이터나 개인정보(직원·거래처 연락처 등)는 입력하지 마세요.",
  "발주서·지시서 등 모든 문서는 체험용입니다. 실제 협력업체로 전송되지 않습니다.",
  "체험 계정은 발급 후 7일간 유효하며(한 분당 한 번), 체험 데이터는 주기적으로 초기 상태로 복원됩니다. 작성한 내용은 보관되지 않습니다.",
  "기능 둘러보기 용도이며 일부 기능(백업·시스템 설정 등 관리자 기능)은 제한됩니다.",
];

// useSearchParams 를 쓰는 화면은 Suspense 로 감싼다 (주소의 ?error= 를 첫 렌더링부터 알 수 있게)
export default function TrialPage() {
  return (
    <Suspense fallback={null}>
      <TrialPageInner />
    </Suspense>
  );
}

function TrialPageInner() {
  const searchParams = useSearchParams();
  const [state, setState] = useState<State>({ kind: "loading" });
  // 카카오 콜백 오류로 돌아온 경우(?error=...) 안내를 띄운다. 들어올 때의 주소로 한 번만 정한다.
  const [authError] = useState(() => !!searchParams.get("error"));

  // 체험 사이트로 자동 진입 (u/p 파라미터 = 원클릭 자동 로그인).
  // TRIAL_URL 미설정이면 폴백으로 계정 카드를 보여준다.
  function enterTrial(account: Account, expiresAt: string): boolean {
    if (!TRIAL_URL) {
      setState({ kind: "active", account, expiresAt });
      return false;
    }
    window.location.href = `${TRIAL_URL}?u=${encodeURIComponent(account.login_id)}&p=${encodeURIComponent(account.login_pw)}`;
    return true;
  }

  async function startTrial() {
    try {
      const res = await fetch("/api/trial", { method: "POST" });
      const d = await res.json();
      if (res.status === 401) {
        setState({ kind: "guest" });
        return;
      }
      if (d.status === "full") setState({ kind: "full" });
      else if (d.status === "used") setState({ kind: "used" });
      else if (d.status === "kakao_required") setState({ kind: "kakao_required" });
      else if (d.status === "active") {
        if (!enterTrial(d.account, d.expiresAt)) return;
        setState({ kind: "entering" });
      } else {
        // 배정 실패 — "배정하고 있습니다" 화면에 멈춰 있지 않게 오류로 안내
        setState({ kind: "error" });
      }
    } catch {
      setState({ kind: "error" });
    }
  }

  useEffect(() => {
    // 데모 서버는 미사용 시 자동 정지(autostop) — 켜지는 데 ~10초.
    // 페이지가 열리자마자 미리 깨워, 카카오 인증하는 동안 기동이 끝나게 한다 (응답은 안 읽음).
    if (TRIAL_URL) fetch(TRIAL_URL, { mode: "no-cors", cache: "no-store" }).catch(() => {});
    // 카카오 콜백 오류로 복귀한 경우: 새로고침해도 안내가 다시 뜨지 않도록 주소에서 ?error= 를 지운다
    if (authError) window.history.replaceState(null, "", "/trial");
    // 카카오 인증이 끝나 있으면 배정~시스템 진입까지 사람 손 없이 이어진다:
    // 인증됨+사용권 있음 → 즉시 이동 / 인증됨+미발급 → 자동 배정 후 이동
    fetch("/api/trial")
      .then((r) => r.json())
      .then((d) => {
        if (!d.authenticated) setState({ kind: "guest" });
        else if (d.status === "active") {
          if (!enterTrial(d.account, d.expiresAt)) return;
          setState({ kind: "entering" });
        } else if (d.status === "used") {
          setState({ kind: "used" });
        } else if (d.status === "kakao_required") {
          setState({ kind: "kakao_required" });
        } else {
          setState({ kind: "entering" });
          void startTrial();
        }
      })
      .catch(() => setState({ kind: "guest" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-bg-dark kr-wrap">
      {/* 미니 헤더 */}
      <header className="border-b border-border">
        <div className="max-w-3xl mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/" className="text-lg font-bold text-text-primary">밀포인트</Link>
          <Link href="/" className="text-sm text-text-muted hover:text-text-primary transition-colors">← 홈으로</Link>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-16">
        {/* 소개 */}
        <div className="text-center mb-12">
          <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-6">
            <ClipboardList className="text-primary" size={32} />
          </div>
          <h1 className="text-3xl font-bold text-text-primary mb-3">식단·급식관리 프로그램 무료 체험</h1>
          <p className="text-text-secondary max-w-xl mx-auto leading-relaxed">
            카카오 인증 한 번이면 1주일 동안 식단표 작성·영양분석·발주 관리를 직접 사용해 볼 수 있습니다.
          </p>
        </div>

        {/* 본문 카드 */}
        <div className="rounded-2xl border border-border bg-bg-card p-8">
          {state.kind === "loading" && (
            <div className="flex items-center justify-center py-10 text-text-muted">
              <Loader2 className="animate-spin mr-2" size={20} /> 확인 중...
            </div>
          )}

          {state.kind === "guest" && (
            <div className="text-center py-4">
              {authError && (
                <p className="text-red-400 text-sm mb-4">
                  인증 처리에 실패했습니다. 다시 시도해 주세요.
                </p>
              )}
              <p className="text-text-secondary mb-6">
                무료 체험을 시작하려면 카카오 인증이 필요합니다.<br />
                인증 후 체험 계정이 자동으로 배정됩니다.
              </p>
              <a
                href="/api/auth/kakao?next=/trial"
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl font-semibold text-sm text-[#191919]"
                style={{ backgroundColor: "#FEE500" }}
              >
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                  <path d="M10 1C4.477 1 0 4.477 0 8.667c0 2.7 1.752 5.076 4.396 6.443l-1.12 4.11a.3.3 0 00.456.326l4.764-3.16c.487.05.983.076 1.504.076 5.523 0 10-3.477 10-7.795C20 4.477 15.523 1 10 1z" fill="#191919" />
                </svg>
                카카오로 인증하고 체험 시작
              </a>
              <p className="text-text-muted text-xs mt-4">
                본 프로그램은 데모 프로그램으로 처음 사용 시 10초 정도 로딩이 있을 수 있습니다.
              </p>
            </div>
          )}

          {state.kind === "kakao_required" && (
            <div className="text-center py-4">
              {authError && (
                <p className="text-red-400 text-sm mb-4">
                  인증 처리에 실패했습니다. 다시 시도해 주세요.
                </p>
              )}
              <p className="text-text-primary font-semibold mb-2">카카오 인증이 필요합니다</p>
              <p className="text-text-secondary text-sm mb-6">
                무료 체험은 카카오 인증을 거친 회원에게 제공됩니다.<br />
                지금은 다른 방법으로 로그인되어 있습니다. 카카오로 인증하면 체험 계정이 자동으로 배정됩니다.
              </p>
              <a
                href="/api/auth/kakao?next=/trial"
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl font-semibold text-sm text-[#191919]"
                style={{ backgroundColor: "#FEE500" }}
              >
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                  <path d="M10 1C4.477 1 0 4.477 0 8.667c0 2.7 1.752 5.076 4.396 6.443l-1.12 4.11a.3.3 0 00.456.326l4.764-3.16c.487.05.983.076 1.504.076 5.523 0 10-3.477 10-7.795C20 4.477 15.523 1 10 1z" fill="#191919" />
                </svg>
                카카오로 인증하고 체험 시작
              </a>
              <p className="text-text-muted text-xs mt-4 leading-relaxed">
                카카오로 인증하면 이 브라우저는 카카오 계정으로 로그인된 상태가 됩니다.<br />
                기존 계정은 다시 로그인하면 그대로 사용할 수 있습니다.
              </p>
            </div>
          )}

          {state.kind === "entering" && (
            <div className="text-center py-8">
              <Loader2 className="animate-spin mx-auto mb-4 text-primary" size={28} />
              <p className="text-text-primary font-semibold mb-1">인증 완료 — 체험 계정을 배정하고 있습니다</p>
              <p className="text-text-secondary text-sm">잠시 후 식단관리 시스템으로 자동 이동합니다...</p>
              <p className="text-text-muted text-xs mt-3">
                본 프로그램은 데모 프로그램으로 처음 사용 시 10초 정도 로딩이 있을 수 있습니다.
              </p>
            </div>
          )}

          {state.kind === "active" && (
            <div>
              <div className="flex items-center gap-2 text-emerald-400 text-sm font-semibold mb-4">
                <Clock size={16} /> {formatDate(state.expiresAt)}까지 이용 가능
              </div>
              <p className="text-text-secondary text-sm mb-4">아래 계정으로 식단관리 프로그램에 로그인하세요.</p>
              <div className="rounded-xl border border-border bg-bg-dark p-5 mb-6 space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-xs text-text-muted">아이디</span>
                  <span className="font-mono font-semibold text-text-primary select-all">{state.account.login_id}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-xs text-text-muted">비밀번호</span>
                  <span className="font-mono font-semibold text-text-primary select-all">{state.account.login_pw}</span>
                </div>
              </div>
              {TRIAL_URL ? (
                <a
                  /* u/p 파라미터 = 체험 사이트 원클릭 자동 로그인 (login.html 이 읽어 즉시 로그인 후 주소에서 제거) */
                  href={`${TRIAL_URL}?u=${encodeURIComponent(state.account.login_id)}&p=${encodeURIComponent(state.account.login_pw)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary text-bg-dark font-semibold text-sm hover:bg-primary-dark transition-colors"
                >
                  체험 시작하기 — 클릭 한 번으로 자동 로그인 <ExternalLink size={16} />
                </a>
              ) : (
                <Link
                  href="/#contact"
                  className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-bg-card-hover text-text-secondary font-semibold text-sm border border-border"
                >
                  체험 사이트 준비 중 — 문의하기
                </Link>
              )}
            </div>
          )}

          {state.kind === "used" && (
            <div className="text-center py-4">
              <div className="w-14 h-14 rounded-xl bg-primary/10 flex items-center justify-center mx-auto mb-4">
                <Clock className="text-primary" size={28} />
              </div>
              <p className="text-text-primary font-semibold mb-2">무료 체험 기간이 종료되었습니다</p>
              <p className="text-text-secondary text-sm mb-6">
                무료 체험은 한 분당 한 번(7일) 제공됩니다.<br />
                계속 사용하시거나 한 번 더 체험이 필요하시면 문의해 주세요.
              </p>
              <Link
                href="/#contact"
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary text-bg-dark font-semibold text-sm hover:bg-primary-dark transition-colors"
              >
                도입·재체험 문의하기
              </Link>
            </div>
          )}

          {state.kind === "error" && (
            <div className="text-center py-4">
              <div className="w-14 h-14 rounded-xl bg-red-500/10 flex items-center justify-center mx-auto mb-4">
                <AlertCircle className="text-red-400" size={28} />
              </div>
              <p className="text-text-primary font-semibold mb-2">체험 계정을 준비하지 못했습니다</p>
              <p className="text-text-secondary text-sm mb-6">잠시 후 다시 시도해 주세요. 계속되면 문의해 주세요.</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl border border-border text-text-primary font-semibold text-sm hover:bg-bg-card-hover transition-colors"
              >
                다시 시도
              </button>
            </div>
          )}

          {state.kind === "full" && (
            <div className="text-center py-4">
              <div className="w-14 h-14 rounded-xl bg-yellow-500/10 flex items-center justify-center mx-auto mb-4">
                <AlertCircle className="text-yellow-400" size={28} />
              </div>
              <p className="text-text-primary font-semibold mb-2">현재 체험 정원이 모두 찼습니다</p>
              <p className="text-text-secondary text-sm">
                기존 체험이 만료되면 자리가 생깁니다. 잠시 후 다시 시도해 주세요.
              </p>
            </div>
          )}
        </div>

        {/* 주의사항 */}
        <div className="mt-8 rounded-2xl border border-border bg-bg-card/50 p-6">
          <div className="flex items-center gap-2 text-text-primary font-semibold text-sm mb-3">
            <ShieldAlert size={16} className="text-primary" /> 로그인 전 알아두세요
          </div>
          <ul className="space-y-2">
            {cautions.map((c, i) => (
              <li key={i} className="text-sm text-text-secondary flex gap-2">
                <span className="text-primary">•</span>
                <span>{c}</span>
              </li>
            ))}
          </ul>
        </div>
      </main>
    </div>
  );
}
