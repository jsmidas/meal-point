"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, FileText, X, ZoomIn, ZoomOut } from "lucide-react";

/**
 * 사업자등록증 표시·열람 (관리자 화면 공용).
 *
 * 등록증은 회원이 올린 파일(members.biz_cert_path, 비공개 버킷)이다. 거래처에는 그 거래처에 연결된
 * 회원의 등록증을 보여 준다. 파일은 누를 때마다 5분짜리 서명 URL을 받아 화면 안에서 크게 띄운다.
 */

interface CertRow {
  member_id: string;
  company_id: string | null;
  kind: "pdf" | "image";
  thumb: string | null;
}

export interface BizCertIndex {
  /** 등록증을 올린 회원 → 목록용 축소 이미지 URL (PDF 는 null) */
  byMember: Map<string, string | null>;
  /** 거래처 → 그 거래처 회원 중 가장 최근에 등록증을 올린 회원 */
  byCompany: Map<string, string>;
}

/** 등록증을 올린 회원 목록을 한 번 읽어 회원·거래처 기준으로 찾을 수 있게 한다. */
export function useBizCertIndex(): BizCertIndex {
  const [index, setIndex] = useState<BizCertIndex>({ byMember: new Map(), byCompany: new Map() });

  useEffect(() => {
    let alive = true;
    fetch("/api/admin/accounts?certs=1")
      .then((r) => r.json())
      .then((data) => {
        if (!alive || !data.ok) return;
        const byMember = new Map<string, string | null>();
        const byCompany = new Map<string, string>();
        // 최근에 올린 순으로 내려오므로 거래처마다 처음 만나는 회원이 가장 최근 것
        for (const c of data.certs as CertRow[]) {
          byMember.set(c.member_id, c.thumb);
          if (c.company_id && !byCompany.has(c.company_id)) byCompany.set(c.company_id, c.member_id);
        }
        setIndex({ byMember, byCompany });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return index;
}

/**
 * 목록에 놓는 등록증 축소 이미지. memberId 가 없으면 '미등록'으로 표시한다.
 * 누르면 화면 안에서 크게 띄운다(이미지는 한 번 더 눌러 원본 크기로 확대).
 * 축소 이미지가 없으면(PDF, 목록을 아직 못 읽음, URL 만료) 문서 모양 칸으로 대신한다.
 */
export function BizCertButton({
  memberId,
  title,
  index,
}: {
  memberId?: string | null;
  title: string;
  index: BizCertIndex;
}) {
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);

  if (!memberId) return <span className="text-xs text-text-muted">미등록</span>;

  const thumb = broken ? null : index.byMember.get(memberId);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`${title} 사업자등록증 크게 보기`}
        aria-label={`${title} 사업자등록증 크게 보기`}
        className="group relative block w-11 h-[58px] rounded-md overflow-hidden border border-primary/50 bg-white shadow-sm cursor-zoom-in hover:border-primary hover:ring-2 hover:ring-primary/40 transition"
      >
        {thumb ? (
          // 서명 URL(1시간)이라 next/image 최적화 대상이 아니다
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumb}
            alt=""
            loading="lazy"
            onError={() => setBroken(true)}
            className="w-full h-full object-cover object-top"
          />
        ) : (
          <span className="flex flex-col items-center justify-center gap-0.5 w-full h-full bg-primary/10 text-primary">
            <FileText size={18} />
            <span className="text-[9px] font-bold leading-none">등록증</span>
          </span>
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white opacity-0 group-hover:opacity-100 transition-opacity">
          <ZoomIn size={16} />
        </span>
      </button>
      {open && <BizCertViewer memberId={memberId} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

function BizCertViewer({ memberId, title, onClose }: { memberId: string; title: string; onClose: () => void }) {
  const [cert, setCert] = useState<{ url: string; kind: "pdf" | "image" } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/admin/accounts?cert=${encodeURIComponent(memberId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        if (data.ok && data.url) setCert({ url: data.url, kind: data.kind === "pdf" ? "pdf" : "image" });
        else setError(data.error || "사업자등록증을 열 수 없습니다.");
      })
      .catch(() => alive && setError("사업자등록증을 열 수 없습니다."));
    return () => {
      alive = false;
    };
  }, [memberId]);

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    },
    [onClose],
  );
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKey]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${title} 사업자등록증`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 text-left"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex flex-col w-full max-w-5xl max-h-[94vh] rounded-2xl border border-border bg-bg-card overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-border">
          <h2 className="text-sm font-semibold text-text-primary truncate">
            {title} <span className="text-text-muted font-normal">· 사업자등록증</span>
          </h2>
          <div className="flex items-center gap-1 shrink-0">
            {cert?.kind === "image" && (
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-text-secondary hover:text-primary hover:bg-bg-dark transition-colors"
              >
                {zoomed ? <ZoomOut size={14} /> : <ZoomIn size={14} />} {zoomed ? "화면에 맞춤" : "원본 크기"}
              </button>
            )}
            {cert && (
              <a
                href={cert.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-text-secondary hover:text-primary hover:bg-bg-dark transition-colors"
              >
                <ExternalLink size={14} /> 새 탭
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              title="닫기"
              className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-dark transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-[50vh] overflow-auto bg-bg-dark">
          {error ? (
            <p className="p-10 text-center text-sm text-red-400">{error}</p>
          ) : !cert ? (
            <p className="p-10 text-center text-sm text-text-muted">불러오는 중...</p>
          ) : cert.kind === "pdf" ? (
            <iframe src={cert.url} title={`${title} 사업자등록증`} className="w-full h-[82vh] bg-white" />
          ) : (
            <div className={zoomed ? "w-max min-w-full p-3" : "flex items-center justify-center p-3 min-h-[50vh]"}>
              {/* 서명 URL(5분)이라 next/image 최적화 대상이 아니다 */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={cert.url}
                alt={`${title} 사업자등록증`}
                onClick={() => setZoomed((z) => !z)}
                className={
                  zoomed
                    ? "max-w-none cursor-zoom-out"
                    : "max-w-full max-h-[82vh] object-contain cursor-zoom-in"
                }
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
