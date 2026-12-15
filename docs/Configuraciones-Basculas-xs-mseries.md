# Configuración de básculas XS / M-Series (Bancos #748)

Referencia completa de los **4 bancos × 16 dígitos** del comando `#748 Scale Settings` (`CMD 62/63` en `XsServicePort` TCP `28822`), verificada contra las definiciones oficiales de **MXBusiness** (`Scales/Capabilities/Database/XS Series_8.0.0.0.xml`, tabla `SS`) y validada dígito por dígito contra la báscula XS200 (`0001,8610011020214130,0020020110111000,0110110100111000,0100130010003200`).

> **Nota sobre permisos (`RW` / `RO`):** Los parámetros marcados como **`RO`** son de solo lectura en MXBusiness (protegidos por metrología/calibración o configuración de fábrica); los marcados como **`RW`** son editables de forma habitual.

## Banco 1

| Dígito | Código | Modo | Configuración | Descripción | Valores |
|:------:|:------:|:----:|---------------|-------------|---------|
| 1 | `CAPF` | `RO` | Marcador capacidad | La capacidad de la célula de carga de la balanza. | <ul><li><code>0</code>: Definido por el usuario</li><li><code>1</code>: 25Lb X 1/8</li><li><code>2</code>: 30lb x 0.01</li><li><code>3</code>: 50lb x 0.01</li><li><code>4</code>: 6Kg X 1G</li><li><code>5</code>: 6Kg X 2G</li><li><code>6</code>: 6Kg Prom</li><li><code>7</code>: 12Kg X 2G</li><li><code>8</code>: 15Kg X 5G</li><li><code>9</code>: 15Kg Prom</li><li><code>A</code>: 25Kg X 5G</li><li><code>B</code>: 30Kg X 5G</li><li><code>C</code>: 30Kg Prom</li><li><code>D</code>: 30Lb/15Kg</li><li><code>E</code>: 60Kg X 20G</li><li><code>F</code>: 150Kg X 50G</li><li><code>G</code>: 300Kg X 100G</li><li><code>H</code>: 6Kg X 1G Baj</li><li><code>I</code>: 6Kg X 2G Baj</li><li><code>J</code>: 6Kg Prom baj</li><li><code>K</code>: 12Kg X 2G Baj</li><li><code>L</code>: 15Kg X 5G Baj</li><li><code>M</code>: 15Kg Prom baj</li><li><code>N</code>: 25Kg X 5G Baj</li><li><code>O</code>: 30Kg X 5G Baj</li><li><code>P</code>: 30Kg Prom baj</li><li><code>Q</code>: 60Kg X 20G Baj</li><li><code>R</code>: 150Kg X 50 Baj</li><li><code>S</code>: 300Kg Baj</li><li><code>T</code>: 60Kg X 10G Baj</li></ul> |
| 2 | `TS` | `RO` | Sistema de tara | Marcador que describe el comportamiento de las taras en una báscula. | <ul><li><code>0</code>: Gratis</li><li><code>1</code>: Libre, graduado</li><li><code>2</code>: Libre, acumulado, graduado</li><li><code>3</code>: Libre, acumulado, graduado, proporcional</li><li><code>4</code>: Libre, almacenado</li><li><code>5</code>: Libre, graduado, almacenado</li><li><code>6</code>: Libre, graduado, acumulado, almacenado</li><li><code>7</code>: Libre, graduado, acumulado, proporcional, almacenado</li></ul> |
| 3 | `TD` | `RO` | Visualizar Tara | Marcador que indica el formato de visualización de tara en una báscula. | <ul><li><code>0</code>: Visualización sin tara</li><li><code>1</code>: Visualización de peso negativo</li><li><code>2</code>: Visualización sólo de tara separada</li><li><code>3</code>: Tara y peso en negativo por separado</li></ul> |
| 4 | `MWC` | `RW` | Cambio de peso mínimo | Un indicador que describe el cambio de peso mínimo antes de que la balanza registre un cambio de peso. | <ul><li><code>0</code>: División por 1 de cambio de peso mínimo</li><li><code>1</code>: División por 4 de cambio de peso mínimo</li><li><code>2</code>: División por 10 de cambio de peso mínimo</li><li><code>3</code>: División por 20 de cambio de peso mínimo</li><li><code>4</code>: Mín. Retorno de peso de báscula a valor menor que el mínimo</li></ul> |
| 5 | `BBZ` | `RW` | Pitido por debajo de cero | Un indicador que describe si la balanza debe emitir un pitido cuando el peso esté por debajo de cero; por ejemplo, si se ha extraído el platillo de peso mientras la balanza está encendida. | <ul><li><code>0</code>: Sin pitido por debajo de cero</li><li><code>1</code>: Pitido por debajo de cero</li></ul> |
| 6 | `NET` | `RW` | Asignación de tiempo para la introducción numérica | Un indicador que describe si la pantalla de la balanza debe pasar a tiempo de espera cuando la unidad prevé una entrada de datos numéricos, pero el operador no efectúa ninguna entrada. \ | <ul><li><code>0</code>: Tiempo límite para no suprimir la indicación automática numérica</li><li><code>1</code>: Tiempo límite para suprimir la indicación automática numérica</li></ul> |
| 7 | `PAR` | `RW` | Acceso automático PLU | Un indicador que describe el intervalo de tiempo tras el cual la balanza solicita automáticamente al PLU introducido por el operador. Esta configuración solo entrará en efecto si el operador no pulsa la tecla INTRO, ya que esta acción normalmente hace aparecer al PLU. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: 0.6 Seg</li><li><code>2</code>: 1,0 Seg</li><li><code>3</code>: 0,3 Seg</li><li><code>4</code>: 0,4 Seg</li><li><code>5</code>: 0,5 Seg</li><li><code>6</code>: 2,0 Seg</li><li><code>7</code>: 3,0 Seg</li><li><code>8</code>: 4,0 Seg</li><li><code>9</code>: 5,0 Seg</li></ul> |
| 8 | `RTP` | `RW` | Impresión de impuesto en recibo | Un indicador que determina cómo se debe imprimir la información de impuestos en el recibo. | <ul><li><code>0</code>: Ninguno</li><li><code>1</code>: Impuestos totales</li><li><code>2</code>: Impuestos individualizados</li></ul> |
| 9 | `WFT` | `RO` | Tipo de filtro para peso | Marcador que indica qué cantidad de filtro se aplicará a la lectura del peso antes de que éste se presente a la vista del operador de la báscula o el cliente. | <ul><li><code>0</code>: Tiempo de estabilización 0,2 segundos (71.2 Hz)</li><li><code>1</code>: Tiempo de estabilización 0,5 segundos (71.2 Hz)</li><li><code>2</code>: Tiempo de estabilización 1,0 segundos (71.2 Hz)</li><li><code>3</code>: Tiempo de estabilización 1,9 segundos (71.2 Hz)</li><li><code>4</code>: Tiempo de estabilización 0,2 segundos (81,2 Hz)</li><li><code>5</code>: Tiempo de estabilización 0,5 segundos (81,2 Hz)</li><li><code>6</code>: Tiempo de estabilización 1,0 segundos (81,2 Hz)</li><li><code>7</code>: Tiempo de estabilización 1,9 segundos (81,2 Hz)</li></ul> |
| 10 | `PBSC` | `RW` | Control de balanza con base al precio | Un parámetro que controla el tamaño de la unidad en el que ya se ha fijado el precio de venta para los artículos pesados. | <ul><li><code>0</code>: Base de precio individual Lb o Kg</li><li><code>1</code>: Base de precio individual cuarto de Lb o 100G</li><li><code>2</code>: Base de precio dual Lb o Kg</li><li><code>3</code>: Base de precio dual cuarto de Lb o 100G</li></ul> |
| 11 | `PM` | `RW` | Modo de la impresora | Un indicador que determina si la impresora debe funcionar en modo de recibo y/o etiqueta. | <ul><li><code>0</code>: Sin impresora ajustada</li><li><code>1</code>: Impresora sólo de recibos</li><li><code>2</code>: Impresora sólo de etiquetas</li><li><code>3</code>: Impresora de etiquetas y recibos</li></ul> |
| 12 | `DSM` | `RW` | Modo predefinido de ventas | El modo de venta predeterminado de la balanza. | <ul><li><code>0</code>: Modo de precio manual, pesaje</li><li><code>1</code>: Modo PLU, pesaje</li><li><code>2</code>: Modo de precio manual, sin pesaje</li><li><code>3</code>: Modo PLU, sin pesaje</li></ul> |
| 13 | `AFM` | `RW` | Modo de función de suma | Indicador que describe el comportamiento de la función de suma en la balanza. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Imprimir etiqueta A por transacción + etiqueta total A</li><li><code>2</code>: Imprimir sólo la etiqueta total A</li><li><code>3</code>: Imprimir sólo el recibo final A</li><li><code>4</code>: Imprimir etiqueta A por transacción + recibo final A</li></ul> |
| 14 | `DTF` | `RW` | Formato de fecha | Controla la forma en que se imprimen las fechas. Por ejemplo, 13 de diciembre de 1996 se imprime 13 DIC 96 utilizando el formato alfabético, o 13/12/96 utilizando el formato numérico. Banco 1 Dígito, 14 | <ul><li><code>0</code>: Alfa con separador &amp;apos;-&amp;apos;</li><li><code>1</code>: Numérico con separador &amp;apos;-&amp;apos;</li><li><code>2</code>: Alfa con separador &amp;apos;.&amp;apos;</li><li><code>3</code>: Numérico con separador &amp;apos;.&amp;apos;</li></ul> |
| 15 | `DOR` | `RW` | Fecha de pedido | la impresión del orden de la fecha. | <ul><li><code>0</code>: Aammdd</li><li><code>3</code>: Mmddaa</li><li><code>5</code>: Ddmmaa</li><li><code>6</code>: aaaammdd</li><li><code>B</code>: Ddmmaaaa</li><li><code>C</code>: Mmddaaaa</li></ul> |
| 16 | `MTSN` | `RW` | Número máximo de secuencia de transacción | El número de secuencia de la transacción se utiliza en el modo de recibo para crear un ID de recibo único. Este parámetro especifica su valor máximo. | <ul><li><code>0</code>: 999999</li><li><code>1</code>: 99999</li><li><code>2</code>: 9999</li><li><code>3</code>: 999</li><li><code>4</code>: 99</li><li><code>5</code>: 9</li></ul> |

