import {
  type CatalogFleetMode,
  type FleetModeSummary,
  type Plu,
  type PluExtended,
  type ProductType,
  calculateMarginBasisPoints,
  calculateSalePriceFromMargin,
  normalizePluExtended,
} from "@openscale/client";
import { Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Apple,
  Barcode,
  Calendar,
  DollarSign,
  FileText,
  Image as ImageIcon,
  Percent,
  Scale as ScaleIcon,
  ShieldCheck,
  Tag,
  Type,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

type PluFormTab = "product" | "promotions" | "quantity" | "labelText" | "nutrition";

export interface PluFormState {
  // Principal
  did: string;
  plu: string;
  description: string;
  groupId: string;
  labelFormatId: string;
  infoVoucherId: string;
  sku: string;

  // Código de barras
  ean: string;
  barcodeFormatId: string;
  barcodeEnabled: boolean;
  salesOnly: boolean;

  // Medio
  logoMediaId: string;
  logoEnabled: boolean;
  logoType: string;
  logoPromoMode: string;

  // Texto (Producto + Texto de etiquetas + Nutrición comparten GPTA1..12)
  buttonText: string;
  textArea1: string;
  textArea2: string;
  textArea3: string;
  textArea4: string;
  textArea5: string;
  textArea6: string;
  textArea7: string;
  textArea8: string;
  textArea9: string;
  textArea10: string;
  textArea11: string;
  textArea12: string;
  messageId1: string;
  messageId2: string;
  extraMessageIds: string[];
  messageCategoryIds: string[];

  // Fijación de precio
  price1: string;
  price2: string;
  price3: string;
  productType: ProductType;
  priceBase: string;
  itemCount: string;
  taxRateId1: string;
  taxRateId2: string;
  tareId: string;
  openPlu: boolean;
  costPrice: string;
  marginPercent: string;

  // Fechas
  dateOffset1: string;
  datePrintControl1: string;
  dateOffset2: string;
  datePrintControl2: string;
  dateOffset3: string;
  datePrintControl3: string;

  // Trazabilidad
  traceable: boolean;
  traceLinked: boolean;
  traceSchemeId: string;
  traceMode: string;
  gtin: string;

  // Cantidad
  nominalWeight: string;
  nominalWeightId: string;
  nominalVolume: string;
  proportionalTarePercent: string;
  containerTareType: string;
  tareGrams: string;
  forcedTare: string;
  overrideSalesMode: string;

  // Nutrición
  labelFormatTypeControl: string;
  nutritionalLabelFormatId: string;

  // Promociones
  promoEnabled: boolean;
  promoType: string;
  promoDiscountType: string;
  promoDiscountPercent: string;
  promoDiscountAmount: string;
  promoBreakPrice1: string;
  promoBreakPrice2: string;
  promoWeightBreak1: string;
  promoWeightBreak2: string;
  promoItemBreak1: string;
  promoItemBreak2: string;
  promoItemsFree: string;
  promoWeightFree: string;
  promoVoucherId: string;
  promoVoucherAmount: string;
  promoTimePeriodId: string;
  promoMessageId: string;
  promoPrintMessage: string;
  promoItemQtyLimit: string;
  promoWeightQtyLimit: string;
  promoTxLimit: string;
}

const INPUT_CLASS =
  "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-50";

const TEXTAREA_CLASS = `${INPUT_CLASS} min-h-[72px] resize-y font-sans`;

const CHECKBOX_CLASS =
  "h-4 w-4 rounded border-border accent-primary focus:ring-2 focus:ring-primary/30";

const CARD_CLASS = "space-y-3 rounded-lg border border-border/80 bg-muted/20 p-3.5";

function FamilyTag({ family, show }: { family: "XS" | "XTi"; show: boolean }) {
  if (!show) {
    return null;
  }
  return (
    <span className="ml-1.5 inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
      Solo {family}
    </span>
  );
}

async function safeCall<T>(fn: (() => Promise<T>) | undefined, fallback: T): Promise<T> {
  if (!fn) {
    return fallback;
  }
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

function parseCents(value: string): number {
  const n = Number.parseFloat(value);
  if (!Number.isFinite(n) || n < 0) {
    return 0;
  }
  return Math.round(n * 100);
}

function parseIntClamped(value: string, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, n));
}

function parseBasisPoints(percentStr: string, min: number, max: number): number {
  const n = Number.parseFloat(percentStr);
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.min(max, Math.max(min, Math.round(n * 100)));
}

