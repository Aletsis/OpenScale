# Plan: importar departamentos XTi y convivencia de departamentos XS + XTi

> Complementa la fila "Departamentos" de [plan-implementacion-xti.md](plan-implementacion-xti.md).
> Fuente: código de OpenScale y MXBusiness 5.3.4.3419 (archivos
> `.DRI` y `.xml`, y lectura del IL de sus ensamblados). Nada se ha probado aún en una báscula física para este plan.

## 1. Resumen

- **El usuario decide.** Cuando un departamento no cabe en una familia de básculas o choca con otro, OpenScale
  pregunta: moverlo, sobrescribir o dejarlo fuera. Nunca cambia un número por su cuenta.
- **Mover es real.** El departamento y sus productos cambian de número en el catálogo y en todas las básculas. No hay
  equivalencias ocultas: `5:100` es `5:100` en todas partes.
- **Rangos:** XS acepta `0–99` y XTi `1–999999`. Un departamento que deba llegar a ambas familias usa `1–99`.
- **La importación de departamentos XTi ya funciona** (fase 1). Falta el asistente que resuelve los choques.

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

**Qué adoptamos:** el nombre por defecto y la validación por rango antes de enviar.

**Qué no:** un proyecto está ligado a un solo tipo de báscula y los registros fuera de rango se omiten. OpenScale
necesita un catálogo común y avisar de cada omisión.

**Consecuencia práctica:** una XTi cargada desde un proyecto XS convertido puede tener en 999999 lo que en las XS es
el departamento 0. Al importar hay que señalarlo como posible coincidencia, no crear otro sin preguntar.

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

P7 a P10 comparten causa: el producto tiene un número en el catálogo y otro en la XTi. Si mover cambia el número en
ambos lados, desaparecen al retirar `ZeroDeptPolicy`.

## 4. Diseño

### Flujo al agregar una báscula

Ejemplo: solo hay XS, el catálogo usa el departamento 0 y se agrega una XTi.

1. **Revisar.** Se leen los departamentos y productos de la báscula nueva y se comparan con el catálogo. No se escribe
   nada.
2. **Preguntar** por cada departamento afectado: "0 Productos (340 artículos) no cabe en XTi. ¿Moverlo a otro número?"
   - **No:** la báscula se agrega. Se advierte que ese departamento y sus artículos no llegarán a las XTi, y se
     recuerda la respuesta.
   - **Sí:** se elige un número. Se comprueba contra el catálogo y la báscula nueva.
3. **Si el número choca:** elegir otro, sobrescribir en OpenScale o sobrescribir en la báscula.
4. **Si sobrescribe,** se pregunta cada vez:
   - **Unir:** se conservan los productos del destino y solo se reemplazan los que tengan el mismo PLU.
   - **Reemplazar:** se eliminan todos los productos del destino.
5. **Confirmar.** Resumen con productos que se mueven, se reemplazan y se eliminan, y básculas afectadas.
6. **Aplicar.** Respaldo, cambio en el catálogo y envío a las básculas.

Cerrar el asistente antes de confirmar no cambia nada: la báscula queda agregada con el aviso de pendiente y **no
recibe sincronizaciones** hasta resolverlo.

### Cuándo se abre el asistente

| Caso | Qué se pregunta |
|---|---|
| Solo XS y se agrega una XTi | Departamento 0 |
| Solo XTi y se agrega una XS | Departamentos mayores que 99, uno por uno; XS solo tiene 100 números |
| La báscula agregada usa un número con otro nombre (5 LÁCTEOS / 5 CARNES), de cualquier familia | Es el mismo, mover uno de los dos o sobrescribir |
| La báscula agregada tiene departamentos que no existen en OpenScale | Importarlos o ignorarlos; si no caben en la otra familia, también moverlos |
| Ya hay XS y XTi al actualizar OpenScale | Lo mismo, la primera vez que se abre. Si se usaba "remapear el 0 a N", se propone N |
| Se crea o importa (Excel, báscula) algo fuera del rango de una familia presente | Usar otro número o dejarlo fuera de esa familia |
| Se edita una báscula y cambia su familia o dirección | Se repite la revisión |

### Reglas
1. **Los avisos de rango son por familia; los choques de contenido, por báscula.** Una segunda XTi no vuelve a
   preguntar por el 0, pero sí se revisa lo que trae.
2. **Exclusión recordada.** La báscula muestra un aviso fijo con la cantidad de productos excluidos y un botón para
   moverlos. Los productos nuevos de ese departamento se suman al aviso.