## Banco 2

| Dígito | Código | Modo | Configuración | Descripción | Valores |
|:------:|:------:|:----:|---------------|-------------|---------|
| 1 | `PFPF` | `RO` | Formato de impresión de campos de precio | Parámetro que determina el formato de impresión de los campos de precio total y unitario. | <ul><li><code>0</code>: Precio unitario de 6 dígitos, precio total de 6 dígitos, sin ceros a la izquierda</li><li><code>1</code>: Precio unitario de 6 dígitos, precio total de 6 dígitos, con ceros a la izquierda</li><li><code>2</code>: Precio unitario de 5 dígitos, precio total de 6 dígitos, sin ceros a la izquierda</li><li><code>3</code>: Precio unitario de 8 dígitos, precio total de 8 dígitos, sin ceros a la izquierda</li></ul> |
| 2 | `TLPR` | `RO` | Redondeo del precio en línea de transacción | El redondeo del precio total para cada línea de transacción del recibo. | <ul><li><code>0</code>: Totales/Redondeo de transacción a 1</li><li><code>1</code>: Totales/Redondeo de transacción a 5</li><li><code>2</code>: Totales/Redondeo de transacción a 10</li><li><code>3</code>: Totales/Redondeo de transacción a 25</li><li><code>4</code>: Totales/Redondeo de transacción a 50</li><li><code>5</code>: Totales/Transacción - Redondear a 100</li></ul> |
| 3 | `DPPF` | `RO` | Formato de impresión de decimales | Parámetro que determina la cantidad de lugares decimales utilizados para imprimir campos de precios unitario y de totales. | <ul><li><code>0</code>: 0 decimales</li><li><code>1</code>: 1 decimal</li><li><code>2</code>: 2 decimales</li><li><code>3</code>: 3 decimales</li><li><code>4</code>: Sin espacios para decimales en el precio unitario, 1 en total</li><li><code>5</code>: Separadores de miles</li></ul> |
| 4 | `DPSY` | `RO` | Símbolo del punto decimal | Marcador que indica la representación de punto decimal que se va a utilizar en la impresión. | <ul><li><code>0</code>: Punto</li><li><code>1</code>: Coma</li><li><code>2</code>: Coma invertida árabe</li></ul> |
| 5–6 | `CSY` | `RO` | ID del símbolo de divisa | Referencia (ID de símbolo de moneda) a la cadena de texto que se imprime junto a los importes. | <ul><li><code>00</code>: Definido por el usuario</li><li><code>01</code>: Libra esterlina Reino Unido £</li><li><code>02</code>: Dólar $</li><li><code>03</code>: Rand sudafricano R</li><li><code>04</code>: Franco F</li><li><code>05</code>: Corona Kr</li><li><code>06</code>: Marco alemán Dm</li><li><code>07</code>: Chelín austríaco S</li><li><code>08</code>: Franco suizo Fr</li><li><code>09</code>: Florín holandés F</li><li><code>10</code>: Lira Italiana L</li><li><code>11</code>: Pesos colombiano o Pulas de Botswana P</li><li><code>12</code>: Lilangeni Swazilandia E</li><li><code>13</code>: Kina Papua Nueva Guinea K</li><li><code>14</code>: Loti Lesotho M</li><li><code>15</code>: Dalasi gambiano D</li><li><code>16</code>: Ringgits malayos Rm</li><li><code>17</code>: Lempria hondureña L</li><li><code>18</code>: Dólar mexicano N$</li><li><code>19</code>: Escudo portugués Esc</li><li><code>20</code>: Peseta española Pta</li><li><code>21</code>: Rupia indonesia Rp</li><li><code>22</code>: Marco finlandés Mk</li><li><code>23</code>: Dracma griega</li><li><code>24</code>: Rial saudí Sr</li><li><code>25</code>: Zloty polaco</li><li><code>26</code>: Kopruny Checo</li><li><code>27</code>: Corona eslovaca Sk</li><li><code>28</code>: Corona danesa Kr</li><li><code>29</code>: Dirham de Emiratos Árabes Unidos Dhs</li><li><code>30</code>: Won coreano</li><li><code>31</code>: Baht tailandés Bt</li><li><code>32</code>: Peseta española Pts</li><li><code>33</code>: Krooni Estonia Eek</li><li><code>34</code>: Lita lituana Lt</li><li><code>35</code>: Símbolo del euro €</li><li><code>36</code>: Euro sin símbolo</li><li><code>37</code>: Real brasileño R$</li><li><code>38</code>: Balboa panameño B</li><li><code>39</code>: Desconocido C</li><li><code>40</code>: Quetzal guatemalteco Q</li><li><code>41</code>: Lira turca Tl</li><li><code>42</code>: Franco belga Bfr</li><li><code>43</code>: Dinar baharaniani Bd</li><li><code>44</code>: Libra egipcia Le</li><li><code>45</code>: Dinar jordano Jd</li><li><code>46</code>: Dinar kuwatí Kd</li><li><code>47</code>: Lira libanesa Ll</li><li><code>48</code>: Rial omaní Ro</li><li><code>49</code>: Rial qatarí Qr</li><li><code>50</code>: Rial saudí Sr</li><li><code>51</code>: Rial yemení Yr</li><li><code>52</code>: Forint húngaro Ft</li><li><code>53</code>: Kuna croata Kn</li><li><code>54</code>: Lira maltesa Lm</li><li><code>55</code>: Chelín keniano Ksh</li><li><code>56</code>: Nuevo leu rumano Ron</li><li><code>57</code>: Antiguo leu rumano Rol</li><li><code>58</code>: Leu rumano antiguo o nuevo Lei</li></ul> |
| 7 | `RTPR` | `RO` | Redondeo del precio total del recibo | El redondeo del precio total para el recibo entero. | <ul><li><code>0</code>: Redondear a 1</li><li><code>1</code>: Redondear a 5</li><li><code>2</code>: Redondear a 10</li><li><code>3</code>: Redondear a 25</li><li><code>4</code>: Redondear a 50</li><li><code>5</code>: Redondear a 100</li></ul> |
| 8 | `SDY` | `RW` | Pantalla de subtotal | Un valor que determina si el subtotal debe aparecer en la pantalla de la balanza o no. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 9 | `SDT` | `RW` | Tiempo de muestra de subtotal | La longitud de tiempo antes de que la pantalla de subtotales entre en descanso. | <ul><li><code>0</code>: Tiempo límite de subtotal 1 seg</li><li><code>1</code>: Tiempo límite de subtotal 2 seg</li><li><code>2</code>: Tiempo límite de subtotal 3 seg</li><li><code>3</code>: Tiempo límite de subtotal 4 seg</li><li><code>4</code>: Tiempo límite de subtotal 5 seg</li></ul> |
| 10 | `PHM` | `RW` | Control del cabezal de impresora | Un valor que determina si se debe supervisar la resistencia al punto del cabezal de impresión y cómo hacerlo. | <ul><li><code>0</code>: Desconexión del monitor de puntos, desconexión del ahorro de puntos</li><li><code>1</code>: Activación del monitor de puntos, desactivación del ahorro de puntos, diferencia de 30 minutos</li><li><code>2</code>: Activación del monitor de puntos, desactivación del ahorro de puntos, diferencia de 4 horas</li><li><code>3</code>: Activación del monitor de puntos, activación del ahorro de puntos, diferencia de 30 minutos</li><li><code>4</code>: Activación del monitor de puntos, activación del ahorro de puntos, diferencia de 4 horas</li></ul> |
| 11 | `TD1` | `RW` | Campo de impresión de fecha y hora 1 | Valor que determina si la hora debe imprimirse en el campo de impresión Fecha 1 o no | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 12 | `LZS` | `RW` | Supresión del cero no significativo | Valor que determina si deben imprimirse los ceros al principio o no. | <ul><li><code>0</code>: No suprimir los ceros a la izquierda</li><li><code>1</code>: Suprimir los ceros a la izquierda</li></ul> |
| 13 | `PBS` | `RW` | Cajas impresas | Valor que determina si los campos de cuadros deben imprimirse en las etiquetas o no. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 14 | `OSFM` | `RW` | Modo de función en “una fase” | Un valor que determina si la balanza debe permanecer en modo de devolución/reembolso después de haber realizado una operación de devolución/reembolso. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 15 | `DWS` | `RO` | Filtro de la ventana dinámica | Filtro de la ventana dinámica | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: 1 Div</li><li><code>2</code>: 2 Divs</li><li><code>3</code>: 3 Divs</li><li><code>4</code>: 4 Divs</li><li><code>5</code>: 5 Divs</li></ul> |
| 16 | `B2_16` | `RO` | Reservado | Dígito reservado / sin uso en XS Series. | — |

