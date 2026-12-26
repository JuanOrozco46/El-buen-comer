"use client";

import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { FullOrder } from "../../types";
import { Printer, AlertTriangle, X, Volume2 } from "lucide-react";

function playNewOrderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [880, 1174.66]; // A5 -> D6 pleasant double chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.16;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  } catch {
    // Ignore autoplay audio restrictions if user hasn't interacted yet
  }
}

export function AutoPrintListener() {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const printedOrderIds = useRef<Set<number>>(new Set());
  const isFirstFetch = useRef(true);
  const [blockedOrders, setBlockedOrders] = useState<FullOrder[]>([]);

  const userRole = session?.user?.role || "";
  const isPrintRoute = pathname?.startsWith("/pos/print") || pathname === "/login";
  const isPrintStation = status === "authenticated" && ["ADMIN", "CASHIER"].includes(userRole) && !isPrintRoute;

  const openOrderPrintWindows = (order: FullOrder): boolean => {
    const kitchenWin = window.open(`/pos/print/kitchen/${order.id}`, "_blank");
    const blocked = !kitchenWin || kitchenWin.closed || typeof kitchenWin.closed === "undefined";

    if (!blocked && (order.source === "DELIVERY" || order.source === "WHATSAPP")) {
      setTimeout(() => {
        window.open(`/pos/print/receipt/${order.id}`, "_blank");
      }, 600);
    }

    return !blocked;
  };

  useEffect(() => {
    if (!isPrintStation) return;

    let cancelled = false;

    const fetchOrders = async () => {
      try {
        const res = await fetch("/api/orders?status=active", { cache: "no-store" });
        if (!res.ok || cancelled) return;

        const data: FullOrder[] = await res.json();
        if (!Array.isArray(data) || cancelled) return;

        if (isFirstFetch.current) {
          // On first run, mark existing as printed to avoid a storm of papers
          data.forEach((o) => printedOrderIds.current.add(o.id));
          isFirstFetch.current = false;
          return;
        }

        // Detect new orders and trigger auto-print
        const newlyBlocked: FullOrder[] = [];
        for (const o of data) {
          if (!printedOrderIds.current.has(o.id)) {
            printedOrderIds.current.add(o.id);
            playNewOrderChime();

            const opened = openOrderPrintWindows(o);
            if (!opened) {
              newlyBlocked.push(o);
            }
          }
        }

        if (newlyBlocked.length > 0) {
          setBlockedOrders((prev) => {
            const existingIds = new Set(prev.map((x) => x.id));
            const merged = [...newlyBlocked.filter((x) => !existingIds.has(x.id)), ...prev];
            return merged.slice(0, 6);
          });
        }
      } catch (error) {
        console.error("Error in auto-print listener:", error);
      }
    };

    fetchOrders();
    const interval = setInterval(fetchOrders, 3000); // Poll every 3s

    // WhatsApp Keep-Alive & Auto-Heal Watchdog (every 2 minutes)
    const pingWhatsApp = () => {
      fetch("/api/admin/whatsapp", { cache: "no-store" }).catch(() => {});
    };
    pingWhatsApp();
    const waInterval = setInterval(pingWhatsApp, 120000);

    return () => {
      cancelled = true;
      clearInterval(interval);
      clearInterval(waInterval);
    };
  }, [isPrintStation]);

  if (!isPrintStation || blockedOrders.length === 0) return null;

  return (
    <div className="fixed top-4 right-4 z-[300] w-[340px] max-w-[92vw] space-y-2 print:hidden">
      <div className="bg-zinc-950 text-white border-2 border-orange-500 rounded-3xl p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 text-orange-400">
            <AlertTriangle size={18} className="shrink-0 animate-pulse" />
            <span className="text-[11px] font-black uppercase tracking-widest">
              Pop-ups bloqueados en navegador
            </span>
          </div>
          <button
            type="button"
            onClick={() => setBlockedOrders([])}
            className="text-zinc-400 hover:text-white p-1 rounded-lg"
            title="Cerrar aviso"
          >
            <X size={16} />
          </button>
        </div>

        <p className="text-[11px] text-zinc-300 font-medium leading-snug mb-3">
          Llegó un pedido nuevo pero el navegador bloqueó la ventana automática de comanda. Haz clic abajo para imprimir y permite <strong className="text-white">ventanas emergentes</strong> en la barra de dirección para que abra sola.
        </p>

        <div className="space-y-2">
          {blockedOrders.map((order) => (
            <div
              key={order.id}
              className="bg-zinc-900 border border-zinc-800 rounded-2xl p-3 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-black text-white truncate">
                  Orden #{order.id} {order.customerName ? `• ${order.customerName}` : ""}
                </p>
                <p className="text-[10px] font-bold text-zinc-400 uppercase flex items-center gap-1">
                  <Volume2 size={10} /> {order.source === "DELIVERY" || order.source === "WHATSAPP" ? "Domicilio / WA" : order.source}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  openOrderPrintWindows(order);
                  setBlockedOrders((prev) => prev.filter((x) => x.id !== order.id));
                }}
                className="shrink-0 bg-orange-600 hover:bg-orange-500 text-white px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 transition-all active:scale-95"
              >
                <Printer size={13} />
                Imprimir
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
