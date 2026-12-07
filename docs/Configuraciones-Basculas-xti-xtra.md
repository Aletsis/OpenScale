# Configuración y Catálogos de Básculas XTi / XM / XTRA (`XtraDataPort` TCP `3002`)

> **Fuente verificada:** Extraído directamente de las definiciones oficiales de **MXBusiness 5.3.4.3419**:
> - Esquemas de capacidades: `XM Series_5.1.0.0.xml` *(validado contra báscula física XTi200 `5.1.4.270`)* y `XM Series_5.3.0.0.xml`.
> - Protocolo wire: `XMP5.1.0.0.DRI` (66 tablas) y `XMP5.3.0.0.DRI` (72+ tablas, 382 comandos).
> - Traducciones oficiales: `Language/Español.xml`.
> - Ver también: [protocolo-xti-xtra.md](file:///home/abarron/Proyectos/OpenScale/docs/protocolo-xti-xtra.md) para el formato binario de trama (`uint64 LE` + pares clave/valor UTF-8).

## Resumen Arquitectónico: Por qué XTi difiere de XS

1. **Un solo puerto y un solo protocolo (`TCP 3002`):** A diferencia de XS (que separa `MSeriesProtocol` en TCP `3001` y `XsServicePort` en TCP `28822`), en XTi **todas** las configuraciones, catálogos, teclados, etiquetas, operadores, reloj y ventas se envían con el mismo sobre `TABLE_ID` + `ACTION_ID` (`READ`, `READONE`, `WRITE`, `DELETEONE`, `DELETE`).
2. **Sin bancos `#748` (`SS`):** Las configuraciones metrológicas y operativas ya no se empaquetan en 4 bancos × 16 dígitos. Se dividen en:
   - **`MACH`** *(Machine)*: configuración individual por báscula (identidad, modos de impresión/venta, teclados asignados, mensajes de tienda, red local).
   - **`SYS`** *(Network Parameters)*: parámetros globales/de red con claves jerárquicas legibles (`XM.GENERAL.*`, `XM.NETWORK.*`, `XM.REGIONAL.*`), singleton sin llave primaria.
   - **`LPC` / `PTR`**: configuración de impresoras locales (detección de etiqueta, papel continuo vs. separado).
   - **`DT` / `REB` / `ASSET` / `DIAG`**: control de reloj, reinicio remoto e inventario.
3. **Formatos modernos basados en texto/XML:**
   - **`BCODE`** usa plantillas de expresiones (`BFD`) en vez de structs binarios fijos.
   - **`LFMT`** (etiquetas) usa documentos XML `<SCALE_LABEL>` (`.awx`) enviados en `CLOB`/`CLOBFILE` con fuentes TrueType.
   - **`DKYB`** (teclados táctiles) usa documentos XML `<menu>` (`.kbd`) enviados en `CLOB`/`CLOBFILE`.
   - **`OPR`** (operadores) usa roles (`ORID` → tabla `ORL` + `FIR`) en lugar de un nivel numérico fijo `0..3`.

> **Convención de columnas:** `RW` = lectura y escritura en MXBusiness (`WRITE` soportado); `RO` = solo lectura (metrológico o calculado por la báscula). `5.1+` = presente desde schema `5.1.0.0`; `5.3+` = introducido en schema `5.3.0.0`; `5.1` = presente en `5.1.0.0` y retirado/reemplazado en `5.3.0.0`.

---

## 1. Configuración Individual de Máquina (`MACH`)

Representa la configuración particular de cada báscula XTi. En `MACH:READ` la báscula devuelve su propio registro (y el de sus pares en red si opera en grupo); `MACH:READONE` recibe `F1 = MID` y `MACH:WRITE` requiere `MID` como llave.

**Acciones wire (`XtraDataPort` TCP `3002`):** `MACH:READ`, `MACH:READONE`, `MACH:WRITE`

**Llave primaria:** `MID` (F1)


### Operational Configuration (`Operational Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `BGLPC` | `RW` | `5.1+` | **Control de impresión de etiquetas de bolsa** *(Bag Label Print Control)* | `flag` (def: `0`) | <ul><li><code>0</code>: No imprime</li><li><code>1</code>: Imprimir</li></ul> |
| `CKMD` | `RW` | `5.1` | **Modo de caja registradora** *(Checkout Mode)* | `flag` (def: `0`) | <ul><li><code>0</code>: No</li><li><code>2</code>: Sí, pero sin espuma</li></ul> |
| `DAL` | `RW` | `5.1+` | **Alarma del cajón** *(Drawer Alarm)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Encendido</li></ul> |
| `MLM` | `RW` | `5.1` | **Etiqueta de máquina/modo de recibo** *(Machine Label/Receipt Mode)* | `flag` (def: `2`) | <ul><li><code>0</code>: Modo de recibo</li><li><code>1</code>: Modo de etiqueta de operador - se pulsa una tecla de operador para generar la etiqueta</li><li><code>2</code>: Sin modo de etiqueta de operador - no debe pulsarse la tecla del operador.</li><li><code>3</code>: Añadir modo etiqueta</li><li><code>4</code>: Modo stock</li><li><code>5</code>: Modo de recibo almacenado</li><li><code>6</code>: Modo de Autoservicio</li></ul> |
| `OSLM` | `RW` | `5.1+` | **Modo de etiquetas en “una fase”** *(One Shot Label Mode)* | `flag` (def: `0`) | <ul><li><code>0</code>: No</li><li><code>1</code>: Sí</li></ul> |
| `POSM` | `RW` | `5.1` | **Modo PoS** *(PoS Mode)* | `flag` (def: `0`) | <ul><li><code>0</code>: No</li><li><code>1</code>: Sí</li></ul> |
| `PTM` | `RW` | `5.1` | **Modo de Impresión** *(Print Mode)* | `flag` (def: `0`) | <ul><li><code>0</code>: Bajo petición</li><li><code>1</code>: Inmediato</li><li><code>2</code>: Pre-envasado</li></ul> |
| `FT` | `RW` | `5.1+` | **Tara forzosa** *(Forced Tare)* | `flag` (def: `0`) | <ul><li><code>0</code>: Sin restricciones</li><li><code>1</code>: Siempre deberá seleccionarse una tara</li><li><code>2</code>: No podrá sustituirse una tara manual por una tara de artículo</li></ul> |
| `MWM` | `RW` | `5.1+` | **Reintento de apertura de caja** *(Cash Drawer Open Retry)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `CWIZ` | `RW` | `5.1+` | **Asistente de configuración** *(Configuration Wizard)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `RPM` | `RW` | `5.1+` | **Modo Impresión de comprobante** *(Receipt Print Mode)* | `flag` (def: `1`) | <ul><li><code>0</code>: Sin comprobante</li><li><code>1</code>: Comprobante simple</li><li><code>2</code>: Duplicar Recibo</li><li><code>3</code>: Comprobante y talón simple</li></ul> |
| `WRC` | `RW` | `5.1+` | **Control de interfaz envoltorio** *(Wrapper Interface Control)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Relé vía USB</li></ul> |
| `CK` | `RW` | `5.1+` | **Clave de códigos** *(Code Key)* | `string` | Máx: `250` chars |
| `USAGE` | `RW` | `5.1+` | **Uso de la máquina** *(Machine Usage)* | `flag` (def: `3`) | <ul><li><code>1</code>: Recibo</li><li><code>2</code>: Etiqueta</li><li><code>3</code>: Recibo y Etiqueta</li></ul> |
| `SHOWKPD` | `RW` | `5.1+` | **Estado predeterminado del teclado de inicio.** *(Default Home Keypad State)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `MOID` | `RW` | `5.3+` | **ID de Modo de funcionamiento de la máquina** *(Machine Operating Mode ID)* | `numeric` (def: `1`) | Rango: `1-99` · Máx: `2` chars · Default: `1` |

### Código de barras (`Barcoding`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `BIDLD` | `RW` | `5.1+` | **ID del formato de código de barras (etiqueta predefinida)** *(Barcode Format ID (Label Default))* | `numeric` (def: `0`) | Rango: `0-32` · Máx: `2` chars · Default: `0` |

### Identificación (`Identification`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `DID` | `RW` | `5.1+` | **ID de departamento** *(Department ID)* | `numeric` (def: `1`) | Rango: `1-999999` · Máx: `6` chars · Default: `1` |
| `DESC` | `RW` | `5.1+` | **Descripción** *(Description)* | `string` | Máx: `250` chars |
| `DESCC` | `RO` | `5.1+` | **Descripción (nombre del ordenador)** *(Description (Computer Name))* | `string` | Máx: `50` chars |

### Teclado (`Keyboard`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `KIDO` | `RW` | `5.1+` | **ID de teclado (operador)** *(Keyboard ID (Operator))* | `numeric` (def: `0`) | Rango: `0-9999` · Máx: `4` chars · Default: `0` |
| `KIDP` | `RW` | `5.1+` | **ID de teclado (ART)** *(Keyboard ID (ITEM))* | `numeric` (def: `1`) | Rango: `0-999999` · Máx: `6` chars · Default: `1` |
| `KIDF` | `RW` | `5.1+` | **ID de teclado (barra lateral de función)** *(Keyboard ID (Function Sidebar))* | `numeric` (def: `2`) | Rango: `0-999999` · Máx: `6` chars · Default: `2` |
| `KIDD` | `RW` | `5.1+` | **ID de teclado (teclas dedicadas)** *(Keyboard ID (Dedicated Keys))* | `numeric` (def: `4`) | Rango: `0-999999` · Máx: `6` chars · Default: `4` |
| `KDIDD` | `RW` | `5.1+` | **ID de diseño de teclado (teclas dedicadas)** *(Keyboard Design ID (dedicated Keys))* | `numeric` (def: `4`) | Rango: `0-999999` · Máx: `6` chars · Default: `4` |
| `KDIDF` | `RW` | `5.1+` | **ID de diseño de teclado (barra lateral de funciones)** *(Keyboard Design ID (function Sidebar))* | `numeric` (def: `2`) | Rango: `0-999999` · Máx: `6` chars · Default: `2` |
| `KDIDP` | `RW` | `5.1+` | **ID de diseño de teclado (ARTÍC)** *(Keyboard Design ID (ITEM))* | `numeric` (def: `1`) | Rango: `0-999999` · Máx: `6` chars · Default: `1` |
| `KDIDO` | `RW` | `5.1+` | **ID de diseño de teclado (Operador)** *(Keyboard Design ID (Operator))* | `numeric` (def: `5`) | Rango: `0-999999` · Máx: `6` chars · Default: `5` |
| `KIDPAY` | `RW` | `5.1+` | **ID de teclado (pago)** *(Keyboard ID (Payment))* | `numeric` (def: `0`) | Rango: `0-9999` · Máx: `4` chars · Default: `0` |
| `KDIDPAY` | `RW` | `5.1+` | **ID de diseño de teclado (pago)** *(Keyboard Design ID (Payment))* | `numeric` (def: `6`) | Rango: `0-999999` · Máx: `6` chars · Default: `6` |

### General (`General`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `PYID` | `RW` | `5.1+` | **ID de lista de reproducción** *(Playlist ID)* | `numeric` (def: `0`) | Rango: `0-9999` · Máx: `4` chars · Default: `0` |
| `PYIDP` | `RW` | `5.1+` | **ID Reproducción (PLU)** *(Playlist ID (PLU))* | `numeric` (def: `0`) | Rango: `0-9999` · Máx: `4` chars · Default: `0` |
| `EFTID` | `RW` | `5.1+` | **ID de sistema EFT (transferencia electrónica de fondos)** *(EFT System ID)* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `FISPTRID` | `RW` | `5.1+` | **ID de impresora fiscal** *(Fiscal Printer ID)* | `numeric` (def: `0`) | Rango: `0-9` · Máx: `1` chars · Default: `0` |

### Formatos de impresión (`Print Formats`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `PFIDDP1` | `RW` | `5.1+` | **ID del formato de impresión (impresora predefinida de etiquetas 1)** *(Print Format ID (Label Default Printer 1))* | `numeric` (def: `1`) | Rango: `0-99` · Máx: `2` chars · Default: `1` |
| `PFIDR` | `RW` | `5.1+` | **ID del formato de impresión (impresora predefinida de recibos 1)** *(Print Format ID (Receipt Default Printer 1))* | `numeric` (def: `100`) | Rango: `0-200` · Máx: `3` chars · Default: `100` |

### Network Configuration (`Network Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `MID` | `RO` | `5.1+` | **ID de la máquina** *(Machine ID)* | `string` | Máx: `50` chars |
| `NETID` | `RO` | `5.1+` | **ID de la red** *(Network ID)* | `numeric` (def: `0`) | Rango: `0-99` · Máx: `2` chars · Default: `0` |
| `GRPID` | `RO` | `5.1+` | **ID de grupo paritario** *(Peer Group ID)* | `numeric` (def: `0`) | Rango: `0-99` · Máx: `2` chars · Default: `0` |
| `ISC` | `RO` | `5.1+` | **Tipo de máquina coms. entre básculas (ISC)** *(ISC Machine Type)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Báscula autónoma</li><li><code>1</code>: Báscula servidor</li><li><code>2</code>: Báscula de cliente</li><li><code>3</code>: Báscula de grupo paritario</li></ul> |
| `IPAD` | `RO` | `5.1+` | **Dirección IP** *(IP Address)* | `string` | Máx: `50` chars |
| `MIDS` | `RO` | `5.1+` | **Identificación de la máquina (ID corta)** *(Machine ID (Short ID))* | `numeric` (def: `0`) | Rango: `0-99` · Máx: `2` chars · Default: `0` |

### Apariencia (`Appearance`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `IIDMF` | `RW` | `5.1+` | **ID de icono (pie de máquina)** *(Icon ID (Machine Footer))* | `string` | Máx: `256` chars |
| `IIDMH` | `RW` | `5.1+` | **ID de icono (encabezado de máquina)** *(Icon ID (Machine Header))* | `string` | Máx: `256` chars |
| `STRIDS` | `RW` | `5.1+` | **ID del mensaje (nombre de tienda)** *(Message ID (Storename))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STTIDS` | `RW` | `5.1+` | **ID de categoría del mensaje (nombre de tienda)** *(Message Category ID (Storename))* | `numeric` (def: `26`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STRIDSOF` | `RW` | `5.1+` | **ID de mensaje (desconexión)** *(Message ID (Sign Off))* | `numeric` (def: `1`) | Rango: `0-999999` · Máx: `6` chars · Default: `1` |
| `STTIDSOF` | `RW` | `5.1+` | **ID de categoría del mensaje (desconexión)** *(Message Category ID (Sign Off))* | `numeric` (def: `23`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STRIDSON` | `RW` | `5.1+` | **ID de mensaje (conexión)** *(Message ID (Sign On))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STTIDSON` | `RW` | `5.1+` | **ID de categoría del mensaje (conexión)** *(Message Category ID (Sign On))* | `numeric` (def: `22`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |

### Service Configuration (`Service Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `R76GRA` | `RO` | `5.1+` | **R76 (datos de gravedad)** *(R76 (Gravity Data))* | `string` | Máx: `9999999` chars |
| `CAP` | `RO` | `5.1+` | **Capacidad** *(Capacity)* | `numeric` (def: `9`) | <ul><li><code>0</code>: Definido por el usuario</li><li><code>1</code>: 25Lb X 1/8</li><li><code>2</code>: 30lb x 0.01</li><li><code>3</code>: 50lb x 0.01</li><li><code>4</code>: 6Kg X 1G</li><li><code>5</code>: 6Kg X 2G</li><li><code>6</code>: 6Kg Prom</li><li><code>7</code>: 12Kg X 2G</li><li><code>8</code>: 15Kg X 5G</li><li><code>9</code>: 15Kg Prom</li><li><code>10</code>: 25Kg X 5G</li><li><code>11</code>: 30Kg X 5G</li><li><code>12</code>: 30Kg Prom</li><li><code>13</code>: 30Lb/15Kg</li><li><code>14</code>: 60Kg X 20G</li><li><code>15</code>: 150Kg X 50G</li><li><code>16</code>: 300Kg X 100G</li><li><code>17</code>: 6Kg x 1g lo (Xs/M), 60Kg x 10g (XTRA)</li><li><code>18</code>: 6Kg x 2g lo (Xs/M), 30Kg x 10g (XTRA)</li></ul> |
| `TS` | `RO` | `5.1+` | **Sistema de tara** *(Tare System)* | `flag` (def: `5`) | <ul><li><code>0</code>: Gratis</li><li><code>1</code>: Libre, graduado</li><li><code>2</code>: Libre, acumulado, graduado</li><li><code>3</code>: Libre, acumulado, graduado, proporcional</li><li><code>4</code>: Libre, almacenado</li><li><code>5</code>: Libre, graduado, almacenado</li><li><code>6</code>: Libre, graduado, acumulado, almacenado</li><li><code>7</code>: Libre, graduado, acumulado, proporcional, almacenado</li></ul> |
| `TD` | `RO` | `5.1+` | **Visualizar Tara** *(Tare Display)* | `flag` (def: `3`) | <ul><li><code>1</code>: Visualización de peso negativo</li><li><code>3</code>: Tara y peso en negativo por separado</li></ul> |
| `WFT` | `RO` | `5.1+` | **Tipo de filtro para peso** *(Weight Filter Type)* | `flag` (def: `2`) | <ul><li><code>0</code>: Tiempo de estabilización 0,2 segundos (71.2 Hz)</li><li><code>1</code>: Tiempo de estabilización 0,5 segundos (71.2 Hz)</li><li><code>2</code>: Tiempo de estabilización 1,0 segundos (71.2 Hz)</li><li><code>3</code>: Tiempo de estabilización 1,9 segundos (71.2 Hz)</li></ul> |
| `PFPF` | `RO` | `5.1+` | **Formato de impresión de campos de precio** *(Price Fields Print Format)* | `flag` (def: `0`) | <ul><li><code>0</code>: Precio unitario de 6 dígitos, precio total de 6 dígitos, sin ceros a la izquierda</li><li><code>1</code>: Precio unitario de 6 dígitos, precio total de 6 dígitos, con ceros a la izquierda</li><li><code>2</code>: Precio unitario de 5 dígitos, precio total de 6 dígitos, sin ceros a la izquierda</li><li><code>3</code>: Precio unitario de 8 dígitos, precio total de 8 dígitos, sin ceros a la izquierda</li></ul> |
| `DPPF` | `RO` | `5.1+` | **Formato de impresión de decimales** *(Decimal Places Printing Format)* | `flag` (def: `2`) | <ul><li><code>0</code>: 0 decimales</li><li><code>1</code>: 1 decimal</li><li><code>2</code>: 2 decimales</li><li><code>3</code>: 3 decimales</li><li><code>4</code>: Sin espacios para decimales en el precio unitario, 1 en total</li><li><code>5</code>: Separadores de miles</li></ul> |
| `DPSY` | `RO` | `5.1+` | **Símbolo del punto decimal** *(Decimal Point Symbol)* | `flag` (def: `0`) | <ul><li><code>0</code>: Punto</li><li><code>1</code>: Coma</li><li><code>2</code>: Coma invertida árabe</li></ul> |
| `CSY` | `RO` | `5.1+` | **ID del símbolo de divisa** *(Currency Symbol ID)* | `numeric` (def: `1`) | <ul><li><code>0</code>: Definido por el usuario</li><li><code>1</code>: Libra esterlina Reino Unido £</li><li><code>2</code>: Dólar \$</li><li><code>3</code>: Rand sudafricano R</li><li><code>4</code>: Franco F</li><li><code>5</code>: Corona Kr</li><li><code>6</code>: Marco alemán Dm</li><li><code>7</code>: Chelín austríaco S</li><li><code>8</code>: Franco suizo Fr</li><li><code>9</code>: Florín holandés F</li><li><code>10</code>: Lira Italiana L</li><li><code>11</code>: Pesos colombiano o Pulas de Botswana P</li><li><code>12</code>: Lilangeni Swazilandia E</li><li><code>13</code>: Kina Papua Nueva Guinea K</li><li><code>14</code>: Loti Lesotho M</li><li><code>15</code>: Dalasi gambiano D</li><li><code>16</code>: Ringgits malayos Rm</li><li><code>17</code>: Lempria hondureña L</li><li><code>18</code>: Dólar mexicano N\$</li><li><code>19</code>: Escudo portugués Esc</li><li><code>20</code>: Peseta española Pta</li><li><code>21</code>: Rupia indonesia Rp</li><li><code>22</code>: Marco finlandés Mk</li><li><code>23</code>: Dracma griega</li><li><code>24</code>: Rial saudí Sr</li><li><code>25</code>: Zloty polaco</li><li><code>26</code>: Kopruny Checo</li><li><code>27</code>: Corona eslovaca Sk</li><li><code>28</code>: Corona danesa Kr</li><li><code>29</code>: Dirham de Emiratos Árabes Unidos Dhs</li><li><code>30</code>: Won coreano</li><li><code>31</code>: Baht tailandés Bt</li><li><code>32</code>: Peseta española Pts</li><li><code>33</code>: Krooni Estonia Eek</li><li><code>34</code>: Lita lituana Lt</li><li><code>35</code>: Símbolo del euro €</li><li><code>36</code>: Euro sin símbolo</li><li><code>37</code>: Real brasileño R\$</li><li><code>38</code>: Balboa panameño B</li><li><code>39</code>: Desconocido C</li><li><code>40</code>: Quetzal guatemalteco Q</li><li><code>41</code>: Lira turca Tl</li><li><code>42</code>: Franco belga Bfr</li><li><code>43</code>: Dinar baharaniani Bd</li><li><code>44</code>: Libra egipcia Le</li><li><code>45</code>: Dinar jordano Jd</li><li><code>46</code>: Dinar kuwatí Kd</li><li><code>47</code>: Lira libanesa Ll</li><li><code>48</code>: Rial omaní Ro</li><li><code>49</code>: Rial qatarí Qr</li><li><code>50</code>: Rial saudí Sr</li><li><code>51</code>: Rial yemení Yr</li><li><code>52</code>: Forint húngaro Ft</li><li><code>53</code>: Kuna croata Kn</li><li><code>54</code>: Lira maltesa Lm</li><li><code>55</code>: Chelín keniano Ksh</li><li><code>56</code>: Nuevo leu rumano Ron</li><li><code>57</code>: Antiguo leu rumano Rol</li><li><code>58</code>: Leu rumano antiguo o nuevo Lei</li><li><code>59</code>: Kwanza angolés Kz</li><li><code>60</code>: Dinar serbio Din</li><li><code>61</code>: Yen japonés ¥</li><li><code>62</code>: Franco luxemburgués Lfr</li><li><code>63</code>: Libra irlandesa £</li><li><code>64</code>: T</li><li><code>65</code>: Lev búlgaro</li><li><code>66</code>: Shéqel israelí Nis</li><li><code>67</code>: Hryvnia ucraniano Rph</li><li><code>68</code>: Lats letón Ls</li></ul> |
| `RTPR` | `RO` | `5.1+` | **Redondeo del precio total del recibo** *(Receipt Total Price Rounding)* | `flag` (def: `0`) | <ul><li><code>0</code>: Redondear a 1</li><li><code>1</code>: Redondear a 5</li><li><code>2</code>: Redondear a 10</li><li><code>3</code>: Redondear a 25</li><li><code>4</code>: Redondear a 50</li><li><code>5</code>: Redondear a 100</li></ul> |
| `DWS` | `RO` | `5.1+` | **Filtro de la ventana dinámica** *(Dynamic Window Filter)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: 1 Div</li><li><code>2</code>: 2 Divs</li><li><code>3</code>: 3 Divs</li><li><code>4</code>: 4 Divs</li><li><code>5</code>: 5 Divs</li></ul> |
| `BR` | `RO` | `5.1+` | **Variación de equilibrio** *(Balance Range)* | `flag` (def: `0`) | <ul><li><code>0</code>: 4%</li><li><code>1</code>: 10%</li></ul> |
| `BAPU` | `RO` | `5.1+` | **Equilibrado al encender** *(Balance At Power Up)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `LSBZ` | `RO` | `5.1+` | **Balance automático bajo cero** *(Automatic Balance Below Zero)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `RZT` | `RO` | `5.1+` | **Reducción para estabilización a cero** *(Reduced Zero Tracking)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `MTC` | `RO` | `5.1+` | **Cancelar tara manual** *(Manual Tare Cancel)* | `flag` (def: `3`) | <ul><li><code>0</code>: Ninguno</li><li><code>1</code>: Tecla de tara</li><li><code>2</code>: Tecla cero</li><li><code>3</code>: Tecla cero y de tara</li></ul> |
| `PINO` | `RO` | `5.1+` | **Operación NTEP de bloqueo de precio** *(Price Interlock NTEP Operation)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Bloqueo de precio/tara</li><li><code>2</code>: Operación Ntep</li></ul> |
| `RTCS` | `RW` | `5.1+` | **Símbolo de la divisa del total del recibo** *(Receipt Total Currency Symbol)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `MPW` | `RO` | `5.1+` | **Peso mínimo preenvasado** *(Minimum Prepack Weight)* | `flag` (def: `1`) | <ul><li><code>0</code>: 1 División</li><li><code>1</code>: 20 Divisiones</li></ul> |
| `PAT` | `RO` | `5.1+` | **El preenvasado permite taras** *(Prepack Allows Tares)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `NWMS` | `RO` | `5.1+` | **Sistema de medida de peso nominal** *(Nominal Weight Measurement System)* | `flag` (def: `2`) | <ul><li><code>0</code>: Kg</li><li><code>2</code>: G</li><li><code>4</code>: Oz y Lb/Oz</li></ul> |
| `USATP` | `RO` | `5.1+` | **Leyenda estadounidense del precio total** *(USA Total Price Legend)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `BCA` | `RO` | `5.1+` | **Regresar al algoritmo de cálculo** *(Back Calculation Algorithm)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Uso del peso neto (por 100 g)</li><li><code>2</code>: Uso del peso real (danés)</li><li><code>3</code>: Uso del peso neto (por Kg)</li><li><code>4</code>: Determinado por tipo de producto</li></ul> |
| `CYID` | `RW` | `5.1+` | **ID de moneda** *(Currency ID)* | `numeric` (def: `1`) | Rango: `1-9999` · Máx: `4` chars · Default: `1` |
| `RFS` | `RO` | `5.1+` | **Formatos de recibo** *(Receipt Formats)* | `flag` (def: `1`) | <ul><li><code>0</code>: Formato italiano, que incluye el peso de tara</li><li><code>1</code>: Línea 1</li><li><code>2</code>: Como 1 salvo la línea 3</li><li><code>3</code>: Línea de símbolos Línea 1</li><li><code>4</code>: Símbolos para cada transacción</li><li><code>5</code>: Como 2 salvo el símbolo  'X' && 'artículos', sustitución por  '@' && 'Un'</li><li><code>6</code>: Como 5 salvo la zona de descripción, limitada a un ancho inferior</li></ul> |
| `TLPR` | `RO` | `5.1+` | **Redondeo del precio en línea de transacción** *(Transaction Line Price Rounding)* | `flag` (def: `0`) | <ul><li><code>0</code>: Totales/Redondeo de transacción a 1</li><li><code>1</code>: Totales/Redondeo de transacción a 5</li><li><code>2</code>: Totales/Redondeo de transacción a 10</li><li><code>3</code>: Totales/Redondeo de transacción a 25</li><li><code>4</code>: Totales/Redondeo de transacción a 50</li><li><code>5</code>: Totales/Transacción - Redondear a 100</li></ul> |
| `PRI` | `RW` | `5.1+` | **Indicador de papel restante** *(Paper Remaining Indicator)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Encendido</li></ul> |

---

## 2. Parámetros Globales y de Red (`SYS`)

Tabla **singleton** (sin llave primaria) que agrupa las preferencias operativas globales, regionales, de impresión, teclado y red. En XTi reemplaza tanto a los bancos `#748` (`SS`) como a `NETWORK_PARAMETERS` de la serie XS.

**Acciones wire (`XtraDataPort` TCP `3002`):** `SYS:READ`, `SYS:READONE`, `SYS:WRITE`


### Service Configuration (`Service Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `DB.SCHEMA.VERSION` | `RO` | `5.1+` | **Versión esquema base datos** *(DB SCHEMA VERSION)* | `string` | Máx: `200` chars |
| `XM.GENERAL.BLEEP_BEHIND_ZERO` | `RW` | `5.1+` | **Señal acústica tras cero** *(XM General Bleep Behind Zero)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.MIN_WEIGHT_DISTURBANCE` | `RW` | `5.1+` | **Perturbación mínima de peso** *(XM General Minimum Weight Disturbance)* | `numeric` (def: `0`) | <ul><li><code>0</code>: 1 División</li><li><code>1</code>: 4 divisiones</li><li><code>2</code>: 10 divisiones</li><li><code>3</code>: 20 Divisiones</li></ul> |
| `XM.GENERAL.SELF_CANCELLING_TARE` | `RW` | `5.1+` | **Tara de cancelación automática** *(XM General Self Cancelling Tare)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Mantenida</li><li><code>1</code>: Cancelación automática</li></ul> |
| `XM.GENERAL.FIX_OPTIONS` | `RW` | `5.1+` | **Opciones de reparación** *(XM General Fix Options)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Tara y Precio unitario</li><li><code>1</code>: Solo tara</li></ul> |
| `XM.REGIONAL.LANGUAGE` | `RW` | `5.1+` | **Idioma regional XM** *(XM Regional Language)* | `string` (def: `en_GB`) | Máx: `200` chars · Default: `en_GB` |
| `XM.GENERAL.SYMBOL_HEIGHT` | `RW` | `5.1+` | **Altura símbolo** *(XM General Symbol Height)* | `numeric` (def: `40`) | Rango: `10-50` · Máx: `2` chars · Default: `40` |
| `XM.GENERAL.TAX_SYSTEM` | `RW` | `5.1+` | **Sistema fiscal** *(XM General Tax System)* | `flag` (def: `0`) | <ul><li><code>0</code>: Inclusivo</li><li><code>3</code>: Sólo los Pos exclusivos</li></ul> |
| `XM.GENERAL.FREQSHOPPERCALC` | `RW` | `5.1+` | **Cálculo comprador frecuente** *(XM General Frequent Shopper Calculation)* | `flag` (def: `0`) | <ul><li><code>0</code>: Estándar</li><li><code>3</code>: Cálculo Modo 3</li></ul> |
| `XM.GENERAL.VIDEO_FILETYPES` | `RW` | `5.1+` | **Tipos de archivo de vídeo** *(XM General Video File Types)* | `string` (def: `.mpg;.mpeg;.avi;.mp4;.asf;.wmv;.flv`) | Máx: `200` chars · Default: `.mpg;.mpeg;.avi;.mp4;.asf;.wmv;.flv` |
| `XM.GENERAL.UNIT_PRICE_STYLE` | `RW` | `5.1+` | **Estilo de precio unitario** *(XM General Unit Price Style)* | `flag` (def: `0`) | <ul><li><code>0</code>: \$1,24/01 o \$1,24/03</li><li><code>1</code>: \$1,24/artículo o \$1,24/03 artículos</li></ul> |
| `XM.GENERAL.RECEIPT_SYMBOLS_PRINTING` | `RW` | `5.1+` | **Impresión símbolos de recibo** *(XM General Receipt Symbols Printing)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.REGIONAL.COUNTRY` | `RW` | `5.1+` | **País regional XM** *(XM Regional Country)* | `string` (def: `GB`) | Máx: `200` chars · Default: `GB` |
| `XM.GENERAL.UNIT_PRICE_CUSTOM_TEXT` | `RW` | `5.1+` | **Texto personalizado p/precio unitario** *(XM General Unit Price Custom Text)* | `string` | Máx: `200` chars |
| `XM.GENERAL.PRINTHEAD_WARNING_INTERVAL` | `RW` | `5.1+` | **Intervalo de advertencia de cabezal** *(XM General Printhead Warning Interval)* | `numeric` (def: `4`) | <ul><li><code>0</code>: Sin mensaje de advertencia</li><li><code>1</code>: Intervalo c/1 hora</li><li><code>2</code>: Intervalo c/2 horas</li><li><code>3</code>: Intervalo c/3 horas</li><li><code>4</code>: Intervalo c/4 horas</li><li><code>5</code>: Intervalo c/5 horas</li><li><code>6</code>: Intervalo c/6 horas</li><li><code>7</code>: Intervalo c/7 horas</li><li><code>8</code>: Intervalo c/8 horas</li><li><code>9</code>: Intervalo c/9 horas</li></ul> |
| `XM.GENERAL.SHOW_ALL_TABLES` | `RW` | `5.1+` | **Mostrar todas las tablas** *(Show All Tables)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Encendido</li></ul> |
| `XM.GENERAL.PROCESSOR_COUNTRY_TABLE_ID` | `RW` | `5.1+` | **ID tabla país de procesam.** *(XM General Processor Country Table ID)* | `numeric` (def: `15`) | Rango: `1-3,14-9999` · Máx: `4` chars · Default: `15` |
| `XM.GENERAL.LICENCE_URL` | `RO` | `5.1+` | **URL de Licencia General XM** *(XM General Licence URL)* | `string` | Máx: `200` chars |

### Apariencia (`Appearance`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `XM.GENERAL.CORPORATELOGO` | `RW` | `5.1+` | **Logo corporativo** *(XM General Corporate Logo)* | `flag` (def: `0`) | <ul><li><code>0</code>: Avery Berkel</li><li><code>1</code>: Hobart</li><li><code>2</code>: Avery Berkel White</li></ul> |
| `XM.GENERAL.THEME` | `RW` | `5.1+` | **Tema** *(XM General Theme)* | `string` (def: `Standard`) | Máx: `200` chars · Default: `Standard` |
| `XM.GENERAL.RECEIPT_HEADER_LOGO` | `RW` | `5.1+` | **ID de medios en encabezado de recibo** *(XM General Receipt Header Media ID)* | `string` | Máx: `200` chars |
| `XM.GENERAL.RECEIPT_FOOTER_LOGO` | `RW` | `5.1+` | **ID de medios en pie de pág. de recibo** *(XM General Receipt Footer Media ID)* | `string` | Máx: `200` chars |
| `XM.GENERAL.GRAPHICAL_BUTTONS_WITH_BORDER` | `RW` | `5.1+` | **Botones gráficos con borde** *(XM General Graphical Buttons With Border)* | `flag` (def: `1`) | <ul><li><code>0</code>: Sin borde</li><li><code>1</code>: Con borde</li></ul> |
| `XM.GENERAL.CUSTOMER_LOGO` | `RW` | `5.1+` | **Logo del cliente** *(XM General Customer Logo)* | `string` (def: `1`) | Máx: `200` chars · Default: `1` |
| `XM.GENERAL.PLU_BUTTON` | `RW` | `5.1+` | **Botón PLU** *(XM General PLU Button)* | `flag` (def: `0`) | <ul><li><code>0</code>: Ninguno</li><li><code>1</code>: Plu</li><li><code>2</code>: Bin</li><li><code>3</code>: PLU y precio</li><li><code>4</code>: BIN y precio.</li></ul> |
| `XM.GENERAL.FIND_BUTTON` | `RW` | `5.1+` | **Buscar botón** *(XM General Find Button)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivar</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.PSMT` | `RW` | `5.1+` | **Intervalo en modo Ahorro de energía** *(XM General PSMT)* | `numeric` (def: `30`) | Rango: `0-999` · Máx: `3` chars · Default: `30` |
| `XM.GENERAL.SBMT` | `RW` | `5.1+` | **Intervalo en modo de espera** *(XM General SBMT)* | `numeric` (def: `60`) | Rango: `0-999` · Máx: `3` chars · Default: `60` |

### General (`General`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `XM.GENERAL.NUM_ENTRY_TIMEOUT` | `RW` | `5.1+` | **Tiempo de espera de entrada numérica** *(XM General Numeric Entry Timeout)* | `numeric` (def: `10`) | Rango: `0-600` · Máx: `3` chars · Default: `10` |
| `XM.GENERAL.RECEIPT_TAX_PRINTING` | `RW` | `5.1+` | **Impresión recibo fiscal** *(XM General Receipt Tax Printing)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Ninguno</li><li><code>1</code>: Impuestos totales</li><li><code>2</code>: Impuesto detallado (c/referencia)</li><li><code>3</code>: Impuesto detallado (s/referencia)</li></ul> |
| `XM.GENERAL.AUTO_SUBTOTAL_DISPLAY` | `RW` | `5.1+` | **Visualización automática subtotales** *(XM General Auto Subtotal Display)* | `numeric` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.SUBTOTAL_DISPLAY_TIMEOUT` | `RW` | `5.1+` | **Tiempo de espera de visualización subtotales** *(XM General Subtotal Display Timeout)* | `numeric` (def: `30`) | Rango: `0-100` · Máx: `3` chars · Default: `30` |
| `XM.GENERAL.LEADING_ZERO_SUPPRESSION` | `RW` | `5.1+` | **Supresión de ceros redundantes** *(XM General Leading Zero Supression)* | `numeric` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.IDLE_TIMEOUT` | `RW` | `5.1+` | **Intervalo de descanso** *(XM General Idle Timeout)* | `numeric` (def: `30`) | Rango: `0-3600` · Máx: `4` chars · Default: `30` |
| `XM.GENERAL.PRICE_SEPARATOR` | `RW` | `5.1+` | **Separador de precios** *(XM General Price Separator)* | `string` (def: `per`) | Máx: `200` chars · Default: ` per ` |
| `XM.GENERAL.MAX_TRAN_SEQ_NUM` | `RW` | `5.1+` | **Máx. número de secuencia de transacción** *(XM General Maximum Transaction Sequence Number)* | `numeric` (def: `999999`) | Rango: `1-999999` · Máx: `6` chars · Default: `999999` |
| `XM.GENERAL.TAX_REF_IN_DESCRIPTION` | `RW` | `5.1+` | **Referencia impositiva en la descripción** *(XM General Tax Reference In Description)* | `flag` (def: `0`) | <ul><li><code>0</code>: Ref. impositiva no presente en descripción</li><li><code>1</code>: Ref. impositiva presente en descripción</li></ul> |
| `XM.GENERAL.RECEIPT_VOID_PRINTING` | `RW` | `5.1+` | **Impresión recibo anulado** *(XM General Receipt Void Printing)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.LOGGING_LEVEL` | `RW` | `5.1+` | **Nivel de registro** *(XM General Logging Level)* | `string` (def: `0`) | Máx: `12` chars · Default: `0` |
| `XM.GENERAL.STOCK_PRINT_PRICES` | `RW` | `5.1+` | **Impresión de precios de stock** *(XM General Stock Print Prices)* | `flag` (def: `0`) | <ul><li><code>0</code>: No</li><li><code>1</code>: Sí</li></ul> |
| `XM.GENERAL.REPORT_HEADER` | `RW` | `5.1+` | **Encabezado informe** *(XM General Report Header)* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `XM.GENERAL.SELF_SERVE_NON_WEIGHED_ADVERT` | `RW` | `5.1+` | **Anuncio artíc. no pesado en autoservicio** *(XM General Self Serve Non Weighed Advert)* | `numeric` (def: `0`) | Rango: `0-9999` · Máx: `4` chars · Default: `0` |
| `XM.GENERAL.SELF_SERVE_KEYPAD_TIMEOUT` | `RW` | `5.1+` | **Tiempo de espera teclado de autoservicio** *(XM General Self Serve Keypad Timeout)* | `numeric` (def: `0`) | Rango: `0-9999` · Máx: `4` chars · Default: `0` |
| `XM.GENERAL.SPEAKER_VOLUME` | `RW` | `5.1+` | **Volumen altavoz** *(XM General Speaker Volume)* | `numeric` (def: `99`) | Rango: `0-99` · Máx: `2` chars · Default: `99` |
| `XM.GENERAL.CDT` | `RW` | `5.1+` | **Cambiar tiempo de espera de visualización** *(XM General Change Display Timeout)* | `numeric` (def: `3`) | Rango: `0-9` · Máx: `1` chars · Default: `3` |
| `XM.GENERAL.RECEIPT_WEIGHT_PRINTING` | `RW` | `5.1+` | **Impresión de peso en recibo general xm.** *(XM General Receipt Weight Printing)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.WEB_HOME_PAGE` | `RW` | `5.1+` | **Página web de inicio de xm.** *(XM General Web Home Page)* | `string` | Máx: `200` chars |
| `XM.GENERAL.WEB_ADDRESS_ENTRY` | `RW` | `5.3+` | **Entrada de dirección web** *(XM General Web Address Entry)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.MQN` | `RW` | `5.3+` | **Máx. número de cola general de XM** *(XM General Max Queue Number)* | `numeric` (def: `1`) | Rango: `1-9999` · Máx: `4` chars · Default: `1` |

### Operational Configuration (`Operational Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `XM.GENERAL.AUTO_RECALL_TIMEOUT` | `RW` | `5.1+` | **Tiempo de espera de recuperación automática** *(XM General Auto Recall Timeout)* | `numeric` (def: `8`) | Rango: `0-100` · Máx: `3` chars · Default: `8` |
| `XM.GENERAL.ADD_FUNCTION` | `RW` | `5.1+` | **Añadir función** *(XM General Add Function)* | `flag` (def: `0`) | <ul><li><code>0</code>: Ninguno</li><li><code>1</code>: Etiqueta resumen de etiqueta y totales</li><li><code>2</code>: Solo etiqueta de resumen de totales</li><li><code>3</code>: Solo recibo de resumen de totales</li><li><code>4</code>: Recibo resumen de etiqueta y totales</li><li><code>5</code>: Etiqueta de lote y etiqueta de resumen de totales</li></ul> |
| `XM.GENERAL.REWRAP_FUNCTION_CONTROL` | `RW` | `5.1+` | **Control función de re-envasado** *(XM General Rewrap Function Control)* | `numeric` (def: `0`) | Rango: `0-159` · Máx: `3` chars · Default: `0` |
| `XM.GENERAL.ACCOUNT_VALIDATION` | `RW` | `5.1+` | **Validación de cuenta** *(XM General Account Validation)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Encendido</li></ul> |
| `XM.GENERAL.TOTALISING` | `RW` | `5.1+` | **Totalización** *(XM General Totalising)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.TRANSACTION_FILTER` | `RW` | `5.1+` | **Filtro de transacción** *(XM General Transaction Filter)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Todo</li><li><code>1</code>: Etiqueta</li><li><code>2</code>: Recibo</li><li><code>3</code>: Etiqueta y recibo</li><li><code>4</code>: Ventas</li><li><code>5</code>: Existencias</li><li><code>6</code>: Existencias y ventas</li><li><code>7</code>: Cuenta</li><li><code>8</code>: Cuenta de venta</li><li><code>9</code>: Tirada de Paquete</li><li><code>10</code>: Recibos de subtotal</li></ul> |
| `XM.GENERAL.CASHING_UP_DECLARATION` | `RW` | `5.1+` | **Declaración de seguimiento de efectivo** *(XM General Cashing Up Declaration)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.TRANSACTION_BUFFER` | `RW` | `5.1+` | **Búfer de transacción** *(XM General Transaction Buffer)* | `flag` (def: `0`) | <ul><li><code>0</code>: Circular</li><li><code>1</code>: Lineal</li><li><code>2</code>: Lineal con anulación de etiqueta</li></ul> |
| `XM.GENERAL.TRANSACTION_STORAGE` | `RW` | `5.1+` | **Almacenamiento de transacciones** *(XM General Transaction Storage)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `XM.GENERAL.HOLD_RECEIPT_FUNCTION` | `RW` | `5.1+` | **Función conservar recibo en espera** *(XM General Hold Receipt Function)* | `flag` (def: `0`) | <ul><li><code>0</code>: No</li><li><code>1</code>: Sí</li></ul> |
| `XM.GENERAL.CUSTOMER_NUMBER_CONTROL` | `RW` | `5.1+` | **Control de número de cliente** *(XM General Customer Number Control)* | `flag` (def: `0`) | <ul><li><code>0</code>: Automático</li><li><code>1</code>: Entrada manual</li></ul> |
| `XM.GENERAL.NW_QTY_ENTRY` | `RW` | `5.1+` | **Entrada cantidad no pesada** *(XM General Non Weighed Quantity Entry)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivar</li><li><code>1</code>: Activar</li></ul> |
| `XM.GENERAL.INGREDIENT` | `RW` | `5.3+` | **Campo de texto de ingredientes** *(XM GENERAL INGREDIENT)* | `numeric` (def: `0`) | Rango: `0-12` · Máx: `2` chars · Default: `0` |
| `XM.GENERAL.NW_CHECK` | `RW` | `5.3+` | **Verificación del peso nominal** *(XM General Nominal Weight Check)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |

### Teclado (`Keyboard`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `XM.GENERAL.KEYBOARD_SYSTEM` | `RW` | `5.1+` | **Sistema de teclado** *(XM General Keyboard System)* | `numeric` (def: `1`) | <ul><li><code>0</code>: Estático</li><li><code>1</code>: Bestsellers</li></ul> |
| `XM.GENERAL.KEYBOARD_HIERARCHY` | `RW` | `5.1+` | **Jerarquía de teclados** *(XM General Keyboard Hierarchy)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Departamento</li><li><code>1</code>: Grupo</li></ul> |
| `XM.GENERAL.BESTSELLER_PERIOD` | `RW` | `5.1+` | **Período de bestseller** *(XM General Best Seller Period)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Inmediato</li><li><code>1</code>: Por día</li><li><code>2</code>: Por semana</li><li><code>3</code>: Por mes</li><li><code>4</code>: Nunca</li></ul> |
| `XM.GENERAL.BESTSELLER_HOUR` | `RW` | `5.1+` | **Hora de bestseller** *(XM General Best Seller Hour)* | `numeric` (def: `0`) | Rango: `0-23` · Máx: `2` chars · Default: `0` |
| `XM.GENERAL.BESTSELLER_DAY` | `RW` | `5.1+` | **Día de bestseller** *(XM General Best Seller Day)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Domingo</li><li><code>1</code>: Lunes</li><li><code>2</code>: Martes</li><li><code>3</code>: Miércoles</li><li><code>4</code>: Jueves</li><li><code>5</code>: Viernes</li><li><code>6</code>: Sábado</li></ul> |
| `XM.GENERAL.RETURN_TO_HOME_MENU` | `RW` | `5.1+` | **Volver al menú Inicio** *(XM General Return To Home Menu)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Permanecer en menú actual</li><li><code>1</code>: Volver al menú Inicio</li></ul> |
| `XM.GENERAL.BS_KEYS` | `RW` | `5.1+` | **Cantidad de teclas de bestsellers** *(XM General Number Of Best Seller Keys)* | `numeric` (def: `16`) | <ul><li><code>2</code>: 2 teclas</li><li><code>4</code>: 4 teclas</li><li><code>6</code>: 6 teclas</li><li><code>8</code>: 8 teclas</li><li><code>9</code>: 9 teclas</li><li><code>12</code>: 12 teclas</li><li><code>16</code>: 16 teclas</li><li><code>20</code>: 20 teclas</li><li><code>24</code>: 24 teclas</li><li><code>25</code>: 25 teclas</li><li><code>30</code>: 30 teclas</li><li><code>36</code>: 36 teclas</li><li><code>49</code>: 49 teclas</li><li><code>64</code>: 64 teclas</li><li><code>81</code>: 81 teclas</li><li><code>100</code>: 100 teclas</li></ul> |
| `XM.GENERAL.BESTSELLER_WEIGHTING` | `RW` | `5.1+` | **Coeficiente de peso para bestseller** *(XM General Best Seller Weighting)* | `numeric` (def: `75`) | Rango: `0-100` · Máx: `3` chars · Default: `75` |
| `XM.GENERAL.KEY_SORT_ORDER` | `RW` | `5.1+` | **Orden clasificación teclas dinámicas** *(XM General Dynamic Key Sort Order)* | `flag` (def: `2`) | <ul><li><code>0</code>: Numérico</li><li><code>1</code>: Orden alfabético</li><li><code>2</code>: Bestseller</li><li><code>3</code>: Alfabético (Grupos y productos mezclados)</li></ul> |
| `XM.GENERAL.KEY_COLUMNS` | `RW` | `5.1+` | **Columnas de teclas dinámicas** *(XM General Dynamic Key Columns)* | `numeric` (def: `4`) | Rango: `1-10` · Máx: `2` chars · Default: `4` |
| `XM.GENERAL.KEY_ROWS` | `RW` | `5.1+` | **Filas de teclas dinámicas** *(XM General Dynamic Key Rows)* | `numeric` (def: `4`) | Rango: `1-10` · Máx: `2` chars · Default: `4` |
| `XM.GENERAL.MAX_KEYBOARDS` | `RW` | `5.1+` | **Máx. teclados dinámicos** *(XM General Max Dynamic Keyboards)* | `numeric` (def: `9`) | Rango: `1-9999` · Máx: `4` chars · Default: `9` |
| `XM.GENERAL.BUTTON_STYLE` | `RW` | `5.1+` | **Estilo de botón** *(XM General Button Style)* | `flag` (def: `1`) | <ul><li><code>0</code>: Solo gráfico</li><li><code>1</code>: Gráfico y texto</li><li><code>2</code>: Solo texto</li></ul> |

### Network Configuration (`Network Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `XM.NETWORK.HOST_PORT` | `RW` | `5.1+` | **Puerto host red XM** *(XM Network Host Port)* | `numeric` (def: `3002`) | Rango: `1-999999` · Máx: `6` chars · Default: `3002` |
| `XM.NETWORK.SCALE_PORT` | `RW` | `5.1+` | **Puerto escala red XM** *(XM Network Scale Port)* | `numeric` (def: `26000`) | Rango: `1-999999` · Máx: `6` chars · Default: `26000` |
| `XM.GENERAL.M_COMMS` | `RW` | `5.1+` | **Comunicaciones de M** *(XM General M Communications)* | `flag` (def: `1`) | <ul><li><code>0</code>: M7.3</li><li><code>1</code>: M3.1</li></ul> |
| `XM.REGIONAL.M_CHARACTER_SET` | `RW` | `5.1+` | **Conjunto de caracteres M regionales XM** *(XM Regional M Character Set)* | `flag` (def: `0`) | <ul><li><code>0</code>: Teclado serie M romano</li><li><code>1</code>: Teclado serie M Árabe</li><li><code>2</code>: Cirílico</li><li><code>3</code>: Hebreo</li><li><code>4</code>: Griego</li></ul> |
| `XM.NETWORK.MXAPI_PROTOCOL_EMULATION` | `RW` | `5.1+` | **Protocolo de emulación mxapi de la red de xm.** *(XM Network MxAPI Protocol Emulation)* | `string` | Máx: `200` chars |
| `XM.GENERAL.REPOSITORY` | `RW` | `5.3+` | **URL de descargas de software** *(XM General Repository)* | `string` | Máx: `255` chars |
| `XM.GENERAL.ESL_SERVER_URL` | `RW` | `5.3+` | **URL del servidor de ESL** *(XM GENERAL ESL SERVER URL)* | `string` | Máx: `255` chars |
| `XM.GENERAL.MEDIA_MANAGER_URL` | `RW` | `5.3+` | **XM General Media Manager URL** | `string` | Máx: `255` chars |

### Formatos de impresión (`Print Formats`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `XM.GENERAL.ADDLABEL_SUMMARYFORMAT` | `RW` | `5.1+` | **Añadir formato de resumen de etiquetas** *(XM General Add Label Summary Format)* | `numeric` (def: `1`) | Rango: `1-99` · Máx: `2` chars · Default: `1` |
| `XM.GENERAL.RECEIPT_BODY_SECTION` | `RW` | `5.1+` | **Sección en cuerpo de recibo** *(XM General Receipt Body Section)* | `numeric` (def: `20`) | <ul><li><code>20</code>: Formato 1 cuerpo (Reino Unido)</li><li><code>21</code>: Formato 3 cuerpo (Europeo)</li><li><code>22</code>: Formato 2 cuerpo</li><li><code>23</code>: Formatos 5 y 6 cuerpo (EUA y Australia)</li><li><code>24</code>: Formato 4 cuerpo</li><li><code>25</code>: Formato 0 cuerpo (Italia y Rewe)</li></ul> |
| `XM.GENERAL.REFUND_SLIP_FORMAT` | `RW` | `5.1+` | **Formato recibo de reembolso** *(XM General Refund Slip Format)* | `numeric` (def: `103`) | Rango: `1-200` · Máx: `3` chars · Default: `103` |
| `XM.GENERAL.ACCOUNT_CHARGED_FORMAT` | `RW` | `5.1+` | **Formato cuenta cargada** *(XM General Account Charged Format)* | `numeric` (def: `102`) | Rango: `1-200` · Máx: `3` chars · Default: `102` |
| `XM.GENERAL.ACCOUNT_RECEIVED_FORMAT` | `RW` | `5.1+` | **Formato cuenta recibida** *(XM General Account Received Format)* | `numeric` (def: `101`) | Rango: `1-200` · Máx: `3` chars · Default: `101` |
| `XM.GENERAL.NO_SALE_SLIP_FORMAT` | `RW` | `5.1+` | **Formato recibo "art. no rebajado"** *(XM General No Sale Slip Format)* | `numeric` (def: `104`) | Rango: `1-200` · Máx: `3` chars · Default: `104` |
| `XM.GENERAL.FLOAT_SLIP_FORMAT` | `RW` | `5.1+` | **Formato recibo de dinero en caja** *(XM General Float Slip Format)* | `numeric` (def: `105`) | Rango: `1-200` · Máx: `3` chars · Default: `105` |
| `XM.GENERAL.PICK_UP_SLIP_FORMAT` | `RW` | `5.1+` | **Formato recibo de retiro** *(XM General Pick Up Slip Format)* | `numeric` (def: `106`) | Rango: `1-200` · Máx: `3` chars · Default: `106` |
| `XM.GENERAL.PAID_OUT_SLIP_FORMAT` | `RW` | `5.1+` | **Formato recibo pagado** *(XM General Paid Out Slip Format)* | `numeric` (def: `107`) | Rango: `1-200` · Máx: `3` chars · Default: `107` |
| `XM.GENERAL.STOCK_SLIP_FORMAT` | `RW` | `5.1+` | **Formato recibo de stock** *(XM General Stock Slip Format)* | `numeric` (def: `108`) | Rango: `1-200` · Máx: `3` chars · Default: `108` |
| `XM.GENERAL.STOCK_NO_PRICES_FORMAT` | `RW` | `5.1+` | **Formato sin precios de stock** *(XM General Stock No Prices Format)* | `numeric` (def: `109`) | Rango: `1-200` · Máx: `3` chars · Default: `109` |
| `XM.GENERAL.STOCK_PRICES_FORMAT` | `RW` | `5.1+` | **Formato con precios de stock** *(XM General Stock Prices Format)* | `numeric` (def: `110`) | Rango: `1-200` · Máx: `3` chars · Default: `110` |
| `XM.GENERAL.SUBTOTAL_RECEIPT_FORMAT` | `RW` | `5.1+` | **Formato etiqueta de recibo de subtotal** *(XM General Subtotal Receipt Print Format ID)* | `numeric` (def: `112`) | Rango: `0-200` · Máx: `3` chars · Default: `112` |
| `XM.GENERAL.TALON_FORMAT` | `RW` | `5.1+` | **Formato de talón** *(XM General Talon Format)* | `numeric` (def: `114`) | Rango: `1-200` · Máx: `3` chars · Default: `114` |
| `XM.GENERAL.PRE_WEIGH_SLIP_FORMAT` | `RW` | `5.1+` | **Formato recibo pre-peso** *(XM General Pre-Weigh Slip Format)* | `numeric` (def: `115`) | Rango: `1-200` · Máx: `3` chars · Default: `115` |
| `XM.GENERAL.ADDLABEL_BATCHFORMAT` | `RW` | `5.1+` | **Añadir formato de lote de etiquetas** *(XM General Add Label Batch Format)* | `numeric` (def: `0`) | Rango: `0-99` · Máx: `2` chars · Default: `0` |
| `XM.GENERAL.CONTROL_RECEIPT_FORMAT` | `RW` | `5.1+` | **Formato comprobante de control** *(XM General Control Receipt Format)* | `numeric` (def: `116`) | Rango: `1-200` · Máx: `3` chars · Default: `116` |
| `XM.GENERAL.STOCK_LABEL_FORMAT` | `RW` | `5.1+` | **Formato etiqueta de existencias** *(XM General Stock Label Format)* | `numeric` (def: `117`) | Rango: `1-200` · Máx: `3` chars · Default: `117` |

### Fechas (`Dates`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `XM.GENERAL.TIME_FORMAT` | `RW` | `5.1+` | **Formato de hora** *(XM General Time Format)* | `string` (def: `%H:%M`) | Máx: `200` chars · Default: `%H:%M` |
| `XM.GENERAL.DATE_FORMAT_STR` | `RW` | `5.1+` | **Línea formato de fecha** *(XM General Date Format String)* | `string` (def: `%d-%m-%y`) | Máx: `200` chars · Default: `%d-%m-%y` |
| `XM.GENERAL.LATE_PACK` | `RW` | `5.1+` | **Embalaje tarde** *(XM General Late Packing)* | `numeric` (def: `0`) | Rango: `0-23` · Máx: `2` chars · Default: `0` |

### Código de barras (`Barcoding`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `XM.GENERAL.RECEIPT_BARCODE_ON` | `RW` | `5.1+` | **Código de barras recibo Enc** *(XM General Receipt Barcode On)* | `flag` (def: `0`) | <ul><li><code>0</code>: No</li><li><code>1</code>: Sí</li></ul> |
| `XM.GENERAL.RECEIPT_BARCODE` | `RW` | `5.1+` | **Formato código de barras Recibo** *(XM General Receipt Barcode Format)* | `numeric` (def: `9`) | Rango: `1-32` · Máx: `2` chars · Default: `9` |
| `XM.GENERAL.SUBTOTAL_RECEIPT_BARCODE` | `RW` | `5.1+` | **Control código de barras recibo de subtotal** *(XM General Subtotal Receipt Barcode Control)* | `flag` (def: `0`) | <ul><li><code>0</code>: No</li><li><code>1</code>: Sí</li></ul> |
| `XM.GENERAL.SUBTOTAL_RECEIPT_BARCODE_FORMAT` | `RW` | `5.1+` | **Formato código de barras recibo de subtotal** *(XM General Subtotal Receipt Barcode Format)* | `numeric` (def: `10`) | Rango: `1-32` · Máx: `2` chars · Default: `10` |
| `XM.GENERAL.TALON_BARCODE_ON` | `RW` | `5.1+` | **Código de barras talón Enc** *(XM General Talon Barcode On)* | `flag` (def: `0`) | <ul><li><code>0</code>: No</li><li><code>1</code>: Sí</li></ul> |
| `XM.GENERAL.TALON_BARCODE_FORMAT` | `RW` | `5.1+` | **Formato código de barras talón** *(XM General Talon Barcode Format)* | `numeric` (def: `9`) | Rango: `1-32` · Máx: `2` chars · Default: `9` |
| `XM.GENERAL.ADDLABEL_BARCODE` | `RW` | `5.1+` | **Añadir formato código de barras etiqueta** *(XM General Add Label Barcode Format)* | `numeric` (def: `8`) | Rango: `1-32` · Máx: `2` chars · Default: `8` |
| `XM.GENERAL.SCANANDGO` | `RW` | `5.1+` | **Auto escaneado de código de barras** *(XM General ScanAndGo)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |

---

## 3. Impresoras Locales (`LPC`, `PTR`), Reloj (`DT`), Reinicio (`REB`) y Modos (`MODES`)

### 3.1 Configuración de Impresora Local (`LPC`)

**Acciones wire (`XtraDataPort` TCP `3002`):** `LPC:DELETE`, `LPC:DELETEONE`, `LPC:READ`, `LPC:READONE`, `LPC:WRITE`

**Llave primaria:** `PID` (F1)


### General (`None`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `PID` | `RW` | `5.1+` | **ID impresora** *(Printer Id)* | `numeric` (def: `1`) | Rango: `1-999999` · Máx: `6` chars · Default: `1` |
| `ZPLCFG` | `RW` | `5.1+` | **Configuración de ZPL (Lenguaje de Programación Zebra)** *(ZPL Configuration)* | `string` | Máx: `255` chars |

### Configuración de impresora (`Printer Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `LDT` | `RW` | `5.1+` | **Detección de etiqueta** *(Label Detect)* | `flag` (def: `1`) | <ul><li><code>0</code>: No</li><li><code>1</code>: Sí</li></ul> |

### Labelling Configuration (`Labelling Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `LTYCSM` | `RW` | `5.1+` | **Tipo de etiqueta** *(Label Type)* | `flag` (def: `0`) | <ul><li><code>0</code>: Separado</li><li><code>1</code>: Continuo</li></ul> |
| `PRW` | `RW` | `5.1+` | **Ancho de rollo de papel** *(Paper Roll Width)* | `numeric2dp` (def: `5800`) | Rango: `0-99999` · Máx: `5` chars · Default: `5800` |

### Printing Configuration (`Printing Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `CONBWC` | `RW` | `5.3+` | **Control de enrollado inverso de papel continuo** *(Continuous Paper Backwind Control)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |

### 3.2 Registro de Impresoras (`PTR`)

**Acciones wire (`XtraDataPort` TCP `3002`):** `PTR:DELETE`, `PTR:DELETEONE`, `PTR:READ`, `PTR:READONE`, `PTR:WRITE`

**Llave primaria:** `PID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `PID` | `RW` | `5.1+` | **ID impresora** *(Printer Id)* | `numeric` (def: `1`) | Rango: `1-999999` · Máx: `6` chars · Default: `1` |
| `PD` | `RW` | `5.1+` | **Descripción de impresora** *(Printer Description)* | `string` | Máx: `250` chars |

### 3.3 Reloj de la Báscula (`DT`), Reinicio (`REB`), Asset (`ASSET`) y Diagnóstico (`DIAG`)

| Tabla | Acciones | Campos | Notas |
|-------|----------|--------|-------|
| `DT` | `DT:READONE`, `DT:WRITE` | `DT` (`DateTime`), `TSRC` (`0`/`1`), `TZOFF` (`-23..23`) | Formato `DateTime` verificado en `MxiComponents.jar` (`ValueDateTime`): `yyyy-MM-dd'T'HH:mm:ss.SSSZ` (ej. `2026-12-06T23:45:00.000-0600`). |
| `REB` | `REB:WRITE` | `RT` (`0`, `1`, `2`) | Reinicio remoto (`0` = arranque en caliente / aplicación, `1` = reinicio sistema, `2` = apagado/reset según firmware). |
| `ASSET` | `ASSET:READONE` | `CLOB` (XML hasta 50,000 chars) | Inventario de hardware, versiones de firmware, placa, impresora y licencias. |
| `DIAG` | `DIAG:READONE` | Diagnósticos internos | Estado de salud/diagnóstico de subsistemas. |
| `NETMAP` / `NETSTAT` | `READ` | Topología y estado de red | Mapa de pares ISC y estado de enlace. |

### 3.4 Modos de Operación (`MODES` — solo Schema `5.3+`)

**Acciones wire (`XtraDataPort` TCP `3002`):** `MODES:DELETE`, `MODES:DELETEONE`, `MODES:READ`, `MODES:WRITE`

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `MOID` | `RW` | `5.3+` | **ID de Modo de funcionamiento de la máquina** *(Machine Operating Mode ID)* | `numeric` (def: `1`) | Rango: `1-12` · Máx: `2` chars · Default: `1` |
| `DESC` | `RW` | `5.3+` | **Descripción** *(Description)* | `string` | Máx: `250` chars |
| `BMLM` | `RW` | `5.3+` | **Modo máquina base** *(Base Machine Mode)* | `flag` (def: `0`) | <ul><li><code>0</code>: Etiqueta</li><li><code>1</code>: Recibo</li><li><code>2</code>: Modo de recibo a disposición</li><li><code>3</code>: Modo Agregar</li><li><code>4</code>: Modo de Autoservicio</li><li><code>5</code>: Modo stock</li></ul> |
| `PTM` | `RW` | `5.3+` | **Modo de Impresión** *(Print Mode)* | `flag` (def: `0`) | <ul><li><code>0</code>: Bajo petición</li><li><code>1</code>: Inmediato</li><li><code>2</code>: Pre-envasado</li></ul> |
| `POSM` | `RW` | `5.3+` | **Modo PoS** *(PoS Mode)* | `flag` (def: `0`) | <ul><li><code>0</code>: No</li><li><code>1</code>: Sí</li></ul> |
| `SOPR` | `RW` | `5.3+` | **Un solo operador** *(Single Operator)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `OKY` | `RW` | `5.3+` | **Llaves de operador** *(Operator Keys)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivar</li><li><code>1</code>: Activar</li></ul> |
| `ORID` | `RW` | `5.3+` | **ID del papel de operador** *(Operator Role ID)* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |

---

## 4. Catálogos de Productos y Maestros

### 4.1 Catálogo de Productos (`PLU`)

Llave compuesta `DID` (`1..999999`) + `PLU` (`1..99999999999999`). A diferencia de XS (`DID` inicia en `0` y `PLU` tiene máx. 13 dígitos), en XTi `DID` inicia en `1`, la tara se guarda directa en gramos (`CTV`), existen 12 áreas de texto (`GPTA1..12`) y texto de botón táctil (`DBT`). Para cambio de precio seguro: `PLU:READONE` + parchear `P1`/`P2FS` + `PLU:WRITE`.

**Acciones wire (`XtraDataPort` TCP `3002`):** `PLU:DELETE`, `PLU:DELETEONE`, `PLU:READ`, `PLU:READONE`, `PLU:WRITE`

**Llave primaria:** `PLU` (F2), `DID` (F1)


### Base Item quick view (`Base Item quick view`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `GPTA1` | `RW` | `5.1+` | **Zona de texto (1)** *(Text Area (1))* | `text` | Máx: `2500` chars |
| `CTV` | `RW` | `5.1+` | **Valor de tara del recipiente (kg)** *(Container Tare Value)* | `weight` (def: `0`) | Rango: `0-300000` · Máx: `6` chars · Default: `0` |
| `CP` | `RW` | `5.1+` | **Precio de coste** *(Cost Price)* | `unitvalue` (def: `0`) | Rango: `0-99999999` · Máx: `8` chars · Default: `0` |
| `DYT` | `RW` | `5.1+` | **Visualizar texto** *(Display Text)* | `string` | Máx: `2000` chars |
| `EAN` | `RW` | `5.1+` | **Código europeo de art. EAN** *(EAN Code)* | `string` | Máx: `14` chars |
| `GTIN` | `RW` | `5.1+` | **GTIN** | `numeric` (def: `0`) | Rango: `0-99999999999999` · Máx: `14` chars · Default: `0` |
| `P1` | `RW` | `5.1+` | **Precio de venta** *(Retail Price (1st))* | `unitvalue` (def: `0`) | Rango: `0-99999999` · Máx: `8` chars · Default: `0` |
| `PLU` | `RW` | `5.1+` | **Número de PLU** *(PLU Number)* | `numeric` (def: `1`) | Rango: `1-99999999999999` · Máx: `14` chars · Default: `1` |
| `DID` | `RW` | `5.1+` | **ID de departamento** *(Department ID)* | `numeric` (def: `1`) | Rango: `1-999999` · Máx: `6` chars · Default: `1` |
| `PT` | `RW` | `5.1+` | **Tipo de producto** *(Product Type)* | `flag` (def: `0`) | <ul><li><code>0</code>: Por Peso</li><li><code>1</code>: Por Recuento</li><li><code>4</code>: Peso fijo (precio total)</li><li><code>6</code>: Por volumen</li></ul> |
| `MARG` | `RW` | `5.1+` | **Margen** *(Margin)* | `percentage` (def: `0`) | Rango: `(100000)-10000` · Máx: `6` chars · Default: `0` |

### Configuración (`Configuration`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `BID` | `RW` | `5.1+` | **ID de formato de código de barras** *(Barcode Format ID)* | `numeric` (def: `0`) | Rango: `0-32` · Máx: `2` chars · Default: `0` |
| `OSM` | `RW` | `5.1+` | **Anular modo rebajas** *(Override Sales Mode)* | `numeric` (def: `34`) | <ul><li><code>0</code>: Ventas</li><li><code>25</code>: Operación de devolución</li><li><code>33</code>: Operación de reembolso</li><li><code>34</code>: El modo de la báscula</li></ul> |

### Fechas (`Dates`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `DO1` | `RW` | `5.1+` | **Ajuste de fecha (1)** *(Date Offset (1))* | `numeric` (def: `0`) | Rango: `0-999` · Máx: `3` chars · Default: `0` |
| `DO2` | `RW` | `5.1+` | **Ajuste de fecha (2)** *(Date Offset (2))* | `numeric` (def: `0`) | Rango: `0-999` · Máx: `3` chars · Default: `0` |
| `DO3` | `RW` | `5.1+` | **Ajuste de fecha (3)** *(Date Offset (3))* | `numeric` (def: `0`) | Rango: `0-999` · Máx: `3` chars · Default: `0` |
| `DPC1` | `RW` | `5.1+` | **Control de impresión de fecha (1)** *(Date Print Control (1))* | `flag` (def: `0`) | <ul><li><code>0</code>: Dias</li><li><code>1</code>: Meses</li><li><code>2</code>: Horas</li><li><code>3</code>: Desactivar impresión de fecha</li></ul> |
| `DPC2` | `RW` | `5.1+` | **Control de impresión de fecha (2)** *(Date Print Control (2))* | `flag` (def: `0`) | <ul><li><code>0</code>: Dias</li><li><code>1</code>: Meses</li><li><code>2</code>: Horas</li><li><code>3</code>: Desactivar impresión de fecha</li></ul> |
| `DPC3` | `RW` | `5.1+` | **Control de impresión de fecha (3)** *(Date Print Control (3))* | `flag` (def: `0`) | <ul><li><code>0</code>: Dias</li><li><code>1</code>: Meses</li><li><code>2</code>: Horas</li><li><code>3</code>: Desactivar impresión de fecha</li></ul> |

### Texto (`Text`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `GPTA3` | `RW` | `5.1+` | **Zona de texto (3)** *(Text Area (3))* | `text` | Máx: `2500` chars |
| `GPTA4` | `RW` | `5.1+` | **Zona de texto (4)** *(Text Area (4))* | `text` | Máx: `2500` chars |
| `STRID1` | `RW` | `5.1+` | **ID de mensaje (1)** *(Message ID (1))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STRID10` | `RW` | `5.1+` | **ID de mensaje (10)** *(Message ID (10))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STRID2` | `RW` | `5.1+` | **ID de mensaje (2)** *(Message ID (2))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STRID3` | `RW` | `5.1+` | **ID de mensaje (3)** *(Message ID (3))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STRID4` | `RW` | `5.1+` | **ID de mensaje (4)** *(Message ID (4))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STRID5` | `RW` | `5.1+` | **ID de mensaje (5)** *(Message ID (5))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STRID6` | `RW` | `5.1+` | **ID de mensaje (6)** *(Message ID (6))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STRID7` | `RW` | `5.1+` | **ID de mensaje (7)** *(Message ID (7))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STRID8` | `RW` | `5.1+` | **ID de mensaje (8)** *(Message ID (8))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `STRID9` | `RW` | `5.1+` | **ID de mensaje (9)** *(Message ID (9))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `GPTA10` | `RW` | `5.1+` | **Zona de texto (10)** *(Text Area (10))* | `text` | Máx: `2500` chars |
| `GPTA11` | `RW` | `5.1+` | **Zona de texto (11)** *(Text Area (11))* | `text` | Máx: `2500` chars |
| `GPTA12` | `RW` | `5.1+` | **Zona de texto (12)** *(Text Area (12))* | `text` | Máx: `2500` chars |
| `GPTA7` | `RW` | `5.1+` | **Zona de texto (7)** *(Text Area (7))* | `text` | Máx: `2500` chars |
| `GPTA8` | `RW` | `5.1+` | **Zona de texto (8)** *(Text Area (8))* | `text` | Máx: `2500` chars |
| `GPTA9` | `RW` | `5.1+` | **Zona de texto (9)** *(Text Area (9))* | `text` | Máx: `2500` chars |
| `STTID1` | `RW` | `5.1+` | **ID de categoría de mensaje (1)** *(Message Category ID (1))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STTID2` | `RW` | `5.1+` | **ID de categoría de mensaje (2)** *(Message Category ID (2))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STTID3` | `RW` | `5.1+` | **ID de categoría de mensaje (3)** *(Message Category ID (3))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STTID4` | `RW` | `5.1+` | **ID de categoría de mensaje (4)** *(Message Category ID (4))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STTID5` | `RW` | `5.1+` | **ID de categoría de mensaje (5)** *(Message Category ID (5))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STTID6` | `RW` | `5.1+` | **ID de categoría de mensaje (6)** *(Message Category ID (6))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STTID7` | `RW` | `5.1+` | **ID de categoría de mensaje (7)** *(Message Category ID (7))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STTID8` | `RW` | `5.1+` | **ID de categoría de mensaje (8)** *(Message Category ID (8))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STTID9` | `RW` | `5.1+` | **ID de categoría de mensaje (9)** *(Message Category ID (9))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `STTID10` | `RW` | `5.1+` | **ID de categoría de mensaje (10)** *(Message Category ID (10))* | `numeric` (def: `14`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `GPTA5` | `RW` | `5.1+` | **Área de texto (Descripción tamaño 5 porciones)** *(Text Area (5 Serving Size Description))* | `text` | Máx: `2500` chars |
| `GPTA6` | `RW` | `5.1+` | **Área de texto (6 porciones por descripción)** *(Text Area (6 Servings Per Description))* | `text` | Máx: `2500` chars |

### Promoción (`Promotion`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `DSID1` | `RW` | `5.1+` | **ID de descuento (1)** *(Discount ID (1))* | `numeric` (def: `0`) | Rango: `0-20` · Máx: `2` chars · Default: `0` |
| `DSID2` | `RW` | `5.1+` | **ID de descuento (2)** *(Discount ID (2))* | `numeric` (def: `0`) | Rango: `0-20` · Máx: `2` chars · Default: `0` |
| `DSID3` | `RW` | `5.1+` | **ID de descuento (3)** *(Discount ID (3))* | `numeric` (def: `0`) | Rango: `0-20` · Máx: `2` chars · Default: `0` |
| `DPT1` | `RW` | `5.1+` | **Porcentaje de descuento (1)** *(Discount Percentage (1))* | `percentage` (def: `0`) | Rango: `0-9999` · Máx: `4` chars · Default: `0` |
| `IF1` | `RW` | `5.1+` | **Artículos gratis (1)** *(Items Free (1))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `PLUDT` | `RW` | `5.1+` | **Tipo de descuento ART** *(ITEM Discount Type)* | `flag` (def: `1`) | <ul><li><code>1</code>: Valor del porcentaje</li><li><code>2</code>: Valor monetario</li></ul> |
| `PC` | `RW` | `5.1+` | **Control de Promoción** *(Promotion Control)* | `flag` (def: `0`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `PRT` | `RW` | `5.1+` | **Tipo de Promoción** *(Promotion Type)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Descuento de precio</li><li><code>2</code>: Artículo gratis</li><li><code>3</code>: Peso gratis</li><li><code>4</code>: Rebaja.</li><li><code>11</code>: Descuento (precio total)</li></ul> |
| `P2FS` | `RW` | `5.1+` | **Precio de venta (2º/precio alternativo de cliente habitual)** *(Retail Price (2nd / Freq Shopper Alternate Price))* | `unitvalue` (def: `0`) | Rango: `0-99999999` · Máx: `8` chars · Default: `0` |
| `TPID` | `RW` | `5.1+` | **ID de Período de Tiempo** *(Time Period ID)* | `numeric` (def: `0`) | Rango: `0-99` · Máx: `2` chars · Default: `0` |
| `WF1` | `RW` | `5.1+` | **Peso gratis (1)** *(Weight Free (1))* | `weight` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `DAMO1` | `RW` | `5.1+` | **Importe del descuento (1)** *(Discount Amount Money Off (1))* | `value` (def: `0`) | Rango: `0-99999999` · Máx: `8` chars · Default: `0` |
| `WBQ1` | `RW` | `5.1+` | **Cantidad de Nivel de Peso (1)** *(Weight Break Quantity (1))* | `weight` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `WBQ2` | `RW` | `5.1+` | **Cantidad de Nivel de Peso (2)** *(Weight Break Quantity (2))* | `weight` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `WBQ3` | `RW` | `5.1+` | **Cantidad de Nivel de Peso (3)** *(Weight Break Quantity (3))* | `weight` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `IBQ1` | `RW` | `5.1+` | **Cantidad de Nivel de Art. (1)** *(Item Break Quantity (1))* | `numeric` (def: `0`) | Rango: `0-999` · Máx: `3` chars · Default: `0` |
| `IBQ2` | `RW` | `5.1+` | **Cantidad de Nivel de Art. (2)** *(Item Break Quantity (2))* | `numeric` (def: `0`) | Rango: `0-999` · Máx: `3` chars · Default: `0` |
| `IBQ3` | `RW` | `5.1+` | **Cantidad de Nivel de Art. (3)** *(Item Break Quantity (3))* | `numeric` (def: `0`) | Rango: `0-999` · Máx: `3` chars · Default: `0` |
| `DAMO2` | `RW` | `5.1+` | **Importe del descuento (2)** *(Discount Amount Money Off (2))* | `value` (def: `0`) | Rango: `0-99999999` · Máx: `8` chars · Default: `0` |
| `DAMO3` | `RW` | `5.1+` | **Importe del descuento (3)** *(Discount Amount Money Off (3))* | `value` (def: `0`) | Rango: `0-99999999` · Máx: `8` chars · Default: `0` |
| `DPT2` | `RW` | `5.1+` | **Porcentaje de descuento (2)** *(Discount Percentage (2))* | `percentage` (def: `0`) | Rango: `0-9999` · Máx: `4` chars · Default: `0` |
| `DPT3` | `RW` | `5.1+` | **Porcentaje de descuento (3)** *(Discount Percentage (3))* | `percentage` (def: `0`) | Rango: `0-9999` · Máx: `4` chars · Default: `0` |
| `PB1` | `RW` | `5.1+` | **Precio de venta (nivel 1)** *(Retail Price (Break 1))* | `unitvalue` (def: `0`) | Rango: `0-99999999` · Máx: `8` chars · Default: `0` |
| `PB2` | `RW` | `5.1+` | **Precio de venta (nivel 2)** *(Retail Price (Break 2))* | `unitvalue` (def: `0`) | Rango: `0-99999999` · Máx: `8` chars · Default: `0` |
| `PB3` | `RW` | `5.1+` | **Precio de venta (nivel 3)** *(Retail Price (Break 3))* | `unitvalue` (def: `0`) | Rango: `0-99999999` · Máx: `8` chars · Default: `0` |
| `IF2` | `RW` | `5.1+` | **Artículos gratis (2)** *(Items Free (2))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `IF3` | `RW` | `5.1+` | **Artículos gratis (3)** *(Items Free (3))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `WF2` | `RW` | `5.1+` | **Peso gratis (2)** *(Weight Free (2))* | `weight` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `WF3` | `RW` | `5.1+` | **Peso gratis (3)** *(Weight Free (3))* | `weight` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `PDIDPV` | `RW` | `5.1` | **Impresión de ID de datos (recibo promocional)** *(Print Data ID (Promotion Voucher))* | `numeric` (def: `0`) | Rango: `0-99` · Máx: `2` chars · Default: `0` |
| `PVID` | `RW` | `5.3+` | **ID de recibo de promoción** *(Promotion Voucher Id)* | `numeric` (def: `0`) | Rango: `0-99` · Máx: `2` chars · Default: `0` |

### Artículo de base (`Base Item`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `DBT` | `RW` | `5.1+` | **Visualizar texto del botón** *(Display Button Text)* | `string` | Máx: `250` chars |
| `GPTA2` | `RW` | `5.1+` | **Zona de texto (2)** *(Text Area (2))* | `text` | Máx: `2500` chars |
| `LGID` | `RW` | `5.1+` | **ID de Grupo** *(Group ID)* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `PLUS` | `RW` | `5.3+` | **Estado del ART** *(Item Status)* | `flag` (def: `0`) | <ul><li><code>0</code>: Activo</li><li><code>1</code>: Suspendido</li></ul> |

### Pesaje (`Weighing`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `NWID` | `RW` | `5.1+` | **ID de peso nominal** *(Nominal Weight ID)* | `numeric` (def: `0`) | Rango: `0-99` · Máx: `2` chars · Default: `0` |
| `NWV` | `RW` | `5.1+` | **Valor del peso nominal** *(Nominal Weight Value)* | `netweight` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `FT` | `RW` | `5.1+` | **Tara forzosa** *(Forced Tare)* | `flag` (def: `0`) | <ul><li><code>0</code>: Sin restricciones</li><li><code>1</code>: Siempre deberá seleccionarse una tara</li><li><code>2</code>: No podrá sustituirse una tara manual por una tara de artículo</li></ul> |
| `NV` | `RW` | `5.1+` | **Volumen nominal** *(Nominal Volume)* | `numeric` (def: `0`) | Rango: `0-65000` · Máx: `5` chars · Default: `0` |

### Etiquetado (`Labelling`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `PFID` | `RW` | `5.1+` | **ID del formato de impresión** *(Print Format ID)* | `numeric` (def: `0`) | Rango: `0-120` · Máx: `3` chars · Default: `0` |
| `PDIDIV` | `RW` | `5.1+` | **Recibo Informativo** *(Print Data ID (Information Voucher))* | `numeric` (def: `0`) | Rango: `0-99` · Máx: `2` chars · Default: `0` |

### Fijación de precio (`Pricing`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `TXID1` | `RW` | `5.1+` | **ID de tipo de impuesto 1** *(Tax Rate ID (Primary))* | `numeric` (def: `0`) | Rango: `0-9` · Máx: `2` chars · Default: `0` |
| `TXID2` | `RW` | `5.1+` | **ID de tipo de impuesto 2** *(Tax Rate ID (Secondary))* | `numeric` (def: `0`) | Rango: `0-9` · Máx: `2` chars · Default: `0` |
| `PMN` | `RW` | `5.1+` | **Multiplicador del modificador de precio** *(Price Modifier Multiplier)* | `numeric` (def: `1`) | Rango: `1-99` · Máx: `2` chars · Default: `1` |
| `PMD` | `RW` | `5.1+` | **Divisor del modificador de precio** *(Price Modifier Divider)* | `numeric` (def: `1`) | <ul><li><code>1</code>: Dividir por 1</li><li><code>4</code>: Dividir por 4</li><li><code>10</code>: Dividir por 10</li></ul> |

### 4.2 Departamentos (`DEPT`)

En XTi los departamentos inician en `DID = 1` (hasta `999999`) y admiten imagen/icono asociado (`MEID`).

**Acciones wire (`XtraDataPort` TCP `3002`):** `DEPT:DELETE`, `DEPT:DELETEONE`, `DEPT:READ`, `DEPT:READONE`, `DEPT:WRITE`

**Llave primaria:** `DID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `DID` | `RW` | `5.1+` | **ID de departamento** *(Department ID)* | `numeric` (def: `1`) | Rango: `1-999999` · Máx: `6` chars · Default: `1` |
| `DESC` | `RW` | `5.1+` | **Descripción** *(Description)* | `string` | Máx: `250` chars |
| `MEID` | `RW` | `5.1+` | **ID de medios** *(Media ID)* | `string` | Máx: `256` chars |

### 4.3 Grupos de PLU (`PLUGRP`)

Categorización lógica de productos (`LGID` en `PLU`).

**Acciones wire (`XtraDataPort` TCP `3002`):** `PLUGRP:DELETE`, `PLUGRP:DELETEONE`, `PLUGRP:READ`, `PLUGRP:READONE`, `PLUGRP:WRITE`

**Llave primaria:** `LGID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `LGID` | `RW` | `5.1+` | **ID de Grupo** *(Group ID)* | `numeric` (def: `1`) | Rango: `1-999999` · Máx: `6` chars · Default: `1` |
| `LGIDPG` | `RW` | `5.1+` | **Grupo principal** *(Group ID (Parent Group))* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `DESC` | `RW` | `5.1+` | **Descripción** *(Description)* | `string` | Máx: `20` chars |
| `MEID` | `RW` | `5.1+` | **ID de medios** *(Media ID)* | `string` | Máx: `256` chars |
| `ORID` | `RW` | `5.1+` | **ID del papel de operador** *(Operator Role ID)* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |

### 4.4 Taras / Contenedores (`CONT`) y Tara Proporcional (`PTARE`)

Aunque `PLU` soporta tara directa en gramos (`CTV`), XTi también mantiene la tabla de contenedores `CONT` (`CID` `1..39`, peso en gramos `CTV`) y enlace `CONTINPLU`.

**Acciones wire (`XtraDataPort` TCP `3002`):** `CONT:DELETE`, `CONT:DELETEONE`, `CONT:READ`, `CONT:READONE`, `CONT:WRITE`

**Llave primaria:** `CID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `CTV` | `RW` | `5.1+` | **Valor de tara del recipiente (kg)** *(Container Tare Value)* | `weight` (def: `0`) | Rango: `0-300000` · Máx: `6` chars · Default: `0` |
| `CID` | `RW` | `5.1+` | **ID recipiente** *(Container ID)* | `numeric` (def: `1`) | Rango: `1-39` · Máx: `2` chars · Default: `1` |
| `DESC` | `RW` | `5.1+` | **Descripción** *(Description)* | `string` | Máx: `250` chars |

### 4.5 Impuestos (`TAX`)

Tasas impositivas (`TXID` `1..9`). El campo `TR` almacena el porcentaje en milésimas/centésimas según precisión del esquema (`0..99999`).

**Acciones wire (`XtraDataPort` TCP `3002`):** `TAX:DELETE`, `TAX:DELETEONE`, `TAX:READ`, `TAX:READONE`, `TAX:WRITE`

**Llave primaria:** `TXID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `TR` | `RW` | `5.1+` | **Tipo de impuesto** *(Tax Rate)* | `percentage` (def: `0`) | Rango: `0-99999` · Máx: `5` chars · Default: `0` |
| `DESC` | `RW` | `5.1+` | **Descripción** *(Description)* | `string` | Máx: `250` chars |
| `TXID` | `RW` | `5.1+` | **ID de Tipo impositivo** *(Tax Rate ID)* | `numeric` (def: `1`) | Rango: `1-9` · Máx: `1` chars · Default: `1` |

### 4.6 Códigos de Barras (`BCODE`)

En XTi los formatos de código de barras NO son structs binarios como en XS: `BFD` contiene una **plantilla de expresión** evaluada por la báscula (ver ejemplos reales abajo).

**Acciones wire (`XtraDataPort` TCP `3002`):** `BCODE:DELETE`, `BCODE:DELETEONE`, `BCODE:READ`, `BCODE:READONE`, `BCODE:WRITE`

**Llave primaria:** `BID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `BPD` | `RW` | `5.1+` | **Divisor de precio del código de barras** *(Barcode Price Divider)* | `numeric` (def: `1`) | <ul><li><code>1</code>: X1</li><li><code>10</code>: X10</li><li><code>100</code>: X100</li></ul> |
| `BFD` | `RW` | `5.1+` | **Definición del formato del código de barras** *(Barcode Format Definition)* | `string` | Máx: `2000` chars |
| `DESC` | `RW` | `5.1+` | **Descripción** *(Description)* | `string` | Máx: `250` chars |
| `BID` | `RW` | `5.1+` | **ID de formato de código de barras** *(Barcode Format ID)* | `numeric` (def: `1`) | Rango: `1-32` · Máx: `2` chars · Default: `1` |
| `BT` | `RW` | `5.1+` | **Tipo de código de barras** *(Barcode Type)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Ean13</li><li><code>1</code>: Upc12</li><li><code>2</code>: Upc13</li><li><code>3</code>: Ean8</li><li><code>5</code>: Ean128</li><li><code>6</code>: Código 128</li><li><code>7</code>: Código 39</li><li><code>8</code>: Itf14</li><li><code>9</code>: Código 39 extendido</li><li><code>10</code>: Pdf417 Texto</li><li><code>11</code>: Pdf417 Ai</li><li><code>12</code>: Barra de datos Gs1 ampliada</li><li><code>13</code>: Barra de datos Gs1 14</li><li><code>14</code>: Barra de datos (Databar) Gs1 - 14, limitada</li><li><code>15</code>: Barra de datos (Databar) Gs1 expandida</li><li><code>16</code>: Ean14</li><li><code>17</code>: (QR) Respuesta rápida</li><li><code>18</code>: Micro QR</li></ul> |
| `BMC` | `RW` | `5.3+` | **Control de medio del código de barras** *(Barcode Media Control)* | `flag` (def: `1`) | <ul><li><code>1</code>: Imprimir sólo el código de barras en recibo</li><li><code>2</code>: Imprimir sólo el código de barras en talón</li><li><code>3</code>: Imprimir sólo el código de barras en etiqueta</li><li><code>4</code>: Imprimir código de barras solo en cupón promocional</li></ul> |

#### Ejemplos reales de plantillas `BFD` (`DatabaseDefaults_XM SERIES_5.1.0.0.xml`)

| `BID` | `BT` | `BPD` | Descripción | Plantilla `BFD` |
|:-----:|:----:|:-----:|-------------|-----------------|
| `1` | `0` | `1` | Label 4 Art, 5 Price, Verifier | `02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%` |
| `2` | `0` | `1` | Label 4 Art, 5 Price, No Verifier | `02%%+.PLU_EAN!X2,4!T4!AR,4,0%%0%%+.TRNLN_TP!T5!AR,5,0!FB%%` |
| `3` | `0` | `1` | Label 5 Art, 4 Price, Verifier | `02%%+.PLU_EAN!X2,5!T5!AR,5,0%%%%+.TRNLN_TP!T4!AR,4,0!FB!PV%%` |
| `4` | `0` | `1` | Label 5 Art, 4 Price, No Verifier | `02%%+.PLU_EAN!X2,5!T5!AR,5,0%%0%%+.TRNLN_TP!T4!AR,4,0!FB%%` |
| `5` | `5` | `1` | Passport Format 1 | `%%+.TRACE_OCRTEXT1%%` |
| `6` | `5` | `1` | Passport Format 2 | `%%+.TRACE_OCRTEXT2%%` |
| `7` | `5` | `1` | Passport Format 3 | `%%+.TRACE_OCRTEXT3%%` |
| `8` | `0` | `1` | Add label single item | `02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRN_TTA!T5!AR,5,0!FB!PV%%` |
| `9` | `0` | `1` | Receipt format | `02%%+MACH[].MIDS!T5!AR,5,0%%%%+.TRN_TTA!T4!AR,4,0!FB!PV%%` |
| `10` | `0` | `1` | Subtotal  receipt | `29%%+.TRN_CN!T10!AR,10,0%%` |

### 4.7 Formatos de Etiqueta (`LFMT`) y Datos de Impresión (`PRND`)

En XTi las etiquetas son archivos **XML `<SCALE_LABEL>`** (extensión `.awx` en MXBusiness) con unidades en `0.1 mm`, fuentes TrueType (`DejaVu Sans`), `<SECTIONS>` y `<FIELDS>`. Se transfieren mediante `CLOB` + `CLOBFILE`.

**Acciones wire (`XtraDataPort` TCP `3002`):** `LFMT:DELETEONE`, `LFMT:READ`, `LFMT:READONE`, `LFMT:WRITE`

**Llave primaria:** `PFID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `PFID` | `RW` | `5.1+` | **ID del formato de impresión** *(Print Format ID)* | `numeric` (def: `1`) | Rango: `1-99` · Máx: `2` chars · Default: `1` |
| `CLOBFILE` | `RW` | `5.1+` | **Nombre de archivo CLOB** *(CLOB Filename)* | `string` | Máx: `256` chars |
| `FT2` | `RW` | `5.1+` | **tipo de campos ((mx100))** *(Field Type ((Mx100)))* | `numeric` (def: `0`) | Rango: `0-999` · Máx: `3` chars · Default: `0` |
| `GAP` | `RW` | `5.1+` | **espacio** *(Gap)* | `numeric` (def: `0`) | Rango: `0-99999` · Máx: `5` chars · Default: `0` |

### 4.8 Mensajes / Textos Almacenados (`MSGN` y `MSG`)

Organizados en dos niveles: categorías (`MSGN`, llave `STTID`) y registros de texto (`MSG`, llave `STTID` + `STRID`, texto `ST1` hasta 2,500 caracteres).

**Acciones wire (`XtraDataPort` TCP `3002`):** `MSG:DELETE`, `MSG:DELETEONE`, `MSG:READ`, `MSG:READONE`, `MSG:WRITE`

**Llave primaria:** `STRID` (F2), `STTID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `ST1` | `RW` | `5.1+` | **Mensaje** *(Message)* | `text` | Máx: `2500` chars |
| `STRID` | `RW` | `5.1+` | **ID de mensaje** *(Message ID)* | `numeric` (def: `1`) | Rango: `1-999999` · Máx: `6` chars · Default: `1` |
| `STTID` | `RW` | `5.1+` | **ID de categoría de mensaje** *(Message Category ID)* | `numeric` (def: `1`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |

#### Categorías de Mensaje (`MSGN`)

**Acciones wire (`XtraDataPort` TCP `3002`):** `MSGN:DELETE`, `MSGN:DELETEONE`, `MSGN:READ`, `MSGN:READONE`, `MSGN:WRITE`

**Llave primaria:** `STTID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `STTID` | `RW` | `5.1+` | **ID de categoría de mensaje** *(Message Category ID)* | `numeric` (def: `1`) | <ul><li><code>1</code>: Texto de ingrediente</li><li><code>2</code>: Texto fecha</li><li><code>3</code>: Texto anuncio</li><li><code>4</code>: Mensaje adicional 1</li><li><code>5</code>: Mensaje adicional 2</li><li><code>6</code>: Mensaje adicional 3</li><li><code>7</code>: Mensaje emergente</li><li><code>8</code>: Mensaje cupón</li><li><code>9</code>: Mensaje gratis 1</li><li><code>10</code>: Mensaje gratis 2</li><li><code>11</code>: Mensaje gratis 3</li><li><code>12</code>: Mensaje gratis 4</li><li><code>13</code>: Mensaje gratis 5</li><li><code>14</code>: Mensaje de ventas</li><li><code>15</code>: Rastrear países ISO-3166</li><li><code>16</code>: Rastrear ref de matadero</li><li><code>17</code>: Rastrear ref de corte</li><li><code>18</code>: Rastrear categoría</li><li><code>19</code>: Rastrear raza</li><li><code>20</code>: Rastrear tipo</li><li><code>21</code>: Rastrear especie</li><li><code>22</code>: Mensajes de encabezado de recibo</li><li><code>23</code>: Mensajes pie de página de recibo</li><li><code>25</code>: Mensajes de nutrición</li><li><code>26</code>: Nombre de la tienda</li><li><code>27</code>: Motivo de ajuste</li><li><code>28</code>: Motivo de pago</li><li><code>29</code>: Motivo de devolución</li><li><code>30</code>: Motivo nulo</li><li><code>31</code>: Texto trazabilidad genérico</li><li><code>32</code>: Contenido</li><li><code>33</code>: Sugerencias al operador</li><li><code>34</code>: Varios</li><li><code>35</code>: Plantilla mensajes promocionales</li><li><code>36</code>: Alérgenos</li></ul> |
| `DESC` | `RW` | `5.1+` | **Descripción** *(Description)* | `string` | Máx: `250` chars |
| `MCT` | `RW` | `5.1+` | **Tipo de categoría de mensaje** *(Message Category Type)* | `numeric` (def: `10000`) | <ul><li><code>10000</code>: General</li><li><code>10001</code>: Etiqueta</li><li><code>10002</code>: Recibo</li><li><code>10003</code>: Seguimiento</li></ul> |

### 4.9 Operadores (`OPR`) y Roles de Seguridad (`ORL`)

A diferencia de XS (que usa `security_level` numérico `0..3`), XTi vincula cada operador a un **Rol** (`ORID` → tabla `ORL`), y los permisos del rol se definen en `FIR` (Functions In Role) y `MENUSEC`.

**Acciones wire (`XtraDataPort` TCP `3002`):** `OPR:DELETE`, `OPR:DELETEONE`, `OPR:READ`, `OPR:READONE`, `OPR:WRITE`

**Llave primaria:** `OPID` (F1)


### Identificación (`Identification`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `OPID` | `RW` | `5.1+` | **ID del operador** *(Operator ID)* | `numeric` (def: `1`) | Rango: `1-99` · Máx: `2` chars · Default: `1` |
| `ONM` | `RW` | `5.1+` | **Nombre del operador** *(Operator Name)* | `string` | Máx: `200` chars |

### General (`None`)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `OPIN` | `RW` | `5.1+` | **PIN del operador** *(Operator PIN)* | `nstring` (def: `""`) | Máx: `8` chars · Default: `""` |
| `ORID` | `RW` | `5.1+` | **ID del papel de operador** *(Operator Role ID)* | `numeric` (def: `1`) | Rango: `1-999999` · Máx: `6` chars · Default: `1` |
| `OS` | `RW` | `5.1+` | **Estado del operador** *(Operator Status)* | `flag` (def: `1`) | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| `OTM` | `RW` | `5.1+` | **Modo transacción de operador** *(Operator Transaction Mode)* | `flag` (def: `0`) | <ul><li><code>0</code>: Trading</li><li><code>1</code>: Formación</li></ul> |

#### Roles de Operador (`ORL`) y Permisos (`FIR`)

**Acciones wire (`XtraDataPort` TCP `3002`):** `ORL:DELETE`, `ORL:DELETEONE`, `ORL:READ`, `ORL:READONE`, `ORL:WRITE`

**Llave primaria:** `ORID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `ORID` | `RW` | `5.1+` | **ID del papel de operador** *(Operator Role ID)* | `numeric` (def: `1`) | Rango: `1-999999` · Máx: `6` chars · Default: `1` |
| `DESC` | `RW` | `5.1+` | **Descripción** *(Description)* | `string` | Máx: `250` chars |

> En los valores por defecto de MXBusiness (`DatabaseDefaults_XM SERIES_5.1.0.0.xml`), `ORID = 1` corresponde a `std operator`, `ORID = 2` a `Manager` y `ORID = 3` a `Supervisor/Admin`.

### 4.10 Teclados Táctiles (`DKYB`)

A diferencia de XS (teclas físicas de membrana por posición), XTi usa menús táctiles definidos en **XML `<menu>`** (extensión `.kbd`), con grilla `rows × columns`, colores, gradientes, fuentes, `media_id`, `operation_id`, `reference_1` y `reference_2`, enviados en `CLOB`/`CLOBFILE`.

**Acciones wire (`XtraDataPort` TCP `3002`):** `DKYB:DELETE`, `DKYB:DELETEONE`, `DKYB:READ`, `DKYB:READONE`, `DKYB:WRITE`

**Llave primaria:** `KID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `KID` | `RW` | `5.1+` | **ID de teclado** *(Keyboard ID)* | `numeric` (def: `0`) | Rango: `0-999999` · Máx: `6` chars · Default: `0` |
| `CLOB` | `RW` | `5.1+` | **CLOB (Teclado)** *(CLOB (Keyboard))* | `string` | Máx: `50000` chars |

### 4.11 Recursos Multimedia (`MEDIA`)

Imágenes/iconos y sonidos referenciados por `MEID` en departamentos, operadores, botones táctiles, encabezados y `PLUICONS`. El contenido binario viaja en el campo `BLOB` (bytes crudos sin codificación UTF-8).

**Acciones wire (`XtraDataPort` TCP `3002`):** `MEDIA:DELETE`, `MEDIA:DELETEONE`, `MEDIA:READ`, `MEDIA:READONE`, `MEDIA:WRITE`

**Llave primaria:** `MEID` (F1)

| Código | Modo | Esquema | Campo | Tipo / Default | Valores / Rango |
|:-------|:----:|:-------:|-------|----------------|-----------------|
| `DESC` | `RW` | `5.1+` | **Descripción** *(Description)* | `string` | Máx: `250` chars |
| `MEID` | `RW` | `5.1+` | **ID de medios** *(Media ID)* | `string` | Máx: `256` chars |
| `BLOB` | `RW` | `5.1+` | **Nombre de archivo** *(Blob)* | `blob` | Máx: `65000` chars |
| `RM` | `RO` | `5.1+` | **Leer medios reales** *(Read Actual Media)* | `numeric` (def: `0`) | <ul><li><code>0</code>: Solo sello de fecha</li><li><code>1</code>: Contenido de medios y sello de fecha</li></ul> |
| `HASH` | `RW` | `5.1+` | **Función “control” (HASH)** *(HASH)* | `string` | Máx: `32` chars |
| `MFE` | `RW` | `5.1+` | **Extensión de archivo multimedia** *(Media File Extension)* | `string` | Máx: `10` chars |
| `MSFNAME` | `RW` | `5.1+` | **Nombre de archivo** *(Media Source FileName)* | `filename` | Máx: `256` chars |
| `MEU1` | `RW` | `5.1+` | **Uso de medios** *(Media Usage)* | `flag` (def: `1`) | <ul><li><code>0</code>: Logo etiqueta</li><li><code>1</code>: Imagen botón</li><li><code>2</code>: Anuncio</li><li><code>3</code>: Logo de pantalla</li><li><code>4</code>: Medios para formación</li><li><code>5</code>: Audio</li></ul> |

---

## 5. Ventas, Totales y Transacciones en Vivo

XTi expone tanto **tablas de totales acumulados** (análogas a XS) como **transacciones individuales en vivo** (`TRN` / `TRNLN`). Todos los totales aceptan `READ` (y `DELETE` para corte/reinicio de periodo, usando `TP` = periodo).

| Tabla | Descripción | Acciones (`XtraDataPort`) | Llave / Filtros principales |
|-------|-------------|---------------------------|-----------------------------|
| `GTOT` | Gran Total (Grand Totals) | `READ, DELETE` | Periodo `TP` |
| `DTOT` | Totales por Departamento | `READ, DELETE` | `DID` (`F1`), Periodo `TP` |
| `LGTOT` | Totales por Grupo de PLU | `READ, DELETE` | `LGID` (`F1`), Periodo `TP` |
| `OTOT` | Totales por Operador | `READ, DELETE` | `OPID` (`F1`), Periodo `TP` |
| `OTOTSALES` | Ventas detalladas por Operador | `READ, DELETE` | `OPID`, Periodo `TP` |
| `MCTOT` | Totales por Máquina | `READ, DELETE` | `MID`, Periodo `TP` |
| `PLUTOT` | Totales por PLU | `READ, READANDDELETE, DELETEONE, DELETE` | `PLU` (`F1..T1`), `DID` (`F2..T2`), Periodo `TP` |
| `HTOT` | Totales por Hora | `READ, DELETE` | Hora, Periodo `TP` |
| `TAXTOT` | Totales por Impuesto | `READ, DELETE` | `TXID`, Periodo `TP` |
| `TRN` | Cabeceras de Transacciones en vivo | `READ, READONE, DELETEONE` | Número de transacción / fecha |
| `TRNLN` | Líneas de Transacción (artículos vendidos) | `READ` | Transacción padre + línea |
| `ALLTOT` | Lectura / borrado masivo de totales | `READ, READANDDELETE, DELETE` | Periodo `TP` |

- **`GTOT:READ` campos devueltos:** `CAG`, `MRDA`, `MRDC`, `NSC`, `OAG`, `OC`, `PPAG`, `RA`, `RC`, `RDSA`, `RFA`, `RFC`, `RTC`, `SA`, `SAG`, `SATR0`, `SATR1`, `SATR2`, `SATR3`, `SATR4`, `SATR5`, `SATR6`, `SATR7`, `SATR8`, `SATR9`, `TCG`, `TTRC`, `VA`, `VC`, `MID`, `SURC`
- **`DTOT:READ` campos devueltos:** `DID`, `CAG`, `CIG`, `PIG`, `PPAG`, `PWG`, `RA`, `RC`, `RIG`, `RTC`, `RWG`, `SAG`, `SIG`, `SWG`, `TCG`, `TTRC`, `CWG`, `CVG`
- **`OTOT:READ` campos devueltos:** `OPID`, `CAG`, `FLA`, `MRDA`, `MRDC`, `NSC`, `OA`, `OC`, `POA`, `POC`, `PPAG`, `PUA`, `PUC`, `RA`, `RC`, `RFA`, `RFC`, `RIC`, `ROA`, `RTC`, `SAG`, `TCG`, `TRA`, `TTRC`, `VA`, `VC`, `SURC`
- **`MCTOT:READ` campos devueltos:** `MID`, `CAG`, `FLA`, `HSE1`, `LCA`, `MRDA`, `MRDC`, `NSC`, `OA`, `OC`, `POA`, `POC`, `PPAG`, `PUA`, `PUC`, `RA`, `RC`, `RCPM1`, `RCPM10`, `RCPM11`, `RCPM12`, `RCPM13`, `RCPM14`, `RCPM15`, `RCPM2`, `RCPM3`, `RCPM4`, `RCPM5`, `RCPM6`, `RCPM7`, `RCPM8`, `RCPM9`, `RFA`, `RFC`, `ROA`, `RTC`, `SAG`, `SAPM1`, `SAPM10`, `SAPM11`, `SAPM12`, `SAPM13`, `SAPM14`, `SAPM15`, `SAPM2`, `SAPM3`, `SAPM4`, `SAPM5`, `SAPM6`, `SAPM7`, `SAPM8`, `SAPM9`, `TCG`, `TTRC`, `VA`, `VC`, `SURC`
- **`PLUTOT:READ` campos devueltos:** `DID`, `PLU`, `CAGX`, `CWIGX`, `FAX`, `OAX`, `OCX`, `OWIX`, `PAX`, `PPAGX`, `PPWIGX`, `PTC`, `PWIGX`, `QU`, `RAX`, `RTCX`, `RWIGX`, `SAGX`, `SWIGX`, `TCGX`, `TTRC`, `UOM`, `DESC`, `RFA`, `RFC`