## Banco 3

| Dígito | Código | Modo | Configuración | Descripción | Valores |
|:------:|:------:|:----:|---------------|-------------|---------|
| 1 | `BR` | `RO` | Variación de equilibrio | Valor que determina si la báscula debe permitir al operador balancear/volver a cero el peso cuando el peso de la bandeja se encuentra dentro de cierto rango de la capacidad de la báscula. | <ul><li><code>0</code>: 4%</li><li><code>1</code>: 10%</li></ul> |
| 2 | `BAPU` | `RO` | Equilibrado al encender | Valor que determina si la báscula debe balancearse/equilibrarse al inicio. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 3 | `LSBZ` | `RO` | Balance automático bajo cero | Si una báscula está activada, y el peso está por debajo de cero, el sistema de la máquina tiene la capacidad de equilibrarse de forma automática (volver a cero) si el peso es estable y dentro de un cierto rango. Este parámetro activa/desactiva esta función | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 4 | `RZT` | `RO` | Reducción para estabilización a cero | Cuando se utiliza una báscula in situ, se va acumulando suciedad en la bandeja y los distintos componentes de pesaje. Por lo tanto, la referencia de peso cero evoluciona con el tiempo. Esta evolución está permitida por ciertas autoridades relevantes de peso y medidas, siempre que se produzca dentro de un rango determinado. Esta configuración determina si la evolución está autorizada o no por una autoridad específica de peso y medidas. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 5 | `RTM` | `RW` | Retener modo de tara | Esta configuración especifica si la balanza debe retener la tara después de cada operación de pesaje. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 6 | `MTC` | `RO` | Cancelar tara manual | Esta configuración determina qué teclas se pueden usar para cancelar un peso de taras. | <ul><li><code>0</code>: Ninguno</li><li><code>1</code>: Tecla de tara</li><li><code>2</code>: Tecla cero</li><li><code>3</code>: Tecla cero y de tara</li></ul> |
| 7 | `PINO` | `RO` | Operación NTEP de bloqueo de precio | Esta configuración determina cuándo se puede completar una transacción según las taras. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Bloqueo de precio/tara</li><li><code>2</code>: Operación Ntep</li></ul> |
| 8 | `FKO` | `RW` | Opción de fijar tecla | Este valor determina el comportamiento de la tecla FIJAR. | <ul><li><code>0</code>: Precio unitario y tara fija</li><li><code>1</code>: Sólo tara fija</li></ul> |
| 9 | `OCD` | `RW` | Abrir cajón para cero total | Un valor que determina si una caja registradora conectada a una balanza debe abrir o no cuando el precio total es cero. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 10 | `P1P2` | `RW` | Posición de cambio de precio 1 por precio 2 | Valor utilizado para conversión a euros. Este valor determina si, cuando la balanza se ha convertido a euros, los campos Precio 1 y Precio 2 deben cambiar de posición, de manera que el euro (ahora la moneda principal) aparece como el principal precio total, mientras que la moneda antigua; por ejemplo, francos, aparece como información como moneda secundaria. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 11 | `RTCS` | `RO` | Símbolo de la divisa del total del recibo | Esta configuración determina si el símbolo de la moneda debe imprimirse junto al precio total del recibo o no | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 12 | `MPW` | `RO` | Peso mínimo preenvasado | El peso mínimo autorizado a registrar cuando la báscula funciona en modo de preenvasados. | <ul><li><code>0</code>: 1 División</li><li><code>1</code>: 20 Divisiones</li></ul> |
| 13 | `PAT` | `RO` | El preenvasado permite taras | Configuración que determina si se pueden admitir las taras cuando la báscula funciona en modo de preenvasados. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 14 | `TPZ` | `RW` | Tecla de triple cero | Valor ue determina si la tecla triple cero debe estar activada o desactivada. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 15 | `TSM` | `RW` | Sistema impositivo | Un valor que describe si el precio impreso en etiquetas/recibos incluye o no impuestos. | <ul><li><code>0</code>: Inclusivo</li><li><code>1</code>: Exclusivo</li><li><code>2</code>: Sólo los Pos inclusivos</li><li><code>3</code>: Sólo los Pos exclusivos</li></ul> |
| 16 | `TRID` | `RW` | Referencia impositiva en la descripción PLU | Valor que determina si el número de referencia impositiva debe imprimirse en la descripción del PLU o no. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |

