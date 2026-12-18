import { useState, useEffect, useCallback, useRef } from "react";
import { supabase, toCamel } from "@/src/lib/supabase";
import { adminSupabase } from "@/src/lib/adminSupabase";
import { useAuth } from "@/src/context/AuthContext";
import { useGlobalSettings } from "@/src/context/GlobalSettingsContext";
import { useBranch, ALL_BRANCHES } from "@/src/context/BranchContext";
import { getAllBranchMedicationStockRows, getBranchMedicationStockMap } from "@/src/lib/branchStock";
import { toast } from "sonner";
import type { AppNotification } from "@/src/lib/types";

const POLL_INTERVAL = 5 * 60 * 1000;
const FAST_POLL_INTERVAL = 20 * 1000;

function playNotificationChime() {
  if (typeof window === "undefined") return;
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);

    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(880, now);
    osc1.connect(gain);
    osc1.start(now);
    osc1.stop(now + 0.18);

    const osc2 = ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(1318.5, now + 0.12);
    osc2.connect(gain);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.45);

    osc2.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // Ignore audio errors (autoplay restrictions, unsupported API, etc.)
  }
}

export function useNotifications(active = false) {
  const { user } = useAuth();
  const { settings } = useGlobalSettings();
  const { currentBranchId, branchSystemReady } = useBranch();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const prevUnreadRef = useRef<number | null>(null);
  const initializedRef = useRef(false);

  const fetchUnreadCount = useCallback(async () => {
    if (!user) return;
    const { count, error } = await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("is_read", false);

    if (!error) {
      setUnreadCount(count || 0);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      prevUnreadRef.current = null;
      initializedRef.current = false;
      return;
    }
    if (!initializedRef.current) {
      // First observed value after load establishes baseline (no chime on initial load).
      if (!loading) {
        prevUnreadRef.current = unreadCount;
        initializedRef.current = true;
      }
      return;
    }
    if (prevUnreadRef.current !== null && unreadCount > prevUnreadRef.current) {
      playNotificationChime();
    }
    prevUnreadRef.current = unreadCount;
  }, [unreadCount, loading, user]);

  const fetchNotifications = useCallback(async () => {
    if (!user) return;
    const { data, error } = await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      console.error("Failed to fetch notifications:", error);
      return;
    }

    const next = toCamel(data) as AppNotification[];
    setNotifications(next);
    setUnreadCount(next.filter((n) => !n.isRead).length);
    setLoading(false);
  }, [user]);

  const markAsRead = useCallback(async (id: string) => {
    await supabase.from("notifications").update({ is_read: true }).eq("id", id);
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));
  }, []);

  const markAllAsRead = useCallback(async () => {
    if (!user) return;
    await supabase
      .from("notifications")
      .update({ is_read: true })
      .eq("user_id", user.id)
      .eq("is_read", false);
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
  }, [user]);

  const ensureNotification = useCallback(
    async (title: string, message: string, type: "Info" | "Warning" | "Alert", link?: string) => {
      if (!user) return;

      const { data: existing } = await supabase
        .from("notifications")
        .select("id, message")
        .eq("user_id", user.id)
        .eq("title", title)
        .order("created_at", { ascending: false })
        .limit(1);

      const row = existing && existing.length > 0 ? existing[0] : null;

      if (row) {
        if (row.message !== message) {
          await adminSupabase
            .from("notifications")
            .update({
              message,
              created_at: new Date().toISOString(),
              ...(link !== undefined && { link }),
            })
            .eq("id", row.id);
          fetchNotifications();
        }
        return;
      }

      const { error } = await adminSupabase.from("notifications").insert({
        user_id: user.id,
        title,
        message,
        type,
        ...(link !== undefined && { link }),
      });

      if (!error) {
        if (type === "Warning") {
          toast.warning(message);
        } else if (type === "Alert") {
          toast.error(message);
        } else {
          toast.info(message);
        }
        fetchNotifications();
      }
    },
    [user, fetchNotifications]
  );

  const checkPendingTransactions = useCallback(async () => {
    if (!settings.pendingTransactionAlerts || !user) return;

    const { data: invoices, error } = await supabase
      .from("invoices")
      .select("id")
      .eq("status", "Unpaid")
      .limit(1);

    if (error || !invoices || invoices.length === 0) return;

    const { count } = await supabase
      .from("invoices")
      .select("id", { count: "exact", head: true })
      .eq("status", "Unpaid");

    const c = count ?? 1;
    ensureNotification(
      "Pending Transactions",
      `${c} invoice${c !== 1 ? "s" : ""} awaiting payment`,
      "Info",
      "/billing"
    );
  }, [settings.pendingTransactionAlerts, user, ensureNotification]);

  const checkLowStock = useCallback(async () => {
    if (!settings.lowStockAlerts || !user) return;

    let lowStockMedicationIds: string[] | null = null;
    if (branchSystemReady) {
      try {
        const stockRows = currentBranchId === ALL_BRANCHES
          ? await getAllBranchMedicationStockRows()
          : Array.from(((await getBranchMedicationStockMap(currentBranchId)) || new Map()).values());
        if (stockRows !== null) {
          lowStockMedicationIds = stockRows
            .filter((row) => Number(row.quantity ?? 0) <= Number((row as any).reorderLevel ?? row.reorder_level ?? 0))
            .map((row) => row.medication_id)
            .filter((id): id is string => !!id);
        }
      } catch {
        // Fall back to legacy medication stock fields.
      }
    }

    if (lowStockMedicationIds !== null) {
      const uniqueIds = [...new Set(lowStockMedicationIds)];
      if (uniqueIds.length === 0) return;
      const { data: meds } = await supabase
        .from("medications")
        .select("id, name")
        .in("id", uniqueIds.slice(0, 1000));
      const names = ((meds || []) as any[]).slice(0, 5).map((m) => m.name).join(", ");
      const more = uniqueIds.length > 5 ? ` and ${uniqueIds.length - 5} more` : "";
      ensureNotification(
        "Low Stock Alert",
        `${uniqueIds.length} item${uniqueIds.length !== 1 ? "s" : ""} below reorder level: ${names}${more}`,
        "Warning",
        "/pharmacy/inventory"
      );
      return;
    }

    const { data: meds, error } = await supabase
      .from("medications")
      .select("id, name, quantity_in_stock, reorder_level")
      .eq("status", "available");

    if (error || !meds) return;

    const legacyLowStock = (meds as any[]).filter(
      (m) => m.quantity_in_stock <= m.reorder_level
    );
    if (legacyLowStock.length === 0) return;

    const names = legacyLowStock.slice(0, 5).map((m) => m.name).join(", ");
    const more = legacyLowStock.length > 5 ? ` and ${legacyLowStock.length - 5} more` : "";

    ensureNotification(
      "Low Stock Alert",
      `${legacyLowStock.length} item${legacyLowStock.length !== 1 ? "s" : ""} below reorder level: ${names}${more}`,
      "Warning",
      "/pharmacy/inventory"
    );
  }, [settings.lowStockAlerts, user, ensureNotification, branchSystemReady, currentBranchId]);

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      setLoading(false);
      return;
    }

    if (!active) {
      fetchUnreadCount();
      const interval = setInterval(fetchUnreadCount, FAST_POLL_INTERVAL);
      return () => clearInterval(interval);
    }

    setLoading(true);
    fetchNotifications();
    checkPendingTransactions();
    checkLowStock();

    const fastInterval = setInterval(() => {
      fetchNotifications();
    }, FAST_POLL_INTERVAL);
    const slowInterval = setInterval(() => {
      checkPendingTransactions();
      checkLowStock();
    }, POLL_INTERVAL);

    return () => {
      clearInterval(fastInterval);
      clearInterval(slowInterval);
    };
  }, [user, active, fetchUnreadCount, fetchNotifications, checkPendingTransactions, checkLowStock]);

  return { notifications, unreadCount, loading, markAsRead, markAllAsRead, refresh: fetchNotifications };
}
