export const DEFAULT_STORE_ID = "01900000-0000-7000-8000-000000000001";

export type ScaleFamily = "avery_berkel_xs" | "avery_berkel_xti";

export type CatalogFleetMode = "xs_only" | "xti_only" | "mixed";

export type FleetModeSource = "scales" | "initial_setting" | "default";

export interface FleetModeSummary {
  mode: CatalogFleetMode;
  source: FleetModeSource;
  xs_count: number;
  xti_count: number;
  has_xti_51: boolean;
  needs_initial_mode_setup: boolean;
  initial_fleet_mode: CatalogFleetMode | null;
}

export type MigrationDirection = "xs_to_mixed" | "xti_to_mixed" | "mixed_audit";
export type MigrationSeverity = "blocking" | "adaptable" | "info";

export interface MigrationIssue {
  severity: MigrationSeverity;
  category: string;
  plu_key: PluKey | null;
  description: string;
  current_value: string;
  suggested_action: string;
  suggested_target_key?: PluKey | null;
}

export interface ProposedTareCreation {
  cid: number;
  weight_grams: number;
  name: string;
  affected_plu_count: number;
}

export interface MigrationDiagnosticReport {
  direction: MigrationDirection;
  total_plus: number;
  blocking_count: number;
  adaptable_count: number;
  info_count: number;
  issues: MigrationIssue[];
  proposed_tares: ProposedTareCreation[];
  missing_xs_pfids: number[];
  missing_xti_pfids: number[];
  missing_xs_bids: number[];
  missing_xti_bids: number[];
}

export interface PluKeyRemap {
  from: PluKey;
  to: PluKey;
}

export interface PluEanUpdate {
  key: PluKey;
  new_ean: string | null;
}

export interface CatalogMigrationApplyRequest {
  key_remaps: PluKeyRemap[];
  ean_updates: PluEanUpdate[];
  create_tares: ProposedTareCreation[];
  normalize_dpc_4_to_3: boolean;
  clamp_xs_pfid_over_99: boolean;
  clamp_xs_group_over_99: boolean;
  clamp_xs_nwv_over_9999: boolean;
}

export interface CatalogMigrationApplyResult {
  backup_id: string | null;
  remapped_keys: number;
  updated_branch_plus: number;
  updated_branch_prices: number;
  stale_scale_copies: number;
  updated_keyboards: number;
  created_tares: number;
  updated_plus: number;
  warnings: string[];
}

export type ScaleStatus = "unknown" | "online" | "offline" | "syncing" | "error";

export type ProductType =
  | "by_weight"
  | "by_count"
  | "negative_by_count"
  | "fixed_weight"
  | "fixed_price"
  | "manual_weight"
  | "by_volume";

export type TareMode = "table_reference" | "direct_grams";

export type Role = "viewer" | "operator" | "admin" | "technician";

export interface PluKey {
  did: number;
  plu: number;
}

export interface SyncMetadata {
  store_id: string;
  sync_version: number;
  updated_at: string;
  deleted_at: string | null;
}

export type BranchCatalogMode = "all" | "selected";

export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  notes: string | null;
  catalog_mode: BranchCatalogMode;
  meta: SyncMetadata;
}

export interface BranchOperator {
  id: string;
  branch_id: string;
  operator_id: number;
  payroll_number: string;
  name: string;
  pin: string;
  security_level: number;
  training_mode: boolean;
  logged_on: boolean;
  key_keyboard_type?: number | null;
  key_position?: number | null;
  xti_role_id?: number | null;
  meta: SyncMetadata;
}

export interface BranchPluPrice {
  branch_id: string;
  key: PluKey;
  price_1: number;
  price_2: number;
  price_3: number;
  updated_at: string;
}

export interface ScalePluSyncState {
  scale_id: string;
  key: PluKey;
  delta_hash: string;
  synced_price_1: number | null;
  synced_price_2: number | null;
  synced_price_3: number | null;
  synced_at: string;
}

export interface OperatorImportResult {
  scale_id: string;
  branch_id: string;
  total_read: number;
  imported: number;
  skipped_default: number;
}

export interface OperatorScaleSyncResult {
  scale_id: string;
  scale_name: string;
  updated: number;
  failed: number;
  keys_updated?: number;
  keys_failed?: number;
  error: string | null;
  aborted_offline?: boolean;
}

export interface OperatorSyncReport {
  branch_id: string;
  scale_results: OperatorScaleSyncResult[];
}