function buildInitialState(editingPlu: Plu | null, existingPlus: Plu[]): PluFormState {
  if (editingPlu) {
    const ext = normalizePluExtended(editingPlu.extended);
    const areas = editingPlu.text_areas ?? [];
    return {
      did: String(editingPlu.key.did),
      plu: String(editingPlu.key.plu),
      description: editingPlu.description,
      groupId: String(editingPlu.group_id),
      labelFormatId: String(editingPlu.label_format_id),
      infoVoucherId: String(ext.info_voucher_id),
      sku: editingPlu.sku ?? "",

      ean: editingPlu.ean ?? "",
      barcodeFormatId: String(editingPlu.barcode_format_id),
      barcodeEnabled: ext.barcode_enabled,
      salesOnly: ext.sales_only,

      logoMediaId: String(ext.logo_media_id),
      logoEnabled: ext.logo_enabled,
      logoType: String(ext.logo_type),
      logoPromoMode: String(ext.logo_promo_mode),

      buttonText: editingPlu.button_text ?? "",
      textArea1: areas[0] ?? "",
      textArea2: areas[1] ?? "",
      textArea3: areas[2] ?? "",
      textArea4: areas[3] ?? "",
      textArea5: areas[4] ?? "",
      textArea6: areas[5] ?? "",
      textArea7: areas[6] ?? "",
      textArea8: areas[7] ?? "",
      textArea9: areas[8] ?? "",
      textArea10: areas[9] ?? "",
      textArea11: areas[10] ?? "",
      textArea12: areas[11] ?? "",
      messageId1: String(ext.message_id_1),
      messageId2: String(ext.message_id_2),
      extraMessageIds: Array.from({ length: 8 }, (_, i) => String(ext.extra_message_ids[i] ?? 0)),
      messageCategoryIds: Array.from({ length: 10 }, (_, i) =>
        String(ext.message_category_ids[i] ?? 14),
      ),

      price1: centsToInput(editingPlu.price_1),
      price2: centsToInput(editingPlu.price_2),
      price3: centsToInput(editingPlu.price_3),
      productType: editingPlu.product_type,
      priceBase: String(ext.price_base),
      itemCount: String(ext.item_count),
      taxRateId1: String(editingPlu.tax_rate_id_1),
      taxRateId2: String(editingPlu.tax_rate_id_2),
      tareId: editingPlu.tare_id !== null ? String(editingPlu.tare_id) : "0",
      openPlu: ext.open_plu,
      costPrice: centsToInput(ext.cost_price),
      marginPercent: (ext.margin_basis_points / 100).toFixed(2),

      dateOffset1: String(editingPlu.date_offset_1),
      datePrintControl1: String(editingPlu.date_print_control_1),
      dateOffset2: String(editingPlu.date_offset_2),
      datePrintControl2: String(editingPlu.date_print_control_2),
      dateOffset3: String(ext.date_offset_3),
      datePrintControl3: String(ext.date_print_control_3),

      traceable: ext.traceable,
      traceLinked: ext.trace_linked,
      traceSchemeId: String(ext.trace_scheme_id),
      traceMode: String(ext.trace_mode),
      gtin: ext.gtin ?? "",

      nominalWeight: String(ext.nominal_weight),
      nominalWeightId: String(ext.nominal_weight_id),
      nominalVolume: String(ext.nominal_volume),
      proportionalTarePercent: (ext.proportional_tare / 100).toFixed(2),
      containerTareType: String(ext.container_tare_type),
      tareGrams: editingPlu.tare_grams !== null ? String(editingPlu.tare_grams) : "",
      forcedTare: String(ext.forced_tare),
      overrideSalesMode: String(ext.override_sales_mode),

      labelFormatTypeControl: String(ext.label_format_type_control),
      nutritionalLabelFormatId: String(ext.nutritional_label_format_id),

      promoEnabled: ext.promo_enabled,
      promoType: String(ext.promo_type),
      promoDiscountType: String(ext.promo_discount_type),
      promoDiscountPercent: (ext.promo_discount_percent / 100).toFixed(2),
      promoDiscountAmount: centsToInput(ext.promo_discount_amount),
      promoBreakPrice1: centsToInput(ext.promo_break_price_1),
      promoBreakPrice2: centsToInput(ext.promo_break_price_2),
      promoWeightBreak1: String(ext.promo_weight_break_1),
      promoWeightBreak2: String(ext.promo_weight_break_2),
      promoItemBreak1: String(ext.promo_item_break_1),
      promoItemBreak2: String(ext.promo_item_break_2),
      promoItemsFree: String(ext.promo_items_free),
      promoWeightFree: String(ext.promo_weight_free),
      promoVoucherId: String(ext.promo_voucher_id),
      promoVoucherAmount: centsToInput(ext.promo_voucher_amount),
      promoTimePeriodId: String(ext.promo_time_period_id),
      promoMessageId: String(ext.promo_message_id),
      promoPrintMessage: String(ext.promo_print_message),
      promoItemQtyLimit: String(ext.promo_item_qty_limit),
      promoWeightQtyLimit: String(ext.promo_weight_qty_limit),
      promoTxLimit: String(ext.promo_tx_limit),
    };
  }

  const maxPlu = existingPlus.reduce((max, item) => Math.max(max, item.key.plu), 0);
  return {
    did: "1",
    plu: String(maxPlu + 1),
    description: "",
    groupId: "0",
    labelFormatId: "1",
    infoVoucherId: "0",
    sku: "",

    ean: "",
    barcodeFormatId: "1",
    barcodeEnabled: true,
    salesOnly: false,

    logoMediaId: "0",
    logoEnabled: false,
    logoType: "0",
    logoPromoMode: "0",

    buttonText: "",
    textArea1: "",
    textArea2: "",
    textArea3: "",
    textArea4: "",
    textArea5: "",
    textArea6: "",
    textArea7: "",
    textArea8: "",
    textArea9: "",
    textArea10: "",
    textArea11: "",
    textArea12: "",
    messageId1: "0",
    messageId2: "0",
    extraMessageIds: Array.from({ length: 8 }, () => "0"),
    messageCategoryIds: Array.from({ length: 10 }, () => "14"),

    price1: "0.00",
    price2: "0.00",
    price3: "0.00",
    productType: "by_weight",
    priceBase: "1",
    itemCount: "1",
    taxRateId1: "0",
    taxRateId2: "0",
    tareId: "0",
    openPlu: false,
    costPrice: "0.00",
    marginPercent: "0.00",

    dateOffset1: "0",
    datePrintControl1: "0",
    dateOffset2: "0",
    datePrintControl2: "0",
    dateOffset3: "0",
    datePrintControl3: "0",

    traceable: false,
    traceLinked: false,
    traceSchemeId: "1",
    traceMode: "0",
    gtin: "",

    nominalWeight: "0",
    nominalWeightId: "0",
    nominalVolume: "0",
    proportionalTarePercent: "0.00",
    containerTareType: "0",
    tareGrams: "",
    forcedTare: "0",
    overrideSalesMode: "34",

    labelFormatTypeControl: "0",
    nutritionalLabelFormatId: "100",

    promoEnabled: false,
    promoType: "0",
    promoDiscountType: "1",
    promoDiscountPercent: "0.00",
    promoDiscountAmount: "0.00",
    promoBreakPrice1: "0.00",
    promoBreakPrice2: "0.00",
    promoWeightBreak1: "0",
    promoWeightBreak2: "0",
    promoItemBreak1: "0",
    promoItemBreak2: "0",
    promoItemsFree: "0",
    promoWeightFree: "0",
    promoVoucherId: "0",
    promoVoucherAmount: "0.00",
    promoTimePeriodId: "0",
    promoMessageId: "0",
    promoPrintMessage: "0",
    promoItemQtyLimit: "0",
    promoWeightQtyLimit: "0",
    promoTxLimit: "0",
  };
}

export interface PluFormDialogProps {
  open: boolean;
  editingPlu: Plu | null;
  existingPlus: Plu[];
  storeId: string;
  fleetSummary?: FleetModeSummary | null;
  isSaving: boolean;
  onClose: () => void;
  onInvalidKey: () => void;
  onSubmit: (record: Plu) => Promise<void> | void;
}

