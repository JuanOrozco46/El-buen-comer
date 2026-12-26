import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "../../../../lib/auth";

const EVOLUTION_API_URL = process.env.EVOLUTION_API_URL;
const EVOLUTION_API_KEY = process.env.EVOLUTION_API_KEY;
const EVOLUTION_INSTANCE_NAME = process.env.EVOLUTION_INSTANCE_NAME || "Arroceria";

async function configureCallNoticeAndWebhook(params: {
  baseUrl: string;
  apiKey: string;
  instanceName: string;
  enableCallNotice: boolean;
  appUrl?: string;
}) {
  const { baseUrl, apiKey, instanceName, enableCallNotice, appUrl } = params;
  const headers = {
    "Content-Type": "application/json",
    apikey: apiKey,
  };

  // 1. Read existing instance settings so we don't clobber other flags
  let currentSettings: any = {};
  try {
    const sRes = await fetch(`${baseUrl}/settings/find/${instanceName}`, {
      headers: { apikey: apiKey },
      cache: "no-store",
    });
    if (sRes.ok) {
      const sJson = await sRes.json();
      currentSettings = sJson?.settings || sJson || {};
    }
  } catch {
    // Use safe defaults below
  }

  // STEALTH ANTI-BLOCKING (Option B):
  // Keep rejectCall: false and msgCall: "" so WhatsApp NEVER sees an instant robotic hangup.
  // Our /api/whatsapp webhook listens to CALL events, waits 12-18s, and sends a varied human reply.
  const settingsPayload = {
    rejectCall: false,
    msgCall: "",
    groupsIgnore: currentSettings.groupsIgnore ?? true,
    alwaysOnline: currentSettings.alwaysOnline ?? false,
    readMessages: currentSettings.readMessages ?? false,
    readStatus: currentSettings.readStatus ?? false,
    syncFullHistory: currentSettings.syncFullHistory ?? false,
  };

  let settingsUpdated = false;
  let settingsError = "";
  for (const ep of [
    `${baseUrl}/settings/set/${instanceName}`,
    `${baseUrl}/v2/settings/set/${instanceName}`,
  ]) {
    try {
      const res = await fetch(ep, {
        method: "POST",
        headers,
        body: JSON.stringify(settingsPayload),
      });
      if (res.ok) {
        settingsUpdated = true;
        break;
      }
      settingsError = `${res.status} ${await res.text().catch(() => "")}`;
    } catch (e: any) {
      settingsError = e.message;
    }
  }

  // 2. Read existing webhook config to preserve exact URL & existing events, ensuring CALL + MESSAGES_UPSERT are active
  let webhookUrl = appUrl ? `${appUrl.replace(/\/$/, "")}/api/whatsapp` : `${(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "")}/api/whatsapp`;
  let existingEvents: string[] = [];
  try {
    const wRes = await fetch(`${baseUrl}/webhook/find/${instanceName}`, {
      headers: { apikey: apiKey },
      cache: "no-store",
    });
    if (wRes.ok) {
      const wJson = await wRes.json();
      const wh = wJson?.webhook || wJson || {};
      if (typeof wh.url === "string" && wh.url.startsWith("http")) {
        webhookUrl = wh.url;
      }
      if (Array.isArray(wh.events)) {
        existingEvents = wh.events;
      }
    }
  } catch {
    // Fallback to default webhookUrl
  }

  const desiredEvents = Array.from(
    new Set([
      ...existingEvents.filter((e) => typeof e === "string" && e.length > 0),
      "MESSAGES_UPSERT",
      ...(enableCallNotice ? ["CALL"] : []),
    ])
  ).filter((e) => (enableCallNotice ? true : e.toUpperCase() !== "CALL"));

  let webhookUpdated = false;
  let webhookError = "";
  for (const ep of [
    `${baseUrl}/webhook/set/${instanceName}`,
    `${baseUrl}/webhook/instance/set`,
  ]) {
    try {
      const res = await fetch(ep, {
        method: "POST",
        headers,
        body: JSON.stringify({
          webhook: {
            enabled: true,
            url: webhookUrl,
            webhookByEvents: false,
            events: desiredEvents,
          },
        }),
      });
      if (res.ok) {
        webhookUpdated = true;
        break;
      }
      webhookError = `${res.status} ${await res.text().catch(() => "")}`;
    } catch (e: any) {
      webhookError = e.message;
    }
  }

  return {
    settingsUpdated,
    webhookUpdated,
    webhookUrl,
    events: desiredEvents,
    settingsError: settingsUpdated ? undefined : settingsError,
    webhookError: webhookUpdated ? undefined : webhookError,
  };
}