export interface Scale {
  id: string;
  branch_id?: string | null;
  department_id?: string | null;
  group_id: string | null;
  name: string;
  family: ScaleFamily;
  ip_address: string;
  data_port: number;
  service_port: number | null;
  serial_number: string | null;
  model: string | null;
  firmware_version: string | null;
  protocol_version?: string | null;
  mac_address: string | null;
  status: ScaleStatus;
  last_seen_at: string | null;
  meta: SyncMetadata;
}

export interface DiscoveredScale {
  family: ScaleFamily;
  ip_address: string;
  data_port: number;
  service_port: number | null;
  model: string | null;
  serial_number: string | null;
  mac_address: string | null;
  firmware_version: string | null;
}

export type ScaleIdentityStatus =
  | { kind: "new_scale" }
  | { kind: "matched"; scale_id: string; scale_name: string }
  | {
      kind: "ip_changed";
      scale_id: string;
      scale_name: string;
      previous_ip: string;
      new_ip: string;
      serial_number: string | null;
      mac_address: string | null;
    }
  | {
      kind: "ip_taken_by_other_scale";
      existing_scale_id: string;
      existing_scale_name: string;
      expected_serial: string | null;
      actual_serial: string | null;
      ip_address: string;
      other_registered_scale_id: string | null;
      other_registered_scale_name: string | null;
    };

export interface DiscoveredScaleMatch {
  discovered: DiscoveredScale;
  identity: ScaleIdentityStatus;
}

export interface DriverCapabilities {
  supports_fast_price_change: boolean;
  supports_service_port: boolean;
  supports_live_weight: boolean;
  supports_lcd_mirror: boolean;
  supports_remote_keys: boolean;
  supports_sql_filter: boolean;
  did_range: { min: number; max: number };
  plu_max_digits: number;
  text_areas_count: number;
  tare_mode: TareMode;
}

export interface PluExtended {
  // Principal (Main)
  info_voucher_id: number;

  // Código de barras (Barcoding)
  barcode_enabled: boolean;
  sales_only: boolean;

  // Medio (Media)
  logo_media_id: number;
  logo_enabled: boolean;
  logo_type: number;
  logo_promo_mode: number;

  // Fijación de precio (Pricing)
  price_base: number;
  item_count: number;
  open_plu: boolean;
  cost_price: number;
  margin_basis_points: number;

  // Trazabilidad (Traceability)
  traceable: boolean;
  trace_linked: boolean;
  trace_scheme_id: number;
  trace_mode: number;
  gtin: string | null;

  // Cantidad (Weighing)
  nominal_weight: number;
  nominal_weight_id: number;
  nominal_volume: number;
  proportional_tare: number;
  container_tare_type: number;
  forced_tare: number;
  override_sales_mode: number;

  // Fechas extra (XTi)
  date_offset_3: number;
  date_print_control_3: number;

  // Texto de etiquetas (Label Text)
  message_id_1: number;
  message_id_2: number;
  extra_message_ids: number[];
  message_category_ids: number[];

  // Nutrición (Nutrition)
  label_format_type_control: number;
  nutritional_label_format_id: number;

  // Promociones (Promotions)
  promo_enabled: boolean;
  promo_type: number;
  promo_discount_type: number;
  promo_discount_percent: number;
  promo_discount_amount: number;
  promo_break_price_1: number;
  promo_break_price_2: number;
  promo_weight_break_1: number;
  promo_weight_break_2: number;
  promo_item_break_1: number;
  promo_item_break_2: number;
  promo_items_free: number;
  promo_weight_free: number;
  promo_voucher_id: number;
  promo_voucher_amount: number;
  promo_time_period_id: number;
  promo_message_id: number;
  promo_print_message: number;
  promo_item_qty_limit: number;
  promo_weight_qty_limit: number;
  promo_tx_limit: number;
}

export interface Plu {
  id: string;
  key: PluKey;
  description: string;
  button_text: string | null;
  price_1: number;
  price_2: number;
  price_3: number;
  product_type: ProductType;
  ean: string | null;
  sku: string | null;
  group_id: number;
  barcode_format_id: number;
  label_format_id: number;
  tare_id: number | null;
  tare_grams: number | null;
  date_offset_1: number;
  date_print_control_1: number;
  date_offset_2: number;
  date_print_control_2: number;
  tax_rate_id_1: number;
  tax_rate_id_2: number;
  text_areas: string[];
  extended?: PluExtended;
  delta_hash: string;
  meta: SyncMetadata;
}

