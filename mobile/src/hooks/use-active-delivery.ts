import { useCallback, useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import {
  fetchActiveDelivery,
  updateDeliveryStatus,
} from "@/services/orderService";
import type { DeliveryDetail, DeliveryStatus } from "@/types/order";

export type DeliveryAdvanceStatus = Extract<
  DeliveryStatus,
  | "accepted"
  | "arrived_store"
  | "picked_up"
  | "in_transit"
  | "arrived_customer"
  | "completed"
  | "failed"
  | "cancelled"
>;

export type ActiveDeliveryState = {
  delivery: DeliveryDetail | null;
  loading: boolean;
  updating: boolean;
  error: string;
  advance: (
    status: DeliveryAdvanceStatus,
    opts?: { notes?: string; distanceKm?: number; proofImage?: string },
  ) => Promise<DeliveryDetail | null>;
  seed: (delivery: DeliveryDetail) => void;
  refresh: () => void;
  isTerminal: boolean;
};

const TERMINAL: DeliveryStatus[] = ["completed", "failed", "cancelled"];

/** Mirrors useActiveRide, but for the rider's current food delivery. */
export function useActiveDelivery(enabled: boolean): ActiveDeliveryState {
  const [storedDelivery, setStoredDelivery] = useState<DeliveryDetail | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return;

    let active = true;
    void Promise.resolve().then(() => {
      if (active) setLoading(true);
    });

    fetchActiveDelivery()
      .then((delivery) => {
        if (!active) return;
        setStoredDelivery(delivery);
        setError("");
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof ApiError && e.status === 404) {
          setStoredDelivery(null);
          setError("");
        } else {
          setError(e?.message ?? "Could not load your active delivery.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [enabled, nonce]);

  const advance = useCallback<ActiveDeliveryState["advance"]>(
    async (status, opts) => {
      if (!storedDelivery || updating) return null;
      setUpdating(true);
      setError("");
      try {
        const updated = await updateDeliveryStatus(
          storedDelivery.id,
          status,
          opts,
        );
        setStoredDelivery(
          TERMINAL.includes(updated.status) ? null : updated,
        );
        return updated;
      } catch (e: any) {
        setError(e?.message ?? "Could not update the delivery.");
        return null;
      } finally {
        setUpdating(false);
      }
    },
    [storedDelivery, updating],
  );

  const seed = useCallback(
    (delivery: DeliveryDetail) => setStoredDelivery(delivery),
    [],
  );

  return {
    delivery: enabled ? storedDelivery : null,
    loading,
    updating,
    error,
    advance,
    seed,
    refresh,
    isTerminal: !!storedDelivery && TERMINAL.includes(storedDelivery.status),
  };
}
