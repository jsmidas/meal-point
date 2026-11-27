import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin, getAdminSession } from "@/lib/auth/guard";
import { hashPassword } from "@/lib/auth/password";
import { bizCertSignedUrl, bizCertThumbUrl } from "@/lib/auth/biz-cert";
import { writeAudit } from "@/lib/audit";

export const runtime = "nodejs";

/**
 * 발주 계정(role='company') · 회원 관리자(role='admin') 관리 — 관리자 전용.
 * 인증은 서명된 세션 쿠키(requireAdmin)로 확인하고, 모든 변경은 audit_logs 에 남긴다.
 */

/** 등록증 파일 종류 — 화면에서 이미지로 띄울지 PDF로 띄울지 정한다 */
const certKind = (path: string): "pdf" | "image" => (/\.pdf$/i.test(path) ? "pdf" : "image");

/** 이 화면에서 관리하는 계정 역할 */
const MANAGED_ROLES = ["company", "admin"];

// 발주 계정 목록 (거래처명 포함) / ?pending=1 승인 대기 회원 / ?cert=<id> 사업자등록증 서명 URL
export async function GET(request: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const companyId = request.nextUrl.searchParams.get("company_id");
  const supabase = createAdminClient();

  // 사업자등록증 열람 (5분짜리 서명 URL)
  // ?cert=<회원 id> 회원이 올린 것 / ?cert=c:<거래처 id> 관리자가 거래처에 올린 것
  const certRef = request.nextUrl.searchParams.get("cert");
  if (certRef) {
    let path: string | null = null;
    if (certRef.startsWith("c:")) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: c } = await (supabase.from("companies") as any).select("biz_cert_image_url").eq("id", certRef.slice(2)).maybeSingle();
      path = c?.biz_cert_image_url || null;
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: m } = await (supabase.from("members") as any).select("biz_cert_path").eq("id", certRef).maybeSingle();
      path = m?.biz_cert_path || null;
    }
    if (!path) return NextResponse.json({ ok: false, error: "등록된 사업자등록증이 없습니다." }, { status: 404 });
    const url = await bizCertSignedUrl(supabase, path);
    return NextResponse.json({ ok: !!url, url, kind: certKind(path) });
  }

  // 사업자등록증 목록 (목록 화면의 '등록증' 표시용 — 파일 경로는 내려주지 않는다)
  //  - 회원이 올린 것: ref = 회원 id
  //  - 관리자가 거래처에 올린 것: ref = c:<거래처 id>
  if (request.nextUrl.searchParams.get("certs")) {
    const [memberRes, companyRes] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from("members") as any)
        .select("id, company_id, biz_cert_path, approval_requested_at")
        .not("biz_cert_path", "is", null)
        .order("approval_requested_at", { ascending: false, nullsFirst: false }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from("companies") as any).select("id, biz_cert_image_url").not("biz_cert_image_url", "is", null),
    ]);
    const error = memberRes.error || companyRes.error;
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });

    const rows: { ref: string; member_id: string | null; company_id: string | null; path: string }[] = [
      ...(companyRes.data || []).map((c: { id: string; biz_cert_image_url: string }) => ({
        ref: `c:${c.id}`,
        member_id: null,
        company_id: c.id,
        path: c.biz_cert_image_url,
      })),
      ...(memberRes.data || []).map((m: { id: string; company_id: string | null; biz_cert_path: string }) => ({
        ref: m.id,
        member_id: m.id,
        company_id: m.company_id,
        path: m.biz_cert_path,
      })),
    ];
    const certs = await Promise.all(
      rows.map(async ({ path, ...row }) => ({
        ...row,
        kind: certKind(path),
        // 목록에 띄울 축소 이미지 (PDF 는 없음)
        thumb: await bizCertThumbUrl(supabase, path).catch(() => null),
      })),
    );
    return NextResponse.json({ ok: true, certs });
  }

  // 가입 승인 대기 / 거절 회원
  if (request.nextUrl.searchParams.get("pending")) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase.from("members") as any)
      .select("id, login_id, name, company_name, biz_number, phone, email, role, company_id, approval_status, biz_cert_path, approval_requested_at, reject_reason, created_at, provider")
      .in("approval_status", ["pending", "rejected"])
      .eq("is_active", true)
      .order("approval_requested_at", { ascending: true });
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, members: data || [] });
  }

  // 회원 관리자 목록 (members.role='admin')
  if (request.nextUrl.searchParams.get("admins")) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase.from("members") as any)
      .select("id, login_id, name, is_active, company_id, role, created_at, companies(name)")
      .eq("role", "admin")
      .order("created_at", { ascending: true });
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, admins: data || [] });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (supabase.from("members") as any)
    .select("id, login_id, name, is_active, company_id, role, created_at, companies(name)")
    .order("created_at", { ascending: false });
  // 거래처별 조회(거래처 모달)는 그 거래처 소속 관리자 계정도 함께 보여준다. 전체 목록은 발주 계정만.
  if (companyId) query = query.eq("company_id", companyId).in("role", MANAGED_ROLES);
  else query = query.eq("role", "company");

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, accounts: data || [] });
}

