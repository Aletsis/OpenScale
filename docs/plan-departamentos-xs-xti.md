# Plan: importar departamentos XTi y convivencia de departamentos XS + XTi

> Complementa la fila "Departamentos" de [plan-implementacion-xti.md](plan-implementacion-xti.md).
> Fuente: código de OpenScale y MXBusiness 5.3.4.3419 (archivos
> `.DRI` y `.xml`, y lectura del IL de sus ensamblados). Nada se ha probado aún en una báscula física para este plan.

## 1. Resumen

- **Importar departamentos XTi está casi hecho.** El driver y el motor de importación ya lo soportan. Lo bloquea
  la interfaz, que marca la categoría como "solo XS".
- **No basta con quitar ese bloqueo.** El mismo número de departamento puede significar cosas distintas en cada
  familia, y los rangos no coinciden (XS `0–99`, XTi `1–999999`).
- **Propuesta:** un solo catálogo de departamentos y una tabla de equivalencias por familia (número en OpenScale ↔
  número en la báscula). Sustituye a la política actual para el departamento 0, que solo se aplica en la
  sincronización y vive en el navegador.

## 2. Qué hace MXBusiness

| Tema | Comportamiento | Dónde se ve |
|---|---|---|
| Tabla `DEPT` en XTi | `DID` 1–999999, `DESC` hasta 250, `MEID` (icono) hasta 256. Acciones `READ`, `READONE`, `WRITE`, `DELETEONE`, `DELETE` | `XMP5.3.0.0.DRI`, `XM Series_5.3.0.0.xml` |
| Tabla `DEPT` en XS | `DID` 0–99. Sin `READ` masivo: se lee uno por uno. Sin icono | `XSM Series_8.0.0.0.xml` |
| Convertir un proyecto XS a XTi | El departamento 0 pasa a **999999** en `DEPT` y `PLU`, y se registra el cambio | `ConvertDEPT`, `ConvertPLU` |
| Nombre vacío al convertir | Se sustituye por "Department {DID}" | `ConvertDEPT` |
| Departamentos sin productos al convertir | No se convierten | `ConvertDEPT` |
| Enviar a una báscula de otro tipo | Si el `DID` está fuera de rango, **omite el registro completo**. Los campos que no son clave se ajustan al límite | `CapValidatedCopyConvertor` |
| Proyecto XTi hacia una báscula que no es XTi | Se rechaza por tipo distinto | `JobProjectConvertAsCommsJob` |
| "Send only assigned department" | Preferencia opcional: envía solo los PLU cuyo `DID` es el de la báscula | `JobBuilder::FilterProducts` |

**Qué adoptamos:** 999999 como sugerencia (no como valor automático) para el departamento 0, el nombre por defecto, la validación por rango
antes de enviar y el filtro opcional por departamento asignado.

**Qué no:** un proyecto está ligado a un solo tipo de báscula y los registros fuera de rango se omiten. OpenScale
necesita un catálogo común y avisar de cada omisión.

**Consecuencia práctica:** una XTi cargada desde un proyecto XS convertido puede tener en 999999 lo que en las XS es
el departamento 0. Al importar hay que sugerir esa equivalencia, no crear un departamento nuevo.

## 3. Estado actual y problemas

### Ya funciona
- Driver XTi: `list_departments`, `read_department` y `upsert_department`
  ([scale_driver.rs:226](../crates/openscale-driver-xti/src/driver/scale_driver.rs)).
- Vista previa, conflictos y aplicación en [import_engine.rs](../crates/openscale-app/src/import_engine.rs).
- Los rangos por familia ya están declarados (`did_range` en
  [capabilities.rs](../crates/openscale-driver/src/capabilities.rs)), pero solo los usan las pruebas.

### Problemas

| # | Problema | Dónde |
|---|---|---|
| P1 | La interfaz impide importar departamentos XTi en tres puntos | [ScaleImportDialog.tsx](../apps/desktop/src/components/ScaleImportDialog.tsx), líneas 54, 97 y 248 |
| P2 | Un registro `DEPT` con `DID` inválido cancela toda la importación | `list_departments` usa `collect()` sobre `Result` |
| P3 | Si XS 1 = "GENERAL" y XTi 1 = "CARNES", elegir "báscula" **renombra el departamento compartido**; elegir "local" deja los PLU de carnes en "GENERAL" | `diff_department` solo compara el nombre |
| P4 | Los PLU se importan con el `DID` de la báscula, aunque ese departamento no exista o signifique otra cosa | `preview_import_from_scale` |
| P5 | Un departamento XTi mayor que 99 entra al catálogo y cada envío a XS se rechaza, PLU por PLU | `encode_department_write` y codec XS |
| P6 | La regla del departamento 0 se guarda en `localStorage`, así que los procesos del backend no la conocen | [DeltaSyncDialog.tsx](../apps/desktop/src/components/DeltaSyncDialog.tsx) |
| P7 | **Error existente:** si un PLU remapeado queda pendiente por desconexión, el reintento busca la clave remapeada en el catálogo, no la encuentra y lo marca como enviado sin enviarlo. Si esa clave pertenece a otro PLU, reenvía ese otro | `retry_pending_for_scale` en [sync_engine.rs](../crates/openscale-app/src/sync_engine.rs) |
| P8 | Los cambios de precio para PLU del departamento 0 van a XTi con `DID = 0`, que no existe ahí | [catalog.rs:354](../crates/openscale-app/src/service/catalog.rs) |
| P9 | La auditoría muestra cada PLU remapeado como faltante y sobrante a la vez | `compare_plu_catalogs` |
| P10 | Al reimportar desde XTi, un PLU remapeado aparece como producto nuevo duplicado | `preview_import_from_scale` |

