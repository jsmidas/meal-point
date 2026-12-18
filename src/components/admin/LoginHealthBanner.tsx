"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";

interface Attempt {
  at: string;
  kind: "stalled" | "failed";
  code: string | null;
  ip: string | null;
  device: string;
}

interface ProviderHealth {
  provider: "kakao" | "naver" | "google";
  status: "ok" | "warn";
  stalled: number;
  failed: number;
  lastSuccessAt: string | null;
  since: string | null;
  attempts: Attempt[];
}

const PROVIDER_LABELS: Record<ProviderHealth["provider"], string> = {
  kakao: "카카오",
  naver: "네이버",
  google: "구글",
};

const FAIL_LABELS: Record<string, string> = {
  token_failed: "인증 키 오류",
  profile_failed: "회원 정보 조회 오류",
};

function when(iso: string | null): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** 소셜 로그인이 연달아 완료되지 않을 때 관리자 화면 맨 위에 띄우는 경고. 정상이면 아무것도 그리지 않는다. */
export default function LoginHealthBanner() {
  const [warnings, setWarnings] = useState<ProviderHealth[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/admin/login-health", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive || !j?.ok) return;
        setWarnings((j.providers as ProviderHealth[]).filter((p) => p.status === "warn"));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (warnings.length === 0) return null;

  return (
    <div className="mb-6 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 print:hidden">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-start gap-3 text-left">
        <AlertTriangle size={20} className="mt-0.5 shrink-0 text-red-400" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-red-400">
            {warnings.map((w) => PROVIDER_LABELS[w.provider]).join("·")} 로그인이 되지 않는 것 같습니다
          </p>
          {warnings.map((w) => (
            <p key={w.provider} className="mt-0.5 text-sm text-text-secondary">
              {PROVIDER_LABELS[w.provider]}: {when(w.since)}부터{" "}
              {w.stalled > 0 && `시도 ${w.stalled}건이 완료되지 않음`}
              {w.stalled > 0 && w.failed > 0 && ", "}
              {w.failed > 0 && `로그인 처리 실패 ${w.failed}건`}
              {" · "}
              마지막 성공 {w.lastSuccessAt ? when(w.lastSuccessAt) : "기록 없음"}
            </p>
          ))}
        </div>
        {open ? (
          <ChevronDown size={18} className="mt-1 shrink-0 text-text-muted" />
        ) : (
          <ChevronRight size={18} className="mt-1 shrink-0 text-text-muted" />
        )}
      </button>

      {open && (
        <div className="mt-3 border-t border-red-400/20 pt-3 text-sm">
          <p className="text-text-secondary">
            로그인을 시작한 사람이 사이트로 돌아오지 못하고 있습니다. 해당 로그인 서비스의 개발자 설정(리다이렉트 주소,
            인증 키, 서비스 상태)을 확인해 주세요. 로그인이 한 번 성공하면 이 경고는 자동으로 사라집니다.
          </p>
          <p className="mt-1 text-xs text-text-muted">
            완료되지 않은 시도는 로그인 전에 막힌 것이라 누구인지 알 수 없고, 접속 주소(IP)와 기기만 남습니다.
          </p>
          {warnings.map((w) => (
            <div key={w.provider} className="mt-3">
              <p className="font-medium text-text-primary">{PROVIDER_LABELS[w.provider]} 최근 시도</p>
              <table className="mt-1 w-full text-xs">
                <thead>
                  <tr className="text-left text-text-muted">
                    <th className="py-1 pr-4 font-medium">시각</th>
                    <th className="py-1 pr-4 font-medium">결과</th>
                    <th className="py-1 pr-4 font-medium">기기</th>
                    <th className="py-1 font-medium">IP</th>
                  </tr>
                </thead>
                <tbody>
                  {w.attempts.map((a, i) => (
                    <tr key={`${a.at}-${i}`} className="text-text-secondary">
                      <td className="whitespace-nowrap py-0.5 pr-4">{when(a.at)}</td>
                      <td className="whitespace-nowrap py-0.5 pr-4">
                        {a.kind === "stalled" ? "완료되지 않음" : FAIL_LABELS[a.code || ""] || "로그인 처리 실패"}
                      </td>
                      <td className="whitespace-nowrap py-0.5 pr-4">{a.device}</td>
                      <td className="py-0.5 font-mono">{a.ip || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