## Banco 4

| Dígito | Código | Modo | Configuración | Descripción | Valores |
|:------:|:------:|:----:|---------------|-------------|---------|
| 1–2 | `LNR` | `RW` | Referencia numérica de idioma | Referencia numérica a la tabla de idiomas de la báscula. | <ul><li><code>00</code>: Inglés (UK)</li><li><code>01</code>: Español</li><li><code>02</code>: Rsa</li><li><code>03</code>: Francés</li><li><code>04</code>: Alemán</li><li><code>05</code>: Italiano</li><li><code>06</code>: Holandés</li><li><code>07</code>: Danés</li><li><code>08</code>: Polaco</li><li><code>09</code>: Checo</li><li><code>10</code>: Portugués</li><li><code>11</code>: Finés</li><li><code>12</code>: Noruego</li><li><code>13</code>: Turco</li><li><code>14</code>: Griego</li><li><code>15</code>: Croata</li><li><code>16</code>: Húngaro</li><li><code>17</code>: Sueco</li><li><code>18</code>: Árabe</li><li><code>19</code>: Inglés (EE.UU.)</li><li><code>20</code>: Rumano</li><li><code>21</code>: Estonio</li><li><code>22</code>: Búlgaro</li><li><code>23</code>: Ruso</li><li><code>24</code>: Ucraniano</li><li><code>25</code>: Inglés (AR)</li><li><code>26</code>: Hebreo</li></ul> |
| 3 | `KLSM` | `RW` | Disposición de tecla - Modo de ventas | Configuración de la máquina que indica la disposición del teclado cuando se usa en modo Ventas. | <ul><li><code>6</code>: Xs</li></ul> |
| 4 | `KLMM` | `RW` | Disposición de tecla - Modo administrador | Configuración de la máquina que indica la disposición del teclado cuando se usa en modo Administrador. | <ul><li><code>K</code>: Xs Abcdef</li><li><code>L</code>: Xs Turco</li><li><code>M</code>: Xs Griego</li><li><code>N</code>: Hebreo</li><li><code>O</code>: Xs Cirílico</li><li><code>P</code>: Xs Árabe</li></ul> |
| 5 | `RAS` | `RO` | Algoritmo de recibo | Esta configuración determina qué algoritmo se usa para calcular recibos. | <ul><li><code>0</code>: Sólo cuenta + art. precio, múltiples artículos</li><li><code>1</code>: Todos los precios, múltiples artículos</li><li><code>2</code>: Sólo cuenta + art. precio, múltiples artículos</li><li><code>3</code>: Todos los precios, múltiples artículos</li><li><code>4</code>: Igual que en la opción 2</li></ul> |
| 6 | `RFS` | `RO` | Formatos de recibo | Esta configuración determina el formato del recibo impreso por la báscula. | <ul><li><code>0</code>: Formato italiano, que incluye el peso de tara</li><li><code>1</code>: Línea 1</li><li><code>2</code>: Como 1 salvo la línea 3</li><li><code>3</code>: Línea de símbolos Línea 1</li><li><code>4</code>: Símbolos para cada transacción</li><li><code>5</code>: Como 2 salvo el símbolo  'X' &amp;&amp; 'artículos', sustitución por  '@' &amp;&amp; 'Un'</li><li><code>6</code>: Como 5 salvo la zona de descripción, limitada a un ancho inferior</li><li><code>7</code>: Múltiples encabezados línea peso-precio</li></ul> |
| 7 | `RFC` | `RW` | Formato de recibo - condensado | Valor que determina si el recibo debe imprimirse usando la menor cantidad de papel posible o no. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 8 | `CC` | `RW` | Cambio de cálculo | Valor que define si la balanza debe calcular el vuelto que debe entregarse al cliente cuando se realiza una transacción en efectivo. Si esta opción está desactivada, significa que el cliente debe suministrar el cambio correcto. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 9 | `DEP` | `RW` | Acceso directo a preenvasado | Un valor que define si la clave FIX autoriza la balanza al operador entrar al modo prepack. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 10 | `NWMS` | `RO` | Sistema de medida de peso nominal | Inicialmente reservada para uso interno de MP (no para el uso directo de integraciones). Banco 4 dígitos 10 Tenga en cuenta que en XM un valor de 0 significa que no está definido | <ul><li><code>0</code>: Kg</li><li><code>1</code>: Lb</li><li><code>2</code>: G</li><li><code>3</code>: Onza</li><li><code>4</code>: Oz y Lb/Oz</li></ul> |
| 11 | `USATP` | `RO` | Leyenda estadounidense del precio total | Un valor que define si la leyenda de un precio total debe imprimirse cuando la referencia de lenguaje numérico está establecida en 19 =Inglés (EUA). | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Activado</li></ul> |
| 12 | `BCA` | `RO` | Regresar al algoritmo de cálculo | Esta configuración determina qué algoritmo de retro-cálculo se puede usar para calcular precios unitarios retro-calculados. | <ul><li><code>0</code>: Desactivado</li><li><code>1</code>: Uso del peso neto (por 100 g)</li><li><code>2</code>: Uso del peso real (danés)</li><li><code>3</code>: Uso del peso neto (por Kg)</li><li><code>4</code>: Determinado por tipo de producto</li></ul> |
| 13–14 | `CRE` | `RW` | Referencia del país | Código de país / región para reglas metrológicas y formatos comerciales. | <ul><li><code>00</code>: UK</li><li><code>01</code>: España</li><li><code>02</code>: Sudáfrica</li><li><code>03</code>: Francia</li><li><code>04</code>: Alemania</li><li><code>05</code>: Italia</li><li><code>06</code>: Holanda</li><li><code>07</code>: Dinamarca</li><li><code>08</code>: Polonia</li><li><code>09</code>: República Checa</li><li><code>10</code>: Portugal</li><li><code>11</code>: Finlandia</li><li><code>12</code>: Noruega</li><li><code>13</code>: Turquía</li><li><code>14</code>: Grecia</li><li><code>15</code>: Croacia</li><li><code>16</code>: Hungría</li><li><code>17</code>: Suecia</li><li><code>18</code>: Arabia Saudí</li><li><code>19</code>: Exportación general</li><li><code>20</code>: Indonesia</li><li><code>21</code>: Australia</li><li><code>22</code>: Nueva Zelanda</li><li><code>23</code>: EE.UU.</li><li><code>24</code>: Irlanda</li><li><code>25</code>: Emiratos Árabes Unidos</li><li><code>26</code>: Canadá</li><li><code>27</code>: Malasia</li><li><code>28</code>: Zimbabwe</li><li><code>29</code>: Lituania</li><li><code>30</code>: Estonia</li><li><code>31</code>: Egipto</li><li><code>32</code>: México</li><li><code>33</code>: Panamá</li><li><code>34</code>: Bélgica</li><li><code>35</code>: Suiza</li><li><code>36</code>: Austria</li><li><code>37</code>: Túnez</li><li><code>38</code>: Rumania</li><li><code>39</code>: Bulgaria</li><li><code>40</code>: Rusia</li><li><code>41</code>: Ucrania</li><li><code>42</code>: Israel</li></ul> |
| 15 | `FSA` | `RO` | Algoritmo del cliente habitual | El algoritmo utilizado para calcular el precio cuando se vende un artículo mediante la promoción de cliente frecuente. Banco 4 Dígito,15 | <ul><li><code>0</code>: Calcular precio a partir del peso impreso</li><li><code>1</code>: Calcular precio a partir del peso calculado previamente</li><li><code>2</code>: Calcular precio a partir del peso guardado y calculado previamente</li><li><code>3</code>: Esquema de precios 3 de cliente habitual</li></ul> |
| 16 | `NDT` | `RW` | Tipo de pantalla numérica | El tipo de visualización numérica. | <ul><li><code>0</code>: Inglés</li><li><code>1</code>: Hindi</li></ul> |