/**
 * GET /api/admin/whatsapp
 * Read instance connection status and call-rejection settings without changing Evolution's socket.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !["ADMIN", "CASHIER", "WAITER"].includes(session.user.role || "")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !EVOLUTION_INSTANCE_NAME) {
      return NextResponse.json({
        configured: false,
        status: "NOT_CONFIGURED",
        message: "Variables de entorno de Evolution API no configuradas (.env)",
      });
    }

    const baseUrl = EVOLUTION_API_URL.replace(/\/$/, "");

    // Read-only check of call rejection setting & webhook CALL event
    let rejectCallEnabled = false;
    let callWebhookEnabled = false;
    try {
      const [sRes, wRes] = await Promise.all([
        fetch(`${baseUrl}/settings/find/${EVOLUTION_INSTANCE_NAME}`, {
          headers: { apikey: EVOLUTION_API_KEY },
          cache: "no-store",
        }).catch(() => null),
        fetch(`${baseUrl}/webhook/find/${EVOLUTION_INSTANCE_NAME}`, {
          headers: { apikey: EVOLUTION_API_KEY },
          cache: "no-store",
        }).catch(() => null),
      ]);
      if (sRes?.ok) {
        const sData = await sRes.json().catch(() => ({}));
        const sObj = sData?.settings || sData || {};
        rejectCallEnabled = Boolean(sObj.rejectCall);
      }
      if (wRes?.ok) {
        const wData = await wRes.json().catch(() => ({}));
        const wObj = wData?.webhook || wData || {};
        const evs: string[] = Array.isArray(wObj.events) ? wObj.events : [];
        callWebhookEnabled = evs.some((e) => String(e).toUpperCase() === "CALL");
      }
    } catch {
      // Ignore read errors for optional metadata
    }

    // Try to fetch instance info/status
    const endpoints = [
      `${baseUrl}/instance/connectionState/${EVOLUTION_INSTANCE_NAME}`,
      `${baseUrl}/instance/fetchInstances?instanceName=${EVOLUTION_INSTANCE_NAME}`,
    ];

    for (const url of endpoints) {
      try {
        const res = await fetch(url, {
          headers: { apikey: EVOLUTION_API_KEY },
          cache: "no-store",
        });
        if (res.ok) {
          const data = await res.json();
          // Normalize response
          const state = data?.instance?.state || data?.state || data?.[0]?.instance?.state || "unknown";

          return NextResponse.json({
            configured: true,
            status: state === "open" ? "CONNECTED" : "DISCONNECTED",
            instanceName: EVOLUTION_INSTANCE_NAME,
            rejectCallEnabled,
            callWebhookEnabled,
            raw: data,
          });
        }
      } catch {
        continue;
      }
    }

    return NextResponse.json({
      configured: true,
      status: "DISCONNECTED",
      instanceName: EVOLUTION_INSTANCE_NAME,
      rejectCallEnabled,
      callWebhookEnabled,
      message: "No se pudo verificar el estado de la instancia.",
    });
  } catch (error: any) {
    console.error("[WhatsApp Admin] GET Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

/**
 * POST /api/admin/whatsapp
 * Initialize instance and auto-configure webhook.
 */
