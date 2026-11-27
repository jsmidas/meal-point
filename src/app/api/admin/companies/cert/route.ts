import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminSession } from "@/lib/auth/guard";
import { removeBizCert, uploadBizCert } from "@/lib/auth/biz-cert";
import { writeAudit } from "@/lib/audit";

export const runtime = "nodejs";

/**
 * 거래처 사업자등록증 — 관리자가 직접 올리거나 지운다 (팩스·메신저로 받은 등록증).
 *
 * 파일은 회원 등록증과 같은 비공개 버킷(biz-certs)의 `company/<거래처 id>/` 아래에 두고,
 * 버킷 내 경로를 companies.biz_cert_image_url 에 적는다(공개 URL 이 아니라 경로다).
 * 열람은 /api/admin/accounts?cert=c:<거래처 id> 의 서명 URL 로만 한다.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const companiesTable = (supabase: ReturnType<typeof createAdminClient>) => supabase.from("companies") as any;

/** 등록증 올리기 (multipart/form-data: company_id, cert). 이미 있으면 새 파일로 바꾼다. */
export async function POST(request: NextRequest) {
  const session = await getAdminSession(request);
  if (!session) return NextResponse.json({ ok: false, error: "관리자 권한이 필요합니다." }, { status: 401 });

  let fd: FormData;
  try {
    fd = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "잘못된 요청입니다." }, { status: 400 });
  }
  const companyId = fd.get("company_id");
  const file = fd.get("cert");
  if (typeof companyId !== "string" || !companyId) {
    return NextResponse.json({ ok: false, error: "거래처가 지정되지 않았습니다." }, { status: 400 });
  }
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ ok: false, error: "사업자등록증 파일을 선택하세요." }, { status: 400 });
  }

  const supabase = createAdminClient();
  const { data: company } = await companiesTable(supabase)
    .select("id, name, biz_cert_image_url")
    .eq("id", companyId)
    .maybeSingle();
  if (!company) return NextResponse.json({ ok: false, error: "거래처를 찾을 수 없습니다." }, { status: 404 });

  const up = await uploadBizCert(supabase, `company/${company.id}`, file);
  if ("error" in up) return NextResponse.json({ ok: false, error: up.error }, { status: 400 });

  const { error } = await companiesTable(supabase).update({ biz_cert_image_url: up.path }).eq("id", company.id);
  if (error) {
    await removeBizCert(supabase, up.path); // 경로를 적지 못했으면 올린 파일도 남기지 않는다
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  if (company.biz_cert_image_url) await removeBizCert(supabase, company.biz_cert_image_url);

  await writeAudit(
    supabase,
    session,
    {
      action: "upload_cert",
      table: "companies",
      recordId: company.id,
      before: { biz_cert_image_url: company.biz_cert_image_url },
      after: { name: company.name, biz_cert_image_url: up.path },
    },
    request,
  );
  return NextResponse.json({ ok: true });
}

/** 관리자가 올린 등록증 지우기 (?company_id=). 회원이 올린 등록증은 건드리지 않는다. */
export async function DELETE(request: NextRequest) {
  const session = await getAdminSession(request);
  if (!session) return NextResponse.json({ ok: false, error: "관리자 권한이 필요합니다." }, { status: 401 });

  const companyId = request.nextUrl.searchParams.get("company_id");
  if (!companyId) return NextResponse.json({ ok: false, error: "거래처가 지정되지 않았습니다." }, { status: 400 });

  const supabase = createAdminClient();
  const { data: company } = await companiesTable(supabase)
    .select("id, name, biz_cert_image_url")
    .eq("id", companyId)
    .maybeSingle();
  if (!company) return NextResponse.json({ ok: false, error: "거래처를 찾을 수 없습니다." }, { status: 404 });
  if (!company.biz_cert_image_url) return NextResponse.json({ ok: true });

  const { error } = await companiesTable(supabase).update({ biz_cert_image_url: null }).eq("id", company.id);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  await removeBizCert(supabase, company.biz_cert_image_url);

  await writeAudit(
    supabase,
    session,
    {
      action: "delete_cert",
      table: "companies",
      recordId: company.id,
      before: { name: company.name, biz_cert_image_url: company.biz_cert_image_url },
      after: { biz_cert_image_url: null },
    },
    request,
  );
  return NextResponse.json({ ok: true });
}