---

# Valores Predeterminados de la Báscula (`MACHINE_PARAMETERS`, `CMD = 24`, `CVN = 8000`)

Referencia completa de los **80 bytes** del comando `MACHINE_PARAMETERS` (`CMD 24 / CVN 8000` sobre `MSeriesProtocol` TCP `3001`), verificada contra `XsMachineParamP8000::Format()` en `mos.dll` y las definiciones oficiales de **MXBusiness** (`Scales/Capabilities/Database/XS Series_8.0.0.0.xml`, tabla `MACH`, layout `MACHDEFAULTS_XS SERIES.xml`).

| Offset | Tipo | Código | Categoría MXBusiness | Configuración | Valores / Notas |
|-------:|:----:|:------:|----------------------|---------------|-----------------|
| `0x00..0x03` | `u32 BE` | `TRC` | Identificación | Código de trazabilidad | `0–9999` |
| `0x04` | `u8` | `LFTP1` | Avanzado | Tipo de formato de impresión (impresora 1) | `0`: Cerrado, `1`: Abierto |
| `0x05` | `u8` | `PFIDDP1` | Etiquetado | ID del formato de impresión (impresora 1) | `0–99` |
| `0x06` | `u8` | `LFTP2` | Avanzado | Tipo de formato de impresión (impresora 2) | `0`: Cerrado, `1`: Abierto |
| `0x07` | `u8` | `PFIDDP2` | Etiquetado | ID del formato de impresión (impresora 2) | `0–99` |
| `0x08` | `u8` *(inv)* | `LTYCSM` | Etiquetado | Tipo de etiqueta (modo de servicio de caja) | `0`: Separada (wire `1`), `1`: Continua (wire `0`) |
| `0x09` | `u8` | `PTM` | Etiquetado y recibo | Modo de impresión | `0`: Bajo demanda, `1`: Inmediato, `2`: Pre-envasado |
| `0x0A` | `bool` | `SYP` | Avanzado | Impresión del símbolo | `0`: No, `1`: Sí |
| `0x0B` | `bool` | `SIR` | Ticket | Recibo para un único artículo | `0`: No, `1`: Sí |
| `0x0C` | `u8` | `BIDLD` | General | ID del formato de código de barras (etiqueta predefinida) | `0–32` |
| `0x0D` | `u8` | `RBP` | Ticket | Impresión del código de barras del recibo | `0`: No, `1`: Sí, `2`: Solo subtotal |
| `0x0E` | `bool` | `TBP` | Ticket | Impresión del código de barras del talón | `0`: No, `1`: Sí |
| `0x0F` | `bool` | `TLP` | Ticket | Impresión del talón | `0`: No, `1`: Sí |
| `0x10` | `bool` | `ERP` | Avanzado | Impresión de recibo en euros | `0`: No, `1`: Sí |
| `0x11` | `u8` | `ELP` | Avanzado | Impresión de etiqueta en euros | `0`: Ninguno, `1`: Unitario y total, `2`: Solo total |
| `0x12` | `bool` | `EWP` | Avanzado | Impresión de aviso de euro | `0`: No, `1`: Sí |
| `0x13` | `bool` | `LDT` | Avanzado | Detección de etiqueta | `0`: No, `1`: Sí |
| `0x14` | `u8` | `FT` | General | Tara forzosa | `0`: Sin restricciones, `1`: Siempre requerida, `2`: Manual no sobrescribible |
| `0x15` | `u8` | `KLSM` | Avanzado | Disposición de tecla - Modo de ventas | `0–5` |
| `0x16` | `u8` | `KLMM` | Avanzado | Disposición de tecla - Modo administrador | `0–10` (`0–9, A`) |
| `0x17` | `bool` | `DR` | Ticket | Duplicar recibo | `0`: Desactivado, `1`: Activado |
| `0x18` | `u8` | `CKMD` | Uso de la máquina | Modo de caja registradora | `0`: No, `1`: Sí, `2`: Sí sin fondo |
| `0x19` | `bool` | `POSM` | Uso de la máquina | Modo PoS | `0`: No, `1`: Sí |
| `0x1A` | `bool` | `DAL` | General | Alarma de cajón | `0`: Desactivado, `1`: Activado |
| `0x1B` | `u8` | `DAD` | Avanzado | Retraso de la alarma del cajón | `0–60` seg |
| `0x1C` | `bool` | `NEA` | Avanzado | Alarma de error de red | `0`: No, `1`: Sí |
| `0x1D` | `u8` | `STRIDMM` | Avanzado | ID de mensaje (mensaje de máquina) | `0–99` |
| `0x1E` | `u8` | `OPIDD` | General | ID de usuario (predefinido) | `0–99` |
| `0x1F` | `u8` | `PFIDPL` | Etiquetado | ID del formato de impresión (etiqueta de pasaporte) | `0–99` |
| `0x20` | `bool` | `SSM` | Uso de la máquina | Modo de autoservicio | `0`: Desactivado, `1`: Activado |
| `0x21` | `u8` | `SSMKC` | Teclado | Configuración del teclado de modo de autoservicio | `0`: Solo TK, `1`: TK y estándar |
| `0x22` | `u8` *(comp)* | `HLSC` + `MEIDMH` | Encabezados y pies | Encabezado máquina + control de fuente | `0xFF` si `HLSC=1` (tabla logos), sino `MEIDMH` (`0–99`) |
| `0x23` | `u8` *(comp)* | `FLSC` + `MEIDMF` | Encabezados y pies | Pie página máquina + control de fuente | `0xFF` si `FLSC=1` (tabla logos), sino `MEIDMF` (`0–99`) |
| `0x24` | `bool` | `BGLPC` | Etiquetado | Control de impresión de etiquetas de bolsa | `0`: No imprimir, `1`: Imprimir |
| `0x25` | `u8` | `P2OM` | Avanzado | Modo de funcionamiento de impresora 2 | `0`: Desactivado, `1`: Recibo/informe, `2`: Etiqueta, `3`: Todos |
| `0x26` | `u8` | `RLMO` | Avanzado | Ajuste del margen izquierdo del recibo | `0–99` |
| `0x27` | `u8` *(comp)* | `DL` + `DLC` | Etiquetado | Etiqueta duplicada + cuenta | `0` si `DL=0`, sino `DLC` (`0–9`) |
| `0x28` | `bool` | `OSLM` | Etiquetado | Modo de etiquetas en "una fase" | `0`: No, `1`: Sí |
| `0x29` | `u8` | `PFIDRP` | Etiquetado | ID del formato de impresión (nuevo precio) | `0–99` |
| `0x2A` | `u8` | `BIDRP` | Avanzado | ID del formato de código de barras (nuevo precio) | `0–32` |
| `0x2B` | `u8` | `RWEC` | Avanzado | Control de indicación de peso de nuevos precios | `0`: Entrada manual, `1`: Pesado |
| `0x2C` | `bool` | `RPTC` | Avanzado | Control del total de nuevos precios | `0`: No totalizar, `1`: Totalizar |
| `0x2D` | `u8` | `PBT` | Avanzado | Tipo de código de barras de pasaporte | `0`: Code 128, `1`: PDF417, `2`: Databar Expanded |
| `0x2E` | `u8` | `PKS` | Avanzado | Configuración de tecla de impresión | `0`: Tecla Total, `1`: Tecla Subtotal |
| `0x2F..0x30` | `u16 BE` | `LPS` | Avanzado | Velocidad de impresión de etiquetas | `30–100`% |
| `0x31..0x32` | `u16 BE` | `RPS` | Avanzado | Velocidad de impresión de recibo | `30–140`% |
| `0x33..0x34` | `u16 BE` | `PPS` | Avanzado | Velocidad de impresión de impresora 2 | `30–100`% |
| `0x35` | `u8` | `DLT` | Avanzado | Mostrar tipo de logotipo | `0`: Predefinido, `1`: Usuario, `2`: Mensaje de ventas |
| `0x36` | `u8` | `MEIDD` | Avanzado | ID de medios (Visualización) (General) | `0–99` |
| `0x37..0x3A` | `u32 BE` | `ROK` | Avanzado | Teclado de operación de recibo | `0–999999` |
| `0x3B..0x3E` | `u32 BE` | `LOK` | Avanzado | Teclado de funcionamiento de etiqueta | `0–999999` |
| `0x3F..0x42` | `u32 BE` | `POK` | Avanzado | Teclado de operación de pre-envasado | `0–999999` |
| `0x43..0x46` | `u32 BE` | `SMK` | Avanzado | Teclado de modo subtotal | `0–999999` |
| `0x47..0x4A` | `u32 BE` | `PMK` | Avanzado | ID de teclado (Modo de pago) | `0–999999` |
| `0x4B` | `u8` | `RBH` | Avanzado | Altura del código de barras del recibo | `5–20` mm |
| `0x4C` | `u8` | — | Reservado | Preservado intacto en `raw` | — |
| `0x4D` | `u8` *(inv)* | `LTMC` | Avanzado | Control de mensaje de recogida de etiqueta | `0`: Mensaje activado (wire `1`), `1`: Desactivado (wire `0`) |
| `0x4E` | `bool` | `TBRF` | Avanzado | Ajustado a barra de corte | `0`: No, `1`: Sí |
| `0x4F` | `u8` | `EFTID` | Avanzado | ID de sistema EFT | `0–10` |

