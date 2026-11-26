"use client";

import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Product, Company, InventoryLog } from "@/lib/supabase/types";
import { formatNumber, todayKST } from "@/lib/utils";
import { dbInsert, dbUpdate, dbDelete, dbUpsert } from "@/lib/db";
import { ensureInventoryRow } from "@/lib/inventory-row";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  ArrowUpCircle,
  X,
  Trash2,
  ShoppingCart,
  Receipt,
  Star,
  PenLine,
  FileText,
  Edit2,
  CalendarDays,
  List,
  PackageMinus,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { fetchAllRows } from "@/lib/fetch-all";
import { logAmount, logBoxPrice } from "@/lib/inventory";
import { resolveSellPrice } from "@/lib/box-price";

type SalesLog = InventoryLog & { companies?: Company | null; products?: Product | null };
type CompanyPrice = { product_id: string; custom_price: number; box_price: number | null };

/** 자가소비(self) 여부. 자가소비는 목록에는 보이지만 매출 금액·명세서 대상에서 제외 */
const isSelfUse = (log: SalesLog) => log.type === "self";
/** 매출 금액 (자가소비는 0) */
const saleAmount = (log: SalesLog) => (isSelfUse(log) ? 0 : logAmount(log));

interface SaleItem {
  key: number;
  type: "product" | "manual";
  product_id: string;
  product_name: string;
  unit: string;
  quantity: number;
  unit_price: number;
  box_quantity: number; // 1이면 낱개, >1이면 박스 판매
  /** 반품 줄. 수량은 양수로 입력받고 저장할 때 음수로 바꾼다 (재고 복귀 + 매출 차감) */
  isReturn: boolean;
}

let itemKeyCounter = 0;

function newItem(): SaleItem {
  return { key: ++itemKeyCounter, type: "product", product_id: "", product_name: "", unit: "", quantity: 1, unit_price: 0, box_quantity: 1, isReturn: false };
}

function newManualItem(): SaleItem {
  return { key: ++itemKeyCounter, type: "manual", product_id: "", product_name: "", unit: "식", quantity: 1, unit_price: 0, box_quantity: 1, isReturn: false };
}