export async function POST(request: NextRequest) {
  const session = await getAdminSession(request);
  if (!session) return NextResponse.json({ ok: false, error: "관리자 권한이 필요합니다." }, { status: 401 });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "잘못된 요청입니다." }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "잘못된 요청입니다." }, { status: 400 });
  }
  const { action } = body;
  // 정지·삭제·비밀번호 초기화는 일반 회원(member)에게도 적용된다 (스팸 가입·악성 회원 처리)
  const ANY_MEMBER_ROLES = [...MANAGED_ROLES, "member"];
  const NOT_FOUND = NextResponse.json({ ok: false, error: "대상 계정을 찾을 수 없습니다." }, { status: 404 });
  const supabase = createAdminClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase.from("members") as any;
  /** 계정 변경 이력 기록 (비밀번호는 저장하지 않음) */
  const audit = (act: string, recordId: string | null, after?: unknown, before?: unknown) =>
    writeAudit(supabase, session, { action: act, table: "members", recordId, after, before }, request);

  // ── 관리자 권한 지정/해제 (company ↔ admin) ──
  if (action === "set_role") {
    const { id, role } = body;
    if (!id || !MANAGED_ROLES.includes(role)) {
      return NextResponse.json({ ok: false, error: "id 와 role(admin|company)이 필요합니다." }, { status: 400 });
    }
    const { data: before } = await db.select("id, login_id, name, role, company_id").eq("id", id).maybeSingle();
    if (!before) return NextResponse.json({ ok: false, error: "계정을 찾을 수 없습니다." }, { status: 404 });
    if (role === "company" && !before.company_id) {
      return NextResponse.json({ ok: false, error: "연결 거래처가 없어 발주 계정으로 되돌릴 수 없습니다." }, { status: 400 });
    }
    if (id === session.id && role !== "admin") {
      return NextResponse.json({ ok: false, error: "본인의 관리자 권한은 직접 해제할 수 없습니다." }, { status: 400 });
    }
    const { data: changed, error } = await db.update({ role }).eq("id", id).in("role", MANAGED_ROLES).select("id");
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    if (!changed || changed.length === 0) return NOT_FOUND;
    await audit("set_role", id, { ...before, role }, before);
    return NextResponse.json({ ok: true });
  }

  // ── 계정 발급 ──
  if (action === "create") {
    const login_id = typeof body.login_id === "string" ? body.login_id.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const company_id = body.company_id;
    if (!login_id || !password || !name || !company_id) {
      return NextResponse.json(
        { ok: false, error: "아이디, 비밀번호, 담당자명, 거래처는 필수입니다." },
        { status: 400 },
      );
    }
    // 회원가입과 같은 규칙: 아이디 4~64자(영문·숫자·_ . @ -), 비밀번호 8자 이상
    if (login_id.length < 4 || login_id.length > 64 || !/^[A-Za-z0-9_.@-]+$/.test(login_id)) {
      return NextResponse.json(
        { ok: false, error: "아이디는 4자 이상의 영문·숫자·기호(_ . @ -)만 쓸 수 있습니다." },
        { status: 400 },
      );
    }
    if (password.length < 8 || password.length > 128) {
      return NextResponse.json({ ok: false, error: "비밀번호는 8자 이상이어야 합니다." }, { status: 400 });
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: company } = await (supabase.from("companies") as any).select("id").eq("id", company_id).maybeSingle();
    if (!company) {
      return NextResponse.json({ ok: false, error: "연결할 거래처를 찾을 수 없습니다." }, { status: 400 });
    }

    // 대소문자만 다른 아이디도 같은 아이디로 본다
    const { data: existingRows } = await db
      .select("id")
      .ilike("login_id", login_id.replace(/_/g, "\\_"))
      .limit(1);
    const existing = existingRows && existingRows.length > 0;
    if (existing) {
      return NextResponse.json(
        { ok: false, error: "이미 사용 중인 아이디입니다." },
        { status: 409 },
      );
    }

    const password_hash = await hashPassword(password);
    const { data: created, error } = await db.insert({
      login_id,
      password_hash,
      name,
      company_id,
      role: "company",
      provider: "local",
      is_active: true,
    }).select("id, login_id, name, company_id, role").maybeSingle();
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    await audit("create", created?.id ?? null, created ?? { login_id, name, company_id, role: "company" });
    return NextResponse.json({ ok: true });
  }

  // ── 비밀번호 초기화 ──
  if (action === "reset_password") {
    const { id, password } = body;
    if (!id || typeof password !== "string" || password.length < 8 || password.length > 128) {
      return NextResponse.json(
        { ok: false, error: "비밀번호는 8자 이상이어야 합니다." },
        { status: 400 },
      );
    }
    const password_hash = await hashPassword(password);
    const { data: changed, error } = await db.update({ password_hash }).eq("id", id).in("role", ANY_MEMBER_ROLES).select("id");
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    if (!changed || changed.length === 0) return NOT_FOUND;
    await audit("reset_password", id);
    return NextResponse.json({ ok: true });
  }

  // ── 활성/비활성 토글 ──
  if (action === "toggle_active") {
    const { id, is_active } = body;
    if (!id) {
      return NextResponse.json({ ok: false, error: "id가 필요합니다." }, { status: 400 });
    }
    if (id === session.id && !is_active) {
      return NextResponse.json({ ok: false, error: "본인 계정은 직접 정지할 수 없습니다." }, { status: 400 });
    }
    const { data: changed, error } = await db
      .update({ is_active: !!is_active })
      .eq("id", id)
      .in("role", ANY_MEMBER_ROLES)
      .select("id");
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    // 실제로 바뀐 행이 없으면 성공으로 답하지 않는다
    if (!changed || changed.length === 0) return NOT_FOUND;
    await audit("toggle_active", id, { is_active: !!is_active });
    return NextResponse.json({ ok: true });
  }

  // ── 계정 정보 수정 (담당자명, 연결 거래처 변경) ──
  if (action === "update") {
    const { id, name, company_id } = body;
    if (!id) {
      return NextResponse.json({ ok: false, error: "id가 필요합니다." }, { status: 400 });
    }
    const patch: Record<string, unknown> = {};
    if (name !== undefined) patch.name = name;
    if (company_id !== undefined) patch.company_id = company_id;
    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ ok: false, error: "변경할 내용이 없습니다." }, { status: 400 });
    }
    const { data: changed, error } = await db.update(patch).eq("id", id).eq("role", "company").select("id");
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    if (!changed || changed.length === 0) return NOT_FOUND;
    await audit("update", id, patch);
    return NextResponse.json({ ok: true });
  }

  // ── 가입 승인: 기존 거래처에 연결하거나(company_id) 회원 정보로 거래처를 새로 만든다(create_company) ──
  if (action === "approve") {
    const { id, company_id, create_company } = body;
    if (!id) return NextResponse.json({ ok: false, error: "id가 필요합니다." }, { status: 400 });
    const { data: m } = await db
      .select("id, name, company_name, biz_number, phone, email, approval_status")
      .eq("id", id)
      .maybeSingle();
    if (!m) return NextResponse.json({ ok: false, error: "회원을 찾을 수 없습니다." }, { status: 404 });

    let targetCompanyId: string | null = company_id || null;
    if (!targetCompanyId && create_company) {
      if (!m.company_name) return NextResponse.json({ ok: false, error: "회원의 업체명이 없어 거래처를 만들 수 없습니다." }, { status: 400 });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: c, error: cErr } = await (supabase.from("companies") as any)
        .insert({
          name: m.company_name,
          ceo_name: m.name,
          biz_number: m.biz_number || "",
          phone: m.phone || null,
          email: m.email || null,
          contact_person: m.name,
          contact_phone: m.phone || null,
          company_type: "customer",
          is_active: true,
          notes: "홈페이지 회원가입 승인으로 자동 생성",
        })
        .select("id")
        .single();
      if (cErr || !c) return NextResponse.json({ ok: false, error: "거래처 생성 실패: " + (cErr?.message || "") }, { status: 500 });
      targetCompanyId = c.id;
    }
    if (!targetCompanyId) return NextResponse.json({ ok: false, error: "연결할 거래처를 선택하거나 새로 만들기를 지정하세요." }, { status: 400 });

    const { error } = await db
      .update({ role: "company", company_id: targetCompanyId, approval_status: "approved", approved_at: new Date().toISOString(), reject_reason: null })
      .eq("id", id);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    await audit("approve", id, { role: "company", company_id: targetCompanyId, approval_status: "approved" }, m);
    return NextResponse.json({ ok: true, company_id: targetCompanyId });
  }

  // ── 가입 거절 ──
  if (action === "reject") {
    const { id, reason } = body;
    if (!id) return NextResponse.json({ ok: false, error: "id가 필요합니다." }, { status: 400 });
    const { error } = await db
      .update({ approval_status: "rejected", reject_reason: reason ? String(reason).slice(0, 500) : null })
      .eq("id", id)
      .neq("role", "company");
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    await audit("reject", id, { approval_status: "rejected", reject_reason: reason || null });
    return NextResponse.json({ ok: true });
  }

  // ── 계정 삭제 ──
  if (action === "delete") {
    const { id } = body;
    if (!id) {
      return NextResponse.json({ ok: false, error: "id가 필요합니다." }, { status: 400 });
    }
    if (id === session.id) {
      return NextResponse.json({ ok: false, error: "본인 계정은 직접 삭제할 수 없습니다." }, { status: 400 });
    }
    const { data: before } = await db.select("id, login_id, name, role, company_id").eq("id", id).maybeSingle();
    const { data: removed, error } = await db.delete().eq("id", id).in("role", ANY_MEMBER_ROLES).select("id");
    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: /foreign key|violates/i.test(error.message)
            ? "발주 등 기록이 있는 계정은 삭제할 수 없습니다. 대신 정지해 주세요."
            : error.message,
        },
        { status: 500 },
      );
    }
    if (!removed || removed.length === 0) return NOT_FOUND;
    await audit("delete", id, undefined, before);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ ok: false, error: "알 수 없는 요청입니다." }, { status: 400 });
}
