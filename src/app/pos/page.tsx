"use client";

import { useEffect, useState, Suspense } from "react";
import { useSession } from "next-auth/react";
import { useSearchParams, useRouter } from "next/navigation";
import { Product, ProductSize, CartItem, OrderSource, FullOrder, Table } from "../../types";
import { ProductCard } from "../../components/pos/ProductCard";
import { OrderSummary } from "../../components/pos/OrderSummary";
import { TableMap } from "../../components/pos/TableMap";
import { DeliveryModal } from "../../components/pos/DeliveryModal";
import { Search, Loader2, ListOrdered, PlusCircle, ShoppingCart, X, DollarSign, Smartphone, Banknote, Printer, ChefHat, ChevronLeft, CheckCircle2, ShoppingBag, Bike, MessageCircle, Clock, StickyNote, Pencil, Check } from "lucide-react";
import { TakeawayModal } from "../../components/pos/TakeawayModal";
import { getWhatsAppContactUrl, getVisibleOrderNotes, mergeOrderNotesPreservingTags } from "../../lib/utils";

function POSPageContent() {
  const { data: session, status } = useSession();
  const [products, setProducts] = useState<Product[]>([]);
  const [pendingOrders, setPendingOrders] = useState<FullOrder[]>([]);
  const [salesSummary, setSalesSummary] = useState<{ byUser: any[]; grandTotal: number; grandTotalPlatos: number; grandTotalBebidas: number; grandDeliveryFees: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("Todos");
  const [showMobileSummary, setShowMobileSummary] = useState(false);
  const [selectedTable, setSelectedTable] = useState<Table | null>(null);

  // Tab control: 'NEW' for placing orders, 'PENDING' for cashing out, 'SUMMARY' for shift stats
  const [viewMode, setViewMode] = useState<'NEW' | 'PENDING' | 'DELIVERY' | 'SUMMARY'>('NEW');
  
  const searchParams = useSearchParams();
  const router = useRouter();

  useEffect(() => {
    const v = searchParams.get("view");
    if (v === "summary") setViewMode('SUMMARY');
    else if (v === "pending") setViewMode('PENDING');
    else setViewMode('NEW');
  }, [searchParams]);
  const [viewStep, setViewStep] = useState<'TABLE' | 'PRODUCTS'>('TABLE');
  const [isPanicActive, setIsPanicActive] = useState(false);
  const [isPickupOnlyActive, setIsPickupOnlyActive] = useState(false);
  const [activeWaiter, setActiveWaiter] = useState<{ id: number | null; name: string | null }>({ id: null, name: null });
  const [editOrderId, setEditOrderId] = useState<number | null>(null);

  // Split payment modal state
  const [splitModal, setSplitModal] = useState<{ orderId: number; total: number } | null>(null);
  const [splitCash, setSplitCash] = useState("");
  const [splitTransfer, setSplitTransfer] = useState("");

  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [deliveryData, setDeliveryData] = useState<{name: string, phone: string, address: string, method: string, fee: number, notes?: string} | null>(null);

  // Takeaway state
  const [showTakeawayModal, setShowTakeawayModal] = useState(false);
  const [takeawayData, setTakeawayData] = useState<{name: string, phone: string, method: string, notes?: string} | null>(null);

  // Inline note editing state on active order cards
  const [editingNoteOrderId, setEditingNoteOrderId] = useState<number | null>(null);
  const [editingNoteValue, setEditingNoteValue] = useState("");
  const [savingNoteOrderId, setSavingNoteOrderId] = useState<number | null>(null);

  // Receipt prompt modal
  const [receiptModal, setReceiptModal] = useState<{ orderId: number; paidWith?: string; change?: string } | null>(null);

  // Cash calculation modal state
  const [cashModal, setCashModal] = useState<{ orderId: number; total: number } | null>(null);
  const [cashPaidWith, setCashPaidWith] = useState("");

  // Invoice modal state
  const [invoiceModal, setInvoiceModal] = useState<{ orderId: number; total: number } | null>(null);
  const [invoiceData, setInvoiceData] = useState({ name: "", nit: "", address: "", phone: "" });

  // Effect 1: Panic Mode Polling
  useEffect(() => {
    const checkPanic = async () => {
      try {
        const res = await fetch('/api/admin/panic');
        const json = await res.json();
        setIsPanicActive(json.isPanicModeActive);
        setIsPickupOnlyActive(json.isPickupOnlyActive || false);
      } catch (err) { console.error(err); }
    };

    const checkActiveWaiter = async () => {
      try {
        const res = await fetch('/api/admin/waiter/active');
        const json = await res.json();
        setActiveWaiter({ id: json.activeWaiterId, name: json.activeWaiterName });
      } catch (err) { console.error(err); }
    };

    checkPanic();
    checkActiveWaiter();
    const interval = setInterval(() => {
      checkPanic();
      checkActiveWaiter();
    }, 10000); // Poll every 10s
    return () => clearInterval(interval);
  }, []);

  // Effect 2: Initial Data Fetch
  useEffect(() => {
    const fetchInitialData = async () => {
      try {
        const [prodRes, ordRes] = await Promise.all([
          fetch('/api/products'),
          fetch('/api/orders?status=active')
        ]);
        const pData = await prodRes.json();
        const oData = await ordRes.json();
        setProducts(pData);
        if (Array.isArray(oData)) {
          setPendingOrders(oData.filter(o => o.status !== "PAID"));
        }
      } catch (error) {
        console.error("Error fetching POS data:", error);
      } finally {
        setLoading(false);
      }
    };
    if (status === "authenticated") {
      fetchInitialData();
      
      // Auto-load order if 'edit' param is present
      const editId = searchParams.get("edit");
      if (editId) {
        startEditingOrder(Number(editId));
      }

      // Setup polling for live updates of pending orders from other devices
      const interval = setInterval(refreshOrders, 3000);
      return () => clearInterval(interval);
    }
  }, [status, searchParams]);

  const categories = ["Todos", ...Array.from(new Set(products.map(p => p.category)))];

  const addToCart = (product: Product, size: ProductSize) => {
    setCart(prev => {
      const existing = prev.find(item => item.product.id === product.id && item.size.id === size.id);
      if (existing) {
        return prev.map(item =>
          (item.product.id === product.id && item.size.id === size.id)
            ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [...prev, { product, size, quantity: 1, notes: "" }];
    });
    // On mobile, show feedback or open cart?
  };

  const updateCartItemNotes = (productId: number, sizeId: number, notes: string) => {
    setCart(prev => prev.map(item => 
      (item.product.id === productId && item.size.id === sizeId)
        ? { ...item, notes } : item
    ));
  };

  const removeFromCart = (productId: number, sizeId: number) => {
    setCart(prev => {
      const existing = prev.find(item => item.product.id === productId && item.size.id === sizeId);
      if (existing && existing.quantity > 1) {
        return prev.map(item =>
          (item.product.id === productId && item.size.id === sizeId)
            ? { ...item, quantity: item.quantity - 1 } : item
        );
      }
      return prev.filter(item => !(item.product.id === productId && item.size.id === sizeId));
    });
  };

  const clearCart = () => {
    setCart([]);
    setSelectedTable(null);
    setDeliveryData(null);
    setTakeawayData(null);
    setEditOrderId(null);
    setViewStep('TABLE');
  };

  const openInvoiceModal = (orderId: number, total: number) => {
    setInvoiceData({ name: "", nit: "", address: "", phone: "" });
    setInvoiceModal({ orderId, total });
  };

  const handlePrintInvoice = () => {
    if (!invoiceModal) return;
    const { orderId } = invoiceModal;
    const params = new URLSearchParams({
      name: invoiceData.name,
      nit: invoiceData.nit,
      address: invoiceData.address,
      phone: invoiceData.phone
    });
    window.open(`/pos/print/invoice/${orderId}?${params.toString()}`, '_blank');
    setInvoiceModal(null);
  };

  const refreshOrders = async () => {
    try {
      const [ordRes, sumRes] = await Promise.all([
        fetch('/api/orders?status=active'),
        fetch('/api/orders/summary')
      ]);
      const oData = await ordRes.json();
      const sData = await sumRes.json();
      if (Array.isArray(oData)) setPendingOrders(oData);
      if (sData && sData.byUser) setSalesSummary(sData);
    } catch (err) {
      console.error("Refresh error:", err);
    }
  };

  const placeOrder = async (actionMethod: string) => {
    try {
      if (!selectedTable && !deliveryData && !takeawayData) return alert("Selecciona una mesa, domicilio o para llevar");
      if (cart.length === 0) return alert("Agrega al menos un producto al pedido");

      const subtotal = cart.reduce((s, i) => s + (i.size.price * i.quantity), 0);
      const deliveryFee = deliveryData?.fee || 0;
      // Real total for the restaurant is just subtotal
      const total = subtotal;

      const manualNotes = (deliveryData?.notes || takeawayData?.notes || "").trim();
      const paymentNote = deliveryData?.method ? `PAGO: ${deliveryData.method}` : "";
      const combinedNotes = [manualNotes, paymentNote].filter(Boolean).join(" | ") || null;

      const orderData = {
        source: takeawayData ? OrderSource.TAKEAWAY : (deliveryData ? OrderSource.DELIVERY : OrderSource.POS),
        tableId: selectedTable ? (selectedTable.id === 0 ? null : selectedTable.id) : null,
        customerName: takeawayData?.name || deliveryData?.name || null,
        customerPhone: takeawayData?.phone || deliveryData?.phone || null,
        customerAddress: deliveryData?.address || null,
        notes: combinedNotes,
        total: total,
        deliveryFee: deliveryFee,
        status: actionMethod === 'PENDING' ? 'PENDING' : 'COMPLETED',
        payments: actionMethod === 'PENDING' ? [] : [{ method: actionMethod, amount: subtotal }],
        items: cart.map(item => ({
          productId: item.product.id,
          sizeName: item.size.name,
          quantity: item.quantity,
          price: item.size.price,
          notes: item.notes
        }))
      };

      const res = await fetch(editOrderId ? `/api/orders/${editOrderId}` : '/api/orders', {
        method: editOrderId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(orderData)
      });

      if (res.ok) {
        clearCart();
        setShowMobileSummary(false);
        await refreshOrders();
      } else {
        const err = await res.json().catch(() => ({}));
        alert(`Error: ${err.error || 'No se pudo realizar el pedido.'}`);
      }
    } catch (error) {
      console.error("Connection error:", error);
    }
  };

  const deleteOrder = async (orderId: number) => {
    if (!confirm("¿Estás seguro de que deseas ELIMINAR esta comanda? Esta acción no se puede deshacer.")) return;
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        await refreshOrders();
      } else {
        alert("No se pudo eliminar la orden.");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const startEditingOrder = async (orderId: number, table?: any) => {
    try {
      setLoading(true);
      const res = await fetch(`/api/orders/${orderId}`);
      if (!res.ok) throw new Error();
      const orderData = await res.json();
      
      // Load items into cart
      const cartItems: CartItem[] = orderData.items.map((i: any) => ({
        product: i.product,
        size: i.product.sizes.find((s: any) => s.name === i.sizeName) || { id: 0, name: i.sizeName, price: i.price },
        quantity: i.quantity,
        notes: i.notes || ""
      }));
      
      setCart(cartItems);
      setEditOrderId(orderId);

      // Derive table if not provided
      if (table) {
        setSelectedTable(table);
      } else {
        if (orderData.source === 'POS' && orderData.table) {
          setSelectedTable(orderData.table);
        } else {
          setSelectedTable({
            id: 0,
            number: orderData.source === 'DELIVERY' ? 'Domi' : (orderData.source === 'TAKEAWAY' ? 'Llevar' : 'Barra'),
            status: 'OCCUPIED'
          });
        }
      }
      
      // If it's a delivery/whatsapp/takeaway, set the specific data for the summary
      if (orderData.source === 'DELIVERY' || orderData.source === 'WHATSAPP') {
        setDeliveryData({ 
          name: orderData.customerName || "", 
          phone: orderData.customerPhone || "", 
          address: orderData.customerAddress || "", 
          method: "", 
          fee: orderData.deliveryFee || 0,
          notes: getVisibleOrderNotes(orderData.notes)
        });
      } else if (orderData.source === 'TAKEAWAY') {
        setTakeawayData({ 
          name: orderData.customerName || "", 
          phone: orderData.customerPhone || "", 
          method: "",
          notes: getVisibleOrderNotes(orderData.notes)
        });
      }

      setViewStep('PRODUCTS');
    } catch (err) {
      alert("Error al cargar la orden para edición.");
    } finally {
      setLoading(false);
    }
  };

  const saveOrderNotes = async (order: FullOrder) => {
    setSavingNoteOrderId(order.id);
    try {
      const mergedNotes = mergeOrderNotesPreservingTags(editingNoteValue, order.notes);
      const res = await fetch(`/api/orders/${order.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: mergedNotes }),
      });
      if (res.ok) {
        setEditingNoteOrderId(null);
        setEditingNoteValue("");
        await refreshOrders();
      } else {
        alert("No se pudo guardar la indicación.");
      }
    } catch {
      alert("Error de conexión al guardar la indicación.");
    } finally {
      setSavingNoteOrderId(null);
    }
  };

  const markAsPaid = async (orderId: number, method: string) => {
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "PAID", paymentMethod: method })
      });
      if (res.ok) {
        setPendingOrders(prev => prev.filter(o => o.id !== orderId));
        const paid = cashModal ? cashPaidWith : undefined;
        const veltas = cashModal ? Math.max(0, (parseFloat(cashPaidWith) || 0) - cashModal.total).toString() : undefined;
        setReceiptModal({ orderId, paidWith: paid, change: veltas });
      } else {
        const err = await res.json().catch(() => ({}));
        alert(`Error al procesar pago: ${err.error || 'Intenta de nuevo.'}`);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const claimActiveWaiter = async () => {
    try {
      const res = await fetch('/api/admin/waiter/active', { method: 'POST' });
      const json = await res.json();
      if (json.success) {
        const res2 = await fetch('/api/admin/waiter/active');
        const json2 = await res2.json();
        setActiveWaiter({ id: json2.activeWaiterId, name: json2.activeWaiterName });
      } else {
        alert(json.error || "No se pudo reclamar el rol de mesero activo.");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const openSplitModal = (orderId: number, total: number) => {
    setSplitCash("");
    setSplitTransfer(total.toString());
    setSplitModal({ orderId, total });
  };

  const openCashModal = (orderId: number, total: number) => {
    setCashPaidWith("");
    setCashModal({ orderId, total });
  };

  const handleSplitPayment = async () => {
    if (!splitModal) return;
    const cash = parseFloat(splitCash) || 0;
    const transfer = parseFloat(splitTransfer) || 0;
    if (cash + transfer < splitModal.total) {
      alert(`El total dividido ($${(cash + transfer).toLocaleString()}) es menor al total de la orden ($${splitModal.total.toLocaleString()}).`);
      return;
    }

    try {
      const res = await fetch(`/api/orders/${splitModal.orderId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "PAID",
          paymentMethod: "MIXED",
          splitPayments: [
            ...(cash > 0 ? [{ method: "CASH", amount: cash }] : []),
            ...(transfer > 0 ? [{ method: "TRANSFER", amount: transfer }] : []),
          ]
        })
      });
      if (res.ok) {
        setPendingOrders(prev => prev.filter(o => o.id !== splitModal.orderId));
        setSplitModal(null);
      } else {
        const err = await res.json().catch(() => ({}));
        alert(`Error: ${err.error || 'No se pudo procesar el pago dividido.'}`);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAutomatedSplitPayment = async (orderId: number, cash: number, trans: number) => {
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "PAID",
          paymentMethod: "MIXED",
          splitPayments: [
            ...(cash > 0 ? [{ method: "CASH", amount: cash }] : []),
            ...(trans > 0 ? [{ method: "TRANSFER", amount: trans }] : []),
          ]
        })
      });
      if (res.ok) {
        setPendingOrders(prev => prev.filter(o => o.id !== orderId));
        setReceiptModal({ orderId });
      }
    } catch (err) {
      console.error(err);
    }
  };

  const filteredProducts = products.filter(p => {
    const matchesSearch = p.name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = activeCategory === "Todos" || p.category === activeCategory;
    return matchesSearch && matchesCategory;
  });

  const role = session?.user?.role as string;
  const isCashierOrAdmin = role === 'ADMIN' || role === 'CASHIER';

  if (status === "loading") {
    return <div className="flex h-screen items-center justify-center bg-zinc-50"><Loader2 className="animate-spin text-orange-500" size={48} /></div>;
  }

  return (
    <div className="flex h-screen bg-zinc-50 overflow-hidden font-sans relative">
      <main className="flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <header className="h-20 md:h-24 lg:h-32 flex flex-col justify-center px-4 md:px-10 bg-white border-b border-zinc-200 shrink-0 relative z-20">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-3 lg:gap-4">
              <div className="lg:hidden">
                <button
                  onClick={() => setShowMobileSummary(!showMobileSummary)}
                  className="p-3 bg-zinc-950 text-white rounded-2xl relative shadow-lg shadow-black/20"
                >
                  <ShoppingCart size={20} strokeWidth={2.5} />
                  {cart.length > 0 && (
                    <span className="absolute -top-1 -right-1 w-6 h-6 bg-orange-600 text-white text-[10px] flex items-center justify-center rounded-full font-black border-2 border-white">
                      {cart.reduce((s, i) => s + i.quantity, 0)}
                    </span>
                  )}
                </button>
              </div>
              <div className="flex flex-col">
                <div className="flex items-center gap-2">
                  {viewStep === 'PRODUCTS' && (
                    <button 
                      onClick={() => setViewStep('TABLE')}
                      className="p-2 -ml-2 hover:bg-zinc-100 rounded-xl transition-colors text-zinc-400 hover:text-orange-600"
                    >
                      <ChevronLeft size={20} />
                    </button>
                  )}
                  <h1 className="text-xl md:text-3xl font-black text-zinc-950 tracking-tight leading-none">
                    {viewMode === 'NEW' ? (viewStep === 'TABLE' ? 'Seleccionar Mesa' : `Mesa ${selectedTable?.number}`) : 'Cuentas'}
                  </h1>
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <p className="hidden sm:block text-zinc-400 font-bold uppercase tracking-widest text-[8px] lg:text-[10px]">Operador: {role || 'Personal'}</p>
                  <span className="hidden sm:block text-zinc-200">•</span>
                  <p className="text-[8px] lg:text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                    WA Bot: <span className={activeWaiter.id ? "text-orange-600" : "text-zinc-400"}>{activeWaiter.name || "Sin asignar"}</span>
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {(role === 'WAITER' || role === 'CASHIER') && (
                <button
                  onClick={claimActiveWaiter}
                  disabled={activeWaiter.id === Number(session?.user?.id)}
                  className={`px-4 py-2 rounded-xl border-2 transition-all font-black text-[9px] uppercase tracking-widest flex items-center gap-2 ${
                    activeWaiter.id === Number(session?.user?.id)
                    ? "bg-orange-50 border-orange-200 text-orange-600 cursor-default"
                    : "bg-white border-zinc-200 text-zinc-400 hover:border-orange-600 hover:text-orange-600 active:scale-95"
                  }`}
                >
                  <Smartphone size={14} className={activeWaiter.id === Number(session?.user?.id) ? "animate-pulse" : ""} />
                  {activeWaiter.id === Number(session?.user?.id) ? "Recibiendo WhatsApp" : "Atender WhatsApp"}
                </button>
              )}
              {isCashierOrAdmin && (
                <div className="flex bg-zinc-100 p-1 rounded-2xl gap-1">
                  <button
                    onClick={() => setViewMode('NEW')}
                    className={`px-4 lg:px-6 py-2 rounded-xl transition-all flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.1em] ${viewMode === 'NEW' ? 'bg-white shadow-sm text-orange-600' : 'text-zinc-400'}`}
                  >
                    <PlusCircle size={14} /> <span className="hidden sm:inline">Nueva</span>
                  </button>
                  <button
                    onClick={() => setViewMode('PENDING')}
                    className={`px-4 lg:px-6 py-2 rounded-xl transition-all flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.1em] ${viewMode === 'PENDING' ? 'bg-white shadow-sm text-emerald-600' : 'text-zinc-400'}`}
                  >
                    <ListOrdered size={14} /> <span className="hidden sm:inline">Cuentas</span>
                    {pendingOrders.filter(o => o.source === 'POS' || o.source === 'TAKEAWAY').length > 0 && (
                      <span className="bg-zinc-950 text-white text-[9px] font-black rounded-full w-5 h-5 flex items-center justify-center">
                        {pendingOrders.filter(o => o.source === 'POS' || o.source === 'TAKEAWAY').length}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => setViewMode('DELIVERY')}
                    className={`px-4 lg:px-6 py-2 rounded-xl transition-all flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.1em] ${viewMode === 'DELIVERY' ? 'bg-white shadow-sm text-blue-600' : 'text-zinc-400'}`}
                  >
                    <ShoppingBag size={14} /> <span className="hidden sm:inline">Domicilios</span>
                    {pendingOrders.filter(o => o.source === 'DELIVERY' || o.source === 'WHATSAPP').length > 0 && (
                      <span className="bg-zinc-950 text-white text-[9px] font-black rounded-full w-5 h-5 flex items-center justify-center">
                        {pendingOrders.filter(o => o.source === 'DELIVERY' || o.source === 'WHATSAPP').length}
                      </span>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>

          {viewMode === 'NEW' && viewStep === 'PRODUCTS' && (
            <div className="relative w-full animate-in fade-in slide-in-from-top-2">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
              <input
                type="text"
                placeholder="Buscar arroz, bebidas, adiciones..."
                className="w-full h-10 lg:h-12 pl-12 pr-4 bg-zinc-50 border border-zinc-100 rounded-xl lg:rounded-2xl text-xs lg:text-base font-bold focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500/50 transition-all text-zinc-800 placeholder:text-zinc-300"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          )}
        </header>

        {/* Pickup Only Banner */}
        {isPickupOnlyActive && (
          <div className="bg-orange-500 text-white px-4 md:px-10 py-2.5 flex items-center gap-3 shrink-0 animate-in fade-in slide-in-from-top-1">
            <Bike size={16} className="shrink-0 animate-pulse" />
            <p className="text-[10px] font-black uppercase tracking-widest">
              Domicilios suspendidos — Solo recoger en local y servicio a la mesa
            </p>
          </div>
        )}

        {/* Dynamic Content Area */}
        {viewMode === 'NEW' ? (
          viewStep === 'TABLE' ? (
            <section className="flex-1 overflow-y-auto bg-zinc-50 animate-in fade-in">
              <TableMap 
                selectedTableId={selectedTable?.id}
                pendingOrders={pendingOrders}
                onSelect={(table) => {
                  const hasOrder = table.orders && table.orders.length > 0;
                  if (hasOrder) {
                    startEditingOrder(table.orders![0].id, table);
                  } else {
                    setSelectedTable(table);
                    setDeliveryData(null);
                    setTakeawayData(null);
                    setViewStep('PRODUCTS');
                  }
                }}
                onSelectOrder={(order) => {
                  startEditingOrder(order.id, { 
                    id: null, 
                    number: `${order.source === 'DELIVERY' ? 'Domi' : 'Barra'} - ${order.customerName || 'S/N'}`,
                    status: 'OCCUPIED'
                  });
                }}
                onSelectDelivery={() => {
                  setShowDeliveryModal(true);
                  setSelectedTable(null);
                  setTakeawayData(null);
                }}
                onSelectTakeaway={() => {
                  setShowTakeawayModal(true);
                  setSelectedTable(null);
                  setDeliveryData(null);
                }}
              />
              {showDeliveryModal && (
                <DeliveryModal 
                  onCancel={() => setShowDeliveryModal(false)}
                  onConfirm={(data) => {
                    setDeliveryData(data);
                    setSelectedTable(null);
                    setTakeawayData(null);
                    setShowDeliveryModal(false);
                    setViewStep('PRODUCTS');
                  }}
                />
              )}
              {showTakeawayModal && (
                <TakeawayModal
                  onCancel={() => setShowTakeawayModal(false)}
                  onConfirm={(data) => {
                    setTakeawayData(data);
                    setSelectedTable(null);
                    setDeliveryData(null);
                    setShowTakeawayModal(false);
                    setViewStep('PRODUCTS');
                  }}
                />
              )}
            </section>
          ) : (
            <section className="flex-1 overflow-y-auto p-4 md:p-8 space-y-4 md:space-y-8 bg-zinc-50/50 animate-in fade-in">
              <div className="flex gap-2 lg:gap-3 overflow-x-auto pb-2 no-scrollbar">
                {['Todos', ...Array.from(new Set(products.map(p => p.category)))].map(cat => (
                  <button
                    key={cat}
                    onClick={() => setActiveCategory(cat)}
                    className={`px-4 lg:px-6 py-2 lg:py-3 rounded-full text-[10px] font-black uppercase tracking-widest transition-all whitespace-nowrap ${activeCategory === cat
                        ? "bg-zinc-900 text-white shadow-xl shadow-zinc-900/20"
                        : "bg-white text-zinc-400 border border-zinc-200"
                      }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {loading ? (
                <div className="flex items-center justify-center h-64">
                  <Loader2 className="animate-spin text-orange-500" size={48} />
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 2xl:grid-cols-3 gap-3 md:gap-6 pb-24 md:pb-0">
                  {filteredProducts.map(product => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      onAdd={addToCart}
                    />
                  ))}
                  {filteredProducts.length === 0 && (
                    <div className="col-span-full flex flex-col items-center justify-center h-48 text-zinc-400">
                      <Search size={48} className="opacity-20 mb-4" />
                      <p className="font-bold uppercase tracking-widest text-xs">Sin resultados para "{searchQuery}"</p>
                    </div>
                  )}
                </div>
              )}
            </section>
          )
        ) : viewMode === 'SUMMARY' ? (
          <section className="flex-1 overflow-y-auto p-4 lg:p-8 bg-zinc-50 animate-in fade-in">
             <h2 className="text-xl lg:text-2xl font-black mb-8 text-zinc-800 tracking-tight flex items-center gap-3">
              <DollarSign className="text-emerald-500" />
              Resumen del Turno
              <span className="ml-3 text-sm font-bold text-zinc-400">Hoy</span>
            </h2>

            {/* Shift Sales Dashboard */}
            {salesSummary ? (
              <div className="space-y-8">
                {/* Grand total + breakdown cards */}
                <div className="bg-white border-2 border-zinc-100 rounded-[40px] p-8 lg:p-12 shadow-sm">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-8 mb-10">
                    <div>
                      <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-400 mb-2">Ventas Netas (Caja)</h3>
                      <p className="text-4xl md:text-6xl font-black text-emerald-600 tracking-tighter">
                        ${salesSummary.grandTotal.toLocaleString()}
                      </p>
                    </div>
                    <button
                      onClick={refreshOrders}
                      className="px-6 py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-600 rounded-2xl text-xs font-black uppercase tracking-widest transition-all border border-zinc-200 flex items-center gap-2"
                    >
                      Actualizar Datos
                    </button>
                  </div>

                  {/* Platos / Bebidas / Domicilios breakdown */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-orange-50 border border-orange-100 rounded-[28px] p-6">
                      <p className="text-[10px] font-black uppercase tracking-[0.2em] text-orange-400 mb-2">🍛 Platos</p>
                      <p className="text-2xl md:text-3xl font-black text-orange-600 tracking-tighter">
                        ${salesSummary.grandTotalPlatos.toLocaleString()}
                      </p>
                      {salesSummary.grandTotal > 0 && (
                        <p className="text-[10px] font-bold text-orange-400 mt-1">
                          {Math.round((salesSummary.grandTotalPlatos / salesSummary.grandTotal) * 100)}% del total
                        </p>
                      )}
                    </div>
                    <div className="bg-blue-50 border border-blue-100 rounded-[28px] p-6">
                      <p className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-400 mb-2">🥤 Bebidas</p>
                      <p className="text-2xl md:text-3xl font-black text-blue-600 tracking-tighter">
                        ${salesSummary.grandTotalBebidas.toLocaleString()}
                      </p>
                      {salesSummary.grandTotal > 0 && (
                        <p className="text-[10px] font-bold text-blue-400 mt-1">
                          {Math.round((salesSummary.grandTotalBebidas / salesSummary.grandTotal) * 100)}% del total
                        </p>
                      )}
                    </div>
                    <div className="bg-zinc-50 border border-zinc-200 rounded-[28px] p-6">
                      <p className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-400 mb-2">🛵 Domicilios</p>
                      <p className="text-2xl md:text-3xl font-black text-zinc-700 tracking-tighter">
                        ${salesSummary.grandDeliveryFees.toLocaleString()}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Per-cashier breakdown */}
                {salesSummary.byUser.length > 0 && (
                  <div className="bg-white border-2 border-zinc-100 rounded-[40px] p-8 lg:p-10 shadow-sm">
                    <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-400 mb-6 px-2">Desglose por Mesero</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                      {salesSummary.byUser.map((userSum: any) => (
                        <div key={userSum.id} className="flex flex-col gap-3 bg-zinc-50 p-6 rounded-[32px] border border-zinc-100 shadow-sm transition-all hover:scale-[1.02]">
                          <div className="flex items-center gap-4">
                            <div className="w-12 h-12 bg-white shadow-sm text-zinc-600 rounded-2xl flex items-center justify-center font-black text-lg shrink-0">
                              {userSum.name.charAt(0)}
                            </div>
                            <div className="min-w-0">
                              <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400 truncate leading-none mb-1.5">{userSum.name}</p>
                              <p className="text-lg font-black text-zinc-900 leading-none">${userSum.total.toLocaleString()}</p>
                            </div>
                          </div>
                          <div className="mt-1 pt-3 border-t border-zinc-200/50 space-y-1.5">
                            <div className="flex justify-between items-center">
                              <span className="text-[9px] font-bold text-orange-400 uppercase tracking-widest">🍛 Platos</span>
                              <span className="text-[11px] font-black text-orange-600">${userSum.totalPlatos.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between items-center">
                              <span className="text-[9px] font-bold text-blue-400 uppercase tracking-widest">🥤 Bebidas</span>
                              <span className="text-[11px] font-black text-blue-600">${userSum.totalBebidas.toLocaleString()}</span>
                            </div>
                            {(userSum.deliveryFees || 0) > 0 && (
                              <div className="flex justify-between items-center">
                                <span className="text-[9px] font-bold text-zinc-400 uppercase tracking-widest">🛵 Domicilios</span>
                                <span className="text-[11px] font-black text-zinc-600">${userSum.deliveryFees.toLocaleString()}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-64 text-zinc-400 bg-white rounded-[40px] border-2 border-dashed border-zinc-200">
                <Loader2 className="animate-spin mb-4" size={32} />
                <p className="font-bold uppercase tracking-widest text-xs">Calculando totales del día...</p>
              </div>
            )}
          </section>
        ) : (
          <section className="flex-1 overflow-y-auto p-4 lg:p-8 bg-zinc-50">
            <h2 className="text-xl lg:text-2xl font-black mb-4 text-zinc-800 tracking-tight">
              {viewMode === 'PENDING' ? 'Cuentas Abiertas' : 'Domicilios Activos'}
              <span className="ml-3 text-sm font-bold text-zinc-400">
                ({pendingOrders.filter(o => viewMode === 'PENDING' ? (o.source === 'POS' || o.source === 'TAKEAWAY') : (o.source === 'DELIVERY' || o.source === 'WHATSAPP')).length} activas)
              </span>
            </h2>

            {pendingOrders.filter(o => viewMode === 'PENDING' ? (o.source === 'POS' || o.source === 'TAKEAWAY') : (o.source === 'DELIVERY' || o.source === 'WHATSAPP')).length === 0 ? (
              <div className="flex flex-col items-center justify-center h-64 text-zinc-400">
                <ListOrdered size={64} className="opacity-20 mb-4" />
                <p className="font-bold uppercase tracking-widest text-xs">
                  {viewMode === 'PENDING' ? 'No hay cuentas abiertas' : 'No hay domicilios activos'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 lg:gap-6">
                {pendingOrders
                  .filter(o => viewMode === 'PENDING' ? (o.source === 'POS' || o.source === 'TAKEAWAY') : (o.source === 'DELIVERY' || o.source === 'WHATSAPP'))
                  .map(order => (
                    <div key={order.id} className="bg-white border border-zinc-200 rounded-3xl p-5 lg:p-6 shadow-sm flex flex-col">
                      <div className="flex justify-between items-center mb-4">
                        <div>
                          <span className="font-black text-[10px] text-zinc-400 tracking-widest uppercase">Orden #{order.id}</span>
                          {order.customerName && (
                            <p className="text-xs font-bold text-zinc-700 mt-0.5">{order.customerName}</p>
                          )}
                          {order.createdAt && (
                            <p className="flex items-center gap-1 text-[10px] font-bold text-zinc-400 mt-1">
                              <Clock size={11} className="shrink-0" />
                              <span>
                                {new Date(order.createdAt).toLocaleTimeString("es-CO", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: true,
                                  timeZone: "America/Bogota",
                                })}
                              </span>
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => window.open(`/pos/print/kitchen/${order.id}`, '_blank')}
                            title="Imprimir Comanda Cocina"
                            className="p-2 bg-zinc-100 text-zinc-500 hover:bg-orange-100 hover:text-orange-600 rounded-xl transition-all"
                          >
                            <ChefHat size={16} />
                          </button>
                          <button
                            onClick={() => window.open(`/pos/print/receipt/${order.id}`, '_blank')}
                            title="Imprimir Pre-cuenta"
                            className="p-2 bg-zinc-100 text-zinc-500 hover:bg-emerald-100 hover:text-emerald-600 rounded-xl transition-all"
                          >
                            <Printer size={16} />
                          </button>
                          <span className={`px-2 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest ${
                            order.source === 'WHATSAPP' ? 'bg-green-100 text-green-600' :
                            order.source === 'DELIVERY' ? 'bg-amber-100 text-amber-600' :
                            order.source === 'TAKEAWAY' ? 'bg-blue-100 text-blue-600' : 'bg-zinc-100 text-zinc-600'
                          }`}>
                            {order.source === 'WHATSAPP' ? 'WHATSAPP' : 
                             order.source === 'DELIVERY' ? 'DOMICILIO' : 
                             order.source === 'TAKEAWAY' ? 'PARA LLEVAR' : order.source || 'POS'}
                          </span>
                          {session?.user?.role === 'ADMIN' && (
                            <button
                              onClick={() => deleteOrder(order.id)}
                              title="Eliminar Orden"
                              className="p-2 bg-red-100 text-red-600 hover:bg-red-200 rounded-xl transition-all"
                            >
                              <X size={16} />
                            </button>
                          )}
                        </div>
                      </div>

                      <ul className="mb-4 space-y-2 flex-1">
                        {order.items.map((i: any) => (
                          <li key={i.id} className="text-xs font-bold text-zinc-700 leading-snug">
                            <div className="flex justify-between">
                              <span className="line-clamp-1">{i.quantity}x {i.product.name} <span className="text-zinc-400">({i.sizeName})</span></span>
                              <span className="shrink-0 ml-2">${Number(i.price).toLocaleString()}</span>
                            </div>
                            {i.notes && (
                              <p className="mt-1 ml-1 pl-2 border-l-2 border-amber-400 text-[11px] font-semibold text-amber-800 bg-amber-50/70 rounded-r-md py-0.5 pr-1.5">
                                {i.notes}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>

                      {/* Indicaciones importantes / Notas del pedido */}
                      {(() => {
                        const visibleNotes = getVisibleOrderNotes(order.notes);
                        const isEditingNote = editingNoteOrderId === order.id;

                        return (
                          <div className={`mb-4 rounded-2xl border p-3 transition-all ${
                            visibleNotes || isEditingNote
                              ? "bg-amber-50/90 border-amber-200"
                              : "bg-zinc-50 border-dashed border-zinc-200"
                          }`}>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-amber-700">
                                <StickyNote size={12} />
                                Indicaciones importantes
                              </span>
                              {!isEditingNote && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingNoteOrderId(order.id);
                                    setEditingNoteValue(visibleNotes);
                                  }}
                                  className="flex items-center gap-1 text-[9px] font-black uppercase tracking-widest text-zinc-500 hover:text-amber-700 transition-colors"
                                >
                                  <Pencil size={10} />
                                  {visibleNotes ? "Editar" : "Agregar"}
                                </button>
                              )}
                            </div>

                            {isEditingNote ? (
                              <div className="space-y-2 mt-1.5">
                                <textarea
                                  rows={2}
                                  autoFocus
                                  value={editingNoteValue}
                                  onChange={(e) => setEditingNoteValue(e.target.value)}
                                  placeholder="Ej. Para las 12:00 PM, sin cebolla, empacar aparte..."
                                  className="w-full bg-white border border-amber-300 rounded-xl p-2 text-xs font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-amber-400/30 resize-none"
                                />
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingNoteOrderId(null);
                                      setEditingNoteValue("");
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-white border border-zinc-200 text-zinc-500 text-[10px] font-black uppercase tracking-widest hover:bg-zinc-100"
                                  >
                                    Cancelar
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingNoteOrderId === order.id}
                                    onClick={() => saveOrderNotes(order)}
                                    className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[10px] font-black uppercase tracking-widest hover:bg-amber-700 flex items-center gap-1 disabled:opacity-50"
                                  >
                                    <Check size={11} />
                                    {savingNoteOrderId === order.id ? "Guardando..." : "Guardar"}
                                  </button>
                                </div>
                              </div>
                            ) : visibleNotes ? (
                              <p className="text-xs font-bold text-amber-950 whitespace-pre-line leading-snug">
                                {visibleNotes}
                              </p>
                            ) : (
                              <p className="text-[11px] font-medium text-zinc-400 italic">
                                Sin indicaciones (hora programada, detalles de comida, etc.)
                              </p>
                            )}
                          </div>
                        );
                      })()}

                      <div className="border-t border-zinc-100 pt-4 mt-auto">
                        {(() => {
                          const waUrl = getWhatsAppContactUrl({
                            customerPhone: order.customerPhone,
                            notes: order.notes,
                            customerName: order.customerName,
                            orderId: order.id,
                          });
                          if (!order.customerPhone && !waUrl) return null;
                          return (
                            <div className="flex items-center justify-between gap-2 mb-3">
                              {order.customerPhone ? (
                                <div className="flex items-center gap-1.5 text-zinc-500 min-w-0">
                                  <Smartphone size={14} className="shrink-0" />
                                  <span className="text-[10px] font-bold truncate">{order.customerPhone}</span>
                                </div>
                              ) : (
                                <div />
                              )}
                              {waUrl && (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Abrir chat directo con el cliente en WhatsApp"
                                  className="shrink-0 bg-emerald-500 hover:bg-emerald-600 text-white px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 shadow-sm transition-all active:scale-95"
                                >
                                  <MessageCircle size={13} />
                                  WhatsApp
                                </a>
                              )}
                            </div>
                          );
                        })()}
                        <div className="flex justify-between items-end mb-4">
                          <div>
                            <p className="text-[9px] font-black uppercase text-zinc-400 tracking-widest mb-1">Total a Cobrar</p>
                            <p className="text-xl lg:text-3xl font-black text-orange-600 leading-none">
                              ${(Number(order.total) + Number(order.deliveryFee || 0)).toLocaleString()}
                            </p>
                          </div>
                          {(order.deliveryFee || 0) > 0 && (
                            <div className="text-right">
                               <p className="text-[8px] font-bold text-zinc-400 uppercase">Flete inc.</p>
                               <p className="text-xs font-black text-zinc-500">${Number(order.deliveryFee).toLocaleString()}</p>
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-white font-black text-[10px] uppercase tracking-widest">
                          <button onClick={() => openCashModal(order.id, Number(order.total) + Number(order.deliveryFee || 0))} className="bg-emerald-500 hover:bg-emerald-600 p-3 rounded-xl transition-all active:scale-95">Efectivo</button>
                          <button onClick={() => markAsPaid(order.id, 'TRANSFER')} className="bg-purple-500 hover:bg-purple-600 p-3 rounded-xl transition-all active:scale-95">Transfe</button>
                          <button 
                            onClick={() => openInvoiceModal(order.id, Number(order.total) + Number(order.deliveryFee || 0))}
                            className="col-span-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 border border-zinc-200 p-3 rounded-xl transition-all active:scale-95 flex items-center justify-center gap-2"
                          >
                             <Printer size={14} className="text-zinc-400" />
                             Factura Personalizada
                          </button>
                          <button onClick={() => openSplitModal(order.id, Number(order.total) + Number(order.deliveryFee || 0))} className="col-span-2 bg-zinc-800 hover:bg-zinc-700 p-3 rounded-xl text-zinc-200 transition-all active:scale-95">Dividir Pago</button>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </section>
        )
}
      </main>

      {/* Right Order Panel - Responsive Drawer */}
      {viewMode === 'NEW' && (
        <>
          {/* Backdrop for mobile */}
          {showMobileSummary && (
            <div
              className="fixed inset-0 bg-black/50 z-40 lg:hidden"
              onClick={() => setShowMobileSummary(false)}
            />
          )}

          <aside className={`
            fixed lg:static inset-y-0 right-0 z-50 lg:z-10
            w-[90%] sm:w-[420px] lg:w-[420px] 
            bg-zinc-900 shadow-2xl lg:shadow-none
            transform transition-transform duration-300 ease-in-out
            ${showMobileSummary ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'}
            border-l border-zinc-800 overflow-hidden flex flex-col
          `}>
            {/* Mobile Header for drawer */}
            <div className="lg:hidden p-6 border-b border-zinc-800 flex justify-between items-center text-white shrink-0">
              <h3 className="font-black uppercase tracking-widest text-sm">Resumen de Comanda</h3>
              <button onClick={() => setShowMobileSummary(false)} className="p-2 hover:bg-zinc-800 rounded-xl transition-colors">
                <X size={24} />
              </button>
            </div>

            <div className="flex-1 overflow-hidden">
              <OrderSummary
                items={cart}
                role={role}
                isPanicActive={isPanicActive}
                selectedTable={selectedTable}
                onRemoveItem={removeFromCart}
                onUpdateNotes={updateCartItemNotes}
                onClearCart={clearCart}
                onPlaceOrder={placeOrder}
                isDelivery={!!deliveryData}
                isTakeaway={!!takeawayData}
                customerName={takeawayData?.name || deliveryData?.name || ""}
                customerPhone={takeawayData?.phone || deliveryData?.phone || ""}
                orderId={editOrderId || undefined}
                isEditing={!!editOrderId}
              />
            </div>
          </aside>
        </>
      )}

      {/* Floating Bottom Bar for Mobile Cart Status */}
      {viewMode === 'NEW' && cart.length > 0 && !showMobileSummary && (
        <div className="lg:hidden fixed bottom-24 left-6 right-6 z-40 animate-in slide-in-from-bottom-10">
          <button
            onClick={() => setShowMobileSummary(true)}
            className="w-full bg-orange-600 text-white p-6 rounded-[32px] shadow-2xl shadow-orange-600/40 flex items-center justify-between font-black uppercase tracking-widest text-xs"
          >
            <div className="flex items-center gap-4">
              <div className="bg-white/20 p-2 rounded-xl">
                <ShoppingCart size={20} />
              </div>
              <span>{cart.reduce((s, i) => s + i.quantity, 0)} Items</span>
            </div>
            <span>${cart.reduce((s, i) => s + (i.size.price * i.quantity), 0).toLocaleString()} • Ver Pedido</span>
          </button>
        </div>
      )}

      {/* Split Payment Modal */}
      {splitModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200] flex items-center justify-center p-6 animate-in fade-in">
          <div className="bg-white rounded-[40px] w-full max-w-md shadow-2xl overflow-hidden">
            <div className="p-8 border-b border-zinc-100 flex justify-between items-center">
              <div>
                <h3 className="text-2xl font-black text-zinc-900">Pago Dividido</h3>
                <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400 mt-1">
                  Total a pagar: <span className="text-orange-600">${splitModal.total.toLocaleString()}</span>
                </p>
              </div>
              <button onClick={() => setSplitModal(null)} className="p-3 bg-zinc-100 rounded-2xl text-zinc-500 hover:bg-zinc-200 transition-all">
                <X size={20} />
              </button>
            </div>

            <div className="p-8 space-y-6">
              <div>
                <label className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-3">
                  <Banknote size={14} className="text-emerald-500" /> Monto en Efectivo
                </label>
                <input
                  type="number"
                  placeholder="0"
                  value={splitCash}
                  onChange={(e) => {
                    setSplitCash(e.target.value);
                    const remaining = splitModal.total - (parseFloat(e.target.value) || 0);
                    setSplitTransfer(Math.max(0, remaining).toString());
                  }}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-6 py-4 text-2xl font-black text-emerald-600 focus:ring-2 focus:ring-emerald-500 outline-none"
                />
              </div>

              <div>
                <label className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-3">
                  <Smartphone size={14} className="text-purple-500" /> Monto por Transferencia
                </label>
                <input
                  type="number"
                  placeholder="0"
                  value={splitTransfer}
                  onChange={(e) => {
                    setSplitTransfer(e.target.value);
                    const remaining = splitModal.total - (parseFloat(e.target.value) || 0);
                    setSplitCash(Math.max(0, remaining).toString());
                  }}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-6 py-4 text-2xl font-black text-purple-600 focus:ring-2 focus:ring-purple-500 outline-none"
                />
              </div>

              <div className="bg-zinc-50 rounded-2xl p-4 flex justify-between text-sm font-bold text-zinc-500">
                <span>Total Ingresado</span>
                <span className={`font-black ${(parseFloat(splitCash) || 0) + (parseFloat(splitTransfer) || 0) >= splitModal.total ? "text-emerald-600" : "text-red-500"}`}>
                  ${((parseFloat(splitCash) || 0) + (parseFloat(splitTransfer) || 0)).toLocaleString()}
                </span>
              </div>

              <button
                onClick={handleSplitPayment}
                disabled={(parseFloat(splitCash) || 0) + (parseFloat(splitTransfer) || 0) < splitModal.total}
                className="w-full bg-zinc-900 hover:bg-orange-600 text-white font-black py-5 rounded-3xl uppercase tracking-widest text-sm transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Confirmar Pago Dividido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Prompt Modal */}
      {receiptModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200] flex items-center justify-center p-6 animate-in fade-in">
          <div className="bg-white rounded-[40px] w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="p-10 flex flex-col items-center text-center gap-4">
              <div className="w-20 h-20 bg-emerald-500 text-white rounded-[28px] flex items-center justify-center shadow-xl shadow-emerald-500/30">
                <CheckCircle2 size={40} strokeWidth={2.5} />
              </div>
              <div>
                <h3 className="text-2xl font-black text-zinc-900 tracking-tight">¡Pago Registrado!</h3>
                <p className="text-zinc-400 font-bold text-xs uppercase tracking-widest mt-1">Orden #{receiptModal.orderId}</p>
              </div>
              <p className="text-zinc-500 text-sm font-bold">¿Deseas imprimir el recibo para el cliente?</p>
            </div>
            <div className="p-6 pt-0 flex flex-col gap-3">
              <button
                onClick={() => {
                  const url = `/pos/print/receipt/${receiptModal.orderId}` + 
                    (receiptModal.paidWith ? `?paidWith=${receiptModal.paidWith}&change=${receiptModal.change}` : "");
                  window.open(url, '_blank');
                  setReceiptModal(null);
                }}
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-black py-5 rounded-3xl flex items-center justify-center gap-3 uppercase tracking-widest text-xs shadow-xl shadow-emerald-600/20 transition-all active:scale-95"
              >
                <Printer size={18} /> Imprimir Recibo
              </button>
              <button
                onClick={() => setReceiptModal(null)}
                className="w-full bg-zinc-100 hover:bg-zinc-200 text-zinc-500 font-black py-4 rounded-3xl uppercase tracking-widest text-xs transition-all"
              >
                Omitir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Personalized Invoice Modal */}
      {invoiceModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[250] flex items-center justify-center p-6 animate-in fade-in zoom-in-95">
          <div className="bg-white rounded-[40px] w-full max-w-md shadow-2xl overflow-hidden">
            <div className="p-8 border-b border-zinc-100 flex justify-between items-center bg-zinc-900 text-white">
              <div className="flex items-center gap-4">
                <div className="p-3 bg-zinc-800 text-orange-500 rounded-2xl">
                  <Printer size={24} />
                </div>
                <div>
                  <h3 className="text-2xl font-black">Factura Personalizada</h3>
                  <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest mt-1">Orden #{invoiceModal.orderId}</p>
                </div>
              </div>
              <button onClick={() => setInvoiceModal(null)} className="p-3 bg-zinc-800 rounded-2xl text-zinc-400 hover:text-white transition-all">
                <X size={20} />
              </button>
            </div>

            <div className="p-8 space-y-4">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-zinc-400 ml-2">Nombre o Razón Social</label>
                <input
                  type="text"
                  value={invoiceData.name}
                  onChange={(e) => setInvoiceData({ ...invoiceData, name: e.target.value })}
                  placeholder="Ej: Juan Perez o Empresa S.A.S"
                  className="w-full bg-zinc-50 border-2 border-zinc-100 rounded-2xl px-5 py-4 font-bold text-zinc-900 focus:border-zinc-900 focus:ring-0 outline-none transition-all placeholder:text-zinc-300"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-zinc-400 ml-2">NIT o Cédula</label>
                <input
                  type="text"
                  value={invoiceData.nit}
                  onChange={(e) => setInvoiceData({ ...invoiceData, nit: e.target.value })}
                  placeholder="123.456.789-0"
                  className="w-full bg-zinc-50 border-2 border-zinc-100 rounded-2xl px-5 py-4 font-bold text-zinc-900 focus:border-zinc-900 focus:ring-0 outline-none transition-all placeholder:text-zinc-300"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-zinc-400 ml-2">Dirección</label>
                <input
                  type="text"
                  value={invoiceData.address}
                  onChange={(e) => setInvoiceData({ ...invoiceData, address: e.target.value })}
                  placeholder="Calle 123 #45-67"
                  className="w-full bg-zinc-50 border-2 border-zinc-100 rounded-2xl px-5 py-4 font-bold text-zinc-900 focus:border-zinc-900 focus:ring-0 outline-none transition-all placeholder:text-zinc-300"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-zinc-400 ml-2">Teléfono</label>
                <input
                  type="text"
                  value={invoiceData.phone}
                  onChange={(e) => setInvoiceData({ ...invoiceData, phone: e.target.value })}
                  placeholder="312 456 7890"
                  className="w-full bg-zinc-50 border-2 border-zinc-100 rounded-2xl px-5 py-4 font-bold text-zinc-900 focus:border-zinc-900 focus:ring-0 outline-none transition-all placeholder:text-zinc-300"
                />
              </div>

              <div className="pt-6">
                <button
                  onClick={handlePrintInvoice}
                  disabled={!invoiceData.name || !invoiceData.nit}
                  className="w-full bg-zinc-900 hover:bg-zinc-800 text-white font-black py-5 rounded-3xl uppercase tracking-widest text-xs transition-all active:scale-95 disabled:opacity-30 flex items-center justify-center gap-3 shadow-xl shadow-zinc-900/20"
                >
                  Generar e Imprimir Factura
                  <Printer size={18} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cash Payment Modal with Calculator */}
      {cashModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[250] flex items-center justify-center p-6 animate-in fade-in zoom-in-95">
          <div className="bg-white rounded-[40px] w-full max-w-md shadow-2xl overflow-hidden">
            <div className="p-8 border-b border-zinc-100 flex justify-between items-center bg-emerald-50">
              <div className="flex items-center gap-4">
                <div className="p-3 bg-emerald-500 text-white rounded-2xl">
                  <Banknote size={24} />
                </div>
                <div>
                  <h3 className="text-2xl font-black text-zinc-900">Pago en Efectivo</h3>
                  <p className="text-xs font-bold text-emerald-600 uppercase tracking-widest mt-1">Total: ${cashModal.total.toLocaleString()}</p>
                </div>
              </div>
              <button onClick={() => setCashModal(null)} className="p-3 bg-white/50 rounded-2xl text-zinc-400 hover:text-zinc-600 transition-all">
                <X size={20} />
              </button>
            </div>

            <div className="p-8 space-y-8">
              <div className="space-y-4 text-center">
                <label className="text-xs font-black uppercase tracking-[0.2em] text-zinc-400">¿Con cuánto pagan?</label>
                <div className="relative">
                  <span className="absolute left-6 top-1/2 -translate-y-1/2 text-3xl font-black text-zinc-300">$</span>
                  <input
                    autoFocus
                    type="text"
                    inputMode="numeric"
                    value={cashPaidWith}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9]/g, '');
                      setCashPaidWith(val);
                    }}
                    className="w-full bg-zinc-50 border-2 border-zinc-100 rounded-[30px] px-16 py-6 text-4xl font-black text-zinc-900 focus:border-emerald-500 focus:ring-0 outline-none transition-all text-center"
                    placeholder="0"
                  />
                </div>
              </div>

              <div className="bg-zinc-900 rounded-[32px] p-8 text-center space-y-2 shadow-xl shadow-zinc-900/10">
                <p className="text-[10px] font-black uppercase tracking-[0.3em] text-zinc-500">Cambio / Vueltas</p>
                <p className={`text-5xl font-black ${(parseFloat(cashPaidWith) || 0) >= cashModal.total ? "text-emerald-400" : "text-zinc-600"}`}>
                  ${Math.max(0, (parseFloat(cashPaidWith) || 0) - cashModal.total).toLocaleString()}
                </p>
              </div>

              <button
                onClick={() => {
                  markAsPaid(cashModal.orderId, 'CASH');
                  setCashModal(null);
                }}
                disabled={(parseFloat(cashPaidWith) || 0) < cashModal.total}
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-black py-6 rounded-[30px] uppercase tracking-widest text-sm transition-all active:scale-95 disabled:opacity-30 flex items-center justify-center gap-3 shadow-xl shadow-emerald-600/20"
              >
                Confirmar Pago y Cerrar
                <CheckCircle2 size={20} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function POSPage() {
  return (
    <Suspense fallback={
      <div className="flex h-screen items-center justify-center bg-zinc-50">
        <Loader2 className="animate-spin text-orange-500" size={48} />
      </div>
    }>
      <POSPageContent />
    </Suspense>
  );
}
