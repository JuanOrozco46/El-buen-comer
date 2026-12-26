"use client";

import { useState } from "react";
import { X, Truck, User, Phone, MapPin, DollarSign, Smartphone, StickyNote } from "lucide-react";

interface DeliveryData {
  name: string;
  phone: string;
  address: string;
  method: string;
  fee: number;
  notes?: string;
  splitCash?: number;
  splitTransfer?: number;
}

interface Props {
  onCancel: () => void;
  onConfirm: (data: DeliveryData) => void;
}

export function DeliveryModal({ onCancel, onConfirm }: Props) {
  const [data, setData] = useState<DeliveryData>({
    name: "",
    phone: "",
    address: "",
    method: "EFECTIVO", // Default
    fee: 0,
    notes: "",
    splitCash: 0,
    splitTransfer: 0
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (data.name && data.address) {
      onConfirm(data);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
      <div className="bg-white rounded-[32px] w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="flex justify-between items-center p-6 bg-zinc-50 border-b border-zinc-100">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-orange-100 text-orange-600 rounded-2xl">
              <Truck size={24} />
            </div>
            <div>
              <h2 className="text-xl font-black">Nuevo Domicilio</h2>
              <p className="text-xs font-bold text-zinc-500">Completa los datos de envío</p>
            </div>
          </div>
          <button 
            onClick={onCancel}
            className="p-3 bg-white text-zinc-400 hover:text-zinc-600 rounded-xl shadow-sm border border-zinc-100"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="space-y-1">
            <label className="text-[10px] font-black uppercase tracking-widest text-zinc-500 ml-2">Nombre Cliente</label>
            <div className="relative">
              <User className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
              <input
                type="text"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl py-4 pl-12 pr-4 font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                placeholder="Ej. Juan Pérez"
                value={data.name}
                onChange={(e) => setData({ ...data, name: e.target.value })}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-black uppercase tracking-widest text-zinc-500 ml-2">Teléfono</label>
            <div className="relative">
              <Phone className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
              <input
                type="text"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl py-4 pl-12 pr-4 font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                placeholder="Opcional"
                value={data.phone}
                onChange={(e) => setData({ ...data, phone: e.target.value })}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-black uppercase tracking-widest text-zinc-500 ml-2">Dirección de Entrega</label>
            <div className="relative">
              <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
              <input
                type="text"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl py-4 pl-12 pr-4 font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                placeholder="Ej. Calle 123 #45-67 apto 801"
                value={data.address}
                onChange={(e) => setData({ ...data, address: e.target.value })}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-black uppercase tracking-widest text-zinc-500 ml-2">Valor Domicilio ($)</label>
            <div className="relative">
              <DollarSign className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
              <input
                type="number"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl py-4 pl-12 pr-4 font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                placeholder="Ej. 3000"
                value={data.fee}
                onChange={(e) => setData({ ...data, fee: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="space-y-3">
            <label className="text-[10px] font-black uppercase tracking-widest text-zinc-500 ml-2">Medio de Pago</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setData({ ...data, method: "EFECTIVO" })}
                className={`py-3 rounded-2xl flex items-center justify-center gap-2 border-2 transition-all ${
                  data.method === "EFECTIVO"
                    ? "bg-emerald-50 border-emerald-500 text-emerald-700"
                    : "bg-white border-zinc-100 text-zinc-400 hover:border-zinc-200"
                }`}
              >
                <DollarSign size={18} />
                <span className="text-[10px] font-black uppercase tracking-widest">Efectivo</span>
              </button>
              <button
                type="button"
                onClick={() => setData({ ...data, method: "TRANSFERENCIA" })}
                className={`py-3 rounded-2xl flex items-center justify-center gap-2 border-2 transition-all ${
                  data.method === "TRANSFERENCIA"
                    ? "bg-purple-50 border-purple-500 text-purple-700"
                    : "bg-white border-zinc-100 text-zinc-400 hover:border-zinc-200"
                }`}
              >
                <Smartphone size={18} />
                <span className="text-[10px] font-black uppercase tracking-widest">Transfe</span>
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-black uppercase tracking-widest text-zinc-500 ml-2">Indicaciones Importantes (Opcional)</label>
            <div className="relative">
              <StickyNote className="absolute left-4 top-4 text-zinc-400" size={18} />
              <textarea
                rows={2}
                className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl py-3 pl-12 pr-4 font-bold text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all resize-none"
                placeholder="Ej. Para las 12:00 PM, sin cebolla, llamar al llegar..."
                value={data.notes || ""}
                onChange={(e) => setData({ ...data, notes: e.target.value })}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={!data.name || !data.address}
            className={`w-full mt-6 py-5 rounded-2xl flex items-center justify-center gap-2 shadow-xl active:scale-95 transition-all text-sm font-black uppercase tracking-widest ${
              (!data.name || !data.address)
                ? "bg-zinc-100 text-zinc-300 cursor-not-allowed shadow-none"
                : "bg-orange-600 hover:bg-orange-500 text-white shadow-orange-600/20"
            }`}
          >
            Continuar con el Pedido
          </button>
        </form>
      </div>
    </div>
  );
}