export function PluFormDialog({
  open,
  editingPlu,
  existingPlus,
  storeId,
  fleetSummary = null,
  isSaving,
  onClose,
  onInvalidKey,
  onSubmit,
}: PluFormDialogProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const [activeTab, setActiveTab] = useState<PluFormTab>("product");
  const [form, setForm] = useState<PluFormState>(() => buildInitialState(editingPlu, existingPlus));

  const fleetMode: CatalogFleetMode = fleetSummary?.mode ?? "mixed";
  const isXsOnly = fleetMode === "xs_only";
  const isXtiOnly = fleetMode === "xti_only";
  const isMixed = fleetMode === "mixed";
  const hasXti51 = fleetSummary?.has_xti_51 ?? false;

  useEffect(() => {
    if (open) {
      setActiveTab("product");
      setForm(buildInitialState(editingPlu, existingPlus));
    }
  }, [open, editingPlu, existingPlus]);

  // Master tables for helpful select/datalist hints
  const deptsQuery = useQuery({
    queryKey: ["departments"],
    queryFn: () => safeCall(() => transport.listDepartments?.() ?? Promise.resolve([]), []),
    enabled: open,
  });
  const taresQuery = useQuery({
    queryKey: ["tares"],
    queryFn: () => safeCall(() => transport.listTares?.() ?? Promise.resolve([]), []),
    enabled: open,
  });
  const taxesQuery = useQuery({
    queryKey: ["tax_rates"],
    queryFn: () => safeCall(() => transport.listTaxRates?.() ?? Promise.resolve([]), []),
    enabled: open,
  });
  const textsQuery = useQuery({
    queryKey: ["stored_texts"],
    queryFn: () => safeCall(() => transport.listStoredTexts?.() ?? Promise.resolve([]), []),
    enabled: open,
  });
  const barcodesQuery = useQuery({
    queryKey: ["barcode_formats"],
    queryFn: () => safeCall(() => transport.listBarcodeFormats?.() ?? Promise.resolve([]), []),
    enabled: open,
  });
  const labelsQuery = useQuery({
    queryKey: ["label_formats"],
    queryFn: () => safeCall(() => transport.listLabelFormats?.() ?? Promise.resolve([]), []),
    enabled: open,
  });

  const duplicatePlu = useMemo(() => {
    const did = Number.parseInt(form.did, 10);
    const pluNum = Number.parseInt(form.plu, 10);
    if (!Number.isFinite(did) || !Number.isFinite(pluNum)) {
      return null;
    }
    return (
      existingPlus.find(
        (item) =>
          item.key.did === did &&
          item.key.plu === pluNum &&
          (!editingPlu || item.id !== editingPlu.id),
      ) ?? null
    );
  }, [form.did, form.plu, existingPlus, editingPlu]);

  const handlePrice1Change = (value: string) => {
    const saleCents = parseCents(value);
    const costCents = parseCents(form.costPrice);
    const nextMargin =
      costCents > 0 && saleCents > 0
        ? (calculateMarginBasisPoints(saleCents, costCents) / 100).toFixed(2)
        : form.marginPercent;
    setForm((prev) => ({ ...prev, price1: value, marginPercent: nextMargin }));
  };

  const handleCostPriceChange = (value: string) => {
    const saleCents = parseCents(form.price1);
    const costCents = parseCents(value);
    const nextMargin =
      saleCents > 0
        ? (calculateMarginBasisPoints(saleCents, costCents) / 100).toFixed(2)
        : form.marginPercent;
    setForm((prev) => ({ ...prev, costPrice: value, marginPercent: nextMargin }));
  };

  const handleMarginChange = (value: string) => {
    const costCents = parseCents(form.costPrice);
    const marginBp = parseBasisPoints(value, -100_000, 10_000);
    const nextPrice1 =
      costCents > 0 && marginBp < 10_000
        ? centsToInput(calculateSalePriceFromMargin(costCents, marginBp))
        : form.price1;
    setForm((prev) => ({ ...prev, marginPercent: value, price1: nextPrice1 }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const did = Number.parseInt(form.did, 10);
    const pluNum = Number.parseInt(form.plu, 10);
    const minDid = isXtiOnly ? 1 : 0;
    const maxDid = isXsOnly ? 99 : 999_999;
    const maxPluNum = isXsOnly ? 9_999_999_999_999 : 99_999_999_999_999;
    if (
      !Number.isFinite(did) ||
      did < minDid ||
      did > maxDid ||
      !Number.isFinite(pluNum) ||
      pluNum <= 0 ||
      pluNum > maxPluNum
    ) {
      onInvalidKey();
      return;
    }

    const now = new Date().toISOString();
    const tareGramsVal = form.tareGrams.trim() ? Number.parseInt(form.tareGrams, 10) : null;
    const tareIdVal = parseIntClamped(form.tareId, 0, 0, 39);

    const textAreas = [
      form.textArea1,
      form.textArea2,
      form.textArea3,
      form.textArea4,
      form.textArea5,
      form.textArea6,
      form.textArea7,
      form.textArea8,
      form.textArea9,
      form.textArea10,
      form.textArea11,
      form.textArea12,
    ];
    while (textAreas.length > 0 && textAreas[textAreas.length - 1] === "") {
      textAreas.pop();
    }

    const extended: PluExtended = normalizePluExtended({
      info_voucher_id: parseIntClamped(form.infoVoucherId, 0, 0, 99),
      barcode_enabled: form.barcodeEnabled,
      sales_only: form.salesOnly,
      logo_media_id: parseIntClamped(form.logoMediaId, 0, 0, 99),
      logo_enabled: form.logoEnabled,
      logo_type: parseIntClamped(form.logoType, 0, 0, 1),
      logo_promo_mode: parseIntClamped(form.logoPromoMode, 0, 0, 1),
      price_base: parseIntClamped(form.priceBase, 1, 1, 10),
      item_count: parseIntClamped(form.itemCount, 1, 1, 99),
      open_plu: form.openPlu,
      cost_price: parseCents(form.costPrice),
      margin_basis_points: parseBasisPoints(form.marginPercent, -100_000, 10_000),
      traceable: form.traceable,
      trace_linked: form.traceLinked,
      trace_scheme_id: parseIntClamped(form.traceSchemeId, 1, 1, 9),
      trace_mode: parseIntClamped(form.traceMode, 0, 0, 1),
      gtin: form.gtin.trim() || null,
      nominal_weight: parseIntClamped(form.nominalWeight, 0, 0, isXsOnly ? 9999 : 999_999),
      nominal_weight_id: parseIntClamped(form.nominalWeightId, 0, 0, 99),
      nominal_volume: parseIntClamped(form.nominalVolume, 0, 0, 65000),
      proportional_tare: parseBasisPoints(form.proportionalTarePercent, 0, 9999),
      container_tare_type: parseIntClamped(form.containerTareType, 0, 0, 1),
      forced_tare: parseIntClamped(form.forcedTare, 0, 0, 4),
      override_sales_mode: parseIntClamped(form.overrideSalesMode, 34, 0, 34),
      date_offset_3: parseIntClamped(form.dateOffset3, 0, 0, 999),
      date_print_control_3: parseIntClamped(form.datePrintControl3, 0, 0, 3),
      message_id_1: parseIntClamped(form.messageId1, 0, 0, isXsOnly ? 99 : 999_999),
      message_id_2: parseIntClamped(form.messageId2, 0, 0, isXsOnly ? 99 : 999_999),
      extra_message_ids: form.extraMessageIds.map((v) => parseIntClamped(v, 0, 0, 999_999)),
      message_category_ids: form.messageCategoryIds.map((v) => parseIntClamped(v, 14, 1, 9999)),
      label_format_type_control: parseIntClamped(form.labelFormatTypeControl, 0, 0, 4),
      nutritional_label_format_id: parseIntClamped(form.nutritionalLabelFormatId, 100, 0, 103),
      promo_enabled: form.promoEnabled,
      promo_type: parseIntClamped(form.promoType, 0, 0, 11),
      promo_discount_type: parseIntClamped(form.promoDiscountType, 1, 1, 2),
      promo_discount_percent: parseBasisPoints(form.promoDiscountPercent, 0, 9999),
      promo_discount_amount: parseCents(form.promoDiscountAmount),
      promo_break_price_1: parseCents(form.promoBreakPrice1),
      promo_break_price_2: parseCents(form.promoBreakPrice2),
      promo_weight_break_1: parseIntClamped(form.promoWeightBreak1, 0, 0, 999_999),
      promo_weight_break_2: parseIntClamped(form.promoWeightBreak2, 0, 0, 999_999),
      promo_item_break_1: parseIntClamped(form.promoItemBreak1, 0, 0, 999),
      promo_item_break_2: parseIntClamped(form.promoItemBreak2, 0, 0, 999),
      promo_items_free: parseIntClamped(form.promoItemsFree, 0, 0, 999_999),
      promo_weight_free: parseIntClamped(form.promoWeightFree, 0, 0, 999_999),
      promo_voucher_id: parseIntClamped(form.promoVoucherId, 0, 0, 99),
      promo_voucher_amount: parseCents(form.promoVoucherAmount),
      promo_time_period_id: parseIntClamped(form.promoTimePeriodId, 0, 0, 99),
      promo_message_id: parseIntClamped(form.promoMessageId, 0, 0, 99),
      promo_print_message: parseIntClamped(form.promoPrintMessage, 0, 0, 1),
      promo_item_qty_limit: parseIntClamped(form.promoItemQtyLimit, 0, 0, 99_999_999),
      promo_weight_qty_limit: parseIntClamped(form.promoWeightQtyLimit, 0, 0, 999_999),
      promo_tx_limit: parseIntClamped(form.promoTxLimit, 0, 0, 99_999_999),
    });

    const record: Plu = {
      id: editingPlu?.id ?? duplicatePlu?.id ?? crypto.randomUUID(),
      key: { did, plu: pluNum },
      description: form.description.trim(),
      button_text: form.buttonText.trim() || null,
      price_1: parseCents(form.price1),
      price_2: parseCents(form.price2),
      price_3: parseCents(form.price3),
      product_type: form.productType,
      ean: form.ean.trim() || null,
      sku: form.sku.trim() || null,
      group_id: parseIntClamped(form.groupId, 0, 0, isXsOnly ? 99 : 999_999),
      barcode_format_id: parseIntClamped(form.barcodeFormatId, 0, 0, 32),
      label_format_id: parseIntClamped(form.labelFormatId, 0, 0, isXsOnly ? 99 : 120),
      tare_id: isXtiOnly ? (editingPlu?.tare_id ?? null) : tareIdVal,
      tare_grams:
        tareGramsVal !== null && Number.isFinite(tareGramsVal)
          ? Math.min(300_000, Math.max(0, tareGramsVal))
          : null,
      date_offset_1: parseIntClamped(form.dateOffset1, 0, 0, 999),
      date_print_control_1: parseIntClamped(form.datePrintControl1, 0, 0, isXtiOnly ? 3 : 4),
      date_offset_2: parseIntClamped(form.dateOffset2, 0, 0, 999),
      date_print_control_2: parseIntClamped(form.datePrintControl2, 0, 0, isXtiOnly ? 3 : 4),
      tax_rate_id_1: parseIntClamped(form.taxRateId1, 0, 0, 9),
      tax_rate_id_2: parseIntClamped(form.taxRateId2, 0, 0, 9),
      text_areas: textAreas,
      extended,
      delta_hash: "",
      meta: {
        store_id: editingPlu?.meta.store_id ?? storeId,
        sync_version: (editingPlu?.meta.sync_version ?? 0) + 1,
        updated_at: now,
        deleted_at: null,
      },
    };

    await onSubmit(record);
  };

  const tabs: { id: PluFormTab; label: string; icon: typeof Tag }[] = [
    { id: "product", label: t("catalog.form.tabs.product"), icon: Tag },
    { id: "promotions", label: t("catalog.form.tabs.promotions"), icon: Percent },
    { id: "quantity", label: t("catalog.form.tabs.quantity"), icon: ScaleIcon },
    { id: "labelText", label: t("catalog.form.tabs.labelText"), icon: FileText },
    { id: "nutrition", label: t("catalog.form.tabs.nutrition"), icon: Apple },
  ];

  const departments = deptsQuery.data ?? [];
  const tares = taresQuery.data ?? [];
  const taxRates = taxesQuery.data ?? [];
  const storedTexts = textsQuery.data ?? [];
  const barcodeFormats = useMemo(() => {
    const all = barcodesQuery.data ?? [];
    if (isXsOnly) {
      return all.filter((f) => f.family !== "avery_berkel_xti");
    }
    if (isXtiOnly) {
      return all.filter((f) => f.family === "avery_berkel_xti");
    }
    return all;
  }, [barcodesQuery.data, isXsOnly, isXtiOnly]);

  const labelFormats = useMemo(() => {
    const all = labelsQuery.data ?? [];
    if (isXsOnly) {
      return all.filter((f) => f.family !== "avery_berkel_xti");
    }
    if (isXtiOnly) {
      return all.filter((f) => f.family === "avery_berkel_xti");
    }
    return all;
  }, [labelsQuery.data, isXsOnly, isXtiOnly]);

  const compatibilityNotes = useMemo(() => {
    const notes: string[] = [];
    const did = Number.parseInt(form.did, 10);
    const pluNum = Number.parseInt(form.plu, 10);
    const groupId = Number.parseInt(form.groupId, 10);
    const labelFormatId = Number.parseInt(form.labelFormatId, 10);
    const tareId = Number.parseInt(form.tareId, 10);
    const tareGrams = form.tareGrams.trim() ? Number.parseInt(form.tareGrams, 10) : 0;
    const dpc1 = Number.parseInt(form.datePrintControl1, 10);
    const dpc2 = Number.parseInt(form.datePrintControl2, 10);
    const nwv = Number.parseInt(form.nominalWeight, 10);
    const ft = Number.parseInt(form.forcedTare, 10);
    const msg1 = Number.parseInt(form.messageId1, 10);
    const msg2 = Number.parseInt(form.messageId2, 10);
    const eanTrimmed = form.ean.trim();

    if (hasXti51 && !isXsOnly && Number.isFinite(ft) && ft > 2) {
      notes.push(
        `Tara forzada (FT=${ft}): en básculas XTi firmware 5.1 solo se admiten valores 0–2 (0–4 en 5.3).`,
      );
    }

    if (!isMixed) {
      return notes;
    }

    if (Number.isFinite(did) && did === 0) {
      notes.push("DID 0 solo es válido en XS; en XTi se omitirá o requerirá remapeo.");
    } else if (Number.isFinite(did) && did > 99) {
      notes.push("DID > 99 solo es compatible con XTi (XS admite 0–99).");
    }
    if (Number.isFinite(pluNum) && pluNum > 9_999_999_999_999) {
      notes.push("PLU de 14 dígitos solo es compatible con XTi (XS admite hasta 13 dígitos).");
    }
    if (eanTrimmed.length > 0 && /\D/.test(eanTrimmed)) {
      notes.push("EAN no numérico solo es compatible con XTi (XS requiere solo dígitos).");
    } else if (eanTrimmed.length > 1 && eanTrimmed.startsWith("0")) {
      notes.push("EAN con ceros iniciales: XTi los conserva, pero XS los almacena como número.");
    }
    if (Number.isFinite(labelFormatId) && labelFormatId > 99) {
      notes.push("Formato de etiqueta > 99 solo aplica en XTi (XS usará PFID 0).");
    }
    if (Number.isFinite(groupId) && groupId > 99) {
      notes.push("Grupo > 99 solo aplica en XTi (XS lo ajustará a 99).");
    }
    if (Number.isFinite(nwv) && nwv > 9999) {
      notes.push("Peso nominal > 9,999 g solo aplica en XTi (XS lo ajustará a 9,999 g).");
    }
    if ((Number.isFinite(msg1) && msg1 > 99) || (Number.isFinite(msg2) && msg2 > 99)) {
      notes.push("Mensajes STRID1/2 > 99 solo aplican en XTi (XS admite 0–99).");
    }
    if (
      form.productType === "fixed_price" ||
      form.productType === "manual_weight" ||
      form.productType === "negative_by_count"
    ) {
      notes.push(
        "Tipo de producto exclusivo de XS: XTi lo mapeará al tipo equivalente (Peso/Pieza).",
      );
    }
    if (
      Number.isFinite(tareGrams) &&
      tareGrams > 0 &&
      (!Number.isFinite(tareId) || tareId === 0) &&
      !tares.some((tr) => tr.cid >= 1 && tr.cid <= 39 && tr.weight_grams === tareGrams)
    ) {
      notes.push(
        `Tara directa (${tareGrams} g) sin Tara ID ni coincidencia en tabla de taras: XTi la aplicará, pero XS enviará sin tara.`,
      );
    }
    if (dpc1 === 4 || dpc2 === 4) {
      notes.push("Control de fecha 4 solo aplica en XS (XTi lo ajustará a 3).");
    }
    return notes;
  }, [
    isMixed,
    isXsOnly,
    hasXti51,
    form.did,
    form.plu,
    form.groupId,
    form.labelFormatId,
    form.tareId,
    form.tareGrams,
    form.datePrintControl1,
    form.datePrintControl2,
    form.nominalWeight,
    form.forcedTare,
    form.messageId1,
    form.messageId2,
    form.productType,
    form.ean,
    tares,
  ]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editingPlu ? t("catalog.editPlu") : t("catalog.addPlu")}
      description={
        editingPlu
          ? t("catalog.editDescription", {
              did: editingPlu.key.did,
              plu: editingPlu.key.plu,
            })
          : t("catalog.createDescription")
      }
      size="xl"
      closeLabel={t("common.close")}
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={isSaving}>
            {t("common.cancel")}
          </Button>
          <Button size="sm" type="submit" form="plu-form" disabled={isSaving}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="plu-form" onSubmit={(ev) => void handleSubmit(ev)} className="space-y-4 text-sm">
        {/* Shared datalists for master tables */}
        <datalist id="plu-depts-list">
          {departments.map((d) => (
            <option key={d.id} value={d.did}>
              {d.did} — {d.name}
            </option>
          ))}
        </datalist>
        <datalist id="plu-tares-list">
          {tares.map((tr) => (
            <option key={tr.id} value={tr.cid}>
              {tr.cid} — {tr.name} ({tr.weight_grams} g)
            </option>
          ))}
        </datalist>
        <datalist id="plu-taxes-list">
          {taxRates.map((tx) => (
            <option key={tx.id} value={tx.tax_id}>
              {tx.tax_id} — {tx.name} ({(tx.rate_basis_points / 100).toFixed(2)}%)
            </option>
          ))}
        </datalist>
        <datalist id="plu-labels-list">
          {labelFormats.map((lf) => (
            <option key={lf.id} value={lf.pfid}>
              [{lf.family === "avery_berkel_xti" ? "XTi" : "XS"}] {lf.pfid} — {lf.name}
            </option>
          ))}
        </datalist>
        <datalist id="plu-barcodes-list">
          {barcodeFormats.map((bf) => (
            <option key={bf.id} value={bf.bid}>
              [{bf.family === "avery_berkel_xti" ? "XTi" : "XS"}] {bf.bid} — {bf.name}
            </option>
          ))}
        </datalist>
        <datalist id="plu-texts-list">
          {storedTexts.map((st) => (
            <option key={st.id} value={st.text_id}>
              {st.text_id} — {st.title || st.content.slice(0, 40)}
            </option>
          ))}
        </datalist>

        {duplicatePlu && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {t("catalog.form.duplicateWarning", {
                did: duplicatePlu.key.did,
                plu: duplicatePlu.key.plu,
                description: duplicatePlu.description,
              })}
            </span>
          </div>
        )}

        {compatibilityNotes.length > 0 && (
          <output className="flex items-start gap-2.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="space-y-0.5">
              <div className="font-semibold">Compatibilidad XS / XTi</div>
              <ul className="list-disc pl-4 space-y-0.5">
                {compatibilityNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          </output>
        )}

        {/* MXBusiness Tab Navigation */}
        <div
          role="tablist"
          aria-label="MXBusiness product sections"
          className="flex flex-wrap gap-1 border-b border-border pb-2"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: PRODUCTO (7 MXBusiness groups) */}
        {activeTab === "product" && (
          <div className="space-y-4">
            {/* Row 1: Principal + Código de barras */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Principal */}
              <section className={`${CARD_CLASS} lg:col-span-7`}>
                <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("catalog.form.sectionIdentity")}</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.did")}
                    </span>
                    <input
                      type="number"
                      list="plu-depts-list"
                      min={isXtiOnly ? 1 : 0}
                      max={isXsOnly ? 99 : 999999}
                      required
                      value={form.did}
                      onChange={(ev) => setForm({ ...form, did: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1 sm:col-span-4">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.plu")}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={isXsOnly ? 9999999999999 : 99999999999999}
                      required
                      value={form.plu}
                      onChange={(ev) => setForm({ ...form, plu: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1 sm:col-span-6">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.displayText")}
                    </span>
                    <input
                      type="text"
                      required
                      value={form.description}
                      onChange={(ev) => setForm({ ...form, description: ev.target.value })}
                      className={INPUT_CLASS}
                    />
                  </label>
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.groupId")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={isXsOnly ? 99 : 999999}
                      value={form.groupId}
                      onChange={(ev) => setForm({ ...form, groupId: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.labelFormatId")}
                    </span>
                    <input
                      type="number"
                      list="plu-labels-list"
                      min={0}
                      max={isXsOnly ? 99 : 120}
                      value={form.labelFormatId}
                      onChange={(ev) => setForm({ ...form, labelFormatId: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.infoVoucherId")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={99}
                      value={form.infoVoucherId}
                      onChange={(ev) => setForm({ ...form, infoVoucherId: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
              </section>

              {/* Código de barras */}
              <section className={`${CARD_CLASS} lg:col-span-5`}>
                <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  <Barcode className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("catalog.form.sectionBarcoding")}</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.ean")}
                    </span>
                    <input
                      type="text"
                      inputMode={isXsOnly ? "numeric" : "text"}
                      pattern={isXsOnly ? "[0-9]*" : undefined}
                      maxLength={14}
                      value={form.ean}
                      onChange={(ev) =>
                        setForm({
                          ...form,
                          ean: isXsOnly ? ev.target.value.replace(/\D/g, "") : ev.target.value,
                        })
                      }
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.barcodeFormatId")}
                    </span>
                    <input
                      type="number"
                      list="plu-barcodes-list"
                      min={0}
                      max={32}
                      value={form.barcodeFormatId}
                      onChange={(ev) => setForm({ ...form, barcodeFormatId: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  {!isXsOnly && (
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("catalog.form.sku")}
                        <FamilyTag family="XTi" show={isMixed} />
                      </span>
                      <input
                        type="text"
                        maxLength={14}
                        value={form.sku}
                        onChange={(ev) => setForm({ ...form, sku: ev.target.value })}
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </label>
                  )}
                  {!isXtiOnly && (
                    <>
                      <label className="flex items-center gap-2 pt-1 text-xs font-medium text-foreground">
                        <input
                          type="checkbox"
                          checked={form.barcodeEnabled}
                          onChange={(ev) => setForm({ ...form, barcodeEnabled: ev.target.checked })}
                          className={CHECKBOX_CLASS}
                        />
                        <span>
                          {t("catalog.form.barcodeEnabled")}
                          <FamilyTag family="XS" show={isMixed} />
                        </span>
                      </label>
                      <label className="flex items-center gap-2 pt-1 text-xs font-medium text-foreground">
                        <input
                          type="checkbox"
                          checked={form.salesOnly}
                          onChange={(ev) => setForm({ ...form, salesOnly: ev.target.checked })}
                          className={CHECKBOX_CLASS}
                        />
                        <span>
                          {t("catalog.form.salesOnly")}
                          <FamilyTag family="XS" show={isMixed} />
                        </span>
                      </label>
                    </>
                  )}
                </div>
              </section>
            </div>

            {/* Row 2: Fijación de precio */}
            <section className={CARD_CLASS}>
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                <DollarSign className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("catalog.form.sectionPricing")}</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.price1")}
                  </span>
                  <div className="relative">
                    <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-muted-foreground">
                      $
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      required
                      disabled={form.openPlu}
                      value={form.price1}
                      onChange={(ev) => handlePrice1Change(ev.target.value)}
                      className={`${INPUT_CLASS} pl-6 font-mono tabular-nums`}
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.productType")}
                  </span>
                  <select
                    value={form.productType}
                    onChange={(ev) =>
                      setForm({ ...form, productType: ev.target.value as ProductType })
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="by_weight">{t("catalog.form.byWeight")}</option>
                    <option value="by_count">{t("catalog.form.byCount")}</option>
                    <option value="fixed_weight">{t("catalog.form.fixedWeight")}</option>
                    {!isXtiOnly && (
                      <option value="fixed_price">
                        {t("catalog.form.fixedPrice")}
                        {isMixed ? " (Solo XS)" : ""}
                      </option>
                    )}
                    <option value="by_volume">{t("catalog.form.byVolume")}</option>
                    {!isXtiOnly && (
                      <option value="manual_weight">
                        {t("catalog.form.manualWeight")}
                        {isMixed ? " (Solo XS)" : ""}
                      </option>
                    )}
                    {!isXtiOnly && (
                      <option value="negative_by_count">
                        {t("catalog.form.negativeByCount")}
                        {isMixed ? " (Solo XS)" : ""}
                      </option>
                    )}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.priceBase")}
                  </span>
                  <select
                    value={form.priceBase}
                    onChange={(ev) => setForm({ ...form, priceBase: ev.target.value })}
                    className={INPUT_CLASS}
                  >
                    <option value="1">{t("catalog.form.priceBase1")}</option>
                    <option value="4">{t("catalog.form.priceBase4")}</option>
                    <option value="10">{t("catalog.form.priceBase10")}</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.itemCount")}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={form.itemCount}
                    onChange={(ev) => setForm({ ...form, itemCount: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>

                {!isXtiOnly && (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.containerId")}
                      <FamilyTag family="XS" show={isMixed} />
                    </span>
                    <input
                      type="number"
                      list="plu-tares-list"
                      min={0}
                      max={39}
                      value={form.tareId}
                      onChange={(ev) => setForm({ ...form, tareId: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                )}

                {!isXsOnly && (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      Modo venta override (OSM)
                      <FamilyTag family="XTi" show={isMixed} />
                    </span>
                    <select
                      value={form.overrideSalesMode}
                      onChange={(ev) => setForm({ ...form, overrideSalesMode: ev.target.value })}
                      className={INPUT_CLASS}
                    >
                      <option value="34">34 — Predeterminado (Sin override)</option>
                      <option value="0">0 — Modo 0</option>
                      <option value="25">25 — Modo 25</option>
                      <option value="33">33 — Modo 33</option>
                    </select>
                  </label>
                )}

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.taxRateId1")}
                  </span>
                  <input
                    type="number"
                    list="plu-taxes-list"
                    min={0}
                    max={9}
                    value={form.taxRateId1}
                    onChange={(ev) => setForm({ ...form, taxRateId1: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.taxRateId2")}
                  </span>
                  <input
                    type="number"
                    list="plu-taxes-list"
                    min={0}
                    max={9}
                    value={form.taxRateId2}
                    onChange={(ev) => setForm({ ...form, taxRateId2: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.costPrice")}
                  </span>
                  <div className="relative">
                    <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-muted-foreground">
                      $
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={form.costPrice}
                      onChange={(ev) => handleCostPriceChange(ev.target.value)}
                      className={`${INPUT_CLASS} pl-6 font-mono tabular-nums`}
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.margin")}
                  </span>
                  <div className="relative">
                    <input
                      type="number"
                      step="0.01"
                      min={-1000}
                      max={100}
                      value={form.marginPercent}
                      onChange={(ev) => handleMarginChange(ev.target.value)}
                      className={`${INPUT_CLASS} pr-6 font-mono tabular-nums`}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-muted-foreground">
                      %
                    </span>
                  </div>
                </label>

                <label className="flex items-center gap-2 self-end pb-2 text-xs font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={form.openPlu}
                    onChange={(ev) => setForm({ ...form, openPlu: ev.target.checked })}
                    className={CHECKBOX_CLASS}
                  />
                  <span>{t("catalog.form.openPlu")}</span>
                </label>
              </div>
            </section>

            {/* Row 3: Medio + Texto */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Medio (Solo XS) */}
              {!isXtiOnly && (
                <section className={`${CARD_CLASS} lg:col-span-5`}>
                  <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                    <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {t("catalog.form.sectionMedia")}
                      <FamilyTag family="XS" show={isMixed} />
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex items-center gap-2 sm:col-span-2 text-xs font-medium text-foreground">
                      <input
                        type="checkbox"
                        checked={form.logoEnabled}
                        onChange={(ev) => setForm({ ...form, logoEnabled: ev.target.checked })}
                        className={CHECKBOX_CLASS}
                      />
                      <span>{t("catalog.form.logoEnabled")}</span>
                    </label>
                    <label className="flex flex-col gap-1 sm:col-span-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("catalog.form.logoType")}
                      </span>
                      <select
                        disabled={!form.logoEnabled}
                        value={form.logoType}
                        onChange={(ev) => setForm({ ...form, logoType: ev.target.value })}
                        className={INPUT_CLASS}
                      >
                        <option value="0">{t("catalog.form.logoTypeSafeHandling")}</option>
                        <option value="1">{t("catalog.form.logoTypeReference")}</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("catalog.form.logoMediaId")}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={99}
                        disabled={!form.logoEnabled || form.logoType === "0"}
                        value={form.logoMediaId}
                        onChange={(ev) => setForm({ ...form, logoMediaId: ev.target.value })}
                        className={`${INPUT_CLASS} font-mono tabular-nums`}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("catalog.form.logoPromoMode")}
                      </span>
                      <select
                        disabled={!form.logoEnabled || form.logoType === "0"}
                        value={form.logoPromoMode}
                        onChange={(ev) => setForm({ ...form, logoPromoMode: ev.target.value })}
                        className={INPUT_CLASS}
                      >
                        <option value="0">{t("catalog.form.logoPromoAlways")}</option>
                        <option value="1">{t("catalog.form.logoPromoActiveOnly")}</option>
                      </select>
                    </label>
                  </div>
                </section>
              )}

              {/* Texto */}
              <section
                className={`${CARD_CLASS} ${isXtiOnly ? "lg:col-span-12" : "lg:col-span-7"}`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  <Type className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("catalog.form.sectionText")}</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {!isXsOnly && (
                    <label className="flex flex-col gap-1 sm:col-span-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("catalog.form.buttonText")}
                        <FamilyTag family="XTi" show={isMixed} />
                      </span>
                      <input
                        type="text"
                        maxLength={250}
                        placeholder={t("catalog.form.buttonTextPlaceholder")}
                        value={form.buttonText}
                        onChange={(ev) => setForm({ ...form, buttonText: ev.target.value })}
                        className={INPUT_CLASS}
                      />
                    </label>
                  )}
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.textArea1")}
                    </span>
                    <textarea
                      value={form.textArea1}
                      onChange={(ev) => setForm({ ...form, textArea1: ev.target.value })}
                      className={TEXTAREA_CLASS}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.textArea2")}
                    </span>
                    <textarea
                      value={form.textArea2}
                      onChange={(ev) => setForm({ ...form, textArea2: ev.target.value })}
                      className={TEXTAREA_CLASS}
                    />
                  </label>
                </div>
              </section>
            </div>

            {/* Row 4: Fechas + Trazabilidad */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Fechas */}
              <section className={`${CARD_CLASS} lg:col-span-6`}>
                <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("catalog.form.sectionDates")}</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.dateOffset1")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={999}
                      value={form.dateOffset1}
                      onChange={(ev) => setForm({ ...form, dateOffset1: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.datePrintControl1")}
                    </span>
                    <select
                      value={form.datePrintControl1}
                      onChange={(ev) => setForm({ ...form, datePrintControl1: ev.target.value })}
                      className={INPUT_CLASS}
                    >
                      <option value="0">{t("catalog.form.dpcDisabled")}</option>
                      <option value="1">{t("catalog.form.dpcDays")}</option>
                      <option value="2">{t("catalog.form.dpcMonths")}</option>
                      <option value="3">{t("catalog.form.dpcHours")}</option>
                      {!isXtiOnly && <option value="4">4{isMixed ? " (Solo XS)" : ""}</option>}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.dateOffset2")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={999}
                      value={form.dateOffset2}
                      onChange={(ev) => setForm({ ...form, dateOffset2: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.datePrintControl2")}
                    </span>
                    <select
                      value={form.datePrintControl2}
                      onChange={(ev) => setForm({ ...form, datePrintControl2: ev.target.value })}
                      className={INPUT_CLASS}
                    >
                      <option value="0">{t("catalog.form.dpcDisabled")}</option>
                      <option value="1">{t("catalog.form.dpcDays")}</option>
                      <option value="2">{t("catalog.form.dpcMonths")}</option>
                      <option value="3">{t("catalog.form.dpcHours")}</option>
                      {!isXtiOnly && <option value="4">4{isMixed ? " (Solo XS)" : ""}</option>}
                    </select>
                  </label>
                  {!isXsOnly && (
                    <>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          Días fecha 3 (DO3)
                          <FamilyTag family="XTi" show={isMixed} />
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={999}
                          value={form.dateOffset3}
                          onChange={(ev) => setForm({ ...form, dateOffset3: ev.target.value })}
                          className={`${INPUT_CLASS} font-mono tabular-nums`}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          Control fecha 3 (DPC3)
                          <FamilyTag family="XTi" show={isMixed} />
                        </span>
                        <select
                          value={form.datePrintControl3}
                          onChange={(ev) =>
                            setForm({ ...form, datePrintControl3: ev.target.value })
                          }
                          className={INPUT_CLASS}
                        >
                          <option value="0">{t("catalog.form.dpcDisabled")}</option>
                          <option value="1">{t("catalog.form.dpcDays")}</option>
                          <option value="2">{t("catalog.form.dpcMonths")}</option>
                          <option value="3">{t("catalog.form.dpcHours")}</option>
                        </select>
                      </label>
                    </>
                  )}
                </div>
              </section>

              {/* Trazabilidad */}
              <section className={`${CARD_CLASS} lg:col-span-6`}>
                <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("catalog.form.sectionTraceability")}</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {!isXtiOnly && (
                    <>
                      <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                        <input
                          type="checkbox"
                          checked={form.traceable}
                          onChange={(ev) => setForm({ ...form, traceable: ev.target.checked })}
                          className={CHECKBOX_CLASS}
                        />
                        <span>
                          {t("catalog.form.traceable")}
                          <FamilyTag family="XS" show={isMixed} />
                        </span>
                      </label>
                      <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                        <input
                          type="checkbox"
                          disabled={!form.traceable}
                          checked={form.traceLinked}
                          onChange={(ev) => setForm({ ...form, traceLinked: ev.target.checked })}
                          className={CHECKBOX_CLASS}
                        />
                        <span>
                          {t("catalog.form.traceLinked")}
                          <FamilyTag family="XS" show={isMixed} />
                        </span>
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("catalog.form.traceSchemeId")}
                          <FamilyTag family="XS" show={isMixed} />
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={9}
                          disabled={!form.traceable}
                          value={form.traceSchemeId}
                          onChange={(ev) => setForm({ ...form, traceSchemeId: ev.target.value })}
                          className={`${INPUT_CLASS} font-mono tabular-nums`}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("catalog.form.traceMode")}
                          <FamilyTag family="XS" show={isMixed} />
                        </span>
                        <select
                          disabled={!form.traceable}
                          value={form.traceMode}
                          onChange={(ev) => setForm({ ...form, traceMode: ev.target.value })}
                          className={INPUT_CLASS}
                        >
                          <option value="0">{t("catalog.form.traceModeInteractive")}</option>
                          <option value="1">{t("catalog.form.traceModeNonInteractive")}</option>
                        </select>
                      </label>
                    </>
                  )}
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.gtin")}
                    </span>
                    <input
                      type="text"
                      maxLength={14}
                      value={form.gtin}
                      onChange={(ev) => setForm({ ...form, gtin: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
              </section>
            </div>
          </div>
        )}

        {/* TAB 2: PROMOCIONES */}
        {activeTab === "promotions" && (
          <div className="space-y-4">
            <section className={CARD_CLASS}>
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                <Percent className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("catalog.form.sectionPromoGeneral")}</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="flex items-center gap-2 self-end pb-2 text-xs font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={form.promoEnabled}
                    onChange={(ev) => setForm({ ...form, promoEnabled: ev.target.checked })}
                    className={CHECKBOX_CLASS}
                  />
                  <span>{t("catalog.form.promoEnabled")}</span>
                </label>
                <label className="flex flex-col gap-1 lg:col-span-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoType")}
                  </span>
                  <select
                    value={form.promoType}
                    onChange={(ev) => setForm({ ...form, promoType: ev.target.value })}
                    className={INPUT_CLASS}
                  >
                    <option value="0">{t("catalog.form.promoTypePriceBreak")}</option>
                    <option value="2">{t("catalog.form.promoTypeItemFree")}</option>
                    <option value="3">{t("catalog.form.promoTypeWeightFree")}</option>
                    {!isXtiOnly && (
                      <>
                        <option value="5">
                          {t("catalog.form.promoTypeFreqAltPrice")}
                          {isMixed ? " (Solo XS)" : ""}
                        </option>
                        <option value="6">
                          {t("catalog.form.promoTypeFreqDiscTotal")}
                          {isMixed ? " (Solo XS)" : ""}
                        </option>
                        <option value="7">
                          {t("catalog.form.promoTypeFreqDiscUnit")}
                          {isMixed ? " (Solo XS)" : ""}
                        </option>
                        <option value="8">
                          {t("catalog.form.promoTypeVoucher")}
                          {isMixed ? " (Solo XS)" : ""}
                        </option>
                      </>
                    )}
                    <option value="11">{t("catalog.form.promoTypeDiscTotal")}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoTimePeriodId")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={form.promoTimePeriodId}
                    onChange={(ev) => setForm({ ...form, promoTimePeriodId: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.price2")}
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={form.price2}
                    onChange={(ev) => setForm({ ...form, price2: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                {!isXtiOnly && (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.price3")}
                      <FamilyTag family="XS" show={isMixed} />
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={form.price3}
                      onChange={(ev) => setForm({ ...form, price3: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                )}
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoDiscountType")}
                  </span>
                  <select
                    value={form.promoDiscountType}
                    onChange={(ev) => setForm({ ...form, promoDiscountType: ev.target.value })}
                    className={INPUT_CLASS}
                  >
                    <option value="1">{t("catalog.form.promoDiscountPercentOpt")}</option>
                    <option value="2">{t("catalog.form.promoDiscountAmountOpt")}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {form.promoDiscountType === "1"
                      ? t("catalog.form.promoDiscountPercent")
                      : t("catalog.form.promoDiscountAmount")}
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={form.promoDiscountType === "1" ? 99.99 : undefined}
                    value={
                      form.promoDiscountType === "1"
                        ? form.promoDiscountPercent
                        : form.promoDiscountAmount
                    }
                    onChange={(ev) =>
                      setForm(
                        form.promoDiscountType === "1"
                          ? { ...form, promoDiscountPercent: ev.target.value }
                          : { ...form, promoDiscountAmount: ev.target.value },
                      )
                    }
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
              </div>
            </section>

            <section className={CARD_CLASS}>
              <div className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {t("catalog.form.sectionPromoValues")}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoBreakPrice1")}
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={form.promoBreakPrice1}
                    onChange={(ev) => setForm({ ...form, promoBreakPrice1: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoBreakPrice2")}
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={form.promoBreakPrice2}
                    onChange={(ev) => setForm({ ...form, promoBreakPrice2: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoWeightBreak1")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={999999}
                    value={form.promoWeightBreak1}
                    onChange={(ev) => setForm({ ...form, promoWeightBreak1: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoWeightBreak2")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={999999}
                    value={form.promoWeightBreak2}
                    onChange={(ev) => setForm({ ...form, promoWeightBreak2: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoItemBreak1")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={form.promoItemBreak1}
                    onChange={(ev) => setForm({ ...form, promoItemBreak1: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoItemBreak2")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={form.promoItemBreak2}
                    onChange={(ev) => setForm({ ...form, promoItemBreak2: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoItemsFree")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={999999}
                    value={form.promoItemsFree}
                    onChange={(ev) => setForm({ ...form, promoItemsFree: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoWeightFree")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={999999}
                    value={form.promoWeightFree}
                    onChange={(ev) => setForm({ ...form, promoWeightFree: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.promoVoucherId")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={form.promoVoucherId}
                    onChange={(ev) => setForm({ ...form, promoVoucherId: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                {!isXtiOnly && (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.promoVoucherAmount")}
                      <FamilyTag family="XS" show={isMixed} />
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={form.promoVoucherAmount}
                      onChange={(ev) => setForm({ ...form, promoVoucherAmount: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                )}
              </div>
            </section>

            {!isXtiOnly && (
              <section className={CARD_CLASS}>
                <div className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  {t("catalog.form.sectionPromoLimits")}
                  <FamilyTag family="XS" show={isMixed} />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.promoMessageId")}
                    </span>
                    <input
                      type="number"
                      list="plu-texts-list"
                      min={0}
                      max={99}
                      value={form.promoMessageId}
                      onChange={(ev) => setForm({ ...form, promoMessageId: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.promoPrintMessage")}
                    </span>
                    <select
                      value={form.promoPrintMessage}
                      onChange={(ev) => setForm({ ...form, promoPrintMessage: ev.target.value })}
                      className={INPUT_CLASS}
                    >
                      <option value="0">{t("catalog.form.promoPrintAlways")}</option>
                      <option value="1">{t("catalog.form.promoPrintWhenSavings")}</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.promoItemQtyLimit")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={form.promoItemQtyLimit}
                      onChange={(ev) => setForm({ ...form, promoItemQtyLimit: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.promoWeightQtyLimit")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={999999}
                      value={form.promoWeightQtyLimit}
                      onChange={(ev) => setForm({ ...form, promoWeightQtyLimit: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.promoTxLimit")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={form.promoTxLimit}
                      onChange={(ev) => setForm({ ...form, promoTxLimit: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
              </section>
            )}
          </div>
        )}

        {/* TAB 3: CANTIDAD (Weighing) */}
        {activeTab === "quantity" && (
          <section className={CARD_CLASS}>
            <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              <ScaleIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("catalog.form.sectionQuantity")}</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("catalog.form.nominalWeight")}
                </span>
                <input
                  type="number"
                  min={0}
                  max={isXsOnly ? 9999 : 999999}
                  value={form.nominalWeight}
                  onChange={(ev) => setForm({ ...form, nominalWeight: ev.target.value })}
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
              </label>
              {!isXsOnly && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    ID peso nominal (NWID)
                    <FamilyTag family="XTi" show={isMixed} />
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={form.nominalWeightId}
                    onChange={(ev) => setForm({ ...form, nominalWeightId: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("catalog.form.nominalVolume")}
                </span>
                <input
                  type="number"
                  min={0}
                  max={65000}
                  value={form.nominalVolume}
                  onChange={(ev) => setForm({ ...form, nominalVolume: ev.target.value })}
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
              </label>
              {!isXtiOnly && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.proportionalTare")}
                      <FamilyTag family="XS" show={isMixed} />
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={99.99}
                      value={form.proportionalTarePercent}
                      onChange={(ev) =>
                        setForm({ ...form, proportionalTarePercent: ev.target.value })
                      }
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.containerTareType")}
                      <FamilyTag family="XS" show={isMixed} />
                    </span>
                    <select
                      value={form.containerTareType}
                      onChange={(ev) => setForm({ ...form, containerTareType: ev.target.value })}
                      className={INPUT_CLASS}
                    >
                      <option value="0">{t("catalog.form.containerTareRef")}</option>
                    </select>
                  </label>
                </>
              )}
              {!isXsOnly && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.tareGrams")}
                      <FamilyTag family="XTi" show={isMixed} />
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={300000}
                      value={form.tareGrams}
                      onChange={(ev) => setForm({ ...form, tareGrams: ev.target.value })}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      Tara forzada (FT)
                      <FamilyTag family="XTi" show={isMixed} />
                    </span>
                    <select
                      value={form.forcedTare}
                      onChange={(ev) => setForm({ ...form, forcedTare: ev.target.value })}
                      className={INPUT_CLASS}
                    >
                      <option value="0">0 — Desactivada</option>
                      <option value="1">1 — Opción 1</option>
                      <option value="2">2 — Opción 2</option>
                      <option value="3">3 — Opción 3 (XTi 5.3)</option>
                      <option value="4">4 — Opción 4 (XTi 5.3)</option>
                    </select>
                  </label>
                </>
              )}
            </div>
          </section>
        )}

        {/* TAB 4: TEXTO DE ETIQUETAS */}
        {activeTab === "labelText" && (
          <div className="space-y-4">
            <section className={CARD_CLASS}>
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("catalog.form.sectionLabelMessages")}</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.messageId1")}
                  </span>
                  <input
                    type="number"
                    list="plu-texts-list"
                    min={0}
                    max={isXsOnly ? 99 : 999999}
                    value={form.messageId1}
                    onChange={(ev) => setForm({ ...form, messageId1: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.messageId2")}
                  </span>
                  <input
                    type="number"
                    list="plu-texts-list"
                    min={0}
                    max={isXsOnly ? 99 : 999999}
                    value={form.messageId2}
                    onChange={(ev) => setForm({ ...form, messageId2: ev.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </label>
                {!isXsOnly &&
                  form.extraMessageIds.map((val, idx) => (
                    <div key={`strid-${idx + 3}`} className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          Mensaje {idx + 3} (STRID{idx + 3})
                          <FamilyTag family="XTi" show={isMixed} />
                        </span>
                        <input
                          type="number"
                          list="plu-texts-list"
                          min={0}
                          max={999999}
                          value={val}
                          onChange={(ev) => {
                            const next = [...form.extraMessageIds];
                            next[idx] = ev.target.value;
                            setForm({ ...form, extraMessageIds: next });
                          }}
                          className={`${INPUT_CLASS} font-mono tabular-nums`}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          Categoría (STTID{idx + 3})
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={9999}
                          value={form.messageCategoryIds[idx + 2] ?? "14"}
                          onChange={(ev) => {
                            const next = [...form.messageCategoryIds];
                            next[idx + 2] = ev.target.value;
                            setForm({ ...form, messageCategoryIds: next });
                          }}
                          className={`${INPUT_CLASS} font-mono tabular-nums`}
                        />
                      </label>
                    </div>
                  ))}
              </div>
            </section>

            <section className={CARD_CLASS}>
              <div className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {t("catalog.form.sectionLabelAreas")}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.textArea3")}
                  </span>
                  <textarea
                    value={form.textArea3}
                    onChange={(ev) => setForm({ ...form, textArea3: ev.target.value })}
                    className={TEXTAREA_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.textArea4")}
                  </span>
                  <textarea
                    value={form.textArea4}
                    onChange={(ev) => setForm({ ...form, textArea4: ev.target.value })}
                    className={TEXTAREA_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.textArea5")}
                  </span>
                  <textarea
                    value={form.textArea5}
                    onChange={(ev) => setForm({ ...form, textArea5: ev.target.value })}
                    className={TEXTAREA_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.textArea6")}
                  </span>
                  <textarea
                    value={form.textArea6}
                    onChange={(ev) => setForm({ ...form, textArea6: ev.target.value })}
                    className={TEXTAREA_CLASS}
                  />
                </label>
                {!isXsOnly &&
                  (
                    [
                      ["textArea7", 7],
                      ["textArea8", 8],
                      ["textArea9", 9],
                      ["textArea10", 10],
                      ["textArea11", 11],
                      ["textArea12", 12],
                    ] as const
                  ).map(([fieldKey, num]) => (
                    <label key={fieldKey} className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-muted-foreground">
                        Área de texto {num} (GPTA{num})
                        <FamilyTag family="XTi" show={isMixed} />
                      </span>
                      <textarea
                        value={form[fieldKey]}
                        onChange={(ev) => setForm({ ...form, [fieldKey]: ev.target.value })}
                        className={TEXTAREA_CLASS}
                      />
                    </label>
                  ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 5: NUTRICIÓN */}
        {activeTab === "nutrition" && (
          <div className="space-y-4">
            {!isXtiOnly && (
              <section className={CARD_CLASS}>
                <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  <Apple className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {t("catalog.form.sectionNutritionFormat")}
                    <FamilyTag family="XS" show={isMixed} />
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.nutriFormatType")}
                    </span>
                    <select
                      value={form.labelFormatTypeControl}
                      onChange={(ev) =>
                        setForm({ ...form, labelFormatTypeControl: ev.target.value })
                      }
                      className={INPUT_CLASS}
                    >
                      <option value="0">{t("catalog.form.nutriFormatNormal")}</option>
                      <option value="1">{t("catalog.form.nutriFormat0Short")}</option>
                      <option value="2">{t("catalog.form.nutriFormat0Long")}</option>
                      <option value="3">{t("catalog.form.nutriFormat90Short")}</option>
                      <option value="4">{t("catalog.form.nutriFormat90Long")}</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("catalog.form.nutriFormatId")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={103}
                      value={form.nutritionalLabelFormatId}
                      onChange={(ev) =>
                        setForm({ ...form, nutritionalLabelFormatId: ev.target.value })
                      }
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                </div>
              </section>
            )}

            <section className={CARD_CLASS}>
              <div className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {t("catalog.form.sectionNutritionText")}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.nutriData")}
                  </span>
                  <textarea
                    value={form.textArea4}
                    onChange={(ev) => setForm({ ...form, textArea4: ev.target.value })}
                    className={`${TEXTAREA_CLASS} min-h-[96px]`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.nutriServingSize")}
                  </span>
                  <input
                    type="text"
                    value={form.textArea5}
                    onChange={(ev) => setForm({ ...form, textArea5: ev.target.value })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("catalog.form.nutriServingsPer")}
                  </span>
                  <input
                    type="text"
                    value={form.textArea6}
                    onChange={(ev) => setForm({ ...form, textArea6: ev.target.value })}
                    className={INPUT_CLASS}
                  />
                </label>
              </div>
            </section>
          </div>
        )}
      </form>
    </Dialog>
  );
}
