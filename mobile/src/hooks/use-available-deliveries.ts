import { useCallback, useEffect, useState } from "react";
import {
  acceptDeliveryOrder,
  fetchAvailableDeliveries,
} from "@/services/orderService";
import type { AvailableDeliveryOrder, DeliveryDetail } from "@/types/order";

const POLL_MS = 15000;

export type AvailableDeliveriesState = {
  order: AvailableDeliveryOrder | null;
  loading: boolean;
  accepting: boolean;
  error: string;
  accept: () => Promise<DeliveryDetail | null>;
  refresh: () => void;
};

/** Mirrors useAvailableRides, but for food orders waiting on the rider board. */
export function useAvailableDeliveries(
  enabled: boolean,
): AvailableDeliveriesState {
  const [storedOrder, setStoredOrder] = useState<AvailableDeliveryOrder | null>(
    null,
  );
  const [storedLoading, setStoredLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setStoredLoading(true);
    });

    async function load(showLoading: boolean) {
      if (showLoading && !cancelled) setStoredLoading(true);
      try {
        const page = await fetchAvailableDeliveries(0, 1);
        if (cancelled) return;
        setStoredOrder(page.content[0] ?? null);
        setError("");
      } catch (e: any) {
        if (cancelled) return;
        setError(e?.message ?? "Could not load available orders.");
      } finally {
        if (!cancelled && showLoading) setStoredLoading(false);
      }
    }

    void load(true);
    const timer = setInterval(() => void load(false), POLL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled, nonce]);

  const accept = useCallback(async (): Promise<DeliveryDetail | null> => {
    if (!storedOrder || accepting) return null;
    setAccepting(true);
    setError("");
    try {
      const assigned = await acceptDeliveryOrder(storedOrder.id);
      setStoredOrder(null);
      return assigned;
    } catch (e: any) {
      setError(e?.message ?? "Could not accept this order.");
      return null;
    } finally {
      setAccepting(false);
    }
  }, [storedOrder, accepting]);

  return {
    order: enabled ? storedOrder : null,
    loading: enabled ? storedLoading : false,
    accepting,
    error,
    accept,
    refresh,
  };
}