P7 a P10 comparten causa: la traducción del número se hace en un solo flujo en vez de en la frontera con la báscula.

## 4. Diseño propuesto

### Tabla de equivalencias (migración `0014`)

```sql
CREATE TABLE department_scale_ids (
    department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    store_id      TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    family        TEXT NOT NULL,
    scale_did     INTEGER,          -- NULL = no enviar a esta familia
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (department_id, family),
    UNIQUE (store_id, family, scale_did)
);
```

`departments.did` y `PluKey.did` siguen siendo el número de OpenScale. No cambian las claves de PLU, precios por
sucursal ni surtidos.

### Reglas
1. Con equivalencia guardada, se usa esa.
2. Sin ella, se usa el mismo número si está en el rango de la familia y nadie más lo ocupa.
3. En otro caso el departamento queda **sin asignar** para esa familia: sus PLU no se envían y se avisa una vez por
   departamento, antes de empezar.
4. El departamento 0 no tiene número automático en XTi: el usuario lo elige. La interfaz muestra 999999 como
   sugerencia y, hasta que se elija, aplica la regla 3.
5. Dos departamentos no pueden compartir número en una familia. Así la traducción siempre se puede invertir y
   `0:100` nunca pisa a `1:100`.

| OpenScale | XS | XTi |
|---|---|---|
| 0 Productos | 0 | sin asignar hasta que el usuario elija |
| 1 General | 1 | 1 |
| 12 Carnes (en XTi era el 1500) | 12 | 1500 |
| 2000 Solo XTi | sin asignar | 2000 |

### Dónde se traduce
En la frontera: una capa en `openscale-app` sobre `ScaleHandle`, con `to_scale` y `from_scale`. Todo lo que está por
encima (sincronización, reintentos, precios, auditoría, importación, ventas) trabaja solo con números de OpenScale.
Los drivers no cambian.

**Excepción:** los respaldos de báscula guardan y restauran los números originales, sin traducir. Si no, cambiar una
equivalencia entre respaldo y restauración movería productos de departamento.

## 5. Fases

Todas las fases van en la rama `feat/xti-department-coexistence`, con commits propios por fase. La 1 es
independiente; de la 2 a la 5 van en orden.

### Fase 0 — Comprobar en báscula real (solo lectura, más una escritura controlada)
- [ ] Guardar la respuesta de `DEPT:READ` de una XTi: campos, `DESC` vacíos y si existe el 999999.
- [ ] Listar los departamentos de una XS y una XTi de la misma tienda y comparar qué significa cada número.
- [ ] Con un departamento de prueba, comprobar si `DEPT:WRITE` sin `MEID` **borra el icono** que tenía.

**Listo cuando:** hay una respuesta real como dato de prueba y sabemos qué pasa con el icono.

### Fase 1 — Habilitar la importación de departamentos XTi
- [x] Sustituir `xsOnly` por las familias admitidas en cada categoría y habilitar departamentos (P1). Las demás
      categorías se quedan como están.
- [x] Omitir los registros inválidos en lugar de cancelar (P2). La cantidad omitida queda en el registro de la
      aplicación, no en la interfaz.
- [x] Usar "Departamento {DID}" si `DESC` viene vacío. Si ya existe uno local, se conserva su nombre sin conflicto.
- [x] Avisar en los conflictos de que elegir "báscula" renombra el departamento para todas, y mantener "local" como
      opción inicial.
- [x] Si se importan PLU nuevos de un departamento que no existe, ofrecer crearlo.
- [x] Pruebas del driver, del motor y de la lógica del diálogo (`packages/client/src/scale-import.ts`).
- [ ] Probar con una XTi real.

**Listo cuando:** se importan departamentos desde una XTi y un registro malo no detiene el resto.
**Límite:** todavía no resuelve números con distinto significado (P3); eso llega en la fase 4.

