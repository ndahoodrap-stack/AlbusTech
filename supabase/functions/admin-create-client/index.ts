// Crea, repone contraseñas y elimina clientes de la tarjeta de fidelización.
// Solo puede llamarlo un usuario con fila en public.admins.
// Requiere las variables de entorno automáticas de Supabase:
//   SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (la service role nunca sale del servidor).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").replace(/\s+/g, "");
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Configuración del servidor incompleta" }, 500);
  }

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ error: "No autorizado" }, 401);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Verifica al que llama y que sea administrador del taller.
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  const user = userData?.user;
  if (userErr || !user) return json({ error: "No autorizado" }, 401);

  const { data: adminRow } = await admin
    .from("admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!adminRow) return json({ error: "Solo administradores" }, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }

  const action = body?.action;

  if (action === "create_client") {
    const name = String(body.name || "").trim();
    const username = String(body.username || "").trim().toLowerCase();
    const password = String(body.password || "");
    const tier = ["gold", "green", "violet"].includes(body.tier) ? body.tier : "gold";
    if (name.length < 2) return json({ error: "Nombre requerido" }, 400);
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) return json({ error: "Usuario: 3-30 chars (a-z, 0-9, . _ -)" }, 400);
    if (password.length < 6) return json({ error: "Contraseña mínimo 6 caracteres" }, 400);

    const email = `${username}@clientes.albustech.app`;
    const { data: created, error: cErr } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { role: "client", username, name },
    });
    if (cErr) return json({ error: cErr.message }, 400);

    const { data: row, error: iErr } = await admin.from("loyalty_clients").insert({
      auth_user_id: created.user.id, name, username, tier, stamps: 0, active: true,
    }).select().single();
    if (iErr) {
      // rollback del usuario de auth si falla la ficha
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: iErr.message }, 400);
    }
    return json({ ok: true, client: row });
  }

  if (action === "reset_password") {
    const clientId = String(body.client_id || "");
    const password = String(body.password || "");
    if (password.length < 6) return json({ error: "Contraseña mínimo 6 caracteres" }, 400);
    const { data: row } = await admin.from("loyalty_clients").select("auth_user_id").eq("id", clientId).single();
    if (!row?.auth_user_id) return json({ error: "Cliente no encontrado" }, 404);
    const { error } = await admin.auth.admin.updateUserById(row.auth_user_id, { password });
    if (error) return json({ error: error.message }, 400);
    return json({ ok: true });
  }

  if (action === "delete_client") {
    const clientId = String(body.client_id || "");
    const { data: row } = await admin.from("loyalty_clients").select("auth_user_id").eq("id", clientId).single();
    if (row?.auth_user_id) await admin.auth.admin.deleteUser(row.auth_user_id);
    await admin.from("loyalty_clients").delete().eq("id", clientId);
    return json({ ok: true });
  }

  return json({ error: "Acción desconocida" }, 400);
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
}