export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !EVOLUTION_INSTANCE_NAME) {
      return NextResponse.json(
        { error: "Variables de entorno de Evolution API no configuradas." },
        { status: 400 }
      );
    }

    const baseUrl = EVOLUTION_API_URL.replace(/\/$/, "");
    const headers = {
      "Content-Type": "application/json",
      apikey: EVOLUTION_API_KEY,
    };

    console.log("[WhatsApp Admin] Initializing instance:", EVOLUTION_INSTANCE_NAME);
    console.log("[WhatsApp Admin] Base URL:", baseUrl);

    // 1. Create instance (or skip if already exists)
    const createEndpoints = [
      `${baseUrl}/instance/create`,
      `${baseUrl}/v2/instance/create`,
    ];

    let created = false;
    for (const ep of createEndpoints) {
      try {
        console.log("[WhatsApp Admin] Trying create at:", ep);
        const res = await fetch(ep, {
          method: "POST",
          headers,
          body: JSON.stringify({
            instanceName: EVOLUTION_INSTANCE_NAME,
            token: EVOLUTION_API_KEY,
            qrcode: true,
            integration: "WHATSAPP-BAILEYS",
          }),
        });

        const data = await res.json().catch(() => ({}));
        console.log(`[WhatsApp Admin] Create at ${ep} returned status: ${res.status}`, data);

        if (res.ok || res.status === 403 || JSON.stringify(data).includes("already exists")) {
          created = true;
          break;
        }
      } catch (err: any) {
        console.error(`[WhatsApp Admin] Create error at ${ep}:`, err.message);
        continue;
      }
    }

    if (!created) {
      console.error("[WhatsApp Admin] Failed to create instance after trying all endpoints.");
      return NextResponse.json(
        { error: "No se pudo crear la instancia de Evolution." },
        { status: 500 }
      );
    }

    // 2. Auto-configure webhook (MESSAGES_UPSERT + CALL) in stealth mode (rejectCall: false, msgCall: "")
    const body = await req.json().catch(() => ({}));
    const appUrl = body.appUrl || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const configResult = await configureCallNoticeAndWebhook({
      baseUrl,
      apiKey: EVOLUTION_API_KEY,
      instanceName: EVOLUTION_INSTANCE_NAME,
      enableCallNotice: true,
      appUrl,
    });

    return NextResponse.json({
      success: true,
      instanceCreated: created,
      webhookConfigured: configResult.webhookUpdated,
      callNoticeConfigured: configResult.webhookUpdated,
      webhookUrl: configResult.webhookUrl,
      message: configResult.webhookUpdated
        ? "Instancia inicializada, webhook y aviso automático de llamadas (modo sigiloso) configurados."
        : "Instancia creada pero no se pudo configurar el webhook automáticamente.",
    });
  } catch (error: any) {
    console.error("[WhatsApp Admin] POST Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/whatsapp
 * Safely updates stealth call-notice settings (rejectCall: false + CALL webhook event)
 * WITHOUT touching or restarting the WhatsApp socket.
 */
export async function PATCH(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !EVOLUTION_INSTANCE_NAME) {
      return NextResponse.json(
        { error: "Variables de entorno de Evolution API no configuradas." },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const enableCallNotice =
      typeof body.enableCallNotice === "boolean"
        ? body.enableCallNotice
        : typeof body.rejectCall === "boolean"
          ? body.rejectCall
          : true;
    const baseUrl = EVOLUTION_API_URL.replace(/\/$/, "");

    const result = await configureCallNoticeAndWebhook({
      baseUrl,
      apiKey: EVOLUTION_API_KEY,
      instanceName: EVOLUTION_INSTANCE_NAME,
      enableCallNotice,
      appUrl: body.appUrl,
    });

    if (!result.settingsUpdated && !result.webhookUpdated) {
      return NextResponse.json(
        {
          success: false,
          error: result.settingsError || result.webhookError || "No se pudo actualizar Evolution API.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      rejectCallEnabled: false,
      callWebhookEnabled: enableCallNotice && result.webhookUpdated,
      ...result,
    });
  } catch (error: any) {
    console.error("[WhatsApp Admin] PATCH Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
