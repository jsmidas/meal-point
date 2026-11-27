/**
 * 사업자등록증 파일 저장 — 비공개 버킷(biz-certs). 서버(service_role)에서만 다룬다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const BIZ_CERT_BUCKET = "biz-certs";
// 서버 함수가 받을 수 있는 요청 크기(약 4.5MB)보다 작게 잡는다 — 더 큰 파일은 서버에 닿기 전에 거절돼 원인을 알 수 없는 오류가 된다
export const MAX_CERT_BYTES = 4 * 1024 * 1024;
const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any, any, any>;

/** 버킷이 없으면 만든다 (마이그레이션 미적용 환경 대비). */
export async function ensureBizCertBucket(admin: Admin): Promise<void> {
  const { data } = await admin.storage.getBucket(BIZ_CERT_BUCKET);
  if (data) return;
  await admin.storage.createBucket(BIZ_CERT_BUCKET, {
    public: false,
    fileSizeLimit: MAX_CERT_BYTES,
    allowedMimeTypes: Object.keys(EXT),
  });
}

export function validateCertFile(file: File): string | null {
  if (!EXT[file.type]) return "사업자등록증은 JPG, PNG, WEBP 이미지 또는 PDF 파일만 올릴 수 있습니다.";
  if (file.size > MAX_CERT_BYTES) return "파일 크기는 4MB 이하여야 합니다.";
  if (file.size === 0) return "빈 파일입니다.";
  return null;
}

/**
 * 업로드 후 버킷 내 경로를 돌려준다.
 * @param folder 회원이 올리면 회원 id, 관리자가 거래처에 올리면 `company/<거래처 id>`
 */
export async function uploadBizCert(admin: Admin, folder: string, file: File): Promise<{ path: string } | { error: string }> {
  const invalid = validateCertFile(file);
  if (invalid) return { error: invalid };
  await ensureBizCertBucket(admin);
  const path = `${folder}/${Date.now()}.${EXT[file.type]}`;
  const { error } = await admin.storage
    .from(BIZ_CERT_BUCKET)
    .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
  if (error) return { error: `파일 업로드 실패: ${error.message}` };
  return { path };
}

/** 관리자·본인 열람용 서명 URL (기본 5분) */
export async function bizCertSignedUrl(admin: Admin, path: string, expiresSec = 300): Promise<string | null> {
  const { data } = await admin.storage.from(BIZ_CERT_BUCKET).createSignedUrl(path, expiresSec);
  return data?.signedUrl ?? null;
}

/**
 * 목록용 축소 이미지 서명 URL (기본 1시간). 저장소의 이미지 변환을 쓰므로 원본(수 MB)을 내려받지 않는다.
 * PDF 는 변환할 수 없어 null.
 */
export async function bizCertThumbUrl(admin: Admin, path: string, expiresSec = 3600): Promise<string | null> {
  if (/\.pdf$/i.test(path)) return null;
  const { data } = await admin.storage
    .from(BIZ_CERT_BUCKET)
    .createSignedUrl(path, expiresSec, { transform: { width: 132, height: 176, resize: "contain", quality: 70 } });
  return data?.signedUrl ?? null;
}

export async function removeBizCert(admin: Admin, path: string): Promise<void> {
  await admin.storage.from(BIZ_CERT_BUCKET).remove([path]);
}