> **Departamento predeterminado (`DID`, `0–99`):** No viaja dentro de los 80 bytes de `CMD 24`. En MXBusiness (`mos.dll` `XsMachineParamP8000` / `MosDeptNameMcash1`) se **lee** desde `ASSETINFO` (`CMD 121`, `CVN 8000`, offset `0x87`, con `DESCD` en `0x88..0x9C`) y se **escribe** mediante `MACHINE_DEPT_ASSIGN` (`CMD 40`, `CVN 11`, tabla de 32 bytes indexada por el `net_id` / `MID` `0..31` de la báscula vía Read-Modify-Write).
>
> **ID anuncio predeterminado (`AID`, `0–99`):** Se **lee** y **escribe** mediante `ADVERT_ASSIGN` (`CMD 44`, `CVN 11`, tabla de 32 slots indexada por `net_id` `0..31` + byte final `0x30`, 33 bytes en escritura vía Read-Modify-Write).
>
> **Parámetros de referencia de perfil MXBusiness** (persistidos únicamente en el perfil de OpenScale; no existen en `xsp8000.dri` ni en `mos.dll`): `KDIDD` (Diseño teclado teclas dedicadas), `KDIDTK` (Diseño teclado TK), `KDIDU` (Diseño teclado funciones de usuario) y `STTIDMM` (Categoría mensaje de máquina = `14`).

