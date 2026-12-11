import type {
  DbBusinessLedgerEntry,
  DbProduct,
  LedgerCustomField,
  OrderWithItems,
} from '../types/database';
import type {
  ChannelSegment,
  PartySummaryPoint,
  ProductFlowPoint,
  TimeBucketPoint,
} from '../components/BusinessCharts';

export type AnalyticsRange = '7d' | '30d' | '6m' | 'all';

export interface UnifiedActivityRow {
  id: string;
  source: 'ledger' | 'online_order';
  entryType: 'inward' | 'outward' | 'offline_sale' | 'return_in' | 'online_sale';
  date: string;
  itemName: string;
  itemSku?: string | null;
  productId?: string | null;
  quantity: number;
  inwardUnitPrice: number;
  outwardUnitPrice: number;
  totalInwardCost: number;
  totalOutwardValue: number;
  extraCharges: number;
  netProfit: number;
  partyName: string;
  partyType: string;
  partyPhone?: string | null;
  partyLocation?: string | null;
  salesChannel: string;
  paymentMode: string;
  paymentStatus: string;
  referenceNo?: string | null;
  customFields: LedgerCustomField[];
  notes?: string | null;
  rawLedger?: DbBusinessLedgerEntry;
  rawOrder?: OrderWithItems;
}

export interface ProductMarginSummary extends ProductFlowPoint {
  productId?: string | null;
  totalSalesValue: number;
  totalInwardValue: number;
  estimatedProfit: number;
  marginPercent: number;
  onlineQty: number;
  offlineQty: number;
  ledgerEntryCount: number;
  ledgerEntryIds: string[];
}

export interface PartyDirectoryItem extends PartySummaryPoint {
  location?: string | null;
  lastDate: string;
  inwardCount: number;
  inwardSpend: number;
  netProfitEarned: number;
  roleKind: 'buyer' | 'supplier' | 'both';
}

export interface BusinessHubComputed {
  kpis: {
    combinedRevenue: number;
    onlineRevenue: number;
    offlineRevenue: number;
    onlineCount: number;
    offlineCount: number;
    inwardTotalCost: number;
    inwardUnits: number;
    outwardUnits: number;
    outwardValuation: number;
    netProfit: number;
    profitMarginPercent: number;
    warehouseUnits: number;
    warehouseStockCostValue: number;
    uniqueBuyers: number;
    pendingReceivables: number;
  };
  timeSeries: TimeBucketPoint[];
  channelSegments: ChannelSegment[];
  productFlows: ProductMarginSummary[];
  partyDirectory: PartyDirectoryItem[];
  unifiedRows: UnifiedActivityRow[];
  discoveredLabels: { label: string; count: number; isUnnamed: boolean; sampleValues: string[] }[];
}

export const getRangeCutoff = (range: AnalyticsRange): number => {
  const now = Date.now();
  if (range === '7d') return now - 7 * 24 * 60 * 60 * 1000;
  if (range === '30d') return now - 30 * 24 * 60 * 60 * 1000;
  if (range === '6m') return now - 180 * 24 * 60 * 60 * 1000;
  return 0;
};

/**
 * Matches an order item to its catalog product for unit cost lookup.
 */
function findProductForOrderItem(
  productId: string | null,
  productName: string,
  productById: Map<string, DbProduct>,
  productByName: Map<string, DbProduct>
): DbProduct | undefined {
  if (productId && productById.has(productId)) {
    return productById.get(productId);
  }
  const cleanName = productName.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
  return productByName.get(cleanName);
}

/**
 * Computes all KPIs, chart datasets, stock flow, margins, and buyer directory
 * completely in-memory with zero extra API calls.
 */
