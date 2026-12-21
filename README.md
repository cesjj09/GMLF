# GMLF · Gestor de boletos

Web para llevar el registro de una rifa (**Rifa de Televisor**, 6 de enero de 2027, Comayagua, L 100 por boleto).
La venta de cada boleto se hace de forma privada: la web solo guarda el registro de su disponibilidad.

- **Público:** ve cuántos boletos siguen disponibles, filtra por estado o vendedor, busca un número y puede **solicitar** un boleto disponible (queda *En revisión*).
- **Vendedor:** inicia sesión, ve solo los boletos de su rango y **confirma y cierra** o **rechaza** las solicitudes.
- **Administrador:** gestiona boletos y vendedores (CRUD completo) y también puede revisar cualquier solicitud.

## Tecnología

| Parte | Elección | Por qué |
|---|---|---|
| Web | HTML + CSS + JavaScript (módulos ES), sin compilar | Funciona tal cual en GitHub Pages |
| Datos y login | [Supabase](https://supabase.com) (PostgreSQL + Auth + RLS) | Base de datos real, contraseñas cifradas y permisos por fila |
| Solicitudes públicas | Supabase Edge Function + límites en la base de datos | El público escribe solo a través de una función, sin Captcha, con límites anti-abuso |
| Tipografías | Big Shoulders Display y Barlow, alojadas en `assets/fonts` (licencia OFL) | Sin depender de servicios externos |

## Estructura

```
index.html        Página pública
admin.html        Login y panel de administración
css/styles.css    Estilos (negro, blanco, rojo y azul eléctrico)
js/config.js      URL del proyecto, clave pública y datos del evento
js/public.js      Lógica de la página pública
js/admin.js       Lógica del panel (login, boletos, vendedores)
supabase/schema.sql   Esquema inicial, reglas, seguridad (RLS) y datos de prueba
supabase/002_solicitudes.sql   Estado «En revisión», acceso de vendedores y función de solicitud
supabase/003_sin_captcha.sql   Límites anti-abuso de las solicitudes (sin Captcha)
supabase/004_solicitar_sin_asignar.sql   Permite solicitar boletos sin vendedor (los aprueba solo el administrador)
supabase/functions/solicitar-boleto/   Edge Function que recibe las solicitudes
assets/           Logo, favicon y tipografías
```

## Base de datos

Tablas: `boleto`, `vendedor`, `admin` (ver `supabase/schema.sql`).

Reglas que aplica la propia base de datos (no solo la web):

- Boletos numerados del 1 al 250.
- Cada vendedor tiene un rango de mínimo 10 boletos y los rangos no se pueden cruzar.
- Al crear o ampliar un rango, esos boletos pasan a **Disponible**. Al reducirlo o borrar al vendedor, vuelven a **No asignado**.
- No se puede quitar un rango que tenga boletos vendidos ni borrar un vendedor con ventas.
- El **pago** (Efectivo, Pendiente, Transferencia) solo existe en boletos **Vendido**. Los datos del cliente solo existen en boletos **En revisión** o **Vendido**.
- No se puede quitar un rango con boletos *En revisión* ni borrar un vendedor que los tenga.

## Estados de un boleto

| Estado | Significado |
|---|---|
| No asignado | Todavía no pertenece a ningún vendedor. También se puede solicitar: lo aprueba solo el administrador |
| Disponible | Tiene vendedor y se puede solicitar |
| En revisión | Alguien lo solicitó; su vendedor debe confirmarlo o rechazarlo. No vence solo |
| Vendido | Venta cerrada, con forma de pago |

**Solo se pueden solicitar boletos *Disponible* o *No asignado*.** Los *En revisión* y *Vendido* no se pueden pedir (lo impide la propia base de datos, no solo la web).

**Boletos sin vendedor (*No asignado*):** el público los puede solicitar igual. Esas solicitudes **solo las ve, aprueba o rechaza un administrador** (los vendedores no las ven ni pueden tocarlas) y aparecen en la pestaña *Solicitudes* marcadas como «Sin vendedor». Si se rechazan, el boleto vuelve a *No asignado*; si se aprueban, queda *Vendido* sin vendedor y no cuenta para ningún vendedor.

**Flujo:** visitante solicita (nombre y teléfono + ventana de confirmar) → *En revisión* → el vendedor contacta y cobra → **Confirmar y cerrar venta** (*Vendido*) o **Rechazar** (vuelve a *Disponible* y se borran los datos del cliente). Cada cambio en el panel pide confirmación antes de guardarse.

**Venta directa:** si un **vendedor** con la sesión iniciada abre un boleto **suyo** y *Disponible* (en la página pública o con el botón **Vender** del panel), lo registra como *Vendido* de inmediato, sin pasar por *En revisión*. Un vendedor no puede vender boletos de otro vendedor ni boletos *No asignado*. El administrador puede vender cualquiera.

## Seguridad

- Las contraseñas **no se guardan en tablas propias**: las gestiona Supabase Auth (cifradas). La tabla `admin` solo guarda nombre y correo.
- El público solo puede leer número, estado y vendedor del boleto. **No** puede leer nombres ni teléfonos de clientes, ni teléfonos ni correos de vendedores.
- El público no escribe directamente en la base: solo puede pedir un boleto mediante la Edge Function. Como no hay Captcha, la base de datos limita el abuso: máximo **5 solicitudes por teléfono** (sin importar cómo lo escriban) y **15 solicitudes en 10 minutos** entre todos; además hay un campo trampa para bots y la función solo acepta peticiones desde tu sitio. Dos personas no pueden apartar el mismo boleto.
- Un boleto *En revisión* no vence solo: si alguien aparta boletos sin intención de comprar, el vendedor o el administrador lo **rechaza** y vuelve a *Disponible*.
- Un **vendedor** solo ve y modifica los boletos de su rango (nunca los boletos sin vendedor), y solo puede cambiar estado, pago y datos del cliente (nunca el número ni el vendedor). El vendedor se reconoce por el correo registrado en su ficha.
- Los administradores (tabla `admin`) pueden gestionar todo.
- La página pública usa un cliente sin sesión, así nunca muestra datos privados aunque hayas iniciado sesión en el mismo navegador.
- `js/config.js` contiene la clave **publishable** (pública por diseño; la protege RLS). **Nunca** subas la clave `service_role`/`secret` ni la contraseña de la base de datos. El `.gitignore` bloquea los archivos `.env`.
- Los datos de prueba son genéricos (Vendedor 1, 2 y 3). Bórralos o edítalos desde el panel antes de usar la rifa de verdad.

## Crear un administrador

1. En Supabase: **Authentication → Users → Add user → Create new user**. Escribe correo y contraseña y marca *Auto Confirm User*.
2. En **SQL Editor** ejecuta (cambiando nombre y correo):

   ```sql
   insert into public.admin (id, nombre, correo)
   select id, 'Nombre del admin', email
   from auth.users
   where email = 'correo@ejemplo.com';
   ```
3. Entra en `admin.html` con ese correo y contraseña.

Recomendado: en **Authentication → Sign In / Providers**, desactiva *Allow new users to sign up* para que nadie más pueda crear cuentas.

## Dar acceso a un vendedor

1. En la pestaña **Vendedores** del panel, edita al vendedor y escribe su **correo de acceso**.
2. En Supabase: **Authentication → Users → Add user** con ese mismo correo y una contraseña (marca *Auto Confirm User*). Pásale el correo y la contraseña.
3. El vendedor entra en `admin.html` y ve solo sus solicitudes y boletos.

## Solicitudes sin Captcha

La página se pensó para muy poco tráfico, así que las solicitudes no llevan Captcha. Si algún día hay abuso:
- Rechaza las solicitudes falsas desde la pestaña **Solicitudes** (el boleto vuelve a *Disponible*).
- Puedes bajar los límites en `supabase/003_sin_captcha.sql` (función `solicitar_boleto`, líneas de `limite_solicitudes` y `demasiadas_solicitudes`) y volver a aplicarlo.
- La función se despliega desde `supabase/functions/solicitar-boleto` (`supabase functions deploy solicitar-boleto --no-verify-jwt`). Si usas otro dominio para la web, agrégalo a `ORIGENES_PERMITIDOS` en `index.ts`.
- El secreto `TURNSTILE_SECRET_KEY` de Supabase ya no se usa: puedes borrarlo.

## El administrador puede editar cualquier boleto

En el formulario **Editar**, el administrador elige el **vendedor** de cualquier boleto (o «Sin vendedor») y su estado: Disponible, En revisión, Vendido o No asignado. Un boleto sin vendedor puede quedar **Vendido y pagado**, y después asignarse a un vendedor aunque el número esté fuera de su rango; el formulario avisa de ello. Un boleto Disponible siempre necesita vendedor. Los vendedores no ven ese campo y solo editan sus boletos. Requiere aplicar `supabase/005_admin_asigna_vendedor.sql` (ya aplicada en el proyecto «Rifa»).

## Panel de boletos en celular

En pantallas de hasta 640 px la pestaña **Boletos** muestra tarjetas en lugar de tabla (una por fila). Cada tarjeta enseña el número y el estado (color del borde y etiqueta). Al tocarla se despliega, sin recargar, con número, vendedor, comprador y, si existen, teléfono y pago; solo entonces aparece **Editar**, que abre el mismo formulario y la misma confirmación que en escritorio. Solo hay una tarjeta abierta a la vez. Los filtros, el buscador y «Limpiar filtros» funcionan igual. La pestaña **Solicitudes** también: al desplegar una solicitud aparecen sus datos y los botones **Confirmar y cerrar venta** y **Rechazar**. La pestaña **Vendedores** (solo administrador) usa el mismo patrón: al desplegar una tarjeta aparecen sus datos y los botones **Editar** y **Borrar**. En pantallas más grandes sigue la tabla de siempre.

## Publicar en GitHub Pages

**Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)`**.
La web quedará en `https://cesjj09.github.io/GMLF/`.

## Probar en local

```bash
python3 -m http.server 8000
# abre http://localhost:8000
```