export interface LiveWeight {
  gross_grams: number;
  tare_grams: number;
  net_grams: number;
  is_stable: boolean;
  is_zero: boolean;
  captured_at: string;
}

export type ScaleEvent =
  | {
      type: "connection_changed";
      scale_id: string;
      state: "disconnected" | "connecting" | "connected" | "reconnecting" | "error";
      message?: string | null;
    }
  | {
      type: "live_weight_updated";
      scale_id: string;
      weight: LiveWeight;
    }
  | {
      type: "identity_conflict";
      scale_id: string;
      ip_address: string;
      expected_serial: string;
      actual_serial: string;
    }
  | {
      type: "sync_retried";
      scale_id: string;
      sent: number;
      failed: number;
    };

export interface ScaleHealthCheckResult {
  scale_id: string;
  previous_status: ScaleStatus;
  status: ScaleStatus;
  last_seen_at: string | null;
  checked_at: string;
  error: string | null;
  detected_serial?: string | null;
  identity_conflict?: string | null;
}

export type SyncMode = "delta" | "full";

export type SyncErrorKind = "network" | "protocol" | "other";

export interface SyncItemFailure {
  entity_type: string;
  entity_key: string;
  action: string;
  error: string;
  error_kind: SyncErrorKind;
  retryable: boolean;
}

export interface SyncReport {
  scale_id: string;
  mode: SyncMode;
  total_catalog_plus: number;
  sent_plus: number;
  skipped_unchanged: number;
  failed_plus: number;
  deleted_plus?: number;
  sent_departments?: number;
  deleted_departments?: number;
  job_id?: string | null;
  aborted_offline?: boolean;
  failures?: SyncItemFailure[];
  /** PLUs left out because the scale's family does not accept their department number. */
  excluded_plus?: number;
  warnings?: string[];
}

