import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMyOrders, verifyOrderCheckout } from "@/services/orderService";
import type { OrderSummary } from "@/types/order";

const PAGE_SIZE = 50;

export type MyOrdersState = {
  orders: OrderSummary[];
  loading: boolean;
  refreshing: boolean;
  error: string;
  /** silent=true refetches without showing the pull-to-refresh spinner. */
  refresh: (silent?: boolean) => void;
  /** Reconcile pending payments with PayMongo after returning from checkout. */
  verifyPayments: () => Promise<void>;
};

export function useMyOrders(): MyOrdersState {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const hasLoadedRef = useRef(false);
  const ordersRef = useRef<OrderSummary[]>([]);

  const refresh = useCallback((silent = false) => {
    if (!silent) setRefreshing(true);
    setNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;

    void Promise.resolve().then(() => {
      if (active && !hasLoadedRef.current) setLoading(true);
    });

    fetchMyOrders(0, PAGE_SIZE)
      .then((page) => {
        if (!active) return;
        const list = page.content ?? [];
        ordersRef.current = list;
        setOrders(list);
        hasLoadedRef.current = true;
        setError("");
      })
      .catch((e: any) => {
        if (!active) return;
        setError(e?.message ?? "Could not load your orders.");
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      });

    return () => {
      active = false;
    };
  }, [nonce]);

  const verifyPayments = useCallback(async () => {
    // After a checkout deep link this hook may be fresh, so ordersRef can be
    // empty. Fetch once before deciding there is nothing to verify.
    let list = ordersRef.current;
    if (!hasLoadedRef.current) {
      try {
        const page = await fetchMyOrders(0, PAGE_SIZE);
        list = page.content ?? [];
      } catch {
        return;
      }
    }

    const pending = list.filter((o) => o.paymentStatus === "pending");
    if (pending.length === 0) return;

    const results = await Promise.allSettled(
      pending.map((o) => verifyOrderCheckout(o.id)),
    );
    const changed = results.some(
      (r) =>
        r.status === "fulfilled" && r.value.payment?.status === "paid",
    );
    if (changed) refresh(true);
  }, [refresh]);

  return { orders, loading, refreshing, error, refresh, verifyPayments };
}
