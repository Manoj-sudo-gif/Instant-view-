import { useState, useEffect, useMemo, Fragment, MouseEvent } from 'react';
import {
  FileSpreadsheet,
  Download,
  Grid3X3,
  Search,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Boxes,
  Store,
  Shuffle,
  RotateCcw,
  Copy,
  Check,
  SlidersHorizontal,
  Plus,
  Trash2,
  ArrowRight,
  Sparkles,
} from 'lucide-react';
import {
  MappedInventoryItem,
  SearchState,
  StoreName,
  ALL_STORES,
  ToonMatrixRow,
} from '../types/inventory';
import {
  exportToonLabelExcel,
  exportEanExcel,
  exportShuffledMatrixExcel,
  generateToonLabelMatrix,
  formatStoreDisplayName,
  compareColourAndSize,
  compareSizes,
  compareToonColourAndSize,
} from '../utils/excelParser';
import {
  shuffleMatrixData,
  ShuffledMatrixRow,
  MatrixStoreKey,
  ManualTransfer,
  applyManualMatrixData,
  extractAllAutoTransfers,
  STORE_SHORTCUTS,
  STORE_FULL_NAMES,
} from '../utils/stockShuffle';
import { StoreStockCards } from './StoreStockCards';

const ALL_STORE_KEYS: MatrixStoreKey[] = [
  'kootapalli',
  'karur',
  'salem',
  'namakkal',
  'kumbakonam',
  'thiruvannamalai',
  'mallur',
  'gmFashionsWarehouse',
  'gmEShop',
  'wholesaleShowroom',
];

interface RoughViewTableProps {
  items: MappedInventoryItem[];
  searchState: SearchState;
  lastExportFilename: string | null;
  onDownloadExcel?: (mode?: 'mapped' | 'matrix') => void;
}

const ALLOWED_STORE_DISPLAYS = new Set([
  'KOOTTAPPALLI',
  'KUMBAKONAM',
  'MALLUR',
  'NAMAKKAL',
  'SALEM',
  'TIRUVANNAMALAI',
  'KARUR',
  'GM FASHIONS WAREHOUSE',
  'GM E-SHOP',
  'WHOLESALE SHOWROOM',
]);

const PREFERRED_ORDER = [
  'KOOTTAPPALLI',
  'KUMBAKONAM',
  'MALLUR',
  'NAMAKKAL',
  'SALEM',
  'TIRUVANNAMALAI',
  'KARUR',
  'GM FASHIONS WAREHOUSE',
  'GM E-SHOP',
  'WHOLESALE SHOWROOM',
];

export interface AvailableStoreStock {
  storeName: string;
  qty: number;
}

export function getItemStoreStats(
  item: MappedInventoryItem,
  allItems: MappedInventoryItem[] = []
): {
  availableStores: AvailableStoreStock[];
  totalStoreQty: number;
  totalUnits: number;
} {
  const map = new Map<string, number>();

  // 1. Direct store breakdown from item if available
  if (item.storeBreakdown && Object.keys(item.storeBreakdown).length > 0) {
    for (const [st, q] of Object.entries(item.storeBreakdown)) {
      if (q > 0) {
        const sDisplay = formatStoreDisplayName(st);
        if (ALLOWED_STORE_DISPLAYS.has(sDisplay)) {
          map.set(sDisplay, q);
        }
      }
    }
  }

  // 2. Aggregate from allItems for matching product identity
  if (allItems.length > 0) {
    const targetEan = item.ean ? item.ean.trim() : '';
    const matching = allItems.filter((i) => {
      if (targetEan && i.ean) {
        return i.ean.trim() === targetEan;
      }
      return (
        i.department === item.department &&
        i.productName === item.productName &&
        i.colour === item.colour &&
        i.size === item.size
      );
    });

    for (const m of matching) {
      if (m.stockQuantity > 0) {
        const sDisplay = formatStoreDisplayName(m.store);
        if (ALLOWED_STORE_DISPLAYS.has(sDisplay)) {
          const prev = map.get(sDisplay) || 0;
          map.set(sDisplay, Math.max(prev, m.stockQuantity));
        }
      }
    }
  }

  // 3. Fallback to item itself
  if (map.size === 0 && item.stockQuantity > 0) {
    const sDisplay = formatStoreDisplayName(item.store);
    if (ALLOWED_STORE_DISPLAYS.has(sDisplay)) {
      map.set(sDisplay, item.stockQuantity);
    }
  }

  // Strictly filter only stores with available stock (> 0)
  const availableStores: AvailableStoreStock[] = Array.from(map.entries())
    .filter(([_, qty]) => qty > 0)
    .map(([storeName, qty]) => ({
      storeName,
      qty,
    }));

  availableStores.sort((a, b) => {
    const idxA = PREFERRED_ORDER.indexOf(a.storeName);
    const idxB = PREFERRED_ORDER.indexOf(b.storeName);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.storeName.localeCompare(b.storeName);
  });

  // Calculate sum of store quantities
  const totalUnits = availableStores.reduce((acc, curr) => acc + curr.qty, 0);
  const totalStoreQty = availableStores.length;

  return {
    availableStores,
    totalStoreQty,
    totalUnits: totalUnits > 0 ? totalUnits : (item.totalQuantity || item.stockQuantity || 0),
  };
}