---

# Valores Predeterminados de Parámetros de Red (`SYS`, `CMD 86 / 71 / 126`)

Referencia completa de los **24 parámetros de red** de **MXBusiness** (`Scales/Capabilities/Database/XS Series_8.0.0.0.xml`, tabla `SYS`, layout `SYSDEFAULTS_XS SERIES.xml`), verificada contra `MosNetworkParametersP7700` en `mos.dll` sobre `MSeriesProtocol` TCP `3001`.

MXBusiness transmite esta configuración mediante **3 comandos** consecutivos:

1. **`CMD = 86` (`0x56`), `CVN = 7700` (`0x1E14`)** — `NETWORK_PARAMETERS` (**21 bytes** en `Q`/`U`).
2. **`CMD = 71` (`0x47`), `CVN = 6200` (`0x1838`)** — `AUDIT_CONFIG` (**4 bytes** en `Q` con `[0,0,0,0]` y `U`).
3. **`CMD = 126` (`0x7E`), `CVN = 7200` (`0x1C20`)** — `SCALE_REPORT_HEADER` (**202 bytes** en `U`: `0x01` + cadena CP1252 NUL-terminada de hasta 200 caracteres).

## Trama principal (`CMD = 86`, `CVN = 7700`, 21 bytes)

| Offset | Tipo | Código | Categoría MXBusiness | Configuración | Valores / Notas |
|-------:|:----:|:------:|----------------------|---------------|-----------------|
| `0x00` | `u8` | `AE` | General → General | Entrada de cuenta | `0`: Libre, `1`: Validado |
| `0x01` | `u8` | `RCTP` | Informes → Informes | Informe de config de dos periodos | `0`: Un periodo, `1`: Dos periodos |
| `0x02` | `u8` | `RCFCU` | Informes → Informes | Informe de config de cómputo de efectivo total | `0`: No, `1`: Sí, `2`: Auto |
| `0x03` | `bool` | `RCDC` | Informes → Informes | Informe de config de efectivo detallado | `0`: No, `1`: Sí |
| `0x04` | `bool` | `RCPT` | Informes → Informes | Informe de config de totales de ART | `0`: No, `1`: Sí *(predeterminado `1`)* |
| `0x05` | `bool` | `RCPRT` | Informes → Informes | Informe de configuración de totales de tirada de paquete | `0`: No, `1`: Sí |
| `0x06` | `u8` | `SAOSTR` | Informes → Informes | Informe de totales de venta de balanza | `0`: Imprimir importe de ventas, `1`: Ocultar importe de ventas |
| `0x07` | `bool` | `TWPOR` | Ticket → General | Impresión del Peso Total en recibo | `0`: No, `1`: Sí |
| `0x08` | `bool` | `LSD` | Ticket → General | Muestra del último subtotal | `0`: No, `1`: Sí |
| `0x09` | `bool` | `PPL` | General → General | Bloqueo de ART preenvasado | `0`: No, `1`: Sí |
| `0x0A` | `u8` | `ORID` | Avanzado → Avanzado | ID del papel de operador | `0–9` *(predeterminado `9`)* |
| `0x0B` | `u8` | `SR` | Ticket → General | Recibos de resumen | `0`: Sin resumen, `1`: Subtotal resumen, `2`: Recibo detallado |
| `0x0C` | `u8` | `CNC` | General → General | Control de números de cliente | `0`: Autogenerar, `1`: Entrada manual |
| `0x0D` | `u8` | `OIT` | General → General | Tiempo de desconexión por inactividad del operador | `0–60` min (`0` = desactivado) |
| `0x0E` | `u8` *(comp)* | `PPFC` + `PFIDPPL` | General → Promoción | Control + ID formato impresión promocional | `0xFF` si `PPFC=0` (formato del ART), sino `PFIDPPL` (`0–103`) |
| `0x0F` | `u8` *(comp)* | `PBC` + `BIDPPB` | General → Promoción | Control + ID código de barras promocional | `0x00` si `PBC=0` (código del ART), sino `BIDPPB` (`1–32`, pred. `1`) |
| `0x10` | `bool` | `PLUTL` | General → Transacciones | Bloqueo de transacción de ART | `0`: Desactivado, `1`: Activado |
| `0x11..0x14` | `u32 BE` | `MMT` | General → General | Máxima tara manual | `0–995000` |