3. **Excluir no borra** lo que la báscula ya tenga en ese departamento.
4. **Choque de productos.** Al unir se muestran ambos productos con nombre y precio. Se puede conservar el del destino,
   reemplazarlo o dar otro PLU al que llega. OpenScale nunca cambia el PLU por su cuenta.
5. **Sobrescribir en la báscula** exige un respaldo de esa báscula antes. Si el respaldo falla, no se sobrescribe.
6. **El movimiento es para toda la tienda**, porque el catálogo lo comparten todas las sucursales. El resumen lo dice.

### Qué se mueve con el departamento

| Dato | Tratamiento |
|---|---|
| Departamento, productos, precios y surtido por sucursal | Cambian en una sola transacción |
| Asignación de básculas a departamentos | Se conserva; al unir, pasa al departamento de destino |
| Teclados guardados | Se actualizan sus referencias y se avisa que hay que reenviarlos |
| Número de departamento predeterminado de cada báscula | Se actualiza con el envío |
| Respaldos de báscula anteriores | No se modifican. Al restaurar uno se advierte que usa los números anteriores |
| Ventas y auditoría anteriores | No se modifican; conservan el número de su momento |

### Envío a las básculas
- En cada báscula: escribir el departamento, escribir `5:100`, verificar y **después** borrar `0:100`. Si se corta a la
  mitad, sobra un producto, pero nunca falta.
- Si el destino se reutiliza en el mismo plan (0 → 5 y 5 → 8), se libera primero el destino: 5 → 8 y luego 0 → 5.
- Una báscula apagada queda con "movimiento pendiente" y se completa al reconectar. Mientras tanto sigue vendiendo con
  el número y **el precio** anteriores: los cambios de precio esperan a que termine el movimiento. El aviso debe decirlo.
- No se puede iniciar otro movimiento sobre los mismos departamentos mientras haya uno pendiente.

### Datos nuevos

| Tabla | Migración | Contenido | Para qué |
|---|---|---|---|
| `department_moves` | `0014` | origen, destino, modo, fecha, respaldo | Historial |
| `plu_moves` | `0014` | movimiento, clave anterior, clave nueva | Reconocer `0:100` si reaparece en un Excel o en una báscula y proponer `5:100` |
| `department_family_exclusions` | `0015` | tienda, familia, número | Recordar el "no" |
| `scale_move_tasks` | `0015` | movimiento, báscula, clave, acción, estado | Completar básculas apagadas y bloquear otro movimiento |
| `scale_department_reviews` | `0016` | báscula, fecha | Retener los envíos hasta terminar la revisión |

## 5. Fases

Rama `feat/xti-department-coexistence`, con commits propios por fase. Van en orden, salvo la 0, que puede hacerse en
cualquier momento antes de la 4.

### Fase 0 — Comprobar en báscula real
- [x] Guardar la respuesta de `DEPT:READ` de una XTi: campos, `DESC` vacíos y si existe el 999999.
      *(XTi200 `5.1.4.270`, esquema `5.1.0.0`: 99 registros `DID 1..99`, campos `DID`, `DESC`, `MEID`; sin `DESC` vacíos ni `999999`; `DEPT:READONE` devuelve `STATUS=6` cuando no existe).*
- [x] Con un departamento de prueba, comprobar si `DEPT:WRITE` sin `MEID` **borra el icono** que tenía.
      *(Confirmado en XTi200 `5.1.4.270`: omitir `MEID` en `DEPT:WRITE` lo limpia a `""`. `XtiDriver::upsert_department` ahora preserva el `MEID` existente mediante `DEPT:READONE` previo).*
- [x] Comprobar si se puede borrar un departamento en XTi (`DEPT:DELETEONE`) y en XS.
      *(Confirmado en XTi200 `5.1.4.270`: `DEPT:DELETEONE` con `F1=DID` elimina el departamento. En XS, confirmado en `mos.dll` `MosDeptNameMcash1::Format()`: `#444 DEPT:DELETEONE` envía `CMD 39` `ACTION='U'` `CVN=11` con `[DID, 0x00]` limpiando el slot `0..99`, y `DIDRD`/`HDID` no se envían en el protocolo binario. Ambos implementados en `ScaleDriver::delete_department`; lista prueba opt-in `live_xs_department_crud_test` para hardware XS).*
- [ ] Medir cuánto tarda mover unos 500 productos en cada familia.

### Fase 1 — Importar departamentos desde XTi
- [x] Habilitar la categoría, omitir registros inválidos, nombrar los vacíos y avisar al renombrar.
- [x] Ofrecer crear los departamentos que usan los PLU importados y no existen.
- [x] Pruebas del driver, del motor y de la lógica del diálogo.
- [ ] Probar con una XTi real.