### Fase 2 — Equivalencias en dominio y almacenamiento
- [ ] Migración `0014`, repositorio y operaciones en `UnitOfWork`.
- [ ] Tipo `DepartmentMap` con las cinco reglas, usando `did_range` como única fuente de rangos.
- [ ] Servicio, comandos Tauri y tipos de cliente para leer y guardar, con auditoría.
- [ ] Incluir la tabla en el respaldo de base de datos.
- [ ] Pruebas: ida y vuelta, colisiones, límites 0/99/100/999999 y departamento sin asignar.

### Fase 3 — Traducir en la frontera
- [ ] Capa de traducción para PLU, borrados, precios, departamentos y totales de venta (P5, P7–P9).
- [ ] Respaldos por la vía sin traducir.
- [ ] Calcular hash, checksums y cola de pendientes siempre con números de OpenScale.
- [ ] Al migrar, invalidar los checksums de las XTi para forzar un reenvío, sin borrar las filas: hacen falta para
      eliminar después los PLU que quedaron con el número anterior. Descartar los pendientes con claves remapeadas.
- [ ] Cambiar una equivalencia invalida los checksums de esa familia y ofrece borrar los PLU del número anterior.
- [ ] Traducir también las referencias a departamento en teclados y en el `DID` predeterminado de la báscula.
- [ ] Retirar `ZeroDeptPolicy`. La primera vez, proponer como equivalencia la opción guardada en `localStorage`.
- [ ] Prueba de extremo a extremo con una XS y una XTi simuladas: sincronizar, desconectar, reintentar, cambiar
      precio, auditar y reimportar, sin diferencias falsas ni duplicados.

**Listo cuando:** P5 y P7–P9 tienen una prueba que falla antes del cambio y pasa después.

### Fase 4 — Asistente de importación con resolución de departamentos
Primero se resuelven los departamentos y después se comparan los PLU ya traducidos (P3, P4, P10).

| Situación | Sugerencia |
|---|---|
| Ya hay equivalencia | Usarla |
| Mismo número y mismo nombre | Es el mismo |
| Mismo nombre, otro número | Vincular al existente |
| 999999 en XTi y existe el 0 sin equivalencia | Vincular al 0 |
| Mismo número, otro nombre | **Preguntar:** mismo departamento, vincular a otro o crear con otro número |
| No existe | Crear, con un número libre de 0–99 si debe ir también a XS |

- [ ] Separar la vista previa en dos pasos; el segundo recibe las equivalencias elegidas.
- [ ] Guardar departamentos, equivalencias y PLU en una sola transacción.
- [ ] Retirar o redirigir `import_from_scale`, que guarda los PLU sin pasar por la vista previa.

**Listo cuando:** importar XS 1 "GENERAL" y XTi 1 "CARNES" da dos departamentos y ningún PLU mezclado.

### Fase 5 — Administración y avisos
- [ ] Columnas "Número en XS" y "Número en XTi" en Tablas maestras, editables y con validación.
- [ ] Cambiar el bloque "Departamento 0" de la sincronización por un aviso de departamentos sin asignar, con enlace
      para corregirlos.
- [ ] Mostrar los fallos al enviar tablas maestras: hoy solo van al registro y el resultado cuenta únicamente éxitos.
- [ ] Textos en español e inglés y actualización de la documentación.

### Fase 6 — Opcional
- [ ] "Enviar solo el departamento asignado" por báscula, como MXBusiness.
- [ ] Conservar `MEID`. **Si la fase 0 muestra que se borra el icono, pasa a la fase 1.**

## 6. Riesgos

| Riesgo | Medida |
|---|---|
| El primer envío tras la fase 3 reenvía todo el catálogo a las XTi | Avisar en las notas de versión; hacerlo fuera de horario |
| PLU huérfanos en XTi con el número anterior | Mostrarlos en la auditoría y borrarlos solo con confirmación |
| Dos XTi de la misma tienda usan el mismo número para cosas distintas | El asistente lo detecta; la segunda adopta los números de la tienda en la siguiente sincronización |
| Códigos de barras o reportes externos que incluyen el número de departamento | Revisarlo en la fase 0 antes de cambiar números |

## 7. Decisiones

1. **Destino del departamento 0 en XTi:** lo elige el usuario. OpenScale no asigna ninguno por su cuenta.
2. **Alcance de las equivalencias:** por familia en cada tienda.
3. **Pendiente — relación con el [PR 18](https://github.com/Aletsis/OpenScale/pull/18).** Ese PR resuelve la
   convivencia reasignando las claves del catálogo a números válidos en ambas familias (1–99) y conserva
   `ZeroDeptPolicy`. Este plan conserva las claves y traduce al enviar. Hay que elegir un enfoque antes de la fase 2,
   porque ambos cambian sincronización, auditoría e importación.
4. **Pendiente — enviar solo el departamento asignado.** Recomendado: dejarlo fuera de la primera entrega.

## 8. Fuera de alcance

- Importar taras, impuestos, textos y formatos desde XTi, que la interfaz también bloquea.
- Grupos (`LGID`): MXBusiness también convierte el grupo 0 en 999999 para XTi. Merece una revisión aparte.
