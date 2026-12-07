# Plan de Implementación y Convivencia XS + XTi en OpenScale

> **Objetivo:** Llevar el soporte de básculas **Avery Berkel XTi / XTRA (`TCP 3002`)** a paridad operativa con **XS / M-Series (`TCP 3001 + 28822`)**, permitiendo que **ambas familias convivan en la misma tienda/sucursal** sin romper ninguna funcionalidad existente de XS y respetando las diferencias reales de protocolo, configuraciones y formatos.
>
> **Referencias:**
> - Protocolo binario XTi: [protocolo-xti-xtra.md](file:///home/abarron/Proyectos/OpenScale/docs/protocolo-xti-xtra.md)
> - Catálogo completo de configuraciones y tablas XTi: [Configuraciones-Basculas-xti-xtra.md](file:///home/abarron/Proyectos/OpenScale/docs/Configuraciones-Basculas-xti-xtra.md)
> - Configuraciones XS (referencia comparativa): [Configuraciones-Basculas-xs-mseries.md](file:///home/abarron/Proyectos/OpenScale/docs/Configuraciones-Basculas-xs-mseries.md)

---

## 1. Matriz de Convivencia: Qué se Comparte vs. Qué se Separa por Familia

La regla de oro de diseño en OpenScale es: **un solo catálogo de negocio (productos, precios, departamentos, impuestos, operadores, ventas) y perfiles/formatos segregados por `ScaleFamily` donde el hardware es irreconciliable**.

| Módulo / Entidad | Estrategia de Convivencia | XS (`avery_berkel_xs`) | XTi (`avery_berkel_xti`) | Cómo se resuelve la diferencia |
|---|---|---|---|---|
| **Productos (`plus`)** | **Compartido (1 catálogo único)** | `DID 0..99`, `PLU` ≤13 dígitos, `CID` (tara por tabla), `GPTA1..6`, CP1252 | `DID 1..999999`, `PLU` ≤14 dígitos, `CTV` (tara directa en gramos), `GPTA1..12` + `DBT`, UTF-8 | El driver/sync traduce automáticamente según `DriverCapabilities`: si falta `tare_grams` en XTi lo resuelve desde `tares[tare_id]`; en tiendas mixtas se advierte si `DID=0` o `PLU > 13` dígitos. |
| **Precios por sucursal** | **Compartido** | `CHANGE_PRICE` (`CMD=5`, 28 B) | `PLU:READONE` + patch `P1`/`P2FS` + `PLU:WRITE` | Ya unificado en `ScaleDriver::change_price`. |
| **Departamentos (`DEPT`)** | **Compartido** | `DID 0..99`, solo nombre | `DID 1..999999`, nombre + `MEID` (icono) | Mismo catálogo `departments`; XTi omite `DID=0` y envía `MEID` opcional. |
| **Taras (`tares`)** | **Compartido** | `CONT` (`CID 1..39`) referenciado desde `PLU.CID` | `CONT` (`CID 1..39`) + `PLU.CTV` directo | Se sincroniza `CONT:WRITE` en XTi y además se resuelve `CTV` al enviar PLUs. |
| **Impuestos (`tax_rates`)** | **Compartido** | `TAX` (`TXID 1..9`) | `TAX` (`TXID 1..9`, `DESC`, `TR`) | Mismo catálogo `tax_rates`; conversión de precisión en codec XTi. |
| **Textos (`stored_texts`)** | **Compartido con categoría** | `table` (`0..3`) + `text_id` | `MSGN` (`STTID 1..9999`) + `MSG` (`STRID 1..999999`) | Agregar `category_id` (`sttid`, default `1`) en `stored_texts` para mapear a `STTID`. |
| **Operadores (`operators`)** | **Compartido con mapeo de rol** | `OPID 1..99`, `security_level` (`0..3`), `training_mode`, `logged_on` | `OPID 1..99`, `ORID` (`ORL`: `1=Std`, `2=Manager`, `3=Admin`), `OS`, `OTM`, `OPIN` (≤8) | Agregar `xti_role_id` opcional en `branch_operators` (fallback automático: `level 0→1`, `1→2`, `2..3→3`). |
| **Códigos de barras (`barcode_formats`)** | **Segregado por `family`** | Struct binario fijo (`BID 1..32`) | Expresión plantilla `BFD` (`02%%+.PLU_EAN...%%`), `BT`, `BPD` (`BID 1..32`) | Migración: agregar `family` (`UNIQUE(store_id, family, bid)`). El editor detecta la familia y muestra editor XS o editor de plantillas `BFD` XTi (con presets oficiales de MXBusiness). |
| **Formatos de etiqueta (`label_formats`)** | **Segregado por `family`** | Binario propietario (`raw_binary`), fuentes fijas | XML `<SCALE_LABEL>` (`.awx`) en `CLOB`/`CLOBFILE`, fuentes TrueType (`DejaVu Sans`) | Migración: agregar `family` + `raw_xml` (`UNIQUE(store_id, family, pfid)`). El diseñador guarda/exporta en el formato nativo de la familia seleccionada. |
| **Teclados (`keyboard_designs`)** | **Segregado por `family`** | Teclas físicas de membrana (`CMD 10` key slots) | Menú táctil XML `<menu>` (`.kbd`) vía `DKYB:WRITE` (`KID`, `CLOB`, `CLOBFILE`) | Filtrar por `family` en `KeyboardDesignerView` y `SendKeyboardDialog`; impedir envío cruzado XS↔XTi. |
| **Configuración de Báscula (`scale_config_profiles`)** | **Segregado por `family` *(ya existe columna `family`!)*** | `banks_748_json` (TCP `28822`) + `machine_params_json` (80 B) + `network_params_json` (`SYS`) | `machine_params_json` (`MACH`, 76–79 campos) + `network_params_json` (`SYS`, 107–114 claves `XM.*`) + `printer_params_json` (`LPC`/`PTR`) | Reutilizar `scale_config_profiles` (`UNIQUE(store_id, scope, target_id, family)`), agregando `printer_params_json` opcional y respetando schema `5.1` vs `5.3+` (`MODES`). |
| **Ventas y Totales (`sales_snapshots`)** | **Compartido** | `GTOT`, `DTOT`, `LGTOT`, `OTOT`, `MCTOT`, `PLUTOT` | `GTOT`, `DTOT`, `LGTOT`, `OTOT`/`OTOTSALES`, `MCTOT`, `PLUTOT` (+ `TRN`/`TRNLN` opcional) | Mismos modelos de dominio (`GrandTotals`, `DeptTotals`, `PluTotals`, etc.) en `ScaleDriver`. |
| **Consola de Servicio / Tiempo Real** | **Condicional por `DriverCapabilities`** | `XsServicePort` (`28822`): peso en vivo, espejo LCD, teclas remotas, bancos `#748` | Sin `28822`: usa `DT` (reloj), `REB` (reinicio), `ASSET` (inventario), `DIAG` (diagnóstico), `NETSTAT` sobre TCP `3002` | La UI lee `capabilities.supports_service_port` para mostrar consola XS (`28822`) o panel de mantenimiento XTi (`3002`). |

---

## 2. Fases de Implementación

### Fase 1 — Núcleo de Protocolo y Configuraciones en `openscale-driver-xti`
*Objetivo: Poder leer, escribir y auditar toda la configuración y control de una báscula XTi desde Rust.*

1. **Reloj y Control (`crates/openscale-driver-xti/src/control.rs`):**
   - Implementar `ScaleDriver::get_datetime()` (`DT:READONE`) y `set_datetime()` (`DT:WRITE` con formato `yyyy-MM-dd'T'HH:mm:ss.SSSZ`, `TSRC`, `TZOFF`).
   - Implementar `reboot(reboot_type: u8)` (`REB:WRITE`), `read_asset_info()` (`ASSET:READONE` → `CLOB`), `read_diagnostics()` (`DIAG:READONE`).
2. **Configuración de Máquina (`crates/openscale-driver-xti/src/machine_params.rs`):**
   - Struct/DTO tipado `XtiMachineParams` (con `BTreeMap<String, String>` de respaldo para campos desconocidos/nuevos en firmwares futuros, preservando los campos no editados en `READ → patch → WRITE`).
   - Métodos `read_machine_params()` (`MACH:READ` / `MACH:READONE`) y `write_machine_params()` (`MACH:WRITE`), filtrando automáticamente los 6 campos `RO` y respetando la diferencia `5.1` (`PTM`/`MLM`/`POSM`/`CKMD` en `MACH`) vs. `5.3+` (`MOID` + tabla `MODES`).
3. **Parámetros Globales/Red (`crates/openscale-driver-xti/src/network_params.rs`):**
   - `XtiNetworkParams` sobre `SYS:READ` / `SYS:READONE` / `SYS:WRITE` (`XM.GENERAL.*`, `XM.NETWORK.*`, `XM.REGIONAL.*`), excluyendo `DB.SCHEMA.VERSION` (`RO`) al escribir.
4. **Impresoras Locales (`crates/openscale-driver-xti/src/printer_params.rs`):**
   - `read_local_printers()` / `write_local_printer()` (`LPC:READ`, `LPC:WRITE`) y `read_printers()` (`PTR:READ`).
5. **Pruebas:**
   - Tests unitarios y mock TCP en `crates/openscale-driver-xti` cubriendo `DT`, `REB`, `ASSET`, `MACH`, `SYS`, `LPC`.
   - Tests `#[ignore]` en `crates/openscale-driver-xti/tests/hardware_xti.rs` para validar en vivo contra la XTi200 (`192.168.9.115:3002`) solo en modo lectura primero (`DT:READONE`, `MACH:READ`, `SYS:READ`, `LPC:READ`, `ASSET:READONE`).

---

### Fase 2 — Tablas Maestras, Operadores, Etiquetas, Códigos de Barras y Ventas en `openscale-driver-xti`
*Objetivo: Paridad completa del trait `ScaleDriver` para que `SyncEngine`, `ImportEngine` y `SalesReports` funcionen igual en XS y XTi.*

1. **Tablas Maestras (`crates/openscale-driver-xti/src/master_tables.rs`):**
   - `DEPT`: `read_department`, `list_departments`, `upsert_department`.
   - `CONT`: `read_tare`, `list_tares`, `upsert_tare`.
   - `TAX`: `read_tax_rate`, `list_tax_rates`, `upsert_tax_rate`.
   - `MSG` / `MSGN`: `read_stored_text`, `list_stored_texts`, `upsert_stored_text`.
   - `BCODE`: `read_barcode_format`, `list_barcode_formats`, `upsert_barcode_format` (guardando `{ bt, bpd, bfd }` en `definition_json`), y `set_default_barcode_format` (actualizando `MACH.BIDLD`).
   - `LFMT`: `read_label_format`, `list_label_formats`, `upsert_label_format` (`PFID`, `FT2`, `GAP`, `CLOB`, `CLOBFILE`).
   - `MEDIA`: `read_media_asset` (`MEDIA:READONE` con campo `BLOB`).
2. **Operadores (`crates/openscale-driver-xti/src/operators.rs`):**
   - `OPR`: `read_operator`, `list_operators`, `upsert_operator` (mapeando `ORID`, `OS`, `OTM`, `OPIN`).
   - Soporte auxiliar para leer `ORL` (`ORL:READ`) para mostrar los roles reales de la báscula.
3. **Ventas y Totales (`crates/openscale-driver-xti/src/sales.rs`):**
   - Implementar `read_grand_totals` (`GTOT:READ`), `list_dept_totals` (`DTOT:READ`), `read_group_totals` (`LGTOT:READ`), `read_operator_totals` (`OTOT:READ`), `read_mach_totals` (`MCTOT:READ`), `list_plu_totals` (`PLUTOT:READ`).
4. **Ajustes en `PLU` (`crates/openscale-driver-xti/src/codec.rs`):**
   - Verificar resolución automática de `CTV` (tara directa) cuando un PLU del catálogo compartido solo tiene `tare_id` (y validar `DID >= 1` con error claro si alguien intenta sincronizar `DID = 0` a XTi).

---

### Fase 3 — Migración de Base de Datos y Dominio para Convivencia Limpia
*Objetivo: Permitir coexistencia de formatos XS y XTi en la misma base SQLite sin colisiones ni migraciones destructivas.*

1. **Nueva migración SQLite (`0012_xti_coexistence.sql`):**
   - `scale_config_profiles`: agregar `printer_params_json TEXT` (para `LPC`/`PTR` de XTi; ya tiene `family` en su llave única).
   - `barcode_formats`: agregar `family TEXT NOT NULL DEFAULT 'avery_berkel_xs'` y actualizar unicidad a `UNIQUE(store_id, family, bid)`.
   - `label_formats`: agregar `family TEXT NOT NULL DEFAULT 'avery_berkel_xs'` y `raw_xml TEXT`, actualizar unicidad a `UNIQUE(store_id, family, pfid)`.
   - `stored_texts`: agregar `category_id INTEGER NOT NULL DEFAULT 1` (`STTID`).
   - `branch_operators`: agregar `xti_role_id INTEGER` (nullable; fallback determinístico desde `security_level`).
   - `scales`: agregar `protocol_version TEXT` (ej. `"5.1.0.0"` vs `"5.3.0.0"`) para que el driver y la UI sepan si la báscula usa `MACH` clásico (`5.1`) o `MODES` (`5.3+`).
2. **Validación previa a sincronización (`SyncEngine`):**
   - Antes de empujar PLUs a una báscula XTi:
     - Verificar `DID >= 1` (reportar advertencia/skip controlado para `DID = 0`).
     - Resolver `tare_grams` desde `tares` si `tare_grams` es `None` y `tare_id` es `Some`.
   - Al empujar `barcode_formats`, `label_formats` o `keyboard_designs`: filtrar estrictamente por `scale.family`.

---

### Fase 4 — Comandos Tauri y Despacho Unificado (`apps/desktop/src-tauri`)
*Objetivo: Exponer lectura/escritura de configuraciones XTi sin duplicar lógica innecesaria.*

1. Agregar comandos Tauri dedicados para XTi (paralelos a los `xs_*` existentes):
   - `xti_read_machine_params`, `xti_write_machine_params`
   - `xti_read_network_params`, `xti_write_network_params`
   - `xti_read_printer_params`, `xti_write_printer_params`
   - `xti_read_asset_info`, `xti_reboot_scale`
2. Asegurar que los comandos genéricos ya existentes (`sync_scale`, `import_from_scale`, `list_scale_operators`, `push_operator`, `pull_sales_totals`, `sync_datetime`, `deploy_keyboard`) funcionen transparentemente para XTi en cuanto la Fase 2 complete el trait `ScaleDriver`.

---

### Fase 5 — Interfaz de Escritorio Adaptativa por Familia (`apps/desktop/src`)
*Objetivo: El usuario ve siempre controles coherentes con la familia de cada báscula (XS o XTi) y puede gestionar perfiles separados en una misma sucursal.*

1. **Configuración Global (`ScaleSettingsView.tsx`):**
   - Selector de familia (`XS / M-Series` vs. `XTi / XTRA`) en la cabecera de perfiles globales/sucursal (aprovechando que `scale_config_profiles` ya guarda por `family`).
   - Para **XS**: mantiene `ScaleBanksEditor` (#748), `ScaleMachineDefaultsEditor` y `ScaleNetworkDefaultsEditor` tal cual.
   - Para **XTi**: nuevos componentes `XtiMachineDefaultsEditor.tsx` (`MACH` agrupado por categorías MXBusiness), `XtiNetworkDefaultsEditor.tsx` (`SYS` `XM.*`) y `XtiPrinterConfigEditor.tsx` (`LPC`).
2. **Configuración Individual y Auditoría (`ScaleIndividualConfigDialog.tsx`, `ScaleAuditDialog.tsx`):**
   - Despachar según `scale.family`:
     - En **XS**: lee/compara `#748` + `MACH` (80 B) + `SYS`.
     - En **XTi**: lee/compara `MACH` + `SYS` (`XM.*`) + `LPC` sobre TCP `3002`, resaltando diferencias contra el perfil global XTi de la sucursal.
3. **Editores de Formatos (`BarcodeEditorView.tsx`, `LabelDesignerView.tsx`, `KeyboardDesignerView.tsx`):**
   - Selector de familia (`XS` / `XTi`) con badge visible en cada formato.
   - En `BarcodeEditorView` modo XTi: editor de plantillas `BFD` + selector `BT`/`BPD` + biblioteca de presets estándar de MXBusiness.
   - En `LabelDesignerView` modo XTi: importación/exportación de `.awx` (`<SCALE_LABEL>`) y envío vía `LFMT:WRITE`.
   - En `KeyboardDesignerView` / `SendKeyboardDialog`: filtro por familia para no mezclar teclados físicos XS con menús táctiles XML XTi.
4. **Consola de Servicio (`ServiceConsoleView.tsx`):**
   - Para XTi: ocultar controles exclusivos de `XsServicePort` (espejo LCD / teclas remotas) y mostrar panel de mantenimiento XTi (Banner XML, `ASSET`, `DT` reloj, `REB` reinicio remoto, `DIAG`, `NETSTAT`).

---

## 3. Orden Recomendado de Ejecución y Validación en Vivo

1. **Fase 1 (Lectura en vivo primero):** Implementar `MACH`, `SYS`, `LPC`, `DT`, `ASSET`, `REB` en `openscale-driver-xti` y validar lectura contra tu XTi200 real (`192.168.9.115:3002`) para confirmar los nombres exactos de campos devueltos por firmware `5.1.4.270`.
2. **Fase 2 (Tablas maestras + Operadores + Ventas):** Completar `ScaleDriver` en `openscale-driver-xti` con tests mock + lectura en vivo.
3. **Fase 3 (Migración `0012` + `SyncEngine`):** Habilitar convivencia de `barcode_formats`, `label_formats`, `stored_texts` y `operators` por familia sin tocar datos XS existentes.
4. **Fases 4 y 5 (Tauri + UI):** Conectar los editores de configuración, auditoría y formatos XTi en la app de escritorio.