export function computeBusinessHubData(
  products: DbProduct[],
  ledgerEntries: DbBusinessLedgerEntry[],
  onlineOrders: OrderWithItems[],
  range: AnalyticsRange
): BusinessHubComputed {
  const cutoff = getRangeCutoff(range);

  // Build product lookup + latest inward cost map
  const productById = new Map<string, DbProduct>();
  const productByName = new Map<string, DbProduct>();
  const latestInwardCostByProductId = new Map<string, number>();

  for (const p of products) {
    productById.set(p.id, p);
    productByName.set(p.name.trim().toLowerCase(), p);
    if (typeof p.cost_price === 'number' && p.cost_price > 0) {
      latestInwardCostByProductId.set(p.id, Number(p.cost_price));
    }
  }

  for (const entry of ledgerEntries) {
    if (
      entry.entry_type === 'inward' &&
      entry.product_id &&
      entry.inward_unit_price > 0 &&
      !latestInwardCostByProductId.has(entry.product_id)
    ) {
      latestInwardCostByProductId.set(entry.product_id, Number(entry.inward_unit_price));
    }
  }

  const getProductKnownCost = (p?: DbProduct): number => {
    if (!p) return 0;
    if (typeof p.cost_price === 'number' && p.cost_price > 0) return Number(p.cost_price);
    return latestInwardCostByProductId.get(p.id) || 0;
  };

  // Filter by selected period
  const filteredLedger = ledgerEntries.filter(
    (e) => new Date(e.entry_date || e.created_at).getTime() >= cutoff
  );
  const filteredOrders = onlineOrders.filter(
    (o) => o.status !== 'Cancelled' && new Date(o.created_at).getTime() >= cutoff
  );

  let onlineRevenue = 0;
  let onlinePaidRevenue = 0;
  let onlineCodRevenue = 0;
  let onlineProfit = 0;
  let onlineUnits = 0;

  let offlineRevenue = 0;
  let offlinePaidRevenue = 0;
  let offlineCreditRevenue = 0;
  let offlineProfit = 0;
  let offlineUnits = 0;

  let inwardTotalCost = 0;
  let inwardUnits = 0;
  let outwardUnits = 0;
  let outwardValuation = 0;
  let pendingReceivables = 0;

  const unifiedRows: UnifiedActivityRow[] = [];

  // Product Flow Aggregator
  const productFlowMap = new Map<string, ProductMarginSummary & {
    _inCostSum: number;
    _inCostQty: number;
    _outPriceSum: number;
    _outPriceQty: number;
    _intendedOutSum: number;
    _intendedOutQty: number;
  }>();

  const ensureFlowBucket = (key: string, name: string, sku?: string | null, prod?: DbProduct) => {
    if (!productFlowMap.has(key)) {
      const baseCost = getProductKnownCost(prod);
      const baseStock =
        prod && typeof prod.stock_quantity === 'number'
          ? prod.stock_quantity
          : prod
          ? 0
          : null;

      productFlowMap.set(key, {
        key,
        productId: prod?.id || null,
        name,
        sku: sku || prod?.sku || undefined,
        inwardQty: 0,
        outwardQty: 0,
        onlineQty: 0,
        offlineQty: 0,
        avgInwardPrice: baseCost,
        avgOutwardPrice: prod ? Number(prod.price) : 0,
        unitSpread: prod && baseCost > 0 ? Number(prod.price) - baseCost : 0,
        currentStock: baseStock,
        totalSalesValue: 0,
        totalInwardValue: 0,
        estimatedProfit: 0,
        marginPercent: 0,
        ledgerEntryCount: 0,
        ledgerEntryIds: [],
        _inCostSum: 0,
        _inCostQty: 0,
        _outPriceSum: 0,
        _outPriceQty: 0,
        _intendedOutSum: 0,
        _intendedOutQty: 0,
      });
    }
    return productFlowMap.get(key)!;
  };

  // Seed product buckets for active catalog items so margins sheet always shows catalog
  for (const p of products) {
    ensureFlowBucket(p.id, p.name, p.sku, p);
  }

  // Party Aggregator ("Whom I Sold To" & Suppliers)
  const partyMap = new Map<string, PartyDirectoryItem>();
  const ensureParty = (
    rawName: string | null | undefined,
    phone: string | null | undefined,
    partyType: string,
    location?: string | null
  ): PartyDirectoryItem => {
    const displayName = (rawName || '').trim() || (phone ? `Customer (${phone})` : 'Walk-in Buyer');
    const cleanPhone = (phone || '').replace(/\D/g, '').slice(-10);
    const key = cleanPhone.length >= 10 ? `ph:${cleanPhone}` : `nm:${displayName.toLowerCase()}`;

    if (!partyMap.has(key)) {
      partyMap.set(key, {
        key,
        name: displayName,
        partyType: partyType || 'Retail Customer',
        phone: phone || undefined,
        location: location || undefined,
        totalValue: 0,
        unitsCount: 0,
        txCount: 0,
        onlineValue: 0,
        offlineValue: 0,
        pendingCredit: 0,
        lastDate: '',
        inwardCount: 0,
        inwardSpend: 0,
        netProfitEarned: 0,
        roleKind: 'buyer',
      });
    }
    const existing = partyMap.get(key)!;
    if (!existing.phone && phone) existing.phone = phone;
    if (!existing.location && location) existing.location = location;
    return existing;
  };

  // Time Bucket Helper
  const timeBucketMap = new Map<string, TimeBucketPoint & { _sortTs: number }>();
  const getTimeBucket = (isoDate: string) => {
    const dt = new Date(isoDate);
    const validDt = Number.isNaN(dt.getTime()) ? new Date() : dt;

    let key = '';
    let label = '';
    let sortTs = 0;

    if (range === '7d' || range === '30d') {
      const d = new Date(validDt.getFullYear(), validDt.getMonth(), validDt.getDate());
      key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      label = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      sortTs = d.getTime();
    } else {
      const d = new Date(validDt.getFullYear(), validDt.getMonth(), 1);
      key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      label = d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
      sortTs = d.getTime();
    }

    if (!timeBucketMap.has(key)) {
      timeBucketMap.set(key, {
        label,
        online: 0,
        offline: 0,
        inwardCost: 0,
        netProfit: 0,
        unitsIn: 0,
        unitsOut: 0,
        count: 0,
        _sortTs: sortTs,
      });
    }
    return timeBucketMap.get(key)!;
  };

  // 1. Process Online Website Orders
  for (const ord of filteredOrders) {
    const ordTotal = Number(ord.total_amount) || 0;
    const isOnlinePaid = ord.payment_method === 'ONLINE' || ord.payment_status === 'Paid';
    onlineRevenue += ordTotal;
    if (isOnlinePaid) onlinePaidRevenue += ordTotal;
    else onlineCodRevenue += ordTotal;

    const items = ord.order_items || [];
    let orderCostTotal = 0;
    let orderQtyTotal = 0;
    const itemTitles: string[] = [];

    for (const item of items) {
      const qty = Number(item.quantity) || 1;
      const unitSell = Number(item.unit_price) || 0;
      const matchedProd = findProductForOrderItem(
        item.product_id,
        item.product_name,
        productById,
        productByName
      );
      const unitCost = getProductKnownCost(matchedProd);

      orderQtyTotal += qty;
      orderCostTotal += unitCost * qty;
      itemTitles.push(qty > 1 ? `${item.product_name} ×${qty}` : item.product_name);

      const flowKey = matchedProd?.id || `name:${item.product_name.trim().toLowerCase()}`;
      const flow = ensureFlowBucket(
        flowKey,
        matchedProd?.name || item.product_name,
        matchedProd?.sku,
        matchedProd
      );
      flow.outwardQty += qty;
      flow.onlineQty += qty;
      flow.totalSalesValue += unitSell * qty;
      if (unitCost > 0) {
        flow.estimatedProfit += (unitSell - unitCost) * qty;
      }
      flow._outPriceSum += unitSell * qty;
      flow._outPriceQty += qty;
    }

    if (orderQtyTotal === 0) orderQtyTotal = 1;
    const ordProfit = orderCostTotal > 0 ? ordTotal - orderCostTotal : 0;
    onlineProfit += ordProfit;
    onlineUnits += orderQtyTotal;
    outwardUnits += orderQtyTotal;
    outwardValuation += ordTotal;

    if (!isOnlinePaid && ord.status !== 'Delivered') {
      pendingReceivables += ordTotal;
    }

    // Update time series bucket
    const tb = getTimeBucket(ord.created_at);
    tb.online += ordTotal;
    tb.netProfit += ordProfit;
    tb.unitsOut += orderQtyTotal;
    tb.count += 1;

    // Update Party Directory
    const party = ensureParty(
      ord.customer_name,
      ord.customer_phone,
      'Online Store Buyer',
      ord.shipping_address
    );
    party.totalValue += ordTotal;
    party.onlineValue += ordTotal;
    party.unitsCount += orderQtyTotal;
    party.txCount += 1;
    party.netProfitEarned += ordProfit;
    if (!isOnlinePaid && ord.status !== 'Delivered') {
      party.pendingCredit += ordTotal;
    }
    if (!party.lastDate || new Date(ord.created_at) > new Date(party.lastDate)) {
      party.lastDate = ord.created_at;
    }

    unifiedRows.push({
      id: `ord-${ord.id}`,
      source: 'online_order',
      entryType: 'online_sale',
      date: ord.created_at,
      itemName: itemTitles.join(', ') || `Order ${ord.order_number}`,
      itemSku: ord.order_number,
      productId: items[0]?.product_id || null,
      quantity: orderQtyTotal,
      inwardUnitPrice: orderQtyTotal > 0 ? orderCostTotal / orderQtyTotal : 0,
      outwardUnitPrice: orderQtyTotal > 0 ? ordTotal / orderQtyTotal : ordTotal,
      totalInwardCost: orderCostTotal,
      totalOutwardValue: ordTotal,
      extraCharges: Number(ord.shipping_fee) || 0,
      netProfit: ordProfit,
      partyName: ord.customer_name,
      partyType: 'Online Store Buyer',
      partyPhone: ord.customer_phone,
      partyLocation: ord.shipping_address,
      salesChannel: ord.payment_method === 'ONLINE' ? 'Website (Online Paid)' : 'Website (COD)',
      paymentMode: ord.payment_method || 'COD',
      paymentStatus: isOnlinePaid || ord.status === 'Delivered' ? 'Paid' : ord.status,
      referenceNo: ord.order_number,
      customFields: [],
      notes: ord.tracking_note,
      rawOrder: ord,
    });
  }

  // 2. Process Business Ledger Entries (Inward, Offline Sales, Outward, Returns)
  const customLabelStats = new Map<
    string,
    { label: string; count: number; isUnnamed: boolean; sampleValues: Set<string> }
  >();

  for (const entry of filteredLedger) {
    const qty = Number(entry.quantity) || 1;
    const inPrice = Number(entry.inward_unit_price) || 0;
    const outPrice = Number(entry.outward_unit_price) || 0;
    const extra = Number(entry.extra_charges) || 0;
    const totalIn = inPrice * qty;
    const totalOut = outPrice * qty;
    const matchedProd = entry.product_id
      ? productById.get(entry.product_id)
      : productByName.get(entry.item_name.trim().toLowerCase());

    const effectiveInUnit = inPrice > 0 ? inPrice : getProductKnownCost(matchedProd);
    const effectiveTotalIn = effectiveInUnit * qty;

    const tb = getTimeBucket(entry.entry_date || entry.created_at);
    const flowKey =
      entry.product_id || matchedProd?.id || `custom:${entry.item_name.trim().toLowerCase()}`;
    const flow = ensureFlowBucket(flowKey, entry.item_name, entry.item_sku, matchedProd);
    flow.ledgerEntryCount += 1;
    flow.ledgerEntryIds.push(entry.id);

    const customFields: LedgerCustomField[] = Array.isArray(entry.custom_fields)
      ? entry.custom_fields
      : [];

    // Track custom label metadata (including unnamed/noName labels!)
    customFields.forEach((cf, idx) => {
      const rawLbl = (cf.label || '').trim();
      const isUnnamed = rawLbl === '';
      const displayKey = isUnnamed ? `__unnamed_${idx + 1}` : rawLbl.toLowerCase();
      if (!customLabelStats.has(displayKey)) {
        customLabelStats.set(displayKey, {
          label: isUnnamed ? `Unnamed Label #${idx + 1}` : rawLbl,
          count: 0,
          isUnnamed,
          sampleValues: new Set(),
        });
      }
      const stat = customLabelStats.get(displayKey)!;
      stat.count += 1;
      if (cf.value && stat.sampleValues.size < 3) {
        stat.sampleValues.add(cf.value);
      }
    });

    let netProfit = 0;

    if (entry.entry_type === 'inward') {
      const purchaseTotal = totalIn + extra;
      inwardTotalCost += purchaseTotal;
      inwardUnits += qty;
      tb.inwardCost += purchaseTotal;
      tb.unitsIn += qty;
      tb.count += 1;

      flow.inwardQty += qty;
      flow.totalInwardValue += purchaseTotal;
      if (inPrice > 0) {
        flow._inCostSum += inPrice * qty;
        flow._inCostQty += qty;
      }
      if (outPrice > 0) {
        flow._intendedOutSum += outPrice * qty;
        flow._intendedOutQty += qty;
      }

      if (entry.party_name) {
        const supplier = ensureParty(
          entry.party_name,
          entry.party_phone,
          entry.party_type || 'Supplier / Vendor',
          entry.party_location
        );
        supplier.inwardCount += 1;
        supplier.inwardSpend += purchaseTotal;
        supplier.unitsCount += qty;
        supplier.roleKind = supplier.txCount > 0 ? 'both' : 'supplier';
        if (
          !supplier.lastDate ||
          new Date(entry.entry_date || entry.created_at) > new Date(supplier.lastDate)
        ) {
          supplier.lastDate = entry.entry_date || entry.created_at;
        }
      }
    } else if (entry.entry_type === 'return_in') {
      inwardUnits += qty;
      tb.unitsIn += qty;
      tb.count += 1;
      flow.inwardQty += qty;
    } else {
      // 'offline_sale' or 'outward'
      outwardUnits += qty;
      outwardValuation += totalOut;
      tb.unitsOut += qty;
      tb.count += 1;
      flow.outwardQty += qty;
      flow.offlineQty += qty;

      netProfit = totalOut - effectiveTotalIn - extra;

      if (entry.entry_type === 'offline_sale') {
        offlineRevenue += totalOut;
        offlineUnits += qty;
        offlineProfit += netProfit;
        tb.offline += totalOut;
        tb.netProfit += netProfit;

        if (entry.payment_status === 'Pending' || entry.payment_status === 'Partial') {
          offlineCreditRevenue += totalOut;
          pendingReceivables += totalOut;
        } else {
          offlinePaidRevenue += totalOut;
        }

        flow.totalSalesValue += totalOut;
        flow.estimatedProfit += netProfit;
      } else {
        // general outward movement
        if (totalOut > 0) {
          flow.totalSalesValue += totalOut;
          flow.estimatedProfit += netProfit;
          tb.netProfit += netProfit;
        }
      }

      if (outPrice > 0) {
        flow._outPriceSum += outPrice * qty;
        flow._outPriceQty += qty;
      }

      if (entry.party_name || entry.party_phone || entry.entry_type === 'offline_sale') {
        const buyer = ensureParty(
          entry.party_name,
          entry.party_phone,
          entry.party_type || 'Offline Buyer',
          entry.party_location
        );
        buyer.totalValue += totalOut;
        buyer.offlineValue += totalOut;
        buyer.unitsCount += qty;
        buyer.txCount += 1;
        buyer.netProfitEarned += netProfit;
        buyer.roleKind = buyer.inwardCount > 0 ? 'both' : 'buyer';
        if (entry.payment_status === 'Pending' || entry.payment_status === 'Partial') {
          buyer.pendingCredit += totalOut;
        }
        if (
          !buyer.lastDate ||
          new Date(entry.entry_date || entry.created_at) > new Date(buyer.lastDate)
        ) {
          buyer.lastDate = entry.entry_date || entry.created_at;
        }
      }
    }

    unifiedRows.push({
      id: entry.id,
      source: 'ledger',
      entryType: entry.entry_type,
      date: entry.entry_date || entry.created_at,
      itemName: entry.item_name,
      itemSku: entry.item_sku,
      productId: entry.product_id,
      quantity: qty,
      inwardUnitPrice: effectiveInUnit,
      outwardUnitPrice: outPrice,
      totalInwardCost: effectiveTotalIn,
      totalOutwardValue: totalOut,
      extraCharges: extra,
      netProfit,
      partyName: entry.party_name || (entry.entry_type === 'inward' ? 'Self / Stock Purchase' : 'Walk-in Buyer'),
      partyType: entry.party_type || 'Retail Customer',
      partyPhone: entry.party_phone,
      partyLocation: entry.party_location,
      salesChannel: entry.sales_channel || 'Offline Counter',
      paymentMode: entry.payment_mode || 'Cash',
      paymentStatus: entry.payment_status || 'Paid',
      referenceNo: entry.reference_no,
      customFields,
      notes: entry.notes,
      rawLedger: entry,
    });
  }

  // Finalize averages for product flow table & chart
  const productFlows: ProductMarginSummary[] = Array.from(productFlowMap.values())
    .map((item) => {
      const avgInward =
        item._inCostQty > 0
          ? item._inCostSum / item._inCostQty
          : item.avgInwardPrice;
      const avgOutward =
        item._outPriceQty > 0
          ? item._outPriceSum / item._outPriceQty
          : item._intendedOutQty > 0
          ? item._intendedOutSum / item._intendedOutQty
          : item.avgOutwardPrice;
      const spread = avgOutward > 0 && avgInward > 0 ? avgOutward - avgInward : item.unitSpread;
      const marginPercent = avgOutward > 0 && avgInward > 0 ? (spread / avgOutward) * 100 : 0;

      return {
        key: item.key,
        productId: item.productId,
        name: item.name,
        sku: item.sku,
        inwardQty: item.inwardQty,
        outwardQty: item.outwardQty,
        onlineQty: item.onlineQty,
        offlineQty: item.offlineQty,
        avgInwardPrice: avgInward,
        avgOutwardPrice: avgOutward,
        unitSpread: spread,
        currentStock: item.currentStock,
        totalSalesValue: item.totalSalesValue,
        totalInwardValue: item.totalInwardValue,
        estimatedProfit: item.estimatedProfit,
        marginPercent,
        ledgerEntryCount: item.ledgerEntryCount,
        ledgerEntryIds: item.ledgerEntryIds,
      };
    })
    .sort((a, b) => b.outwardQty + b.inwardQty - (a.outwardQty + a.inwardQty) || b.totalSalesValue - a.totalSalesValue);

  // Warehouse Stock Snapshot (real data only; no static fallbacks)
  let warehouseUnits = 0;
  let warehouseStockCostValue = 0;
  for (const p of products) {
    const qty = typeof p.stock_quantity === 'number' ? p.stock_quantity : 0;
    const cost = getProductKnownCost(p);
    warehouseUnits += Math.max(0, qty);
    warehouseStockCostValue += Math.max(0, qty) * cost;
  }

  const combinedRevenue = onlineRevenue + offlineRevenue;
  const totalNetProfit = onlineProfit + offlineProfit;
  const profitMarginPercent = combinedRevenue > 0 ? (totalNetProfit / combinedRevenue) * 100 : 0;

  const timeSeries: TimeBucketPoint[] = Array.from(timeBucketMap.values())
    .sort((a, b) => a._sortTs - b._sortTs)
    .slice(-12)
    .map(({ _sortTs: _omit, ...rest }) => rest);

  const channelSegments: ChannelSegment[] = [
    {
      label: 'Website Online Paid',
      value: onlinePaidRevenue,
      color: '#FF6A00',
      sublabel: 'Razorpay / Prepaid',
    },
    {
      label: 'Website COD',
      value: onlineCodRevenue,
      color: '#F59E0B',
      sublabel: 'Cash on Delivery',
    },
    {
      label: 'Offline Paid Sales',
      value: offlinePaidRevenue,
      color: '#3B82F6',
      sublabel: 'Cash / UPI / B2B',
    },
    {
      label: 'Offline Pending / Credit',
      value: offlineCreditRevenue,
      color: '#8B5CF6',
      sublabel: 'Udhaar / Due',
    },
  ];

  const partyDirectory = Array.from(partyMap.values()).sort(
    (a, b) => b.totalValue + b.inwardSpend - (a.totalValue + a.inwardSpend)
  );

  unifiedRows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const discoveredLabels = Array.from(customLabelStats.values())
    .map((s) => ({
      label: s.label,
      count: s.count,
      isUnnamed: s.isUnnamed,
      sampleValues: Array.from(s.sampleValues),
    }))
    .sort((a, b) => b.count - a.count);

  return {
    kpis: {
      combinedRevenue,
      onlineRevenue,
      offlineRevenue,
      onlineCount: filteredOrders.length,
      offlineCount: filteredLedger.filter((e) => e.entry_type === 'offline_sale').length,
      inwardTotalCost,
      inwardUnits,
      outwardUnits,
      outwardValuation,
      netProfit: totalNetProfit,
      profitMarginPercent,
      warehouseUnits,
      warehouseStockCostValue,
      uniqueBuyers: partyDirectory.filter((p) => p.txCount > 0).length,
      pendingReceivables,
    },
    timeSeries,
    channelSegments,
    productFlows,
    partyDirectory,
    unifiedRows,
    discoveredLabels,
  };
}