export interface SyncJobRecord {
  id: string;
  store_id: string;
  mode: string;
  status: string;
  total_items: number;
  processed_items: number;
  failed_items: number;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface SyncJobItemRecord {
  id: string;
  job_id: string;
  scale_id: string;
  entity_type: string;
  entity_key: string;
  action: string;
  status: string;
  error_message: string | null;
  error_kind: string | null;
  retryable: boolean;
  retry_count: number;
  updated_at: string;
}

export interface DeltaSyncPreview {
  scale_id: string;
  new_plus: Plu[];
  modified_plus: Plu[];
  deleted_keys: PluKey[];
  unchanged_count: number;
  /** Departments whose PLUs are not sent because the scale's family does not accept them. */
  excluded_departments?: ExcludedDepartment[];
  /** PLUs not counted above because a department move is still pending on the scale. */
  moving_plus?: number;
}

export interface ExcludedDepartment {
  did: number;
  plus: number;
  /** The user chose to leave it out. */
  acknowledged: boolean;
}

export interface PriceChangeItem {
  key: PluKey;
  price_1: number;
  price_2?: number | null;
  price_3?: number | null;
}

export interface PriceChangeScaleResult {
  scale_id: string;
  updated: number;
  failed: number;
  error: string | null;
  aborted_offline?: boolean;
  failures?: SyncItemFailure[];
  warnings?: string[];
}

export interface PriceChangeReport {
  updated_catalog: number;
  scale_results: PriceChangeScaleResult[];
}

export interface BulkPriceAdjustment {
  mode: "percent" | "fixed_cents";
  value: number;
}

export interface Department {
  id: string;
  did: number;
  name: string;
  media_id?: string | null;
  meta: SyncMetadata;
}

export interface DepartmentScaleRef {
  id: string;
  name: string;
  ip_address: string;
}

export interface DepartmentDependencies {
  did: number;
  plu_count: number;
  keyboard_key_count: number;
  assigned_scales: DepartmentScaleRef[];
  config_profile_count: number;
  has_exclusions: boolean;
}

export interface DepartmentDeleteResult {
  did: number;
  unassigned_scales: number;
  deleted_profiles: number;
}

export interface DepartmentScaleSyncResult {
  scale_id: string;
  scale_name: string;
  sent: number;
  deleted: number;
  skipped_out_of_range: number[];
  failed: number;
  warnings: string[];
  error: string | null;
}

export interface DepartmentSyncReport {
  total_departments: number;
  scale_results: DepartmentScaleSyncResult[];
}

export interface ScaleMediaAssetDto {
  media_id: number;
  name: string;
  mime_type: string;
  data_base64: string | null;
}

export interface Tare {
  id: string;
  cid: number;
  name: string;
  weight_grams: number;
  meta: SyncMetadata;
}

export interface TaxRate {
  id: string;
  tax_id: number;
  name: string;
  rate_basis_points: number;
  meta: SyncMetadata;
}

export interface StoredText {
  id: string;
  category_id?: number;
  text_id: number;
  title: string;
  content: string;
  meta: SyncMetadata;
}

export interface BarcodeFormat {
  id: string;
  family?: ScaleFamily;
  bid: number;
  name: string;
  definition_json: string;
  meta: SyncMetadata;
}

export interface BarcodeScaleDeployResult {
  scale_id: string;
  scale_name: string;
  format_written: boolean;
  default_bid_updated: boolean;
  error: string | null;
}

export interface BarcodeDeployReport {
  bid: number;
  total_scales: number;
  succeeded: number;
  failed: number;
  results: BarcodeScaleDeployResult[];
}

export interface LabelFormat {
  id: string;
  family?: ScaleFamily;
  pfid: number;
  name: string;
  width_tenths_mm: number;
  height_tenths_mm: number;
  definition_json: string;
  raw_binary: number[] | null;
  raw_xml?: string | null;
  meta: SyncMetadata;
}

export type ImportCategory =
  | "plu"
  | "department"
  | "tare"
  | "tax_rate"
  | "stored_text"
  | "barcode_format"
  | "label_format";

export interface ImportSelection {
  plus: boolean;
  departments: boolean;
  tares: boolean;
  tax_rates: boolean;
  stored_texts: boolean;
  barcode_formats: boolean;
  label_formats: boolean;
}

export interface ImportCategoryCounts {
  plus: number;
  departments: number;
  tares: number;
  tax_rates: number;
  stored_texts: number;
  barcode_formats: number;
  label_formats: number;
}

export interface FieldDiff {
  field: string;
  local_value: string;
  remote_value: string;
}

export interface ImportConflict {
  category: ImportCategory;
  key: string;
  label: string;
  diffs: FieldDiff[];
}

export interface ScaleImportPreview {
  scale_id: string;
  new_plus: Plu[];
  new_departments: Department[];
  new_tares: Tare[];
  new_tax_rates: TaxRate[];
  new_stored_texts: StoredText[];
  new_barcode_formats: BarcodeFormat[];
  new_label_formats: LabelFormat[];
  conflict_plus: Plu[];
  conflict_departments: Department[];
  conflict_tares: Tare[];
  conflict_tax_rates: TaxRate[];
  conflict_stored_texts: StoredText[];
  conflict_barcode_formats: BarcodeFormat[];
  conflict_label_formats: LabelFormat[];
  conflicts: ImportConflict[];
  unchanged_counts: ImportCategoryCounts;
  unsupported_categories: ImportCategory[];
  /** Departments used by `new_plus` that are in no table, with a placeholder name. */
  missing_departments: Department[];
}

export interface ScaleImportApplyRequest {
  scale_id: string;
  plus: Plu[];
  departments: Department[];
  tares: Tare[];
  tax_rates: TaxRate[];
  stored_texts: StoredText[];
  barcode_formats: BarcodeFormat[];
  label_formats: LabelFormat[];
  kept_local_conflicts: number;
  skipped_unchanged: number;
}

export interface ScaleImportResult {
  scale_id: string;
  imported_plus: number;
  imported_departments: number;
  imported_tares: number;
  imported_tax_rates: number;
  imported_stored_texts: number;
  imported_barcode_formats: number;
  imported_label_formats: number;
  total_imported: number;
  kept_local_conflicts: number;
  skipped_unchanged: number;
}

export interface PluAuditSummary {
  key: PluKey;
  description: string;
  price_1: number;
}

export interface PluAuditDiff {
  key: PluKey;
  description: string;
  expected_price_1: number;
  actual_price_1: number;
  diffs: FieldDiff[];
}

export interface ScalePluAuditReport {
  scale_id: string;
  expected_total: number;
  actual_total: number;
  matching_count: number;
  modified_plus: PluAuditDiff[];
  extra_on_scale_plus: PluAuditSummary[];
  missing_on_scale_plus: PluAuditSummary[];
  /** PLU keys not compared because a department move is still pending on the scale. */
  moving_plus?: number;
}

export interface GrandTotals {
  period: number;
  counter_sales: number;
  prepack_sales: number;
  transactions: number;
  gross_total: number;
  last_cleared_at: string | null;
}

export interface DeptTotals {
  period: number;
  did: number;
  counter_sales: number;
  prepack_sales: number;
  transactions: number;
  last_cleared_at: string | null;
}

export interface PluTotals {
  period: number;
  key: PluKey;
  transactions: number;
  counter_sales: number;
  counter_quantity: number;
  counter_transactions: number;
  prepack_sales: number;
  prepack_quantity: number;
  last_cleared_at: string | null;
}

export interface ScaleSalesReport {
  scale_id: string;
  period: number;
  captured_at: string;
  grand_totals: GrandTotals | null;
  dept_totals: DeptTotals[];
  plu_totals: PluTotals[];
}

export interface SalesSnapshot {
  id: string;
  scale_id: string;
  period: number;
  captured_at: string;
  payload_json: string;
  meta: SyncMetadata;
}

export type InstallKind =
  | "fresh_install"
  | "legacy_upgrade"
  | "upgrade"
  | "reinstall_or_repair"
  | "downgrade";

export interface InstallHistoryEntry {
  from_version: string | null;
  to_version: string;
  kind: InstallKind;
  source: string;
  timestamp: string;
}

export interface InstallManifest {
  schema_version: number;
  product_name: string;
  identifier: string;
  installed_version: string;
  previous_version: string | null;
  last_install_kind: InstallKind;
  os: string;
  arch: string;
  install_path: string | null;
  installed_at: string;
  updated_at: string;
  history: InstallHistoryEntry[];
}

export interface InstallCheckResult {
  installed_version: string | null;
  candidate_version: string;
  kind: InstallKind;
  has_existing_database: boolean;
  data_dir: string;
  manifest_path: string;
  os: string;
  arch: string;
  manifest: InstallManifest | null;
}

export interface KeyboardKeyProgram {
  keyboard_id: number;
  keyboard_type: number;
  key_position: number;
  operation_id: number;
  xs_scale_code: number | null;
  reference1: number;
  reference2: number;
  active: boolean;
}

export interface KeyboardDeployPayload {
  design_id: string;
  design_name: string;
  menu_id: number;
  keyboard_type: number;
  keys: KeyboardKeyProgram[];
  xml: string;
}

export type KeyboardDeployMode = "branch" | "department" | "branch_department" | "individual";

export type KeyboardDeployTarget =
  | { mode: "branch"; branch_id: string }
  | { mode: "department"; department_id: string }
  | { mode: "branch_department"; branch_id: string; department_id: string }
  | { mode: "individual"; scale_ids: string[] };

export interface KeyboardScaleDeployResult {
  scale_id: string;
  scale_name: string;
  scale_family: ScaleFamily;
  keys_sent: number;
  keys_failed: number;
  success: boolean;
  error: string | null;
  aborted_offline: boolean;
}

export interface KeyboardDeployReport {
  design_id: string;
  design_name: string;
  target: KeyboardDeployTarget;
  total_scales: number;
  succeeded_scales: number;
  failed_scales: number;
  results: KeyboardScaleDeployResult[];
}

export interface KeyboardDesignRecord {
  id: string;
  family: ScaleFamily;
  branch_id: string | null;
  menu_id: number;
  name: string;
  capability_id: string;
  keyboard_type: number;
  definition_json: string;
  raw_xml: string | null;
  source_scale_id: string | null;
  meta: SyncMetadata;
}

export interface ScaleKeyboardSnapshot {
  family: ScaleFamily;
  menu_id: number;
  name: string;
  keyboard_type: number;
  keys: KeyboardKeyProgram[];
  raw_xml: string | null;
  clob_file: string | null;
}

// --- XTi / XTRA (`XtraDataPort` TCP 3002) DTOs ---

export interface XtiMachineParamsDto {
  fields: Record<string, string>;
}

export interface XtiNetworkParamsDto {
  fields: Record<string, string>;
}

export interface XtiLocalPrinterConfigDto {
  fields: Record<string, string>;
}

export interface XtiPrinterRecordDto {
  fields: Record<string, string>;
}

export interface XtiAssetInfoDto {
  raw_xml: string;
  fields: Record<string, string>;
}

export interface XtiDiagnosticsDto {
  fields: Record<string, string>;
}

export type XtiRebootType = "warm" | "cold" | "extended";

export interface XtiOperatorRoleDto {
  role_id: number;
  description: string;
}

// --- Service Port & Application Diagnostics DTOs ---

export interface ServiceWeightReading {
  raw: string;
  weight_display: string;
  status: string;
}

export interface LcdFrameDto {
  width: number;
  height: number;
  bitmap: number[];
  captured_at: string;
}

export interface LogFileEntryDto {
  name: string;
  channel: string;
  path: string;
  size_bytes: number;
  modified_at: string | null;
  is_current: boolean;
}

export interface LogInfoDto {
  log_dir: string;
  current_log_file: string;
  current_size_bytes: number;
  channels?: string[];
  files: LogFileEntryDto[];
}

export interface LogReadResultDto {
  file_name: string;
  file_path: string;
  total_lines: number;
  returned_lines: number;
  content: string;
}

// --- Native Backups & Restores ---

export type BackupKind = "database" | "scale";
export type BackupTrigger = "manual" | "auto" | "pre_restore";
export type BackupPayloadFormat = "sqlite" | "scale_snapshot_json";
export type DatabaseRestoreMode = "full_staged" | "selective_live";

export interface DatabaseBackupSelection {
  catalog: boolean;
  scales_and_branches: boolean;
  operators: boolean;
  settings_and_profiles: boolean;
  history_and_reports: boolean;
}

export interface ScaleBackupSelection {
  plus: boolean;
  departments: boolean;
  tares: boolean;
  tax_rates: boolean;
  stored_texts: boolean;
  barcode_formats: boolean;
  label_formats: boolean;
  operators: boolean;
  settings_748: boolean;
  machine_params: boolean;
  network_params: boolean;
  local_printers: boolean;
}

export interface BackupPolicy {
  auto_backup_enabled: boolean;
  interval_hours: number;
  max_auto_backups: number;
  max_pre_restore_backups: number;
  pre_restore_safety_backup: boolean;
  backup_on_startup_if_due: boolean;
  last_auto_backup_at: string | null;
  default_db_selection: DatabaseBackupSelection;
}

export interface DatabaseTableCounts {
  plus: number;
  departments: number;
  tares: number;
  tax_rates: number;
  stored_texts: number;
  barcode_formats: number;
  label_formats: number;
  scales: number;
  branches: number;
  operators: number;
  config_profiles: number;
  sales_snapshots: number;
  sync_jobs: number;
}

export interface ScaleSnapshotSummary {
  scale_id: string;
  scale_name: string;
  scale_ip: string;
  scale_family: ScaleFamily;
  scale_serial: string | null;
  plus: number;
  departments: number;
  tares: number;
  tax_rates: number;
  stored_texts: number;
  barcode_formats: number;
  label_formats: number;
  operators: number;
  has_settings_748: boolean;
  has_machine_params: boolean;
  has_network_params: boolean;
  local_printers: number;
  unsupported_sections: string[];
}

export interface BackupSummary {
  included_sections: string[];
  db_counts: DatabaseTableCounts | null;
  db_selection: DatabaseBackupSelection | null;
  scale: ScaleSnapshotSummary | null;
}

export interface BackupManifest {
  format_version: number;
  id: string;
  kind: BackupKind;
  trigger: BackupTrigger;
  created_at: string;
  app_version: string;
  schema_version: number | null;
  note: string | null;
  payload_format: BackupPayloadFormat;
  payload_size_bytes: number;
  payload_sha256: string;
  summary: BackupSummary;
}

export interface BackupEntry {
  manifest: BackupManifest;
  file_name: string;
  file_path: string;
  file_size_bytes: number;
}

export interface BackupVerificationResult {
  backup_id: string;
  valid: boolean;
  checksum_ok: boolean;
  payload_ok: boolean;
  schema_version: number | null;
  error: string | null;
}

export interface DatabaseRestoreResult {
  backup_id: string;
  mode: DatabaseRestoreMode;
  restored_sections: string[];
  restored_rows: number | null;
  pre_restore_backup_id: string | null;
  restart_required: boolean;
}

export interface ScaleRestoreSectionResult {
  section: string;
  attempted: number;
  succeeded: number;
  failed: number;
  skipped: boolean;
  error: string | null;
}

export interface ScaleRestoreResult {
  backup_id: string;
  target_scale_id: string;
  target_scale_name: string;
  pre_restore_backup_id: string | null;
  sections: ScaleRestoreSectionResult[];
  total_succeeded: number;
  total_failed: number;
}

export interface PruneBackupsResult {
  deleted_auto: number;
  deleted_pre_restore: number;
  deleted_files: string[];
}

export interface ScheduledBackupResult {
  executed: boolean;
  reason: string;
  backup: BackupEntry | null;
  pruned: PruneBackupsResult | null;
}

export interface BackupsDirInfo {
  path: string;
  pending_restore: boolean;
}

export interface ExportedBackupPayload {
  file_name: string;
  base64_data: string;
}

/** What to do when the number a department moves to is already taken in the catalog. */
export type OccupiedAction = "merge" | "replace";

export type PluCollisionAction =
  | { type: "keep_existing" }
  | { type: "replace_existing" }
  | { type: "renumber"; plu: number };

export interface DepartmentMove {
  from_did: number;
  to_did: number;
  if_occupied: OccupiedAction | null;
  collisions: { plu: number; action: PluCollisionAction }[];
}

export interface MovedPlu {
  key: PluKey;
  description: string;
  price_1: number;
}

export interface DepartmentMovePreview {
  from_did: number;
  from_name: string | null;
  to_did: number;
  to_name: string | null;
  occupied: boolean;
  existing_plus: number;
  moved_plus: number;
  removed_plus: MovedPlu[];
  collisions: { incoming: MovedPlu; existing: MovedPlu; action: PluCollisionAction | null }[];
  unreachable_families: ScaleFamily[];
}

export interface DepartmentMovePlan {
  fingerprint: string;
  ready: boolean;
  moves: DepartmentMovePreview[];
  scales: { scale_id: string; name: string; copies: number }[];
  affected_keyboards: number;
}

export interface DepartmentMoveResult {
  backup_id: string | null;
  moved_plus: number;
  removed_plus: number;
  updated_keyboards: number;
  stale_scale_copies: number;
}

export interface DepartmentContent {
  did: number;
  /** Empty when there are PLUs but no department with that number. */
  name: string;
  plus: number;
}

export type ReviewIssueKind = "out_of_range" | "different_content" | "unsupported_elsewhere";

export interface ReviewIssue {
  did: number;
  kind: ReviewIssueKind;
  catalog: DepartmentContent | null;
  scale: DepartmentContent | null;
  /** Families that do not accept the number. */
  families: ScaleFamily[];
  acknowledged: boolean;
  suggested_did: number | null;
}

export interface ScaleDepartmentReview {
  scale_id: string;
  /** The scale receives nothing until the review is applied. */
  pending: boolean;
  read_error: string | null;
  issues: ReviewIssue[];
  scale_departments: DepartmentContent[];
}

export interface ReviewDecisions {
  moves: DepartmentMove[];
  leave_out: number[];
  same: number[];
  scale_moves: { from_did: number; to_did: number }[];
  /** Departments of the scale replaced by the catalog's, after a backup. */
  overwrite: number[];
}

export interface ScaleReviewPlan {
  catalog: DepartmentMovePlan | null;
  clashes: DepartmentContent[];
  undecided: number[];
  ready: boolean;
}

export interface ScaleReviewApplyRequest {
  decisions: ReviewDecisions;
  fingerprint: string | null;
}

export interface ScaleReviewResult {
  moves: DepartmentMoveResult | null;
  scale_backup_id: string | null;
  imported_plus: number;
}

export interface ScaleMoveStatus {
  scale_id: string;
  /** Steps that run by themselves once the scale answers. */
  pending: number;
  /** Steps the scale refused, which need the user. */
  rejected: number;
  last_error: string | null;
}

export interface MoveDeliveryReport {
  scale_id: string;
  written_plus: number;
  deleted_plus: number;
  remaining: number;
  offline_reason: string | null;
  failures: SyncItemFailure[];
  warnings: string[];
}

export interface ScaleDepartmentNotice {
  scale_id: string;
  review_pending: boolean;
  excluded: ExcludedDepartment[];
  moving: ScaleMoveStatus | null;
}

/** A key that changed in an earlier department move. */
export interface MovedKey {
  from: PluKey;
  to: PluKey;
  /** The catalog has a PLU under the new key. */
  exists: boolean;
}