## Configuración de auditoría y transacciones (`CMD = 71`, `CVN = 6200`, 4 bytes)

| Offset | Tipo | Código | Categoría MXBusiness | Configuración | Valores / Notas |
|-------:|:----:|:------:|----------------------|---------------|-----------------|
| `0x00` | `u8` *(inv)* | `AMC` | General → Transacciones | Configuración del modo auditoría | `0`: Activado (wire `1`), `1`: Desactivado (wire `0`) |
| `0x01`, `0x03` | `u8` *(par)* | `TBC` | General → Transacciones | Transacción de Configuración Buffer | `0` Circular → `(1, 1)`; `1` Lineal → `(2, 0)`; `2` Lineal con anulación → `(2, 1)` |
| `0x02` | `u8` *(map)* | `TFL` | General → Transacciones | Filtro de transacción | Remapeo wire: `0→0`, `1(Recibo)→2`, `2(Etiqueta)→1`, `3→3`, `4(Ventas)→0`, `5(Stock)→5`, `6(Stock/Ventas)→0`, `7(Cuenta)→6`, `8(Cuenta minorista)→4`, `9(Tirada paquete)→7`, `10(Subtotales)→8` |

## Encabezado de informe (`CMD = 126`, `CVN = 7200`, 202 bytes)

| Offset | Tipo | Código | Categoría MXBusiness | Configuración | Valores / Notas |
|-------:|:----:|:------:|----------------------|---------------|-----------------|
| `0x00` | `u8` | — | Cabecera | ID de registro | Siempre `0x01` |
| `0x01..0xC9` | `cstr` | `SRH` | Informes → General | Encabezado del informe de balanza | Cadena CP1252 terminada en `0x00`, máx. 200 caracteres |


