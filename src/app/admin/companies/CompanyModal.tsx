"use client";

import { useState } from "react";
import { dbInsert, dbUpdate } from "@/lib/db";
import type { Company } from "@/lib/supabase/types";
import { Trash2, Upload, X } from "lucide-react";
import CompanyAccountsSection from "./CompanyAccountsSection";
import { BizCertButton, isAdminUploaded, type BizCertIndex } from "@/components/admin/BizCert";

/** 서버 제한(4MB)과 같게 — 더 큰 파일은 서버에 닿기 전에 거절돼 원인을 알 수 없는 오류가 된다 */
const MAX_CERT_BYTES = 4 * 1024 * 1024;

/**
 * 사업자등록증 올리기·바꾸기·지우기 (거래처 수정 화면).
 * 파일을 고르면 바로 올라가며, 거래처 정보 '수정' 버튼과는 따로 저장된다.
 */
function CompanyCertSection({ company, certs }: { company: Company; certs: BizCertIndex }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const certRef = certs.byCompany.get(company.id) || null;
  const byAdmin = isAdminUploaded(certRef);

  async function upload(file: File) {
    setError(null);
    if (file.size > MAX_CERT_BYTES) {
      setError("파일 크기는 4MB 이하여야 합니다.");
      return;
    }
    setBusy(true);
    const fd = new FormData();
    fd.append("company_id", company.id);
    fd.append("cert", file);
    try {
      const res = await fetch("/api/admin/companies/cert", { method: "POST", body: fd });
      const data = await res.json();
      if (data.ok) certs.reload();
      else setError(data.error || "올리지 못했습니다.");
    } catch {
      setError("올리지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
    setBusy(false);
  }

  async function remove() {
    if (!confirm(`'${company.name}'에 올린 사업자등록증을 지우시겠습니까?`)) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/companies/cert?company_id=${encodeURIComponent(company.id)}`, { method: "DELETE" });
      const data = await res.json();
      if (data.ok) certs.reload();
      else setError(data.error || "지우지 못했습니다.");
    } catch {
      setError("지우지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
    setBusy(false);
  }

  return (
    <div>
      <span className="block text-sm text-text-secondary mb-1">사업자등록증</span>
      <div className="flex items-center gap-4 rounded-xl border border-border bg-bg-dark px-4 py-3">
        <BizCertButton certRef={certRef} title={company.name} index={certs} />
        <div className="flex-1 min-w-0">
          <p className="text-xs text-text-muted">
            {!certRef
              ? "등록된 사업자등록증이 없습니다."
              : byAdmin
                ? "관리자가 올린 등록증입니다. 눌러서 크게 볼 수 있습니다."
                : "회원이 가입할 때 올린 등록증입니다. 새로 올리면 올린 파일이 대신 표시됩니다."}
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-primary/40 bg-primary/10 text-primary text-xs font-semibold transition-colors ${
                busy ? "opacity-50 pointer-events-none" : "cursor-pointer hover:bg-primary/20"
              }`}
            >
              <Upload size={14} /> {busy ? "처리 중..." : byAdmin ? "다른 파일로 바꾸기" : "등록증 올리기"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = ""; // 같은 파일을 다시 골라도 올라가게
                  if (file) upload(file);
                }}
              />
            </label>
            {byAdmin && (
              <button
                type="button"
                onClick={remove}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-text-muted text-xs font-medium hover:text-red-400 hover:border-red-400/40 transition-colors disabled:opacity-50"
              >
                <Trash2 size={14} /> 지우기
              </button>
            )}
            <span className="text-[11px] text-text-muted">JPG · PNG · WEBP · PDF, 4MB 이하</span>
          </div>
          {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        </div>
      </div>
    </div>
  );
}

interface Props {
  company: Company | null;
  /** 등록증 목록 (거래처 목록 화면과 같은 것을 써서, 올리면 목록의 축소 이미지도 바로 바뀐다) */
  certs: BizCertIndex;
  onClose: () => void;
  onSaved: () => void;
}

const emptyForm = {
  name: "",
  ceo_name: "",
  biz_number: "",
  biz_type: "",
  biz_category: "",
  address: "",
  phone: "",
  email: "",
  contact_person: "",
  contact_phone: "",
  notes: "",
  company_type: "customer" as string,
  is_active: true,
};

export default function CompanyModal({ company, certs, onClose, onSaved }: Props) {
  const isEdit = !!company;
  const [form, setForm] = useState(
    company
      ? {
          name: company.name,
          ceo_name: company.ceo_name,
          biz_number: company.biz_number,
          biz_type: company.biz_type || "",
          biz_category: company.biz_category || "",
          address: company.address || "",
          phone: company.phone || "",
          email: company.email || "",
          contact_person: company.contact_person || "",
          contact_phone: company.contact_phone || "",
          notes: company.notes || "",
          company_type: company.company_type || "customer",
          is_active: company.is_active,
        }
      : emptyForm,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleChange(
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) {
    const { name, value, type } = e.target;
    setForm((prev) => ({
      ...prev,
      [name]:
        type === "checkbox" ? (e.target as HTMLInputElement).checked : value,
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const { error: dbError } = isEdit
      ? await dbUpdate("companies", form, { id: company!.id })
      : await dbInsert("companies", form);

    setSaving(false);

    if (dbError) {
      setError(dbError);
      return;
    }

    onSaved();
    onClose();
  }

  const fields: {
    name: keyof typeof form;
    label: string;
    required?: boolean;
    placeholder?: string;
  }[] = [
    { name: "name", label: "상호명", required: true, placeholder: "예: (주)밀포인트" },
    { name: "ceo_name", label: "대표자", required: true, placeholder: "홍길동" },
    {
      name: "biz_number",
      label: "사업자등록번호",
      required: true,
      placeholder: "000-00-00000",
    },
    { name: "biz_type", label: "업태", placeholder: "예: 제조업" },
    { name: "biz_category", label: "종목", placeholder: "예: 플라스틱용기" },
    { name: "address", label: "주소" },
    { name: "phone", label: "대표 연락처", placeholder: "02-0000-0000" },
    { name: "email", label: "이메일" },
    { name: "contact_person", label: "담당자명" },
    { name: "contact_phone", label: "담당자 연락처" },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-bg-card border border-border rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <h2 className="text-lg font-bold text-text-primary">
            {isEdit ? "거래처 수정" : "거래처 추가"}
          </h2>
          <button
            onClick={onClose}
            className="text-text-muted hover:text-text-primary transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-400">
              저장에 실패했습니다: {error}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {fields.map((f) => (
              <div key={f.name}>
                <label className="block text-sm text-text-secondary mb-1">
                  {f.label}
                  {f.required && <span className="text-red-400 ml-1">*</span>}
                </label>
                <input
                  type="text"
                  name={f.name}
                  value={form[f.name] as string}
                  onChange={handleChange}
                  required={f.required}
                  placeholder={f.placeholder}
                  className="w-full px-4 py-2.5 rounded-xl border border-border bg-bg-dark text-text-primary placeholder:text-text-muted focus:outline-none focus:border-primary transition-colors"
                />
              </div>
            ))}
          </div>

          <div>
            <label className="block text-sm text-text-secondary mb-1">
              거래처 유형 <span className="text-red-400 ml-1">*</span>
            </label>
            <select
              name="company_type"
              value={form.company_type}
              onChange={handleChange}
              aria-label="거래처 유형 선택"
              className="w-full px-4 py-2.5 rounded-xl border border-border bg-bg-dark text-text-primary focus:outline-none focus:border-primary transition-colors"
            >
              <option value="customer">판매처 (거래처)</option>
              <option value="supplier">매입처 (공급업체)</option>
              <option value="both">양쪽 (매입 + 판매)</option>
            </select>
          </div>

          <div>
            <label className="block text-sm text-text-secondary mb-1">
              메모
            </label>
            <textarea
              name="notes"
              value={form.notes}
              onChange={handleChange}
              rows={2}
              className="w-full px-4 py-2.5 rounded-xl border border-border bg-bg-dark text-text-primary placeholder:text-text-muted focus:outline-none focus:border-primary transition-colors resize-none"
            />
          </div>

          {/* 사업자등록증 — 저장된 거래처에만 올릴 수 있다 (파일을 거래처 id 아래에 둔다) */}
          {isEdit ? (
            <CompanyCertSection company={company!} certs={certs} />
          ) : (
            <p className="text-xs text-text-muted">
              사업자등록증은 거래처를 등록한 뒤 수정 화면에서 올릴 수 있습니다.
            </p>
          )}

          {/* 발주 계정 — 편집 중인 판매처(또는 양쪽)에만 노출 */}
          {isEdit && form.company_type !== "supplier" && (
            <CompanyAccountsSection companyId={company!.id} />
          )}

          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="is_active"
                name="is_active"
                checked={form.is_active}
                onChange={handleChange}
                className="accent-primary"
              />
              <label htmlFor="is_active" className="text-sm text-text-secondary">
                활성 거래처
              </label>
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 rounded-xl border border-border text-text-secondary hover:bg-bg-card-hover transition-colors"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-6 py-2.5 rounded-xl bg-primary text-bg-dark font-semibold hover:bg-primary-dark transition-colors disabled:opacity-50"
              >
                {saving ? "저장 중..." : isEdit ? "수정" : "등록"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