export function exportBusinessHubCsv(rows: UnifiedActivityRow[]): void {
  const maxCustom = Math.max(0, ...rows.map((r) => r.customFields.length));
  const baseHeaders = [
    'Date',
    'Channel / Type',
    'Item / Product',
    'SKU / Ref',
    'Qty',
    'Inward Cost/Unit',
    'Outward Sell/Unit',
    'Total Inward',
    'Total Outward',
    'Extra Charges',
    'Net Profit',
    'Party / Buyer Name',
    'Party Type',
    'Phone',
    'Sales Channel',
    'Payment Mode',
    'Payment Status',
    'Notes',
  ];

  const customHeaders = Array.from({ length: maxCustom }, (_, i) => `Custom Field ${i + 1}`);
  const headers = [...baseHeaders, ...customHeaders];

  const escapeCsv = (val: unknown) => {
    const str = String(val ?? '');
    return `"${str.replace(/"/g, '""')}"`;
  };

  const lines = [headers.map(escapeCsv).join(',')];

  for (const r of rows) {
    const typeLabel =
      r.entryType === 'inward'
        ? 'Inward Stock'
        : r.entryType === 'return_in'
        ? 'Return Inward'
        : r.entryType === 'offline_sale'
        ? 'Offline Sale'
        : r.entryType === 'online_sale'
        ? 'Online Sale'
        : 'Outward Stock';

    const rowCols: unknown[] = [
      new Date(r.date).toLocaleString('en-IN'),
      typeLabel,
      r.itemName,
      r.itemSku || r.referenceNo || '',
      r.quantity,
      Math.round(r.inwardUnitPrice),
      Math.round(r.outwardUnitPrice),
      Math.round(r.totalInwardCost),
      Math.round(r.totalOutwardValue),
      Math.round(r.extraCharges),
      Math.round(r.netProfit),
      r.partyName,
      r.partyType,
      r.partyPhone || '',
      r.salesChannel,
      r.paymentMode,
      r.paymentStatus,
      r.notes || '',
    ];

    for (let i = 0; i < maxCustom; i++) {
      const cf = r.customFields[i];
      if (cf) {
        const lbl = cf.label.trim() || `Unnamed #${i + 1}`;
        rowCols.push(`${lbl}: ${cf.value}`);
      } else {
        rowCols.push('');
      }
    }

    lines.push(rowCols.map(escapeCsv).join(','));
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `updatebro-stock-sales-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
