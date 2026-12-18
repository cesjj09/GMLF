# GMLF · Gestor de boletos

Web para llevar el registro de una rifa (**Rifa de Televisor**, 6 de enero de 2027, Comayagua, L 100 por boleto).
La venta de cada boleto se hace de forma privada: la web solo guarda el registro de su disponibilidad.

- **Público:** ve cuántos boletos siguen disponibles, filtra por estado o vendedor y busca un número.
- **Administrador:** inicia sesión y gestiona boletos y vendedores (CRUD completo).

## Tecnología

| Parte | Elección | Por qué |
|---|---|---|
| Web | HTML + CSS + JavaScript (módulos ES), sin compilar | Funciona tal cual en GitHub Pages |
| Datos y login | [Supabase](https://supabase.com) (PostgreSQL + Auth + RLS) | Base de datos real, contraseñas cifradas y permisos por fila |
| Tipografías | Big Shoulders Display y Barlow, alojadas en `assets/fonts` (licencia OFL) | Sin depender de servicios externos |

## Estructura

```
index.html        Página pública
admin.html        Login y panel de administración
css/styles.css    Estilos (negro, blanco, rojo y azul eléctrico)
js/config.js      URL del proyecto, clave pública y datos del evento
js/public.js      Lógica de la página pública
js/admin.js       Lógica del panel (login, boletos, vendedores)
supabase/schema.sql   Esquema, reglas, seguridad (RLS) y datos de prueba
assets/           Logo, favicon y tipografías
```

## Base de datos

Tablas: `boleto`, `vendedor`, `admin` (ver `supabase/schema.sql`).

Reglas que aplica la propia base de datos (no solo la web):

- Boletos numerados del 1 al 250.
- Cada vendedor tiene un rango de mínimo 10 boletos y los rangos no se pueden cruzar.
- Al crear o ampliar un rango, esos boletos pasan a **Disponible**. Al reducirlo o borrar al vendedor, vuelven a **No asignado**.
- No se puede quitar un rango que tenga boletos vendidos ni borrar un vendedor con ventas.
- El **pago** (Efectivo, Pendiente, Transferencia) y los datos del cliente solo existen en boletos **Vendido**.

## Seguridad

- Las contraseñas **no se guardan en tablas propias**: las gestiona Supabase Auth (cifradas). La tabla `admin` solo guarda nombre y correo.
- El público solo puede leer número, estado y vendedor del boleto. **No** puede leer nombres ni teléfonos de clientes, ni teléfonos de vendedores.
- Solo los usuarios registrados en la tabla `admin` pueden crear, editar o borrar.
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

## Publicar en GitHub Pages

**Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)`**.
La web quedará en `https://cesjj09.github.io/GMLF/`.

## Probar en local

```bash
python3 -m http.server 8000
# abre http://localhost:8000
```