export default function SalesPage() {
  const supabase = createClient();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [tab, setTab] = useState<"list" | "calendar">("calendar");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [lastSavedCompanyId, setLastSavedCompanyId] = useState("");
  const [lastSavedDate, setLastSavedDate] = useState("");
  const [lastSavedLogIds, setLastSavedLogIds] = useState<string[]>([]);

  const [logs, setLogs] = useState<SalesLog[]>([]);
  const [orders, setOrders] = useState<any[]>([]); // eslint-disable-line @typescript-eslint/no-explicit-any
  const [statements, setStatements] = useState<any[]>([]); // eslint-disable-line @typescript-eslint/no-explicit-any
  const [products, setProducts] = useState<Product[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(new Set());
  const [checkedSales, setCheckedSales] = useState<Set<string>>(new Set());

  async function toggleSaleCheck(dateStr: string, companyId: string) {
    const key = `${dateStr}_${companyId}`;
    if (checkedSales.has(key)) {
      await dbDelete("sale_checks", { sale_date: dateStr, company_id: companyId });
      setCheckedSales((prev) => { const next = new Set(prev); next.delete(key); return next; });
    } else {
      await dbUpsert("sale_checks", { sale_date: dateStr, company_id: companyId, checked: true }, { onConflict: "sale_date,company_id" });
      setCheckedSales((prev) => { const next = new Set(prev); next.add(key); return next; });
    }
  }

  // 월 네비게이션
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });

  // 판매 등록/수정 모달
  // 대시보드 바로가기(/admin/sales?new=1)로 들어왔는가 — 그렇다면 등록 모달을 연 채로 시작한다
  const [openedWithNew] = useState(() => searchParams.get("new") === "1");
  const [showModal, setShowModal] = useState(openedWithNew);
  const [editingLogId, setEditingLogId] = useState<string | null>(null); // null=신규, string=수정
  const [formDate, setFormDate] = useState(todayKST());
  const [formCompanyId, setFormCompanyId] = useState("");
  // 구분: out=판매(매출·청구 포함), self=자가소비(재고만 차감, 매출 제외)
  const [formKind, setFormKind] = useState<"out" | "self">("out");
  const [formItems, setFormItems] = useState<SaleItem[]>([newItem()]);
  const [formNotes, setFormNotes] = useState("");
  const [companyPrices, setCompanyPrices] = useState<CompanyPrice[]>([]);
  const [submitting, setSubmitting] = useState(false);

  function changeMonth(delta: number) {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }

  const monthLabel = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    return `${y}년 ${m}월`;
  }, [month]);

  /** 다시 불러오기(저장·삭제 후, 버튼): 로딩 표시를 켠 뒤 읽는다 */
  function fetchData() {
    setLoading(true);
    return loadData();
  }

  /** 읽기만 한다. 처음 들어올 때는 loading 초기값이 이미 true 라 효과에서 상태를 켤 필요가 없다 */
  async function loadData() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;

    const [logRes, prodRes, compRes, orderRes, stmtRes, checkRes] = await Promise.all([
      // 월별 합계·달력이 잘리지 않도록 전부 읽는다 (예전에는 최신 500건만 읽어 과거 월이 일부만 보였다)
      fetchAllRows(() =>
        db
          .from("inventory_logs")
          .select("*, companies(*), products(*)")
          .in("type", ["out", "self"]) // 자가소비(self)도 표시하되 금액 집계·명세서 대상에서는 제외
          .order("log_date", { ascending: false })
          .order("id", { ascending: true }),
      ),
      db.from("products").select("*").eq("is_active", true).order("name"),
      db.from("companies").select("*").eq("is_active", true).order("name"),
      db.from("orders").select("*, companies(name)").order("order_date", { ascending: true }).limit(500),
      db.from("statements").select("id, company_id, statement_date, companies(name)").order("statement_date", { ascending: false }).limit(300),
      db.from("sale_checks").select("sale_date, company_id"),
    ]);

    setLogs(logRes.data || []);
    setProducts(prodRes.data || []);
    setCompanies(compRes.data || []);
    setOrders(orderRes.data || []);
    setStatements(stmtRes.data || []);
    // 체크 상태 복원
    const checks = new Set<string>();
    for (const c of (checkRes.data || [])) {
      checks.add(`${c.sale_date}_${c.company_id}`);
    }
    setCheckedSales(checks);
    setLoading(false);
  }

  useEffect(() => {
    loadData();
    // 대시보드 바로가기(/admin/sales?new=1)로 들어오면 판매 등록 모달이 열린 채로 시작한다(showModal 초기값).
    // 새로고침해도 다시 열리지 않도록 주소에서 ?new=1 만 지운다.
    if (openedWithNew) window.history.replaceState(null, "", "/admin/sales");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 해당 월 판매 로그
  const monthLogs = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 0, 23, 59, 59);
    return logs.filter((l) => {
      const d = new Date(l.log_date || l.created_at);
      return d >= start && d <= end;
    });
  }, [logs, month]);

  // 월 합계 (판매만, 자가소비 제외)
  const monthTotal = useMemo(() => {
    let totalQty = 0;
    let totalAmount = 0;
    for (const log of monthLogs) {
      if (isSelfUse(log)) continue;
      totalQty += log.quantity;
      totalAmount += logAmount(log);
    }
    return { totalQty, totalAmount };
  }, [monthLogs]);

  // 거래처별 판매 집계 (자가소비 제외)
  const customerSummary = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; amount: number; count: number }>();
    for (const log of monthLogs) {
      if (isSelfUse(log)) continue;
      const key = log.company_id || "__none__";
      const name = log.companies?.name || "(거래처 미지정)";
      const existing = map.get(key) || { name, qty: 0, amount: 0, count: 0 };
      existing.qty += log.quantity;
      existing.amount += logAmount(log);
      existing.count += 1;
      map.set(key, existing);
    }
    return Array.from(map.entries())
      .map(([id, data]) => ({ id, ...data }))
      .sort((a, b) => b.amount - a.amount);
  }, [monthLogs]);

  // 업체별 단가 로드
  const loadCompanyPrices = useCallback(async (companyId: string): Promise<CompanyPrice[]> => {
    if (!companyId) { setCompanyPrices([]); return []; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const { data } = await db.from("company_prices").select("product_id, custom_price, box_price").eq("company_id", companyId);
    const prices: CompanyPrice[] = data || [];
    setCompanyPrices(prices);
    return prices;
  }, [supabase]);

  // 업체별 단가 또는 기본 판매단가 (prices 를 주면 그 단가표 기준 — 방금 불러온 단가를 바로 쓸 때)
  function getProductPrice(productId: string, prices: CompanyPrice[] = companyPrices): number {
    const cp = prices.find((p) => p.product_id === productId);
    if (cp) return cp.custom_price;
    const prod = products.find((p) => p.id === productId);
    return prod?.selling_price || 0;
  }

  // 박스 금액: 단가표에 박스 금액이 따로 있으면 그 금액, 없으면 개당 단가 × 입수
  function getBoxPrice(productId: string, prices: CompanyPrice[] = companyPrices): number {
    const prod = products.find((p) => p.id === productId);
    return resolveSellPrice(prod, prices.find((p) => p.product_id === productId)).box;
  }

  function hasCustomPrice(productId: string): boolean {
    return companyPrices.some((p) => p.product_id === productId);
  }

  // 업체 변경 시: 그 업체 단가를 불러와 이미 넣은 품목의 단가도 다시 맞춘다
  const companyChangeRequest = useRef(0);
  async function handleCompanyChange(companyId: string) {
    setFormCompanyId(companyId);
    // 업체를 빠르게 바꿔도 마지막으로 고른 업체의 단가만 반영한다
    const requestId = ++companyChangeRequest.current;
    const prices = await loadCompanyPrices(companyId);
    if (requestId !== companyChangeRequest.current) return;
    setFormItems((prev) =>
      prev.map((item) => {
        if (item.type !== "product" || !item.product_id) return item;
        return {
          ...item,
          unit_price: item.unit === "박스" ? getBoxPrice(item.product_id, prices) : getProductPrice(item.product_id, prices),
        };
      })
    );
  }

  // 품목 선택 시: 박스 상품이면 박스 단위/단가를 기본으로
  function handleItemProductChange(index: number, productId: string) {
    const prod = products.find((p) => p.id === productId);
    const perUnitPrice = getProductPrice(productId);
    const boxQty = prod?.box_quantity ?? 1;
    const isBox = boxQty > 1;

    setFormItems((prev) =>
      prev.map((item, i) =>
        i === index
          ? {
              ...item,
              product_id: productId,
              product_name: prod?.name || "",
              unit: isBox ? "박스" : (prod?.unit || ""),
              unit_price: isBox ? getBoxPrice(productId) : perUnitPrice,
              box_quantity: boxQty,
            }
          : item
      )
    );
  }

  function updateItem(index: number, updates: Partial<SaleItem>) {
    setFormItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...updates } : item)));
  }

  function removeItem(index: number) {
    setFormItems((prev) => prev.filter((_, i) => i !== index));
  }

  // 합계
  // 반품 줄은 판매에서만 의미가 있다 (자가소비에서는 무시)
  const itemSign = (item: SaleItem) => (formKind === "out" && item.isReturn ? -1 : 1);
  const formTotal = formItems.reduce((sum, item) => sum + itemSign(item) * item.quantity * item.unit_price, 0);

  function resetForm() {
    setFormDate(todayKST());
    setFormCompanyId("");
    setFormKind("out");
    setFormItems([newItem()]);
    setFormNotes("");
    setCompanyPrices([]);
    setEditingLogId(null);
  }

  // 판매 ↔ 자가소비 전환 (재고는 이미 차감돼 있으므로 type 만 변경)
  async function toggleSelfUse(log: SalesLog) {
    const toSelf = !isSelfUse(log);
    const label = `${log.products?.name || log.reason || ""} ${formatNumber(log.quantity)}개`;
    const msg = toSelf
      ? `이 판매 기록을 자가소비로 전환하시겠습니까?\n${label}\n\n전환 후에는 매출·청구·거래명세서에서 빠집니다.`
      : `이 자가소비 기록을 판매로 되돌리시겠습니까?\n${label}\n\n되돌리면 매출·청구·거래명세서에 다시 포함됩니다.`;
    if (!confirm(msg)) return;
    // 자가소비로 돌릴 때는 매입가 기준 정산용으로 상품 매입가도 함께 기록
    const costPrice = toSelf ? (log.products?.cost_price || products.find((p) => p.id === log.product_id)?.cost_price || 0) : 0;
    await dbUpdate("inventory_logs", { type: toSelf ? "self" : "out", cost_price: costPrice }, { id: log.id });
    fetchData();
  }

  // 수정 모달 열기
  async function openEditModal(log: SalesLog) {
    const isManual = !log.product_id;
    const prod = log.products;
    const boxQty = prod?.box_quantity ?? 1;

    setEditingLogId(log.id);
    setFormDate(log.log_date || log.created_at.slice(0, 10));
    setFormCompanyId(log.company_id || "");
    setFormKind(log.type === "self" ? "self" : "out");
    setFormNotes(isManual ? "" : (log.reason || ""));

    // 업체별 단가 로드
    if (log.company_id) {
      await loadCompanyPrices(log.company_id);
    }

    if (isManual) {
      setFormItems([{
        key: ++itemKeyCounter,
        type: "manual",
        product_id: "",
        product_name: log.reason || "",
        unit: "식",
        quantity: Math.abs(log.quantity),
        unit_price: log.unit_price,
        box_quantity: 1,
        isReturn: log.quantity < 0,
      }]);
    } else {
      // 박스 상품이라도 수량이 박스 입수로 나누어떨어지지 않으면 낱개로 연다.
      // 박스로 반올림해 열면(예: 150개 → 1박스) 그대로 저장했을 때 수량이 300개로 바뀐다.
      const asBox = boxQty > 1 && log.quantity % boxQty === 0;
      setFormItems([{
        key: ++itemKeyCounter,
        type: "product",
        product_id: log.product_id || "",
        product_name: prod?.name || "",
        unit: asBox ? "박스" : (prod?.unit || ""),
        // 반품(음수 수량)은 양수로 열고 반품 표시만 켠다
        quantity: Math.abs(asBox ? log.quantity / boxQty : log.quantity),
        // 박스 금액이 따로 기록된 판매는 그 박스 단가 그대로 연다 (개당 단가 × 입수는 반올림된 값)
        unit_price: asBox ? (logBoxPrice(log, boxQty) ?? log.unit_price * boxQty) : log.unit_price,
        box_quantity: asBox ? boxQty : 1,
        isReturn: log.quantity < 0,
      }]);
    }

    setShowModal(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const validItems = formItems.filter((item) =>
      item.type === "product" ? item.product_id && item.quantity > 0 : item.product_name && item.quantity > 0
    );
    if (validItems.length === 0 || !formCompanyId) return;

    setSubmitting(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const isEditing = !!editingLogId;

    // 수정 모드: 기존 기록 삭제 후 재등록 (재고 수량은 로그 누적으로 구하므로 따로 되돌릴 것이 없다)
    if (editingLogId) {
      await dbDelete("inventory_logs", { id: editingLogId });
    }

    const newLogIds: string[] = [];

    for (const item of validItems) {
      // 실제 개수: 박스 판매면 박스 수 × 박스당 수량
      // 반품 줄은 수량·금액을 음수로 적는다 → 재고가 늘고 매출이 차감된다 (단가는 양수 그대로)
      const sign = itemSign(item);
      const isReturn = sign < 0;
      const actualQty = sign * (item.box_quantity > 1 ? item.quantity * item.box_quantity : item.quantity);
      // 개당 단가(정수). 박스 단가가 입수로 나누어떨어지지 않으면 반올림된 참고값이 된다.
      const eaPrice = item.box_quantity > 1 ? Math.round(item.unit_price / item.box_quantity) : (item.unit_price || 0);
      // 입력한 금액(수량 × 입력 단가). 개당 단가로는 이 금액이 나오지 않을 때만 amount 에 그대로 남긴다.
      const lineAmount = sign * item.quantity * (item.unit_price || 0);
      const exactAmount = lineAmount !== actualQty * eaPrice ? lineAmount : null;

      // 판매(출고) 또는 자가소비 로그
      const { data: insertedLogData } = await dbInsert("inventory_logs", {
        product_id: item.type === "product" ? item.product_id : null,
        type: formKind,
        quantity: actualQty,
        reason: item.type === "manual"
          ? item.product_name
          : (formNotes || (isReturn
              ? (item.box_quantity > 1 ? `반품 ${item.quantity}박스` : "반품")
              : (item.box_quantity > 1 ? `${item.quantity}박스` : null))),
        company_id: formCompanyId || null,
        unit_price: eaPrice,
        amount: exactAmount,
        // 자가소비는 매입가 기준 정산도 필요하므로 기록 시점 상품 매입가를 함께 저장
        cost_price: formKind === "self" ? (products.find((p) => p.id === item.product_id)?.cost_price || 0) : 0,
        log_date: formDate,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const insertedLog = (Array.isArray(insertedLogData) ? insertedLogData[0] : insertedLogData) as any;

      if (insertedLog) newLogIds.push(insertedLog.id);

      // 재고 수량은 로그 누적으로 구한다 → 재고 목록에 이 상품이 보이도록 행만 보장한다
      if (item.type === "product" && item.product_id) {
        await ensureInventoryRow(db, item.product_id);
      }
    }

    setShowModal(false);
    setSubmitting(false);

    // 신규 판매 등록 시 거래명세서 발행 안내 (자가소비는 명세서 대상이 아님)
    if (!isEditing && formKind === "out" && newLogIds.length > 0) {
      setLastSavedCompanyId(formCompanyId);
      setLastSavedDate(formDate);
      setLastSavedLogIds(newLogIds);
      setShowSuccessModal(true);
    }

    resetForm();
    fetchData();
  }

  async function handleDelete(log: SalesLog) {
    if (
      !confirm(
        `이 판매 기록을 삭제하시겠습니까?\n${log.products?.name || log.reason || ""} ${formatNumber(log.quantity)}개`
      )
    )
      return;
    // 재고 수량은 로그 누적으로 구하므로 로그만 지우면 된다
    await dbDelete("inventory_logs", { id: log.id });
    fetchData();
  }

  // 달력용: 일자별 판매 집계
  const dailySummary = useMemo(() => {
    const map = new Map<string, { count: number; amount: number; logs: SalesLog[]; companies: string[]; companyIds: string[]; companyAmounts: Map<string, number> }>();
    for (const log of monthLogs) {
      const date = (log.log_date || log.created_at).slice(0, 10);
      const existing = map.get(date) || { count: 0, amount: 0, logs: [] as SalesLog[], companies: [] as string[], companyIds: [] as string[], companyAmounts: new Map<string, number>() };
      const logAmount = saleAmount(log);
      existing.count += 1;
      existing.amount += logAmount;
      existing.logs.push(log);
      const companyName = log.companies?.name;
      const companyId = log.company_id;
      if (companyName && !existing.companies.includes(companyName)) {
        existing.companies.push(companyName);
      }
      if (companyId && !existing.companyIds.includes(companyId)) {
        existing.companyIds.push(companyId);
      }
      if (companyId) {
        existing.companyAmounts.set(companyId, (existing.companyAmounts.get(companyId) || 0) + logAmount);
      }
      map.set(date, existing);
    }
    return map;
  }, [monthLogs]);

  // 주문 기반 예정 집계 (미래 날짜용)
  const orderSummary = useMemo(() => {
    const map = new Map<string, { count: number; amount: number; companies: string[] }>();
    const [y, m] = month.split("-").map(Number);
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 0, 23, 59, 59);
    for (const order of orders) {
      const date = order.order_date?.slice(0, 10);
      if (!date) continue;
      const d = new Date(date);
      if (d < start || d > end) continue;
      const existing = map.get(date) || { count: 0, amount: 0, companies: [] };
      existing.count += 1;
      existing.amount += order.total_amount || 0;
      const name = order.companies?.name;
      if (name && !existing.companies.includes(name)) existing.companies.push(name);
      map.set(date, existing);
    }
    return map;
  }, [orders, month]);

  // 업체별+일자별 판매현황 (목록 탭용)
  type DailyCompanyRow = {
    key: string;
    date: string;
    companyId: string;
    companyName: string;
    logs: SalesLog[];
    amount: number;
  };
  const dailyCompanyRows = useMemo((): DailyCompanyRow[] => {
    const map = new Map<string, DailyCompanyRow>();
    for (const log of monthLogs) {
      const date = (log.log_date || log.created_at).slice(0, 10);
      const companyId = log.company_id || "__none__";
      const key = `${date}::${companyId}`;
      const existing = map.get(key) || {
        key, date, companyId,
        companyName: log.companies?.name || "(미지정)",
        logs: [], amount: 0,
      };
      existing.logs.push(log);
      existing.amount += saleAmount(log);
      map.set(key, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date) || a.companyName.localeCompare(b.companyName));
  }, [monthLogs]);

  // 이번 달 발행된 명세서 (거래처별)
  const monthStatementsByCompany = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const prefix = `${y}-${String(m).padStart(2, "0")}`;
    const map = new Map<string, { id: string; statement_number: string; statement_date: string }[]>();
    for (const s of statements) {
      if (s.statement_date?.startsWith(prefix) && s.company_id) {
        const arr = map.get(s.company_id) || [];
        arr.push({ id: s.id, statement_number: s.statement_number, statement_date: s.statement_date });
        map.set(s.company_id, arr);
      }
    }
    return map;
  }, [statements, month]);

  // 선택된 행들의 공급가 합계
  const selectedSupply = useMemo(() => {
    return dailyCompanyRows
      .filter(r => selectedRowKeys.has(r.key))
      .reduce((sum, r) => sum + r.amount, 0);
  }, [dailyCompanyRows, selectedRowKeys]);

  // 달력 날짜 배열 생성 (일~토 기준)
  const calendarDays = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const firstDay = new Date(y, m - 1, 1).getDay(); // 0=일
    const lastDate = new Date(y, m, 0).getDate();
    const days: (number | null)[] = [];
    for (let i = 0; i < firstDay; i++) days.push(null);
    for (let d = 1; d <= lastDate; d++) days.push(d);
    // 6주 채우기
    while (days.length % 7 !== 0) days.push(null);
    return days;
  }, [month]);

  // 선택된 날짜의 판매 내역 (거래처 마스터 순서로 정렬, 같은 거래처 내에서는 원래 순서 유지)
  const selectedDayLogs = useMemo(() => {
    if (!selectedDate) return [];
    const rawLogs = dailySummary.get(selectedDate)?.logs || [];
    const companyOrder = new Map<string, number>();
    companies.forEach((c, i) => companyOrder.set(c.id, i));
    const NONE = Number.MAX_SAFE_INTEGER;
    return [...rawLogs].sort((a, b) => {
      const ai = a.company_id ? companyOrder.get(a.company_id) ?? NONE : NONE;
      const bi = b.company_id ? companyOrder.get(b.company_id) ?? NONE : NONE;
      return ai - bi;
    });
  }, [selectedDate, dailySummary, companies]);

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-3">
        <h1 className="text-2xl font-bold text-text-primary">판매 관리</h1>
        <div className="flex items-center gap-3">
          {/* 탭 */}
          <div className="flex rounded-xl border border-border overflow-hidden">
            <button
              type="button"
              onClick={() => setTab("list")}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "list"
                  ? "bg-primary text-bg-dark"
                  : "bg-bg-card text-text-muted hover:text-text-primary"
              }`}
            >
              <List size={15} /> 목록
            </button>
            <button
              type="button"
              onClick={() => setTab("calendar")}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "calendar"
                  ? "bg-primary text-bg-dark"
                  : "bg-bg-card text-text-muted hover:text-text-primary"
              }`}
            >
              <CalendarDays size={15} /> 달력
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              resetForm();
              setShowModal(true);
            }}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-bg-dark font-semibold text-sm hover:bg-primary-dark transition-colors"
          >
            <Plus size={18} /> 판매 등록
          </button>
        </div>
      </div>

      {/* 월 네비게이션 */}
      <div className="flex items-center justify-center gap-4 mb-3">
        <button
          type="button"
          onClick={() => changeMonth(-1)}
          title="이전 월"
          className="p-2 rounded-lg hover:bg-bg-card text-text-muted hover:text-text-primary transition-colors"
        >
          <ChevronLeft size={20} />
        </button>
        <span className="text-lg font-bold text-text-primary min-w-[120px] text-center">
          {monthLabel}
        </span>
        <button
          type="button"
          onClick={() => changeMonth(1)}
          title="다음 월"
          className="p-2 rounded-lg hover:bg-bg-card text-text-muted hover:text-text-primary transition-colors"
        >
          <ChevronRight size={20} />
        </button>
      </div>

      {/* 업체별 당월 누계 통계 */}
      {!loading && customerSummary.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-3">
          <div className="px-3 py-2 rounded-lg bg-primary/10 border border-primary/30 min-w-[100px]">
            <div className="text-[11px] text-primary font-medium truncate">전체 합계</div>
            <div className="text-sm font-bold text-primary">{formatNumber(monthTotal.totalAmount)}원</div>
          </div>
          {customerSummary.map((c) => (
            <div key={c.id} className="px-3 py-2 rounded-lg bg-bg-card border border-border min-w-[100px]">
              <div className="text-[11px] text-text-muted font-medium truncate">{c.name}</div>
              <div className="text-sm font-bold text-text-primary">{formatNumber(c.amount)}원</div>
            </div>
          ))}
        </div>
      )}

      {tab === "list" && (<>
      {/* 요약 카드 */}
      <div className="grid sm:grid-cols-3 gap-4 mb-8">
        <div className="rounded-xl border border-border bg-bg-card p-5">
          <div className="flex items-center gap-2 mb-1">
            <ShoppingCart size={16} className="text-primary" />
            <p className="text-sm text-text-muted">판매 건수</p>
          </div>
          <p className="text-2xl font-bold text-text-primary">{monthLogs.length}건</p>
        </div>
        <div className="rounded-xl border border-border bg-bg-card p-5">
          <div className="flex items-center gap-2 mb-1">
            <ArrowUpCircle size={16} className="text-red-400" />
            <p className="text-sm text-text-muted">판매 수량</p>
          </div>
          <p className="text-2xl font-bold text-text-primary">
            {formatNumber(monthTotal.totalQty)}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-bg-card p-5">
          <div className="flex items-center gap-2 mb-1">
            <Receipt size={16} className="text-accent" />
            <p className="text-sm text-text-muted">판매 금액</p>
          </div>
          <p className="text-2xl font-bold text-accent">
            {formatNumber(monthTotal.totalAmount)}원
          </p>
        </div>
      </div>

      {/* 선택 요약 바 */}
      {selectedRowKeys.size > 0 && (() => {
        const selectedRows = dailyCompanyRows.filter(r => selectedRowKeys.has(r.key));
        const companyIds = [...new Set(selectedRows.map(r => r.companyId))];
        const supply = selectedSupply;
        const tax = Math.round(supply * 0.1);
        const total = supply + tax;
        return (
          <div className="mb-4 px-5 py-3 rounded-xl border border-primary/40 bg-primary/5 flex flex-wrap items-center gap-4">
            <span className="text-sm text-text-secondary">{selectedRowKeys.size}개 선택</span>
            <span className="text-sm text-text-secondary">공급가: <span className="font-bold text-text-primary">{formatNumber(supply)}원</span></span>
            <span className="text-sm text-text-secondary">부가세(10%): <span className="font-bold text-text-primary">{formatNumber(tax)}원</span></span>
            <span className="text-sm text-text-secondary">합계: <span className="font-bold text-accent">{formatNumber(total)}원</span></span>
            <div className="flex gap-2 ml-auto">
              {companyIds.length > 1 && (
                <span className="text-xs text-red-400">※ 동일 거래처만 선택 가능</span>
              )}
              {companyIds.length === 1 && companyIds[0] !== "__none__" && (() => {
                // 선택된 행들의 날짜 기반으로 기존 명세서 확인
                const dates = [...new Set(selectedRows.map(r => r.date))];
                const existingStmt = statements.find(
                  (s) => s.company_id === companyIds[0] && dates.includes(s.statement_date)
                );
                if (existingStmt) {
                  return (
                    <Link
                      href={`/admin/statements/${existingStmt.id}`}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-500 text-white text-sm font-semibold hover:bg-blue-600 transition-colors"
                    >
                      <FileText size={14} /> 명세서 확인/수정
                    </Link>
                  );
                }
                const saleLogIds = selectedRows.flatMap(r => r.logs.filter(l => !isSelfUse(l)).map(l => l.id));
                if (saleLogIds.length === 0) {
                  return <span className="text-xs text-violet-400">자가소비만 선택됨 (명세서 대상 아님)</span>;
                }
                return (
                  <Link
                    href={`/admin/statements/new?logIds=${saleLogIds.join(",")}&companyId=${companyIds[0]}`}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 text-white text-sm font-semibold hover:bg-emerald-600 transition-colors"
                  >
                    <FileText size={14} /> 명세서 신규 발행
                  </Link>
                );
              })()}
              <button
                type="button"
                onClick={() => setSelectedRowKeys(new Set())}
                className="px-3 py-2 rounded-xl border border-border text-text-muted text-sm hover:text-text-primary transition-colors"
              >
                선택 해제
              </button>
            </div>
          </div>
        );
      })()}

      {/* 업체별·일자별 판매현황 */}
      {loading ? (
        <div className="text-center py-20 text-text-muted">로딩 중...</div>
      ) : dailyCompanyRows.length === 0 ? (
        <div className="text-center py-20">
          <ShoppingCart size={48} className="mx-auto text-text-muted mb-4" />
          <p className="text-text-secondary">{monthLabel}에 등록된 판매 내역이 없습니다.</p>
          <button
            type="button"
            onClick={() => { resetForm(); setShowModal(true); }}
            className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-bg-dark font-semibold text-sm"
          >
            <Plus size={18} /> 판매 등록
          </button>
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-bg-card overflow-hidden mb-6">
          <div className="px-6 py-3 border-b border-border flex items-center justify-between">
            <h2 className="text-base font-semibold text-text-primary">{monthLabel} 판매 내역</h2>
            <label className="flex items-center gap-2 text-xs text-text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={selectedRowKeys.size === dailyCompanyRows.length && dailyCompanyRows.length > 0}
                onChange={(e) => {
                  if (e.target.checked) setSelectedRowKeys(new Set(dailyCompanyRows.map(r => r.key)));
                  else setSelectedRowKeys(new Set());
                }}
                className="rounded"
              />
              전체 선택
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-bg-dark">
                  <th className="px-3 py-3 w-8" aria-label="선택" />
                  <th className="px-4 py-3 text-left text-text-muted font-medium">날짜</th>
                  <th className="px-4 py-3 text-left text-text-muted font-medium">거래처</th>
                  <th className="px-4 py-3 text-left text-text-muted font-medium">판매품목</th>
                  <th className="px-4 py-3 text-right text-text-muted font-medium">공급가</th>
                  <th className="px-4 py-3 text-right text-text-muted font-medium">부가세</th>
                  <th className="px-4 py-3 text-center text-text-muted font-medium">명세서</th>
                </tr>
              </thead>
              <tbody>
                {dailyCompanyRows.map((row) => {
                  const isSelected = selectedRowKeys.has(row.key);
                  const tax = Math.round(row.amount * 0.1);
                  const stmts = monthStatementsByCompany.get(row.companyId);
                  // 품목 요약: 첫 품목명 + 나머지 수
                  const productNames = [...new Set(row.logs.map(l => l.products?.name || l.reason || "(기타)"))];
                  const productSummary = productNames.length > 1
                    ? `${productNames[0]} 외 ${productNames.length - 1}종`
                    : productNames[0] || "-";
                  const selfCount = row.logs.filter(isSelfUse).length;
                  return (
                    <tr
                      key={row.key}
                      className={`border-b border-border transition-colors cursor-pointer ${isSelected ? "bg-primary/5" : "hover:bg-bg-card-hover"}`}
                      onClick={() => {
                        setSelectedRowKeys(prev => {
                          const next = new Set(prev);
                          if (next.has(row.key)) next.delete(row.key);
                          else next.add(row.key);
                          return next;
                        });
                      }}
                    >
                      <td className="px-3 py-3 text-center" onClick={e => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`${row.date} ${row.companyName} 선택`}
                          checked={isSelected}
                          onChange={() => {
                            setSelectedRowKeys(prev => {
                              const next = new Set(prev);
                              if (next.has(row.key)) next.delete(row.key);
                              else next.add(row.key);
                              return next;
                            });
                          }}
                          className="rounded"
                        />
                      </td>
                      <td className="px-4 py-3 text-text-secondary text-xs whitespace-nowrap">{row.date}</td>
                      <td className="px-4 py-3 text-text-primary font-medium">{row.companyName}</td>
                      <td className="px-4 py-3 text-text-secondary text-xs">
                        {productSummary}
                        {selfCount > 0 && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-violet-400/10 text-violet-400 text-[10px] font-medium">
                            자가소비 {selfCount}건
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-accent">{formatNumber(row.amount)}원</td>
                      <td className="px-4 py-3 text-right text-text-muted text-xs">{formatNumber(tax)}원</td>
                      <td className="px-4 py-3 text-center" onClick={e => e.stopPropagation()}>
                        {stmts && stmts.length > 0 ? (
                          <div className="flex flex-col gap-1 items-center">
                            {stmts.map(s => (
                              <Link
                                key={s.id}
                                href={`/admin/statements/${s.id}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-400 text-xs hover:bg-emerald-500/20 transition-colors"
                              >
                                <FileText size={11} /> 발행됨
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <span className="text-text-muted/40 text-xs">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-bg-dark font-bold">
                  <td colSpan={4} className="px-4 py-3 text-right text-text-muted text-xs">합계</td>
                  <td className="px-4 py-3 text-right text-accent">{formatNumber(monthTotal.totalAmount)}원</td>
                  <td className="px-4 py-3 text-right text-text-muted text-xs">{formatNumber(Math.round(monthTotal.totalAmount * 0.1))}원</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 이번 달 발행된 명세서 */}
      {statements.some(s => {
        const [y, m] = month.split("-").map(Number);
        return s.statement_date?.startsWith(`${y}-${String(m).padStart(2, "0")}`);
      }) && (
        <div className="rounded-2xl border border-border bg-bg-card overflow-hidden mb-6">
          <div className="px-6 py-3 border-b border-border">
            <h2 className="text-base font-semibold text-text-primary">발행된 거래명세서</h2>
          </div>
          <div className="divide-y divide-border">
            {statements
              .filter(s => {
                const [y, m] = month.split("-").map(Number);
                return s.statement_date?.startsWith(`${y}-${String(m).padStart(2, "0")}`);
              })
              .sort((a, b) => b.statement_date.localeCompare(a.statement_date))
              .map(s => (
                <div key={s.id} className="px-6 py-3 flex items-center gap-4">
                  <span className="text-xs text-text-muted w-24">{s.statement_date}</span>
                  <span className="text-sm text-text-primary flex-1">{s.companies?.name || "-"}</span>
                  <span className="text-xs text-text-muted">{s.statement_number}</span>
                  <Link
                    href={`/admin/statements/${s.id}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 transition-colors"
                  >
                    <FileText size={12} /> 보기
                  </Link>
                </div>
              ))
            }
          </div>
        </div>
      )}

      </>)}

      {/* 달력 탭 */}
      {tab === "calendar" && (
        <div>
          {/* 달력 그리드 */}
          <div className="rounded-2xl border border-border bg-bg-card overflow-hidden mb-6">
            {/* 요일 헤더 */}
            <div className="grid grid-cols-7 border-b border-border">
              {["일","월","화","수","목","금","토"].map((d, i) => (
                <div
                  key={d}
                  className={`py-4 text-center text-3xl font-bold ${
                    i === 0 ? "text-red-300" : i === 6 ? "text-blue-300" : "text-text-primary"
                  }`}
                >
                  {d}
                </div>
              ))}
            </div>

            {/* 날짜 셀 */}
            <div className="grid grid-cols-7">
              {calendarDays.map((day, idx) => {
                if (day === null) {
                  return <div key={`empty-${idx}`} className="border-b border-r border-border min-h-[90px] bg-bg-dark/30" />;
                }
                const [y, m] = month.split("-").map(Number);
                const dateStr = `${y}-${String(m).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
                const today = todayKST();
                const isPast = dateStr < today;
                const isToday = dateStr === today;
                const isFuture = dateStr > today;
                const dayData = dailySummary.get(dateStr);
                const orderData = orderSummary.get(dateStr);
                const isSelected = selectedDate === dateStr;
                const col = idx % 7;
                const hasFutureOrder = isFuture && !!orderData;

                return (
                  <button
                    type="button"
                    key={dateStr}
                    title={`${dateStr} ${isFuture ? "예정" : "판매"} 현황`}
                    onClick={() => setSelectedDate(isSelected ? null : dateStr)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      resetForm();
                      setFormDate(dateStr);
                      setShowModal(true);
                    }}
                    className={`flex flex-col items-start justify-start border-b border-r border-border min-h-[90px] px-1 pt-0.5 pb-0.5 text-left transition-colors relative ${
                      isSelected
                        ? "bg-primary/10 border-primary/30"
                        : isToday
                        ? "bg-accent/5"
                        : hasFutureOrder
                        ? "bg-sky-900/30 hover:bg-sky-900/50"
                        : isFuture
                        ? "bg-slate-700/20 hover:bg-slate-700/30"
                        : "hover:bg-bg-card-hover"
                    }`}
                  >
                    {/* 날짜 번호 */}
                    <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold leading-none ${
                      isToday
                        ? "bg-accent text-white"
                        : col === 0
                        ? "text-red-300"
                        : col === 6
                        ? "text-blue-300"
                        : isFuture
                        ? "text-slate-200"
                        : "text-text-primary"
                    }`}>
                      {day}
                    </span>

                    {/* 실제 판매 현황 (모든 날짜 - 과거/오늘/미래 모두) */}
                    {dayData && (
                      <div className="space-y-0.5 w-full">
                        {dayData.companies.map((name, ci) => {
                          const cid = dayData.companyIds[ci];
                          const companyAmt = cid ? dayData.companyAmounts.get(cid) || 0 : 0;
                          const checkKey = `${dateStr}_${cid}`;
                          const isChecked = checkedSales.has(checkKey);
                          return (
                            <div key={name} className="flex items-center gap-1 text-xs leading-tight">
                              <span
                                role="checkbox"
                                aria-checked={isChecked ? "true" : "false"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (cid) toggleSaleCheck(dateStr, cid);
                                }}
                                className={`flex-shrink-0 w-3.5 h-3.5 rounded-sm border cursor-pointer flex items-center justify-center text-[9px] ${
                                  isChecked
                                    ? "bg-emerald-500 border-emerald-500 text-white"
                                    : "border-text-muted/60 hover:border-text-muted"
                                }`}
                              >
                                {isChecked && "✓"}
                              </span>
                              <span className="text-primary truncate font-medium">{name}</span>
                              <span className="text-accent font-bold ml-auto flex-shrink-0">{formatNumber(companyAmt)}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {!dayData && (isPast || isToday) && (
                      <div className="text-xs text-text-muted/70 mt-1">-</div>
                    )}

                    {/* 미래 날짜: 실제 판매 없을 때만 주문 예정 내역 표시 */}
                    {isFuture && !dayData && orderData && (
                      <div className="space-y-0.5">
                        <div className="text-sm font-bold text-sky-300 leading-tight">
                          {formatNumber(orderData.amount)}원
                        </div>
                        <div className="text-xs text-sky-300">
                          주문 {orderData.count}건
                        </div>
                        {orderData.companies.map((name) => (
                          <div key={name} className="text-xs text-sky-200 truncate leading-tight">
                            {name}
                          </div>
                        ))}
                      </div>
                    )}
                    {isFuture && !dayData && !orderData && (
                      <div className="text-xs text-slate-300 mt-1">예정</div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 범례 */}
          <div className="flex items-center gap-4 text-xs text-text-muted mb-6 px-1">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-accent inline-block" />
              오늘
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-accent/20 inline-block" />
              판매 있음
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-bg-dark/40 inline-block" />
              예정 (미래)
            </span>
          </div>

          {/* 선택된 날짜 상세 */}
          {selectedDate && (
            <div className="rounded-2xl border border-border bg-bg-card overflow-hidden">
              <div className="px-6 py-4 border-b border-border flex items-center justify-between">
                <h2 className="text-base font-semibold text-text-primary">
                  {selectedDate} 판매 현황
                  {selectedDate > todayKST() && (
                    <span className="ml-2 text-xs text-yellow-500 font-normal">예정일</span>
                  )}
                </h2>
                <button
                  type="button"
                  title="닫기"
                  onClick={() => setSelectedDate(null)}
                  className="text-text-muted hover:text-text-primary"
                >
                  <X size={18} />
                </button>
              </div>

              {selectedDayLogs.length === 0 ? (
                <div className="px-6 py-10 text-center text-text-muted text-sm">
                  {selectedDate > todayKST()
                    ? "아직 등록된 판매 예정 내역이 없습니다."
                    : "이 날 등록된 판매 내역이 없습니다."}
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => {
                        setFormDate(selectedDate);
                        resetForm();
                        setFormDate(selectedDate);
                        setShowModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary/10 text-primary text-sm font-medium hover:bg-primary/20 transition-colors"
                    >
                      <Plus size={14} /> 이 날 판매 등록
                    </button>
                  </div>
                </div>
              ) : (
                <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-bg-dark">
                        <th className="px-4 py-3 text-left text-text-muted font-medium">상품</th>
                        <th className="px-4 py-3 text-left text-text-muted font-medium">거래처</th>
                        <th className="px-4 py-3 text-right text-text-muted font-medium">수량</th>
                        <th className="px-4 py-3 text-right text-text-muted font-medium">단가</th>
                        <th className="px-4 py-3 text-right text-text-muted font-medium">금액</th>
                        <th className="px-4 py-3 text-center text-text-muted font-medium">관리</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedDayLogs.map((log) => {
                        const amount = logAmount(log);
                        const isManual = !log.product_id;
                        const self = isSelfUse(log);
                        // 박스 금액이 따로 기록된 판매: 개당 단가는 반올림된 참고값이므로 박스 단가를 함께 보여 준다
                        const boxPrice = logBoxPrice(log, log.products?.box_quantity);
                        return (
                          <tr key={log.id} className={`border-b border-border hover:bg-bg-card-hover transition-colors ${self ? "bg-violet-500/5" : ""}`}>
                            <td className="px-4 py-3 text-text-primary font-medium">
                              {isManual ? (
                                <span className="inline-flex items-center gap-1">
                                  <PenLine size={12} className="text-yellow-500" />
                                  {log.reason || "(수작업)"}
                                </span>
                              ) : (
                                log.products?.name || "-"
                              )}
                              {self && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-violet-400/10 text-violet-400 text-[10px] font-medium align-middle">
                                  자가소비
                                </span>
                              )}
                              {log.quantity < 0 && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-sky-400/10 text-sky-400 text-[10px] font-medium align-middle">
                                  반품
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-text-secondary">{log.companies?.name || "-"}</td>
                            <td className={`px-4 py-3 text-right font-bold ${self ? "text-violet-400" : log.quantity < 0 ? "text-sky-400" : "text-red-400"}`}>
                              {formatNumber(log.quantity)}
                              <span className="text-text-muted font-normal text-xs ml-1">
                                {log.products?.unit || (isManual ? "식" : "")}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right text-text-secondary">
                              {log.unit_price > 0 ? formatNumber(log.unit_price) : "-"}
                              {boxPrice !== null && boxPrice !== log.unit_price * (log.products?.box_quantity || 1) && (
                                <span className="block text-[10px] text-text-muted">박스당 {formatNumber(boxPrice)}</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-accent">
                              {self ? (
                                <span className="text-violet-400" title={`자가소비 — 매출 제외. 판매가 기준 ${formatNumber(amount)}원 / 매입가 기준 ${formatNumber(log.quantity * (log.cost_price || 0))}원`}>
                                  {amount > 0 ? `${formatNumber(amount)}원` : "-"}
                                  <span className="block text-[10px] font-normal text-text-muted">매출 제외</span>
                                </span>
                              ) : amount !== 0 ? (
                                <span className={amount < 0 ? "text-sky-400" : undefined}>{formatNumber(amount)}원</span>
                              ) : "-"}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(log)}
                                  title="수정"
                                  className="p-1.5 rounded-lg hover:bg-primary/10 text-text-muted hover:text-primary transition-colors"
                                >
                                  <Edit2 size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleSelfUse(log)}
                                  title={self ? "판매로 되돌리기 (매출에 포함)" : "자가소비로 전환 (매출에서 제외)"}
                                  className={`p-1.5 rounded-lg transition-colors ${
                                    self
                                      ? "bg-violet-400/10 text-violet-400 hover:bg-violet-400/20"
                                      : "hover:bg-violet-400/10 text-text-muted hover:text-violet-400"
                                  }`}
                                >
                                  <PackageMinus size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(log)}
                                  title="삭제"
                                  className="p-1.5 rounded-lg hover:bg-red-400/10 text-text-muted hover:text-red-400 transition-colors"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-bg-dark font-bold">
                        <td colSpan={4} className="px-4 py-3 text-right text-text-muted text-xs">일계</td>
                        <td className="px-4 py-3 text-right text-accent">
                          {formatNumber(selectedDayLogs.reduce((s, l) => s + saleAmount(l), 0))}원
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* 업체별 거래명세서 발행/확인 버튼 */}
                {(() => {
                  const companyGroups = new Map<string, { name: string; logIds: string[] }>();
                  for (const log of selectedDayLogs) {
                    if (!log.company_id || isSelfUse(log)) continue; // 자가소비는 명세서 대상 아님
                    const g = companyGroups.get(log.company_id) || { name: log.companies?.name || "-", logIds: [] };
                    g.logIds.push(log.id);
                    companyGroups.set(log.company_id, g);
                  }
                  if (companyGroups.size === 0) return null;
                  return (
                    <div className="px-6 py-3 border-t border-border flex flex-wrap items-center gap-2">
                      <span className="text-xs text-text-muted mr-1">거래명세서:</span>
                      {Array.from(companyGroups.entries()).map(([cid, g]) => {
                        // 해당 날짜+업체의 기존 명세서 찾기
                        const existingStmt = statements.find(
                          (s) => s.company_id === cid && s.statement_date === selectedDate
                        );
                        if (existingStmt) {
                          return (
                            <Link
                              key={cid}
                              href={`/admin/statements/${existingStmt.id}`}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-500/10 text-blue-400 text-xs font-medium hover:bg-blue-500/20 transition-colors"
                            >
                              <FileText size={12} /> {g.name} (발행완료 · 확인/수정)
                            </Link>
                          );
                        }
                        return (
                          <Link
                            key={cid}
                            href={`/admin/statements/new?logIds=${g.logIds.join(",")}&companyId=${cid}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 text-xs font-medium hover:bg-emerald-500/20 transition-colors"
                          >
                            <FileText size={12} /> {g.name} (신규 발행)
                          </Link>
                        );
                      })}
                    </div>
                  );
                })()}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* 판매 등록 모달 */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-bg-card border border-border rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-border sticky top-0 bg-bg-card z-10">
              <h2 className="text-lg font-bold text-primary">
                {editingLogId ? "판매 수정" : formKind === "self" ? "자가소비 등록" : "판매 등록"}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                title="닫기"
                className="text-text-muted hover:text-text-primary"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-5">
              {/* 구분: 판매 / 자가소비 */}
              <div className="flex items-center gap-3">
                <div className="flex gap-1 p-1 rounded-xl bg-bg-dark border border-border">
                  {(
                    [
                      ["out", "판매"],
                      ["self", "자가소비"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFormKind(key)}
                      className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all ${
                        formKind === key
                          ? key === "self"
                            ? "bg-violet-500/20 text-violet-300"
                            : "bg-primary/20 text-primary"
                          : "text-text-muted hover:text-text-primary"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-text-muted">
                  {formKind === "self"
                    ? "재고만 차감되고 매출·청구·거래명세서·손익에서 제외됩니다. 재고 수불 현황에서 확인할 수 있습니다."
                    : "매출로 집계되어 청구·거래명세서 대상이 됩니다. 반품은 품목 줄의 '반품'을 누르세요."}
                </p>
              </div>

              {/* 일자 & 거래처 */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-text-secondary mb-1">
                    {formKind === "self" ? "사용일" : "판매일"} <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    required
                    aria-label="판매일"
                    className="w-full px-4 py-2.5 rounded-xl border border-border bg-bg-dark text-text-primary focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-sm text-text-secondary mb-1">
                    거래처 <span className="text-red-400">*</span>
                  </label>
                  <select
                    value={formCompanyId}
                    onChange={(e) => handleCompanyChange(e.target.value)}
                    required
                    aria-label="거래처 선택"
                    className="w-full px-4 py-2.5 rounded-xl border border-border bg-bg-dark text-text-primary focus:outline-none focus:border-primary"
                  >
                    <option value="">거래처 선택</option>
                    {companies
                      .filter((c) => {
                        const ct = c.company_type || "customer";
                        return ct === "customer" || ct === "both";
                      })
                      .map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                  </select>
                </div>
              </div>

              {/* 품목 리스트 */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium text-text-primary">
                    품목 <span className="text-red-400">*</span>
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setFormItems((prev) => [...prev, newItem()])}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary/10 text-primary text-xs font-medium hover:bg-primary/20 transition-colors"
                    >
                      <Plus size={12} /> 품목 추가
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormItems((prev) => [...prev, newManualItem()])}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-yellow-500/10 text-yellow-500 text-xs font-medium hover:bg-yellow-500/20 transition-colors"
                    >
                      <PenLine size={12} /> 수작업 항목
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {formItems.map((item, idx) => (
                    <div
                      key={item.key}
                      className={`rounded-xl border p-3 ${
                        itemSign(item) < 0
                          ? "border-sky-500/40 bg-sky-500/5"
                          : item.type === "manual"
                            ? "border-yellow-500/30 bg-yellow-500/5"
                            : "border-border bg-bg-dark"
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {/* 품목 선택 또는 직접입력 */}
                        <div className="flex-1 min-w-0">
                          {item.type === "product" ? (
                            <select
                              value={item.product_id}
                              onChange={(e) => handleItemProductChange(idx, e.target.value)}
                              aria-label={`품목 ${idx + 1} 선택`}
                              className="w-full px-3 py-2 rounded-lg border border-border bg-bg-card text-text-primary text-sm focus:outline-none focus:border-primary"
                            >
                              <option value="">상품 선택</option>
                              {products.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.unit})
                                  {hasCustomPrice(p.id) ? " ★" : ""}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={item.product_name}
                              onChange={(e) => updateItem(idx, { product_name: e.target.value })}
                              placeholder="항목명 (예: 배송비, 금형비, 기타)"
                              aria-label={`수작업 항목 ${idx + 1} 이름`}
                              className="w-full px-3 py-2 rounded-lg border border-yellow-500/30 bg-bg-card text-text-primary text-sm focus:outline-none focus:border-yellow-500"
                            />
                          )}
                        </div>

                        {/* 수량 + 단위 */}
                        <div className="w-24 flex items-center gap-1">
                          <input
                            type="number"
                            min={1}
                            value={item.quantity}
                            onChange={(e) => updateItem(idx, { quantity: Number(e.target.value) })}
                            aria-label={`품목 ${idx + 1} 수량`}
                            placeholder="수량"
                            className="w-16 px-2 py-2 rounded-lg border border-border bg-bg-card text-text-primary text-sm text-right focus:outline-none focus:border-primary"
                          />
                          <span className="text-xs text-text-muted whitespace-nowrap">{item.unit || ""}</span>
                        </div>

                        {/* 단가 */}
                        <div className="w-28">
                          <input
                            type="number"
                            min={0}
                            value={item.unit_price}
                            onChange={(e) => updateItem(idx, { unit_price: Number(e.target.value) })}
                            aria-label={`품목 ${idx + 1} 단가`}
                            placeholder="단가"
                            className="w-full px-3 py-2 rounded-lg border border-border bg-bg-card text-text-primary text-sm text-right focus:outline-none focus:border-primary"
                          />
                        </div>

                        {/* 금액 */}
                        <div className={`w-28 text-right py-2 text-sm font-bold ${itemSign(item) < 0 ? "text-sky-400" : "text-accent"}`}>
                          {formatNumber(itemSign(item) * item.quantity * item.unit_price)}원
                        </div>

                        {/* 반품 전환 (판매에서만) */}
                        {formKind === "out" && (
                          <button
                            type="button"
                            onClick={() => updateItem(idx, { isReturn: !item.isReturn })}
                            aria-pressed={item.isReturn}
                            title={item.isReturn ? "반품 해제 (일반 판매로)" : "반품으로 등록 (재고 복귀 · 매출 차감)"}
                            className={`inline-flex items-center gap-1 px-2 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                              item.isReturn
                                ? "bg-sky-500/20 text-sky-300"
                                : "text-text-muted hover:text-sky-400 hover:bg-sky-400/10"
                            }`}
                          >
                            <Undo2 size={12} /> 반품
                          </button>
                        )}

                        {/* 삭제 */}
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          disabled={formItems.length <= 1}
                          title="항목 삭제"
                          className="p-2 rounded-lg text-text-muted hover:text-red-400 hover:bg-red-400/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      {/* 품목 부가정보 */}
                      {item.type === "product" && item.product_id && (() => {
                        const isCustom = hasCustomPrice(item.product_id);
                        const boxQty = item.box_quantity > 1 ? item.box_quantity : 1;
                        const isBox = boxQty > 1;
                        const perUnitPrice = isBox ? Math.round(item.unit_price / boxQty) : item.unit_price;
                        // 박스 단가가 입수로 나누어떨어지지 않으면 개당 단가는 반올림된 참고값이다.
                        // 금액은 입력한 박스 단가 그대로 기록된다(amount).
                        const perUnitApprox = isBox && item.unit_price > 0 && perUnitPrice * boxQty !== item.unit_price;
                        return (
                          <div className="flex items-center gap-3 mt-1.5 ml-1 text-xs text-text-muted">
                            {isBox && (
                              <span
                                className="text-primary"
                                title={perUnitApprox ? "박스 단가가 입수로 나누어떨어지지 않아 개당 단가는 반올림한 값입니다. 금액은 박스 단가 그대로 기록됩니다." : undefined}
                              >
                                {boxQty}개/박스 · 개당 {perUnitApprox ? "약 " : ""}{formatNumber(perUnitPrice)}원
                              </span>
                            )}
                            {isCustom && (
                              <span className="inline-flex items-center gap-0.5 text-yellow-500">
                                <Star size={10} /> 업체별 단가
                              </span>
                            )}
                            {isBox && item.quantity > 0 && (
                              <span>= {formatNumber(item.quantity * boxQty)}개</span>
                            )}
                            {itemSign(item) < 0 && item.quantity > 0 && (
                              <span className="text-sky-400">
                                반품 · 재고 +{formatNumber(item.quantity * boxQty)}개 복귀, 매출 차감
                              </span>
                            )}
                          </div>
                        );
                      })()}

                      {item.type === "manual" && (
                        <div className="flex items-center gap-1 mt-1.5 ml-1 text-xs text-yellow-500/70">
                          <PenLine size={10} /> 수작업 항목 ({itemSign(item) < 0 ? "매출 차감 · 재고 변동 없음" : "재고 차감 없음"})
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* 합계 */}
              <div className="rounded-xl bg-bg-dark border border-border p-4 flex items-center justify-between">
                <span className="text-sm text-text-muted">
                  합계 ({formItems.length}건)
                </span>
                <span className="text-xl font-black text-accent">
                  {formatNumber(formTotal)}원
                </span>
              </div>

              {/* 비고 */}
              <div>
                <label className="block text-sm text-text-secondary mb-1">비고</label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="예: 정기 납품, 추가 주문"
                  className="w-full px-4 py-2.5 rounded-xl border border-border bg-bg-dark text-text-primary focus:outline-none focus:border-primary"
                />
              </div>

              {/* 액션 */}
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-6 py-2.5 rounded-xl border border-border text-text-secondary hover:bg-bg-card-hover transition-colors"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-6 py-2.5 rounded-xl bg-primary text-bg-dark font-semibold hover:bg-primary-dark transition-colors disabled:opacity-50"
                >
                  {submitting ? "처리 중..." : editingLogId ? "수정 저장" : formKind === "self" ? "자가소비 등록" : "판매 등록"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 판매 등록 완료 → 거래명세서 발행 안내 모달 */}
      {showSuccessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-bg-card border border-border rounded-2xl w-full max-w-md p-6 text-center space-y-5">
            <div className="w-14 h-14 rounded-full bg-emerald-500/10 flex items-center justify-center mx-auto">
              <Receipt size={28} className="text-emerald-400" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-text-primary mb-1">판매 등록 완료</h3>
              <p className="text-sm text-text-muted">
                {companies.find(c => c.id === lastSavedCompanyId)?.name || ""} · {lastSavedDate}
              </p>
            </div>
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => {
                  setShowSuccessModal(false);
                  router.push(
                    `/admin/statements/new?logIds=${lastSavedLogIds.join(",")}&companyId=${lastSavedCompanyId}`
                  );
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-500 text-white font-semibold hover:bg-emerald-600 transition-colors"
              >
                <FileText size={18} /> 거래명세서 바로 발행
              </button>
              <button
                type="button"
                onClick={() => setShowSuccessModal(false)}
                className="w-full px-5 py-2.5 rounded-xl border border-border text-text-secondary text-sm hover:bg-bg-card-hover transition-colors"
              >
                나중에 발행
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