export function RoughViewTable({
  items,
  searchState,
  onDownloadExcel,
}: RoughViewTableProps) {
  const [activeStoreFilter, setActiveStoreFilter] = useState<StoreName | 'ALL'>('ALL');
  const [tableSearch, setTableSearch] = useState('');
  const [sortField, setSortField] = useState<keyof MappedInventoryItem>(
    searchState.type === 'TOON' ? 'toonLabel' : 'totalQuantity'
  );
  const [sortAsc, setSortAsc] = useState(searchState.type === 'TOON' ? true : false);
  const [viewMode, setViewMode] = useState<'table' | 'matrix'>('table');
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [shuffleMode, setShuffleMode] = useState<'off' | 'auto' | 'manual'>('off');
  const isShuffled = shuffleMode !== 'off';
  const [autoTransfersMap, setAutoTransfersMap] = useState<Record<string, ManualTransfer[]>>({});
  const [isAutoEdited, setIsAutoEdited] = useState(false);
  const [manualTransfersMap, setManualTransfersMap] = useState<Record<string, ManualTransfer[]>>({});
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [newTransferFrom, setNewTransferFrom] = useState<MatrixStoreKey | ''>('');
  const [newTransferTo, setNewTransferTo] = useState<MatrixStoreKey | ''>('');
  const [newTransferQty, setNewTransferQty] = useState<number>(1);
  const [copiedAllEans, setCopiedAllEans] = useState(false);
  const [copiedEan, setCopiedEan] = useState<string | null>(null);

  // Sync sort when search type or query changes:
  // TOON searches automatically prioritize 1st: Toon Label (asc), 2nd: Colour (asc), 3rd: Size (32, 34, 36... or S, M, L...)
  useEffect(() => {
    setShuffleMode('off');
    setAutoTransfersMap({});
    setIsAutoEdited(false);
    setManualTransfersMap({});
    setEditingRowKey(null);
    if (searchState.type === 'TOON') {
      setSortField('toonLabel');
      setSortAsc(true);
    } else {
      setSortField('totalQuantity');
      setSortAsc(false);
    }
  }, [searchState.type, searchState.query, searchState.timestamp]);

  // Manual Excel download handler
  const handleDownload = () => {
    if (onDownloadExcel) {
      onDownloadExcel(viewMode === 'matrix' ? 'matrix' : 'mapped');
      return;
    }
    if (searchState.type === 'TOON' && viewMode === 'matrix') {
      exportToonLabelExcel(items, searchState.query);
    } else {
      exportEanExcel(items, searchState.query);
    }
  };

  // Shuffled / Manual Shuffle Excel download handler (includes UI lent/bought details + Final Prediction Matrix)
  const handleDownloadShuffledExcel = () => {
    if (shuffledResult.shuffledRows.length === 0 || shuffleMode === 'off') return;
    exportShuffledMatrixExcel(shuffledResult.shuffledRows, searchState.query, shuffleMode);
  };

  // Filter items based on store card and search text
  const filteredItems = useMemo(() => {
    let result = [...items];

    if (activeStoreFilter !== 'ALL') {
      result = result.filter((item) => item.store === activeStoreFilter);
    } else {
      result = result.filter((item) => ALL_STORES.includes(item.store));
    }

    if (tableSearch.trim()) {
      const q = tableSearch.toLowerCase().trim();
      result = result.filter(
        (item) =>
          item.productName.toLowerCase().includes(q) ||
          (item.gender || '').toLowerCase().includes(q) ||
          item.department.toLowerCase().includes(q) ||
          item.brand.toLowerCase().includes(q) ||
          item.colour.toLowerCase().includes(q) ||
          item.size.toLowerCase().includes(q) ||
          item.fabric.toLowerCase().includes(q) ||
          item.ean.toLowerCase().includes(q) ||
          item.toonLabel.toLowerCase().includes(q) ||
          item.store.toLowerCase().includes(q)
      );
    }

    return result;
  }, [items, activeStoreFilter, tableSearch]);

  // Consolidate into single common rows (no repetitive store list rows)
  const distinctItems = useMemo(() => {
    const map = new Map<string, MappedInventoryItem>();
    for (const item of filteredItems) {
      const key = item.ean
        ? item.ean.trim()
        : `${item.department}|${item.productName}|${item.colour}|${item.size}|${item.toonLabel}`.toLowerCase();
      if (!map.has(key)) {
        map.set(key, item);
      }
    }
    const list = Array.from(map.values());

    // Sort distinct items
    list.sort((a, b) => {
      // 1. Toon Label sorting:
      // 1st Preference: Toon Label (Ascending order)
      // 2nd Preference: Colour (Ascending order)
      // 3rd Preference: Size (Ascending order: 32, 34, 36, 38... or S, M, L, XL...)
      if (sortField === 'toonLabel') {
        const diff = compareToonColourAndSize(a, b);
        return sortAsc ? diff : -diff;
      }

      // 2. Colour sorting: Sorts by Colour first, and within each colour, sorts by Size order (32, 34, 36... or S, M, L, XL, 2XL...)
      if (sortField === 'colour') {
        const diff = compareColourAndSize(a, b);
        return sortAsc ? diff : -diff;
      }

      // 3. Size sorting: Sorts by standard garment/numeric size order, and then by Colour, then Toon Label
      if (sortField === 'size') {
        const sizeDiff = compareSizes(a.size, b.size);
        if (sizeDiff !== 0) {
          return sortAsc ? sizeDiff : -sizeDiff;
        }
        const colDiff = (a.colour || '').localeCompare(b.colour || '');
        if (colDiff !== 0) {
          return sortAsc ? colDiff : -colDiff;
        }
        const toonDiff = (a.toonLabel || '').localeCompare(b.toonLabel || '', undefined, { numeric: true });
        return sortAsc ? toonDiff : -toonDiff;
      }

      // 4. Total Stock Unit sorting
      if (sortField === 'totalQuantity') {
        const statsA = getItemStoreStats(a, items);
        const statsB = getItemStoreStats(b, items);
        return sortAsc ? statsA.totalUnits - statsB.totalUnits : statsB.totalUnits - statsA.totalUnits;
      }

      // 5. Total Store Qty sorting
      if (sortField === 'store') {
        const statsA = getItemStoreStats(a, items);
        const statsB = getItemStoreStats(b, items);
        return sortAsc ? statsA.totalStoreQty - statsB.totalStoreQty : statsB.totalStoreQty - statsA.totalStoreQty;
      }

      const valA = a[sortField];
      const valB = b[sortField];

      if (typeof valA === 'number' && typeof valB === 'number') {
        return sortAsc ? valA - valB : valB - valA;
      }
      return sortAsc
        ? String(valA || '').localeCompare(String(valB || ''))
        : String(valB || '').localeCompare(String(valA || ''));
    });

    return list;
  }, [filteredItems, items, sortField, sortAsc]);

  // Overall totals
  const totalStockQuantity = useMemo(
    () => items.reduce((acc, curr) => acc + (Number(curr.stockQuantity) || 0), 0),
    [items]
  );

  const totalValuation = useMemo(
    () =>
      items.reduce(
        (acc, curr) =>
          acc + (Number(curr.stockQuantity) || 0) * (Number(curr.sellingPrice) || 0),
        0
      ),
    [items]
  );

  // Matrix view data for Toon Label
  const matrixData = useMemo(() => {
    if (searchState.type !== 'TOON' && viewMode !== 'matrix') return [];
    return generateToonLabelMatrix(filteredItems);
  }, [filteredItems, searchState.type, viewMode]);

  // Pre-calculate auto shuffled matrix data with stock redistribution
  const autoShuffledResult = useMemo(() => {
    return shuffleMatrixData(matrixData);
  }, [matrixData]);

  // Auto-extracted transfer map (used to display & seed editable Auto Shuffle transfers)
  const autoTransfersFromEngine = useMemo(() => {
    return extractAllAutoTransfers(autoShuffledResult.shuffledRows);
  }, [autoShuffledResult.shuffledRows]);

  const effectiveAutoTransfersMap = isAutoEdited ? autoTransfersMap : autoTransfersFromEngine;

  // Active transfers map based on shuffle mode
  const activeTransfersMap =
    shuffleMode === 'auto' ? effectiveAutoTransfersMap : manualTransfersMap;

  // Active shuffled matrix data: editable auto redistribution OR user's custom manual transfers
  const shuffledResult = useMemo(() => {
    if (shuffleMode === 'manual') {
      return applyManualMatrixData(matrixData, manualTransfersMap);
    }
    if (shuffleMode === 'auto' && isAutoEdited) {
      return applyManualMatrixData(matrixData, autoTransfersMap);
    }
    return autoShuffledResult;
  }, [shuffleMode, isAutoEdited, matrixData, autoTransfersMap, manualTransfersMap, autoShuffledResult]);

  // Total count of active movements across all rows
  const totalActiveTransfersCount = useMemo(() => {
    return Object.values(activeTransfersMap).reduce(
      (acc: number, arr: ManualTransfer[]) => acc + (arr ? arr.length : 0),
      0
    );
  }, [activeTransfersMap]);

  // Available stock helper for donor store in a shuffled row (post-transfer count, allows lending down to 0)
  const getAvailableStock = (row: ShuffledMatrixRow, storeKey: MatrixStoreKey): number => {
    return Math.max(0, row[storeKey]);
  };

  // Clone helper for seeding auto transfers before first edit
  const cloneTransfersMap = (
    src: Record<string, ManualTransfer[]>
  ): Record<string, ManualTransfer[]> => {
    const out: Record<string, ManualTransfer[]> = {};
    for (const [k, list] of Object.entries(src)) {
      if (list && list.length > 0) {
        out[k] = list.map((t) => ({ ...t }));
      }
    }
    return out;
  };

  // Remove a transfer (works in both Auto Shuffle edit mode and Manual Shuffle mode)
  const handleRemoveTransfer = (rowKey: string, transferId: string) => {
    const updateList = (prev: Record<string, ManualTransfer[]>) => {
      const existing = prev[rowKey] || [];
      const updated = existing.filter((t) => t.id !== transferId);
      if (updated.length === 0) {
        const next = { ...prev };
        delete next[rowKey];
        return next;
      }
      return { ...prev, [rowKey]: updated };
    };

    if (shuffleMode === 'auto') {
      const base = isAutoEdited ? autoTransfersMap : cloneTransfersMap(autoTransfersFromEngine);
      setAutoTransfersMap(updateList(base));
      setIsAutoEdited(true);
    } else {
      setManualTransfersMap((prev) => updateList(prev));
    }
  };

  // Add a transfer (works in both Auto Shuffle edit mode and Manual Shuffle mode)
  const handleAddTransfer = (
    rowKey: string,
    fromStore: MatrixStoreKey,
    toStore: MatrixStoreKey,
    qty: number
  ) => {
    if (!fromStore || !toStore || fromStore === toStore || qty < 1) return;
    const newTransfer: ManualTransfer = {
      id: `mt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      fromStore,
      toStore,
      qty,
    };

    if (shuffleMode === 'auto') {
      const base = isAutoEdited ? autoTransfersMap : cloneTransfersMap(autoTransfersFromEngine);
      const existing = base[rowKey] || [];
      setAutoTransfersMap({
        ...base,
        [rowKey]: [...existing, newTransfer],
      });
      setIsAutoEdited(true);
    } else {
      setManualTransfersMap((prev) => {
        const existing = prev[rowKey] || [];
        return {
          ...prev,
          [rowKey]: [...existing, newTransfer],
        };
      });
    }
    setEditingRowKey(null);
    setNewTransferFrom('');
    setNewTransferTo('');
    setNewTransferQty(1);
  };

  // Reset edited Auto Shuffle back to engine recommendations
  const handleResetAutoShuffle = () => {
    setAutoTransfersMap({});
    setIsAutoEdited(false);
    setEditingRowKey(null);
  };

  // Copy all recommended transfers from auto shuffle into manual editor
  const handleCopyFromAutoShuffle = () => {
    setManualTransfersMap(cloneTransfersMap(autoTransfersFromEngine));
  };

  // Clear all custom transfers
  const handleClearAllManualTransfers = () => {
    setManualTransfersMap({});
    setEditingRowKey(null);
  };

  // Group matrixData by (toonLabel, colour) so repeated colors (e.g. 10 sizes of Blue) are visually merged
  const matrixGroups = useMemo(() => {
    const groups: {
      colour: string;
      toonLabel: string;
      startIndex: number;
      endIndex: number;
      count: number;
    }[] = [];
    let cur: { colour: string; toonLabel: string; startIndex: number; endIndex: number; count: number } | null = null;
    matrixData.forEach((row, idx) => {
      const key = `${(row.toonLabel || '').trim()}___${(row.colour || '').trim()}`;
      const prevKey = cur ? `${cur.toonLabel.trim()}___${cur.colour.trim()}` : '';
      if (!cur || key !== prevKey) {
        cur = { colour: row.colour, toonLabel: row.toonLabel, startIndex: idx, endIndex: idx, count: 1 };
        groups.push(cur);
      } else {
        cur.endIndex = idx;
        cur.count++;
      }
    });
    return groups;
  }, [matrixData]);

  const groupInfoMap = useMemo(() => {
    const map = new Map<number, { isFirst: boolean; count: number; groupIndex: number }>();
    matrixGroups.forEach((g, gIdx) => {
      for (let i = g.startIndex; i <= g.endIndex; i++) {
        map.set(i, {
          isFirst: i === g.startIndex,
          count: g.count,
          groupIndex: gIdx,
        });
      }
    });
    return map;
  }, [matrixGroups]);

  // Totals for original store matrix
  const matrixTotals = useMemo(() => {
    return matrixData.reduce(
      (acc, r) => {
        acc.kootapalli += r.kootapalli;
        acc.karur += r.karur;
        acc.salem += r.salem;
        acc.namakkal += r.namakkal;
        acc.kumbakonam += r.kumbakonam;
        acc.thiruvannamalai += r.thiruvannamalai;
        acc.mallur += r.mallur;
        acc.gmFashionsWarehouse += r.gmFashionsWarehouse;
        acc.gmEShop += r.gmEShop;
        acc.wholesaleShowroom += r.wholesaleShowroom;
        acc.sizeTotal += r.sizeTotal;
        return acc;
      },
      {
        kootapalli: 0,
        karur: 0,
        salem: 0,
        namakkal: 0,
        kumbakonam: 0,
        thiruvannamalai: 0,
        mallur: 0,
        gmFashionsWarehouse: 0,
        gmEShop: 0,
        wholesaleShowroom: 0,
        sizeTotal: 0,
      }
    );
  }, [matrixData]);

  // Totals for shuffled store matrix
  const shuffledTotals = useMemo(() => {
    return shuffledResult.shuffledRows.reduce(
      (acc, r) => {
        acc.kootapalli += r.kootapalli;
        acc.karur += r.karur;
        acc.salem += r.salem;
        acc.namakkal += r.namakkal;
        acc.kumbakonam += r.kumbakonam;
        acc.thiruvannamalai += r.thiruvannamalai;
        acc.mallur += r.mallur;
        acc.gmFashionsWarehouse += r.gmFashionsWarehouse;
        acc.gmEShop += r.gmEShop;
        acc.wholesaleShowroom += r.wholesaleShowroom;
        acc.sizeTotal += r.sizeTotal;
        return acc;
      },
      {
        kootapalli: 0,
        karur: 0,
        salem: 0,
        namakkal: 0,
        kumbakonam: 0,
        thiruvannamalai: 0,
        mallur: 0,
        gmFashionsWarehouse: 0,
        gmEShop: 0,
        wholesaleShowroom: 0,
        sizeTotal: 0,
      }
    );
  }, [shuffledResult.shuffledRows]);

  // Helper to render cell in the Shuffled Action Matrix (Working Transfer Matrix)
  // Designed clearly for warehouse/shop workers: shows original count with stacked transfer movements
  const renderShuffledMatrixCell = (
    storeKey: MatrixStoreKey,
    shuffledRow: ShuffledMatrixRow
  ) => {
    const cellInfo = shuffledRow.cellInfo[storeKey];
    const orig = cellInfo.originalQty;
    const hasBorrowed = cellInfo.borrowedDetails.length > 0;
    const hasLent = cellInfo.donatedToStores.length > 0;

    // Case 1 & 2: Received / Borrowed and/or Lent stock (compact stacked badges so all 15 columns fit cleanly)
    if (hasBorrowed || hasLent) {
      return (
        <div className="flex flex-col items-center gap-0.5">
          {cellInfo.borrowedDetails.map((b, bIdx) => (
            <div
              key={`b-${bIdx}`}
              className="inline-flex flex-col items-center leading-none px-1 py-0.5 rounded bg-purple-100 text-purple-900 border border-purple-400 font-bold min-w-[42px]"
              title={`Original: ${orig} -> Received +${b.qty} from ${b.sourceStoreName} (${b.sourceShortcut})`}
            >
              <div className="flex items-center gap-0.5 text-[10px]">
                <span className="text-[9px] text-slate-500 font-medium line-through">
                  {orig}
                </span>
                <span className="text-purple-700 font-black">
                  +{b.qty}
                </span>
              </div>
              <span className="mt-0.5 text-[8px] px-1 py-px rounded bg-purple-700 text-white font-black uppercase tracking-tight">
                {b.sourceShortcut}
              </span>
            </div>
          ))}
          {cellInfo.donatedToStores.map((d, dIdx) => (
            <div
              key={`d-${dIdx}`}
              className="inline-flex flex-col items-center leading-none px-1 py-0.5 rounded bg-amber-50 text-slate-800 border border-amber-300 font-bold min-w-[42px]"
              title={`Original: ${orig} -> Sent ${d.qty} unit(s) to ${d.name} (${d.shortcut})`}
            >
              <div className="flex items-center gap-0.5 text-[10px]">
                <span className="text-[9px] text-slate-500 font-medium">
                  {orig}
                </span>
                <span className="text-amber-700 font-black">
                  -{d.qty}
                </span>
              </div>
              <span className="mt-0.5 text-[8px] px-1 py-px rounded bg-amber-200/90 text-amber-900 font-bold uppercase tracking-tight">
                &rarr;{d.shortcut}
              </span>
            </div>
          ))}
        </div>
      );
    }

    // Case 3: Untouched store with stock (> 0)
    if (cellInfo.shuffledQty > 0) {
      return (
        <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200">
          {cellInfo.shuffledQty}
        </span>
      );
    }

    // Case 4: Remained 0
    return <span className="text-[11px] text-slate-300">0</span>;
  };

  const getColourBadgeClass = (colour: string) => {
    const c = (colour || '').toUpperCase().trim();
    if (/BLUE|NAVY|ROYAL|SKY|DENIM|INDIGO/.test(c)) return 'bg-blue-100 text-blue-800 border-blue-300';
    if (/GREEN|MINT|OLIVE|PISTA|SAGE|BOTTLE|EMERALD/.test(c)) return 'bg-emerald-100 text-emerald-800 border-emerald-300';
    if (/YELLOW|GOLD|MUSTARD|LEMON/.test(c)) return 'bg-amber-100 text-amber-900 border-amber-300';
    if (/RED|MAROON|WINE|BURGUNDY|CRIMSON/.test(c)) return 'bg-rose-100 text-rose-800 border-rose-300';
    if (/ORANGE|PEACH|CORAL|RUST/.test(c)) return 'bg-orange-100 text-orange-800 border-orange-300';
    if (/PURPLE|VIOLET|LAVENDER|LILAC|PLUM/.test(c)) return 'bg-purple-100 text-purple-800 border-purple-300';
    if (/PINK|ROSE|MAGENTA/.test(c)) return 'bg-pink-100 text-pink-800 border-pink-300';
    if (/BLACK|CHARCOAL|GREY|GRAY|MELANGE/.test(c)) return 'bg-slate-200 text-slate-800 border-slate-300';
    if (/WHITE|CREAM|BEIGE|IVORY|KHAKI/.test(c)) return 'bg-amber-50 text-amber-900 border-amber-200';
    return 'bg-indigo-100 text-indigo-800 border-indigo-200';
  };

  const handleSort = (field: keyof MappedInventoryItem) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      // For Toon Label, Colour, and Size, default to ascending
      setSortAsc(field === 'toonLabel' || field === 'colour' || field === 'size' ? true : false);
    }
  };

  const toggleRowExpansion = (itemId: string) => {
    setExpandedItemId((prev) => (prev === itemId ? null : itemId));
  };

  // Extract all non-empty EAN codes from the current filtered inventory results
  const allFilteredEans = useMemo(() => {
    const set = new Set<string>();
    for (const item of distinctItems) {
      if (item.ean && item.ean.trim()) {
        set.add(item.ean.trim());
      }
    }
    return Array.from(set);
  }, [distinctItems]);

  const handleCopyAllEans = async () => {
    if (allFilteredEans.length === 0) return;
    try {
      const textToCopy = allFilteredEans.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textToCopy);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = textToCopy;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedAllEans(true);
      setTimeout(() => setCopiedAllEans(false), 2000);
    } catch (err) {
      console.error('Failed to copy EANs:', err);
    }
  };

  const handleCopySingleEan = async (ean: string, e: MouseEvent) => {
    e.stopPropagation();
    if (!ean || !ean.trim()) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(ean.trim());
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = ean.trim();
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedEan(ean.trim());
      setTimeout(() => setCopiedEan(null), 1500);
    } catch (err) {
      console.error('Failed to copy EAN:', err);
    }
  };

  return (
    <div id="rough-view-section" className="space-y-4">
      {/* Header & View Switcher Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <Boxes className="w-5 h-5 text-indigo-600" />
              <span>Inventory Stock Details</span>
            </h2>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              {distinctItems.length} Products ({items.length} records)
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {searchState.type === 'EAN' ? (
              <span>
                Filtered by EAN:{' '}
                <strong className="font-mono text-slate-800">{searchState.query}</strong>. Click
                any row to view available store stock below.
              </span>
            ) : (
              <span>
                Filtered by Toon Label:{' '}
                <strong className="font-mono text-slate-800">{searchState.query}</strong>. Click
                any row to view available store stock below.
              </span>
            )}
          </p>
        </div>

        {/* View Mode Controls & Manual Excel Download Button */}
        <div className="flex flex-wrap items-center gap-2">
          {searchState.type === 'TOON' && (
            <div className="flex items-center rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-xs">
              <button
                type="button"
                id="view-mode-table-btn"
                onClick={() => setViewMode('table')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-all cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white text-emerald-700 shadow-xs border border-slate-200/90'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Boxes className="w-3.5 h-3.5" />
                <span>Inventory Table</span>
              </button>

              <button
                type="button"
                id="view-mode-matrix-btn"
                onClick={() => setViewMode('matrix')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-all cursor-pointer ${
                  viewMode === 'matrix'
                    ? 'bg-white text-indigo-700 shadow-xs border border-slate-200/90'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Grid3X3 className="w-3.5 h-3.5" />
                <span>Store Matrix</span>
              </button>
            </div>
          )}

          {/* Copy All EANs Button */}
          {allFilteredEans.length > 0 && (
            <button
              type="button"
              id="copy-all-eans-btn"
              onClick={handleCopyAllEans}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold shadow-xs transition-all shrink-0 cursor-pointer ${
                copiedAllEans
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-indigo-700 hover:text-indigo-900 border-indigo-200 hover:bg-indigo-50/80 hover:border-indigo-300'
              }`}
              title="Copy all filtered EAN codes to clipboard (one per line)"
            >
              {copiedAllEans ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Copied {allFilteredEans.length} EANs!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy All EANs ({allFilteredEans.length})</span>
                </>
              )}
            </button>
          )}

          {/* Manual Excel Download Button */}
          <button
            type="button"
            id="download-excel-btn"
            onClick={handleDownload}
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-xs font-semibold shadow-xs transition-all shrink-0 cursor-pointer"
            title="Click to download Excel file (.xlsx)"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Download Excel</span>
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Overview Stock Cards */}
      <StoreStockCards
        items={items}
        selectedFilterStore={activeStoreFilter}
        onSelectStoreFilter={setActiveStoreFilter}
      />

      {/* Table Filter Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              id="table-quick-search-input"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Search by product, color, size, brand..."
              className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
            />
          </div>
          {activeStoreFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setActiveStoreFilter('ALL')}
              className="text-xs text-indigo-700 hover:text-indigo-900 bg-indigo-50 border border-indigo-200 px-2 py-1 rounded-md font-medium cursor-pointer"
            >
              Store: {activeStoreFilter} ✕
            </button>
          )}
        </div>

        <div className="text-xs text-slate-500 text-right flex items-center justify-end gap-3">
          <span className="text-slate-400">Total Valuation:</span>
          <span className="font-mono text-slate-800 font-bold">
            ₹{totalValuation.toLocaleString()}
          </span>
          <span className="text-slate-300">•</span>
          <span className="text-slate-400">Units:</span>
          <span className="font-mono text-emerald-700 font-bold">
            {totalStockQuantity.toLocaleString()} units
          </span>
        </div>
      </div>

      {/* PRIMARY CONSOLIDATED TABLE VIEW */}
      {viewMode === 'table' && (
        <div
          id="consolidated-inventory-table-wrapper"
          className="overflow-x-auto lg:overflow-x-clip rounded-xl border border-slate-200 bg-white shadow-xs"
        >
          <table
            id="consolidated-inventory-table"
            className="w-full text-left text-xs border-separate border-spacing-0"
          >
            <thead>
              <tr className="text-slate-600 font-bold uppercase text-[10px] xl:text-[11px] tracking-wider select-none">
                <th
                  onClick={() => handleSort('department')}
                  className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer hover:text-slate-900 leading-tight rounded-tl-xl"
                >
                  <div className="flex items-center gap-1">
                    <span>Product Type</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('productName')}
                  className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer hover:text-slate-900 leading-tight"
                >
                  <div className="flex items-center gap-1">
                    <span>Product Name</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('gender')}
                  className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer hover:text-slate-900 leading-tight"
                >
                  <div className="flex items-center gap-1">
                    <span>Gender</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('brand')}
                  className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer hover:text-slate-900 leading-tight"
                >
                  <div className="flex items-center gap-1">
                    <span>Class</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('colour')}
                  className={`sticky top-0 lg:top-16 z-20 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer select-none transition-colors leading-tight ${
                    sortField === 'colour'
                      ? 'text-indigo-700 bg-indigo-50 font-extrabold'
                      : 'bg-slate-50 hover:text-slate-900'
                  }`}
                  title="Sort by Colour order (with Size order S, M, L... within each colour)"
                >
                  <div className="flex items-center gap-1">
                    <span>Color</span>
                    <ArrowUpDown className={`w-3 h-3 shrink-0 ${sortField === 'colour' ? 'text-indigo-600' : 'text-slate-400'}`} />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('size')}
                  className={`sticky top-0 lg:top-16 z-20 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer select-none text-center transition-colors leading-tight ${
                    sortField === 'size'
                      ? 'text-indigo-700 bg-indigo-50 font-extrabold'
                      : 'bg-slate-50 hover:text-slate-900'
                  }`}
                  title="Sort by Size order (S, M, L, XL, 2XL...)"
                >
                  <div className="flex items-center justify-center gap-1">
                    <span>Size</span>
                    <ArrowUpDown className={`w-3 h-3 shrink-0 ${sortField === 'size' ? 'text-indigo-600' : 'text-slate-400'}`} />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('fabric')}
                  className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer hover:text-slate-900 leading-tight"
                >
                  <div className="flex items-center gap-1">
                    <span>Fabric</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
                  </div>
                </th>
                <th
                  className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 hover:text-slate-900 font-mono leading-tight"
                >
                  <div className="flex items-center justify-between gap-1">
                    <div
                      onClick={() => handleSort('ean')}
                      className="flex items-center gap-1 cursor-pointer"
                      title="Sort by EAN Code"
                    >
                      <span>EAN Code</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
                    </div>
                    {allFilteredEans.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopyAllEans();
                        }}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-all cursor-pointer shrink-0 ${
                          copiedAllEans
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white hover:bg-indigo-50 text-indigo-700 border-indigo-200'
                        }`}
                        title="Copy all filtered EAN codes"
                      >
                        {copiedAllEans ? (
                          <>
                            <Check className="w-2.5 h-2.5" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-2.5 h-2.5" />
                            <span>Copy All</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </th>
                <th
                  onClick={() => handleSort('toonLabel')}
                  className={`sticky top-0 lg:top-16 z-20 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer select-none font-mono transition-colors leading-tight ${
                    sortField === 'toonLabel'
                      ? 'text-indigo-700 bg-indigo-50 font-extrabold'
                      : 'bg-slate-50 hover:text-slate-900'
                  }`}
                  title="1st: Toon Label (Ascending), 2nd: Colour (Ascending), 3rd: Size (32, 34, 36... or S, M, L...)"
                >
                  <div className="flex items-center gap-1">
                    <span>Toon Label</span>
                    <ArrowUpDown
                      className={`w-3 h-3 shrink-0 ${
                        sortField === 'toonLabel' ? 'text-indigo-600' : 'text-slate-400'
                      }`}
                    />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('sellingPrice')}
                  className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer hover:text-slate-900 text-right leading-tight"
                >
                  <div className="flex items-center justify-end gap-1">
                    <span>Price</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('store')}
                  className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer hover:text-slate-900 text-center leading-tight"
                >
                  <div className="flex items-center justify-center gap-1">
                    <span>Total Store Qty</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
                  </div>
                </th>
                <th
                  onClick={() => handleSort('totalQuantity')}
                  className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] px-2 xl:px-3 py-3 cursor-pointer hover:text-emerald-800 text-right font-bold text-emerald-800 leading-tight rounded-tr-xl"
                >
                  <div className="flex items-center justify-end gap-1">
                    <span>Total Stock Unit</span>
                    <ArrowUpDown className="w-3 h-3 text-emerald-600 shrink-0" />
                  </div>
                </th>
              </tr>
            </thead>
            <tbody className="text-xs text-slate-700">
              {distinctItems.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-12 text-center text-slate-400 border-b border-slate-100">
                    No products matching current filter criteria.
                  </td>
                </tr>
              ) : (
                distinctItems.map((item) => {
                  const stats = getItemStoreStats(item, filteredItems);
                  const isExpanded = expandedItemId === item.id;

                  return (
                    <Fragment key={item.id}>
                      <tr
                        onClick={() => toggleRowExpansion(item.id)}
                        className={`transition-colors cursor-pointer select-text ${
                          isExpanded
                            ? 'bg-emerald-50/60'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        {/* Product Type */}
                        <td
                          className={`px-2 xl:px-3 py-2.5 font-semibold text-slate-800 border-b border-slate-100 border-l-4 ${
                            isExpanded ? 'border-l-emerald-600' : 'border-l-transparent'
                          }`}
                        >
                          {item.department}
                        </td>

                        {/* Product Name */}
                        <td className="px-2 xl:px-3 py-2.5 text-slate-900 font-bold border-b border-slate-100">
                          {item.productName}
                        </td>

                        {/* Gender */}
                        <td className="px-2 xl:px-3 py-2.5 text-slate-700 font-medium whitespace-nowrap border-b border-slate-100">
                          {item.gender || '—'}
                        </td>

                        {/* Class */}
                        <td className="px-2 xl:px-3 py-2.5 text-slate-700 border-b border-slate-100">
                          <span className="inline-block whitespace-nowrap px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-medium">
                            {item.brand}
                          </span>
                        </td>

                        {/* Color */}
                        <td className="px-2 xl:px-3 py-2.5 text-slate-700 font-medium border-b border-slate-100">
                          {item.colour}
                        </td>

                        {/* Size */}
                        <td className="px-2 xl:px-3 py-2.5 text-center font-mono font-bold text-slate-800 border-b border-slate-100">
                          <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                            {item.size}
                          </span>
                        </td>

                        {/* Fabric */}
                        <td className="px-2 xl:px-3 py-2.5 text-slate-600 border-b border-slate-100">
                          {item.fabric}
                        </td>

                        {/* EAN Code */}
                        <td className="px-2 xl:px-3 py-2.5 font-mono font-bold text-indigo-700 border-b border-slate-100">
                          <div className="flex items-center gap-1 group/ean">
                            <span className="select-all tracking-tight">{item.ean}</span>
                            {item.ean && (
                              <button
                                type="button"
                                onClick={(e) => handleCopySingleEan(item.ean, e)}
                                className={`p-1 rounded transition-all cursor-pointer opacity-70 group-hover/ean:opacity-100 ${
                                  copiedEan === item.ean
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'hover:bg-indigo-100 text-indigo-500 hover:text-indigo-800'
                                }`}
                                title={
                                  copiedEan === item.ean
                                    ? 'Copied to clipboard!'
                                    : `Copy EAN: ${item.ean}`
                                }
                              >
                                {copiedEan === item.ean ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        </td>

                        {/* Toon Label */}
                        <td className="px-2 xl:px-3 py-2.5 font-mono text-slate-700 border-b border-slate-100">
                          {item.toonLabel || '—'}
                        </td>

                        {/* Price */}
                        <td className="px-2 xl:px-3 py-2.5 text-right font-mono font-bold text-slate-800 border-b border-slate-100">
                          ₹{(item.sellingPrice || 0).toLocaleString()}
                        </td>

                        {/* Total Store Qty */}
                        <td className="px-2 xl:px-3 py-2.5 text-center font-mono font-bold border-b border-slate-100">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleRowExpansion(item.id);
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                              isExpanded
                                ? 'bg-amber-500 text-white shadow-xs'
                                : stats.totalStoreQty > 0
                                ? 'bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100'
                                : 'bg-slate-100 text-slate-400 border border-slate-200'
                            }`}
                            title={
                              stats.totalStoreQty > 0
                                ? `Click to view breakdown across ${stats.totalStoreQty} stores`
                                : 'No store has stock'
                            }
                          >
                            <Store className="w-3.5 h-3.5" />
                            <span>{stats.totalStoreQty}</span>
                            {stats.totalStoreQty > 0 &&
                              (isExpanded ? (
                                <ChevronUp className="w-3 h-3" />
                              ) : (
                                <ChevronDown className="w-3 h-3" />
                              ))}
                          </button>
                        </td>

                        {/* Total Stock Unit */}
                        <td className="px-2 xl:px-3 py-2.5 text-right font-mono font-extrabold text-sm bg-emerald-50/40 text-emerald-800 border-b border-slate-100">
                          <span className="px-2.5 py-1 rounded-md bg-emerald-100 border border-emerald-300 shadow-2xs">
                            {stats.totalUnits}
                          </span>
                        </td>
                      </tr>

                      {/* INLINE EXPANDED VIEW: Renders directly below the clicked data row */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={12} className="p-3 sm:p-4 border-b border-emerald-200">
                            <div className="bg-white rounded-xl border border-emerald-200/90 p-4 sm:p-5 shadow-xs space-y-3">
                              {/* Sub-header Bar */}
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-200">
                                <div className="flex items-center gap-2">
                                  <div className="p-1.5 rounded-lg bg-emerald-100 text-emerald-800">
                                    <Store className="w-4 h-4" />
                                  </div>
                                  <div>
                                    <div className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                                      <span>Available Store Stock</span>
                                      <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300">
                                        {stats.totalStoreQty} {stats.totalStoreQty === 1 ? 'Store' : 'Stores'}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 font-medium mt-0.5">
                                      {item.productName}{item.gender ? <> • Gender <strong className="text-slate-800">{item.gender}</strong></> : null} • Size <strong className="text-slate-800">{item.size}</strong> • Color <strong className="text-slate-800">{item.colour}</strong> • Fabric <strong className="text-slate-800">{item.fabric}</strong>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 self-start sm:self-auto bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200">
                                  <span className="text-xs text-emerald-800 font-semibold">Total Stock Unit:</span>
                                  <span className="text-sm font-mono font-extrabold text-emerald-800">
                                    {stats.totalUnits} units
                                  </span>
                                </div>
                              </div>

                              {/* Separate Store Boxes: ONLY AVAILABLE STORES (qty > 0) */}
                              {stats.availableStores.length > 0 ? (
                                <div className="flex flex-wrap gap-3 items-stretch pt-1">
                                  {stats.availableStores.map((st) => (
                                    <div
                                      key={st.storeName}
                                      className="bg-[#f0fdf4] border border-[#a7f3d0] rounded-xl px-4 py-3 text-center flex flex-col items-center justify-center min-w-[130px] sm:min-w-[145px] flex-1 max-w-[200px] shadow-xs hover:shadow-sm hover:border-emerald-400 hover:-translate-y-0.5 transition-all"
                                    >
                                      <div className="text-[11px] sm:text-xs font-bold text-slate-800 uppercase tracking-wider mb-1.5 flex items-center justify-center gap-1">
                                        <span>{st.storeName}</span>
                                        {st.storeName === 'GM FASHIONS WAREHOUSE' && (
                                          <span className="text-[9px] px-1 py-0.2 rounded font-bold uppercase bg-emerald-200 text-emerald-800">
                                            WH
                                          </span>
                                        )}
                                        {st.storeName === 'GM E-SHOP' && (
                                          <span className="text-[9px] px-1 py-0.2 rounded font-bold uppercase bg-sky-100 text-sky-800">
                                            E-SHOP
                                          </span>
                                        )}
                                        {st.storeName === 'WHOLESALE SHOWROOM' && (
                                          <span className="text-[9px] px-1 py-0.2 rounded font-bold uppercase bg-amber-100 text-amber-800">
                                            WS
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex items-baseline gap-1">
                                        <span className="text-2xl sm:text-3xl font-extrabold font-mono text-[#059669] leading-none">
                                          {st.qty}
                                        </span>
                                        <span className="text-xs font-medium text-slate-500">units</span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-xs text-slate-400 italic py-2 text-center">
                                  No stores currently have available stock for this item.
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW 2: TOON LABEL STORE MATRIX */}
      {viewMode === 'matrix' && (
        <div className="space-y-6">
          {/* 1. ORIGINAL STORE MATRIX (Always visible in Matrix mode) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3 px-1">
              <div className="flex items-center gap-2">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-indigo-600"></span>
                <h3 className="text-sm font-bold text-slate-800 tracking-tight">
                  Original Store Matrix
                </h3>
                <span className="text-[11px] text-slate-500 font-medium">
                  (Actual live inventory across all stores)
                </span>
              </div>
              <div className="text-xs text-slate-500 font-medium">
                Total Rows: <span className="font-bold text-slate-800">{matrixData.length}</span>
              </div>
            </div>

            <div
              id="toon-matrix-table-wrapper"
              className="overflow-x-auto lg:overflow-x-clip rounded-xl border border-slate-200 bg-white shadow-xs"
            >
              <table
                id="toon-matrix-table"
                className="w-full text-left text-xs border-separate border-spacing-0"
              >
                <thead>
                  <tr className="bg-slate-50 text-slate-500 font-bold uppercase text-[11px] tracking-wider">
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 rounded-tl-xl">Color</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 font-mono">Toon Label</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-center">Size</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="Koottappalli">KP</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="Karur">KR</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="Salem">SLM</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="Namakkal">NKL</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="Kumbakonam">KUM</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="Thiruvannamalai">TVM</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="Mallur">MLR</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="GM Fashions Warehouse">GMW</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="GM E-Shop">GM E-Shop</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-slate-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right" title="Wholesale Showroom">WR</th>
                    <th className="sticky top-0 lg:top-16 z-20 bg-indigo-50 border-b border-slate-200 shadow-[0_1px_0_0_#e2e8f0] whitespace-nowrap px-2.5 xl:px-3.5 py-3 text-right font-bold text-indigo-700 rounded-tr-xl">
                      Size Total
                    </th>
                  </tr>
                </thead>
                <tbody className="text-xs text-slate-700">
                  {matrixData.length === 0 ? (
                    <tr>
                      <td colSpan={14} className="py-8 text-center text-slate-400">
                        No matrix data available.
                      </td>
                    </tr>
                  ) : (
                    matrixData.map((row, idx) => {
                      const gInfo = groupInfoMap.get(idx);
                      const isFirst = gInfo ? gInfo.isFirst : true;
                      const count = gInfo ? gInfo.count : 1;
                      const topBorder = isFirst && idx > 0 ? 'border-t-2 border-t-slate-200' : '';
                      const cellBase = `px-2.5 xl:px-3.5 py-2.5 text-right font-mono border-b border-slate-100 ${topBorder}`;

                      return (
                        <tr
                          key={`orig-matrix-${idx}`}
                          className="hover:bg-slate-50 transition-colors"
                        >
                          {isFirst && (
                            <td
                              rowSpan={count}
                              className={`px-2.5 xl:px-3.5 py-3 text-center align-middle border-r border-b border-slate-200 bg-white font-medium ${topBorder}`}
                            >
                              <span
                                className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold border shadow-2xs ${getColourBadgeClass(
                                  row.colour
                                )}`}
                              >
                                {row.colour}
                              </span>
                            </td>
                          )}
                          {isFirst && (
                            <td
                              rowSpan={count}
                              className={`px-2.5 xl:px-3.5 py-3 text-center align-middle font-mono font-bold text-indigo-700 bg-indigo-50/30 border-r border-b border-slate-200 ${topBorder}`}
                            >
                              {row.toonLabel}
                            </td>
                          )}
                          <td className={`px-2.5 xl:px-3.5 py-2.5 text-center font-mono font-bold text-slate-800 border-r border-b border-slate-100 ${topBorder}`}>
                            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                              {row.size}
                            </span>
                          </td>
                          <td className={cellBase}>
                            {row.kootapalli > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {row.kootapalli}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={cellBase}>
                            {row.karur > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {row.karur}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={cellBase}>
                            {row.salem > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {row.salem}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={cellBase}>
                            {row.namakkal > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {row.namakkal}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={cellBase}>
                            {row.kumbakonam > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {row.kumbakonam}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={cellBase}>
                            {row.thiruvannamalai > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {row.thiruvannamalai}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={cellBase}>
                            {row.mallur > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {row.mallur}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={cellBase}>
                            {row.gmFashionsWarehouse > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {row.gmFashionsWarehouse}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={cellBase}>
                            {row.gmEShop > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 font-bold border border-sky-200">
                                {row.gmEShop}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={cellBase}>
                            {row.wholesaleShowroom > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-bold border border-amber-200">
                                {row.wholesaleShowroom}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-2.5 xl:px-3.5 py-2.5 text-right font-mono font-bold text-indigo-700 bg-indigo-50/50 border-b border-slate-100 ${topBorder}`}>
                            {row.sizeTotal}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {matrixData.length > 0 && (
                  <tfoot className="bg-amber-50/70 font-bold text-xs text-slate-900">
                    <tr>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 uppercase tracking-wider font-extrabold text-amber-900 rounded-bl-xl">
                        TOTAL
                      </td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-center text-slate-400 font-mono">-</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-center text-slate-400 font-mono">-</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.kootapalli}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.karur}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.salem}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.namakkal}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.kumbakonam}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.thiruvannamalai}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.mallur}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.gmFashionsWarehouse}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.gmEShop}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono">{matrixTotals.wholesaleShowroom}</td>
                      <td className="px-2.5 xl:px-3.5 py-3 border-t-2 border-slate-300 text-right font-mono font-black text-amber-950 bg-amber-100/80 rounded-br-xl">
                        {matrixTotals.sizeTotal}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          {/* 2. SHUFFLE BUTTONS: AUTO SHUFFLE & MANUAL SHUFFLE */}
          {matrixData.length > 0 && (
            <div
              id="matrix-shuffle-panel"
              className="flex flex-wrap items-center justify-between gap-2 py-2 px-1 border-t border-slate-200 mt-1"
            >
              <div className="flex flex-wrap items-center gap-2">
                {/* 1. AUTO SHUFFLE BUTTON */}
                <button
                  type="button"
                  id="btn-auto-shuffle-stocks"
                  onClick={() => {
                    setShuffleMode((prev) => (prev === 'auto' ? 'off' : 'auto'));
                    setEditingRowKey(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold text-xs shadow-xs transition-all cursor-pointer ${
                    shuffleMode === 'auto'
                      ? 'bg-indigo-600 hover:bg-indigo-700 text-white ring-2 ring-indigo-400 ring-offset-1 shadow-sm'
                      : 'bg-white hover:bg-indigo-50/60 text-slate-700 hover:text-indigo-700 border border-slate-300'
                  }`}
                  title="Automatically redistribute stock to zero-stock stores based on store priorities"
                >
                  <Shuffle className={`w-3.5 h-3.5 ${shuffleMode === 'auto' ? 'text-white' : 'text-indigo-500'}`} />
                  <span>Auto Shuffle</span>
                  {shuffleMode === 'auto' && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-indigo-800 text-indigo-100 uppercase tracking-wider font-extrabold">
                      {isAutoEdited ? 'Edited' : 'Active'}
                    </span>
                  )}
                </button>

                {/* 2. MANUAL SHUFFLE BUTTON */}
                <button
                  type="button"
                  id="btn-manual-shuffle-stocks"
                  onClick={() => {
                    setShuffleMode((prev) => (prev === 'manual' ? 'off' : 'manual'));
                    setEditingRowKey(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold text-xs shadow-xs transition-all cursor-pointer ${
                    shuffleMode === 'manual'
                      ? 'bg-purple-700 hover:bg-purple-800 text-white ring-2 ring-purple-400 ring-offset-1 shadow-sm'
                      : 'bg-white hover:bg-purple-50/60 text-slate-700 hover:text-purple-700 border border-slate-300'
                  }`}
                  title="Manually edit and customize which shop stock should be transferred to"
                >
                  <SlidersHorizontal className={`w-3.5 h-3.5 ${shuffleMode === 'manual' ? 'text-white' : 'text-purple-600'}`} />
                  <span>Manual Shuffle (Edit)</span>
                  {shuffleMode === 'manual' && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-purple-900 text-purple-100 uppercase tracking-wider font-extrabold">
                      Active
                    </span>
                  )}
                </button>

                {/* HIDE / CLOSE SHUFFLE BUTTON */}
                {shuffleMode !== 'off' && (
                  <button
                    type="button"
                    id="btn-reset-shuffle"
                    onClick={() => {
                      setShuffleMode('off');
                      setEditingRowKey(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 active:scale-95 text-slate-600 font-semibold text-xs border border-slate-300 shadow-xs transition-all cursor-pointer"
                    title="Hide Shuffled Matrix views"
                  >
                    <RotateCcw className="w-3 h-3 text-slate-400" />
                    <span>Hide Matrix</span>
                  </button>
                )}

                {/* DOWNLOAD SHUFFLED / MANUAL SHUFFLE EXCEL BUTTON */}
                {shuffleMode !== 'off' && (
                  <button
                    type="button"
                    id="btn-download-shuffled-excel-top"
                    onClick={handleDownloadShuffledExcel}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 active:scale-95 text-white font-bold text-xs shadow-xs transition-all cursor-pointer"
                    title="Download Excel with Stock Lent, Bought/Received details & Final Prediction Matrix"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>
                      {shuffleMode === 'manual' ? 'Download Manual Shuffle' : 'Download Shuffled Excel'}
                    </span>
                    <Download className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* STATUS INDICATORS & QUICK ACTIONS */}
              {shuffleMode === 'auto' && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5 font-semibold text-indigo-900 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-lg">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-indigo-600 animate-pulse"></span>
                    <span>
                      Auto Shuffle Active ({totalActiveTransfersCount} movements, {shuffledResult.totalRedirectedUnits} units)
                    </span>
                    {isAutoEdited && (
                      <span className="px-1 py-0.5 rounded bg-indigo-200 text-indigo-900 text-[9px] font-bold uppercase">
                        Edited
                      </span>
                    )}
                  </div>

                  {isAutoEdited && (
                    <button
                      type="button"
                      id="btn-reset-auto-shuffle"
                      onClick={handleResetAutoShuffle}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-indigo-50 text-indigo-700 font-semibold text-[11px] border border-indigo-300 shadow-2xs transition-colors cursor-pointer"
                      title="Revert edits back to default Auto Shuffle recommendations"
                    >
                      <RotateCcw className="w-3 h-3 text-indigo-600" />
                      <span>Reset Auto Shuffle</span>
                    </button>
                  )}
                </div>
              )}

              {shuffleMode === 'manual' && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5 font-semibold text-purple-900 bg-purple-50 border border-purple-200 px-2.5 py-1 rounded-lg">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-purple-600 animate-pulse"></span>
                    <span>
                      Manual Shuffle Active ({totalActiveTransfersCount} movements, {shuffledResult.totalRedirectedUnits} units)
                    </span>
                  </div>

                  {/* Copy from Auto Shuffle Recommendations */}
                  <button
                    type="button"
                    onClick={handleCopyFromAutoShuffle}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-purple-50 text-purple-700 font-semibold text-[11px] border border-purple-300 shadow-2xs transition-colors cursor-pointer"
                    title="Pre-fill manual matrix with automated recommendations so you can adjust them"
                  >
                    <Sparkles className="w-3 h-3 text-purple-600" />
                    <span>Copy Auto Recommendations</span>
                  </button>

                  {/* Clear all custom transfers */}
                  {totalActiveTransfersCount > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAllManualTransfers}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-rose-50 text-rose-600 font-semibold text-[11px] border border-rose-300 shadow-2xs transition-colors cursor-pointer"
                      title="Clear all manual movements"
                    >
                      <Trash2 className="w-3 h-3 text-rose-500" />
                      <span>Clear All Transfers</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3. SHUFFLED TRANSFER ACTION MATRIX (Working Matrix for Shop & Warehouse staff) */}
          {isShuffled && matrixData.length > 0 && (
            <div id="shuffled-matrix-section" className="space-y-2 pt-2 border-t-2 border-dashed border-purple-200">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-purple-600 animate-pulse"></span>
                  <h3 className="text-xs sm:text-sm font-extrabold text-purple-900 tracking-tight flex items-center gap-1.5">
                    <span>
                      {shuffleMode === 'manual' ? 'Manual Transfer Action Matrix' : 'Shuffled Transfer Action Matrix'}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        shuffleMode === 'manual'
                          ? 'bg-purple-200 text-purple-900 border border-purple-400'
                          : 'bg-purple-100 text-purple-800 border border-purple-300'
                      }`}
                    >
                      {shuffleMode === 'manual'
                        ? 'Manual Edit Mode'
                        : isAutoEdited
                        ? 'Auto Shuffle (Edited)'
                        : 'Auto Shuffle (Editable)'}
                    </span>
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-100 text-purple-900 font-bold border border-purple-300">
                    <span>0</span>
                    <span className="text-purple-700 font-black">+1</span>
                    <span className="text-[9px] px-1 rounded bg-purple-700 text-white uppercase">KR</span>
                    <span className="text-[9.5px] text-purple-700 font-normal">&rarr; Received</span>
                  </span>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 font-bold border border-amber-300">
                    <span>3</span>
                    <span className="text-amber-700 font-black">-1</span>
                    <span className="text-[9px] px-1 rounded bg-amber-200 text-amber-900 uppercase">&rarr;SLM</span>
                    <span className="text-[9.5px] text-amber-700 font-normal">&rarr; Lent</span>
                  </span>
                  <button
                    type="button"
                    id="btn-download-shuffled-excel"
                    onClick={handleDownloadShuffledExcel}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-700 hover:bg-purple-800 active:scale-95 text-white text-[11px] font-bold shadow-xs transition-all cursor-pointer"
                    title="Download Excel matching all UI lent & bought transfer details"
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    <span>
                      {shuffleMode === 'manual' ? 'Download Manual Excel' : 'Download Shuffled Excel'}
                    </span>
                    <Download className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div
                id="shuffled-toon-matrix-table-wrapper"
                className="overflow-x-auto lg:overflow-x-clip rounded-xl border border-purple-300 bg-white shadow-sm"
              >
                <table
                  id="shuffled-toon-matrix-table"
                  className="w-full text-left text-[11px] border-separate border-spacing-0"
                >
                  <thead>
                    <tr className="text-purple-900 font-bold uppercase text-[10px] tracking-wider leading-tight">
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1.5 xl:px-2 py-2 text-center rounded-tl-xl">Color</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1.5 xl:px-2 py-2 text-center font-mono">Toon Label</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center">Size</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="Koottappalli">KP</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="Karur">KR</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="Salem">SLM</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="Namakkal">NKL</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="Kumbakonam">KUM</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="Thiruvannamalai">TVM</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="Mallur">MLR</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="GM Fashions Warehouse">GMW</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="GM E-Shop">GM E-Shop</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-purple-50 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1 xl:px-1.5 py-2 text-center" title="Wholesale Showroom">WR</th>
                      <th className={`sticky top-0 lg:top-16 z-20 bg-purple-100 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1.5 xl:px-2 py-2 text-center font-bold text-purple-900${!isShuffled ? ' rounded-tr-xl' : ''}`}>
                        Size Total
                      </th>
                      {isShuffled && (
                        <th className="sticky top-0 lg:top-16 z-20 bg-purple-200 border-b border-purple-200 shadow-[0_1px_0_0_#e9d5ff] px-1.5 xl:px-2 py-2 text-center font-bold text-purple-950 w-[135px] xl:w-[155px] rounded-tr-xl">
                          {shuffleMode === 'manual' ? (
                            <>Manual<br className="xl:hidden" /> Movements</>
                          ) : (
                            <>Auto Movements<br />(Edit)</>
                          )}
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="text-[11px] text-slate-700">
                    {shuffledResult.shuffledRows.map((row, idx) => {
                      const gInfo = groupInfoMap.get(idx);
                      const isFirst = gInfo ? gInfo.isFirst : true;
                      const count = gInfo ? gInfo.count : 1;
                      const rowKey = `${row.colour}__${row.toonLabel}__${row.size}`;
                      const rowTransfers = activeTransfersMap[rowKey] || [];
                      const isRowEditing = editingRowKey === rowKey;

                      const rowBorder = `border-b border-purple-100${isFirst && idx > 0 ? ' border-t-2 border-t-purple-200' : ''}`;

                      return (
                        <Fragment key={`shuffled-matrix-frag-${idx}`}>
                          <tr
                            key={`shuffled-matrix-${idx}`}
                            className={`hover:bg-purple-50/30 transition-colors ${isRowEditing ? 'bg-purple-50/40' : ''}`}
                          >
                            {isFirst && (
                              <td
                                rowSpan={count}
                                className={`px-1.5 py-2 text-center align-middle border-r border-purple-100 bg-white font-medium ${rowBorder}`}
                              >
                                <span
                                  className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10px] font-bold border leading-tight max-w-[80px] whitespace-normal text-center ${getColourBadgeClass(
                                    row.colour
                                  )}`}
                                >
                                  {row.colour}
                                </span>
                              </td>
                            )}
                            {isFirst && (
                              <td
                                rowSpan={count}
                                className={`px-1.5 py-2 text-center align-middle font-mono text-[10px] font-bold text-purple-900 bg-purple-50/40 border-r border-purple-100 whitespace-nowrap ${rowBorder}`}
                              >
                                {row.toonLabel}
                              </td>
                            )}
                            <td className={`px-1 py-1.5 text-center font-mono font-bold text-slate-800 border-r border-purple-100 ${rowBorder}`}>
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px]">
                                {row.size}
                              </span>
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('kootapalli', row)}
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('karur', row)}
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('salem', row)}
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('namakkal', row)}
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('kumbakonam', row)}
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('thiruvannamalai', row)}
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('mallur', row)}
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('gmFashionsWarehouse', row)}
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('gmEShop', row)}
                            </td>
                            <td className={`px-1 py-1.5 text-center font-mono ${rowBorder}`}>
                              {renderShuffledMatrixCell('wholesaleShowroom', row)}
                            </td>
                            <td className={`px-1.5 py-1.5 text-center font-mono font-bold text-purple-900 bg-purple-50/70 ${rowBorder}`}>
                              {row.sizeTotal}
                            </td>

                            {/* EDIT ACTIONS COLUMN (Available in both Auto Shuffle and Manual Shuffle) */}
                            {isShuffled && (
                              <td className={`px-1.5 py-1.5 text-center align-middle border-l border-purple-200 bg-purple-50/30 ${rowBorder}`}>
                                <div className="flex flex-col items-center gap-1 max-w-[155px] mx-auto">
                                  {rowTransfers.length > 0 && (
                                    <div className="flex flex-wrap items-center justify-center gap-0.5">
                                      {rowTransfers.map((t) => (
                                        <span
                                          key={t.id}
                                          className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-purple-100 border border-purple-300 text-[9px] font-bold text-purple-900 leading-none"
                                          title={`From ${STORE_FULL_NAMES[t.fromStore]} to ${STORE_FULL_NAMES[t.toStore]} (${t.qty} piece(s))`}
                                        >
                                          <span>
                                            {STORE_SHORTCUTS[t.fromStore]}&rarr;{STORE_SHORTCUTS[t.toStore]} +{t.qty}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveTransfer(rowKey, t.id)}
                                            className="hover:text-red-600 cursor-pointer ml-0.5 font-bold"
                                            title="Remove transfer"
                                          >
                                            ✕
                                          </button>
                                        </span>
                                      ))}
                                    </div>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (editingRowKey === rowKey) {
                                        setEditingRowKey(null);
                                      } else {
                                        setEditingRowKey(rowKey);
                                        const donor = ALL_STORE_KEYS.find((k) => getAvailableStock(row, k) > 0);
                                        setNewTransferFrom(donor || '');
                                        const recipient = ALL_STORE_KEYS.find((k) => k !== donor && row[k] === 0);
                                        setNewTransferTo(recipient || (ALL_STORE_KEYS.find((k) => k !== donor) || ''));
                                        setNewTransferQty(1);
                                      }
                                    }}
                                    className={`inline-flex items-center gap-0.5 text-[10px] px-2 py-0.5 rounded font-bold cursor-pointer transition-all whitespace-nowrap ${
                                      isRowEditing
                                        ? 'bg-purple-800 text-white'
                                        : 'bg-purple-600 hover:bg-purple-700 text-white shadow-2xs active:scale-95'
                                    }`}
                                  >
                                    <Plus className="w-2.5 h-2.5" />
                                    <span>{isRowEditing ? 'Close' : 'Move Stock'}</span>
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>

                          {/* INLINE ROW TRANSFER BUILDER */}
                          {isRowEditing && isShuffled && (
                            <tr className="bg-purple-50">
                              <td colSpan={15} className="px-3 py-2 border-y-2 border-purple-300">
                                <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-2 rounded-lg border border-purple-200 shadow-xs">
                                  <div className="flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-purple-600"></span>
                                    <span className="text-[11px] font-bold text-purple-950">
                                      Custom Movement for <span className="underline decoration-purple-400 font-mono">{row.size}</span> ({row.colour}):
                                    </span>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                    {/* FROM STORE */}
                                    <div className="flex items-center gap-1">
                                      <span className="text-[10px] text-slate-500 font-semibold">From:</span>
                                      <select
                                        value={newTransferFrom}
                                        onChange={(e) => {
                                          const val = e.target.value as MatrixStoreKey;
                                          setNewTransferFrom(val);
                                          const maxAvail = getAvailableStock(row, val);
                                          setNewTransferQty((q) => Math.max(1, Math.min(q, maxAvail || 1)));
                                          if (newTransferTo === val) {
                                            const alt = ALL_STORE_KEYS.find((k) => k !== val) || '';
                                            setNewTransferTo(alt);
                                          }
                                        }}
                                        className="text-[11px] px-1.5 py-1 rounded border border-purple-300 bg-purple-50/50 font-bold text-purple-900 focus:outline-none focus:ring-1 focus:ring-purple-500"
                                      >
                                        <option value="" disabled>Select Donor Store</option>
                                        {ALL_STORE_KEYS.map((k) => {
                                          const avail = getAvailableStock(row, k);
                                          return (
                                            <option key={`from-${k}`} value={k} disabled={avail <= 0}>
                                              {STORE_FULL_NAMES[k]} ({STORE_SHORTCUTS[k]}) - Stock: {avail}
                                            </option>
                                          );
                                        })}
                                      </select>
                                    </div>

                                    <ArrowRight className="w-3.5 h-3.5 text-purple-400 shrink-0" />

                                    {/* TO STORE */}
                                    <div className="flex items-center gap-1">
                                      <span className="text-[10px] text-slate-500 font-semibold">To:</span>
                                      <select
                                        value={newTransferTo}
                                        onChange={(e) => setNewTransferTo(e.target.value as MatrixStoreKey)}
                                        className="text-[11px] px-1.5 py-1 rounded border border-purple-300 bg-purple-50/50 font-bold text-purple-900 focus:outline-none focus:ring-1 focus:ring-purple-500"
                                      >
                                        <option value="" disabled>Select Target Shop</option>
                                        {ALL_STORE_KEYS.filter((k) => k !== newTransferFrom).map((k) => {
                                          const currentStock = row[k];
                                          return (
                                            <option key={`to-${k}`} value={k}>
                                              {STORE_FULL_NAMES[k]} ({STORE_SHORTCUTS[k]}) {currentStock === 0 ? '★ [0 Stock]' : `(Stock: ${currentStock})`}
                                            </option>
                                          );
                                        })}
                                      </select>
                                    </div>

                                    {/* QUANTITY */}
                                    <div className="flex items-center gap-1">
                                      <span className="text-[10px] text-slate-500 font-semibold">Qty:</span>
                                      <input
                                        type="number"
                                        min={1}
                                        max={newTransferFrom ? getAvailableStock(row, newTransferFrom) : 1}
                                        value={newTransferQty}
                                        onChange={(e) => setNewTransferQty(Math.max(1, parseInt(e.target.value) || 1))}
                                        className="w-11 text-[11px] px-1 py-1 rounded border border-purple-300 bg-white font-mono font-bold text-center text-purple-900"
                                      />
                                    </div>

                                    {/* APPLY / CANCEL */}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (newTransferFrom && newTransferTo) {
                                          handleAddTransfer(rowKey, newTransferFrom, newTransferTo, newTransferQty);
                                        }
                                      }}
                                      disabled={!newTransferFrom || !newTransferTo || getAvailableStock(row, newTransferFrom) < newTransferQty}
                                      className="px-2.5 py-1 rounded bg-purple-700 hover:bg-purple-800 disabled:bg-slate-300 text-white font-bold text-[11px] shadow-xs transition-all cursor-pointer"
                                    >
                                      Apply
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => setEditingRowKey(null)}
                                      className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 font-semibold text-[11px] transition-all cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                  {shuffledResult.shuffledRows.length > 0 && (
                    <tfoot className="bg-purple-100/70 font-bold text-[11px] text-purple-950">
                      <tr>
                        <td className="px-1.5 py-2 border-t-2 border-purple-300 uppercase tracking-wider font-black text-purple-950 text-center rounded-bl-xl">
                          TOTAL
                        </td>
                        <td className="px-1.5 py-2 border-t-2 border-purple-300 text-center text-purple-400 font-mono">-</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center text-purple-400 font-mono">-</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.kootapalli}</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.karur}</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.salem}</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.namakkal}</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.kumbakonam}</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.thiruvannamalai}</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.mallur}</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.gmFashionsWarehouse}</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.gmEShop}</td>
                        <td className="px-1 py-2 border-t-2 border-purple-300 text-center font-mono">{shuffledTotals.wholesaleShowroom}</td>
                        <td className={`px-1.5 py-2 border-t-2 border-purple-300 text-center font-mono font-black text-purple-950 bg-purple-200/90${!isShuffled ? ' rounded-br-xl' : ''}`}>
                          {shuffledTotals.sizeTotal}
                        </td>
                        {isShuffled && (
                          <td className="px-1.5 py-2 border-t-2 border-purple-300 text-center font-bold text-purple-950 bg-purple-200/90 rounded-br-xl text-[10px]">
                            {totalActiveTransfersCount} movements
                          </td>
                        )}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}

          {/* 4. FINAL PREDICTION MATRIX (Clean Final Target Stocks after all Shuffles) */}
          {isShuffled && matrixData.length > 0 && (
            <div id="prediction-matrix-section" className="space-y-2 pt-3 border-t border-slate-300">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 px-1">
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-600"></span>
                  <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 tracking-tight flex items-center gap-1.5">
                    <span>Final Prediction Matrix</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold">
                      {shuffleMode === 'manual'
                        ? 'Post-Manual Final Target Inventory'
                        : 'Post-Shuffle Final Target Inventory'}
                    </span>
                  </h3>
                </div>
                <div className="text-[11px] text-slate-500 font-medium">
                  {shuffleMode === 'manual'
                    ? 'Clean resultant stock count for all stores after your custom manual transfers'
                    : 'Clean resultant stock count for all stores after redistribution'}
                </div>
              </div>

              <div
                id="prediction-matrix-table-wrapper"
                className="overflow-x-auto lg:overflow-x-clip rounded-xl border border-emerald-300 bg-white shadow-xs"
              >
                <table
                  id="prediction-matrix-table"
                  className="w-full text-left text-[11px] border-separate border-spacing-0"
                >
                  <thead>
                    <tr className="text-emerald-900 font-bold uppercase text-[10px] tracking-wider leading-tight">
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-2 py-2 text-center rounded-tl-xl">Color</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-2 py-2 text-center font-mono">Toon Label</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-center">Size</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="Koottappalli">KP</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="Karur">KR</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="Salem">SLM</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="Namakkal">NKL</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="Kumbakonam">KUM</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="Thiruvannamalai">TVM</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="Mallur">MLR</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="GM Fashions Warehouse">GMW</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="GM E-Shop">GM E-Shop</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-50 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-1.5 py-2 text-right" title="Wholesale Showroom">WR</th>
                      <th className="sticky top-0 lg:top-16 z-20 bg-emerald-100 border-b border-emerald-200 shadow-[0_1px_0_0_#a7f3d0] px-2 py-2 text-right font-bold text-emerald-950 rounded-tr-xl">
                        Size Total
                      </th>
                    </tr>
                  </thead>
                  <tbody className="text-[11px] text-slate-700">
                    {shuffledResult.shuffledRows.map((row, idx) => {
                      const gInfo = groupInfoMap.get(idx);
                      const isFirst = gInfo ? gInfo.isFirst : true;
                      const count = gInfo ? gInfo.count : 1;
                      const predRowBorder = `border-b border-emerald-50${isFirst && idx > 0 ? ' border-t-2 border-t-emerald-100' : ''}`;

                      return (
                        <tr
                          key={`pred-matrix-${idx}`}
                          className="hover:bg-emerald-50/20 transition-colors"
                        >
                          {isFirst && (
                            <td
                              rowSpan={count}
                              className={`px-2 py-2 text-center align-middle border-r border-emerald-100 bg-white font-medium ${predRowBorder}`}
                            >
                              <span
                                className={`inline-flex items-center justify-center px-2 py-0.5 rounded text-[10px] font-bold border leading-tight ${getColourBadgeClass(
                                  row.colour
                                )}`}
                              >
                                {row.colour}
                              </span>
                            </td>
                          )}
                          {isFirst && (
                            <td
                              rowSpan={count}
                              className={`px-2 py-2 text-center align-middle font-mono text-[10px] font-bold text-emerald-900 bg-emerald-50/30 border-r border-emerald-100 whitespace-nowrap ${predRowBorder}`}
                            >
                              {row.toonLabel}
                            </td>
                          )}
                          <td className={`px-1.5 py-1.5 text-center font-mono font-bold text-slate-800 border-r border-emerald-100 ${predRowBorder}`}>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px]">
                              {row.size}
                            </span>
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.kootapalli > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                                {row.kootapalli}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.karur > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                                {row.karur}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.salem > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                                {row.salem}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.namakkal > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                                {row.namakkal}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.kumbakonam > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                                {row.kumbakonam}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.thiruvannamalai > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                                {row.thiruvannamalai}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.mallur > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                                {row.mallur}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.gmFashionsWarehouse > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                                {row.gmFashionsWarehouse}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.gmEShop > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 font-bold border border-sky-200">
                                {row.gmEShop}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-1.5 py-1.5 text-right font-mono ${predRowBorder}`}>
                            {row.wholesaleShowroom > 0 ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-bold border border-amber-200">
                                {row.wholesaleShowroom}
                              </span>
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className={`px-2 py-1.5 text-right font-mono font-bold text-emerald-950 bg-emerald-50/70 ${predRowBorder}`}>
                            {row.sizeTotal}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {shuffledResult.shuffledRows.length > 0 && (
                    <tfoot className="bg-emerald-100/70 font-bold text-[11px] text-emerald-950">
                      <tr>
                        <td className="px-2 py-2 border-t-2 border-emerald-300 uppercase tracking-wider font-black text-emerald-950 text-center rounded-bl-xl">
                          PREDICTED TOTAL
                        </td>
                        <td className="px-2 py-2 border-t-2 border-emerald-300 text-center text-emerald-400 font-mono">-</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-center text-emerald-400 font-mono">-</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.kootapalli}</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.karur}</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.salem}</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.namakkal}</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.kumbakonam}</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.thiruvannamalai}</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.mallur}</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.gmFashionsWarehouse}</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.gmEShop}</td>
                        <td className="px-1.5 py-2 border-t-2 border-emerald-300 text-right font-mono">{shuffledTotals.wholesaleShowroom}</td>
                        <td className="px-2 py-2 border-t-2 border-emerald-300 text-right font-mono font-black text-emerald-950 bg-emerald-200/90 rounded-br-xl">
                          {shuffledTotals.sizeTotal}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
