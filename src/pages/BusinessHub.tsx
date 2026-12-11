import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  TrendingUp,
  Plus,
  RefreshCw,
  Download,
  ArrowDownLeft,
  ArrowUpRight,
  Store,
  Globe,
  Users,
  Tag,
  Search,
  IndianRupee,
  Package,
  Trash2,
  Edit3,
  Copy,
  CheckCircle2,
  AlertTriangle,
  X,
  Phone,
  MapPin,
  RotateCcw,
  Sparkles,
  Calendar,
  Eye,
  BookmarkPlus,
} from 'lucide-react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import type {
  DbBusinessLedgerEntry,
  DbProduct,
  LedgerCustomField,
  LedgerEntryType,
  LedgerPaymentStatus,
  OrderWithItems,
} from '../types/database';
import { useActionModal } from '../context/ActionModalContext';
import { notifyStorefrontSync } from '../lib/syncStorefront';
import {
  ChannelSplitDonut,
  InwardOutwardStockChart,
  SalesAndProfitChart,
  TopPartiesChart,
} from '../components/BusinessCharts';
import {
  computeBusinessHubData,
  exportBusinessHubCsv,
  type AnalyticsRange,
  type PartyDirectoryItem,
  type ProductMarginSummary,
  type UnifiedActivityRow,
} from '../lib/businessAnalytics';

type HubSubTab = 'analytics' | 'ledger' | 'margins' | 'parties' | 'labels';
type LedgerFilter = 'all' | 'inward' | 'offline_sale' | 'online_sale' | 'outward' | 'return_in' | 'pending';
type PartyFilter = 'all' | 'buyer' | 'supplier' | 'credit';
type MarginFilter = 'all' | 'catalog' | 'custom' | 'missing_cost';

const SAVED_LABELS_STORAGE_KEY = 'ub_admin_ledger_custom_labels_v1';

const DEFAULT_QUICK_LABELS = [
  'Transport / Courier',
  'GST / Bill No.',
  'Serial / Batch',
  'Agent / Broker',
  'Warranty Note',
  'Box / Condition',
];

const ENTRY_TYPE_META: Record<
  LedgerEntryType | 'online_sale',
  { label: string; short: string; badgeClass: string; sign: '+' | '-' }
> = {
  inward: {
    label: 'Inward Stock',
    short: 'INWARD',
    badgeClass: 'bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30',
    sign: '+',
  },
  return_in: {
    label: 'Return Inward',
    short: 'RETURN IN',
    badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30',
    sign: '+',
  },
  offline_sale: {
    label: 'Offline Sale',
    short: 'OFFLINE SALE',
    badgeClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
    sign: '-',
  },
  online_sale: {
    label: 'Online Order',
    short: 'ONLINE SALE',
    badgeClass: 'bg-[#FF6A00]/15 text-[#FF6A00] border-[#FF6A00]/30',
    sign: '-',
  },
  outward: {
    label: 'Outward Stock',
    short: 'OUTWARD',
    badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
    sign: '-',
  },
};

const toDatetimeLocalValue = (iso?: string) => {
  const dt = iso ? new Date(iso) : new Date();
  const safe = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const offsetMs = safe.getTimezoneOffset() * 60000;
  return new Date(safe.getTime() - offsetMs).toISOString().slice(0, 16);
};