**Límite:** el mismo número con distinto nombre solo se avisa; se resuelve en la fase 4.

### Fase 2 — Base común con el PR 18
- [x] Fusionar el [PR 18](https://github.com/Aletsis/OpenScale/pull/18) en `main` y traer `main` a esta rama.
- [x] Conservar del PR la importación que no borra datos, el formulario adaptable, el Excel y el respaldo previo.
- [x] Corregir su renumeración, con pruebas:
  - Perdía el rastro de `0:100` en cada báscula, así que nunca se borraba. Ahora lo elimina una sincronización con
    "incluir eliminados".
  - Fallaba con cadenas (0 → 5 y 5 → 8) e intercambios.
  - Cambiaba precios, surtido y checksums de otras tiendas.
  - Al ocupar la clave de un producto eliminado, heredaba su precio por sucursal.
  - No actualizaba los teclados reales, que guardan la clave en `reference1` y `reference2`.
  - Sugería el mismo destino para dos productos.
- [x] Un borrado pendiente se descarta al reconectar si su clave ya pertenece a otro producto.

**Límite:** todavía renumera producto por producto y en dos transacciones; mover el departamento completo es la fase 3.

### Fase 3 — Motor de movimientos
En [department_moves.rs](../crates/openscale-app/src/department_moves.rs).

- [x] Migración `0014` con el historial, incluida en el respaldo de base de datos.
- [x] `plan_department_moves`: calcula choques, conteos, teclados y básculas afectadas, sin escribir.
- [x] `apply_department_moves`: mueve el departamento y sus productos, con respaldo y en una sola transacción. Incluye
      las teclas de departamento (operaciones 301 y 316) de los teclados. Rechaza el plan si los departamentos
      afectados cambiaron desde la revisión o si falta alguna decisión.
- [x] Los teclados guardados se restauran con el catálogo: antes no pertenecían a ninguna sección del respaldo. Un
      respaldo sin teclados no borra los actuales.
- [x] Pruebas: mover, unir, reemplazar, cadenas, intercambios, límites 0/99/100/999999, revisión caducada, fallo a
      mitad y restauración.

**Cómo se comporta al unir:**
- El departamento de destino conserva su nombre; al reemplazar, toma el del que llega.
- Si se conserva el producto del destino, las sucursales que vendían el otro pasan a vender ese, y las teclas también
  apuntan a él.

**Límite:** aún no hay pantalla ni comandos de escritorio (fase 5), y las básculas se actualizan con la sincronización
normal con "incluir eliminados" (resuelto en la fase 4).

### Fase 4 — Envío a las básculas
En [move_delivery.rs](../crates/openscale-app/src/move_delivery.rs).

- [x] Migración `0015` con las exclusiones y las tareas por báscula, creadas en la misma transacción que el movimiento.
- [x] Tareas por báscula en el orden departamento, productos, departamento predeterminado y borrados. Cada producto se
      lee de vuelta antes de borrar su clave anterior.
- [x] Se reanudan al reconectar, y también si la báscula sigue en línea pero quedó trabajo (la aplicación se cerró a
      la mitad). Lo que la báscula **rechaza** espera a que el usuario sincronice o reintente.
- [x] Sincronizaciones, precios y auditoría no tocan los productos en movimiento. Tampoco se puede importar desde esa
      báscula ni mover otra vez esos departamentos.
- [x] `ZeroDeptPolicy` retirada en motor, comandos, cliente y pantalla. La cola antigua de las XTi se descarta.
- [x] Un producto excluido no es un error ni un faltante. Se avisa una vez por departamento hasta que el usuario
      decide dejarlo fuera.
- [x] Pruebas con una XS y una XTi simuladas: corte en cada paso, respuesta perdida, intercambio, rechazo, cambio de
      precio y auditoría.
- [ ] Probar con básculas reales (fase 0).

**Cómo se comporta:**
- Si la báscula tiene en el destino un producto que OpenScale nunca envió, no lo sobrescribe: ese paso queda rechazado.
- Al intercambiar dos departamentos (0 ↔ 5) no hay un orden sin huecos: cada producto puede faltar un momento.
- Si el número nuevo no cabe en una familia, sus básculas conservan la última copia. Una sincronización con "incluir
  eliminados" la borra.
- Las copias que versiones anteriores enviaron a las XTi "remapeando el 0" se conservan, pero **dejan de recibir
  precios** hasta mover el departamento 0.
- El nombre del departamento anterior permanece en la báscula: el driver aún no puede borrar departamentos.

### Fase 5 — Asistente
En [department_review.rs](../crates/openscale-app/src/department_review.rs) y
[DepartmentReviewDialog.tsx](../apps/desktop/src/components/DepartmentReviewDialog.tsx).

- [x] Migración `0016` con las básculas pendientes de revisar. Una báscula agregada, o a la que se le cambia la familia
      o la dirección, no recibe datos ni se importa hasta terminar su revisión. Si nada choca, se cierra sola.
- [x] Asistente por departamento, antes del diálogo de importación: pregunta, comprueba, resume, aplica y muestra el
      avance de cada báscula.
- [x] Se abre también cuando un producto nuevo, un Excel, una importación o una actualización de OpenScale deja fuera
      un departamento sin decidir. Pregunta una vez por sesión; el aviso fijo permanece.
- [x] Sobrescribir en la báscula, con respaldo previo, tanto en el asistente como en los productos rechazados.
- [x] Aviso fijo para exclusiones, revisión incompleta y movimientos pendientes.
- [x] Las claves anteriores de un Excel o de una báscula se reconocen y se propone la actual.
- [x] Si se usaba "remapear el 0 a N", se propone N.
- [x] Textos en español e inglés.
- [x] Pruebas del motor con básculas simuladas y del asistente con un motor simulado: "no", "sí sin choque", "unir",
      "reemplazar" y "sobrescribir en la báscula".
- [ ] Probar con básculas reales (fase 0).

**Cómo se comporta:**
- `CatalogMigrationDialog` se conserva como "Compatibilidad XS/XTi" para EAN, taras, formatos y PLU de 14 dígitos. Ya no
  cambia departamentos.
- Dos departamentos son el mismo si coinciden sus nombres, aunque uno esté recortado. Si falta un nombre, se comparan los
  productos con el mismo PLU.
- Un departamento de la báscula solo puede moverse a un número libre; para unirlo con otro, primero se importa.
- Al importar de una báscula se omiten los productos que el catálogo ya tiene con otro número. Su copia anterior
  permanece en la báscula.
- Corregir la dirección desde la alerta de identidad (misma serie) no repite la revisión.

**Listo cuando:** agregar una XTi con 1 "CARNES" a una tienda con 1 "GENERAL" no mezcla productos sin confirmación.

### Fase 6 — Después de la primera entrega
- [ ] Mover o unir departamentos desde Tablas maestras, sin agregar una báscula.
- [ ] Conservar `MEID`. **Si la fase 0 muestra que se borra el icono, pasa a la fase 4.**
- [ ] "Enviar solo el departamento asignado" por báscula, como MXBusiness.

## 6. Riesgos

| Riesgo | Medida |
|---|---|
| El código de barras de la etiqueta o el punto de venta usan el número de departamento | Advertirlo en el resumen y señalar los formatos de código que lo incluyan |
| El personal teclea el departamento o usa listas impresas | Permitir exportar la lista de claves anteriores y nuevas |
| Básculas con números distintos mientras una está apagada | Aviso fijo y tareas pendientes |
| Mover muchos productos en horario de venta | Mostrar la duración medida en la fase 0 y recomendar hacerlo fuera de horario |
| Un sistema externo sigue enviando `0:100` | `plu_moves` lo reconoce y propone la clave nueva |

## 7. Decisiones

1. **El usuario decide** si se mueve un departamento y a qué número.
2. **Sin equivalencias por familia.** Sustituye al diseño anterior: el número es el mismo en todas partes.
3. **Al sobrescribir** se pregunta cada vez si unir o reemplazar.
4. **Las demás básculas** se actualizan al confirmar; las apagadas quedan pendientes.
5. **Si responde que no,** se recuerda y queda un aviso fijo.
6. **PR 18:** se fusiona primero y su asistente se rehace aquí.

### Supuestos por confirmar
- Una báscula agregada sin terminar la revisión no recibe sincronizaciones.
- Excluir un departamento no borra lo que la báscula ya tenga en él.
- El movimiento afecta a todas las sucursales de la tienda.
- Deshacer se hace con el respaldo previo o moviendo de nuevo; no hay botón de deshacer en la primera entrega.

## 8. Fuera de alcance

- Importar taras, impuestos, textos y formatos desde XTi, que la interfaz también bloquea.
- Grupos (`LGID`): MXBusiness también convierte el grupo 0 en 999999 para XTi. Merece una revisión aparte.