export const BusinessHub: React.FC = () => {
  const { confirm, notifySuccess, notifyError, notifyInfo } = useActionModal();

  // Raw DB State (fetched in strictly 3 parallel calls)
  const [products, setProducts] = useState<DbProduct[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<DbBusinessLedgerEntry[]>([]);
  const [onlineOrders, setOnlineOrders] = useState<OrderWithItems[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [needsMigration, setNeedsMigration] = useState(false);

  // Navigation & Filter State (0 extra API calls on change)
  const [subTab, setSubTab] = useState<HubSubTab>('analytics');
  const [range, setRange] = useState<AnalyticsRange>('30d');
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('all');
  const [partyFilter, setPartyFilter] = useState<PartyFilter>('all');
  const [marginFilter, setMarginFilter] = useState<MarginFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Reusable Custom Label Templates
  const [savedLabels, setSavedLabels] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_LABELS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return DEFAULT_QUICK_LABELS;
  });
  const [newTemplateLabel, setNewTemplateLabel] = useState('');

  // Inspector Modals
  const [inspectRow, setInspectRow] = useState<UnifiedActivityRow | null>(null);
  const [inspectParty, setInspectParty] = useState<PartyDirectoryItem | null>(null);

  // Add / Edit Entry Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<DbBusinessLedgerEntry | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [formType, setFormType] = useState<LedgerEntryType>('offline_sale');
  const [formProductId, setFormProductId] = useState<string>('');
  const [formItemName, setFormItemName] = useState('');
  const [formItemSku, setFormItemSku] = useState('');
  const [formCategoryLabel, setFormCategoryLabel] = useState('');
  const [formQuantity, setFormQuantity] = useState<number | ''>(1);
  const [formInwardPrice, setFormInwardPrice] = useState<number | ''>('');
  const [formOutwardPrice, setFormOutwardPrice] = useState<number | ''>('');
  const [formExtraCharges, setFormExtraCharges] = useState<number | ''>(0);
  const [formPartyName, setFormPartyName] = useState('');
  const [formPartyType, setFormPartyType] = useState('Retail Customer');
  const [formPartyPhone, setFormPartyPhone] = useState('');
  const [formPartyLocation, setFormPartyLocation] = useState('');
  const [formSalesChannel, setFormSalesChannel] = useState('Offline Counter');
  const [formPaymentMode, setFormPaymentMode] = useState('Cash');
  const [formPaymentStatus, setFormPaymentStatus] = useState<LedgerPaymentStatus>('Paid');
  const [formReferenceNo, setFormReferenceNo] = useState('');
  const [formEntryDate, setFormEntryDate] = useState(toDatetimeLocalValue());
  const [formStockSynced, setFormStockSynced] = useState(true);
  const [formNotes, setFormNotes] = useState('');
  const [formCustomFields, setFormCustomFields] = useState<LedgerCustomField[]>([]);

  // Rename label modal/inline state
  const [renamingLabel, setRenamingLabel] = useState<{ oldLabel: string; newLabel: string; isUnnamed: boolean } | null>(null);

  // Inward vs Outward Price Item Edit & Delete Modals
  const [editingMarginItem, setEditingMarginItem] = useState<ProductMarginSummary | null>(null);
  const [marginFormName, setMarginFormName] = useState('');
  const [marginFormSku, setMarginFormSku] = useState('');
  const [marginFormInwardPrice, setMarginFormInwardPrice] = useState<number | ''>('');
  const [marginFormOutwardPrice, setMarginFormOutwardPrice] = useState<number | ''>('');
  const [marginFormComparePrice, setMarginFormComparePrice] = useState<number | ''>('');
  const [marginFormStockQty, setMarginFormStockQty] = useState<number | ''>(0);
  const [marginSyncLedgerPrices, setMarginSyncLedgerPrices] = useState(true);
  const [isSavingMargin, setIsSavingMargin] = useState(false);
  const [deletingMarginItem, setDeletingMarginItem] = useState<ProductMarginSummary | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_LABELS_STORAGE_KEY, JSON.stringify(savedLabels));
    } catch {
      // ignore
    }
  }, [savedLabels]);

  // Fetch all required data in 3 lightweight batched queries
  const loadHubData = async () => {
    if (!isSupabaseConfigured) {
      setIsLoading(false);
      return;
    }

    try {
      setIsLoading(true);

      const [productsRes, ledgerRes, ordersRes] = await Promise.all([
        supabase
          .from('products')
          .select('*')
          .order('name', { ascending: true }),

        supabase
          .from('business_ledger')
          .select('*')
          .order('entry_date', { ascending: false })
          .limit(500),

        supabase
          .from('orders')
          .select(`
            id, order_number, user_id, customer_name, customer_phone,
            shipping_address, payment_method, payment_status, subtotal,
            shipping_fee, total_amount, status, created_at,
            order_items ( id, product_id, product_name, product_image, quantity, unit_price )
          `)
          .neq('status', 'Cancelled')
          .order('created_at', { ascending: false })
          .limit(300),
      ]);

      if (!productsRes.error && Array.isArray(productsRes.data)) {
        setProducts(productsRes.data as DbProduct[]);
      }

      if (ledgerRes.error) {
        const msg = ledgerRes.error.message || '';
        if (
          ledgerRes.error.code === '42P01' ||
          msg.includes('business_ledger') ||
          msg.includes('does not exist') ||
          msg.includes('schema cache')
        ) {
          setNeedsMigration(true);
        }
        setLedgerEntries([]);
      } else if (Array.isArray(ledgerRes.data)) {
        setNeedsMigration(false);
        setLedgerEntries(ledgerRes.data as DbBusinessLedgerEntry[]);
      }

      if (!ordersRes.error && Array.isArray(ordersRes.data)) {
        setOnlineOrders(ordersRes.data as OrderWithItems[]);
      }
    } catch (err) {
      console.warn('BusinessHub load error:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadHubData();
  }, []);

  // Compute all analytics, charts, margins & buyer directory purely in-memory
  const computed = useMemo(
    () => computeBusinessHubData(products, ledgerEntries, onlineOrders, range),
    [products, ledgerEntries, onlineOrders, range]
  );

  // Combine saved templates + labels already used in DB entries for autocomplete chips
  const allQuickLabels = useMemo(() => {
    const map = new Map<string, string>();
    [...savedLabels, ...computed.discoveredLabels.filter((d) => !d.isUnnamed).map((d) => d.label)].forEach(
      (lbl) => {
        const clean = lbl.trim();
        if (clean && !map.has(clean.toLowerCase())) {
          map.set(clean.toLowerCase(), clean);
        }
      }
    );
    return Array.from(map.values());
  }, [savedLabels, computed.discoveredLabels]);

  // Known party names for datalist suggestions
  const knownPartyNames = useMemo(() => {
    return Array.from(new Set(computed.partyDirectory.map((p) => p.name).filter(Boolean))).slice(0, 60);
  }, [computed.partyDirectory]);

  // Filtered Unified Ledger Rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computed.unifiedRows.filter((row) => {
      const matchesFilter =
        ledgerFilter === 'all' ||
        (ledgerFilter === 'pending' &&
          (row.paymentStatus === 'Pending' || row.paymentStatus === 'Partial')) ||
        row.entryType === ledgerFilter;

      if (!matchesFilter) return false;
      if (!q) return true;

      const customText = row.customFields
        .map((cf) => `${cf.label} ${cf.value}`.toLowerCase())
        .join(' ');

      return (
        row.itemName.toLowerCase().includes(q) ||
        (row.itemSku || '').toLowerCase().includes(q) ||
        row.partyName.toLowerCase().includes(q) ||
        (row.partyPhone || '').toLowerCase().includes(q) ||
        (row.referenceNo || '').toLowerCase().includes(q) ||
        row.salesChannel.toLowerCase().includes(q) ||
        (row.notes || '').toLowerCase().includes(q) ||
        customText.includes(q)
      );
    });
  }, [computed.unifiedRows, ledgerFilter, searchQuery]);

  // Filtered Party Directory
  const filteredParties = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computed.partyDirectory.filter((p) => {
      const matchesType =
        partyFilter === 'all' ||
        (partyFilter === 'buyer' && (p.roleKind === 'buyer' || p.roleKind === 'both')) ||
        (partyFilter === 'supplier' && (p.roleKind === 'supplier' || p.roleKind === 'both')) ||
        (partyFilter === 'credit' && p.pendingCredit > 0);

      if (!matchesType) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.location || '').toLowerCase().includes(q) ||
        p.partyType.toLowerCase().includes(q)
      );
    });
  }, [computed.partyDirectory, partyFilter, searchQuery]);

  // Filtered Margin Matrix Rows
  const filteredProductFlows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computed.productFlows.filter((f) => {
      const matchesFilter =
        marginFilter === 'all' ||
        (marginFilter === 'catalog' && Boolean(f.productId)) ||
        (marginFilter === 'custom' && !f.productId) ||
        (marginFilter === 'missing_cost' && f.avgInwardPrice <= 0);
      if (!matchesFilter) return false;
      if (!q) return true;
      return f.name.toLowerCase().includes(q) || (f.sku || '').toLowerCase().includes(q);
    });
  }, [computed.productFlows, marginFilter, searchQuery]);

  // Open Modal Helpers
  const openCreateModal = (
    presetType: LedgerEntryType = 'offline_sale',
    prefill?: {
      product?: DbProduct;
      customItem?: {
        name: string;
        sku?: string | null;
        inwardPrice?: number;
        outwardPrice?: number;
      };
      partyName?: string;
      partyType?: string;
      partyPhone?: string;
      partyLocation?: string;
    }
  ) => {
    setEditingEntry(null);
    setFormType(presetType);

    if (prefill?.product) {
      const p = prefill.product;
      setFormProductId(p.id);
      setFormItemName(p.name);
      setFormItemSku(p.sku || p.slug.toUpperCase());
      setFormInwardPrice(typeof p.cost_price === 'number' && p.cost_price > 0 ? p.cost_price : '');
      setFormOutwardPrice(Number(p.price) || '');
    } else if (prefill?.customItem) {
      setFormProductId('');
      setFormItemName(prefill.customItem.name);
      setFormItemSku(prefill.customItem.sku || '');
      setFormInwardPrice(
        prefill.customItem.inwardPrice && prefill.customItem.inwardPrice > 0
          ? Math.round(prefill.customItem.inwardPrice * 100) / 100
          : ''
      );
      setFormOutwardPrice(
        prefill.customItem.outwardPrice && prefill.customItem.outwardPrice > 0
          ? Math.round(prefill.customItem.outwardPrice * 100) / 100
          : ''
      );
    } else {
      setFormProductId('');
      setFormItemName('');
      setFormItemSku('');
      setFormInwardPrice('');
      setFormOutwardPrice('');
    }

    setFormCategoryLabel('');
    setFormQuantity(1);
    setFormExtraCharges(0);
    setFormPartyName(prefill?.partyName || '');
    setFormPartyType(
      prefill?.partyType || (presetType === 'inward' ? 'Supplier / Vendor' : 'Retail Customer')
    );
    setFormPartyPhone(prefill?.partyPhone || '');
    setFormPartyLocation(prefill?.partyLocation || '');
    setFormSalesChannel(
      presetType === 'inward'
        ? 'Purchase Order'
        : presetType === 'outward'
        ? 'Warehouse Dispatch'
        : presetType === 'return_in'
        ? 'Customer Return'
        : 'Offline Counter'
    );
    setFormPaymentMode(presetType === 'outward' ? 'N/A' : 'Cash');
    setFormPaymentStatus(presetType === 'outward' ? 'N/A' : 'Paid');
    setFormReferenceNo('');
    setFormEntryDate(toDatetimeLocalValue());
    setFormStockSynced(true);
    setFormNotes('');
    setFormCustomFields([]);
    setIsModalOpen(true);
  };

  const openEditModal = (entry: DbBusinessLedgerEntry) => {
    setEditingEntry(entry);
    setFormType(entry.entry_type);
    setFormProductId(entry.product_id || '');
    setFormItemName(entry.item_name);
    setFormItemSku(entry.item_sku || '');
    setFormCategoryLabel(entry.category_label || '');
    setFormQuantity(entry.quantity);
    setFormInwardPrice(entry.inward_unit_price);
    setFormOutwardPrice(entry.outward_unit_price);
    setFormExtraCharges(entry.extra_charges || 0);
    setFormPartyName(entry.party_name || '');
    setFormPartyType(entry.party_type || 'Retail Customer');
    setFormPartyPhone(entry.party_phone || '');
    setFormPartyLocation(entry.party_location || '');
    setFormSalesChannel(entry.sales_channel || 'Offline Counter');
    setFormPaymentMode(entry.payment_mode || 'Cash');
    setFormPaymentStatus(entry.payment_status || 'Paid');
    setFormReferenceNo(entry.reference_no || '');
    setFormEntryDate(toDatetimeLocalValue(entry.entry_date || entry.created_at));
    setFormStockSynced(entry.stock_synced);
    setFormNotes(entry.notes || '');
    setFormCustomFields(Array.isArray(entry.custom_fields) ? entry.custom_fields : []);
    setIsModalOpen(true);
  };

  const handleDuplicateEntry = (entry: DbBusinessLedgerEntry) => {
    setEditingEntry(null);
    setFormType(entry.entry_type);
    setFormProductId(entry.product_id || '');
    setFormItemName(entry.item_name);
    setFormItemSku(entry.item_sku || '');
    setFormCategoryLabel(entry.category_label || '');
    setFormQuantity(entry.quantity);
    setFormInwardPrice(entry.inward_unit_price);
    setFormOutwardPrice(entry.outward_unit_price);
    setFormExtraCharges(entry.extra_charges || 0);
    setFormPartyName(entry.party_name || '');
    setFormPartyType(entry.party_type || 'Retail Customer');
    setFormPartyPhone(entry.party_phone || '');
    setFormPartyLocation(entry.party_location || '');
    setFormSalesChannel(entry.sales_channel || 'Offline Counter');
    setFormPaymentMode(entry.payment_mode || 'Cash');
    setFormPaymentStatus(entry.payment_status || 'Paid');
    setFormReferenceNo('');
    setFormEntryDate(toDatetimeLocalValue());
    setFormStockSynced(entry.stock_synced);
    setFormNotes(entry.notes || '');
    setFormCustomFields(
      Array.isArray(entry.custom_fields)
        ? entry.custom_fields.map((cf, i) => ({ ...cf, id: `cf-${Date.now()}-${i}` }))
        : []
    );
    setIsModalOpen(true);
  };

  const handleProductSelect = (selectedId: string) => {
    setFormProductId(selectedId);
    if (!selectedId) return;
    const prod = products.find((p) => p.id === selectedId);
    if (!prod) return;

    setFormItemName(prod.name);
    setFormItemSku(prod.sku || prod.slug.toUpperCase());

    // Auto-fill inward cost from catalog product or latest inward ledger entry
    let knownCost = typeof prod.cost_price === 'number' && prod.cost_price > 0 ? prod.cost_price : 0;
    if (!knownCost) {
      const latestIn = ledgerEntries.find(
        (e) => e.product_id === prod.id && e.entry_type === 'inward' && e.inward_unit_price > 0
      );
      if (latestIn) knownCost = latestIn.inward_unit_price;
    }
    if (knownCost > 0) setFormInwardPrice(knownCost);
    setFormOutwardPrice(Number(prod.price) || '');
  };

  // Flexible Custom Field Helpers (supports named & unnamed/noName labels!)
  const addCustomFieldRow = (presetLabel = '') => {
    setFormCustomFields((prev) => [
      ...prev,
      { id: `cf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, label: presetLabel, value: '' },
    ]);
  };

  const updateCustomFieldRow = (id: string, key: 'label' | 'value', val: string) => {
    setFormCustomFields((prev) =>
      prev.map((cf) => (cf.id === id ? { ...cf, [key]: val } : cf))
    );
  };

  const removeCustomFieldRow = (id: string) => {
    setFormCustomFields((prev) => prev.filter((cf) => cf.id !== id));
  };

  // Live Modal Calculations (`Inward Price - Outward Price`)
  const modalQty = Number(formQuantity) || 0;
  const modalInUnit = Number(formInwardPrice) || 0;
  const modalOutUnit = Number(formOutwardPrice) || 0;
  const modalExtra = Number(formExtraCharges) || 0;
  const modalTotalIn = modalQty * modalInUnit;
  const modalTotalOut = modalQty * modalOutUnit;
  const modalUnitSpread = modalOutUnit - modalInUnit;
  const modalNetProfit =
    formType === 'inward'
      ? modalOutUnit > 0
        ? modalTotalOut - modalTotalIn - modalExtra
        : 0
      : modalTotalOut - modalTotalIn - modalExtra;

  // Apply optimistic local product stock update matching the Postgres trigger (0 extra API calls)
  const applyLocalProductStockDelta = (
    productId: string | null,
    delta: number,
    newCost?: number
  ) => {
    if (!productId) return;
    setProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const curr = typeof p.stock_quantity === 'number' ? p.stock_quantity : 0;
        const nextQty = Math.max(0, curr + delta);
        return {
          ...p,
          stock_quantity: nextQty,
          in_stock: nextQty > 0,
          cost_price: newCost && newCost > 0 ? newCost : p.cost_price,
        };
      })
    );
  };

  // Save Entry (Strictly 1 API call)
  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formItemName.trim()) {
      notifyError('Item Name Required', 'Please select a product or type a custom item name.');
      return;
    }
    if (modalQty <= 0) {
      notifyError('Invalid Quantity', 'Quantity must be at least 1 unit.');
      return;
    }
    if (needsMigration) {
      notifyError('Database Setup Required', 'Run the Business Ledger SQL migration in Supabase first.');
      return;
    }

    try {
      setIsSaving(true);

      const cleanCustomFields = formCustomFields
        .filter((cf) => cf.label.trim() !== '' || cf.value.trim() !== '')
        .map((cf) => ({
          id: cf.id,
          label: cf.label.trim(), // Empty string is preserved cleanly as unnamed ("noName") label
          value: cf.value.trim(),
        }));

      const payload = {
        entry_type: formType,
        product_id: formProductId || null,
        item_name: formItemName.trim(),
        item_sku: formItemSku.trim() || null,
        category_label: formCategoryLabel.trim() || null,
        quantity: modalQty,
        inward_unit_price: modalInUnit,
        outward_unit_price: modalOutUnit,
        extra_charges: modalExtra,
        party_name: formPartyName.trim() || null,
        party_type: formPartyType.trim() || 'Retail Customer',
        party_phone: formPartyPhone.trim() || null,
        party_location: formPartyLocation.trim() || null,
        sales_channel: formSalesChannel.trim() || 'Offline Counter',
        payment_mode: formPaymentMode.trim() || 'Cash',
        payment_status: formPaymentStatus,
        reference_no: formReferenceNo.trim() || null,
        custom_fields: cleanCustomFields,
        notes: formNotes.trim() || null,
        stock_synced: Boolean(formProductId && formStockSynced),
        entry_date: formEntryDate ? new Date(formEntryDate).toISOString() : new Date().toISOString(),
      };

      if (editingEntry) {
        const { data, error } = await supabase
          .from('business_ledger')
          .update(payload)
          .eq('id', editingEntry.id)
          .select()
          .single();

        if (error) throw error;
        const saved = data as DbBusinessLedgerEntry;
        setLedgerEntries((prev) => prev.map((row) => (row.id === saved.id ? saved : row)));

        // Mirror Postgres trigger stock adjustment locally (0 extra API calls)
        if (editingEntry.stock_synced && editingEntry.product_id) {
          const oldDelta =
            editingEntry.entry_type === 'inward' || editingEntry.entry_type === 'return_in'
              ? -editingEntry.quantity
              : editingEntry.quantity;
          applyLocalProductStockDelta(editingEntry.product_id, oldDelta);
        }
        if (saved.stock_synced && saved.product_id) {
          const newDelta =
            saved.entry_type === 'inward' || saved.entry_type === 'return_in'
              ? saved.quantity
              : -saved.quantity;
          applyLocalProductStockDelta(
            saved.product_id,
            newDelta,
            saved.entry_type === 'inward' ? saved.inward_unit_price : undefined
          );
        }

        notifySuccess('Entry Updated', `"${saved.item_name}" record updated successfully.`);
      } else {
        const { data, error } = await supabase
          .from('business_ledger')
          .insert(payload)
          .select()
          .single();

        if (error) throw error;
        const saved = data as DbBusinessLedgerEntry;
        setLedgerEntries((prev) => [saved, ...prev]);

        if (saved.stock_synced && saved.product_id) {
          const delta =
            saved.entry_type === 'inward' || saved.entry_type === 'return_in'
              ? saved.quantity
              : -saved.quantity;
          applyLocalProductStockDelta(
            saved.product_id,
            delta,
            saved.entry_type === 'inward' ? saved.inward_unit_price : undefined
          );
        }

        notifySuccess(
          `${ENTRY_TYPE_META[saved.entry_type].label} Recorded`,
          `${saved.quantity}× "${saved.item_name}" saved to ledger.`
        );
      }

      if (payload.stock_synced) {
        notifyStorefrontSync();
      }
      setIsModalOpen(false);
    } catch (err: unknown) {
      notifyError('Save Failed', err instanceof Error ? err.message : 'Could not save entry.');
    } finally {
      setIsSaving(false);
    }
  };

  // Delete Entry (Strictly 1 API call)
  const handleDeleteEntry = async (entry: DbBusinessLedgerEntry) => {
    const ok = await confirm({
      title: 'Delete Ledger Entry?',
      message: `Remove "${entry.item_name}" (${entry.quantity} units)?${
        entry.stock_synced && entry.product_id
          ? ' Catalog stock quantity will also be reverted automatically.'
          : ''
      }`,
      confirmText: 'Yes, Delete Entry',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      const { error } = await supabase
        .from('business_ledger')
        .delete()
        .eq('id', entry.id);

      if (error) throw error;

      setLedgerEntries((prev) => prev.filter((r) => r.id !== entry.id));
      if (entry.stock_synced && entry.product_id) {
        const reverseDelta =
          entry.entry_type === 'inward' || entry.entry_type === 'return_in'
            ? -entry.quantity
            : entry.quantity;
        applyLocalProductStockDelta(entry.product_id, reverseDelta);
        notifyStorefrontSync();
      }
      if (inspectRow?.id === entry.id) setInspectRow(null);
      notifyInfo('Entry Deleted', 'Ledger entry removed.');
    } catch (err: unknown) {
      notifyError('Delete Failed', err instanceof Error ? err.message : 'Could not delete entry.');
    }
  };

  // Rename an unnamed or existing custom label across matching entries
  const handleGlobalLabelRename = async () => {
    if (!renamingLabel) return;
    const cleanNew = renamingLabel.newLabel.trim();
    if (!cleanNew) {
      notifyError('Label Name Required', 'Please enter a name for the label.');
      return;
    }

    const targets = ledgerEntries.filter((entry) =>
      Array.isArray(entry.custom_fields) &&
      entry.custom_fields.some((cf, idx) => {
        if (renamingLabel.isUnnamed) {
          return (cf.label || '').trim() === '' && `Unnamed Label #${idx + 1}` === renamingLabel.oldLabel;
        }
        return (cf.label || '').trim().toLowerCase() === renamingLabel.oldLabel.toLowerCase();
      })
    );

    if (targets.length === 0) {
      setRenamingLabel(null);
      return;
    }

    try {
      const updatedMap = new Map<string, LedgerCustomField[]>();
      await Promise.all(
        targets.map(async (entry) => {
          const nextFields = entry.custom_fields.map((cf, idx) => {
            const match = renamingLabel.isUnnamed
              ? (cf.label || '').trim() === '' && `Unnamed Label #${idx + 1}` === renamingLabel.oldLabel
              : (cf.label || '').trim().toLowerCase() === renamingLabel.oldLabel.toLowerCase();
            return match ? { ...cf, label: cleanNew } : cf;
          });
          updatedMap.set(entry.id, nextFields);
          await supabase
            .from('business_ledger')
            .update({ custom_fields: nextFields })
            .eq('id', entry.id);
        })
      );

      setLedgerEntries((prev) =>
        prev.map((e) =>
          updatedMap.has(e.id) ? { ...e, custom_fields: updatedMap.get(e.id)! } : e
        )
      );
      if (!savedLabels.some((l) => l.toLowerCase() === cleanNew.toLowerCase())) {
        setSavedLabels((prev) => [cleanNew, ...prev]);
      }
      notifySuccess('Label Renamed', `Updated to "${cleanNew}" across ${targets.length} entries.`);
      setRenamingLabel(null);
    } catch (err: unknown) {
      notifyError('Rename Failed', err instanceof Error ? err.message : 'Could not rename label.');
    }
  };

  // Open Edit Modal for any Inward vs Outward Price row
  const openMarginEditModal = (item: ProductMarginSummary) => {
    const catalogProd = item.productId ? products.find((p) => p.id === item.productId) : undefined;
    setEditingMarginItem(item);
    setMarginFormName(catalogProd?.name || item.name);
    setMarginFormSku(catalogProd?.sku || item.sku || '');
    setMarginFormInwardPrice(
      catalogProd && typeof catalogProd.cost_price === 'number' && catalogProd.cost_price > 0
        ? catalogProd.cost_price
        : item.avgInwardPrice > 0
        ? Math.round(item.avgInwardPrice * 100) / 100
        : ''
    );
    setMarginFormOutwardPrice(
      catalogProd
        ? Number(catalogProd.price)
        : item.avgOutwardPrice > 0
        ? Math.round(item.avgOutwardPrice * 100) / 100
        : ''
    );
    setMarginFormComparePrice(
      catalogProd && typeof catalogProd.compare_at_price === 'number' ? catalogProd.compare_at_price : ''
    );
    setMarginFormStockQty(
      catalogProd && typeof catalogProd.stock_quantity === 'number' ? catalogProd.stock_quantity : 0
    );
    setMarginSyncLedgerPrices(!item.productId);
  };

  // Save Inward vs Outward Price edits (1 update on products and/or 1 batch update on business_ledger)
  const handleSaveMarginEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMarginItem) return;
    if (!marginFormName.trim()) {
      notifyError('Name Required', 'Item or product name cannot be blank.');
      return;
    }

    const parsedInward = marginFormInwardPrice === '' ? 0 : Math.max(0, Number(marginFormInwardPrice));
    const parsedOutward = marginFormOutwardPrice === '' ? 0 : Math.max(0, Number(marginFormOutwardPrice));
    const parsedStock = marginFormStockQty === '' ? 0 : Math.max(0, Number(marginFormStockQty));
    const matchingLedgerIds = editingMarginItem.ledgerEntryIds;

    try {
      setIsSavingMargin(true);

      // 1. Update catalog product if linked
      if (editingMarginItem.productId) {
        const prodPayload: Record<string, unknown> = {
          name: marginFormName.trim(),
          sku: marginFormSku.trim() || null,
          cost_price: parsedInward > 0 ? parsedInward : null,
          price: parsedOutward,
          compare_at_price: marginFormComparePrice !== '' ? Number(marginFormComparePrice) : null,
          stock_quantity: parsedStock,
          in_stock: parsedStock > 0,
        };

        let { data: updatedProd, error: prodErr } = await supabase
          .from('products')
          .update(prodPayload)
          .eq('id', editingMarginItem.productId)
          .select()
          .single();

        if (
          prodErr &&
          (prodErr.message?.includes('sku') ||
            prodErr.message?.includes('cost_price') ||
            prodErr.message?.includes('stock_quantity'))
        ) {
          const fallbackPayload = {
            name: marginFormName.trim(),
            price: parsedOutward,
            compare_at_price: marginFormComparePrice !== '' ? Number(marginFormComparePrice) : null,
            in_stock: parsedStock > 0,
          };
          const retry = await supabase
            .from('products')
            .update(fallbackPayload)
            .eq('id', editingMarginItem.productId)
            .select()
            .single();
          updatedProd = retry.data;
          prodErr = retry.error;
        }

        if (prodErr) throw prodErr;

        if (updatedProd) {
          setProducts((prev) =>
            prev.map((p) => (p.id === editingMarginItem.productId ? (updatedProd as DbProduct) : p))
          );
        }
        notifyStorefrontSync();
      }

      // 2. Batch update linked ledger entries if custom item or sync toggle enabled
      if (
        !needsMigration &&
        matchingLedgerIds.length > 0 &&
        (!editingMarginItem.productId || marginSyncLedgerPrices)
      ) {
        const ledgerUpdatePayload: Record<string, unknown> = {
          item_name: marginFormName.trim(),
          item_sku: marginFormSku.trim() || null,
          inward_unit_price: parsedInward,
          outward_unit_price: parsedOutward,
        };

        const { data: updatedLedger, error: ledgerErr } = await supabase
          .from('business_ledger')
          .update(ledgerUpdatePayload)
          .in('id', matchingLedgerIds)
          .select();

        if (ledgerErr) throw ledgerErr;

        if (Array.isArray(updatedLedger)) {
          const mapById = new Map(updatedLedger.map((r) => [r.id, r as DbBusinessLedgerEntry]));
          setLedgerEntries((prev) => prev.map((row) => mapById.get(row.id) || row));
        }
      }

      notifySuccess('Pricing Updated', `"${marginFormName.trim()}" Inward & Outward pricing saved.`);
      setEditingMarginItem(null);
    } catch (err: unknown) {
      notifyError('Update Failed', err instanceof Error ? err.message : 'Could not update pricing.');
    } finally {
      setIsSavingMargin(false);
    }
  };

  // Delete an item or its ledger entries from Inward vs Outward Price tab
  const handleMarginDeleteRequest = async (item: ProductMarginSummary) => {
    // Custom item without catalog product: delete its ledger entries directly in 1 batch query
    if (!item.productId) {
      if (item.ledgerEntryIds.length === 0) return;
      const ok = await confirm({
        title: 'Delete Item Margin & Entries?',
        message: `Remove "${item.name}" and its ${item.ledgerEntryIds.length} ledger ${
          item.ledgerEntryIds.length === 1 ? 'entry' : 'entries'
        }?`,
        confirmText: 'Yes, Delete',
        variant: 'danger',
      });
      if (!ok) return;

      try {
        const { error } = await supabase
          .from('business_ledger')
          .delete()
          .in('id', item.ledgerEntryIds);
        if (error) throw error;

        const deletedSet = new Set(item.ledgerEntryIds);
        setLedgerEntries((prev) => prev.filter((r) => !deletedSet.has(r.id)));
        notifyInfo('Item Deleted', `"${item.name}" removed from ledger.`);
      } catch (err: unknown) {
        notifyError('Delete Failed', err instanceof Error ? err.message : 'Could not delete item.');
      }
      return;
    }

    // Catalog product with linked ledger entries: let user pick scope cleanly
    if (item.ledgerEntryIds.length > 0) {
      setDeletingMarginItem(item);
      return;
    }

    // Catalog product with 0 ledger entries: confirm deleting catalog product
    const ok = await confirm({
      title: 'Delete Catalog Product?',
      message: `Permanently delete "${item.name}" from the storefront catalog? Past customer orders will remain safe.`,
      confirmText: 'Yes, Delete Product',
      variant: 'danger',
    });
    if (!ok) return;

    await executeMarginDelete(item, 'product_only');
  };

  const executeMarginDelete = async (
    item: ProductMarginSummary,
    mode: 'ledger_only' | 'product_only' | 'both'
  ) => {
    try {
      if ((mode === 'ledger_only' || mode === 'both') && item.ledgerEntryIds.length > 0) {
        const { error: ledErr } = await supabase
          .from('business_ledger')
          .delete()
          .in('id', item.ledgerEntryIds);
        if (ledErr) throw ledErr;

        const deletedSet = new Set(item.ledgerEntryIds);
        const deletedRows = ledgerEntries.filter((r) => deletedSet.has(r.id));
        setLedgerEntries((prev) => prev.filter((r) => !deletedSet.has(r.id)));

        if (mode === 'ledger_only' && item.productId) {
          let netReverse = 0;
          deletedRows.forEach((row) => {
            if (row.stock_synced) {
              netReverse +=
                row.entry_type === 'inward' || row.entry_type === 'return_in'
                  ? -row.quantity
                  : row.quantity;
            }
          });
          if (netReverse !== 0) {
            applyLocalProductStockDelta(item.productId, netReverse);
          }
        }
      }

      if ((mode === 'product_only' || mode === 'both') && item.productId) {
        const { error: prodErr } = await supabase
          .from('products')
          .delete()
          .eq('id', item.productId);
        if (prodErr) throw prodErr;

        setProducts((prev) => prev.filter((p) => p.id !== item.productId));
        if (mode === 'product_only') {
          setLedgerEntries((prev) =>
            prev.map((r) => (r.product_id === item.productId ? { ...r, product_id: null } : r))
          );
        }
        notifyStorefrontSync();
      }

      setDeletingMarginItem(null);
      if (editingMarginItem?.key === item.key) setEditingMarginItem(null);
      notifyInfo(
        'Deleted Successfully',
        mode === 'ledger_only'
          ? `Cleared ledger entries for "${item.name}".`
          : `"${item.name}" removed cleanly.`
      );
    } catch (err: unknown) {
      notifyError('Delete Failed', err instanceof Error ? err.message : 'Delete operation failed.');
    }
  };

  const copyMigrationSql = () => {
    const sql = `-- Run supabase/migrations/20261208_business_ledger_hub.sql in Supabase SQL Editor`;
    navigator.clipboard?.writeText(sql);
    notifyInfo(
      'Migration File Path Copied',
      'Run supabase/migrations/20261208_business_ledger_hub.sql in your Supabase SQL Editor.'
    );
  };

  const k = computed.kpis;

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-line pb-5">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl font-black text-ink">
              Stock, Sales &amp; Margin Hub
            </h1>
            <span className="rounded-full bg-accent/15 border border-accent/30 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-accent">
              COMPLETE BUSINESS LEDGER
            </span>
          </div>
          <p className="text-xs text-muted mt-1">
            Unified Inward &amp; Outward Stock, Online vs Offline Sales, Inward vs Outward Pricing, Buyer Directory &amp; Custom Labels.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Period Switcher (100% Client-Side, Zero API Calls) */}
          <div className="inline-flex items-center rounded-2xl border border-line bg-surface p-1 shadow-xs">
            {(
              [
                { id: '7d', label: '7D' },
                { id: '30d', label: '30D' },
                { id: '6m', label: '6M' },
                { id: 'all', label: 'All' },
              ] as { id: AnalyticsRange; label: string }[]
            ).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRange(r.id)}
                className={`rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                  range === r.id
                    ? 'bg-accent text-white shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={loadHubData}
            disabled={isLoading}
            className="flex items-center gap-1.5 rounded-2xl border border-line bg-surface px-3.5 py-2 text-xs font-bold text-ink hover:border-accent transition disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>

          <button
            type="button"
            onClick={() => exportBusinessHubCsv(filteredRows)}
            className="flex items-center gap-1.5 rounded-2xl border border-line bg-surface px-3.5 py-2 text-xs font-bold text-ink hover:border-accent transition"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateModal('offline_sale')}
            className="flex items-center gap-1.5 rounded-2xl bg-accent px-4 py-2 text-xs font-bold text-white shadow-glow hover:bg-accent-hover transition"
          >
            <Plus className="h-4 w-4" />
            <span>Add Entry</span>
          </button>
        </div>
      </div>

      {/* Optional First-Time SQL Migration Banner (graceful fallback) */}
      {needsMigration && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-3xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-ink">
                One-time SQL Migration Pending for Custom Ledger (`business_ledger`)
              </p>
              <p className="text-muted mt-0.5">
                Live Online Sales &amp; Catalog metrics are already active below. Run{' '}
                <code className="rounded bg-cloud px-1.5 py-0.5 font-mono text-[11px] text-ink">
                  supabase/migrations/20261208_business_ledger_hub.sql
                </code>{' '}
                in Supabase SQL Editor to enable saving Inward Stock, Offline Sales, Parties, and Custom Labels.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={copyMigrationSql}
            className="shrink-0 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-white hover:opacity-90 transition"
          >
            Copy Path
          </button>
        </div>
      )}

      {/* Sub-Navigation Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
        {[
          { id: 'analytics' as HubSubTab, label: 'Graphs & Overview', icon: TrendingUp },
          {
            id: 'ledger' as HubSubTab,
            label: `All Stock & Sales (${computed.unifiedRows.length})`,
            icon: Store,
          },
          {
            id: 'margins' as HubSubTab,
            label: `Inward vs Outward Price (${computed.productFlows.length})`,
            icon: IndianRupee,
          },
          {
            id: 'parties' as HubSubTab,
            label: `Whom I Sold To (${computed.partyDirectory.length})`,
            icon: Users,
          },
          {
            id: 'labels' as HubSubTab,
            label: `Custom & No-Name Labels (${allQuickLabels.length})`,
            icon: Tag,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`flex items-center gap-2 whitespace-nowrap rounded-2xl px-4 py-2 text-xs font-bold transition ${
                active
                  ? 'bg-accent text-white shadow-glow'
                  : 'border border-line bg-surface text-muted hover:border-accent hover:text-ink'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Top KPI Cards Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: Combined Online + Offline Sales */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-3xl border border-accent/30 bg-gradient-to-br from-amber-500/15 via-surface to-surface p-5 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
              Total Sales (Online + Offline)
            </span>
            <div className="rounded-2xl bg-accent/15 p-2 text-accent">
              <IndianRupee className="h-4 w-4" />
            </div>
          </div>
          <h3 className="mt-2 font-display text-2xl font-black text-ink">
            ₹{Math.round(k.combinedRevenue).toLocaleString('en-IN')}
          </h3>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/60 pt-2.5 text-[10.5px]">
            <span className="flex items-center gap-1 font-bold text-[#FF6A00]">
              <Globe className="h-3 w-3" />
              Online: ₹{Math.round(k.onlineRevenue).toLocaleString('en-IN')} ({k.onlineCount})
            </span>
            <span className="flex items-center gap-1 font-bold text-blue-500">
              <Store className="h-3 w-3" />
              Offline: ₹{Math.round(k.offlineRevenue).toLocaleString('en-IN')} ({k.offlineCount})
            </span>
          </div>
        </motion.div>

        {/* Card 2: Inward vs Outward Price & Profit */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="rounded-3xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/15 via-surface to-surface p-5 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
              Outward vs Inward Margin
            </span>
            <div className="rounded-2xl bg-emerald-500/15 p-2 text-emerald-500">
              <TrendingUp className="h-4 w-4" />
            </div>
          </div>
          <h3
            className={`mt-2 font-display text-2xl font-black ${
              k.netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
            }`}
          >
            {k.netProfit >= 0 ? '+' : ''}₹{Math.round(k.netProfit).toLocaleString('en-IN')}
          </h3>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/60 pt-2.5 text-[10.5px]">
            <span className="font-bold text-muted">
              Margin: <strong className="text-ink">{k.profitMarginPercent.toFixed(1)}%</strong>
            </span>
            <span className="font-bold text-purple-500">
              Inward Spent: ₹{Math.round(k.inwardTotalCost).toLocaleString('en-IN')}
            </span>
          </div>
        </motion.div>

        {/* Card 3: Inward & Outward Units Flow */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="rounded-3xl border border-purple-500/30 bg-gradient-to-br from-purple-500/15 via-surface to-surface p-5 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
              Inward / Outward Stock
            </span>
            <div className="rounded-2xl bg-purple-500/15 p-2 text-purple-500">
              <Package className="h-4 w-4" />
            </div>
          </div>
          <h3 className="mt-2 font-display text-2xl font-black text-ink">
            {k.warehouseUnits.toLocaleString('en-IN')} Units On Hand
          </h3>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/60 pt-2.5 text-[10.5px]">
            <span className="flex items-center gap-1 font-bold text-purple-500">
              <ArrowDownLeft className="h-3 w-3" /> Inward: +{k.inwardUnits}
            </span>
            <span className="flex items-center gap-1 font-bold text-[#FF6A00]">
              <ArrowUpRight className="h-3 w-3" /> Outward: -{k.outwardUnits}
            </span>
          </div>
        </motion.div>

        {/* Card 4: Buyers ("Whom I Sold To") & Receivables */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
          className="rounded-3xl border border-blue-500/30 bg-gradient-to-br from-blue-500/15 via-surface to-surface p-5 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
              Buyers &amp; Pending Due
            </span>
            <div className="rounded-2xl bg-blue-500/15 p-2 text-blue-500">
              <Users className="h-4 w-4" />
            </div>
          </div>
          <h3 className="mt-2 font-display text-2xl font-black text-ink">
            {k.uniqueBuyers} Active Buyers
          </h3>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/60 pt-2.5 text-[10.5px]">
            <span className="font-bold text-muted">
              Stock Est: ₹{Math.round(k.warehouseStockCostValue).toLocaleString('en-IN')}
            </span>
            <span className="font-bold text-amber-500">
              Pending Due: ₹{Math.round(k.pendingReceivables).toLocaleString('en-IN')}
            </span>
          </div>
        </motion.div>
      </div>

      {/* Quick Action Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            type: 'inward' as LedgerEntryType,
            title: '+ Log Inward Stock',
            sub: 'Supplier purchase / restock',
            icon: ArrowDownLeft,
            cls: 'border-purple-500/30 hover:border-purple-500 bg-purple-500/5 text-purple-600 dark:text-purple-400',
          },
          {
            type: 'offline_sale' as LedgerEntryType,
            title: '+ Log Offline Sale',
            sub: 'Counter, shop, B2B or WhatsApp',
            icon: Store,
            cls: 'border-blue-500/30 hover:border-blue-500 bg-blue-500/5 text-blue-600 dark:text-blue-400',
          },
          {
            type: 'outward' as LedgerEntryType,
            title: '+ Log Outward Stock',
            sub: 'Dispatch, demo, or write-off',
            icon: ArrowUpRight,
            cls: 'border-amber-500/30 hover:border-amber-500 bg-amber-500/5 text-amber-600 dark:text-amber-400',
          },
          {
            type: 'return_in' as LedgerEntryType,
            title: '+ Return Inward',
            sub: 'Restock returned hardware',
            icon: RotateCcw,
            cls: 'border-teal-500/30 hover:border-teal-500 bg-teal-500/5 text-teal-600 dark:text-teal-400',
          },
        ].map((btn) => {
          const Icon = btn.icon;
          return (
            <button
              key={btn.type}
              type="button"
              onClick={() => openCreateModal(btn.type)}
              className={`flex items-center gap-3 rounded-2xl border p-3.5 text-left transition shadow-xs cursor-pointer ${btn.cls}`}
            >
              <div className="rounded-xl bg-surface p-2 shadow-xs shrink-0">
                <Icon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-black text-ink truncate">{btn.title}</p>
                <p className="text-[10px] text-muted truncate">{btn.sub}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: ANIMATED GRAPHS & VISUAL ANALYTICS                                */}
      {/* ========================================================================= */}
      {subTab === 'analytics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8">
              <SalesAndProfitChart series={computed.timeSeries} />
            </div>
            <div className="lg:col-span-4">
              <ChannelSplitDonut
                segments={computed.channelSegments}
                totalRevenue={k.combinedRevenue}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6">
              <InwardOutwardStockChart items={computed.productFlows} />
            </div>
            <div className="lg:col-span-6">
              <TopPartiesChart
                parties={computed.partyDirectory.filter((p) => p.txCount > 0)}
                onSelectParty={(name) => {
                  const found = computed.partyDirectory.find((p) => p.name === name);
                  if (found) setInspectParty(found);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SEARCH BAR FOR LEDGER / MARGINS / PARTIES                                */}
      {/* ========================================================================= */}
      {(subTab === 'ledger' || subTab === 'margins' || subTab === 'parties') && (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-96">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                subTab === 'parties'
                  ? 'Search buyer, shop, supplier name or phone...'
                  : subTab === 'margins'
                  ? 'Search product name or SKU...'
                  : 'Search item, buyer, phone, ref, or ANY custom label/detail...'
              }
              className="h-10 w-full rounded-2xl border border-line bg-surface pl-10 pr-4 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>

          {subTab === 'ledger' && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'inward', label: 'Inward' },
                  { id: 'offline_sale', label: 'Offline Sales' },
                  { id: 'online_sale', label: 'Online Sales' },
                  { id: 'outward', label: 'Outward' },
                  { id: 'return_in', label: 'Returns' },
                  { id: 'pending', label: 'Pending Due' },
                ] as { id: LedgerFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLedgerFilter(f.id)}
                  className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                    ledgerFilter === f.id
                      ? 'bg-accent text-white shadow-xs'
                      : 'border border-line bg-surface text-muted hover:text-ink'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {subTab === 'parties' && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              {(
                [
                  { id: 'all', label: 'All Parties' },
                  { id: 'buyer', label: 'Buyers (Whom I Sold To)' },
                  { id: 'supplier', label: 'Suppliers (Inward)' },
                  { id: 'credit', label: 'With Pending Due' },
                ] as { id: PartyFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setPartyFilter(f.id)}
                  className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                    partyFilter === f.id
                      ? 'bg-accent text-white shadow-xs'
                      : 'border border-line bg-surface text-muted hover:text-ink'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {subTab === 'margins' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All Items' },
                  { id: 'catalog', label: 'Catalog Products' },
                  { id: 'custom', label: 'Custom Items' },
                  { id: 'missing_cost', label: 'No Inward Cost' },
                ] as { id: MarginFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMarginFilter(f.id)}
                  className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                    marginFilter === f.id
                      ? 'bg-accent text-white shadow-xs'
                      : 'border border-line bg-surface text-muted hover:text-ink'
                  }`}
                >
                  {f.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => openCreateModal('inward')}
                className="inline-flex items-center gap-1 rounded-xl bg-accent/15 border border-accent/30 px-3 py-1.5 text-[11px] font-bold text-accent hover:bg-accent hover:text-white transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Price / Stock Entry</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: MASTER STOCK & SALES LEDGER                                       */}
      {/* ========================================================================= */}
      {subTab === 'ledger' && (
        <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-cloud/50 text-[11px] font-bold uppercase tracking-wider text-muted">
                  <th className="py-3.5 px-4">Date &amp; Channel</th>
                  <th className="py-3.5 px-4">Item &amp; Qty</th>
                  <th className="py-3.5 px-4">Inward vs Outward Price</th>
                  <th className="py-3.5 px-4">Buyer / Party (&quot;Whom&quot;)</th>
                  <th className="py-3.5 px-4">Custom Labels</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-xs">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-14 text-center text-muted">
                      <Package className="mx-auto h-8 w-8 mb-2 opacity-60" />
                      <p className="font-bold text-ink">No matching ledger records found.</p>
                      <p className="text-[11px] mt-1">
                        Click &quot;+ Add Entry&quot; above to log inward stock, offline sales, outward dispatches, or custom notes.
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const meta = ENTRY_TYPE_META[row.entryType];
                    return (
                      <tr
                        key={row.id}
                        onClick={() => setInspectRow(row)}
                        className="hover:bg-cloud/30 transition cursor-pointer"
                      >
                        <td className="py-3.5 px-4 align-top">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9.5px] font-black tracking-wider ${meta.badgeClass}`}
                          >
                            {meta.short}
                          </span>
                          <p className="font-mono text-[10.5px] text-muted mt-1.5">
                            {new Date(row.date).toLocaleDateString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              year: '2-digit',
                            })}
                          </p>
                          <p className="text-[10px] text-muted truncate max-w-[140px]">
                            {row.salesChannel}
                          </p>
                        </td>

                        <td className="py-3.5 px-4 align-top">
                          <p className="font-bold text-ink max-w-[230px] line-clamp-2">{row.itemName}</p>
                          <div className="flex items-center gap-1.5 mt-1">
                            <span
                              className={`font-mono text-[10.5px] font-black px-1.5 py-0.5 rounded ${
                                meta.sign === '+'
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : 'bg-rose-500/15 text-rose-500'
                              }`}
                            >
                              {meta.sign}
                              {row.quantity} units
                            </span>
                            {row.itemSku && (
                              <span className="font-mono text-[9.5px] text-muted bg-cloud px-1.5 py-0.5 rounded">
                                {row.itemSku}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 align-top font-mono">
                          <div className="space-y-0.5">
                            <p className="text-[11px] text-purple-500">
                              In: ₹{Math.round(row.inwardUnitPrice)}/u (₹{Math.round(row.totalInwardCost).toLocaleString('en-IN')})
                            </p>
                            {row.outwardUnitPrice > 0 && (
                              <p className="text-[11px] font-bold text-ink">
                                Out: ₹{Math.round(row.outwardUnitPrice)}/u (₹{Math.round(row.totalOutwardValue).toLocaleString('en-IN')})
                              </p>
                            )}
                            {row.entryType !== 'inward' && row.entryType !== 'return_in' && (
                              <p
                                className={`text-[10.5px] font-black ${
                                  row.netProfit >= 0 ? 'text-emerald-500' : 'text-rose-500'
                                }`}
                              >
                                Net: {row.netProfit >= 0 ? '+' : ''}₹{Math.round(row.netProfit).toLocaleString('en-IN')}
                              </p>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 align-top">
                          <p className="font-bold text-ink">{row.partyName}</p>
                          <p className="text-[10px] text-muted">
                            {row.partyType}
                            {row.partyPhone ? ` • ${row.partyPhone}` : ''}
                          </p>
                          <div className="flex items-center gap-1 mt-1">
                            <span className="rounded bg-cloud px-1.5 py-0.5 text-[9.5px] font-bold text-ink">
                              {row.paymentMode}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold ${
                                row.paymentStatus === 'Paid'
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : row.paymentStatus === 'Pending' || row.paymentStatus === 'Partial'
                                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                  : 'bg-cloud text-muted'
                              }`}
                            >
                              {row.paymentStatus}
                            </span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 align-top">
                          {row.customFields.length > 0 ? (
                            <div className="flex flex-wrap gap-1 max-w-[220px]">
                              {row.customFields.slice(0, 3).map((cf, i) => (
                                <span
                                  key={cf.id || i}
                                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-cloud/70 px-2 py-0.5 text-[10px]"
                                >
                                  <span className="font-bold text-accent">
                                    {cf.label.trim() || `Detail #${i + 1}`}:
                                  </span>
                                  <span className="text-ink truncate max-w-[110px]">{cf.value}</span>
                                </span>
                              ))}
                              {row.customFields.length > 3 && (
                                <span className="text-[10px] font-bold text-muted">
                                  +{row.customFields.length - 3} more
                                </span>
                              )}
                            </div>
                          ) : row.notes ? (
                            <p className="text-[10.5px] text-muted truncate max-w-[180px]">
                              {row.notes}
                            </p>
                          ) : (
                            <span className="text-[10px] text-muted/60">—</span>
                          )}
                        </td>

                        <td
                          className="py-3.5 px-4 align-top text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setInspectRow(row)}
                              title="Inspect Details"
                              className="rounded-xl p-1.5 text-muted hover:bg-cloud hover:text-ink transition"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {row.rawLedger && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDuplicateEntry(row.rawLedger!)}
                                  title="Duplicate Entry"
                                  className="rounded-xl p-1.5 text-muted hover:bg-cloud hover:text-accent transition"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(row.rawLedger!)}
                                  title="Edit Entry"
                                  className="rounded-xl p-1.5 text-muted hover:bg-cloud hover:text-blue-500 transition"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteEntry(row.rawLedger!)}
                                  title="Delete Entry"
                                  className="rounded-xl p-1.5 text-muted hover:bg-rose-500/10 hover:text-rose-500 transition"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: INWARD VS OUTWARD PRICE & PRODUCT MARGIN MATRIX                   */}
      {/* ========================================================================= */}
      {subTab === 'margins' && (
        <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-cloud/50 text-[11px] font-bold uppercase tracking-wider text-muted">
                  <th className="py-3.5 px-4">Product / Item</th>
                  <th className="py-3.5 px-4 text-center">Current Stock</th>
                  <th className="py-3.5 px-4 text-center">Inward (+)</th>
                  <th className="py-3.5 px-4 text-center">Outward (-)</th>
                  <th className="py-3.5 px-4">Inward vs Outward Price</th>
                  <th className="py-3.5 px-4">Total Sales &amp; Net Profit</th>
                  <th className="py-3.5 px-4 text-right">Entry / Edit / Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-xs">
                {filteredProductFlows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-muted">
                      <Package className="mx-auto h-8 w-8 mb-2 opacity-60" />
                      <p className="font-bold text-ink">No matching items in Inward vs Outward Price.</p>
                    </td>
                  </tr>
                ) : filteredProductFlows.map((item) => {
                  const catalogProd = item.productId
                    ? products.find((p) => p.id === item.productId)
                    : undefined;
                  const customPrefill = !catalogProd
                    ? {
                        name: item.name,
                        sku: item.sku || null,
                        inwardPrice: item.avgInwardPrice,
                        outwardPrice: item.avgOutwardPrice,
                      }
                    : undefined;

                  return (
                    <tr key={item.key} className="hover:bg-cloud/30 transition">
                      <td className="py-3.5 px-4">
                        <p className="font-bold text-ink">{item.name}</p>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          {item.sku && (
                            <span className="font-mono text-[10px] text-accent font-bold">
                              {item.sku}
                            </span>
                          )}
                          {item.ledgerEntryCount > 0 && (
                            <span className="rounded bg-cloud px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-muted">
                              {item.ledgerEntryCount} {item.ledgerEntryCount === 1 ? 'entry' : 'entries'}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-center font-mono">
                        {item.currentStock !== null ? (
                          <span
                            className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                              item.currentStock <= 0
                                ? 'bg-rose-500/15 text-rose-500'
                                : item.currentStock <= 10
                                ? 'bg-amber-500/15 text-amber-500'
                                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {item.currentStock} u
                          </span>
                        ) : (
                          <span className="text-[10px] text-muted">Custom</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center font-mono font-bold text-purple-500">
                        +{item.inwardQty}
                      </td>

                      <td className="py-3.5 px-4 text-center font-mono">
                        <span className="font-bold text-ink">-{item.outwardQty}</span>
                        <div className="flex items-center justify-center gap-1 mt-0.5 text-[9.5px]">
                          <span className="text-[#FF6A00]">On:{item.onlineQty}</span>
                          <span className="text-muted">•</span>
                          <span className="text-blue-500">Off:{item.offlineQty}</span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono">
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span className="text-purple-500">
                            In: ₹{Math.round(item.avgInwardPrice)}
                          </span>
                          <span className="text-muted">/</span>
                          <span className="font-bold text-ink">
                            Out: ₹{Math.round(item.avgOutwardPrice)}
                          </span>
                        </div>
                        <span
                          className={`inline-block mt-1 rounded-md px-1.5 py-0.5 text-[10px] font-black ${
                            item.unitSpread >= 0
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'bg-rose-500/15 text-rose-500'
                          }`}
                        >
                          {item.unitSpread >= 0 ? '+' : ''}₹{Math.round(item.unitSpread)}/unit (
                          {item.marginPercent.toFixed(1)}%)
                        </span>
                      </td>

                      <td className="py-3.5 px-4 font-mono">
                        <p className="font-bold text-ink">
                          Sales: ₹{Math.round(item.totalSalesValue).toLocaleString('en-IN')}
                        </p>
                        <p
                          className={`text-[10.5px] font-black ${
                            item.estimatedProfit >= 0 ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          Profit: {item.estimatedProfit >= 0 ? '+' : ''}
                          ₹{Math.round(item.estimatedProfit).toLocaleString('en-IN')}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() =>
                              openCreateModal('inward', {
                                product: catalogProd,
                                customItem: customPrefill,
                              })
                            }
                            title="Add Inward Stock Entry"
                            className="rounded-xl border border-purple-500/30 bg-purple-500/10 px-2.5 py-1 text-[10.5px] font-bold text-purple-600 dark:text-purple-400 hover:bg-purple-500 hover:text-white transition"
                          >
                            + Inward
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openCreateModal('offline_sale', {
                                product: catalogProd,
                                customItem: customPrefill,
                              })
                            }
                            title="Add Sale / Outward Entry"
                            className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-2.5 py-1 text-[10.5px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-500 hover:text-white transition"
                          >
                            + Entry
                          </button>
                          <button
                            type="button"
                            onClick={() => openMarginEditModal(item)}
                            title="Edit Inward/Outward Price & Entries"
                            className="rounded-xl border border-line bg-surface p-1.5 text-muted hover:border-accent hover:text-accent transition"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMarginDeleteRequest(item)}
                            title="Delete Item or Ledger Entries"
                            className="rounded-xl border border-line bg-surface p-1.5 text-muted hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-500 transition"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: "WHOM I SOLD TO" (UNIFIED BUYERS & SUPPLIERS DIRECTORY)           */}
      {/* ========================================================================= */}
      {subTab === 'parties' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredParties.length === 0 ? (
            <div className="col-span-full rounded-3xl border border-line bg-surface p-12 text-center text-muted">
              <Users className="mx-auto h-8 w-8 mb-2 opacity-60" />
              <p className="font-bold text-ink text-xs">No buyers or suppliers matched.</p>
            </div>
          ) : (
            filteredParties.map((party) => (
              <div
                key={party.key}
                onClick={() => setInspectParty(party)}
                className="rounded-3xl border border-line bg-surface p-5 shadow-sm hover:border-accent/50 transition cursor-pointer flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-sm text-ink truncate">{party.name}</h4>
                      <span className="rounded-full bg-cloud px-2 py-0.5 text-[9.5px] font-bold text-muted">
                        {party.partyType}
                      </span>
                    </div>
                    {party.phone && (
                      <p className="mt-1 flex items-center gap-1 font-mono text-[11px] text-muted">
                        <Phone className="h-3 w-3 text-accent" />
                        <span>{party.phone}</span>
                      </p>
                    )}
                    {party.location && (
                      <p className="mt-0.5 flex items-center gap-1 text-[10.5px] text-muted truncate">
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate">{party.location}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {party.onlineValue > 0 && (
                      <span className="rounded-md bg-[#FF6A00]/15 px-2 py-0.5 text-[9.5px] font-bold text-[#FF6A00]">
                        Online
                      </span>
                    )}
                    {party.offlineValue > 0 && (
                      <span className="rounded-md bg-blue-500/15 px-2 py-0.5 text-[9.5px] font-bold text-blue-500">
                        Offline
                      </span>
                    )}
                    {party.inwardSpend > 0 && (
                      <span className="rounded-md bg-purple-500/15 px-2 py-0.5 text-[9.5px] font-bold text-purple-500">
                        Supplier
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-2xl border border-line/60 bg-cloud/30 p-3 text-center">
                  <div>
                    <p className="text-[9.5px] font-bold uppercase text-muted">Sales Value</p>
                    <p className="font-mono text-xs font-black text-ink mt-0.5">
                      ₹{Math.round(party.totalValue).toLocaleString('en-IN')}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9.5px] font-bold uppercase text-muted">Units</p>
                    <p className="font-mono text-xs font-black text-ink mt-0.5">
                      {party.unitsCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9.5px] font-bold uppercase text-muted">Pending Due</p>
                    <p
                      className={`font-mono text-xs font-black mt-0.5 ${
                        party.pendingCredit > 0 ? 'text-amber-500' : 'text-emerald-500'
                      }`}
                    >
                      ₹{Math.round(party.pendingCredit).toLocaleString('en-IN')}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[10.5px] text-muted border-t border-line/50 pt-2.5">
                  <span>
                    {party.txCount} sales • Profit: +₹{Math.round(party.netProfitEarned).toLocaleString('en-IN')}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openCreateModal('offline_sale', {
                        partyName: party.name,
                        partyType: party.partyType,
                        partyPhone: party.phone,
                        partyLocation: party.location || undefined,
                      });
                    }}
                    className="font-bold text-accent hover:underline"
                  >
                    + New Sale
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 5: CUSTOM & NO-NAME LABELS MANAGER                                   */}
      {/* ========================================================================= */}
      {subTab === 'labels' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-3xl border border-line bg-surface p-6 shadow-sm space-y-4">
            <div>
              <h3 className="font-display text-base font-black text-ink flex items-center gap-2">
                <BookmarkPlus className="h-4 w-4 text-accent" />
                <span>Reusable Label Templates</span>
              </h3>
              <p className="text-xs text-muted mt-1">
                Create custom label names once so they appear as 1-click buttons whenever you log stock or sales. You can also always add blank / no-name fields on any entry.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = newTemplateLabel.trim();
                if (!clean) return;
                if (!savedLabels.some((l) => l.toLowerCase() === clean.toLowerCase())) {
                  setSavedLabels((prev) => [...prev, clean]);
                }
                setNewTemplateLabel('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={newTemplateLabel}
                onChange={(e) => setNewTemplateLabel(e.target.value)}
                placeholder="e.g. Broker Name, Transport, Batch ID..."
                className="h-10 flex-1 rounded-xl border border-line bg-cloud/30 px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                className="h-10 rounded-xl bg-accent px-4 text-xs font-bold text-white hover:bg-accent-hover transition"
              >
                Save Label
              </button>
            </form>

            <div className="flex flex-wrap gap-2 pt-2">
              {savedLabels.map((lbl) => (
                <span
                  key={lbl}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-cloud/50 px-3 py-1.5 text-xs font-bold text-ink"
                >
                  <Tag className="h-3 w-3 text-accent" />
                  <span>{lbl}</span>
                  <button
                    type="button"
                    onClick={() => setSavedLabels((prev) => prev.filter((item) => item !== lbl))}
                    className="ml-1 text-muted hover:text-rose-500"
                    title="Remove template"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 rounded-3xl border border-line bg-surface p-6 shadow-sm space-y-4">
            <div>
              <h3 className="font-display text-base font-black text-ink">
                All Active &amp; Unnamed Labels Found in Ledger
              </h3>
              <p className="text-xs text-muted mt-1">
                Unnamed / &quot;noName&quot; details can be named anytime using the Rename button below.
              </p>
            </div>

            {computed.discoveredLabels.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted border border-dashed border-line rounded-2xl">
                No custom labels added to entries yet. Click &quot;+ Add Entry&quot; and use &quot;Add Custom / Unnamed Label&quot;.
              </div>
            ) : (
              <div className="space-y-2.5">
                {computed.discoveredLabels.map((item) => (
                  <div
                    key={item.label}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-cloud/25 p-3.5 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-ink">{item.label}</span>
                        {item.isUnnamed && (
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-bold text-amber-500">
                            No-Name Label
                          </span>
                        )}
                        <span className="font-mono text-[10px] text-muted">
                          Used {item.count}×
                        </span>
                      </div>
                      {item.sampleValues.length > 0 && (
                        <p className="text-[10.5px] text-muted mt-1">
                          Samples: {item.sampleValues.join(' • ')}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setRenamingLabel({
                          oldLabel: item.label,
                          newLabel: item.isUnnamed ? '' : item.label,
                          isUnnamed: item.isUnnamed,
                        })
                      }
                      className="rounded-xl border border-line bg-surface px-3 py-1.5 text-[11px] font-bold text-accent hover:border-accent transition"
                    >
                      {item.isUnnamed ? 'Name This Label' : 'Rename'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* ADD / EDIT UNIFIED ENTRY MODAL (WITH CUSTOM & NO-NAME LABEL BUILDER)      */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="relative w-full max-w-3xl rounded-3xl border border-line bg-surface p-6 shadow-2xl my-8 max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-line pb-4 mb-5">
                <div>
                  <h2 className="font-display text-lg font-black text-ink">
                    {editingEntry ? 'Edit Ledger Entry' : 'Record Stock, Sale or Custom Entry'}
                  </h2>
                  <p className="text-xs text-muted mt-0.5">
                    Track Inward/Outward units, Inward vs Outward pricing, Buyer details, and unlimited Custom / No-Name labels.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-full p-1.5 text-muted hover:text-ink"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSaveEntry} className="space-y-5">
                {/* 1. Entry Type Switcher */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted mb-2">
                    Entry Category *
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { id: 'inward', label: 'Inward Stock (+)', icon: ArrowDownLeft },
                        { id: 'offline_sale', label: 'Offline Sale (-)', icon: Store },
                        { id: 'outward', label: 'Outward Stock (-)', icon: ArrowUpRight },
                        { id: 'return_in', label: 'Return In (+)', icon: RotateCcw },
                      ] as { id: LedgerEntryType; label: string; icon: React.ComponentType<{ className?: string }> }[]
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = formType === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setFormType(opt.id);
                            if (opt.id === 'inward') {
                              setFormPartyType('Supplier / Vendor');
                              setFormSalesChannel('Purchase Order');
                            } else if (opt.id === 'offline_sale') {
                              setFormPartyType('Retail Customer');
                              setFormSalesChannel('Offline Counter');
                            } else if (opt.id === 'outward') {
                              setFormSalesChannel('Warehouse Dispatch');
                            } else {
                              setFormSalesChannel('Customer Return');
                            }
                          }}
                          className={`flex items-center justify-center gap-1.5 rounded-2xl border px-3 py-2.5 text-xs font-bold transition ${
                            active
                              ? 'border-accent bg-accent text-white shadow-sm'
                              : 'border-line bg-cloud/30 text-muted hover:text-ink'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Product / Item Picker */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 rounded-2xl border border-line bg-cloud/20 p-4">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5">
                      Link Catalog Product (Optional)
                    </label>
                    <select
                      value={formProductId}
                      onChange={(e) => handleProductSelect(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="">-- Custom / Unlisted Item --</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (Stock: {typeof p.stock_quantity === 'number' ? p.stock_quantity : 0})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5">
                      Item / Product Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={formItemName}
                      onChange={(e) => setFormItemName(e.target.value)}
                      placeholder="e.g. UB 20W Adapter or Custom Item"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5">
                      SKU / Tag
                    </label>
                    <input
                      type="text"
                      value={formItemSku}
                      onChange={(e) => setFormItemSku(e.target.value)}
                      placeholder="PRD0001"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </div>

                  {formProductId && (
                    <label className="sm:col-span-12 flex items-center gap-2 text-[11px] font-bold text-ink pt-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formStockSynced}
                        onChange={(e) => setFormStockSynced(e.target.checked)}
                        className="h-4 w-4 rounded text-accent"
                      />
                      <span>
                        Auto-update live product stock ({formType === 'inward' || formType === 'return_in' ? `+${modalQty}` : `-${modalQty}`} units)
                        {formType === 'inward' ? ' and update catalog inward cost price' : ''}
                      </span>
                    </label>
                  )}
                </div>

                {/* 3. Quantity & Inward Price vs Outward Price Calculator */}
                <div className="rounded-2xl border border-line bg-cloud/20 p-4 space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5">
                        Quantity (Units) *
                      </label>
                      <input
                        type="number"
                        required
                        min={1}
                        step="1"
                        value={formQuantity}
                        onChange={(e) =>
                          setFormQuantity(e.target.value === '' ? '' : Math.max(1, parseInt(e.target.value, 10)))
                        }
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-bold text-ink focus:border-accent focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-purple-500 mb-1.5">
                        Inward Price (₹ Cost/u)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={formInwardPrice}
                        onChange={(e) =>
                          setFormInwardPrice(e.target.value === '' ? '' : Number(e.target.value))
                        }
                        placeholder="0"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-bold text-ink focus:border-accent focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-blue-500 mb-1.5">
                        Outward Price (₹ Sell/u)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={formOutwardPrice}
                        onChange={(e) =>
                          setFormOutwardPrice(e.target.value === '' ? '' : Number(e.target.value))
                        }
                        placeholder="0"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-bold text-ink focus:border-accent focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5">
                        Extra Charges (₹)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={formExtraCharges}
                        onChange={(e) =>
                          setFormExtraCharges(e.target.value === '' ? '' : Number(e.target.value))
                        }
                        placeholder="0"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Live Price Spread Summary */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-xs font-mono">
                    <span className="text-purple-500 font-bold">
                      Total Inward: ₹{Math.round(modalTotalIn).toLocaleString('en-IN')}
                    </span>
                    <span className="text-ink font-bold">
                      Total Outward: ₹{Math.round(modalTotalOut).toLocaleString('en-IN')}
                    </span>
                    <span className="text-muted">
                      Spread: {modalUnitSpread >= 0 ? '+' : ''}₹{Math.round(modalUnitSpread)}/u
                    </span>
                    <span
                      className={`font-black ${
                        modalNetProfit >= 0 ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      Net Profit: {modalNetProfit >= 0 ? '+' : ''}
                      ₹{Math.round(modalNetProfit).toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>

                {/* 4. Party Details ("Whom I Sale Like" / Supplier) & Payment */}
                <div className="rounded-2xl border border-line bg-cloud/20 p-4 space-y-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                    Party / Customer / Supplier Details (&quot;Whom I Sold To / Bought From&quot;)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[10.5px] font-bold text-muted mb-1">
                        Party / Buyer Name
                      </label>
                      <input
                        type="text"
                        list="ub-party-suggestions"
                        value={formPartyName}
                        onChange={(e) => setFormPartyName(e.target.value)}
                        placeholder="e.g. Rakesh Mobiles / Rahul"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink focus:border-accent focus:outline-none"
                      />
                      <datalist id="ub-party-suggestions">
                        {knownPartyNames.map((n) => (
                          <option key={n} value={n} />
                        ))}
                      </datalist>
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-bold text-muted mb-1">
                        Party Type
                      </label>
                      <input
                        type="text"
                        list="ub-party-types"
                        value={formPartyType}
                        onChange={(e) => setFormPartyType(e.target.value)}
                        placeholder="Retail / Shop / Wholesaler"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      />
                      <datalist id="ub-party-types">
                        <option value="Retail Customer" />
                        <option value="Shop / Retailer" />
                        <option value="Wholesaler / Distributor" />
                        <option value="Corporate / B2B" />
                        <option value="WhatsApp / Direct" />
                        <option value="Supplier / Vendor" />
                      </datalist>
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-bold text-muted mb-1">
                        Phone / Contact
                      </label>
                      <input
                        type="text"
                        value={formPartyPhone}
                        onChange={(e) => setFormPartyPhone(e.target.value)}
                        placeholder="9876543210"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-bold text-muted mb-1">
                        City / Location
                      </label>
                      <input
                        type="text"
                        value={formPartyLocation}
                        onChange={(e) => setFormPartyLocation(e.target.value)}
                        placeholder="Hyderabad / Shop Counter"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
                    <div>
                      <label className="block text-[10.5px] font-bold text-muted mb-1">Channel</label>
                      <input
                        type="text"
                        list="ub-channels"
                        value={formSalesChannel}
                        onChange={(e) => setFormSalesChannel(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      />
                      <datalist id="ub-channels">
                        <option value="Offline Counter" />
                        <option value="WhatsApp / DM" />
                        <option value="Wholesale / B2B" />
                        <option value="Purchase Order" />
                        <option value="Warehouse Dispatch" />
                      </datalist>
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-bold text-muted mb-1">
                        Payment Mode
                      </label>
                      <select
                        value={formPaymentMode}
                        onChange={(e) => setFormPaymentMode(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-bold text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="Cash">Cash</option>
                        <option value="UPI">UPI</option>
                        <option value="Bank Transfer">Bank Transfer</option>
                        <option value="Card">Card</option>
                        <option value="Credit / Udhaar">Credit / Udhaar</option>
                        <option value="N/A">N/A</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-bold text-muted mb-1">
                        Payment Status
                      </label>
                      <select
                        value={formPaymentStatus}
                        onChange={(e) => setFormPaymentStatus(e.target.value as LedgerPaymentStatus)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-bold text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="Paid">Paid</option>
                        <option value="Pending">Pending Due</option>
                        <option value="Partial">Partial</option>
                        <option value="N/A">N/A</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-bold text-muted mb-1">
                        Bill / Ref No.
                      </label>
                      <input
                        type="text"
                        value={formReferenceNo}
                        onChange={(e) => setFormReferenceNo(e.target.value)}
                        placeholder="INV-102"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-bold text-muted mb-1">
                        Date &amp; Time
                      </label>
                      <input
                        type="datetime-local"
                        value={formEntryDate}
                        onChange={(e) => setFormEntryDate(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-2.5 text-[11px] text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* 5. Custom & No-Name Labels Builder */}
                <div className="rounded-2xl border border-accent/30 bg-accent/[0.03] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-black text-ink flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-accent" />
                        <span>Custom Labels &amp; Extra Details (Optional / No-Name Allowed)</span>
                      </h4>
                      <p className="text-[10.5px] text-muted mt-0.5">
                        Add anything extra — type any label name OR leave the label blank to save an unnamed detail and name it later.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => addCustomFieldRow('')}
                      className="inline-flex items-center gap-1 rounded-xl bg-accent/15 border border-accent/30 px-3 py-1.5 text-xs font-bold text-accent hover:bg-accent hover:text-white transition"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add No-Name / Custom Field</span>
                    </button>
                  </div>

                  {/* Quick Clickable Label Chips */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase text-muted mr-1">Quick Add:</span>
                    {allQuickLabels.map((lbl) => (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => addCustomFieldRow(lbl)}
                        className="rounded-lg border border-line bg-surface px-2 py-1 text-[10.5px] font-bold text-ink hover:border-accent hover:text-accent transition"
                      >
                        + {lbl}
                      </button>
                    ))}
                  </div>

                  {formCustomFields.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {formCustomFields.map((cf, idx) => (
                        <div key={cf.id} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <input
                            type="text"
                            value={cf.label}
                            onChange={(e) => updateCustomFieldRow(cf.id, 'label', e.target.value)}
                            placeholder={`Label name (leave blank for Detail #${idx + 1})`}
                            className="h-9 sm:w-2/5 rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                          />
                          <input
                            type="text"
                            value={cf.value}
                            onChange={(e) => updateCustomFieldRow(cf.id, 'value', e.target.value)}
                            placeholder="Value / detail / note..."
                            className="h-9 flex-1 rounded-xl border border-line bg-surface px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => removeCustomFieldRow(cf.id)}
                            className="h-9 rounded-xl px-2.5 text-muted hover:bg-rose-500/10 hover:text-rose-500 transition self-end sm:self-auto"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div>
                    <label className="block text-[10.5px] font-bold text-muted mb-1">
                      General Remarks / Notes
                    </label>
                    <input
                      type="text"
                      value={formNotes}
                      onChange={(e) => setFormNotes(e.target.value)}
                      placeholder="Any extra context or billing remark..."
                      className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>

                {/* Modal Actions */}
                <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="rounded-2xl border border-line px-5 py-2.5 text-xs font-bold text-ink hover:bg-cloud transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="rounded-2xl bg-accent px-6 py-2.5 text-xs font-bold text-white shadow-glow hover:bg-accent-hover transition disabled:opacity-50"
                  >
                    {isSaving
                      ? 'Saving...'
                      : editingEntry
                      ? 'Save Changes'
                      : 'Save to Ledger'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* ROW DETAIL INSPECTOR MODAL                                               */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {inspectRow && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="relative w-full max-w-lg rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
                <div>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-black tracking-wider ${
                      ENTRY_TYPE_META[inspectRow.entryType].badgeClass
                    }`}
                  >
                    {ENTRY_TYPE_META[inspectRow.entryType].label}
                  </span>
                  <h3 className="font-display text-lg font-black text-ink mt-1.5">
                    {inspectRow.itemName}
                  </h3>
                  <p className="text-[11px] text-muted flex items-center gap-1 mt-0.5">
                    <Calendar className="h-3 w-3" />
                    <span>{new Date(inspectRow.date).toLocaleString('en-IN')}</span>
                    {inspectRow.referenceNo && <span>• Ref: {inspectRow.referenceNo}</span>}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectRow(null)}
                  className="rounded-full p-1 text-muted hover:text-ink"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-line bg-cloud/30 p-3.5 text-xs">
                <div>
                  <p className="text-[10px] font-bold uppercase text-muted">Quantity</p>
                  <p className="font-mono font-black text-ink mt-0.5">{inspectRow.quantity} units</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-muted">Channel</p>
                  <p className="font-bold text-ink mt-0.5">{inspectRow.salesChannel}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-purple-500">Inward Price</p>
                  <p className="font-mono font-bold text-ink mt-0.5">
                    ₹{Math.round(inspectRow.inwardUnitPrice)}/u (₹{Math.round(inspectRow.totalInwardCost).toLocaleString('en-IN')})
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-blue-500">Outward Price</p>
                  <p className="font-mono font-bold text-ink mt-0.5">
                    ₹{Math.round(inspectRow.outwardUnitPrice)}/u (₹{Math.round(inspectRow.totalOutwardValue).toLocaleString('en-IN')})
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-cloud/20 p-3.5 text-xs space-y-1">
                <p className="text-[10px] font-bold uppercase text-muted">Party / Buyer Details</p>
                <p className="font-bold text-ink">
                  {inspectRow.partyName} ({inspectRow.partyType})
                </p>
                {inspectRow.partyPhone && (
                  <p className="font-mono text-muted">Phone: {inspectRow.partyPhone}</p>
                )}
                {inspectRow.partyLocation && (
                  <p className="text-muted">Address: {inspectRow.partyLocation}</p>
                )}
                <p className="text-muted">
                  Payment: <strong className="text-ink">{inspectRow.paymentMode}</strong> •{' '}
                  <strong className="text-ink">{inspectRow.paymentStatus}</strong>
                </p>
              </div>

              {inspectRow.customFields.length > 0 && (
                <div className="rounded-2xl border border-accent/25 bg-accent/[0.03] p-3.5 space-y-2">
                  <p className="text-[10px] font-bold uppercase text-accent">
                    Custom &amp; Unnamed Labels
                  </p>
                  <div className="space-y-1.5">
                    {inspectRow.customFields.map((cf, idx) => (
                      <div
                        key={cf.id || idx}
                        className="flex items-center justify-between gap-2 rounded-xl bg-surface border border-line px-3 py-1.5 text-xs"
                      >
                        <span className="font-bold text-muted">
                          {cf.label.trim() || `Unnamed Detail #${idx + 1}`}
                        </span>
                        <span className="font-bold text-ink">{cf.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {inspectRow.notes && (
                <div className="text-xs text-muted bg-cloud/30 rounded-xl p-3">
                  <strong className="text-ink">Notes:</strong> {inspectRow.notes}
                </div>
              )}

              {inspectRow.rawLedger && (
                <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      const entry = inspectRow.rawLedger!;
                      setInspectRow(null);
                      openEditModal(entry);
                    }}
                    className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink hover:border-accent transition"
                  >
                    Edit Entry
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteEntry(inspectRow.rawLedger!)}
                    className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2 text-xs font-bold text-rose-500 hover:bg-rose-500 hover:text-white transition"
                  >
                    Delete
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* PARTY ("WHOM I SOLD TO") DETAIL MODAL                                    */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {inspectParty && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="relative w-full max-w-2xl rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
                <div>
                  <h3 className="font-display text-lg font-black text-ink">
                    {inspectParty.name}
                  </h3>
                  <p className="text-xs text-muted mt-0.5">
                    {inspectParty.partyType}
                    {inspectParty.phone ? ` • ${inspectParty.phone}` : ''}
                    {inspectParty.location ? ` • ${inspectParty.location}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectParty(null)}
                  className="rounded-full p-1 text-muted hover:text-ink"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-2xl border border-line bg-cloud/30 p-3.5 text-center">
                <div>
                  <p className="text-[10px] font-bold uppercase text-muted">Total Sales</p>
                  <p className="font-mono text-sm font-black text-ink">
                    ₹{Math.round(inspectParty.totalValue).toLocaleString('en-IN')}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-muted">Units</p>
                  <p className="font-mono text-sm font-black text-ink">{inspectParty.unitsCount}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-muted">Profit Earned</p>
                  <p className="font-mono text-sm font-black text-emerald-500">
                    +₹{Math.round(inspectParty.netProfitEarned).toLocaleString('en-IN')}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-muted">Pending Credit</p>
                  <p className="font-mono text-sm font-black text-amber-500">
                    ₹{Math.round(inspectParty.pendingCredit).toLocaleString('en-IN')}
                  </p>
                </div>
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {computed.unifiedRows
                  .filter(
                    (r) =>
                      (inspectParty.phone &&
                        r.partyPhone?.replace(/\D/g, '').slice(-10) ===
                          inspectParty.phone.replace(/\D/g, '').slice(-10)) ||
                      r.partyName.toLowerCase() === inspectParty.name.toLowerCase()
                  )
                  .map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-cloud/20 p-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[9px] font-black ${
                              ENTRY_TYPE_META[r.entryType].badgeClass
                            }`}
                          >
                            {ENTRY_TYPE_META[r.entryType].short}
                          </span>
                          <span className="font-bold text-ink truncate">{r.itemName}</span>
                        </div>
                        <p className="text-[10px] text-muted mt-1">
                          {new Date(r.date).toLocaleDateString('en-IN')} • {r.quantity} units • {r.salesChannel}
                        </p>
                      </div>
                      <div className="text-right font-mono shrink-0">
                        <p className="font-bold text-ink">
                          ₹{Math.round(r.totalOutwardValue || r.totalInwardCost).toLocaleString('en-IN')}
                        </p>
                        <p className="text-[10px] text-muted">{r.paymentStatus}</p>
                      </div>
                    </div>
                  ))}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => {
                    const p = inspectParty;
                    setInspectParty(null);
                    openCreateModal('offline_sale', {
                      partyName: p.name,
                      partyType: p.partyType,
                      partyPhone: p.phone,
                      partyLocation: p.location || undefined,
                    });
                  }}
                  className="rounded-2xl bg-accent px-5 py-2 text-xs font-bold text-white shadow-glow hover:bg-accent-hover transition"
                >
                  + Record Sale to {inspectParty.name}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* RENAME CUSTOM / UNNAMED LABEL MODAL                                      */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {renamingLabel && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-black text-ink flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-accent" />
                  <span>Name / Rename Custom Label</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setRenamingLabel(null)}
                  className="text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs text-muted">
                Update <strong className="text-ink">{renamingLabel.oldLabel}</strong> across all matching ledger entries:
              </p>
              <input
                type="text"
                autoFocus
                value={renamingLabel.newLabel}
                onChange={(e) =>
                  setRenamingLabel((prev) => (prev ? { ...prev, newLabel: e.target.value } : null))
                }
                placeholder="Enter new label name (e.g. Transport Partner)"
                className="h-10 w-full rounded-xl border border-line bg-cloud/30 px-3 text-xs font-bold text-ink focus:border-accent focus:outline-none"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRenamingLabel(null)}
                  className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleGlobalLabelRename}
                  className="rounded-xl bg-accent px-5 py-2 text-xs font-bold text-white shadow-glow"
                >
                  Apply Rename
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* EDIT INWARD VS OUTWARD PRICE & ITEM ENTRIES MODAL                        */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {editingMarginItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="relative w-full max-w-2xl rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-5 my-8 max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 border border-accent/30 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-accent">
                    {editingMarginItem.productId ? 'Catalog Product' : 'Custom Item'}
                  </span>
                  <h3 className="font-display text-lg font-black text-ink mt-1">
                    Edit Inward vs Outward Price
                  </h3>
                  <p className="text-xs text-muted">
                    Update unit cost/sell prices, stock, or edit/delete individual ledger entries below.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingMarginItem(null)}
                  className="rounded-full p-1 text-muted hover:text-ink"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSaveMarginEdit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[10.5px] font-bold uppercase text-muted mb-1">
                      Item / Product Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={marginFormName}
                      onChange={(e) => setMarginFormName(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-cloud/30 px-3 text-xs font-bold text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-bold uppercase text-muted mb-1">
                      SKU / Tag
                    </label>
                    <input
                      type="text"
                      value={marginFormSku}
                      onChange={(e) => setMarginFormSku(e.target.value)}
                      placeholder="PRD0001"
                      className="h-10 w-full rounded-xl border border-line bg-cloud/30 px-3 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[10.5px] font-bold uppercase text-purple-500 mb-1">
                      Inward Cost (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={marginFormInwardPrice}
                      onChange={(e) =>
                        setMarginFormInwardPrice(e.target.value === '' ? '' : Number(e.target.value))
                      }
                      placeholder="0"
                      className="h-10 w-full rounded-xl border border-line bg-cloud/30 px-3 font-mono text-xs font-bold text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-bold uppercase text-blue-500 mb-1">
                      Outward Sell (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={marginFormOutwardPrice}
                      onChange={(e) =>
                        setMarginFormOutwardPrice(e.target.value === '' ? '' : Number(e.target.value))
                      }
                      placeholder="0"
                      className="h-10 w-full rounded-xl border border-line bg-cloud/30 px-3 font-mono text-xs font-bold text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                  {editingMarginItem.productId && (
                    <>
                      <div>
                        <label className="block text-[10.5px] font-bold uppercase text-muted mb-1">
                          MRP (₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={marginFormComparePrice}
                          onChange={(e) =>
                            setMarginFormComparePrice(e.target.value === '' ? '' : Number(e.target.value))
                          }
                          placeholder="Optional"
                          className="h-10 w-full rounded-xl border border-line bg-cloud/30 px-3 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-bold uppercase text-muted mb-1">
                          Stock (Units)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="1"
                          value={marginFormStockQty}
                          onChange={(e) =>
                            setMarginFormStockQty(
                              e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10))
                            )
                          }
                          className="h-10 w-full rounded-xl border border-line bg-cloud/30 px-3 font-mono text-xs font-bold text-ink focus:border-accent focus:outline-none"
                        />
                      </div>
                    </>
                  )}
                </div>

                {/* Live Margin Preview Strip */}
                {(() => {
                  const inP = Number(marginFormInwardPrice) || 0;
                  const outP = Number(marginFormOutwardPrice) || 0;
                  const diff = outP - inP;
                  const pct = outP > 0 && inP > 0 ? (diff / outP) * 100 : 0;
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-cloud/35 px-4 py-2.5 text-xs font-mono">
                      <span className="text-purple-500 font-bold">Inward: ₹{inP}</span>
                      <span className="text-ink font-bold">Outward: ₹{outP}</span>
                      <span className={`font-black ${diff >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        Spread: {diff >= 0 ? '+' : ''}₹{Math.round(diff)}/unit ({pct.toFixed(1)}%)
                      </span>
                    </div>
                  );
                })()}

                {editingMarginItem.productId && editingMarginItem.ledgerEntryIds.length > 0 && (
                  <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={marginSyncLedgerPrices}
                      onChange={(e) => setMarginSyncLedgerPrices(e.target.checked)}
                      className="h-4 w-4 rounded text-accent"
                    />
                    <span>
                      Also update Inward/Outward prices on {editingMarginItem.ledgerEntryIds.length} existing ledger{' '}
                      {editingMarginItem.ledgerEntryIds.length === 1 ? 'entry' : 'entries'}
                    </span>
                  </label>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line">
                  <button
                    type="button"
                    onClick={() => handleMarginDeleteRequest(editingMarginItem)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-bold text-rose-500 hover:bg-rose-500 hover:text-white transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete</span>
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingMarginItem(null)}
                      className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingMargin}
                      className="rounded-xl bg-accent px-5 py-2 text-xs font-bold text-white shadow-glow disabled:opacity-50"
                    >
                      {isSavingMargin ? 'Saving...' : 'Save Prices'}
                    </button>
                  </div>
                </div>
              </form>

              {/* Individual Ledger Entries List for this Item */}
              <div className="border-t border-line pt-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-black uppercase tracking-wider text-muted">
                    Ledger Entries for This Item ({editingMarginItem.ledgerEntryIds.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      const targetProd = editingMarginItem.productId
                        ? products.find((p) => p.id === editingMarginItem.productId)
                        : undefined;
                      const customPrefill = !targetProd
                        ? {
                            name: marginFormName || editingMarginItem.name,
                            sku: marginFormSku || editingMarginItem.sku || null,
                            inwardPrice: Number(marginFormInwardPrice) || editingMarginItem.avgInwardPrice,
                            outwardPrice: Number(marginFormOutwardPrice) || editingMarginItem.avgOutwardPrice,
                          }
                        : undefined;
                      setEditingMarginItem(null);
                      openCreateModal('offline_sale', { product: targetProd, customItem: customPrefill });
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-accent/15 px-2.5 py-1 text-[11px] font-bold text-accent hover:bg-accent hover:text-white transition"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add Entry</span>
                  </button>
                </div>

                {(() => {
                  const idSet = new Set(editingMarginItem.ledgerEntryIds);
                  const itemLedgerRows = ledgerEntries.filter((r) => idSet.has(r.id));
                  if (itemLedgerRows.length === 0) {
                    return (
                      <p className="rounded-2xl border border-dashed border-line py-6 text-center text-xs text-muted">
                        No manual Inward/Outward entries logged for this item yet.
                      </p>
                    );
                  }
                  return (
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {itemLedgerRows.map((entry) => {
                        const meta = ENTRY_TYPE_META[entry.entry_type];
                        return (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-cloud/20 px-3.5 py-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className={`rounded-full border px-2 py-0.5 text-[9px] font-black ${meta.badgeClass}`}>
                                  {meta.short}
                                </span>
                                <span className="font-mono font-bold text-ink">
                                  {meta.sign}{entry.quantity}u
                                </span>
                                <span className="font-mono text-[10.5px] text-purple-500">
                                  In: ₹{entry.inward_unit_price}
                                </span>
                                <span className="font-mono text-[10.5px] text-blue-500">
                                  Out: ₹{entry.outward_unit_price}
                                </span>
                              </div>
                              <p className="text-[10px] text-muted mt-0.5 truncate">
                                {new Date(entry.entry_date || entry.created_at).toLocaleDateString('en-IN')}
                                {entry.party_name ? ` • ${entry.party_name}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMarginItem(null);
                                  openEditModal(entry);
                                }}
                                title="Edit Entry"
                                className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-blue-500 transition"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteEntry(entry)}
                                title="Delete Entry"
                                className="rounded-lg p-1.5 text-muted hover:bg-rose-500/10 hover:text-rose-500 transition"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* DELETE CATALOG PRODUCT / LEDGER CHOICE MODAL                             */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {deletingMarginItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-black text-ink">
                    Delete &quot;{deletingMarginItem.name}&quot;
                  </h3>
                  <p className="text-xs text-muted mt-1">
                    This catalog product also has {deletingMarginItem.ledgerEntryIds.length} ledger{' '}
                    {deletingMarginItem.ledgerEntryIds.length === 1 ? 'entry' : 'entries'}. Choose what to remove:
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeletingMarginItem(null)}
                  className="text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => executeMarginDelete(deletingMarginItem, 'ledger_only')}
                  className="w-full rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-left text-xs font-bold text-ink hover:border-amber-500 transition"
                >
                  <span className="block text-amber-600 dark:text-amber-400">
                    Clear Ledger Entries Only ({deletingMarginItem.ledgerEntryIds.length})
                  </span>
                  <span className="text-[10.5px] font-normal text-muted">
                    Reverts inward/outward stock movements and keeps the product live in storefront.
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => executeMarginDelete(deletingMarginItem, 'product_only')}
                  className="w-full rounded-2xl border border-line bg-cloud/30 px-4 py-3 text-left text-xs font-bold text-ink hover:border-rose-500/40 transition"
                >
                  <span className="block">Delete Product from Storefront Only</span>
                  <span className="text-[10.5px] font-normal text-muted">
                    Removes the product from catalog while preserving past ledger history.
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => executeMarginDelete(deletingMarginItem, 'both')}
                  className="w-full rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-left text-xs font-bold text-rose-500 hover:bg-rose-500 hover:text-white transition"
                >
                  <span className="block">Delete Product &amp; All Ledger Entries</span>
                  <span className="text-[10.5px] font-normal opacity-80">
                    Permanently removes both the storefront product and its margin ledger entries.
                  </span>
                </button>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setDeletingMarginItem(null)}
                  className="rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
